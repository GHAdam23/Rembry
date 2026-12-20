import { useMemo, useState } from 'react';
import type { FieldDef, FieldScope, FieldType } from '../db/schema';
import { saveField, uid } from '../db/ops';
import { useInventory } from '../state';
import { Modal } from './common';
import { Icon } from './Icon';

const TYPES: { value: FieldType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'longtext', label: 'Long text' },
  { value: 'number', label: 'Number' },
  { value: 'currency', label: 'Money' },
  { value: 'date', label: 'Date' },
  { value: 'url', label: 'Link' },
  { value: 'checkbox', label: 'Yes / no' },
  { value: 'select', label: 'Choice list' },
];

/** "+ More fields": pick any field from Settings to fill in on this item, or create one on the spot. */
export function MoreFields({ shown, category, onAdd, onClose }: { shown: Set<string>; category: unknown; onAdd: (key: string) => void; onClose: () => void }) {
  const inv = useInventory();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const cat = String(category ?? '').trim();

  const available = useMemo(() => {
    const t = q.trim().toLowerCase();
    return inv.fields
      .filter((f) => (f.scope === 'item' || f.scope === 'instance') && !f.deleted && f.key !== 'name' && !shown.has(f.key))
      .filter((f) => !t || f.label.toLowerCase().includes(t))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [inv, q, shown]);
  const groups: [string, FieldDef[]][] = [
    ['About the item', available.filter((f) => f.scope === 'item')],
    ['For each unit', available.filter((f) => f.scope === 'instance')],
  ];

  return (
    <Modal title="Add fields" onClose={onClose}>
      {creating ? (
        <NewField
          defaultLabel={q}
          category={cat}
          onDone={(key) => {
            onAdd(key);
            onClose();
          }}
          onCancel={() => setCreating(false)}
        />
      ) : (
        <>
          <div className="search-input">
            <Icon name="search" size={16} />
            <input type="search" placeholder="Search fields…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search fields" />
          </div>
          {groups.map(
            ([title, list]) =>
              list.length > 0 && (
                <div key={title} className="more-group">
                  <div className="rows-label">{title}</div>
                  <div className="chips">
                    {list.map((f) => (
                      <button
                        key={f.id}
                        className="chip"
                        onClick={() => {
                          onAdd(f.key);
                          onClose();
                        }}
                        title={f.categories?.length ? `Usually for ${f.categories.join(', ')}` : undefined}
                      >
                        + {f.label}
                      </button>
                    ))}
                  </div>
                </div>
              ),
          )}
          {!available.length && <p className="muted small">{q ? `No field called “${q}”.` : 'Every field is already showing.'}</p>}
          <button className="btn" onClick={() => setCreating(true)}>
            <Icon name="plus" size={14} /> Create a new field{q.trim() ? ` “${q.trim()}”` : ''}
          </button>
          <p className="muted small">Fields are managed in Settings › Fields, where you can also choose which ones show on every item.</p>
        </>
      )}
    </Modal>
  );
}

function NewField({ defaultLabel, category, onDone, onCancel }: { defaultLabel: string; category: string; onDone: (key: string) => void; onCancel: () => void }) {
  const inv = useInventory();
  const [label, setLabel] = useState(defaultLabel.trim());
  const [type, setType] = useState<FieldType>('text');
  const [scope, setScope] = useState<FieldScope>('item');
  const [forCategory, setForCategory] = useState(!!category);
  const [options, setOptions] = useState('');
  const create = async () => {
    if (!label.trim()) return;
    const key = uid('f');
    const order = Math.max(0, ...inv.fields.filter((f) => f.scope === scope).map((f) => f.order)) + 1;
    await saveField(
      {
        id: `field-${key}`,
        key,
        label: label.trim(),
        type,
        scope,
        // Shown on every item of this category, or only where it's added by hand.
        enabled: forCategory,
        ...(forCategory && category ? { categories: [category] } : {}),
        builtin: false,
        order,
        createdAt: 0,
        updatedAt: 0,
        ...(type === 'select' ? { options: options.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
      },
      `Add field “${label.trim()}”`,
    );
    onDone(key);
  };
  return (
    <form
      className="loan-form"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <label className="stack">
        Field name
        <input value={label} onChange={(e) => setLabel(e.target.value)} autoFocus placeholder="e.g. Engraving" />
      </label>
      <div className="grid2">
        <label className="stack">
          Kind
          <select value={type} onChange={(e) => setType(e.target.value as FieldType)}>
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="stack">
          Belongs to
          <select value={scope} onChange={(e) => setScope(e.target.value as FieldScope)}>
            <option value="item">The item</option>
            <option value="instance">Each unit</option>
          </select>
        </label>
      </div>
      {type === 'select' && (
        <label className="stack">
          Choices
          <input value={options} onChange={(e) => setOptions(e.target.value)} placeholder="comma, separated" />
        </label>
      )}
      {category && (
        <label className="check">
          <input type="checkbox" checked={forCategory} onChange={(e) => setForCategory(e.target.checked)} /> Show it on every {category} item
        </label>
      )}
      <div className="row gap">
        <button type="button" className="btn" onClick={onCancel}>
          Back
        </button>
        <button className="btn primary" disabled={!label.trim()}>
          Create and add
        </button>
      </div>
    </form>
  );
}
