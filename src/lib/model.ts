import type {
  Attachment,
  Container,
  ContainerType,
  FieldDef,
  FieldValue,
  ID,
  Instance,
  Item,
  LocalFieldDef,
  Settings,
} from '../db/schema';

export const PATH_SEP = ' › ';

export function itemTitle(item: Pick<Item, 'values'>): string {
  const v = item.values;
  const s = (k: string) => (v[k] == null ? '' : String(v[k]).trim());
  return (
    s('name') ||
    [s('brand'), s('model')].filter(Boolean).join(' ') ||
    s('shortDescription') ||
    s('category') ||
    (s('upc') && `Barcode ${s('upc')}`) ||
    'Untitled item'
  );
}

export const activeUnits = (item: Item) => item.instances.filter((u) => u.status === 'active');
export const quantityOf = (item: Item) => activeUnits(item).reduce((n, u) => n + (u.qty || 1), 0);

const num = (x: FieldValue | undefined): number | null => {
  if (x === null || x === undefined || x === '') return null;
  const n = typeof x === 'number' ? x : Number(String(x).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

export type ValueBasis = 'replacement' | 'purchase' | 'retail' | 'none';

/**
 * "Intelligent" value of one unit: cost to replace if known, else purchase price,
 * else the item's current retail price. Multiplied by the unit's quantity.
 */
/** A unit is worth its current retail price (what it costs to replace), else what was paid for it. */
export function unitValue(item: Item, u: Instance): { value: number; basis: ValueBasis } {
  const qty = u.qty || 1;
  const m = num(item.values.msrp);
  if (m !== null) return { value: m * qty, basis: 'retail' };
  const r = num(u.values.replacementCost); // older records
  if (r !== null) return { value: r * qty, basis: 'retail' };
  const p = num(u.values.purchasePrice);
  if (p !== null) return { value: p * qty, basis: 'purchase' };
  return { value: 0, basis: 'none' };
}

/**
 * Reads records written by earlier versions in today's shape (nothing is written
 * back until the item is next saved): one Description instead of short/long ones,
 * tags folded into it, and a per-unit "cost to replace" becoming the item's
 * current retail price.
 */
export function normalizeItem(it: Item): Item {
  const v = it.values;
  const legacyItem = 'shortDescription' in v || 'longDescription' in v || 'tags' in v;
  const legacyUnits = it.instances.some((u) => 'replacementCost' in u.values);
  if (!legacyItem && !legacyUnits) return it;
  const values = { ...v };
  if (legacyItem) {
    const parts = [values.description, values.shortDescription, values.longDescription].filter((x) => !isEmptyValue(x)).map(String);
    if (!isEmptyValue(values.tags)) parts.push(`Tags: ${values.tags}`);
    delete values.shortDescription;
    delete values.longDescription;
    delete values.tags;
    if (parts.length) values.description = [...new Set(parts)].join('\n');
  }
  let instances = it.instances;
  if (legacyUnits) {
    const firstCost = it.instances.map((u) => u.values.replacementCost).find((x) => !isEmptyValue(x));
    if (isEmptyValue(values.msrp) && firstCost !== undefined) values.msrp = firstCost;
    instances = it.instances.map((u) => {
      if (!('replacementCost' in u.values)) return u;
      const uv = { ...u.values };
      delete uv.replacementCost;
      return { ...u, values: uv };
    });
  }
  return { ...it, values, instances };
}

export interface Totals {
  value: number;
  purchase: number;
  units: number;
  items: number;
  unvalued: number;
}

const zero = (): Totals => ({ value: 0, purchase: 0, units: 0, items: 0, unvalued: 0 });

/** Indexed, read-only view of the whole inventory, rebuilt whenever data changes. */
export class Inventory {
  containers = new Map<ID, Container>();
  children = new Map<ID | null, Container[]>();
  types = new Map<ID, ContainerType>();
  attachments = new Map<ID, Attachment>();
  items: Item[];
  /** containerId -> items with at least one active unit directly in it */
  direct = new Map<ID | null, Item[]>();
  private totalsCache = new Map<string, Totals>();

  constructor(
    items: Item[],
    containers: Container[],
    types: ContainerType[],
    attachments: Attachment[],
    public fields: FieldDef[],
    public settings: Settings,
  ) {
    for (const c of containers) if (!c.deleted) this.containers.set(c.id, c);
    for (const c of this.containers.values()) {
      const p = c.parentId && this.containers.has(c.parentId) ? c.parentId : null;
      const list = this.children.get(p) ?? [];
      list.push(c);
      this.children.set(p, list);
    }
    for (const list of this.children.values()) list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    for (const t of types) if (!t.deleted) this.types.set(t.id, t);
    for (const a of attachments) if (!a.deleted) this.attachments.set(a.id, a);
    this.items = items.filter((i) => !i.deleted).map(normalizeItem);
    for (const it of this.items) {
      const seen = new Set<ID | null>();
      for (const u of it.instances) {
        if (u.status !== 'active') continue;
        const cid = u.containerId && this.containers.has(u.containerId) ? u.containerId : null;
        if (seen.has(cid)) continue;
        seen.add(cid);
        const list = this.direct.get(cid) ?? [];
        list.push(it);
        this.direct.set(cid, list);
      }
    }
  }

  childrenOf(id: ID | null) {
    return this.children.get(id) ?? [];
  }

  path(id: ID | null): Container[] {
    const out: Container[] = [];
    const seen = new Set<ID>();
    let cur = id ? this.containers.get(id) : undefined;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      out.unshift(cur);
      cur = cur.parentId ? this.containers.get(cur.parentId) : undefined;
    }
    return out;
  }

  pathString(id: ID | null): string {
    if (!id) return 'Unassigned';
    const p = this.path(id);
    return p.length ? p.map((c) => c.name).join(PATH_SEP) : 'Unassigned';
  }

  descendants(id: ID): Set<ID> {
    const out = new Set<ID>([id]);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const ch of this.childrenOf(cur)) {
        if (!out.has(ch.id)) {
          out.add(ch.id);
          stack.push(ch.id);
        }
      }
    }
    return out;
  }

  /** Totals for units directly in a container, or in it and everything below (deep). `null` = unassigned. */
  totals(id: ID | null, deep: boolean): Totals {
    const key = `${id}:${deep}`;
    const hit = this.totalsCache.get(key);
    if (hit) return hit;
    const scope = deep && id ? this.descendants(id) : new Set<ID | null>([id]);
    const t = zero();
    for (const it of this.items) {
      let counted = false;
      for (const u of it.instances) {
        if (u.status !== 'active') continue;
        const cid = u.containerId && this.containers.has(u.containerId) ? u.containerId : null;
        if (!scope.has(cid)) continue;
        const v = unitValue(it, u);
        t.value += v.value;
        t.purchase += (num(u.values.purchasePrice) ?? 0) * (u.qty || 1);
        t.units += u.qty || 1;
        if (v.basis === 'none') t.unvalued += 1;
        if (!counted) {
          t.items += 1;
          counted = true;
        }
      }
    }
    this.totalsCache.set(key, t);
    return t;
  }

  grandTotals(): Totals {
    const t = zero();
    for (const it of this.items) {
      const units = activeUnits(it);
      if (!units.length) continue;
      t.items += 1;
      for (const u of units) {
        const v = unitValue(it, u);
        t.value += v.value;
        t.purchase += (num(u.values.purchasePrice) ?? 0) * (u.qty || 1);
        t.units += u.qty || 1;
        if (v.basis === 'none') t.unvalued += 1;
      }
    }
    return t;
  }

  /** Item/instance fields that apply in a container: global fields minus hidden ones, plus container extras (inherited). */
  itemFieldsFor(containerId: ID | null, category?: unknown): { item: FieldLike[]; instance: FieldLike[] } {
    const cat = String(category ?? '').trim().toLowerCase();
    const forCategory = (f: FieldDef) => !f.categories?.length || f.categories.some((c) => c.toLowerCase() === cat);
    let hidden: string[] = [];
    const extraItem: LocalFieldDef[] = [];
    const extraInstance: LocalFieldDef[] = [];
    let ruleFound = false;
    // Walk from the container upward; the nearest explicit rule decides hidden fields, extras accumulate.
    for (const c of [...this.path(containerId)].reverse()) {
      const r = c.itemFieldRule;
      if (r) {
        if (!ruleFound) hidden = r.hidden;
        ruleFound = true;
        for (const f of r.extraItem) if (!extraItem.some((x) => x.key === f.key)) extraItem.push(f);
        for (const f of r.extraInstance) if (!extraInstance.some((x) => x.key === f.key)) extraInstance.push(f);
      } else if (!ruleFound && c.typeId) {
        const t = this.types.get(c.typeId);
        if (t?.hiddenItemFields.length) {
          hidden = t.hiddenItemFields;
          ruleFound = true;
        }
      }
    }
    const pick = (scope: 'item' | 'instance') =>
      this.fields
        .filter((f) => f.scope === scope && f.enabled && !f.deleted && !hidden.includes(f.key) && forCategory(f))
        .sort((a, b) => a.order - b.order) as FieldLike[];
    return {
      item: [...pick('item'), ...extraItem.map((f) => ({ ...f, local: true }))],
      instance: [...pick('instance'), ...extraInstance.map((f) => ({ ...f, local: true }))],
    };
  }

  /** Every field definition a scope could use, enabled or not (for display of existing values). */
  allFields(scope: 'item' | 'instance' | 'container'): FieldDef[] {
    return this.fields.filter((f) => f.scope === scope && !f.deleted).sort((a, b) => a.order - b.order);
  }

  containerFieldsFor(c: Container): FieldLike[] {
    const global = this.fields
      .filter((f) => f.scope === 'container' && f.enabled && !f.deleted)
      .sort((a, b) => a.order - b.order) as FieldLike[];
    const t = c.typeId ? this.types.get(c.typeId) : undefined;
    return [...global, ...(t?.fields ?? []).map((f) => ({ ...f, local: true }))];
  }

  /** Label lookup for any value key (global or local field). */
  labelFor(key: string): string {
    const g = this.fields.find((f) => f.key === key && !f.deleted);
    if (g) return g.label;
    for (const c of this.containers.values()) {
      const r = c.itemFieldRule;
      const l = r && [...r.extraItem, ...r.extraInstance].find((f) => f.key === key);
      if (l) return l.label;
    }
    for (const t of this.types.values()) {
      const l = t.fields.find((f) => f.key === key);
      if (l) return l.label;
    }
    return key;
  }

  typeOf(c: Container | undefined) {
    return c?.typeId ? this.types.get(c.typeId) : undefined;
  }

  iconOf(c: Container | undefined) {
    return this.typeOf(c)?.icon ?? '📁';
  }

  /** A container's own photo (first photo attachment), shown in place of its type icon. */
  containerThumb(c: Container | undefined): string | undefined {
    for (const id of c?.attachments ?? []) {
      const a = this.attachments.get(id);
      if (a?.kind === 'photo' && a.thumb) return a.thumb;
    }
    return undefined;
  }

  coverThumb(item: Item): string | undefined {
    const ids = [item.coverId, ...item.attachments, ...item.instances.flatMap((u) => u.attachments)];
    for (const id of ids) {
      const a = id ? this.attachments.get(id) : undefined;
      if (a?.thumb) return a.thumb;
    }
    return undefined;
  }
}

export type FieldLike = LocalFieldDef & { local?: boolean; placeholder?: string };

export function isEmptyValue(v: FieldValue | undefined) {
  return v === null || v === undefined || v === '' || v === false;
}

export function hasAnyContent(item: Item): boolean {
  if (item.attachments.length) return true;
  if (Object.values(item.values).some((v) => !isEmptyValue(v))) return true;
  return item.instances.some((u) => u.attachments.length || Object.values(u.values).some((v) => !isEmptyValue(v)));
}

/** Plain-text haystack for search. */
export function searchText(item: Item, inv: Inventory): string {
  const parts: string[] = [];
  for (const v of Object.values(item.values)) if (!isEmptyValue(v)) parts.push(String(v));
  for (const u of item.instances) {
    for (const v of Object.values(u.values)) if (!isEmptyValue(v)) parts.push(String(v));
    if (u.containerId) parts.push(inv.pathString(u.containerId));
  }
  return parts.join(' \u0001 ').toLowerCase();
}
