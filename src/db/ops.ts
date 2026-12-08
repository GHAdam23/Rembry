import { db, stamp, table, type HistoryChange, type HistoryEntry } from './db';
import type {
  Attachment,
  Container,
  ContainerType,
  FieldDef,
  ID,
  Instance,
  InstanceStatus,
  Item,
  ItemFieldRule,
  SyncedTable,
} from './schema';
import { SYNCED_TABLES } from './schema';

export const HISTORY_LIMIT = 30;

export function uid(prefix = ''): string {
  const r = crypto.getRandomValues(new Uint8Array(10));
  const s = Array.from(r, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 14);
  return prefix ? `${prefix}-${s}` : s;
}

// ---------------------------------------------------------------- change listeners

type Listener = () => void;
const listeners = new Set<Listener>();
/** Called after every local write (used by the sync engine to schedule a push). */
export function onLocalChange(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emitChange() {
  listeners.forEach((fn) => fn());
}

// ---------------------------------------------------------------- transactional writer

export class Writer {
  changes = new Map<string, HistoryChange>();

  private async record(t: SyncedTable, id: string, after: unknown | null) {
    const k = `${t}:${id}`;
    const existing = this.changes.get(k);
    if (existing) {
      existing.after = after;
    } else {
      const before = (await table(t).get(id)) ?? null;
      this.changes.set(k, { table: t, id, before, after });
    }
  }

  async put<T extends { id: string; createdAt: number; updatedAt: number }>(t: SyncedTable, rec: T): Promise<T> {
    const s = stamp();
    const next = { ...rec, updatedAt: s, createdAt: rec.createdAt || s };
    await this.record(t, rec.id, next);
    await table(t).put(next);
    return next;
  }

  async remove(t: SyncedTable, id: string) {
    const cur = await table(t).get(id);
    if (!cur || cur.deleted) return;
    // Soft delete: a tombstone lets the deletion sync to other devices.
    await this.put(t, { ...cur, deleted: true });
  }
}

/** Runs a labelled change as one undoable step. */
export async function change<R>(label: string, fn: (w: Writer) => Promise<R>): Promise<R> {
  const w = new Writer();
  const result = await db.transaction('rw', [...SYNCED_TABLES.map((t) => table(t)), db.history], async () => {
    const r = await fn(w);
    if (w.changes.size) {
      // A new action clears anything that could be redone.
      await db.history.where('state').equals('undone').delete();
      await db.history.add({ label, at: Date.now(), changes: [...w.changes.values()], state: 'done' });
      const count = await db.history.count();
      if (count > HISTORY_LIMIT) {
        const old = await db.history.orderBy('seq').limit(count - HISTORY_LIMIT).primaryKeys();
        await db.history.bulkDelete(old);
      }
    }
    return r;
  });
  if (w.changes.size) emitChange();
  return result;
}

/** Writes that should not be undoable (e.g. sync bookkeeping like Drive file ids). */
export async function silentPut(t: SyncedTable, rec: { id: string; updatedAt: number }) {
  await table(t).put({ ...rec, updatedAt: stamp() });
  emitChange();
}

async function applySide(entry: HistoryEntry, side: 'before' | 'after') {
  for (const c of entry.changes) {
    const data = c[side] as Record<string, unknown> | null;
    const s = stamp();
    if (data) {
      await table(c.table).put({ ...data, updatedAt: s });
    } else {
      // The record didn't exist on this side: tombstone it.
      const cur = await table(c.table).get(c.id);
      if (cur) await table(c.table).put({ ...cur, deleted: true, updatedAt: s });
    }
  }
}

export async function undo(): Promise<string | null> {
  const label = await db.transaction('rw', [...SYNCED_TABLES.map((t) => table(t)), db.history], async () => {
    const entry = await db.history.where('state').equals('done').last();
    if (!entry) return null;
    await applySide(entry, 'before');
    await db.history.update(entry.seq!, { state: 'undone' });
    return entry.label;
  });
  if (label) emitChange();
  return label;
}

export async function redo(): Promise<string | null> {
  const label = await db.transaction('rw', [...SYNCED_TABLES.map((t) => table(t)), db.history], async () => {
    const entry = await db.history.where('state').equals('undone').first();
    if (!entry) return null;
    await applySide(entry, 'after');
    await db.history.update(entry.seq!, { state: 'done' });
    return entry.label;
  });
  if (label) emitChange();
  return label;
}

// ---------------------------------------------------------------- factories

export function newInstance(containerId: ID | null, qty = 1): Instance {
  return { id: uid('u'), containerId, qty, values: {}, attachments: [], status: 'active' };
}

export function newItem(containerId: ID | null): Item {
  return {
    id: uid('item'),
    createdAt: 0,
    updatedAt: 0,
    values: {},
    attachments: [],
    instances: [newInstance(containerId)],
    trackIndividually: true,
    coverId: null,
  };
}

export function newContainer(parentId: ID | null, name: string, typeId: ID | null = null): Container {
  return {
    id: uid('box'),
    createdAt: 0,
    updatedAt: 0,
    name,
    parentId,
    typeId,
    values: {},
    attachments: [],
    notes: '',
    itemFieldRule: null,
    order: Date.now(),
  };
}

// ---------------------------------------------------------------- domain operations

export const saveItem = (item: Item, isNew: boolean) =>
  change(isNew ? 'Add item' : 'Edit item', (w) => w.put('items', item));

export const saveContainer = (c: Container, isNew: boolean) =>
  change(isNew ? `Add “${c.name}”` : `Edit “${c.name}”`, (w) => w.put('containers', c));

export async function deleteItem(id: ID) {
  return change('Delete item', (w) => w.remove('items', id));
}

/** Containers that are `id` or below it (cycle-safe). */
export async function descendantIds(id: ID): Promise<Set<ID>> {
  const all = (await db.containers.toArray()).filter((c) => !c.deleted);
  const out = new Set<ID>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of all) {
      if (c.parentId && out.has(c.parentId) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
    }
  }
  return out;
}

export async function moveContainer(id: ID, newParentId: ID | null) {
  if (newParentId) {
    const below = await descendantIds(id);
    if (below.has(newParentId)) throw new Error('A container can’t be moved inside itself.');
  }
  const c = await db.containers.get(id);
  if (!c || c.parentId === newParentId) return;
  return change(`Move “${c.name}”`, (w) => w.put('containers', { ...c, parentId: newParentId }));
}

/**
 * Deletes a container. Its contents move up to its parent unless `withContents`,
 * in which case sub-containers and items stored only there are deleted too.
 */
export async function deleteContainer(id: ID, withContents: boolean) {
  const c = await db.containers.get(id);
  if (!c) return;
  const below = await descendantIds(id);
  const items = (await db.items.toArray()).filter((i) => !i.deleted);
  return change(`Delete “${c.name}”`, async (w) => {
    if (withContents) {
      for (const cid of below) await w.remove('containers', cid);
      for (const it of items) {
        // Units physically in the deleted branch go; archived units keep their history.
        const inBranch = (u: Instance) => u.status === 'active' && !!u.containerId && below.has(u.containerId);
        if (!it.instances.some(inBranch)) continue;
        const remaining = it.instances.filter((u) => !inBranch(u));
        if (remaining.length === 0) await w.remove('items', it.id);
        else await w.put('items', { ...it, instances: remaining });
      }
    } else {
      const children = (await db.containers.where('parentId').equals(id).toArray()).filter((x) => !x.deleted);
      for (const ch of children) await w.put('containers', { ...ch, parentId: c.parentId });
      for (const it of items) {
        if (!it.instances.some((u) => u.containerId === id)) continue;
        await w.put('items', {
          ...it,
          instances: it.instances.map((u) => (u.containerId === id ? { ...u, containerId: c.parentId } : u)),
        });
      }
      await w.remove('containers', id);
    }
  });
}

/** Moves some (or all) instances of an item to another container. */
export async function moveInstances(itemId: ID, instanceIds: ID[] | 'all', containerId: ID | null) {
  const it = await db.items.get(itemId);
  if (!it) return;
  const pick = (u: Instance) => instanceIds === 'all' || instanceIds.includes(u.id);
  return change('Move item', (w) =>
    w.put('items', { ...it, instances: it.instances.map((u) => (pick(u) && u.status === 'active' ? { ...u, containerId } : u)) }),
  );
}

export async function archiveInstances(
  itemId: ID,
  instanceIds: ID[],
  status: InstanceStatus,
  note: string,
  pathOf: (containerId: ID | null) => string,
) {
  const it = await db.items.get(itemId);
  if (!it) return;
  const at = Date.now();
  return change('Archive item', (w) =>
    w.put('items', {
      ...it,
      instances: it.instances.map((u) =>
        instanceIds.includes(u.id) && u.status === 'active'
          ? {
              ...u,
              status,
              archivedAt: at,
              archiveNote: note,
              archivedFromContainerId: u.containerId,
              archivedFromPath: pathOf(u.containerId),
              containerId: null,
            }
          : u,
      ),
    }),
  );
}

export async function restoreInstance(itemId: ID, instanceId: ID, containerId: ID | null) {
  const it = await db.items.get(itemId);
  if (!it) return;
  return change('Restore item', (w) =>
    w.put('items', {
      ...it,
      instances: it.instances.map((u) =>
        u.id === instanceId
          ? { ...u, status: 'active' as const, containerId, archivedAt: undefined, archiveNote: undefined }
          : u,
      ),
    }),
  );
}

export const saveField = (f: FieldDef, label = 'Edit field') => change(label, (w) => w.put('fields', f));
export const saveFields = (fs: FieldDef[], label = 'Reorder fields') =>
  change(label, async (w) => {
    for (const f of fs) await w.put('fields', f);
  });
export const saveContainerType = (t: ContainerType, label = 'Edit container type') =>
  change(label, (w) => w.put('containerTypes', t));

export function emptyRule(): ItemFieldRule {
  return { hidden: [], extraItem: [], extraInstance: [] };
}

export async function addAttachmentRecords(atts: Attachment[], blobs: { id: ID; blob: Blob }[]) {
  await db.blobs.bulkPut(blobs);
  // Attachment rows are written non-undoably; the owning record's change is the undoable step.
  for (const a of atts) await table('attachments').put({ ...a, createdAt: a.createdAt || stamp(), updatedAt: stamp() });
}
