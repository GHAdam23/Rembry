import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { BoxIcon, Breadcrumbs, Empty, FieldInput, FieldView, Modal, Stat } from '../components/common';
import { Attachments } from '../components/Attachments';
import { LocationPicker } from '../components/LocationPicker';
import { LoanDialog, LoanStrip } from '../components/LoanDialog';
import { containerLoan } from '../lib/loans';
import { done, go, links, toast, useInventory } from '../state';
import type { Container, FieldType, ID, ItemFieldRule, LocalFieldDef } from '../db/schema';
import { deleteContainer, emptyRule, lendContainer, moveContainer, newContainer, saveContainer, uid } from '../db/ops';
import { isEmptyValue } from '../lib/model';
import { money } from '../lib/format';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** Right pane for a container: details, totals and a value breakdown. */
export function ContainerPage({ id }: { id: ID }) {
  return <ContainerView id={id} />;
}

function Breakdown({ c }: { c: Container }) {
  const inv = useInventory();
  const kids = inv.childrenOf(c.id);
  const here = inv.totals(c.id, false);
  if (!kids.length) return null;
  const rows = [
    ...kids.map((k) => ({ key: k.id, icon: <BoxIcon c={k} />, name: k.name, href: links.container(k.id), t: inv.totals(k.id, true) })),
    ...(here.items ? [{ key: 'here', icon: '·', name: `Directly in ${c.name}`, href: null, t: here }] : []),
  ];
  const max = Math.max(1, ...rows.map((r) => r.t.value));
  return (
    <section className="card">
      <h2 className="card-title">Value by location</h2>
      <ul className="breakdown">
        {rows.map((r) => (
          <li key={r.key}>
            {r.href ? (
              <a href={`#${r.href}`} className="breakdown-name">
                {r.icon} {r.name}
              </a>
            ) : (
              <span className="breakdown-name muted">{r.name}</span>
            )}
            <span className="breakdown-bar" aria-hidden="true">
              <span style={{ width: `${(r.t.value / max) * 100}%` }} />
            </span>
            <span className="breakdown-val">{money(r.t.value)}</span>
            <span className="muted small breakdown-count">{r.t.items} item{r.t.items === 1 ? '' : 's'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Totals({ id }: { id: ID | null }) {
  const inv = useInventory();
  const here = inv.totals(id, false);
  const deep = inv.totals(id, true);
  const hasSub = id ? inv.childrenOf(id).length > 0 : false;
  return (
    <div className="stats">
      <Stat
        label={hasSub ? 'Total value (incl. inside)' : 'Total value'}
        value={money(deep.value)}
        sub={deep.unvalued ? `${deep.unvalued} unit${deep.unvalued === 1 ? '' : 's'} without a value` : deep.units ? 'All units valued' : undefined}
      />
      <Stat label={hasSub ? 'Items (incl. inside)' : 'Items'} value={deep.items} sub={deep.units !== deep.items ? `${deep.units} units` : undefined} />
      {hasSub && here.items > 0 && <Stat label="At this level" value={money(here.value)} sub={`${here.items} item${here.items === 1 ? '' : 's'}`} />}
      {deep.purchase > 0 && <Stat label="Purchase total" value={money(deep.purchase)} />}
    </div>
  );
}

function ContainerView({ id }: { id: ID }) {
  const inv = useInventory();
  const c = inv.containers.get(id);
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menu, setMenu] = useState(false);
  const [lending, setLending] = useState(false);
  useEffect(() => setMenu(false), [id]);
  if (!c) {
    return (
      <div className="page">
        <Empty icon="folder" title="Container not found">
          <p className="muted">It may have been deleted or moved. Use undo if that was a mistake.</p>
        </Empty>
      </div>
    );
  }

  const type = inv.typeOf(c);
  const fields = inv.containerFieldsFor(c).filter((f) => !isEmptyValue(c.values[f.key]));

  return (
    <div className="page container-page">
      <section className="banner">
        <div className="banner-top">
          <span className="banner-crumbs">
            <Breadcrumbs containerId={c.parentId} emptyLabel="All locations" />
          </span>
          <div className="banner-actions">
            <button className="btn" onClick={() => setMoving(true)}>
              <Icon name="move" size={16} /> Move
            </button>
            <button className="btn primary icon-only-sm" onClick={() => go(links.containerEdit(c.id))} aria-label="Edit container" title="Edit">
              <Icon name="pencil" size={16} /> <span>Edit</span>
            </button>
            <div className="menu-wrap">
              <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="More actions" aria-expanded={menu}>
                <Icon name="more" />
              </button>
              {menu && (
                <div className="menu" onClick={() => setMenu(false)}>
                  <button onClick={() => go(links.newItem(c.id))}>
                    <Icon name="plus" size={16} /> New item here
                  </button>
                  <button onClick={() => go(links.newContainer(c.id))}>
                    <Icon name="folder" size={16} /> New container inside
                  </button>
                  <button onClick={() => setLending(true)}>
                    <span aria-hidden>🤝</span> {c.loan ? 'Loan details' : 'Lend out (with contents)…'}
                  </button>
                  <button onClick={() => go(links.export(c.id))}>
                    <Icon name="export" size={16} /> Export spreadsheet
                  </button>
                  <button className="danger" onClick={() => setDeleting(true)}>
                    <Icon name="trash" size={16} /> Delete container
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="banner-main">
          {inv.containerThumb(c) ? (
            <div className="banner-photo">
              <img src={inv.containerThumb(c)} alt="" />
            </div>
          ) : (
            <div className="banner-photo emoji">{inv.iconOf(c)}</div>
          )}
          <div className="banner-text">
            <h1>{c.name}</h1>
            <div className="subtitle">{type?.name ?? 'Container'}</div>
          </div>
        </div>
        {c.loan ? (
          <LoanStrip
            loan={c.loan}
            onEdit={() => setLending(true)}
            onReturn={async () => {
              await lendContainer(c.id, null);
              done(`${c.name} marked returned`);
            }}
          />
        ) : (
          (() => {
            const cl = containerLoan(inv, c.parentId);
            return cl ? <LoanStrip loan={cl.loan} via={cl.by.name} /> : null;
          })()
        )}
        <Totals id={c.id} />
      </section>

      {lending && (
        <LoanDialog
          title={c.name}
          loan={c.loan}
          onClose={() => setLending(false)}
          onSave={async (loan) => {
            await lendContainer(c.id, loan);
            done(`${c.name} lent to ${loan.to}`);
          }}
          onReturn={async () => {
            await lendContainer(c.id, null);
            done(`${c.name} marked returned`);
          }}
        />
      )}

      {(fields.length > 0 || c.notes || c.attachments.length > 0) && (
        <section className="card">
          {fields.length > 0 && (
            <dl className="field-grid">
              {fields.map((f) => (
                <div className="field" key={f.key}>
                  <dt>{f.label}</dt>
                  <dd>
                    <FieldView field={f} value={c.values[f.key]} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {c.notes && <p className="prewrap">{c.notes}</p>}
          <Attachments ids={c.attachments} editing={false} compact />
        </section>
      )}

      <Breakdown c={c} />

      {moving && (
        <LocationPicker
          title={`Move “${c.name}” into…`}
          current={c.parentId}
          exclude={inv.descendants(c.id)}
          noneLabel="Top level (no parent)"
          onClose={() => setMoving(false)}
          onPick={async (pid) => {
            setMoving(false);
            try {
              await moveContainer(c.id, pid);
              done(`Moved into ${pid ? inv.pathString(pid) : 'top level'}`);
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
            }
          }}
        />
      )}
      {deleting && <DeleteDialog c={c} onClose={() => setDeleting(false)} />}
    </div>
  );
}

function DeleteDialog({ c, onClose }: { c: Container; onClose: () => void }) {
  const inv = useInventory();
  const t = inv.totals(c.id, true);
  const subs = inv.descendants(c.id).size - 1;
  const parentName = c.parentId ? inv.containers.get(c.parentId)?.name : 'Unassigned / top level';
  const run = async (withContents: boolean) => {
    await deleteContainer(c.id, withContents);
    done(`Deleted “${c.name}”`);
    onClose();
    go(c.parentId ? links.container(c.parentId) : links.all(), true);
  };
  return (
    <Modal title={`Delete “${c.name}”?`} onClose={onClose}>
      {t.items === 0 && subs === 0 ? (
        <p>This container is empty.</p>
      ) : (
        <p>
          It holds {t.items} item{t.items === 1 ? '' : 's'}
          {subs ? ` and ${subs} container${subs === 1 ? '' : 's'}` : ''}.
        </p>
      )}
      <div className="stack gap">
        <button className="btn primary" onClick={() => void run(false)}>
          Delete container, move contents to “{parentName}”
        </button>
        {(t.items > 0 || subs > 0) && (
          <button className="btn danger" onClick={() => void run(true)}>
            Delete container and everything inside
          </button>
        )}
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
      <p className="muted small">You can undo this right after.</p>
    </Modal>
  );
}

// ---------------------------------------------------------------- editor

const TYPES: { value: FieldType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'longtext', label: 'Long text' },
  { value: 'number', label: 'Number' },
  { value: 'currency', label: 'Money' },
  { value: 'date', label: 'Date' },
  { value: 'items', label: 'Links to items' },
  { value: 'url', label: 'Link' },
  { value: 'checkbox', label: 'Yes / No' },
  { value: 'select', label: 'Choice list' },
];

export function ContainerEditor({ existing, parentId = null }: { existing?: Container; parentId?: ID | null }) {
  const inv = useInventory();
  const [c, setC] = useState<Container>(() => (existing ? clone(existing) : newContainer(parentId, '', parentId ? null : 'ctype-property')));
  const leave = () => go(existing ? links.container(existing.id) : parentId ? links.container(parentId) : links.all(), true);
  const [picking, setPicking] = useState(false);
  const isNew = !existing;
  const type = c.typeId ? inv.types.get(c.typeId) : undefined;
  const fields = inv.containerFieldsFor(c);
  const rule: ItemFieldRule | null = c.itemFieldRule ?? null;

  const save = async () => {
    if (!c.name.trim()) {
      toast('Give the container a name.', { tone: 'error' });
      return;
    }
    const saved = await saveContainer({ ...c, name: c.name.trim() }, isNew);
    done(isNew ? `Added “${saved.name}”` : 'Saved');
    go(links.container(saved.id), true);
  };

  const inheritedFrom = useMemo(() => {
    for (const p of [...inv.path(c.parentId)].reverse()) if (p.itemFieldRule) return p;
    return null;
  }, [inv, c.parentId]);

  const setRule = (r: ItemFieldRule | null) => setC({ ...c, itemFieldRule: r });
  const globalItem = inv.allFields('item').filter((f) => f.enabled && f.key !== 'name');
  const globalUnit = inv.allFields('instance').filter((f) => f.enabled);

  return (
    <div className="page is-editing" onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 's' && (e.preventDefault(), void save())}>
      <section className="banner">
        <div className="banner-top">
          <span className="banner-crumbs">
            <Breadcrumbs containerId={c.parentId} emptyLabel="All locations" />
          </span>
          <div className="banner-actions">
            <button className="btn" onClick={leave}>
              Cancel
            </button>
            <button className="btn primary" onClick={() => void save()}>
              <Icon name="check" size={16} /> Save
            </button>
          </div>
        </div>
        <h1 className="sr-only">{isNew ? 'New container' : `Edit ${existing?.name}`}</h1>
        <div className="form-grid">
          <label className="stack">
            Name
            <input autoFocus value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} placeholder="e.g. Garage, Tools Bin, Hall closet" onKeyDown={(e) => e.key === 'Enter' && void save()} />
          </label>
          <label className="stack">
            Type
            <select value={c.typeId ?? ''} onChange={(e) => setC({ ...c, typeId: e.target.value || null })}>
              <option value="">General</option>
              {[...inv.types.values()]
                .sort((a, b) => a.order - b.order)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.icon} {t.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="stack">
            <span>Inside</span>
            <button className="loc-btn" onClick={() => setPicking(true)}>
              {c.parentId ? inv.pathString(c.parentId) : 'Top level'} <Icon name="pencil" size={12} />
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        {fields.length > 0 && (
          <dl className="field-grid editing">
            {fields.map((f) => (
              <div className={`field ${f.type === 'longtext' ? 'wide' : ''}`} key={f.key}>
                <dt>
                  <label htmlFor={`c-${f.key}`}>{f.label}</label>
                </dt>
                <dd>
                  <FieldInput id={`c-${f.key}`} field={f} value={c.values[f.key]} onChange={(v) => setC({ ...c, values: { ...c.values, [f.key]: v } })} />
                </dd>
              </div>
            ))}
          </dl>
        )}
        {type && type.fields.length === 0 && <p className="muted small">“{type.name}” containers have no extra fields. Add some in Settings › Container types.</p>}
        <label className="stack">
          Notes
          <textarea rows={3} value={c.notes} onChange={(e) => setC({ ...c, notes: e.target.value })} />
        </label>
        <Attachments ids={c.attachments} editing onChange={(ids) => setC({ ...c, attachments: ids })} />
      </section>

      <section className="card">
        <h2 className="card-title">Item fields in this container</h2>
        <p className="muted small">
          Choose which fields items stored here (and in containers inside) show. E.g. clothing doesn’t need an asset number.
          {!rule && (inheritedFrom ? ` Currently inherited from “${inheritedFrom.name}”.` : type?.hiddenItemFields.length ? ` Currently using the “${type.name}” type defaults.` : ' Currently using the global fields.')}
        </p>
        {!rule ? (
          <button
            className="btn"
            onClick={() =>
              setRule(inheritedFrom?.itemFieldRule ? clone(inheritedFrom.itemFieldRule) : { ...emptyRule(), hidden: [...(type?.hiddenItemFields ?? [])] })
            }
          >
            Customize fields for this container
          </button>
        ) : (
          <>
            <div className="field-toggles">
              <div>
                <div className="small muted">Item details</div>
                {globalItem.map((f) => (
                  <label key={f.key} className="check">
                    <input type="checkbox" checked={!rule.hidden.includes(f.key)} onChange={(e) => setRule({ ...rule, hidden: e.target.checked ? rule.hidden.filter((k) => k !== f.key) : [...rule.hidden, f.key] })} />
                    {f.label}
                  </label>
                ))}
              </div>
              <div>
                <div className="small muted">Unit details</div>
                {globalUnit.map((f) => (
                  <label key={f.key} className="check">
                    <input type="checkbox" checked={!rule.hidden.includes(f.key)} onChange={(e) => setRule({ ...rule, hidden: e.target.checked ? rule.hidden.filter((k) => k !== f.key) : [...rule.hidden, f.key] })} />
                    {f.label}
                  </label>
                ))}
              </div>
            </div>
            <LocalFieldsEditor title="Extra item fields here" list={rule.extraItem} onChange={(l) => setRule({ ...rule, extraItem: l })} />
            <LocalFieldsEditor title="Extra unit fields here" list={rule.extraInstance} onChange={(l) => setRule({ ...rule, extraInstance: l })} />
            <button className="link-btn" onClick={() => setRule(null)}>
              Stop customizing (use {inheritedFrom ? `“${inheritedFrom.name}”` : 'defaults'})
            </button>
          </>
        )}
      </section>

      {picking && (
        <LocationPicker
          title="Put this container inside…"
          current={c.parentId}
          exclude={existing ? inv.descendants(existing.id) : undefined}
          noneLabel="Top level (no parent)"
          onClose={() => setPicking(false)}
          onPick={(pid) => {
            setPicking(false);
            setC({ ...c, parentId: pid });
          }}
        />
      )}
    </div>
  );
}

export function LocalFieldsEditor({ title, list, onChange }: { title: string; list: LocalFieldDef[]; onChange: (l: LocalFieldDef[]) => void }) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const add = () => {
    if (!label.trim()) return;
    onChange([...list, { key: uid('cf'), label: label.trim(), type, ...(type === 'select' ? { options: [] } : {}) }]);
    setLabel('');
  };
  return (
    <div className="local-fields">
      <div className="small muted">{title}</div>
      {list.map((f, i) => (
        <div key={f.key} className="row gap local-field">
          <input value={f.label} onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} aria-label="Field name" />
          <select value={f.type} onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, type: e.target.value as FieldType } : x)))} aria-label="Field type">
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          {f.type === 'select' && (
            <input
              placeholder="Choices, comma separated"
              value={(f.options ?? []).join(', ')}
              onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) } : x)))}
            />
          )}
          <button className="icon-btn danger" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label={`Remove ${f.label}`}>
            <Icon name="trash" size={14} />
          </button>
        </div>
      ))}
      <div className="row gap">
        <input value={label} placeholder="New field name" onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <select value={type} onChange={(e) => setType(e.target.value as FieldType)} aria-label="New field type">
          {TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        <button className="btn" onClick={add} disabled={!label.trim()}>
          Add
        </button>
      </div>
    </div>
  );
}

export { TYPES as FIELD_TYPES };
