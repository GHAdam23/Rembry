import Dexie, { type Table } from 'dexie';
import type {
  Attachment,
  BlobRow,
  Container,
  ContainerType,
  FieldDef,
  Item,
  Settings,
  Snapshot,
  SyncedTable,
} from './schema';
import { SYNCED_TABLES } from './schema';
import { defaultContainerTypes, defaultFields, defaultSettings } from './defaults';

export interface HistoryChange {
  table: SyncedTable;
  id: string;
  before: unknown | null;
  after: unknown | null;
}

export interface HistoryEntry {
  seq?: number;
  label: string;
  at: number;
  changes: HistoryChange[];
  /** 'done' entries can be undone; 'undone' entries can be redone. */
  state: 'done' | 'undone';
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export class RembryDB extends Dexie {
  items!: Table<Item, string>;
  containers!: Table<Container, string>;
  attachments!: Table<Attachment, string>;
  fields!: Table<FieldDef, string>;
  containerTypes!: Table<ContainerType, string>;
  settings!: Table<Settings, string>;
  blobs!: Table<BlobRow, string>;
  history!: Table<HistoryEntry, number>;
  meta!: Table<MetaRow, string>;

  constructor(name = 'rembry') {
    super(name);
    this.version(1).stores({
      items: 'id, updatedAt, createdAt',
      containers: 'id, parentId, updatedAt',
      attachments: 'id, updatedAt',
      fields: 'id, key, scope',
      containerTypes: 'id',
      settings: 'id',
      blobs: 'id',
      history: '++seq, state',
      meta: 'key',
    });
  }
}

export let db = new RembryDB();

/** For tests: swap in a fresh database. */
export function useDatabase(next: RembryDB) {
  db = next;
}

export function table(name: SyncedTable): Table<any, string> {
  return db.table(name);
}

let lastStamp = 0;
/** Monotonic timestamp so two edits in the same millisecond still order correctly. */
export function stamp(): number {
  const t = Date.now();
  lastStamp = t > lastStamp ? t : lastStamp + 1;
  return lastStamp;
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMeta(key: string, value: unknown) {
  await db.meta.put({ key, value });
}

/** Seeds default fields, container types and settings on first run. */
export async function ensureSeeded() {
  await db.transaction('rw', [db.fields, db.containerTypes, db.settings], async () => {
    if ((await db.fields.count()) === 0) await db.fields.bulkPut(defaultFields(0));
    if ((await db.containerTypes.count()) === 0) await db.containerTypes.bulkPut(defaultContainerTypes(0));
    if ((await db.settings.count()) === 0) await db.settings.put(defaultSettings(0));
  });
}

export async function snapshot(): Promise<Snapshot> {
  const [items, containers, attachments, fields, containerTypes, settings] = await Promise.all(
    SYNCED_TABLES.map((t) => table(t).toArray()),
  );
  return {
    format: 'rembry',
    schema: 1,
    exportedAt: Date.now(),
    items,
    containers,
    attachments,
    fields,
    containerTypes,
    settings,
  } as Snapshot;
}
