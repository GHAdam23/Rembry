import { useMemo, useState } from 'react';
import { BoxIcon, Modal } from './common';
import { Icon } from './Icon';
import { useInventory } from '../state';
import type { Container, ID } from '../db/schema';
import { newContainer, saveContainer } from '../db/ops';

const RECENT_KEY = 'rembry.recentLocations';

export function rememberLocation(id: ID | null) {
  if (!id) return;
  const list: ID[] = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
  localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...list.filter((x) => x !== id)].slice(0, 6)));
}

/**
 * Fast "where does this go?" picker: type to filter by any part of the path,
 * pick from recent places, or create a new container on the spot.
 */
export function LocationPicker({
  title = 'Choose location',
  current,
  exclude,
  allowNone = true,
  noneLabel = 'Unassigned',
  onPick,
  onClose,
}: {
  title?: string;
  current?: ID | null;
  /** Containers that can't be chosen (e.g. a container and its descendants when moving it). */
  exclude?: Set<ID>;
  allowNone?: boolean;
  noneLabel?: string;
  onPick: (id: ID | null) => void;
  onClose: () => void;
}) {
  const inv = useInventory();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState<{ parent: ID | null } | null>(null);
  const [newName, setNewName] = useState('');

  const flat = useMemo(() => {
    const out: { c: Container; depth: number; path: string }[] = [];
    const walk = (pid: ID | null, depth: number) => {
      for (const c of inv.childrenOf(pid)) {
        out.push({ c, depth, path: inv.pathString(c.id) });
        walk(c.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [inv]);

  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length ? flat.filter((x) => terms.every((t) => x.path.toLowerCase().includes(t))) : flat;
  const recent: ID[] = (JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') as ID[]).filter((id) => inv.containers.has(id) && !exclude?.has(id));

  const pick = (id: ID | null) => {
    rememberLocation(id);
    onPick(id);
  };

  const create = async () => {
    if (!newName.trim()) return;
    const c = newContainer(creating?.parent ?? null, newName.trim());
    await saveContainer(c, true);
    pick(c.id);
  };

  return (
    <Modal title={title} onClose={onClose}>
      <div className="search-input picker-search">
        <Icon name="search" size={16} />
        <input
          autoFocus
          placeholder="Type to find a place (e.g. garage bin)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches.length && !exclude?.has(matches[0].c.id)) pick(matches[0].c.id);
          }}
        />
      </div>
      {!q && recent.length > 0 && (
        <div className="picker-recent">
          <div className="muted small">Recent</div>
          <div className="chips">
            {recent.map((id) => (
              <button key={id} className="chip" onClick={() => pick(id)}>
                {inv.iconOf(inv.containers.get(id))} {inv.pathString(id)}
              </button>
            ))}
          </div>
        </div>
      )}
      <ul className="picker-list">
        {allowNone && !q && (
          <li>
            <button className={`picker-row ${current === null ? 'current' : ''}`} onClick={() => pick(null)}>
              <span className="tree-icon">❔</span> {noneLabel}
            </button>
          </li>
        )}
        {matches.map(({ c, depth, path }) => {
          const disabled = exclude?.has(c.id);
          return (
            <li key={c.id} className="picker-li">
              <button
                className={`picker-row ${current === c.id ? 'current' : ''}`}
                style={{ paddingLeft: q ? 10 : 10 + depth * 18 }}
                disabled={disabled}
                onClick={() => pick(c.id)}
                title={path}
              >
                <span className="tree-icon"><BoxIcon c={c} /></span>
                <span className="picker-name">{q ? path : c.name}</span>
                {current === c.id && <Icon name="check" size={16} />}
              </button>
              {!disabled && (
                <button className="icon-btn picker-add" title={`New container inside ${c.name}`} aria-label={`New container inside ${c.name}`} onClick={() => setCreating({ parent: c.id })}>
                  <Icon name="plus" size={14} />
                </button>
              )}
            </li>
          );
        })}
        {matches.length === 0 && <li className="muted pad">No matching places.</li>}
      </ul>
      {creating ? (
        <div className="picker-create">
          <div className="small muted">New container in {creating.parent ? inv.pathString(creating.parent) : 'top level'}</div>
          <div className="row">
            <input autoFocus value={newName} placeholder="Name" onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void create()} />
            <button className="btn primary" onClick={() => void create()} disabled={!newName.trim()}>
              Create &amp; choose
            </button>
          </div>
        </div>
      ) : (
        <button className="link-btn" onClick={() => setCreating({ parent: null })}>
          <Icon name="plus" size={14} /> New top-level location
        </button>
      )}
    </Modal>
  );
}
