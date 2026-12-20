import { useMemo, useState } from 'react';
import type { Item } from '../db/schema';
import { newItem, saveItem } from '../db/ops';
import { links, toast, useInventory } from '../state';
import { activeUnits, itemTitle } from '../lib/model';
import { Thumb } from './common';
import { Icon } from './Icon';

/** Field values for "items" fields are item ids separated by commas. */
export const refIds = (v: unknown): string[] =>
  String(v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const DEVICE_CATS = /electronic|computer|phone|appliance/i;

/** Links to other items (e.g. the devices software is installed on). New devices can be added on the spot. */
export function ItemRefsInput({ id, value, onChange, placeholder }: { id: string; value: unknown; onChange: (v: string | null) => void; placeholder?: string }) {
  const inv = useInventory();
  const ids = refIds(value);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const set = (next: string[]) => onChange(next.length ? next.join(',') : null);

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    return inv.items
      .filter((it) => !ids.includes(it.id) && activeUnits(it).length && String(it.values.category ?? '') !== 'Digital Assets')
      .filter((it) => !t || `${itemTitle(it)} ${it.values.brand ?? ''} ${it.values.model ?? ''}`.toLowerCase().includes(t))
      .sort((a, b) => Number(DEVICE_CATS.test(String(b.values.category ?? ''))) - Number(DEVICE_CATS.test(String(a.values.category ?? ''))) || itemTitle(a).localeCompare(itemTitle(b)))
      .slice(0, 8);
  }, [inv, q, ids]);

  const addNew = async () => {
    const name = q.trim();
    if (!name) return;
    const saved = await saveItem({ ...newItem(null), values: { name, category: 'Electronics' }, inbox: true }, true);
    set([...ids, saved.id]);
    setQ('');
    toast(`Added “${name}” (it’s in your Inbox for details)`);
  };

  return (
    <div className="refs">
      {ids.length > 0 && (
        <div className="chips">
          {ids.map((rid) => {
            const it = inv.items.find((x) => x.id === rid);
            return (
              <span key={rid} className="chip ref-chip">
                {it ? itemTitle(it) : 'Deleted item'}
                <button type="button" className="icon-btn tiny" aria-label="Remove" onClick={() => set(ids.filter((x) => x !== rid))}>
                  <Icon name="x" size={12} />
                </button>
              </span>
            );
          })}
        </div>
      )}
      <div className="refs-search">
        <input
          id={id}
          value={q}
          placeholder={placeholder ?? 'Search your devices…'}
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (matches[0] && q.trim()) {
                set([...ids, matches[0].id]);
                setQ('');
              } else void addNew();
            }
          }}
        />
        {open && (matches.length > 0 || q.trim()) && (
          <ul className="refs-menu">
            {matches.map((it) => (
              <li key={it.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    set([...ids, it.id]);
                    setQ('');
                  }}
                >
                  <Thumb src={inv.coverThumb(it)} category={it.values.category ?? ''} size={26} />
                  <span>{itemTitle(it)}</span>
                  <span className="muted small">{inv.pathString(activeUnits(it)[0]?.containerId ?? null)}</span>
                </button>
              </li>
            ))}
            {q.trim() && (
              <li>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void addNew()}>
                  <Icon name="plus" size={14} /> Add “{q.trim()}” as a new device
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ItemRefsView({ value }: { value: unknown }) {
  const inv = useInventory();
  const items = refIds(value)
    .map((id) => inv.items.find((x) => x.id === id))
    .filter((x): x is Item => !!x);
  if (!items.length) return <span className="muted">—</span>;
  return (
    <span className="chips inline">
      {items.map((it) => (
        <a key={it.id} className="chip ref-chip" href={`#${links.item(it.id)}`}>
          {itemTitle(it)}
        </a>
      ))}
    </span>
  );
}
