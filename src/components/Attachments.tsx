import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Modal } from './common';
import { useInventory, toast } from '../state';
import type { Attachment, ID } from '../db/schema';
import { addAttachmentRecords, uid } from '../db/ops';
import { compressImage, makeThumb } from '../lib/image';
import { fileSize } from '../lib/format';
import { getAttachmentBlob } from '../sync/engine';
import { driveViewUrl } from '../sync/drive';

/** Turns picked/captured files into stored attachments. Returns their ids. */
export async function ingestFiles(files: File[] | FileList, maxEdge: number, quality: number): Promise<ID[]> {
  const atts: Attachment[] = [];
  const blobs: { id: ID; blob: Blob }[] = [];
  for (const file of Array.from(files)) {
    const isImage = file.type.startsWith('image/');
    const blob = isImage ? await compressImage(file, maxEdge, quality) : file;
    const id = uid('file');
    const name = isImage && blob !== file ? file.name.replace(/\.[^.]+$/, '') + '.jpg' : file.name || 'file';
    atts.push({
      id,
      name,
      mime: blob.type || file.type || 'application/octet-stream',
      size: blob.size,
      kind: isImage ? 'photo' : 'document',
      thumb: isImage ? await makeThumb(blob) : undefined,
      createdAt: 0,
      updatedAt: 0,
    });
    blobs.push({ id, blob });
  }
  await addAttachmentRecords(atts, blobs);
  return atts.map((a) => a.id);
}

function useBlobUrl(a: Attachment | undefined, enabled = true) {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!a || !enabled) return;
    let u: string | null = null;
    let alive = true;
    getAttachmentBlob(a).then((b) => {
      if (!alive) return;
      if (b) {
        u = URL.createObjectURL(b);
        setUrl(u);
      } else setMissing(true);
    });
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [a?.id, a?.driveId, enabled]);
  return { url, missing };
}

function Viewer({ a, onClose }: { a: Attachment; onClose: () => void }) {
  const { url, missing } = useBlobUrl(a);
  return (
    <Modal title={a.name} onClose={onClose} wide>
      <div className="viewer">
        {missing && <p className="muted">This file is on another device and hasn’t synced to this one yet. Connect Google Drive to fetch it.</p>}
        {url && a.kind === 'photo' && <img src={url} alt={a.name} />}
        {url && a.mime === 'application/pdf' && <iframe src={url} title={a.name} />}
        {!url && !missing && <p className="muted">Loading…</p>}
      </div>
      <div className="row gap">
        {url && (
          <a className="btn" href={url} download={a.name}>
            <Icon name="export" size={16} /> Download
          </a>
        )}
        {a.driveId && (
          <a className="btn" href={driveViewUrl(a.driveId)} target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={16} /> Open in Drive
          </a>
        )}
        <span className="muted small">{fileSize(a.size)}</span>
      </div>
    </Modal>
  );
}

/** Desktop/webcam capture (phones use the native camera through the file input). */
function CameraModal({ onShot, onClose }: { onShot: (f: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } })
      .then((s) => {
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play();
        }
      })
      .catch((e) => setErr(e.message || 'Camera unavailable'));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, []);
  const snap = () => {
    const v = video.current!;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    c.toBlob((b) => b && onShot(new File([b], `photo-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jpg`, { type: 'image/jpeg' })), 'image/jpeg', 0.9);
  };
  return (
    <Modal title="Take a photo" onClose={onClose} wide>
      {err ? <p className="muted">{err}</p> : <video ref={video} className="camera" playsInline muted />}
      <div className="row gap">
        <button className="btn primary" onClick={snap} disabled={!!err}>
          <Icon name="camera" /> Capture
        </button>
        <button className="btn" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}

const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

/**
 * Photo/document strip. In edit mode it lets you add (camera / files), remove, and choose a cover.
 */
export function Attachments({
  ids,
  editing,
  onChange,
  coverId,
  onCover,
  label = 'Photos & documents',
  compact,
}: {
  ids: ID[];
  editing: boolean;
  onChange?: (ids: ID[]) => void;
  coverId?: ID | null;
  onCover?: (id: ID) => void;
  label?: string;
  compact?: boolean;
}) {
  const inv = useInventory();
  const camInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState<Attachment | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const atts = ids.map((id) => inv.attachments.get(id)).filter(Boolean) as Attachment[];
  // Several captures can land before the parent re-renders; keep the latest list here.
  const idsRef = useRef(ids);
  idsRef.current = ids;

  const add = async (files: FileList | File[] | null) => {
    if (!files || !files.length || !onChange) return;
    setBusy(true);
    try {
      const newIds = await ingestFiles(files, inv.settings.photoMaxEdge, inv.settings.photoQuality);
      const next = [...idsRef.current, ...newIds];
      idsRef.current = next;
      onChange(next);
    } catch (e) {
      toast(`Couldn’t add file: ${e instanceof Error ? e.message : e}`, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (!editing && atts.length === 0) return compact ? null : <div className="attachments"><div className="att-label">{label}</div><p className="muted small">None yet.</p></div>;

  return (
    <div className="attachments">
      <div className="att-label">{label}</div>
      <div className="att-grid">
        {atts.map((a) => (
          <div key={a.id} className={`att ${coverId === a.id ? 'is-cover' : ''}`}>
            <button className="att-open" onClick={() => setViewing(a)} title={a.name}>
              {a.thumb ? <img src={a.thumb} alt={a.name} /> : <span className="att-doc"><Icon name="file" size={26} /><span>{a.name.split('.').pop()?.toUpperCase()}</span></span>}
            </button>
            <div className="att-name" title={a.name}>{a.name}</div>
            {editing && (
              <div className="att-tools">
                {onCover && a.kind === 'photo' && (
                  <button className="icon-btn" title="Use as main photo" aria-label="Use as main photo" onClick={() => onCover(a.id)}>
                    ★
                  </button>
                )}
                <button className="icon-btn danger" title="Remove" aria-label={`Remove ${a.name}`} onClick={() => onChange?.(ids.filter((x) => x !== a.id))}>
                  <Icon name="trash" size={14} />
                </button>
              </div>
            )}
          </div>
        ))}
        {editing && (
          <div className="att-add">
            <button
              className="att-add-btn"
              disabled={busy}
              onClick={() => (isTouch() || !navigator.mediaDevices?.getUserMedia ? camInput.current?.click() : setCamera(true))}
            >
              <Icon name="camera" size={22} />
              <span>Take photo</span>
            </button>
            <button className="att-add-btn" disabled={busy} onClick={() => fileInput.current?.click()}>
              <Icon name="upload" size={22} />
              <span>{busy ? 'Adding…' : 'Add files'}</span>
            </button>
          </div>
        )}
      </div>
      <input ref={camInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={fileInput} type="file" multiple accept="image/*,application/pdf,.doc,.docx,.txt,.xls,.xlsx,.heic" hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      {viewing && <Viewer a={viewing} onClose={() => setViewing(null)} />}
      {camera && (
        <CameraModal
          onClose={() => setCamera(false)}
          onShot={(f) => {
            void add([f]);
            toast('Photo added');
          }}
        />
      )}
    </div>
  );
}

/**
 * The item's main photo, next to its title. In edit mode it becomes the place to take or add one.
 */
export function TitlePhoto({
  coverId,
  editing,
  onAdd,
  fallback,
}: {
  coverId: ID | null | undefined;
  editing: boolean;
  /** New attachment ids; the first becomes the main photo. */
  onAdd: (ids: ID[]) => void;
  fallback: ReactNode;
}) {
  const inv = useInventory();
  const cover = coverId ? inv.attachments.get(coverId) : undefined;
  const camInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState(false);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);

  const add = async (files: FileList | File[] | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      onAdd(await ingestFiles(files, inv.settings.photoMaxEdge, inv.settings.photoQuality));
    } catch (e) {
      toast(`Couldn’t add photo: ${e instanceof Error ? e.message : e}`, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const shoot = () => (isTouch() || !navigator.mediaDevices?.getUserMedia ? camInput.current?.click() : setCamera(true));

  return (
    <div className={`title-photo ${editing ? 'editing' : ''}`}>
      {editing ? (
        <button className={`banner-photo photo-slot ${cover?.thumb ? 'has-photo' : ''}`} onClick={shoot} disabled={busy} title={cover ? 'Take another photo' : 'Take a photo'}>
          {cover?.thumb && <img src={cover.thumb} alt="" />}
          <span className="photo-slot-label">
            <Icon name="camera" size={22} />
            <span>{busy ? 'Adding…' : cover ? 'New photo' : 'Take photo'}</span>
          </span>
        </button>
      ) : cover?.thumb ? (
        <button className="banner-photo" onClick={() => setViewing(true)} title="View photo">
          <img src={cover.thumb} alt="" />
        </button>
      ) : (
        fallback
      )}
      {editing && (
        <button className="link-btn small" onClick={() => fileInput.current?.click()} disabled={busy}>
          <Icon name="upload" size={12} /> Choose file
        </button>
      )}
      <input ref={camInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      {viewing && cover && <Viewer a={cover} onClose={() => setViewing(false)} />}
      {camera && (
        <CameraModal
          onClose={() => setCamera(false)}
          onShot={(f) => {
            setCamera(false);
            void add([f]);
          }}
        />
      )}
    </div>
  );
}
