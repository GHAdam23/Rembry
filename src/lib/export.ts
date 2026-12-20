import type { FieldValue, ID, Instance, Item } from '../db/schema';
import { driveViewUrl } from '../sync/drive';
import { Inventory, itemTitle, unitValue } from './model';

export type ColKind = 'text' | 'number' | 'currency' | 'date';

export interface ExportColumn {
  key: string;
  label: string;
  group: 'Item' | 'Unit' | 'Location' | 'Value' | 'Record';
  kind: ColKind;
  defaultOn: boolean;
}

export interface ExportRow {
  id: string;
  itemId: ID;
  cells: Record<string, string | number | null>;
}

export interface ExportOptions {
  containerId: ID | null; // null = whole inventory
  includeSub: boolean;
  includeArchived: boolean;
  perUnit: boolean;
}

const kindOf = (t: string): ColKind => (t === 'currency' ? 'currency' : t === 'number' ? 'number' : t === 'date' ? 'date' : 'text');

export function buildColumns(inv: Inventory, opts: ExportOptions): ExportColumn[] {
  const cols: ExportColumn[] = [];
  const seen = new Set<string>();
  const add = (c: ExportColumn) => {
    if (!seen.has(c.key)) {
      seen.add(c.key);
      cols.push(c);
    }
  };
  add({ key: '_title', label: 'Item', group: 'Item', kind: 'text', defaultOn: true });
  const usedKeys = new Set<string>();
  for (const it of inv.items) {
    Object.keys(it.values).forEach((k) => usedKeys.add('i:' + k));
    it.instances.forEach((u) => Object.keys(u.values).forEach((k) => usedKeys.add('u:' + k)));
  }
  const defaultOnItem = new Set(['brand', 'model', 'category', 'description', 'upc']);
  const defaultOnUnit = new Set(['serialNumber', 'condition', 'purchaseDate', 'purchasePrice', 'replacementCost', 'vendor']);
  for (const f of inv.allFields('item')) {
    if (!f.enabled && !usedKeys.has('i:' + f.key)) continue;
    add({ key: 'i:' + f.key, label: f.label, group: 'Item', kind: kindOf(f.type), defaultOn: defaultOnItem.has(f.key) });
  }
  add({ key: '_qty', label: 'Quantity', group: 'Item', kind: 'number', defaultOn: true });
  for (const f of inv.allFields('instance')) {
    if (!f.enabled && !usedKeys.has('u:' + f.key)) continue;
    add({ key: 'u:' + f.key, label: f.label, group: 'Unit', kind: kindOf(f.type), defaultOn: defaultOnUnit.has(f.key) });
  }
  // Container-specific extra fields that have values
  for (const k of usedKeys) {
    const [scope, key] = [k.slice(0, 1), k.slice(2)];
    if (!seen.has(k)) add({ key: k, label: inv.labelFor(key), group: scope === 'i' ? 'Item' : 'Unit', kind: 'text', defaultOn: false });
  }
  add({ key: '_path', label: 'Location', group: 'Location', kind: 'text', defaultOn: true });
  add({ key: '_container', label: 'Container', group: 'Location', kind: 'text', defaultOn: false });
  add({ key: '_value', label: 'Value', group: 'Value', kind: 'currency', defaultOn: true });
  add({ key: '_basis', label: 'Value basis', group: 'Value', kind: 'text', defaultOn: false });
  if (opts.includeArchived) {
    add({ key: '_status', label: 'Status', group: 'Record', kind: 'text', defaultOn: true });
    add({ key: '_archivedAt', label: 'Archived on', group: 'Record', kind: 'date', defaultOn: true });
    add({ key: '_archivedNote', label: 'Archive note', group: 'Record', kind: 'text', defaultOn: false });
  }
  add({ key: '_files', label: 'Photos & documents (count)', group: 'Record', kind: 'number', defaultOn: false });
  add({ key: '_links', label: 'File links (Google Drive)', group: 'Record', kind: 'text', defaultOn: false });
  add({ key: '_created', label: 'Date added', group: 'Record', kind: 'date', defaultOn: false });
  add({ key: '_updated', label: 'Last edited', group: 'Record', kind: 'date', defaultOn: false });
  return cols;
}

const BASIS: Record<string, string> = { replacement: 'Current retail price', purchase: 'Purchase price', retail: 'Current retail price', none: '' };
const iso = (ts?: number) => (ts ? new Date(ts).toISOString().slice(0, 10) : null);

function cell(v: FieldValue | undefined): string | number | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return v;
}

function numCell(v: FieldValue | undefined): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Which units an export covers. */
export function unitInScope(inv: Inventory, opts: ExportOptions): (u: Instance) => boolean {
  const scope = opts.containerId ? (opts.includeSub ? inv.descendants(opts.containerId) : new Set([opts.containerId])) : null;
  return (u: Instance) => {
    if (u.status === 'active') return !scope || (!!u.containerId && scope.has(u.containerId));
    if (!opts.includeArchived) return false;
    return !scope || (!!u.archivedFromContainerId && scope.has(u.archivedFromContainerId));
  };
}

export function buildRows(inv: Inventory, opts: ExportOptions, cols: ExportColumn[]): ExportRow[] {
  const inScope = unitInScope(inv, opts);
  const refKeys = new Set(inv.fields.filter((f) => f.type === 'items').map((f) => f.key));
  const fileLinks = (it: Item, units: Instance[]) =>
    [...it.attachments, ...units.flatMap((u) => u.attachments)]
      .map((id) => inv.attachments.get(id))
      .filter((a) => a?.driveId)
      .map((a) => driveViewUrl(a!.driveId!))
      .join('\n');

  const rows: ExportRow[] = [];
  const sorted = [...inv.items].sort((a, b) => itemTitle(a).localeCompare(itemTitle(b)));
  for (const it of sorted) {
    const units = it.instances.filter(inScope);
    if (!units.length) continue;
    const groups = opts.perUnit ? units.map((u) => [u]) : [units];
    groups.forEach((g) => {
      const cells: ExportRow['cells'] = {};
      const first = g[0];
      for (const c of cols) {
        const k = c.key;
        if (k.startsWith('i:')) {
          const key = k.slice(2);
          if (refKeys.has(key)) {
            const names = String(it.values[key] ?? '')
              .split(',')
              .map((id) => inv.items.find((x) => x.id === id.trim()))
              .filter(Boolean)
              .map((x) => itemTitle(x!));
            cells[k] = names.join('; ') || null;
          } else cells[k] = c.kind === 'currency' || c.kind === 'number' ? numCell(it.values[key]) : cell(it.values[key]);
        } else if (k.startsWith('u:')) {
          const key = k.slice(2);
          if (c.kind === 'currency' && !opts.perUnit) {
            const vals = g.map((u) => numCell(u.values[key]));
            cells[k] = vals.every((v) => v === null) ? null : g.reduce((s, u) => s + (numCell(u.values[key]) ?? 0) * (u.qty || 1), 0);
          } else {
            const vals = [...new Set(g.map((u) => cell(u.values[key])).filter((v) => v !== null))];
            cells[k] = vals.length === 0 ? null : vals.length === 1 && (c.kind === 'currency' || c.kind === 'number') ? numCell(vals[0]) : vals.join('; ');
          }
        }
      }
      const cids = g.map((u) => (u.status === 'active' ? u.containerId : u.archivedFromContainerId ?? null));
      cells._title = itemTitle(it);
      cells._qty = g.reduce((n, u) => n + (u.qty || 1), 0);
      cells._path = [...new Set(g.map((u, i) => (u.status === 'active' ? inv.pathString(cids[i]) : u.archivedFromPath || inv.pathString(cids[i]))))].join('; ');
      cells._container = [...new Set(cids.map((id) => (id ? inv.containers.get(id)?.name ?? '' : 'Unassigned')))].join('; ');
      const vals = g.map((u) => unitValue(it, u));
      cells._value = vals.every((v) => v.basis === 'none') ? null : vals.reduce((s, v) => s + v.value, 0);
      cells._basis = [...new Set(vals.map((v) => BASIS[v.basis]).filter(Boolean))].join(', ') || null;
      cells._status = [...new Set(g.map((u) => (u.status === 'active' ? 'In inventory' : u.status[0].toUpperCase() + u.status.slice(1))))].join('; ');
      cells._archivedAt = iso(Math.max(0, ...g.map((u) => u.archivedAt ?? 0)) || undefined);
      cells._archivedNote = g.map((u) => u.archiveNote).filter(Boolean).join('; ') || null;
      cells._files = it.attachments.length + g.reduce((n, u) => n + u.attachments.length, 0);
      cells._links = fileLinks(it, g) || null;
      cells._created = iso(it.createdAt);
      cells._updated = iso(it.updatedAt);
      rows.push({ id: opts.perUnit ? `${it.id}:${first.id}` : it.id, itemId: it.id, cells });
    });
  }
  return rows;
}

export function totalsFor(rows: ExportRow[], cols: ExportColumn[]): Record<string, number> {
  const t: Record<string, number> = {};
  for (const c of cols) {
    if (c.kind !== 'currency' && c.key !== '_qty') continue;
    t[c.key] = rows.reduce((s, r) => s + (typeof r.cells[c.key] === 'number' ? (r.cells[c.key] as number) : 0), 0);
  }
  return t;
}

function csvEscape(v: string | number | null): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  // Stop spreadsheet apps from treating text like "=SUM(...)" as a formula.
  if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(rows: ExportRow[], cols: ExportColumn[]): string {
  const lines = [cols.map((c) => csvEscape(c.label)).join(',')];
  for (const r of rows) lines.push(cols.map((c) => csvEscape(r.cells[c.key] ?? null)).join(','));
  return '﻿' + lines.join('\r\n');
}

export async function toXLSX(rows: ExportRow[], cols: ExportColumn[], title: string, currency: string): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Rembry';
  wb.created = new Date();
  const ws = wb.addWorksheet('Inventory', { views: [{ state: 'frozen', ySplit: 3 }] });
  const fmt = currency === 'USD' ? '"$"#,##0.00' : `#,##0.00 "${currency}"`;

  ws.mergeCells(1, 1, 1, Math.max(1, cols.length));
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.getCell(2, 1).value = `Exported ${new Date().toLocaleString()} · ${rows.length} rows`;
  ws.getCell(2, 1).font = { italic: true, color: { argb: 'FF666666' } };

  const header = ws.getRow(3);
  cols.forEach((c, i) => {
    const cellRef = header.getCell(i + 1);
    cellRef.value = c.label;
    cellRef.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cellRef.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F5D50' } };
    cellRef.alignment = { vertical: 'middle', wrapText: true };
  });
  header.height = 30;

  rows.forEach((r, ri) => {
    const row = ws.getRow(4 + ri);
    cols.forEach((c, ci) => {
      const v = r.cells[c.key] ?? null;
      const target = row.getCell(ci + 1);
      if (c.kind === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        target.value = new Date(v + 'T00:00:00Z');
        target.numFmt = 'yyyy-mm-dd';
      } else {
        target.value = v as any;
      }
      if (c.kind === 'currency') target.numFmt = fmt;
      if (c.key === '_links') target.alignment = { wrapText: true, vertical: 'top' };
    });
  });

  const totals = totalsFor(rows, cols);
  if (rows.length && Object.keys(totals).length) {
    const tr = ws.getRow(4 + rows.length);
    tr.getCell(1).value = 'Total';
    cols.forEach((c, ci) => {
      if (!(c.key in totals) || ci === 0) return;
      const letter = ws.getColumn(ci + 1).letter;
      tr.getCell(ci + 1).value = { formula: `SUM(${letter}4:${letter}${3 + rows.length})`, result: totals[c.key] };
      if (c.kind === 'currency') tr.getCell(ci + 1).numFmt = fmt;
    });
    tr.font = { bold: true };
    tr.eachCell((cl) => (cl.border = { top: { style: 'thin' } }));
  }

  cols.forEach((c, i) => {
    const longest = Math.max(c.label.length, ...rows.slice(0, 200).map((r) => String(r.cells[c.key] ?? '').split('\n')[0].length));
    ws.getColumn(i + 1).width = Math.min(50, Math.max(10, longest + 2));
  });
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + rows.length, column: cols.length } };

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
