import { useMemo, useState, useSyncExternalStore, type DragEvent } from 'react';
import { Icon } from './Icon';
import { SyncIndicator } from './SyncIndicator';
import { Thumb } from './common';
import { doRedo, doUndo, done, go, links, toast, useHistoryState, useInventory, useLocalState, useRoute } from '../state';
import { categoriesInUse, defaultSearch, isFiltering, itemValue, runSearch, type SearchState } from '../lib/search';
import { db } from '../db/db';
import { itemTitle, quantityOf } from '../lib/model';
import { money, relTime } from '../lib/format';
import { moveContainer, moveInstances } from '../db/ops';
import type { Container, ID } from '../db/schema';

// ------------------------------------------------------------------ shared search state

let search: SearchState = (() => {
  try {
    return { ...defaultSearch, ...JSON.parse(sessionStorage.getItem('rembry.search') || '{}') };
  } catch {
    return defaultSearch;
  }
})();
const subs = new Set<() => void>();
export function setSearch(p: Partial<SearchState>) {
  search = { ...search, ...p };
  sessionStorage.setItem('rembry.search', JSON.stringify(search));
  subs.forEach((f) => f());
}
export function useSearch() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => search,
  );
}

// ------------------------------------------------------------------ drag & drop

export const DND_CONTAINER = 'application/x-rembry-container';
export const DND_ITEM = 'application/x-rembry-item';

async function handleDrop(e: DragEvent, targetId: ID | null, name: string) {
  e.preventDefault();
  const cid = e.dataTransfer.getData(DND_CONTAINER);
  const item = e.dataTransfer.getData(DND_ITEM);
  try {
    if (cid && cid !== targetId) {
      await moveContainer(cid, targetId);
      done(`Moved into ${name}`);
    } else if (item) {
      const { itemId, fromContainerId } = JSON.parse(item) as { itemId: ID; fromContainerId: ID | null };
      if (fromContainerId === targetId) return;
      const rec = await db.items.get(itemId);
      if (!rec) return;
      const ids = rec.instances.filter((u) => u.status === 'active' && u.containerId === fromContainerId).map((u) => u.id);
      await moveInstances(itemId, ids, targetId);
      done(`Moved to ${name}`);
    }
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), { tone: 'error' });
  }
}

// ------------------------------------------------------------------ tree

function TreeNode({ c, depth, activeId, open, toggle }: { c: Container; depth: number; activeId: ID | null; open: Set<ID>; toggle: (id: ID) => void }) {
  const inv = useInventory();
  const kids = inv.childrenOf(c.id);
  const isOpen = open.has(c.id);
  const t = inv.totals(c.id, true);
  const [over, setOver] = useState(false);
  return (
    <li>
      <div
        className={`tree-row ${activeId === c.id ? 'active' : ''} ${over ? 'drop-over' : ''}`}
        style={{ paddingLeft: 6 + depth * 16 }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DND_CONTAINER, c.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          void handleDrop(e, c.id, c.name);
        }}
      >
        <button className={`tree-toggle ${kids.length ? '' : 'invisible'}`} onClick={() => toggle(c.id)} aria-label={isOpen ? 'Collapse' : 'Expand'} aria-expanded={isOpen}>
          <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={14} />
        </button>
        <a className="tree-link" href={`#${links.container(c.id)}`}>
          <span className="tree-icon">{inv.iconOf(c)}</span>
          <span className="tree-name">{c.name}</span>
          <span className="tree-meta">{t.units > 0 ? t.units : ''}</span>
        </a>
      </div>
      {isOpen && kids.length > 0 && (
        <ul>
          {kids.map((k) => (
            <TreeNode key={k.id} c={k} depth={depth + 1} activeId={activeId} open={open} toggle={toggle} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Tree() {
  const inv = useInventory();
  const route = useRoute();
  // Stores containers whose open/closed state differs from the default (top level open, the rest closed).
  const [flipped, setFlipped] = useLocalState<ID[]>('rembry.treeFlipped', []);
  const activeId = route.parts[0] === 'c' ? route.parts[1] : null;
  const roots = inv.childrenOf(null);
  const open = useMemo(() => {
    const f = new Set(flipped);
    const s = new Set<ID>();
    for (const c of inv.containers.values()) {
      const isRoot = !c.parentId || !inv.containers.has(c.parentId);
      if (isRoot !== f.has(c.id)) s.add(c.id);
    }
    // Always reveal the active container's ancestors.
    if (activeId) inv.path(activeId).slice(0, -1).forEach((c) => s.add(c.id));
    return s;
  }, [flipped, activeId, inv]);
  const toggle = (id: ID) => setFlipped(flipped.includes(id) ? flipped.filter((x) => x !== id) : [...flipped, id]);
  const unassigned = inv.totals(null, false);
  const [over, setOver] = useState(false);
  return (
    <div className="tree">
      <div className="tree-head">
        <span>Locations</span>
        <button className="link-btn" onClick={() => go(links.container('new') + '?parent=')}>
          <Icon name="plus" size={14} /> Add
        </button>
      </div>
      {roots.length === 0 ? (
        <p className="muted small pad">No locations yet. Add your home, then rooms inside it.</p>
      ) : (
        <ul
          className={`tree-root ${over ? 'drop-over-root' : ''}`}
          onDragOver={(e) => {
            if (e.target === e.currentTarget) {
              e.preventDefault();
              setOver(true);
            }
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            setOver(false);
            if (e.target === e.currentTarget) void handleDrop(e, null, 'top level');
          }}
        >
          {roots.map((c) => (
            <TreeNode key={c.id} c={c} depth={0} activeId={activeId} open={open} toggle={toggle} />
          ))}
        </ul>
      )}
      {unassigned.units > 0 && (
        <a className={`tree-row tree-special ${route.parts[0] === 'c' && route.parts[1] === 'unassigned' ? 'active' : ''}`} href={`#${links.container('unassigned')}`}>
          <span className="tree-icon">❔</span>
          <span className="tree-name">Unassigned</span>
          <span className="tree-meta">{unassigned.units}</span>
        </a>
      )}
      <a className={`tree-row tree-special ${route.parts[0] === 'archive' ? 'active' : ''}`} href={`#${links.archive()}`}>
        <span className="tree-icon">🗃️</span>
        <span className="tree-name">Archive</span>
      </a>
    </div>
  );
}

// ------------------------------------------------------------------ search

export function SearchFilters() {
  const inv = useInventory();
  const s = useSearch();
  const cats = categoriesInUse(inv);
  const allContainers = [...inv.containers.values()].map((c) => ({ id: c.id, path: inv.pathString(c.id) })).sort((a, b) => a.path.localeCompare(b.path));
  return (
    <div className="filters">
      <label>
        Sort
        <select value={s.sort} onChange={(e) => setSearch({ sort: e.target.value as SearchState['sort'] })}>
          <option value="edited">Recently edited</option>
          <option value="added">Recently added</option>
          <option value="name">Name (A–Z)</option>
          <option value="value">Value (high–low)</option>
        </select>
      </label>
      <label>
        Status
        <select value={s.status} onChange={(e) => setSearch({ status: e.target.value as SearchState['status'] })}>
          <option value="active">In inventory</option>
          <option value="archived">Archived</option>
          <option value="all">All</option>
        </select>
      </label>
      <label>
        Category
        <select value={s.category} onChange={(e) => setSearch({ category: e.target.value })}>
          <option value="">Any</option>
          {cats.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label>
        Location
        <select value={s.containerId} onChange={(e) => setSearch({ containerId: e.target.value })}>
          <option value="">Anywhere</option>
          {allContainers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.path}
            </option>
          ))}
        </select>
      </label>
      <label>
        Photos
        <select value={s.photos} onChange={(e) => setSearch({ photos: e.target.value as SearchState['photos'] })}>
          <option value="">Any</option>
          <option value="with">Has photos/docs</option>
          <option value="without">Missing photos</option>
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={s.unvalued} onChange={(e) => setSearch({ unvalued: e.target.checked })} /> Missing a value
      </label>
      {isFiltering(s) && (
        <button className="link-btn" onClick={() => setSearch({ ...defaultSearch, sort: s.sort })}>
          Clear filters
        </button>
      )}
    </div>
  );
}

export function ResultList({ limit }: { limit?: number }) {
  const inv = useInventory();
  const s = useSearch();
  const route = useRoute();
  const results = useMemo(() => runSearch(inv, s), [inv, s]);
  const shown = limit ? results.slice(0, limit) : results;
  const activeId = route.parts[0] === 'i' ? route.parts[1] : null;
  return (
    <div className="results">
      <div className="results-count muted small">
        {results.length} item{results.length === 1 ? '' : 's'}
      </div>
      <ul>
        {shown.map((it) => {
          const firstLoc = it.instances.find((u) => u.status === 'active')?.containerId ?? null;
          const when = s.sort === 'added' ? `Added ${relTime(it.createdAt)}` : `Edited ${relTime(it.updatedAt)}`;
          const archived = it.instances.every((u) => u.status !== 'active');
          return (
            <li key={it.id}>
              <a className={`result ${activeId === it.id ? 'active' : ''}`} href={`#${links.item(it.id)}`} title={new Date(s.sort === 'added' ? it.createdAt : it.updatedAt).toLocaleString()}>
                <Thumb src={inv.coverThumb(it)} size={40} />
                <span className="result-body">
                  <span className="result-title">
                    {itemTitle(it)}
                    {quantityOf(it) > 1 && <span className="qty-badge">×{quantityOf(it)}</span>}
                    {archived && <span className="badge">Archived</span>}
                  </span>
                  <span className="result-sub muted">{archived ? it.instances[0]?.archivedFromPath ?? '' : inv.pathString(firstLoc)}</span>
                </span>
                <span className="result-when muted small">
                  {s.sort === 'value' ? money(itemValue(it)) : when}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      {limit && results.length > limit && <div className="muted small pad">Showing {limit} of {results.length}. Refine your search to see more.</div>}
    </div>
  );
}

// ------------------------------------------------------------------ sidebar

export function Sidebar() {
  const s = useSearch();
  const [showFilters, setShowFilters] = useState(false);
  const { canUndo, canRedo } = useHistoryState();
  const searching = isFiltering(s);
  return (
    <aside className="sidebar">
      <header className="side-head">
        <a href="#/" className="brand" aria-label="Rembry dashboard">
          <img src="icon.svg" alt="" width={26} height={26} />
          <span>Rembry</span>
        </a>
        <div className="side-head-actions">
          <button className="icon-btn" onClick={() => void doUndo()} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Icon name="undo" />
          </button>
          <button className="icon-btn" onClick={() => void doRedo()} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <Icon name="redo" />
          </button>
          <SyncIndicator />
        </div>
      </header>
      <div className="searchbar">
        <div className="search-input">
          <Icon name="search" size={16} />
          <input
            type="search"
            placeholder="Search items, serials, places…"
            value={s.q}
            onChange={(e) => setSearch({ q: e.target.value })}
            aria-label="Search inventory"
          />
        </div>
        <button className={`icon-btn ${showFilters || searching ? 'on' : ''}`} onClick={() => setShowFilters(!showFilters)} aria-label="Filters and sort" aria-expanded={showFilters}>
          <Icon name="filter" />
        </button>
      </div>
      {showFilters && <SearchFilters />}
      <div className="side-scroll">{searching || showFilters ? <ResultList /> : <Tree />}</div>
      <nav className="side-nav">
        <a href="#/" className="side-nav-link">
          <Icon name="dashboard" /> Dashboard
        </a>
        <a href={`#${links.export()}`} className="side-nav-link">
          <Icon name="export" /> Export
        </a>
        <a href={`#${links.settings()}`} className="side-nav-link">
          <Icon name="settings" /> Settings
        </a>
      </nav>
    </aside>
  );
}
