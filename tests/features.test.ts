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
