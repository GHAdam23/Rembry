import type { ContainerType, FieldDef, FieldScope, FieldType, LocalFieldDef, Settings } from './schema';

export const DEFAULT_CATEGORIES = [
  'Appliances',
  'Art & Decor',
  'Books & Media',
  'Clothing & Accessories',
  'Collectibles',
  'Digital Assets',
  'Electronics',
  'Furniture',
  'Jewelry & Watches',
  'Kitchenware',
  'Musical Instruments',
  'Outdoor & Garden',
  'Sports & Fitness',
  'Tools & Hardware',
  'Toys & Games',
  'Vehicles & Parts',
  'Other',
];

export const CONDITIONS = ['New', 'Like new', 'Good', 'Fair', 'Poor', 'Not working'];

type Def = [key: string, label: string, type: FieldType, extra?: Partial<FieldDef>];

export const CLOTHING = ['Clothing & Accessories', 'Jewelry & Watches'];
export const POWER_TYPES = ['Electric', 'Gas', 'Battery', 'Propane', 'Wood'];

const ITEM_FIELDS: Def[] = [
  ['name', 'Name', 'text', { placeholder: 'e.g. Cordless drill' }],
  ['brand', 'Manufacturer / Brand', 'text'],
  ['model', 'Model', 'text'],
  ['category', 'Category', 'select', { options: DEFAULT_CATEGORIES }],
  ['description', 'Description', 'longtext', { id: 'field-item-description' }],
  ['upc', 'UPC / Barcode', 'text'],
  ['color', 'Color / Finish', 'text', { enabled: false }],
  ['dimensions', 'Dimensions', 'text', { enabled: false }],
  ['weight', 'Weight', 'text', { enabled: false }],
  ['msrp', 'Current retail price', 'currency', { placeholder: 'What it would cost to replace' }],
  ['productUrl', 'Product link', 'url'],
  ['powerType', 'Power / fuel', 'select', { options: POWER_TYPES, categories: ['Appliances'] }],
  ['vin', 'VIN', 'text', { categories: ['Vehicles & Parts'] }],
  ['licensePlate', 'License plate', 'text', { categories: ['Vehicles & Parts'] }],
  ['insurancePolicy', 'Insurance policy #', 'text', { categories: ['Vehicles & Parts'] }],
  ['activationCode', 'Activation code / license key', 'text', { categories: ['Digital Assets'] }],
  ['installedOn', 'Installed on', 'items', { categories: ['Digital Assets'], placeholder: 'Devices it is installed on' }],
];

const INSTANCE_FIELDS: Def[] = [
  ['condition', 'Condition', 'select', { options: CONDITIONS }],
  ['conditionNote', 'Condition note', 'text'],
  ['serialNumber', 'Serial number', 'text'],
  ['assetNumber', 'Asset number', 'text', { enabled: false }],
  ['purchaseDate', 'Purchase date', 'date'],
  ['purchasePrice', 'Purchase price', 'currency'],
  ['vendor', 'Purchased from', 'text'],
  ['orderNumber', 'Receipt / order #', 'text', { enabled: false }],
  ['manufacturedDate', 'Manufactured date', 'date'],
  ['lifespan', 'Life span', 'text', { placeholder: 'e.g. 10 years' }],
  ['warrantyExpires', 'Warranty expires', 'date'],
  ['style', 'Style', 'text', { categories: CLOTHING }],
  ['size', 'Size', 'text', { categories: CLOTHING }],
  ['owner', 'Owner / used by', 'text', { enabled: false }],
  ['notes', 'Notes', 'longtext'],
];

/** Built-in fields removed in later versions (kept as tombstones on existing installs). */
export const RETIRED_FIELDS = ['field-shortDescription', 'field-longDescription', 'field-tags', 'field-replacementCost'];

/** Settings for built-in fields that changed after release, applied once to existing installs. */
export const FIELD_PATCHES_V2: Record<string, Partial<FieldDef>> = {
  'field-style': { categories: CLOTHING },
  'field-size': { categories: CLOTHING },
  'field-color': { enabled: false },
  'field-dimensions': { enabled: false },
  'field-weight': { enabled: false },
  'field-assetNumber': { enabled: false },
  'field-orderNumber': { enabled: false },
  'field-owner': { enabled: false },
  'field-msrp': { placeholder: 'What it would cost to replace' },
};

const CONTAINER_FIELDS: Def[] = [['description', 'Description', 'text']];

function build(defs: Def[], scope: FieldScope, t: number): FieldDef[] {
  return defs.map(([key, label, type, extra], i) => ({
    id: `field-${key}`,
    key,
    label,
    type,
    scope,
    enabled: true,
    builtin: true,
    order: i,
    createdAt: t,
    updatedAt: t,
    ...extra,
  }));
}

export function defaultFields(t = 0): FieldDef[] {
  return [
    ...build(ITEM_FIELDS, 'item', t),
    ...build(INSTANCE_FIELDS, 'instance', t),
    ...build(CONTAINER_FIELDS, 'container', t),
  ];
}

const f = (key: string, label: string, type: FieldType = 'text', options?: string[]): LocalFieldDef => ({
  key,
  label,
  type,
  ...(options ? { options } : {}),
});

export function defaultContainerTypes(t = 0): ContainerType[] {
  const types: Omit<ContainerType, 'createdAt' | 'updatedAt' | 'order'>[] = [
    {
      id: 'ctype-property',
      name: 'Property',
      icon: '🏠',
      fields: [f('address', 'Address'), f('policyNumber', 'Insurance policy #'), f('insurer', 'Insurer')],
      hiddenItemFields: [],
    },
    { id: 'ctype-room', name: 'Room', icon: '🚪', fields: [f('floor', 'Floor / level')], hiddenItemFields: [] },
    { id: 'ctype-area', name: 'Area', icon: '📍', fields: [], hiddenItemFields: [] },
    { id: 'ctype-furniture', name: 'Furniture / Shelf', icon: '🗄️', fields: [], hiddenItemFields: [] },
    {
      id: 'ctype-bin',
      name: 'Bin / Box',
      icon: '📦',
      fields: [f('label', 'Label / tag'), f('binColor', 'Color')],
      hiddenItemFields: [],
    },
    {
      id: 'ctype-closet',
      name: 'Closet / Wardrobe',
      icon: '👕',
      fields: [],
      hiddenItemFields: ['assetNumber', 'serialNumber', 'manufacturedDate', 'upc'],
    },
    {
      id: 'ctype-vehicle',
      name: 'Vehicle',
      icon: '🚗',
      fields: [f('vin', 'VIN'), f('plate', 'License plate'), f('year', 'Year', 'number')],
      hiddenItemFields: [],
    },
    { id: 'ctype-work', name: 'Work', icon: '💼', fields: [f('employer', 'Employer / office')], hiddenItemFields: [] },
    { id: 'ctype-storage', name: 'Off-site storage', icon: '🏢', fields: [f('unit', 'Unit #'), f('accessCode', 'Access notes')], hiddenItemFields: [] },
  ];
  return types.map((x, i) => ({ ...x, order: i, createdAt: t, updatedAt: t }));
}

export const SETTINGS_ID = 'settings';

export function defaultSettings(t = 0): Settings {
  return { id: SETTINGS_ID, currency: 'USD', photoMaxEdge: 1600, photoQuality: 0.72, createdAt: t, updatedAt: t };
}
