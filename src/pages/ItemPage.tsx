import { categoryLook } from '../lib/theme';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { Breadcrumbs, Empty, NumberInput, FieldInput, FieldView, Modal } from '../components/common';
import { Attachments, TitlePhoto } from '../components/Attachments';
import { MoreFields } from '../components/MoreFields';
import { LocationPicker } from '../components/LocationPicker';
import { LoanDialog, LoanStrip } from '../components/LoanDialog';
import { containerLoan, loanState } from '../lib/loans';
import { done, go, links, toast, useInventory } from '../state';
import type { FieldValue, ID, Instance, InstanceStatus, Item, Loan } from '../db/schema';
import { ARCHIVE_STATUSES } from '../db/schema';
import { archiveInstances, deleteItem, lendUnits, moveInstances, newInstance, newItem, restoreInstance, saveItem, uid } from '../db/ops';
import { activeUnits, hasAnyContent, isEmptyValue, itemTitle, quantityOf, unitValue, type FieldLike } from '../lib/model';
import { dateTime, money } from '../lib/format';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

export function ItemPage({ id, newIn }: { id: ID | null; newIn?: ID | null }) {
  const inv = useInventory();
  const stored = id ? inv.items.find((i) => i.id === id) : undefined;
  const isNew = !id;
  const [editing, setEditing] = useState(isNew || new URLSearchParams(location.hash.split('?')[1]).get('edit') === '1');
  const [draft, setDraft] = useState<Item>(() => (stored ? clone(stored) : newItem(newIn ?? null)));
  const [picker, setPicker] = useState<{ unitIds: ID[] | 'all'; current: ID | null } | null>(null);
  const [archiving, setArchiving] = useState<ID[] | null>(null);
  const [menu, setMenu] = useState(false);
  // Fields picked with "+ More fields" while editing (shown even while empty).
  const [added, setAdded] = useState<string[]>([]);
  const [pickingFields, setPickingFields] = useState(false);
  useEffect(() => {
    if (!editing) setAdded([]);
  }, [editing, id]);
  const [lending, setLending] = useState<{ unitIds: ID[] | 'all'; loan: Loan | null } | null>(null);

  // Keep the view in step with the database while not editing (undo, sync, moves).
  useEffect(() => {
    if (!editing && stored) setDraft(clone(stored));
  }, [stored, editing]);
  useEffect(() => {
    if (!isNew && id && !stored) return;
    setEditing(isNew || new URLSearchParams(location.hash.split('?')[1]).get('edit') === '1');
    if (stored) setDraft(clone(stored));
    else if (isNew) setDraft(newItem(newIn ?? null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, newIn]);

  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(stored ?? newItem(newIn ?? null));
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const item = editing ? draft : stored ?? draft;
  const units = activeUnits(item);
  const archivedUnits = item.instances.filter((u) => u.status !== 'active');
  const primaryLoc = units[0]?.containerId ?? newIn ?? null;
  const fieldsFor = useMemo(() => inv.itemFieldsFor(primaryLoc, item.values.category), [inv, primaryLoc, item.values.category]);

  if (id && !stored) {
    return (
      <div className="page">
        <Empty icon="search" title="Item not found">
          <p className="muted">It may have been deleted. You can undo recent changes with the undo button.</p>
        </Empty>
      </div>
    );
  }

  // ---------------------------------------------------------------- editing helpers
  const setValue = (key: string, v: FieldValue) => setDraft((d) => ({ ...d, values: { ...d.values, [key]: v } }));
  const setUnit = (uid_: ID, patch: Partial<Instance>) =>
    setDraft((d) => ({ ...d, instances: d.instances.map((u) => (u.id === uid_ ? { ...u, ...patch } : u)) }));
  const setUnitValue = (uid_: ID, key: string, v: FieldValue) =>
    setDraft((d) => ({ ...d, instances: d.instances.map((u) => (u.id === uid_ ? { ...u, values: { ...u.values, [key]: v } } : u)) }));

  const setQuantity = (n: number) => {
    n = Math.max(1, Math.min(500, Math.floor(n) || 1));
    setDraft((d) => {
      const act = d.instances.filter((u) => u.status === 'active');
      const rest = d.instances.filter((u) => u.status !== 'active');
      if (!d.trackIndividually) {
        const base = act[0] ?? newInstance(primaryLoc);
        return { ...d, instances: [{ ...base, qty: n }, ...rest] };
      }
      if (n > act.length) {
        const loc = act[act.length - 1]?.containerId ?? primaryLoc;
        const add = Array.from({ length: n - act.length }, () => newInstance(loc));
        return { ...d, instances: [...act, ...add, ...rest] };
      }
      if (n < act.length) {
        const drop = act.slice(n);
        const withData = drop.filter((u) => u.attachments.length || Object.values(u.values).some((v) => !isEmptyValue(v)));
        if (withData.length && !confirm(`Remove ${drop.length} unit(s)? ${withData.length} of them have details filled in.`)) return d;
        return { ...d, instances: [...act.slice(0, n), ...rest] };
      }
      return d;
    });
  };

  const setTracking = (individual: boolean) => {
    setDraft((d) => {
      const act = d.instances.filter((u) => u.status === 'active');
      const rest = d.instances.filter((u) => u.status !== 'active');
      const total = act.reduce((n, u) => n + (u.qty || 1), 0) || 1;
      if (individual) {
        const first = act[0] ?? newInstance(primaryLoc);
        const list: Instance[] = [{ ...first, qty: 1 }];
        for (let i = 1; i < total; i++) list.push({ ...clone(first), id: uid('u'), qty: 1, attachments: [], values: { ...first.values, serialNumber: null, assetNumber: null } });
        return { ...d, trackIndividually: true, instances: [...list, ...rest] };
      }
      const first = act[0] ?? newInstance(primaryLoc);
      const others = act.slice(1);
      if (others.some((u) => u.attachments.length || Object.values(u.values).some((v) => !isEmptyValue(v))) &&
        !confirm('Combine all units into one record? Details from units 2+ will be dropped.')) return d;
      return { ...d, trackIndividually: false, instances: [{ ...first, qty: total }, ...rest] };
    });
  };

  const save = async () => {
    if (!hasAnyContent(draft)) {
      toast('Fill in at least one field (or add a photo) to save.', { tone: 'error' });
      return;
    }
    const saved = await saveItem(draft.inbox ? { ...draft, inbox: false } : draft, isNew);
    setEditing(false);
    done(isNew ? `Added “${itemTitle(saved)}”` : draft.inbox ? 'Saved and cleared from Inbox' : 'Saved');
    if (isNew) {
      // Show the new item in the list of the place it was saved to.
      const loc = activeUnits(saved)[0]?.containerId ?? null;
      go(links.item(saved.id, false, loc && inv.containers.has(loc) ? links.container(loc) : links.unassigned()), true);
    }
    else if (location.hash.includes('edit=1')) go(links.item(saved.id), true);
  };

  const cancel = () => {
    if (dirty && !confirm('Discard your changes?')) return;
    if (isNew) {
      go(newIn ? links.container(newIn) : links.all(), true);
      return;
    }
    setDraft(clone(stored!));
    setEditing(false);
    if (location.hash.includes('edit=1')) go(links.item(stored!.id), true);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) {
      e.preventDefault();
      void save();
    }
  };

  // ---------------------------------------------------------------- view actions
  const quickMove = async (target: ID | null, unitIds: ID[] | 'all') => {
    if (editing) {
      setDraft((d) => ({
        ...d,
        instances: d.instances.map((u) => (u.status === 'active' && (unitIds === 'all' || unitIds.includes(u.id)) ? { ...u, containerId: target } : u)),
      }));
    } else {
      await moveInstances(item.id, unitIds, target);
      done(`Moved to ${inv.pathString(target)}`);
    }
  };

  const duplicate = async () => {
    const copy: Item = {
      ...clone(item),
      id: uid('item'),
      createdAt: 0,
      updatedAt: 0,
      attachments: [...item.attachments],
      instances: activeUnits(item).map((u) => ({ ...clone(u), id: uid('u'), attachments: [], values: { ...u.values, serialNumber: null, assetNumber: null } })),
    };
    const saved = await saveItem(copy, true);
    done('Duplicated');
    go(links.item(saved.id, true));
  };

  const remove = async () => {
    if (!confirm(`Delete “${itemTitle(item)}” permanently? (Tip: use Archive for sold or lost items to keep a record.)`)) return;
    await deleteItem(item.id);
    done('Item deleted');
    go(primaryLoc ? links.container(primaryLoc) : links.all(), true);
  };

  const qty = quantityOf(item);
  const total = units.reduce((n, u) => n + unitValue(item, u).value, 0);
  const anyValued = units.some((u) => unitValue(item, u).basis !== 'none');
  const cover = item.coverId ?? [...item.attachments, ...units.flatMap((u) => u.attachments)].find((a) => inv.attachments.get(a)?.kind === 'photo');
  const sameLoc = units.every((u) => u.containerId === units[0]?.containerId);

  const subtitle = [item.values.brand, item.values.model].filter((x) => !isEmptyValue(x)).join(' · ');

  return (
    <div className={`page item-page ${editing ? 'is-editing' : ''}`} onKeyDown={onKey}>
      {!editing && item.inbox && (
        <div className="inbox-strip">
          <span aria-hidden>📥</span>
          <span className="grow">In your Inbox, waiting for details.</span>
          <button className="btn small primary" onClick={() => setEditing(true)}>
            <Icon name="pencil" size={14} /> Fill in details
          </button>
          <button
            className="btn small"
            onClick={async () => {
              await saveItem({ ...item, inbox: false }, false);
              done('Cleared from Inbox');
            }}
          >
            Done
          </button>
        </div>
      )}

      {/* ------------------------------------------------ title + details: one card */}
      <section className="banner item-card">
        <div className="banner-top">
          {units.length === 0 && archivedUnits.length > 0 ? (
            <a className="crumb small" href="#/archive">
              🗃️ Archive · from {archivedUnits[0].archivedFromPath || 'unknown'}
            </a>
          ) : sameLoc ? (
            <span className="banner-crumbs">
              <Breadcrumbs containerId={units[0]?.containerId ?? null} />
            </span>
          ) : (
            <span className="muted small">{units.length} locations</span>
          )}
          <div className="banner-actions">
            {editing ? (
              <>
                <button className="btn" onClick={cancel}>
                  Cancel
                </button>
                <button className="btn primary" onClick={() => void save()}>
                  <Icon name="check" size={16} /> Save
                </button>
              </>
            ) : (
              <>
                <button className="btn" onClick={() => setPicker({ unitIds: 'all', current: units[0]?.containerId ?? null })} disabled={!units.length}>
                  <Icon name="move" size={16} /> Move
                </button>
                <button className="btn primary icon-only-sm" onClick={() => setEditing(true)} aria-label="Edit item" title="Edit">
                  <Icon name="pencil" size={16} /> <span>Edit</span>
                </button>
                <div className="menu-wrap">
                  <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="More actions" aria-expanded={menu}>
                    <Icon name="more" />
                  </button>
                  {menu && (
                    <div className="menu" onClick={() => setMenu(false)}>
                      <button onClick={() => setLending({ unitIds: 'all', loan: units.find((u) => u.loan)?.loan ?? null })} disabled={!units.length}>
                        <span aria-hidden>🤝</span> {units.some((u) => u.loan) ? 'Loan details' : units.length > 1 ? 'Lend out all units…' : 'Lend out…'}
                      </button>
                      <button onClick={() => setArchiving(units.map((u) => u.id))} disabled={!units.length}>
                        <Icon name="archive" size={16} /> Archive (sold, lost…)
                      </button>
                      <button onClick={() => void duplicate()}>
                        <Icon name="copy" size={16} /> Duplicate
                      </button>
                      <button className="danger" onClick={() => void remove()}>
                        <Icon name="trash" size={16} /> Delete
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="banner-main">
          <TitlePhoto
            coverId={cover}
            editing={editing}
            onAdd={(ids) => setDraft((d) => ({ ...d, attachments: [...d.attachments, ...ids], coverId: ids[0] }))}
            fallback={
              <div className="banner-photo emoji" style={{ background: `hsl(${categoryLook(item.values.category).hue} 85% var(--thumb-l, 92%))` }}>
                {categoryLook(item.values.category).emoji}
              </div>
            }
          />
          <div className="banner-text">
            {editing ? (
              <input
                className="title-input"
                value={String(draft.values.name ?? '')}
                placeholder={itemTitle({ values: { ...draft.values, name: '' } }) === 'Untitled item' ? 'Item name' : itemTitle({ values: { ...draft.values, name: '' } })}
                onChange={(e) => setValue('name', e.target.value)}
                aria-label="Item name"
                autoFocus={isNew}
              />
            ) : (
              <h1>{itemTitle(item)}</h1>
            )}
            {!editing && subtitle && itemTitle(item) !== subtitle && <div className="subtitle">{subtitle}</div>}
            <div className="banner-facts">
              {!isEmptyValue(item.values.category) && !editing && <span className="chip static">{String(item.values.category)}</span>}
              {editing ? (
                <label className="qty-edit">
                  Quantity
                  <NumberInput value={qty} commitOnBlur onChange={(n) => setQuantity(n ?? 1)} />
                </label>
              ) : (
                <span className="fact">
                  Qty <b>{qty}</b>
                </span>
              )}
              <span className="fact">
                Value <b>{anyValued ? money(total) : '—'}</b>
              </span>
              {!editing &&
                (() => {
                  const out = units.filter((u) => u.loan);
                  if (!out.length) return null;
                  const states = out.map((u) => loanState(u.loan!));
                  const worst = states.includes('overdue') ? 'overdue' : states.includes('due-soon') ? 'due-soon' : 'out';
                  return (
                    <span className={`loan-pill ${worst}`}>
                      🤝 {out.length === units.length ? 'On loan' : `${out.length} on loan`}
                    </span>
                  );
                })()}
              {!isNew && !editing && <span className="fact muted small">Edited {dateTime(item.updatedAt)}</span>}
            </div>
            {editing && qty > 1 && (
              <label className="check small">
                <input type="checkbox" checked={draft.trackIndividually} onChange={(e) => setTracking(e.target.checked)} /> Track each unit separately (own serial
                number, condition, price, photos)
              </label>
            )}
            {editing && units.length > 1 && (
              <button className="link-btn" onClick={() => setPicker({ unitIds: 'all', current: units[0]?.containerId ?? null })}>
                <Icon name="move" size={14} /> Set location for all units
              </button>
            )}
          </div>
        </div>
        <div className="item-details">
          <FieldGrid
            fields={fieldsFor.item.filter((f) => f.key !== 'name')}
            extraKeys={Object.keys(item.values).filter((k) => k !== 'name')}
            added={added}
            values={item.values}
            editing={editing}
            onChange={setValue}
            idPrefix="item"
          />
          {!editing &&
            (() => {
              // Software and other digital goods that say they're installed on this item.
              const refKeys = inv.fields.filter((f) => f.type === 'items' && !f.deleted).map((f) => f.key);
              const here = inv.items.filter((o) => o.id !== item.id && refKeys.some((k) => String(o.values[k] ?? '').split(',').includes(item.id)));
              if (!here.length) return null;
              return (
                <div className="installed-here">
                  <span className="att-label">Installed here</span>
                  <span className="chips inline">
                    {here.map((o) => (
                      <a key={o.id} className="chip ref-chip" href={`#${links.item(o.id)}`}>
                        💿 {itemTitle(o)}
                      </a>
                    ))}
                  </span>
                </div>
              );
            })()}
          {editing && (
            <button className="btn small more-fields-btn" onClick={() => setPickingFields(true)}>
              <Icon name="plus" size={14} /> More fields
            </button>
          )}
          <Attachments
            ids={editing ? item.attachments : item.attachments.filter((a) => a !== cover)}
            editing={editing}
            onChange={(ids) => setDraft((d) => ({ ...d, attachments: ids, coverId: d.coverId && ids.includes(d.coverId) ? d.coverId : null }))}
            coverId={item.coverId}
            onCover={(cid) => setDraft((d) => ({ ...d, coverId: cid }))}
            label={editing ? 'Photos, manuals & documents' : 'More photos & documents'}
            compact={!editing}
          />
        </div>
      </section>
      {pickingFields && (
        <MoreFields
          shown={new Set([...fieldsFor.item, ...fieldsFor.instance].map((f) => f.key).concat(added, Object.keys(item.values), units.flatMap((u) => Object.keys(u.values))))}
          category={item.values.category}
          onAdd={(key) => setAdded((a) => (a.includes(key) ? a : [...a, key]))}
          onClose={() => setPickingFields(false)}
        />
      )}

      {/* ------------------------------------------------ units */}
      {units.map((u, i) => (
        <section className="card unit" key={u.id}>
          <div className="unit-head">
            <h2 className="card-title">
              {units.length > 1 ? `Unit ${i + 1} of ${units.length}` : u.qty > 1 ? `Details (all ${u.qty} units)` : 'Ownership & condition'}
            </h2>
            <div className="unit-loc">
              <span className="muted small">Location</span>
              <button className="loc-btn" onClick={() => setPicker({ unitIds: [u.id], current: u.containerId })} title="Change location">
                {inv.iconOf(inv.containers.get(u.containerId ?? ''))} {inv.pathString(u.containerId)}
                <Icon name="pencil" size={12} />
              </button>
              {!editing && units.length > 1 && !u.loan && (
                <button className="icon-btn" title="Lend out this unit" aria-label="Lend out this unit" onClick={() => setLending({ unitIds: [u.id], loan: null })}>
                  <span aria-hidden>🤝</span>
                </button>
              )}
              {!editing && units.length > 1 && (
                <button className="icon-btn" title="Archive this unit" aria-label="Archive this unit" onClick={() => setArchiving([u.id])}>
                  <Icon name="archive" size={16} />
                </button>
              )}
            </div>
          </div>
          {!editing && u.loan && (
            <LoanStrip
              loan={u.loan}
              onEdit={() => setLending({ unitIds: [u.id], loan: u.loan ?? null })}
              onReturn={async () => {
                await lendUnits(item.id, [u.id], null);
                done(`${itemTitle(item)} marked returned`);
              }}
            />
          )}
          {!editing &&
            !u.loan &&
            (() => {
              const cl = containerLoan(inv, u.containerId);
              return cl ? <LoanStrip loan={cl.loan} via={cl.by.name} /> : null;
            })()}
          <FieldGrid
            fields={fieldsFor.instance}
            extraKeys={Object.keys(u.values)}
            added={added}
            values={u.values}
            editing={editing}
            onChange={(k, v) => setUnitValue(u.id, k, v)}
            idPrefix={`u${i}`}
          />
          {(units.length > 1 || u.attachments.length > 0 || editing) && (
            <Attachments
              ids={u.attachments}
              editing={editing}
              onChange={(ids) => setUnit(u.id, { attachments: ids })}
              label={units.length > 1 ? 'Photos & receipts for this unit' : 'Receipts & condition photos'}
              compact
            />
          )}
        </section>
      ))}

      {/* ------------------------------------------------ archived units */}
      {archivedUnits.length > 0 && (
        <section className="card archived">
          <h2 className="card-title">
            <Icon name="archive" size={16} /> Archived
          </h2>
          <ul className="archived-list">
            {archivedUnits.map((u) => (
              <li key={u.id}>
                <div>
                  <b>{ARCHIVE_STATUSES.find((s) => s.value === u.status)?.label ?? u.status}</b> {u.archivedAt && <span className="muted">on {dateTime(u.archivedAt)}</span>}
                  <div className="muted small">From {u.archivedFromPath || 'unknown location'}{u.values.serialNumber ? ` · S/N ${u.values.serialNumber}` : ''}</div>
                  {u.archiveNote && <div className="small">{u.archiveNote}</div>}
                </div>
                {!editing && (
                  <button
                    className="btn small"
                    onClick={async () => {
                      const back = u.archivedFromContainerId && inv.containers.has(u.archivedFromContainerId) ? u.archivedFromContainerId : null;
                      await restoreInstance(item.id, u.id, back);
                      done(`Restored to ${inv.pathString(back)}`);
                    }}
                  >
                    <Icon name="restore" size={14} /> Restore
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!isNew && !editing && (
        <p className="muted small record-meta">
          Added {dateTime(item.createdAt)} · Last edited {dateTime(item.updatedAt)}
        </p>
      )}

      {editing && (
        <div className="sticky-save">
          <button className="btn" onClick={cancel}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void save()}>
            <Icon name="check" size={16} /> Save item
          </button>
        </div>
      )}

      {lending && (
        <LoanDialog
          title={itemTitle(item)}
          loan={lending.loan}
          onClose={() => setLending(null)}
          onSave={async (loan) => {
            await lendUnits(item.id, lending.unitIds, loan);
            done(`Lent to ${loan.to}`);
          }}
          onReturn={async () => {
            await lendUnits(item.id, lending.unitIds, null);
            done('Marked returned');
          }}
        />
      )}

      {picker && (
        <LocationPicker
          title={picker.unitIds === 'all' ? 'Move item to…' : 'Move this unit to…'}
          current={picker.current}
          onClose={() => setPicker(null)}
          onPick={(cid) => {
            setPicker(null);
            void quickMove(cid, picker.unitIds);
          }}
        />
      )}
      {archiving && <ArchiveDialog item={item} unitIds={archiving} onClose={() => setArchiving(null)} />}
    </div>
  );
}

function FieldGrid({
  fields,
  extraKeys,
  added = [],
  values,
  editing,
  onChange,
  idPrefix,
}: {
  fields: FieldLike[];
  /** Keys with stored values that aren't in `fields` (e.g. hidden/disabled now) — shown read-only so no data disappears. */
  extraKeys: string[];
  /** Fields picked with "+ More fields"; shown while editing even when empty. */
  added?: string[];
  values: Record<string, FieldValue>;
  editing: boolean;
  onChange: (key: string, v: FieldValue) => void;
  idPrefix: string;
}) {
  const inv = useInventory();
  const known = new Set(fields.map((f) => f.key));
  const scope = idPrefix === 'item' ? 'item' : 'instance';
  const extraKeysAll = [...new Set([...extraKeys.filter((k) => !isEmptyValue(values[k])), ...(editing ? added : [])])];
  const extra: FieldLike[] = extraKeysAll
    .filter((k) => !known.has(k))
    .map((k) => {
      const g = inv.fields.find((f) => f.key === k && !f.deleted);
      return { field: (g as FieldLike | undefined) ?? { key: k, label: inv.labelFor(k), type: 'text' as const }, scope: g?.scope ?? scope };
    })
    // A field picked for the item goes in the item card; one picked per unit goes in each unit card.
    .filter((x) => x.scope === scope || !isEmptyValue(values[x.field.key]))
    .map((x) => x.field);
  const shown = editing ? [...fields, ...extra] : [...fields, ...extra].filter((f) => !isEmptyValue(values[f.key]));
  if (!editing && shown.length === 0) return <p className="muted small">No details yet — tap the pencil to add some.</p>;
  return (
    <dl className={`field-grid ${editing ? 'editing' : ''}`}>
      {shown.map((f) => (
        <div className={`field ${f.type === 'longtext' ? 'wide' : ''}`} key={f.key}>
          <dt>
            <label htmlFor={`${idPrefix}-${f.key}`}>{f.label}</label>
          </dt>
          <dd>{editing ? <FieldInput id={`${idPrefix}-${f.key}`} field={f} value={values[f.key]} onChange={(v) => onChange(f.key, v)} /> : <FieldView field={f} value={values[f.key]} />}</dd>
        </div>
      ))}
    </dl>
  );
}

function ArchiveDialog({ item, unitIds, onClose }: { item: Item; unitIds: ID[]; onClose: () => void }) {
  const inv = useInventory();
  const units = activeUnits(item);
  const [chosen, setChosen] = useState<ID[]>(unitIds);
  const [status, setStatus] = useState<InstanceStatus>('sold');
  const [note, setNote] = useState('');
  const submit = async () => {
    await archiveInstances(item.id, chosen, status, note, (cid) => inv.pathString(cid));
    done(`Moved to Archive as ${ARCHIVE_STATUSES.find((s) => s.value === status)?.label.toLowerCase()}`);
    onClose();
  };
  return (
    <Modal
      title="Archive item"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void submit()} disabled={!chosen.length}>
            Archive
          </button>
        </>
      }
    >
      <p className="muted small">Archived items leave their container but keep every detail, plus where they came from.</p>
      <label className="stack">
        What happened?
        <select value={status} onChange={(e) => setStatus(e.target.value as InstanceStatus)}>
          {ARCHIVE_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label className="stack">
        Note (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Sold on Marketplace for $120" />
      </label>
      {units.length > 1 && (
        <fieldset className="stack">
          <legend>Which units?</legend>
          {units.map((u, i) => (
            <label key={u.id} className="check">
              <input
                type="checkbox"
                checked={chosen.includes(u.id)}
                onChange={(e) => setChosen(e.target.checked ? [...chosen, u.id] : chosen.filter((x) => x !== u.id))}
              />
              Unit {i + 1}
              {u.values.serialNumber ? ` · S/N ${u.values.serialNumber}` : ''} — {inv.pathString(u.containerId)}
            </label>
          ))}
        </fieldset>
      )}
    </Modal>
  );
}
