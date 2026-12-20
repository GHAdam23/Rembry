import { Fragment, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { ingestFiles } from '../components/Attachments';
import { done, go, links, toast, useInventory, useLocalState } from '../state';
import type { FieldDef, FieldValue, ID } from '../db/schema';
import { bulkAdd, uid, type BulkRow } from '../db/ops';
import { findDuplicates, normName, parseGrid, parseNumber, resolvePath, splitPath } from '../lib/bulk';
import { itemTitle } from '../lib/model';
import { parseFuzzyDate } from '../lib/dates';

interface Row {
  id: string;
  name: string;
  location: string;
  qty: string;
  values: Record<string, string>;
  files: File[];
  /** What to do when the name matches something you already have. */
  dup: 'ask' | 'new' | 'unit' | 'skip';
  unitOf?: ID;
}

const blank = (location = ''): Row => ({ id: uid('row'), name: '', location, qty: '1', values: {}, files: [], dup: 'ask' });
const isBlank = (r: Row) => !r.name.trim() && !Object.values(r.values).some((v) => v.trim()) && !r.files.length;

const DEFAULT_COLS = ['category', 'brand', 'purchasePrice', 'serialNumber'];

/** "Add several": a spreadsheet-like grid for entering many items at once. */
export function BulkAddPage() {
  const inv = useInventory();
  const [rows, setRows] = useState<Row[]>(() => [blank(), blank(), blank()]);
  const [colKeys, setColKeys] = useLocalState<string[]>('rembry.bulk.cols', DEFAULT_COLS);
  const [toInbox, setToInbox] = useLocalState('rembry.bulk.inbox', true);
  const [busy, setBusy] = useState(false);
  const gridRef = useRef<HTMLTableElement>(null);

  const allFields = useMemo(() => [...inv.allFields('item'), ...inv.allFields('instance')].filter((f) => f.key !== 'name'), [inv]);
  const cols = colKeys.map((k) => allFields.find((f) => f.key === k)).filter((f): f is FieldDef => !!f);
  const addable = allFields.filter((f) => !colKeys.includes(f.key) && f.type !== 'items');
  // Text columns in order, for pasting and Enter-to-move-down.
  const textCols = ['name', 'location', 'qty', ...cols.map((c) => c.key)];

  const paths = useMemo(
    () => [...inv.containers.values()].map((c) => inv.pathString(c.id)).sort((a, b) => a.localeCompare(b)),
    [inv],
  );

  const patch = (id: string, p: Partial<Row>) => setRows((rs) => ensureTail(rs.map((r) => (r.id === id ? { ...r, ...p } : r))));
  const ensureTail = (rs: Row[]) => (rs.length && isBlank(rs[rs.length - 1]) ? rs : [...rs, blank(rs[rs.length - 1]?.location ?? '')]);
  const setCell = (id: string, key: string, v: string) => {
    if (key === 'name') patch(id, { name: v, dup: 'ask', unitOf: undefined });
    else if (key === 'location' || key === 'qty') patch(id, { [key]: v } as Partial<Row>);
    else setRows((rs) => ensureTail(rs.map((r) => (r.id === id ? { ...r, values: { ...r.values, [key]: v } } : r))));
  };
  const cellOf = (r: Row, key: string) => (key === 'name' ? r.name : key === 'location' ? r.location : key === 'qty' ? r.qty : (r.values[key] ?? ''));

  const focusCell = (rowIdx: number, key: string) =>
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLElement>(`[data-cell="${rowIdx}:${key}"]`)?.focus());

  const onPaste = (e: React.ClipboardEvent, rowIdx: number, key: string) => {
    const text = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const grid = parseGrid(text);
    const start = textCols.indexOf(key);
    setRows((rs) => {
      const next = [...rs];
      grid.forEach((cells, i) => {
        const at = rowIdx + i;
        let r = next[at] ?? blank(next[at - 1]?.location ?? '');
        cells.forEach((v, j) => {
          const k = textCols[start + j];
          if (!k) return;
          v = v.trim();
          if (k === 'name') r = { ...r, name: v, dup: 'ask', unitOf: undefined };
          else if (k === 'location' || k === 'qty') r = { ...r, [k]: v };
          else r = { ...r, values: { ...r.values, [k]: v } };
        });
        next[at] = r;
      });
      return ensureTail(next);
    });
    toast(`Pasted ${grid.length} row${grid.length === 1 ? '' : 's'}`);
  };

  // ---- checks per row
  const filled = rows.filter((r) => !isBlank(r));
  const checks = useMemo(() => {
    const seen = new Map<string, number>();
    return rows.map((r, i) => {
      const loc = resolvePath(inv, r.location);
      const dups = r.name.trim() ? findDuplicates(inv, r.name) : [];
      const n = normName(r.name);
      const twin = n && seen.has(n) ? seen.get(n)! : null;
      if (n && !seen.has(n)) seen.set(n, i);
      return { loc, dups, twin, missingName: !r.name.trim() && !isBlank(r) };
    });
  }, [rows, inv]);
  const newPlaces = new Set(
    rows.flatMap((r, i) => (isBlank(r) || !checks[i].loc.missing.length ? [] : [splitPath(r.location).join(' › ')])),
  );
  const problems = rows.filter((r, i) => !isBlank(r) && (checks[i].missingName || (checks[i].dups.length > 0 && r.dup === 'ask'))).length;

  const save = async () => {
    if (!filled.length || problems) return;
    setBusy(true);
    try {
      const out: BulkRow[] = [];
      for (const r of rows) {
        const i = rows.indexOf(r);
        if (isBlank(r) || r.dup === 'skip') continue;
        const itemValues: Record<string, FieldValue> = { name: r.name.trim() };
        const unitValues: Record<string, FieldValue> = {};
        for (const c of cols) {
          const raw = (r.values[c.key] ?? '').trim();
          if (!raw) continue;
          let v: FieldValue = raw;
          if (c.type === 'number' || c.type === 'currency') {
            const n = parseNumber(raw);
            if (n === undefined) continue;
            v = n;
          } else if (c.type === 'checkbox') v = /^(y|yes|true|1|x)$/i.test(raw);
          else if (c.type === 'date') v = parseFuzzyDate(raw) ?? raw;
          else if (c.type === 'items') continue;
          (c.scope === 'instance' ? unitValues : itemValues)[c.key] = v;
        }
        const attachmentIds = r.files.length ? await ingestFiles(r.files, inv.settings.photoMaxEdge, inv.settings.photoQuality) : [];
        const loc = checks[i].loc;
        out.push({
          location: { id: loc.id, missing: loc.missing },
          qty: Number(parseNumber(r.qty) ?? 1) || 1,
          itemValues,
          unitValues,
          attachmentIds,
          unitOf: r.dup === 'unit' ? r.unitOf : undefined,
          inbox: toInbox,
        });
      }
      const res = await bulkAdd(out);
      const bits = [
        res.items && `${res.items} item${res.items === 1 ? '' : 's'}`,
        res.units && `${res.units} extra unit${res.units === 1 ? '' : 's'}`,
        res.containers && `${res.containers} new location${res.containers === 1 ? '' : 's'}`,
      ].filter(Boolean);
      done(`Added ${bits.join(', ')}`);
      setRows([blank(), blank(), blank()]);
      if (toInbox && res.items) go(links.inbox());
    } catch (e) {
      toast(`Couldn’t add: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const keyNav = (e: React.KeyboardEvent, rowIdx: number, key: string) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      focusCell(rowIdx + 1, key);
    }
  };

  const input = (r: Row, rowIdx: number, key: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input
      data-cell={`${rowIdx}:${key}`}
      value={cellOf(r, key)}
      onChange={(e) => setCell(r.id, key, e.target.value)}
      onPaste={(e) => onPaste(e, rowIdx, key)}
      onKeyDown={(e) => keyNav(e, rowIdx, key)}
      aria-label={`${key} row ${rowIdx + 1}`}
      {...extra}
    />
  );

  return (
    <div className="page bulk-page">
      <div className="page-head">
        <h1>Add several</h1>
        <span className="grow" />
        <button className="btn" onClick={() => history.back()}>
          Cancel
        </button>
      </div>
      <p className="muted">
        One row per item. Type a location path like <i>Home › Garage › Shelf</i>; places that don’t exist yet are created. Paste straight from a spreadsheet: rows
        and columns fill in from the cell you paste into. Enter moves down.
      </p>

      <div className="bulk-scroll">
        <table className="bulk-grid" ref={gridRef}>
          <thead>
            <tr>
              <th className="bulk-n">#</th>
              <th>Name *</th>
              <th>Location</th>
              <th className="bulk-qty">Qty</th>
              {cols.map((c) => (
                <th key={c.key}>
                  <span className="bulk-th">
                    {c.label}
                    <button className="icon-btn tiny" aria-label={`Remove column ${c.label}`} onClick={() => setColKeys(colKeys.filter((k) => k !== c.key))}>
                      <Icon name="x" size={12} />
                    </button>
                  </span>
                </th>
              ))}
              <th className="bulk-photo">Photo</th>
              <th className="bulk-add-col">
                {addable.length > 0 && (
                  <select
                    value=""
                    aria-label="Add a column"
                    onChange={(e) => e.target.value && setColKeys([...colKeys, e.target.value])}
                    className="small-select"
                  >
                    <option value="">+ Column</option>
                    {addable.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const ck = checks[i];
              const blankRow = isBlank(r);
              return (
                <Fragment key={r.id}>
                  <tr className={blankRow ? 'blank' : r.dup === 'skip' ? 'skipped' : ''}>
                    <td className="bulk-n muted">{i + 1}</td>
                    <td>{input(r, i, 'name', { placeholder: i === 0 ? 'e.g. Cordless drill' : '', className: ck.missingName ? 'invalid' : '' })}</td>
                    <td>
                      {input(r, i, 'location', { list: 'bulk-paths', placeholder: 'Unassigned' })}
                      {!blankRow && ck.loc.missing.length > 0 && <div className="bulk-hint new">✨ new: {ck.loc.missing.join(' › ')}</div>}
                    </td>
                    <td className="bulk-qty">{input(r, i, 'qty', { inputMode: 'numeric', onFocus: (e) => e.currentTarget.select() })}</td>
                    {cols.map((c) => (
                      <td key={c.key}>
                        {input(r, i, c.key, {
                          type: 'text',
                          placeholder: c.type === 'date' ? 'e.g. June 2021' : undefined,
                          inputMode: c.type === 'number' || c.type === 'currency' ? 'decimal' : undefined,
                          list: c.type === 'select' && c.options?.length ? `bulk-opt-${c.key}` : undefined,
                        })}
                      </td>
                    ))}
                    <td className="bulk-photo">
                      <label className={`btn small ${r.files.length ? 'accent' : ''}`} title="Add photos">
                        <Icon name="camera" size={14} /> {r.files.length || ''}
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          hidden
                          onChange={(e) => {
                            const fs = Array.from(e.target.files ?? []);
                            if (fs.length) patch(r.id, { files: [...r.files, ...fs] });
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </td>
                    <td>
                      {!blankRow && (
                        <button className="icon-btn tiny" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((rs) => ensureTail(rs.filter((x) => x.id !== r.id)))}>
                          <Icon name="trash" size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                  {!blankRow && (ck.dups.length > 0 || ck.twin !== null) && (
                    <tr className="bulk-dup-row">
                      <td />
                      <td colSpan={cols.length + 5}>
                        <div className={`bulk-dup ${r.dup === 'ask' && ck.dups.length ? 'ask' : ''}`}>
                          {ck.twin !== null && <span>Same name as row {ck.twin + 1}. </span>}
                          {ck.dups.length > 0 && (
                            <>
                              <span>
                                {ck.dups[0].exact ? 'You already have' : 'Similar to'} <b>{itemTitle(ck.dups[0].item)}</b> in {ck.dups[0].where}
                                {ck.dups.length > 1 ? ` (+${ck.dups.length - 1} more)` : ''}.
                              </span>
                              <span className="bulk-dup-actions">
                                {ck.dups.map((d) => (
                                  <button
                                    key={d.item.id}
                                    className={`chip ${r.dup === 'unit' && r.unitOf === d.item.id ? 'on' : ''}`}
                                    onClick={() => patch(r.id, { dup: 'unit', unitOf: d.item.id })}
                                    title={`${itemTitle(d.item)} · ${d.where}`}
                                  >
                                    + Another unit{ck.dups.length > 1 ? ` of ${itemTitle(d.item)}` : ''}
                                  </button>
                                ))}
                                <button className={`chip ${r.dup === 'new' ? 'on' : ''}`} onClick={() => patch(r.id, { dup: 'new', unitOf: undefined })}>
                                  It’s a different item
                                </button>
                                <button className={`chip ${r.dup === 'skip' ? 'on' : ''}`} onClick={() => patch(r.id, { dup: 'skip', unitOf: undefined })}>
                                  Skip row
                                </button>
                              </span>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <datalist id="bulk-paths">
        {paths.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      {cols
        .filter((c) => c.type === 'select' && c.options?.length)
        .map((c) => (
          <datalist key={c.key} id={`bulk-opt-${c.key}`}>
            {c.options!.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        ))}

      <div className="sticky-save bulk-foot">
        <label className="check small">
          <input type="checkbox" checked={toInbox} onChange={(e) => setToInbox(e.target.checked)} /> Put new items in the 📥 Inbox to finish later
        </label>
        <span className="grow" />
        <span className="muted small">
          {problems
            ? `${problems} row${problems === 1 ? '' : 's'} need${problems === 1 ? 's' : ''} a decision`
            : newPlaces.size
              ? `${newPlaces.size} new location${newPlaces.size === 1 ? '' : 's'} will be created`
              : ''}
        </span>
        <button className="btn primary" disabled={!filled.length || !!problems || busy} onClick={() => void save()}>
          <Icon name="check" size={16} /> Add {filled.filter((r) => r.dup !== 'skip').length || ''} item{filled.length === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );
}
