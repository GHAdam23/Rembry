// Core data model for Rembry.
// Every synced record carries id/createdAt/updatedAt/deleted so records can be
// merged one by one across devices (last writer wins, deletes kept as tombstones).

export type ID = string;

export interface BaseRecord {
  id: ID;
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

export type FieldType =
  | 'items'
  | 'text'
  | 'longtext'
  | 'number'
  | 'currency'
  | 'date'
  | 'url'
  | 'select'
  | 'checkbox';

/** Where a field applies. `item` = master banner, `instance` = per-unit details, `container` = on every container. */
export type FieldScope = 'item' | 'instance' | 'container';

export type FieldValue = string | number | boolean | null;

export interface FieldDef extends BaseRecord {
  /** Stable key used to store values. Built-in keys are fixed; custom keys are generated. */
  key: string;
  label: string;
  type: FieldType;
  scope: FieldScope;
  enabled: boolean;
  builtin: boolean;
  order: number;
  options?: string[];
  /** Hint shown in empty inputs. */
  placeholder?: string;
  /** Only shown by default for items in these categories (empty = all). */
  categories?: string[];
}

/** A field defined locally on a container type (only shows for containers of that type). */
export interface LocalFieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
}

export interface ContainerType extends BaseRecord {
  name: string;
  icon: string;
  /** Fields only containers of this type have. */
  fields: LocalFieldDef[];
  /** Global item/instance field keys hidden by default for items stored in containers of this type. */
  hiddenItemFields: string[];
  order: number;
}

export interface ItemFieldRule {
  /** Global item/instance field keys hidden for items in this container (and below, unless overridden). */
  hidden: string[];
  /** Extra fields shown for items in this container (and below). Stored in item/instance values. */
  extraItem: LocalFieldDef[];
  extraInstance: LocalFieldDef[];
}

export interface Container extends BaseRecord {
  name: string;
  parentId: ID | null;
  typeId: ID | null;
  values: Record<string, FieldValue>;
  attachments: ID[];
  notes: string;
  /** Optional per-container item field customization; inherited by sub-containers. */
  itemFieldRule?: ItemFieldRule | null;
  order: number;
  /** Set while this container (and everything in it) is lent out. */
  loan?: Loan | null;
}

export type InstanceStatus =
  | 'active'
  | 'lost'
  | 'stolen'
  | 'sold'
  | 'donated'
  | 'gifted'
  | 'discarded'
  | 'damaged'
  | 'returned';

export const ARCHIVE_STATUSES: { value: InstanceStatus; label: string }[] = [
  { value: 'lost', label: 'Lost' },
  { value: 'stolen', label: 'Stolen' },
  { value: 'sold', label: 'Sold' },
  { value: 'donated', label: 'Donated' },
  { value: 'gifted', label: 'Gifted' },
  { value: 'discarded', label: 'Discarded' },
  { value: 'damaged', label: 'Damaged / destroyed' },
  { value: 'returned', label: 'Returned' },
];

/** Something lent out. Dates are local calendar dates, YYYY-MM-DD. */
export interface Loan {
  to: string;
  since: string;
  due: string | null;
  note?: string;
}

/** One physical unit of an item. Items with quantity N tracked individually have N instances. */
export interface Instance {
  id: ID;
  containerId: ID | null;
  /** Units this instance represents. 1 when tracked individually; >1 for identical bulk units. */
  qty: number;
  values: Record<string, FieldValue>;
  attachments: ID[];
  status: InstanceStatus;
  archivedAt?: number;
  archivedFromContainerId?: ID | null;
  /** Path snapshot (e.g. "Home › Garage › Tools Bin") taken when archived, so it stays readable even if containers change. */
  archivedFromPath?: string;
  archiveNote?: string;
  /** Set while this unit is lent out. */
  loan?: Loan | null;
}

export interface Item extends BaseRecord {
  values: Record<string, FieldValue>;
  attachments: ID[];
  instances: Instance[];
  /** false = quantity is one shared record of identical units (e.g. 40 screws). */
  trackIndividually: boolean;
  coverId?: ID | null;
  /** Quick-added and still waiting for details. */
  inbox?: boolean;
}

export type AttachmentKind = 'photo' | 'document';

export interface Attachment extends BaseRecord {
  name: string;
  mime: string;
  size: number;
  kind: AttachmentKind;
  /** Small JPEG data URL for lists (photos only). */
  thumb?: string;
  /** Google Drive file id once uploaded. */
  driveId?: string;
}

export interface Settings extends BaseRecord {
  currency: string;
  /** Longest edge in px for photos stored from camera/uploads. */
  photoMaxEdge: number;
  photoQuality: number;
}

/** Locally stored file bytes (never in the synced JSON). */
export interface BlobRow {
  id: ID;
  blob: Blob;
}

export type SyncedTable = 'items' | 'containers' | 'attachments' | 'fields' | 'containerTypes' | 'settings';
export const SYNCED_TABLES: SyncedTable[] = ['items', 'containers', 'attachments', 'fields', 'containerTypes', 'settings'];

export interface Snapshot {
  format: 'rembry';
  schema: 1;
  exportedAt: number;
  items: Item[];
  containers: Container[];
  attachments: Attachment[];
  fields: FieldDef[];
  containerTypes: ContainerType[];
  settings: Settings[];
}
