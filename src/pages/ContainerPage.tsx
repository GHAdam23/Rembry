import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { Breadcrumbs, Empty, FieldInput, FieldView, Modal, Stat, Thumb } from '../components/common';
import { Attachments } from '../components/Attachments';
import { LocationPicker } from '../components/LocationPicker';
import { DND_CONTAINER, DND_ITEM } from '../components/Sidebar';
import { done, go, links, toast, useInventory, useLocalState } from '../state';
import type { Container, FieldType, ID, Item, ItemFieldRule, LocalFieldDef } from '../db/schema';
import { deleteContainer, emptyRule, moveContainer, newContainer, saveContainer, uid } from '../db/ops';
import { activeUnits, isEmptyValue, itemTitle, unitValue } from '../lib/model';
import { money } from '../lib/format';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

export function ContainerPage({ id }: { id: ID }) {
  if (id === 'unassigned') return <UnassignedPage />;
  if (id === 'new') return <ContainerEditor />;
  return <ContainerView id={id} />;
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

function ItemRow({ it, containerId }: { it: Item; containerId: ID | null }) {
  const inv = useInventory();
  const here = activeUnits(it).filter((u) => (u.containerId && inv.containers.has(u.containerId) ? u.containerId : null) === containerId);
  const n = here.reduce((s, u) => s + (u.qty || 1), 0);
  const val = here.reduce((s, u) => s + unitValue(it, u).value, 0);
  const sub = [it.values.brand, it.values.model, it.values.category].filter((x) => !isEmptyValue(x)).join(' · ');
  return (
    <li>
      <a
        className="item-row"
        href={`#${links.item(it.id)}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DND_ITEM, JSON.stringify({ itemId: it.id, fromContainerId: containerId }));
          e.dataTransfer.effectAllowed = 'move';
        }}
      >
        <Thumb src={inv.coverThumb(it)} />
        <span className="item-row-body">
          <span className="item-row-title">
            {itemTitle(it)} {n > 1 && <span className="qty-badge">×{n}</span>}
          </span>
          {sub && <span className="muted small">{sub}</span>}
        </span>
        <span className="item-row-value">{val ? money(val) : <span className="muted">—</span>}</span>
      </a>
    </li>
  );
}

function ItemList({ items, containerId }: { items: Item[]; containerId: ID | null }) {
  const [sort, setSort] = useLocalState<'name' | 'value' | 'recent'>('rembry.containerSort', 'name');
  const inv = useInventory();
  const sorted = useMemo(() => {
    const val = (it: Item) => activeUnits(it).reduce((s, u) => s + unitValue(it, u).value, 0);
    const arr = [...items];
    if (sort === 'name') arr.sort((a, b) => itemTitle(a).localeCompare(itemTitle(b)));
    if (sort === 'value') arr.sort((a, b) => val(b) - val(a));
    if (sort === 'recent') arr.sort((a, b) => b.updatedAt - a.updatedAt);
    return arr;
  }, [items, sort, inv]);
  return (
    <div>
      <div className="list-head">
        <h2 className="section-title">Items ({items.length})</h2>
        <select className="small-select" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort items">
          <option value="name">Name</option>
          <option value="value">Value</option>
          <option value="recent">Recently edited</option>
        </select>
      </div>
      <ul className="item-list">
        {sorted.map((it) => (
          <ItemRow key={it.id} it={it} containerId={containerId} />
        ))}
      </ul>
    </div>
  );
}

function SubContainers({ parent }: { parent: ID }) {
  const inv = useInventory();
  const kids = inv.childrenOf(parent);
  if (!kids.length) return null;
  return (
    <div>
      <h2 className="section-title">Inside ({kids.length})</h2>
      <div className="box-grid">
        {kids.map((k) => {
          const t = inv.totals(k.id, true);
          const subCount = inv.childrenOf(k.id).length;
          return (
            <a
              key={k.id}
              className="box-card"
              href={`#${links.container(k.id)}`}
              draggable
              onDragStart={(e) => e.dataTransfer.setData(DND_CONTAINER, k.id)}
            >
              <span className="box-icon">{inv.iconOf(k)}</span>
              <span className="box-name">{k.name}</span>
              <span className="muted small">
                {t.items} item{t.items === 1 ? '' : 's'}
                {subCount ? ` · ${subCount} inside` : ''}
              </span>
              <span className="box-value">{t.value ? money(t.value) : ''}</span>
            </a>
          );
        })}
      </div>
    </div>
  );
}

function ContainerView({ id }: { id: ID }) {
  const inv = useInventory();
  const c = inv.containers.get(id);
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    setEditing(false);
    setMenu(false);
  }, [id]);
  if (!c) {
    return (
      <div className="page">
        <Empty icon="folder" title="Container not found">
          <p className="muted">It may have been deleted or moved. Use undo if that was a mistake.</p>
        </Empty>
      </div>
    );
  }
  if (editing) return <ContainerEditor existing={c} onDone={() => setEditing(false)} />;

  const type = inv.typeOf(c);
  const fields = inv.containerFieldsFor(c).filter((f) => !isEmptyValue(c.values[f.key]));
  const items = inv.direct.get(c.id) ?? [];
  const kids = inv.childrenOf(c.id);

  return (
    <div className="page container-page">
      <section className="banner">
        <div className="banner-top">
          <Breadcrumbs containerId={c.parentId} emptyLabel="All locations" />
          <div className="banner-actions">
            <button className="btn primary" onClick={() => go(links.newItem(c.id))}>
              <Icon name="plus" size={16} /> Item
            </button>
            <button className="btn" onClick={() => go(links.container('new') + `?parent=${encodeURIComponent(c.id)}`)}>
              <Icon name="plus" size={16} /> Container
            </button>
            <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Edit container" title="Edit">
              <Icon name="pencil" />
            </button>
            <div className="menu-wrap">
              <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="More actions" aria-expanded={menu}>
                <Icon name="more" />
              </button>
              {menu && (
                <div className="menu" onClick={() => setMenu(false)}>
                  <button onClick={() => setMoving(true)}>
                    <Icon name="move" size={16} /> Move container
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
          <div className="banner-photo emoji">{inv.iconOf(c)}</div>
          <div className="banner-text">
            <h1>{c.name}</h1>
            <div className="subtitle">{type?.name ?? 'Container'}</div>
          </div>
        </div>
        <Totals id={c.id} />
      </section>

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

      <SubContainers parent={c.id} />
      {items.length > 0 && <ItemList items={items} containerId={c.id} />}
      {items.length === 0 && kids.length === 0 && (
        <Empty icon="folder" title="Nothing here yet">
          <p className="muted">Add items, or add containers inside this one (a shelf, a bin, a drawer…).</p>
          <div className="row gap center">
            <button className="btn primary" onClick={() => go(links.newItem(c.id))}>
              <Icon name="plus" size={16} /> Add item
            </button>
            <button className="btn" onClick={() => go(links.container('new') + `?parent=${encodeURIComponent(c.id)}`)}>
              <Icon name="plus" size={16} /> Add container
            </button>
          </div>
        </Empty>
      )}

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
    go(c.parentId ? links.container(c.parentId) : links.home(), true);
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

function UnassignedPage() {
  const inv = useInventory();
  const items = inv.direct.get(null) ?? [];
  return (
    <div className="page">
      <section className="banner">
        <div className="banner-main">
          <div className="banner-photo emoji">❔</div>
          <div className="banner-text">
            <h1>Unassigned</h1>
            <div className="subtitle">Items without a location</div>
          </div>
        </div>
        <Totals id={null} />
      </section>
      {items.length ? <ItemList items={items} containerId={null} /> : <Empty icon="check" title="Everything has a place" />}
    </div>
  );
}

// ---------------------------------------------------------------- editor

const TYPES: { value: FieldType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'longtext', label: 'Long text' },
  { value: 'number', label: 'Number' },
  { value: 'currency', label: 'Money' },
  { value: 'date', label: 'Date' },
  { value: 'url', label: 'Link' },
  { value: 'checkbox', label: 'Yes / No' },
  { value: 'select', label: 'Choice list' },
];

export function ContainerEditor({ existing, onDone }: { existing?: Container; onDone?: () => void }) {
  const inv = useInventory();
  const parentParam = new URLSearchParams(location.hash.split('?')[1] || '').get('parent') || null;
  const [c, setC] = useState<Container>(() => (existing ? clone(existing) : newContainer(parentParam, '', parentParam ? null : 'ctype-property')));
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
    if (onDone) onDone();
    else go(links.container(saved.id), true);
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
          <Breadcrumbs containerId={c.parentId} emptyLabel="All locations" />
          <div className="banner-actions">
            <button className="btn" onClick={() => (onDone ? onDone() : history.back())}>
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
