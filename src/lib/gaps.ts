import type { ID, Instance, Item } from '../db/schema';
import { activeUnits, isEmptyValue, itemTitle, unitValue, type Inventory } from './model';

export type GapKind = 'location' | 'photo' | 'category' | 'value' | 'serialNumber' | 'purchaseDate' | 'brand';

export interface Gap {
  key: string; // stable id for "skip"
  kind: GapKind;
  item: Item;
  unit?: Instance;
  /** "What did you pay for the Laptop?" */
  question: string;
  hint?: string;
}

/** Categories where a serial number is usually worth having. */
const SERIAL_CATS = /electronic|appliance|tool|instrument|vehicle|computer|camera|jewel|watch|bike|sport/i;

function unitLabel(item: Item, u: Instance) {
  const units = activeUnits(item);
  return units.length > 1 ? ` (unit ${units.indexOf(u) + 1} of ${units.length})` : '';
}

/** Missing details worth asking about, most useful first. Inbox items lead. */
export function findGaps(inv: Inventory, skipped: Set<string>): Gap[] {
  const out: { gap: Gap; score: number }[] = [];
  for (const it of inv.items) {
    const units = activeUnits(it);
    if (!units.length) continue;
    const t = itemTitle(it);
    const worth = units.reduce((n, u) => n + unitValue(it, u).value, 0);
    const base = (it.inbox ? 1000 : 0) + Math.min(worth, 5000) / 10;
    const add = (gap: Omit<Gap, 'item'>, weight: number) => {
      if (!skipped.has(gap.key)) out.push({ gap: { ...gap, item: it }, score: base + weight });
    };
    const cat = String(it.values.category ?? '');
    const digital = /digital/i.test(cat); // software has no shelf, serial sticker or photo
    const photos = [...it.attachments, ...units.flatMap((u) => u.attachments)].some((a) => inv.attachments.get(a)?.kind === 'photo');

    for (const u of units) {
      const ul = unitLabel(it, u);
      if (!digital && (!u.containerId || !inv.containers.has(u.containerId))) add({ key: `${u.id}:location`, kind: 'location', unit: u, question: `Where do you keep the ${t}${ul}?` }, 60);
      if (unitValue(it, u).basis === 'none')
        add({ key: `${u.id}:value`, kind: 'value', unit: u, question: `What did you pay for the ${t}${ul}?`, hint: 'Rough is fine. It counts toward your total value.' }, 50);
      if (!digital && isEmptyValue(u.values.serialNumber) && (SERIAL_CATS.test(cat) || worth >= 300))
        add({ key: `${u.id}:serialNumber`, kind: 'serialNumber', unit: u, question: `What's the serial number of the ${t}${ul}?`, hint: 'Usually on a sticker on the back or bottom. Insurers and police ask for it.' }, 30);
      if (isEmptyValue(u.values.purchaseDate) && worth >= 100)
        add({ key: `${u.id}:purchaseDate`, kind: 'purchaseDate', unit: u, question: `When did you get the ${t}${ul}?` }, 15);
    }
    if (!photos && !digital) add({ key: `${it.id}:photo`, kind: 'photo', question: `Snap a photo of the ${t}?`, hint: 'A picture is the best proof you own it.' }, 40);
    if (isEmptyValue(it.values.category)) add({ key: `${it.id}:category`, kind: 'category', question: `What kind of thing is the ${t}?` }, 35);
    if (isEmptyValue(it.values.brand) && worth >= 100 && !isEmptyValue(it.values.name))
      add({ key: `${it.id}:brand`, kind: 'brand', question: `Who makes the ${t}?` }, 10);
  }
  return out.sort((a, b) => b.score - a.score).map((x) => x.gap);
}

/** Share of the tracked details that are filled in (0-100), for a gentle progress bar. */
export function completeness(inv: Inventory, gaps: Gap[]): number {
  const units = inv.items.reduce((n, it) => n + activeUnits(it).length, 0);
  if (!units) return 100;
  const possible = units * 4 + inv.items.length * 2;
  return Math.max(0, Math.round(100 * (1 - gaps.length / possible)));
}

const SKIP_KEY = 'rembry.gapSkip';
export function loadSkipped(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SKIP_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}
export function saveSkipped(s: Set<string>) {
  localStorage.setItem(SKIP_KEY, JSON.stringify([...s].slice(-2000)));
}

export type { ID };
