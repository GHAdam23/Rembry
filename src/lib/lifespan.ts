// End of life: when each unit is expected to wear out, from its purchase (or
// manufactured) date plus its "Life span" field.

import type { FieldValue, Instance, Item } from '../db/schema';
import { activeUnits, isEmptyValue } from './model';
import { fuzzyToDate } from './dates';

const YEAR_MS = 365.25 * 24 * 3600 * 1000;

/**
 * "10 years", "18 months", "6 mo", "5-7 yrs", "1.5", "two years" → years.
 * A bare number means years. A range uses its middle.
 */
export function parseLifespan(v: FieldValue | undefined): number | null {
  if (isEmptyValue(v)) return null;
  let s = String(v).toLowerCase().trim();
  const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, fifty: 50 };
  s = s.replace(/\b[a-z]+\b/g, (w) => (w in words ? String(words[w]) : w));
  const m = s.match(/(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*([a-z]*)/);
  if (!m) return null;
  const n = m[2] ? (parseFloat(m[1]) + parseFloat(m[2])) / 2 : parseFloat(m[1]);
  if (!(n > 0)) return null;
  const unit = m[3];
  if (unit.startsWith('mo')) return n / 12;
  if (unit.startsWith('w')) return n / 52;
  if (unit.startsWith('d')) return n / 365;
  if (unit.startsWith('h')) return null; // hours of use: can't place on a calendar
  return n;
}

export interface LifeEntry {
  item: Item;
  unit: Instance;
  /** Life span in years. */
  years: number;
  start: Date;
  end: Date;
  /** Years until the end (negative once past it). */
  left: number;
  /** Which date it counts from. */
  from: 'purchased' | 'made';
}

/** When one unit is expected to reach the end of its life, if we can tell. */
export function lifeOf(item: Item, unit: Instance, now = Date.now()): LifeEntry | null {
  const years = parseLifespan(unit.values.lifespan ?? item.values.lifespan);
  if (!years) return null;
  const bought = fuzzyToDate(unit.values.purchaseDate);
  const made = bought ? null : fuzzyToDate(unit.values.manufacturedDate);
  const start = bought ?? made;
  if (!start) return null;
  const end = new Date(start.getTime() + years * YEAR_MS);
  return { item, unit, years, start, end, left: (end.getTime() - now) / YEAR_MS, from: bought ? 'purchased' : 'made' };
}

/** How close is "coming up": a quarter of the life span, between 3 months and 2 years. */
export function warnWindow(years: number): number {
  return Math.min(2, Math.max(0.25, years / 4));
}

/** Units at or near the end of their life, the most worn out first. */
export function endOfLife(items: Item[], now = Date.now()): LifeEntry[] {
  const out: LifeEntry[] = [];
  for (const it of items)
    for (const u of activeUnits(it)) {
      const e = lifeOf(it, u, now);
      if (e && e.left <= warnWindow(e.years)) out.push(e);
    }
  return out.sort((a, b) => a.left - b.left);
}

export type LifeState = 'past' | 'soon';
export const lifeState = (e: LifeEntry): LifeState => (e.left <= 0 ? 'past' : 'soon');

function span(y: number): string {
  const a = Math.abs(y);
  if (a < 1 / 12) return 'under a month';
  const m = Math.round(a * 12);
  if (m < 12) return `${m} month${m === 1 ? '' : 's'}`;
  const r = Math.round(a * 10) / 10;
  return `${r} year${r === 1 ? '' : 's'}`;
}

/** "~1.2 years left" / "3 years past". */
export function lifeText(e: LifeEntry): string {
  return e.left > 0 ? `~${span(e.left)} left` : `${span(e.left)} past`;
}
