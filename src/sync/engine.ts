import { db, getMeta, setMeta, snapshot, stamp, table } from '../db/db';
import { onLocalChange } from '../db/ops';
import type { Attachment, Snapshot, SyncedTable } from '../db/schema';
import { SYNCED_TABLES } from '../db/schema';
import { mergeSnapshots } from './merge';
import * as drive from './drive';

export type SyncState = 'local' | 'idle' | 'syncing' | 'offline' | 'auth' | 'error';

export interface SyncStatus {
  state: SyncState;
  /** Local changes not yet confirmed on Drive. */
  dirty: boolean;
  lastSync: number | null;
  message?: string;
  /** Files still waiting to upload. */
  pendingFiles: number;
}

const ENABLED_KEY = 'rembry.syncEnabled';

let status: SyncStatus = { state: 'local', dirty: false, lastSync: null, pendingFiles: 0 };
const subs = new Set<() => void>();

export function getStatus() {
  return status;
}
export function subscribeStatus(fn: () => void) {
  subs.add(fn);
  return () => subs.delete(fn);
}
function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p };
  subs.forEach((f) => f());
}

export function isSyncEnabled() {
  return localStorage.getItem(ENABLED_KEY) === '1' && !!drive.getClientId();
}

let changeCounter = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let again = false;

function schedule(ms = 2500) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void syncNow();
  }, ms);
}

export async function startSync() {
  const dirty = await getMeta('dirty', false);
  const lastSync = await getMeta<number | null>('lastSync', null);
  setStatus({ dirty, lastSync, state: isSyncEnabled() ? 'idle' : 'local' });

  onLocalChange(() => {
    changeCounter++;
    void setMeta('dirty', true);
    setStatus({ dirty: true });
    if (isSyncEnabled()) schedule();
  });
  window.addEventListener('online', () => isSyncEnabled() && schedule(500));
  window.addEventListener('offline', () => isSyncEnabled() && setStatus({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isSyncEnabled()) schedule(300);
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && isSyncEnabled()) void syncNow();
  }, 60_000);
  if (isSyncEnabled()) schedule(200);
  setupQuietReconnect();
}

/** Refresh the Google token on the next tap/keypress when it's about to expire (see drive.ts). */
function setupQuietReconnect() {
  const ready = () =>
    void drive
      .prepareQuietRefresh(() => {
        setStatus({ state: 'idle', message: undefined });
        void syncNow();
      })
      .catch(() => {});
  if (isSyncEnabled()) ready();
  const onGesture = (e: Event) => {
    if (!isSyncEnabled() || !navigator.onLine) return;
    // Buttons that open Google's sign-in themselves.
    if ((e.target as Element | null)?.closest?.('.sync, [data-drive-connect]')) return;
    drive.quietRefreshIfNeeded();
  };
  // Capture phase, so it runs before the app handles the tap.
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
  window.addEventListener('rembry-drive-connected', ready);
}

/** Connect from a user gesture: sign in, then sync. */
export async function connectDrive() {
  await drive.signIn();
  localStorage.setItem(ENABLED_KEY, '1');
  window.dispatchEvent(new Event('rembry-drive-connected'));
  await drive.rememberAccount();
  await syncNow();
}

export async function disconnectDrive() {
  localStorage.removeItem(ENABLED_KEY);
  drive.clearToken();
  drive.forgetAccount();
  await setMeta('drive', null);
  setStatus({ state: 'local', message: undefined });
}

/** Where the data lives on Drive, for Settings. */
export async function driveLocation(): Promise<{ folderUrl: string; fileUrl: string | null; email: string | null } | null> {
  const meta = await getMeta<DriveMeta | null>('drive', null);
  if (!meta) return null;
  return {
    folderUrl: `https://drive.google.com/drive/folders/${meta.folderId}`,
    fileUrl: meta.dataFileId ? drive.driveViewUrl(meta.dataFileId) : null,
    email: drive.driveEmail(),
  };
}

export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await runOnce();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

interface DriveMeta {
  folderId: string;
  filesFolderId: string;
  dataFileId: string | null;
  md5: string | null;
}

async function applyToLocal(toLocal: Partial<Record<SyncedTable, { id: string }[]>>) {
  await db.transaction('rw', SYNCED_TABLES.map((t) => table(t)), async () => {
    for (const t of SYNCED_TABLES) {
      const rows = toLocal[t];
      if (rows?.length) await table(t).bulkPut(rows);
    }
  });
}

async function runOnce() {
  if (!isSyncEnabled()) return setStatus({ state: 'local' });
  if (!navigator.onLine) return setStatus({ state: 'offline' });
  if (!drive.hasValidToken()) return setStatus({ state: 'auth', message: 'Sign in to Google again to resume syncing.' });

  const startCounter = changeCounter;
  setStatus({ state: 'syncing', message: undefined });
  try {
    let meta = await getMeta<DriveMeta | null>('drive', null);
    if (!meta) {
      const folderId = await drive.ensureFolder(drive.FOLDER_NAME);
      const filesFolderId = await drive.ensureFolder('files', folderId);
      const existing = await drive.findFile(drive.DATA_FILE, folderId);
      meta = { folderId, filesFolderId, dataFileId: existing?.id ?? null, md5: null };
    }

    // 1. Upload any files (photos/documents) not on Drive yet, so the data file can reference them.
    await uploadPendingFiles(meta.filesFolderId);

    // 2. Pull + merge, then push. Retry if another device wrote in between.
    for (let attempt = 0; attempt < 3; attempt++) {
      let remote: Snapshot | null = null;
      let remoteMd5: string | null = null;
      if (meta.dataFileId) {
        const info = await drive.getMetadata(meta.dataFileId).catch(() => null);
        if (!info || (info as any).trashed) {
          meta.dataFileId = null;
        } else {
          remoteMd5 = info.md5Checksum ?? null;
          if (remoteMd5 !== meta.md5 || (await getMeta('dirty', false))) {
            const text = await (await drive.download(meta.dataFileId)).text();
            remote = JSON.parse(text) as Snapshot;
          }
        }
      }
      const unchangedRemote = !!meta.dataFileId && remoteMd5 === meta.md5 && !remote;
      if (unchangedRemote) break; // nothing new remotely and nothing dirty locally

      const local = await snapshot();
      const { merged, toLocal, remoteNeedsUpdate, localChanged } = mergeSnapshots(local, remote);
      if (localChanged) await applyToLocal(toLocal);

      if (remoteNeedsUpdate || !meta.dataFileId) {
        if (meta.dataFileId && remoteMd5) {
          const check = await drive.getMetadata(meta.dataFileId);
          if (check.md5Checksum !== remoteMd5) continue; // someone else wrote — merge again
        }
        const body = new Blob([JSON.stringify(merged)], { type: 'application/json' });
        const res = meta.dataFileId
          ? await drive.updateContent(meta.dataFileId, body, 'application/json')
          : await drive.uploadNew(drive.DATA_FILE, meta.folderId, body, 'application/json');
        meta.dataFileId = res.id;
        meta.md5 = res.md5Checksum ?? null;
        await dailyBackup(meta, body);
      } else {
        meta.md5 = remoteMd5;
      }
      break;
    }

    await setMeta('drive', meta);
    const now = Date.now();
    await setMeta('lastSync', now);
    const stillDirty = changeCounter !== startCounter;
    if (!stillDirty) await setMeta('dirty', false);
    setStatus({ state: 'idle', lastSync: now, dirty: stillDirty });
    if (!drive.driveEmail()) void drive.rememberAccount();
    if (stillDirty) schedule(1000);
  } catch (e) {
    if (e instanceof drive.AuthRequiredError) {
      setStatus({ state: 'auth', message: 'Sign in to Google again to resume syncing.' });
    } else if (!navigator.onLine) {
      setStatus({ state: 'offline' });
    } else {
      console.error(e);
      setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }
}

async function uploadPendingFiles(filesFolderId: string) {
  // Only files something refers to (a photo added to an edit that was then cancelled is skipped).
  const referenced = new Set<string>();
  for (const it of await db.items.toArray()) {
    if (it.deleted) continue;
    it.attachments.forEach((id) => referenced.add(id));
    it.instances.forEach((u) => u.attachments.forEach((id) => referenced.add(id)));
  }
  for (const c of await db.containers.toArray()) if (!c.deleted) c.attachments.forEach((id) => referenced.add(id));
  const pending = (await db.attachments.toArray()).filter((a) => !a.deleted && !a.driveId && referenced.has(a.id));
  setStatus({ pendingFiles: pending.length });
  for (const a of pending) {
    const row = await db.blobs.get(a.id);
    if (!row) continue; // bytes live on another device; it will upload them
    const ext = a.name.includes('.') ? '' : a.mime === 'image/jpeg' ? '.jpg' : '';
    const res = await drive.uploadNew(`${a.id}-${a.name}${ext}`, filesFolderId, row.blob, a.mime || 'application/octet-stream');
    const cur = await db.attachments.get(a.id);
    if (cur) await db.attachments.put({ ...cur, driveId: res.id, updatedAt: stamp() });
    await setMeta('dirty', true); // the data file must now record the Drive id
    setStatus({ pendingFiles: Math.max(0, status.pendingFiles - 1) });
  }
}

async function dailyBackup(meta: DriveMeta, body: Blob) {
  const day = new Date().toISOString().slice(0, 10);
  if ((await getMeta('lastBackupDay', '')) === day) return;
  try {
    const folder = await drive.ensureFolder('backups', meta.folderId);
    const name = `rembry-backup-${day}.json`;
    // Another device may already have made today's backup.
    if (!(await drive.findFile(name, folder))) await drive.uploadNew(name, folder, body, 'application/json');
    const all = await drive.listFiles(folder, 'rembry-backup-');
    const old = all.sort((a, b) => b.name.localeCompare(a.name)).slice(14);
    for (const f of old) await drive.trash(f.id);
    await setMeta('lastBackupDay', day);
  } catch (e) {
    console.warn('Backup failed', e);
  }
}

const blobCache = new Map<string, Promise<Blob | null>>();

/** Returns file bytes, downloading from Drive on demand if this device doesn't have them yet. */
export function getAttachmentBlob(a: Attachment): Promise<Blob | null> {
  let p = blobCache.get(a.id);
  if (!p) {
    p = (async () => {
      const row = await db.blobs.get(a.id);
      if (row) return row.blob;
      if (!a.driveId || !drive.hasValidToken()) return null;
      const blob = await drive.download(a.driveId);
      await db.blobs.put({ id: a.id, blob });
      return blob;
    })().catch(() => null);
    blobCache.set(a.id, p);
    p.then((b) => {
      if (!b) blobCache.delete(a.id);
    });
  }
  return p;
}
