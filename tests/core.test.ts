import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { RembryDB, ensureSeeded, snapshot, useDatabase, db } from '../src/db/db';
import {
  archiveInstances, change, deleteContainer, moveContainer, newContainer, newInstance, newItem,
  redo, restoreInstance, saveContainer, saveItem, undo,
} from '../src/db/ops';
import { mergeSnapshots } from '../src/sync/merge';
import { Inventory, itemTitle } from '../src/lib/model';
import { buildColumns, buildRows, toCSV } from '../src/lib/export';
import type { Snapshot } from '../src/db/schema';

let n = 0;
beforeEach(async () => {
  useDatabase(new RembryDB(`test-${n++}`));
  await ensureSeeded();
});

async function inventory() {
  const s = await snapshot();
  return new Inventory(s.items, s.containers, s.containerTypes, s.attachments, s.fields, s.settings[0]);
}

async function house() {
  const home = await saveContainer(newContainer(null, 'Home', 'ctype-property'), true);
  const garage = await saveContainer(newContainer(home.id, 'Garage', 'ctype-room'), true);
  const bin = await saveContainer(newContainer(garage.id, 'Tools Bin', 'ctype-bin'), true);
  return { home, garage, bin };
}

describe('items', () => {
  it('saves with a single field and derives a title', async () => {
    const it = newItem(null);
    it.values.brand = 'DeWalt';
    const saved = await saveItem(it, true);
    expect(saved.createdAt).toBeGreaterThan(0);
    expect(itemTitle(saved)).toBe('DeWalt');
  });
});

describe('undo / redo', () => {
  it('undoes and redoes edits in order', async () => {
    const it = newItem(null);
    it.values.name = 'Drill';
    const a = await saveItem(it, true);
    await saveItem({ ...a, values: { name: 'Hammer drill' } }, false);
    expect((await db.items.get(a.id))!.values.name).toBe('Hammer drill');
    await undo();
    expect((await db.items.get(a.id))!.values.name).toBe('Drill');
    await undo();
    expect((await db.items.get(a.id))!.deleted).toBe(true);
    await redo();
    expect((await db.items.get(a.id))!.deleted).toBeFalsy();
    expect((await db.items.get(a.id))!.values.name).toBe('Drill');
  });

  it('a new action clears the redo stack', async () => {
    const a = await saveItem({ ...newItem(null), values: { name: 'A' } }, true);
    await undo();
    await saveItem({ ...newItem(null), values: { name: 'B' } }, true);
    expect(await redo()).toBeNull();
    expect((await db.items.get(a.id))!.deleted).toBe(true);
  });
});

describe('containers', () => {
  it('refuses to move a container inside itself', async () => {
    const { home, bin } = await house();
    await expect(moveContainer(home.id, bin.id)).rejects.toThrow();
  });

  it('sums values intelligently through the hierarchy', async () => {
    const { home, garage, bin } = await house();
    const drill = newItem(bin.id);
    drill.instances[0].values = { purchasePrice: 100, replacementCost: 150 };
    await saveItem(drill, true);
    const saw = newItem(garage.id);
    saw.instances = [ { ...newInstance(garage.id), values: { purchasePrice: 50 } }, { ...newInstance(garage.id), values: {} } ];
    await saveItem(saw, true);
    const inv = await inventory();
    expect(inv.totals(bin.id, false).value).toBe(150);
    expect(inv.totals(garage.id, false).value).toBe(50);
    const deep = inv.totals(home.id, true);
    expect(deep.value).toBe(200);
    expect(deep.units).toBe(3);
    expect(deep.unvalued).toBe(1);
    expect(inv.pathString(bin.id)).toBe('Home › Garage › Tools Bin');
  });

  it('deleting a container moves its contents to the parent', async () => {
    const { garage, bin } = await house();
    const it = await saveItem({ ...newItem(bin.id), values: { name: 'Wrench' } }, true);
    await deleteContainer(bin.id, false);
    expect((await db.items.get(it.id))!.instances[0].containerId).toBe(garage.id);
    await undo();
    expect((await db.items.get(it.id))!.instances[0].containerId).toBe(bin.id);
    expect((await db.containers.get(bin.id))!.deleted).toBeFalsy();
  });
});

describe('archive', () => {
  it('keeps the original path and restores', async () => {
    const { bin } = await house();
    const it = await saveItem({ ...newItem(bin.id), values: { name: 'Drill' } }, true);
    const inv = await inventory();
    await archiveInstances(it.id, [it.instances[0].id], 'sold', 'Sold it', (c) => inv.pathString(c));
    let u = (await db.items.get(it.id))!.instances[0];
    expect(u.status).toBe('sold');
    expect(u.archivedFromPath).toBe('Home › Garage › Tools Bin');
    expect(u.containerId).toBeNull();
    await restoreInstance(it.id, u.id, u.archivedFromContainerId!);
    u = (await db.items.get(it.id))!.instances[0];
    expect(u.status).toBe('active');
    expect(u.containerId).toBe(bin.id);
  });
});

describe('merge', () => {
  const base = (): Snapshot => ({ format: 'rembry', schema: 1, exportedAt: 0, items: [], containers: [], attachments: [], fields: [], containerTypes: [], settings: [] });

  it('keeps the newest copy of each record and propagates deletes', () => {
    const local = base();
    const remote = base();
    local.items = [
      { ...newItem(null), id: 'a', values: { name: 'local-newer' }, updatedAt: 20, createdAt: 1 },
      { ...newItem(null), id: 'b', values: { name: 'local-older' }, updatedAt: 5, createdAt: 1 },
      { ...newItem(null), id: 'c', values: { name: 'local-only' }, updatedAt: 5, createdAt: 1 },
    ];
    remote.items = [
      { ...newItem(null), id: 'a', values: { name: 'remote-older' }, updatedAt: 10, createdAt: 1 },
      { ...newItem(null), id: 'b', values: { name: 'remote-deleted' }, updatedAt: 9, createdAt: 1, deleted: true },
      { ...newItem(null), id: 'd', values: { name: 'remote-only' }, updatedAt: 3, createdAt: 1 },
    ];
    const r = mergeSnapshots(local, remote);
    const byId = Object.fromEntries(r.merged.items.map((i) => [i.id, i]));
    expect(byId.a.values.name).toBe('local-newer');
    expect(byId.b.deleted).toBe(true);
    expect(byId.c.values.name).toBe('local-only');
    expect(byId.d.values.name).toBe('remote-only');
    expect(r.toLocal.items!.map((i) => i.id).sort()).toEqual(['b', 'd']);
    expect(r.remoteNeedsUpdate).toBe(true);
  });

  it('reports no upload needed when identical', () => {
    const s = base();
    s.items = [{ ...newItem(null), id: 'a', updatedAt: 5, createdAt: 1 }];
    const r = mergeSnapshots(s, JSON.parse(JSON.stringify(s)));
    expect(r.remoteNeedsUpdate).toBe(false);
    expect(r.localChanged).toBe(0);
  });
});

describe('export', () => {
  it('builds one row per unit with totals-friendly numbers', async () => {
    const { garage } = await house();
    const it = newItem(garage.id);
    it.values = { name: 'Monitor', brand: 'Dell' };
    it.instances = [
      { ...newInstance(garage.id), values: { serialNumber: 'S1', purchasePrice: 500 } },
      { ...newInstance(garage.id), values: { serialNumber: 'S2', purchasePrice: 450 } },
    ];
    await saveItem(it, true);
    const inv = await inventory();
    const opts = { containerId: null, includeSub: true, includeArchived: false, perUnit: true };
    const cols = buildColumns(inv, opts);
    const rows = buildRows(inv, opts, cols);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.cells['u:serialNumber'])).toEqual(['S1', 'S2']);
    expect(rows[0].cells._value).toBe(500);
    const grouped = buildRows(inv, { ...opts, perUnit: false }, cols);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].cells._qty).toBe(2);
    expect(grouped[0].cells._value).toBe(950);
    const csv = toCSV(rows, cols.filter((c) => ['_title', 'u:serialNumber', '_path'].includes(c.key)));
    expect(csv).toContain('Monitor,S1,Home › Garage');
  });

  it('neutralises formula-looking text in CSV', () => {
    const csv = toCSV([{ id: '1', itemId: '1', cells: { _title: '=HYPERLINK("x")' } }], [{ key: '_title', label: 'Item', group: 'Item', kind: 'text', defaultOn: true }]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('change()', () => {
  it('records nothing when nothing changed', async () => {
    await change('noop', async () => undefined);
    expect(await db.history.count()).toBe(0);
  });
});
