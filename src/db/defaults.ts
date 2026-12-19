import type { ContainerType, FieldDef, FieldScope, FieldType, LocalFieldDef, Settings } from './schema';

export const DEFAULT_CATEGORIES = [
  'Appliances',
  'Art & Decor',
  'Books & Media',
  'Clothing & Accessories',
  'Collectibles',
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

const ITEM_FIELDS: Def[] = [
  ['name', 'Name', 'text', { placeholder: 'e.g. Cordless drill' }],
  ['brand', 'Manufacturer / Brand', 'text'],
  ['model', 'Model', 'text'],
  ['category', 'Category', 'select', { options: DEFAULT_CATEGORIES }],
  ['shortDescription', 'Short description', 'text'],
  ['longDescription', 'Long description', 'longtext'],
  ['upc', 'UPC / Barcode', 'text'],
  ['tags', 'Tags', 'text', { placeholder: 'comma, separated' }],
  ['color', 'Color / Finish', 'text'],
  ['dimensions', 'Dimensions', 'text'],
  ['weight', 'Weight', 'text'],
  ['msrp', 'Current retail price', 'currency'],
  ['productUrl', 'Product link', 'url'],
];

const INSTANCE_FIELDS: Def[] = [
  ['condition', 'Condition', 'select', { options: CONDITIONS }],
  ['conditionNote', 'Condition note', 'text'],
  ['serialNumber', 'Serial number', 'text'],
  ['assetNumber', 'Asset number', 'text'],
  ['purchaseDate', 'Purchase date', 'date'],
  ['purchasePrice', 'Purchase price', 'currency'],
  ['vendor', 'Purchased from', 'text'],
  ['orderNumber', 'Receipt / order #', 'text'],
  ['replacementCost', 'Cost to replace', 'currency'],
  ['manufacturedDate', 'Manufactured date', 'date'],
  ['lifespan', 'Life span', 'text', { placeholder: 'e.g. 10 years' }],
  ['warrantyExpires', 'Warranty expires', 'date'],
  ['style', 'Style', 'text'],
  ['size', 'Size', 'text'],
  ['owner', 'Owner / used by', 'text'],
  ['notes', 'Notes', 'longtext'],
];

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
