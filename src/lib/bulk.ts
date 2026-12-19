import type { Container, ID, Item } from '../db/schema';
import { activeUnits, itemTitle, type Inventory } from './model';

/** Splits "Home › Garage / Shelf" into its names. */
export function splitPath(text: string): string[] {
  return text
    .split(/\s*(?:›|>|\/|\\|»)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

/**
 * Finds the deepest existing container for a typed path. The rest of the path is
 * returned as `missing` (to be created under `id`). A single name like "Workshop"
 * matches a container anywhere when it's unique.
 */
export function resolvePath(inv: Inventory, text: string): { id: ID | null; missing: string[] } {
  const parts = splitPath(text);
  if (!parts.length) return { id: null, missing: [] };
  let cur: ID | null = null;
  let i = 0;
  const top = inv.childrenOf(null).find((c) => same(c.name, parts[0]));
  if (top) {
    cur = top.id;
    i = 1;
  } else {
    const anywhere = [...inv.containers.values()].filter((c) => same(c.name, parts[0]));
    if (anywhere.length === 1) {
      cur = anywhere[0].id;
      i = 1;
    }
  }
  if (cur === null) return { id: null, missing: parts };
  for (; i < parts.length; i++) {
    const next: Container | undefined = inv.childrenOf(cur).find((c) => same(c.name, parts[i]));
    if (!next) break;
    cur = next.id;
  }
  return { id: cur, missing: parts.slice(i) };
}

export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

export interface DupMatch {
  item: Item;
  exact: boolean;
  where: string;
}

/** Existing items that look like the same thing as `name`. */
export function findDuplicates(inv: Inventory, name: string, limit = 3): DupMatch[] {
  const n = normName(name);
  if (n.length < 2) return [];
  const out: DupMatch[] = [];
  for (const it of inv.items) {
    const t = normName(itemTitle(it));
    if (!t) continue;
    const exact = t === n;
    const similar = !exact && Math.min(t.length, n.length) >= 4 && (t.includes(n) || n.includes(t));
    if (exact || similar) {
      const loc = activeUnits(it)[0]?.containerId ?? null;
      out.push({ item: it, exact, where: activeUnits(it).length ? inv.pathString(loc) : 'Archive' });
    }
  }
  return out.sort((a, b) => Number(b.exact) - Number(a.exact)).slice(0, limit);
}

/** Tab/newline separated text (pasted from a spreadsheet) into a grid of strings. */
export function parseGrid(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  return lines.map((l) => l.split('\t'));
}

/** "1,299.99", "$40" -> number; "" -> null; junk -> undefined. */
export function parseNumber(t: string): number | null | undefined {
  const clean = t.replace(/[\s,$€£¥]/g, '');
  if (clean === '') return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : undefined;
}
