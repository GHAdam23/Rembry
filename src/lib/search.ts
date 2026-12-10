import type { ID, Item } from '../db/schema';
import { activeUnits, Inventory, itemTitle, searchText, unitValue } from './model';

export type SortKey = 'edited' | 'added' | 'name' | 'value';
export type StatusFilter = 'active' | 'archived' | 'all';

export interface SearchState {
  q: string;
  sort: SortKey;
  category: string;
  containerId: ID | '';
  status: StatusFilter;
  photos: '' | 'with' | 'without';
  unvalued: boolean;
}

export const defaultSearch: SearchState = {
  q: '',
  sort: 'name',
  category: '',
  containerId: '',
  status: 'active',
  photos: '',
  unvalued: false,
};

export function isFiltering(s: SearchState) {
  return !!(s.q.trim() || s.category || s.containerId || s.status !== 'active' || s.photos || s.unvalued);
}

export function itemValue(it: Item) {
  return activeUnits(it).reduce((n, u) => n + unitValue(it, u).value, 0);
}

/** Filters and sorts `pool` (default: every item) by the search state. */
export function runSearch(inv: Inventory, s: SearchState, pool: Item[] = inv.items): Item[] {
  const terms = s.q.toLowerCase().split(/\s+/).filter(Boolean);
  const scope = s.containerId ? inv.descendants(s.containerId) : null;
  const out = pool.filter((it) => {
    const active = activeUnits(it).length > 0;
    const archived = it.instances.some((u) => u.status !== 'active');
    if (s.status === 'active' && !active) return false;
    if (s.status === 'archived' && !archived) return false;
    if (s.category && String(it.values.category ?? '') !== s.category) return false;
    if (scope && !it.instances.some((u) => (u.status === 'active' ? u.containerId : u.archivedFromContainerId) && scope.has((u.status === 'active' ? u.containerId : u.archivedFromContainerId)!))) return false;
    if (s.photos) {
      const has = it.attachments.length > 0 || it.instances.some((u) => u.attachments.length > 0);
      if ((s.photos === 'with') !== has) return false;
    }
    if (s.unvalued && !activeUnits(it).some((u) => unitValue(it, u).basis === 'none')) return false;
    if (terms.length) {
      const hay = searchText(it, inv);
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
  return sortItems(out, s.sort);
}

export function sortItems(items: Item[], sort: SortKey): Item[] {
  const by: Record<SortKey, (a: Item, b: Item) => number> = {
    edited: (a, b) => b.updatedAt - a.updatedAt,
    added: (a, b) => b.createdAt - a.createdAt,
    name: (a, b) => itemTitle(a).localeCompare(itemTitle(b)),
    value: (a, b) => itemValue(b) - itemValue(a),
  };
  return [...items].sort(by[sort]);
}

export function categoriesInUse(inv: Inventory): string[] {
  const set = new Set<string>();
  for (const it of inv.items) if (it.values.category) set.add(String(it.values.category));
  return [...set].sort();
}
