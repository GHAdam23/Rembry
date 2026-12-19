import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { LocationPicker } from '../components/LocationPicker';
import { toast, useInventory, useLocalState, useRoute } from '../state';
import { buildColumns, buildRows, downloadBlob, toCSV, toXLSX, totalsFor, unitInScope, type ExportColumn } from '../lib/export';
import { ClaimDialog } from '../components/ClaimDialog';
import { claimEntries } from '../lib/claimPdf';
import { money } from '../lib/format';
import type { ID } from '../db/schema';

export function ExportPage() {
  const inv = useInventory();
  const route = useRoute();
  const [containerId, setContainerId] = useState<ID | null>(route.query.get('c'));
  const [includeSub, setIncludeSub] = useLocalState('rembry.export.sub', true);
  const [includeArchived, setIncludeArchived] = useLocalState('rembry.export.archived', false);
  const [perUnit, setPerUnit] = useLocalState('rembry.export.perUnit', true);
  const [savedCols, setSavedCols] = useLocalState<string[] | null>('rembry.export.cols', null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [claim, setClaim] = useState(false);

  useEffect(() => setContainerId(route.query.get('c')), [route]);

  const opts = { containerId, includeSub, includeArchived, perUnit };
  const allCols = useMemo(() => buildColumns(inv, opts), [inv, includeArchived]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = new Set(savedCols ?? allCols.filter((c) => c.defaultOn).map((c) => c.key));
  const cols = allCols.filter((c) => chosen.has(c.key));
  const rows = useMemo(() => buildRows(inv, opts, allCols), [inv, containerId, includeSub, includeArchived, perUnit, allCols]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setExcluded(new Set()), [containerId, includeSub, includeArchived, perUnit]);
  const picked = rows.filter((r) => !excluded.has(r.id));
  const totals = totalsFor(picked, cols);

  const toggleCol = (k: string) => {
    const next = new Set(chosen);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    // Keep the original column order.
    setSavedCols(allCols.filter((c) => next.has(c.key)).map((c) => c.key));
  };
  const groups = allCols.reduce<Record<string, ExportColumn[]>>((g, c) => ((g[c.group] ||= []).push(c), g), {});

  const scopeName = containerId ? inv.pathString(containerId) : 'Entire inventory';
  const fileBase = `Rembry - ${containerId ? inv.containers.get(containerId)?.name ?? 'Export' : 'Inventory'} - ${new Date().toISOString().slice(0, 10)}`.replace(/[\\/:*?"<>|]/g, '-');

  const exportAs = async (fmt: 'csv' | 'xlsx') => {
    if (!picked.length || !cols.length) return toast('Choose at least one row and one column.', { tone: 'error' });
    setBusy(true);
    try {
      if (fmt === 'csv') downloadBlob(new Blob([toCSV(picked, cols)], { type: 'text/csv;charset=utf-8' }), `${fileBase}.csv`);
      else downloadBlob(await toXLSX(picked, cols, `Home inventory — ${scopeName}`, inv.settings.currency), `${fileBase}.xlsx`);
    } catch (e) {
      toast(`Export failed: ${e instanceof Error ? e.message : e}`, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const fmtCell = (c: ExportColumn, v: unknown) => (v === null || v === undefined ? '' : c.kind === 'currency' && typeof v === 'number' ? money(v) : String(v));

  return (
    <div className="page export-page">
      <div className="page-head">
        <h1>
          <Icon name="export" size={22} /> Export
        </h1>
        <div className="row gap">
          <button className="btn accent" onClick={() => (picked.length ? setClaim(true) : toast('Choose at least one row.', { tone: 'error' }))}>
            <Icon name="file" size={16} /> Insurance PDF
          </button>
          <button className="btn" onClick={() => void exportAs('csv')} disabled={busy}>
            CSV
          </button>
          <button className="btn primary" onClick={() => void exportAs('xlsx')} disabled={busy}>
            <Icon name="export" size={16} /> {busy ? 'Building…' : 'Excel (.xlsx)'}
          </button>
        </div>
      </div>

      <section className="card export-opts">
        <div className="stack">
          <span className="small muted">From</span>
          <button className="loc-btn" onClick={() => setPicking(true)}>
            {containerId ? inv.iconOf(inv.containers.get(containerId)) : '🏠'} {scopeName} <Icon name="pencil" size={12} />
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={includeSub} onChange={(e) => setIncludeSub(e.target.checked)} disabled={!containerId} /> Include containers inside
        </label>
        <label className="check">
          <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} /> Include archived (lost, sold…)
        </label>
        <label className="check">
          <input type="checkbox" checked={perUnit} onChange={(e) => setPerUnit(e.target.checked)} /> One row per unit
        </label>
      </section>

      <details className="card" open>
        <summary className="card-title">
          Columns ({cols.length} of {allCols.length})
        </summary>
        <div className="col-groups">
          {Object.entries(groups).map(([g, list]) => (
            <div key={g}>
              <div className="small muted">{g}</div>
              {list.map((c) => (
                <label key={c.key} className="check">
                  <input type="checkbox" checked={chosen.has(c.key)} onChange={() => toggleCol(c.key)} /> {c.label}
                </label>
              ))}
            </div>
          ))}
        </div>
        <div className="row gap">
          <button className="link-btn" onClick={() => setSavedCols(allCols.map((c) => c.key))}>
            All columns
          </button>
          <button className="link-btn" onClick={() => setSavedCols(null)}>
            Reset to default
          </button>
        </div>
      </details>

      <section className="card">
        <div className="list-head">
          <h2 className="card-title">
            Rows: {picked.length} of {rows.length}
          </h2>
          <div className="row gap">
            <button className="link-btn" onClick={() => setExcluded(new Set())}>
              Select all
            </button>
            <button className="link-btn" onClick={() => setExcluded(new Set(rows.map((r) => r.id)))}>
              Select none
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="preview">
            <thead>
              <tr>
                <th className="sel">
                  <input
                    type="checkbox"
                    aria-label="Select all rows"
                    checked={excluded.size === 0 && rows.length > 0}
                    onChange={(e) => setExcluded(e.target.checked ? new Set() : new Set(rows.map((r) => r.id)))}
                  />
                </th>
                {cols.map((c) => (
                  <th key={c.key} className={c.kind === 'currency' || c.kind === 'number' ? 'num' : ''}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={excluded.has(r.id) ? 'off' : ''}>
                  <td className="sel">
                    <input
                      type="checkbox"
                      aria-label="Include row"
                      checked={!excluded.has(r.id)}
                      onChange={() => {
                        const n = new Set(excluded);
                        if (n.has(r.id)) n.delete(r.id);
                        else n.add(r.id);
                        setExcluded(n);
                      }}
                    />
                  </td>
                  {cols.map((c) => (
                    <td key={c.key} className={c.kind === 'currency' || c.kind === 'number' ? 'num' : ''}>
                      {c.key === '_links' && r.cells[c.key] ? `${String(r.cells[c.key]).split('\n').length} link(s)` : fmtCell(c, r.cells[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={cols.length + 1} className="muted pad">
                    No items here.
                  </td>
                </tr>
              )}
            </tbody>
            {picked.length > 0 && (
              <tfoot>
                <tr>
                  <td />
                  {cols.map((c, i) => (
                    <td key={c.key} className={c.key in totals ? 'num' : ''}>
                      {c.key in totals ? (c.kind === 'currency' ? money(totals[c.key]) : totals[c.key]) : i === 0 ? 'Total' : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {claim && (
        <ClaimDialog
          entries={claimEntries(
            inv,
            picked.map((r) => r.id),
            (it) => it.instances.filter(unitInScope(inv, opts)),
          )}
          fileBase={fileBase}
          onClose={() => setClaim(false)}
        />
      )}

      {picking && (
        <LocationPicker
          title="Export from…"
          current={containerId}
          noneLabel="Entire inventory"
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setPicking(false);
            setContainerId(id);
          }}
        />
      )}
    </div>
  );
}
