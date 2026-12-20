import { useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Icon } from '../components/Icon';
import { LocalFieldsEditor, FIELD_TYPES } from './ContainerPage';
import { done, go, links, toast, useInventory, useRoute } from '../state';
import { db, snapshot, stamp, table } from '../db/db';
import { change, saveContainerType, saveField, saveFields, uid } from '../db/ops';
import type { ContainerType, FieldDef, FieldScope, FieldType, Snapshot } from '../db/schema';
import { SYNCED_TABLES } from '../db/schema';
import { mergeSnapshots } from '../sync/merge';
import { connectDrive, disconnectDrive, driveLocation, getStatus, isSyncEnabled, subscribeStatus, syncNow } from '../sync/engine';
import { builtInClientId, getClientId, setClientId } from '../sync/drive';
import { downloadBlob } from '../lib/export';
import { dateTime, relTime } from '../lib/format';
import { loadSampleData } from '../db/sample';
import { getTheme, setTheme, type ThemePref } from '../lib/theme';

const TABS = [
  ['sync', 'Sync & backup'],
  ['fields', 'Fields'],
  ['types', 'Container types'],
  ['general', 'General'],
  ['history', 'History'],
] as const;

export function SettingsPage() {
  const route = useRoute();
  const tab = route.query.get('tab') || 'sync';
  return (
    <div className="page settings">
      <div className="page-head">
        <h1>
          <Icon name="settings" size={22} /> Settings
        </h1>
        <button className="btn" onClick={() => go(links.export())}>
          <Icon name="export" size={16} /> Export spreadsheet
        </button>
      </div>
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => go(links.settings(k), true)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'sync' && <SyncTab />}
      {tab === 'fields' && <FieldsTab />}
      {tab === 'types' && <TypesTab />}
      {tab === 'general' && <GeneralTab />}
      {tab === 'history' && <HistoryTab />}
    </div>
  );
}

// ---------------------------------------------------------------- sync

function SyncTab() {
  const s = useSyncExternalStore(subscribeStatus, getStatus);
  const [clientId, setCid] = useState(getClientId());
  const [busy, setBusy] = useState(false);
  const enabled = isSyncEnabled();
  const wrap = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const exportBackup = async () => {
    const snap = await snapshot();
    downloadBlob(new Blob([JSON.stringify(snap, null, 1)], { type: 'application/json' }), `rembry-backup-${new Date().toISOString().slice(0, 10)}.json`);
  };

  const importBackup = async (file: File) => {
    const data = JSON.parse(await file.text()) as Snapshot;
    if (data.format !== 'rembry') throw new Error('That file is not a Rembry backup.');
    const { toLocal, localChanged } = mergeSnapshots(await snapshot(), data);
    await db.transaction('rw', SYNCED_TABLES.map((t) => table(t)), async () => {
      for (const t of SYNCED_TABLES) {
        const rows = toLocal[t];
        if (rows?.length) await table(t).bulkPut(rows.map((r) => ({ ...r, updatedAt: stamp() })));
      }
    });
    toast(`Imported ${localChanged} record(s) from backup.`);
  };

  return (
    <>
      <section className="card">
        <h2 className="card-title">Google Drive sync</h2>
        <p className="muted small">
          Your inventory is always saved on this device first. With Google Drive connected, it’s also stored in a <b>Rembry</b> folder in your Drive, so it stays in step
          between your phone and computer and is backed up. Photos and documents are saved there as ordinary files. Rembry can only see files it created.
        </p>
        <div className="sync-state">
          <span className={`pill pill-${s.state}`}>{enabled ? s.state : 'not connected'}</span>
          {enabled && <span className="muted small">Last synced {relTime(s.lastSync)}</span>}
          {s.message && <span className="small">{s.message}</span>}
        </div>
        {enabled && <DriveLocation lastSync={s.lastSync} />}
        {enabled ? (
          <div className="row gap">
            <button className="btn primary" disabled={busy} onClick={wrap(syncNow)}>
              Sync now
            </button>
            {s.state === 'auth' && (
              <button className="btn" data-drive-connect disabled={busy} onClick={wrap(connectDrive)}>
                Reconnect
              </button>
            )}
            <button
              className="btn"
              disabled={busy}
              onClick={wrap(async () => {
                if (confirm('Stop syncing on this device? Your data stays on this device and in Drive.')) await disconnectDrive();
              })}
            >
              Disconnect
            </button>
          </div>
        ) : (
          <>
            {builtInClientId() ? (
              <details className="small">
                <summary className="muted">Advanced: use a different Google client ID</summary>
                <ClientIdField clientId={clientId} setCid={setCid} />
              </details>
            ) : (
              <ClientIdField clientId={clientId} setCid={setCid} />
            )}
            <button
              className="btn primary"
              data-drive-connect
              disabled={busy || !clientId.trim()}
              onClick={wrap(async () => {
                setClientId(clientId === builtInClientId() ? '' : clientId);
                await connectDrive();
                toast('Connected to Google Drive');
              })}
            >
              <Icon name="cloud" size={16} /> Connect Google Drive
            </button>
          </>
        )}
      </section>

      <section className="card">
        <h2 className="card-title">Backup file</h2>
        <p className="muted small">
          Download all records (without photo files) as a JSON file, or merge one back in. When Drive is connected, a dated backup is also kept in Drive › Rembry › backups
          (last 14 days).
        </p>
        <div className="row gap">
          <button className="btn" onClick={() => void exportBackup()}>
            <Icon name="export" size={16} /> Download backup
          </button>
          <label className="btn">
            <Icon name="upload" size={16} /> Import backup
            <input
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) importBackup(f).catch((err) => toast(String(err.message || err), { tone: 'error' }));
              }}
            />
          </label>
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">This device</h2>
        <div className="row gap">
          <button className="btn" onClick={() => void loadSampleData()}>
            Add sample data
          </button>
          <button
            className="btn danger"
            onClick={async () => {
              if (!confirm('Erase all Rembry data stored on this device? Data already synced to Google Drive is not affected.')) return;
              if (!confirm('Really erase? This cannot be undone.')) return;
              await disconnectDrive();
              await db.delete();
              location.hash = '#/';
              location.reload();
            }}
          >
            <Icon name="trash" size={16} /> Erase local data
          </button>
        </div>
      </section>
    </>
  );
}

/** Where the data file lives in Google Drive, with links to open it. */
function DriveLocation({ lastSync }: { lastSync: number | null }) {
  const loc = useLiveQuery(() => driveLocation(), [lastSync]);
  if (!loc) return null;
  return (
    <div className="drive-loc">
      <div className="drive-path">
        <span aria-hidden>📁</span>
        <span>
          {loc.email ? <b>{loc.email}</b> : 'My Drive'} › Rembry › <code>rembry-data.json</code>
        </span>
      </div>
      <div className="row gap wrap">
        <a className="btn small" href={loc.folderUrl} target="_blank" rel="noopener">
          <Icon name="folder" size={14} /> Open Rembry folder
        </a>
        {loc.fileUrl && (
          <a className="btn small" href={loc.fileUrl} target="_blank" rel="noopener">
            <Icon name="file" size={14} /> Open data file
          </a>
        )}
        <button
          className="btn small"
          onClick={() => {
            void navigator.clipboard?.writeText(loc.folderUrl).then(() => toast('Folder link copied'));
          }}
        >
          <Icon name="copy" size={14} /> Copy folder link
        </button>
      </div>
      <p className="muted small">Photos are in Rembry › files, daily backups in Rembry › backups. Google signs you in for an hour at a time; Rembry renews that quietly when you next tap, so you rarely see “Reconnect”.</p>
    </div>
  );
}

function ClientIdField({ clientId, setCid }: { clientId: string; setCid: (v: string) => void }) {
  return (
    <>
      <label className="stack">
        Google OAuth client ID
        <input value={clientId} onChange={(e) => setCid(e.target.value)} placeholder="1234567890-abc.apps.googleusercontent.com" spellCheck={false} />
      </label>
      <p className="muted small">
        Create a free OAuth client ID (type “Web application”) in Google Cloud Console with <b>{location.origin}</b> as an authorized JavaScript origin, and enable the
        Google Drive API. The README has step-by-step instructions.
      </p>
    </>
  );
}

// ---------------------------------------------------------------- fields

const SCOPES: { scope: FieldScope; title: string; help: string }[] = [
  {
    scope: 'item',
    title: 'Item details',
    help: 'Describe the product itself, shared by every unit. Switched-on fields show on every item (or only on the categories you pick); switched-off ones are still one tap away under “+ More fields”.',
  },
  { scope: 'instance', title: 'Unit details', help: 'Repeated for each unit when quantity is more than one: serial number, condition, price…' },
  { scope: 'container', title: 'Container fields', help: 'Shown on every container. Type-specific fields live under Container types.' },
];

function FieldsTab() {
  const inv = useInventory();
  return (
    <>
      {SCOPES.map(({ scope, title, help }) => {
        const list = inv.fields.filter((f) => f.scope === scope && !f.deleted).sort((a, b) => a.order - b.order);
        return (
          <section className="card" key={scope}>
            <h2 className="card-title">{title}</h2>
            <p className="muted small">{help}</p>
            <ul className="field-admin">
              {list.map((f, i) => (
                <FieldRow key={f.id} f={f} up={i > 0 ? list[i - 1] : undefined} down={list[i + 1]} />
              ))}
            </ul>
            <AddField scope={scope} order={list.length ? list[list.length - 1].order + 1 : 0} />
          </section>
        );
      })}
    </>
  );
}

function FieldRow({ f, up, down }: { f: FieldDef; up?: FieldDef; down?: FieldDef }) {
  const [label, setLabel] = useState(f.label);
  const [opts, setOpts] = useState((f.options ?? []).join(', '));
  const swap = (other?: FieldDef) => other && void saveFields([{ ...f, order: other.order }, { ...other, order: f.order }]);
  return (
    <li className={`field-admin-row ${f.enabled ? '' : 'disabled'}`}>
      <label className="switch" title={f.enabled ? 'Shown' : 'Hidden'}>
        <input type="checkbox" checked={f.enabled} onChange={(e) => void saveField({ ...f, enabled: e.target.checked }, e.target.checked ? `Show “${f.label}”` : `Hide “${f.label}”`)} />
        <span aria-hidden="true" />
        <span className="sr-only">Show {f.label}</span>
      </label>
      <input className="field-label-input" value={label} onChange={(e) => setLabel(e.target.value)} onBlur={() => label.trim() && label !== f.label && void saveField({ ...f, label: label.trim() }, 'Rename field')} aria-label="Field name" />
      <span className="muted small field-type">{FIELD_TYPES.find((t) => t.value === f.type)?.label}</span>
      {f.scope !== 'container' && <CategoryScope f={f} />}
      {f.type === 'select' && (
        <input
          className="field-opts"
          value={opts}
          onChange={(e) => setOpts(e.target.value)}
          onBlur={() => void saveField({ ...f, options: opts.split(',').map((s) => s.trim()).filter(Boolean) }, 'Edit choices')}
          placeholder="Choices, comma separated"
          aria-label={`${f.label} choices`}
        />
      )}
      <span className="row">
        <button className="icon-btn" disabled={!up} onClick={() => swap(up)} aria-label="Move up">
          ↑
        </button>
        <button className="icon-btn" disabled={!down} onClick={() => swap(down)} aria-label="Move down">
          ↓
        </button>
        {!f.builtin && (
          <button
            className="icon-btn danger"
            aria-label={`Delete ${f.label}`}
            onClick={() => confirm(`Delete the field “${f.label}”? Values already entered stay on items and still show.`) && void change(`Delete field “${f.label}”`, (w) => w.remove('fields', f.id)).then(() => done('Field deleted'))}
          >
            <Icon name="trash" size={14} />
          </button>
        )}
      </span>
    </li>
  );
}

/** Which item categories a field shows up for by default. */
function CategoryScope({ f }: { f: FieldDef }) {
  const inv = useInventory();
  const all = inv.fields.find((x) => x.key === 'category' && x.scope === 'item')?.options ?? [];
  const chosen = f.categories ?? [];
  const toggle = (c: string) => {
    const next = chosen.includes(c) ? chosen.filter((x) => x !== c) : [...chosen, c];
    void saveField({ ...f, categories: next }, `Categories for “${f.label}”`);
  };
  return (
    <details className="cat-scope">
      <summary className="small">{chosen.length ? `Only: ${chosen.join(', ')}` : 'All categories'}</summary>
      <div className="cat-scope-list">
        {all.map((c) => (
          <label key={c} className="check small">
            <input type="checkbox" checked={chosen.includes(c)} onChange={() => toggle(c)} /> {c}
          </label>
        ))}
        {chosen.length > 0 && (
          <button className="link-btn small" onClick={() => void saveField({ ...f, categories: [] }, `Categories for “${f.label}”`)}>
            Show for all categories
          </button>
        )}
      </div>
    </details>
  );
}

function AddField({ scope, order }: { scope: FieldScope; order: number }) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const add = async () => {
    if (!label.trim()) return;
    const key = uid('f');
    await saveField({ id: `field-${key}`, key, label: label.trim(), type, scope, enabled: true, builtin: false, order, createdAt: 0, updatedAt: 0, ...(type === 'select' ? { options: [] } : {}) }, `Add field “${label.trim()}”`);
    setLabel('');
    done('Field added');
  };
  return (
    <div className="row gap add-field">
      <input placeholder="New field name" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
      <select value={type} onChange={(e) => setType(e.target.value as FieldType)} aria-label="Field type">
        {FIELD_TYPES.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </select>
      <button className="btn" onClick={() => void add()} disabled={!label.trim()}>
        <Icon name="plus" size={14} /> Add field
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- container types

function TypesTab() {
  const inv = useInventory();
  const types = [...inv.types.values()].sort((a, b) => a.order - b.order);
  const add = async () => {
    const t: ContainerType = { id: uid('ctype'), name: 'New type', icon: '📦', fields: [], hiddenItemFields: [], order: types.length, createdAt: 0, updatedAt: 0 };
    await saveContainerType(t, 'Add container type');
  };
  return (
    <>
      <p className="muted small pad">
        Container types give containers their own fields (a Vehicle has a VIN; a Property has an address) and can hide item fields that don’t apply to things stored in
        them.
      </p>
      {types.map((t) => (
        <TypeCard key={t.id} t={t} />
      ))}
      <button className="btn" onClick={() => void add()}>
        <Icon name="plus" size={16} /> Add container type
      </button>
    </>
  );
}

function TypeCard({ t }: { t: ContainerType }) {
  const inv = useInventory();
  const [name, setName] = useState(t.name);
  const [icon, setIcon] = useState(t.icon);
  const used = [...inv.containers.values()].filter((c) => c.typeId === t.id).length;
  const itemFields = [...inv.allFields('item'), ...inv.allFields('instance')].filter((f) => f.enabled && f.key !== 'name');
  return (
    <details className="card">
      <summary className="card-title">
        {t.icon} {t.name} <span className="muted small">· {t.fields.length} field(s) · used by {used}</span>
      </summary>
      <div className="row gap">
        <input className="icon-input" value={icon} onChange={(e) => setIcon(e.target.value)} onBlur={() => icon !== t.icon && void saveContainerType({ ...t, icon: icon || '📦' })} aria-label="Icon (emoji)" maxLength={4} />
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== t.name && void saveContainerType({ ...t, name: name.trim() })} aria-label="Type name" />
      </div>
      <LocalFieldsEditor title="Fields on containers of this type" list={t.fields} onChange={(fields) => void saveContainerType({ ...t, fields })} />
      <div className="small muted">Item fields hidden for items stored in this type</div>
      <div className="chips">
        {itemFields.map((f) => {
          const hidden = t.hiddenItemFields.includes(f.key);
          return (
            <button
              key={f.key}
              className={`chip ${hidden ? 'chip-off' : ''}`}
              aria-pressed={hidden}
              onClick={() => void saveContainerType({ ...t, hiddenItemFields: hidden ? t.hiddenItemFields.filter((k) => k !== f.key) : [...t.hiddenItemFields, f.key] })}
            >
              {hidden ? '⊘ ' : ''}
              {f.label}
            </button>
          );
        })}
      </div>
      <button
        className="link-btn danger"
        onClick={() => confirm(`Delete type “${t.name}”? ${used} container(s) will become General.`) && void change(`Delete type “${t.name}”`, (w) => w.remove('containerTypes', t.id))}
      >
        Delete type
      </button>
    </details>
  );
}

// ---------------------------------------------------------------- general

function GeneralTab() {
  const inv = useInventory();
  const s = inv.settings;
  const save = (p: Partial<typeof s>) => change('Change settings', (w) => w.put('settings', { ...s, ...p }));
  const [theme, setThemeState] = useState<ThemePref>(getTheme());
  return (
    <section className="card">
      <div className="stack">
        Appearance
        <div className="seg" role="radiogroup" aria-label="Appearance">
          {(
            [
              ['system', '🖥️ System'],
              ['light', '☀️ Light'],
              ['dark', '🌙 Dark'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={theme === k}
              className={theme === k ? 'on' : ''}
              onClick={() => {
                setTheme(k);
                setThemeState(k);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="muted small">Saved on this device only.</span>
      </div>
      <label className="stack">
        Currency
        <select value={s.currency} onChange={(e) => void save({ currency: e.target.value })}>
          {['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK', 'MXN', 'INR', 'ZAR'].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="stack">
        Photo size (saves storage)
        <select value={s.photoMaxEdge} onChange={(e) => void save({ photoMaxEdge: Number(e.target.value) })}>
          <option value={1024}>Small: 1024 px (~120 KB)</option>
          <option value={1600}>Medium: 1600 px (~250 KB), recommended</option>
          <option value={2400}>Large: 2400 px (~600 KB)</option>
        </select>
      </label>
      <p className="muted small">Documents such as PDFs and manuals are kept as-is.</p>
    </section>
  );
}

// ---------------------------------------------------------------- history

function HistoryTab() {
  const entries = useLiveQuery(() => db.history.orderBy('seq').reverse().toArray()) ?? [];
  return (
    <section className="card">
      <h2 className="card-title">Recent changes</h2>
      <p className="muted small">The last {entries.length} changes on this device can be undone in order (Ctrl+Z / ⌘Z or the undo arrow).</p>
      <ul className="history">
        {entries.map((e) => (
          <li key={e.seq} className={e.state === 'undone' ? 'muted strike' : ''}>
            <span>{e.label}</span>
            <span className="muted small">{dateTime(e.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
