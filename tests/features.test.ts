import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { RembryDB, ensureSeeded, snapshot, useDatabase, db } from '../src/db/db';
import { bulkAdd, lendContainer, lendUnits, newContainer, newItem, quickAddItems, saveContainer, saveItem, undo } from '../src/db/ops';
import { Inventory } from '../src/lib/model';
import { findDuplicates, parseGrid, resolvePath, splitPath } from '../src/lib/bulk';
import { allLoans, containerLoan, daysUntil, dueText, loanICS, loanState, today } from '../src/lib/loans';
import { serialCandidates } from '../src/lib/serial';
import { findGaps } from '../src/lib/gaps';

let n = 0;
beforeEach(async () => {
  useDatabase(new RembryDB(`feat-${n++}`));
  await ensureSeeded();
});

async function inventory() {
  const s = await snapshot();
  return new Inventory(s.items, s.containers, s.containerTypes, s.attachments, s.fields, s.settings[0]);
}

async function house() {
  const home = await saveContainer(newContainer(null, 'Home', 'ctype-property'), true);
  const garage = await saveContainer(newContainer(home.id, 'Garage', 'ctype-room'), true);
  return { home, garage };
}

const inDays = (k: number) => {
  const d = new Date();
  d.setDate(d.getDate() + k);
  return today(d);
};

describe('defaults', () => {
  it('has a Work container type, added to existing installs too', async () => {
    expect((await db.containerTypes.get('ctype-work'))?.icon).toBe('💼');
    await db.containerTypes.delete('ctype-work');
    await ensureSeeded();
    expect(await db.containerTypes.get('ctype-work')).toBeTruthy();
  });
});

describe('quick add & bulk', () => {
  it('quick-adds names into the inbox', async () => {
    const made = await quickAddItems(['Lamp', '  ', 'Kettle']);
    expect(made.map((m) => m.values.name)).toEqual(['Lamp', 'Kettle']);
    const inv = await inventory();
    expect(inv.items.filter((i) => i.inbox)).toHaveLength(2);
  });

  it('resolves typed paths and finds what is missing', async () => {
    const { home, garage } = await house();
    const inv = await inventory();
    expect(splitPath('Home › Garage / Shelf')).toEqual(['Home', 'Garage', 'Shelf']);
    expect(resolvePath(inv, 'home > garage')).toEqual({ id: garage.id, missing: [] });
    expect(resolvePath(inv, 'Garage')).toEqual({ id: garage.id, missing: [] });
    expect(resolvePath(inv, 'Home › Shed › Hooks')).toEqual({ id: home.id, missing: ['Shed', 'Hooks'] });
    expect(resolvePath(inv, 'Cabin')).toEqual({ id: null, missing: ['Cabin'] });
  });

  it('bulk adds items, creates places once, and adds units to existing items', async () => {
    const { home } = await house();
    const saw = await saveItem({ ...newItem(null), values: { name: 'Table Saw' } }, true);
    const inv = await inventory();
    expect(findDuplicates(inv, 'table-saw')[0]).toMatchObject({ exact: true });
    expect(findDuplicates(inv, 'Saw')).toHaveLength(0);
    const shed = resolvePath(inv, 'Home › Shed');
    const res = await bulkAdd([
      { location: shed, qty: 2, itemValues: { name: 'Rake' }, unitValues: { purchasePrice: 20 }, attachmentIds: [], inbox: true },
      { location: shed, qty: 1, itemValues: { name: 'Shovel' }, unitValues: {}, attachmentIds: [] },
      { location: { id: home.id, missing: [] }, qty: 1, itemValues: { name: 'Table Saw' }, unitValues: {}, attachmentIds: [], unitOf: saw.id },
    ]);
    expect(res).toEqual({ items: 2, units: 1, containers: 1 });
    const after = await inventory();
    const sheds = [...after.containers.values()].filter((c) => c.name === 'Shed');
    expect(sheds).toHaveLength(1);
    expect(after.items.find((i) => i.id === saw.id)!.instances).toHaveLength(2);
    expect(after.items.find((i) => i.values.name === 'Rake')!.instances[0].qty).toBe(2);
    // one undo step
    await undo();
    expect((await inventory()).items).toHaveLength(1);
  });

  it('parses pasted spreadsheet text', () => {
    expect(parseGrid('a\tb\r\nc\td\n\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
});

describe('loans', () => {
  it('computes due states and text', () => {
    expect(daysUntil(inDays(3))).toBe(3);
    expect(loanState({ to: 'A', since: today(), due: inDays(-1) })).toBe('overdue');
    expect(loanState({ to: 'A', since: today(), due: inDays(2) })).toBe('due-soon');
    expect(loanState({ to: 'A', since: today(), due: inDays(20) })).toBe('out');
    expect(loanState({ to: 'A', since: today(), due: null })).toBe('out');
    expect(dueText({ to: 'A', since: today(), due: today() })).toBe('due today');
    expect(dueText({ to: 'A', since: today(), due: inDays(-3) })).toBe('3 days overdue');
  });

  it('lends units and containers, lists them most urgent first', async () => {
    const { garage } = await house();
    const it = await saveItem({ ...newItem(garage.id), values: { name: 'Drill' } }, true);
    await lendUnits(it.id, 'all', { to: 'Sam', since: today(), due: inDays(10) });
    await lendContainer(garage.id, { to: 'Pat', since: today(), due: inDays(-2) });
    const inv = await inventory();
    const loans = allLoans(inv);
    expect(loans.map((l) => l.title)).toEqual(['Garage', 'Drill']);
    expect(containerLoan(inv, garage.id)?.by.name).toBe('Garage');
    await lendUnits(it.id, 'all', null);
    expect(allLoans(await inventory())).toHaveLength(1);
  });

  it('writes a calendar file with alarms', () => {
    const ics = loanICS('Drill, cordless', { to: 'Sam', since: '2026-01-01', due: '2026-01-15' });
    expect(ics).toContain('DTSTART;VALUE=DATE:20260115');
    expect(ics).toContain('DTEND;VALUE=DATE:20260116');
    expect(ics).toContain('SUMMARY:Get back: Drill\\, cordless (Sam)');
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
  });
});

describe('serial label reading', () => {
  it('prefers labelled serials over model numbers', () => {
    const text = 'ACME Corp\nModel No: XR-200\nS/N: 4CE0460D0G\nMade in USA 120V 60Hz';
    expect(serialCandidates(text)[0]).toBe('4CE0460D0G');
    expect(serialCandidates(text)).not.toContain('Made');
  });
  it('reads real OCR output from a tool label', () => {
    // Text tesseract produced for a generated label image.
    const ocr = 'ACME Power Tools\n\nModel: XR-200 120V~ 60Hz 6A\n\nS/N: 4CE0460D0G\n\nMade in USA\n';
    expect(serialCandidates(ocr)[0]).toBe('4CE0460D0G');
  });
  it('handles a value on the line after the label, and barcodes', () => {
    expect(serialCandidates('SERIAL NUMBER\nABC123456\n')[0]).toBe('ABC123456');
    expect(serialCandidates('nothing here', ['SN99887766'])).toEqual(['SN99887766']);
  });
});

describe('gaps', () => {
  it('asks about missing details, inbox items first', async () => {
    await saveItem({ ...newItem(null), values: { name: 'Old TV', category: 'Electronics' } }, true);
    await quickAddItems(['Mystery box']);
    const gaps = findGaps(await inventory(), new Set());
    expect(gaps[0].item.values.name).toBe('Mystery box');
    expect(gaps.some((g) => g.kind === 'serialNumber' && g.item.values.name === 'Old TV')).toBe(true);
    const skip = new Set([gaps[0].key]);
    expect(findGaps(await inventory(), skip).some((g) => g.key === gaps[0].key)).toBe(false);
  });
});

import { formatFuzzyDate, parseFuzzyDate } from '../src/lib/dates';
import { normalizeItem, unitValue } from '../src/lib/model';

describe('fuzzy dates', () => {
  const p = (s: string) => parseFuzzyDate(s, false);
  it('understands years, months and full dates in many forms', () => {
    expect(p('2021')).toBe('2021');
    expect(p('June 2021')).toBe('2021-06');
    expect(p("jun '21")).toBe('2021-06');
    expect(p('6/2021')).toBe('2021-06');
    expect(p('2021-06')).toBe('2021-06');
    expect(p('June 6 2021')).toBe('2021-06-06');
    expect(p('June 6th, 2021')).toBe('2021-06-06');
    expect(p('6 June 2021')).toBe('2021-06-06');
    expect(p('6/12/2021')).toBe('2021-06-12');
    expect(parseFuzzyDate('6/12/2021', true)).toBe('2021-12-06');
    expect(p('25/12/2021')).toBe('2021-12-25');
    expect(p('2021-06-06')).toBe('2021-06-06');
    expect(p('Sept 2020')).toBe('2020-09');
    expect(p('Feb 30 2021')).toBeNull();
    expect(p('whenever')).toBeNull();
  });
  it('shows partial dates without inventing precision', () => {
    expect(formatFuzzyDate('2021')).toBe('2021');
    expect(formatFuzzyDate('2021-06')).toMatch(/2021/);
    expect(formatFuzzyDate('2021-06')).not.toMatch(/\b1\b/);
  });
});

describe('field model v2', () => {
  it('retires old fields and limits style/size to clothing on existing installs', async () => {
    await db.fields.put({ ...(await db.fields.get('field-description'))!, id: 'field-tags', key: 'tags', label: 'Tags', scope: 'item', deleted: false });
    await db.meta.delete('fieldsRev');
    await ensureSeeded();
    expect((await db.fields.get('field-tags'))?.deleted).toBe(true);
    expect((await db.fields.get('field-size'))?.categories).toContain('Jewelry & Watches');
    expect((await db.fields.get('field-color'))?.enabled).toBe(false);
    expect((await db.fields.get('field-category'))?.options).toContain('Digital Assets');
    const inv = await inventory();
    expect(inv.itemFieldsFor(null, 'Electronics').instance.some((f) => f.key === 'size')).toBe(false);
    expect(inv.itemFieldsFor(null, 'Clothing & Accessories').instance.some((f) => f.key === 'size')).toBe(true);
    expect(inv.itemFieldsFor(null, 'Appliances').item.some((f) => f.key === 'powerType')).toBe(true);
  });

  it('reads older items in the new shape and values them by retail price first', () => {
    const old = { ...newItem(null), values: { name: 'TV', shortDescription: '65 inch', longDescription: 'OLED', tags: 'den' } };
    old.instances[0].values = { purchasePrice: 1800, replacementCost: 1500 };
    const it = normalizeItem(old);
    expect(it.values.description).toBe('65 inch\nOLED\nTags: den');
    expect(it.values.msrp).toBe(1500);
    expect('replacementCost' in it.instances[0].values).toBe(false);
    expect(unitValue(it, it.instances[0])).toEqual({ value: 1500, basis: 'retail' });
    const paid = { ...newItem(null), values: { name: 'Lamp' } };
    paid.instances[0].values = { purchasePrice: 40 };
    expect(unitValue(paid, paid.instances[0])).toEqual({ value: 40, basis: 'purchase' });
  });
});

import { endOfLife, lifeOf, lifeText, parseLifespan, warnWindow } from '../src/lib/lifespan';

describe('life span', () => {
  it('parses life spans', () => {
    expect(parseLifespan('10 years')).toBe(10);
    expect(parseLifespan('18 months')).toBe(1.5);
    expect(parseLifespan('5-7 yrs')).toBe(6);
    expect(parseLifespan('two years')).toBe(2);
    expect(parseLifespan('8')).toBe(8);
    expect(parseLifespan('5000 hours')).toBeNull();
    expect(parseLifespan('')).toBeNull();
    expect(parseLifespan('forever')).toBeNull();
  });
  it('finds units near or past their end', () => {
    const now = new Date('2026-12-20').getTime();
    const mk = (values: Record<string, string>) =>
      ({ id: Math.random().toString(), values: { name: 'x' }, attachments: [], trackIndividually: true, instances: [{ id: 'u' + Math.random(), containerId: null, qty: 1, values, attachments: [], status: 'active' }] }) as never;
    const old = mk({ purchaseDate: '2015', lifespan: '10 years' });
    const soon = mk({ purchaseDate: '2018-06', lifespan: '10 years' });
    const fresh = mk({ purchaseDate: '2025-01-01', lifespan: '10 years' });
    const made = mk({ manufacturedDate: '2020-01-01', lifespan: '6 years' });
    const none = mk({ lifespan: '10 years' });
    const rows = endOfLife([fresh, soon, old, made, none], now);
    expect(rows.map((r) => r.item)).toEqual([old, made, soon]);
    expect(rows[0].left).toBeLessThan(0);
    expect(lifeText(rows[0])).toMatch(/years? past/);
    expect(lifeText(rows[2])).toMatch(/^~1\.\d years left/);
    expect(rows[1].from).toBe('made');
    expect(lifeOf((fresh as { instances: never[] } as never), (fresh as { instances: never[] }).instances[0], now)!.left).toBeGreaterThan(8);
    expect(warnWindow(3)).toBe(0.75);
    expect(warnWindow(40)).toBe(2);
  });
});
