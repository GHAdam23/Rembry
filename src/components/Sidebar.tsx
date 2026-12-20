import { useMemo, useState, useSyncExternalStore, type DragEvent } from 'react';
import { Icon } from './Icon';
import { SyncIndicator } from './SyncIndicator';
import { BoxIcon, Thumb } from './common';
import { doRedo, doUndo, done, go, links, toast, useHistoryState, useInventory, useLocalState, useView } from '../state';
import { categoriesInUse, defaultSearch, isFiltering, itemValue, runSearch, type SearchState } from '../lib/search';
import { db } from '../db/db';
import { itemTitle, quantityOf } from '../lib/model';
import { money, relTime } from '../lib/format';
import { moveContainer, moveInstances } from '../db/ops';
import type { Container, ID } from '../db/schema';
import { allLoans, loanState } from '../lib/loans';
import { openQuickAdd } from './QuickAdd';
import { endOfLife } from '../lib/lifespan';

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

export async function handleDrop(e: DragEvent, targetId: ID | null, name: string) {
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

/** Props that make an element accept dragged containers and items. */
export function useDropTarget(targetId: ID | null, name: string) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (![...e.dataTransfer.types].some((t) => t === DND_CONTAINER || t === DND_ITEM)) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        setOver(false);
        void handleDrop(e, targetId, name);
      },
    },
  };
}

// ------------------------------------------------------------------ tree

function TreeNode({ c, depth, activeId, open, toggle }: { c: Container; depth: number; activeId: ID | null; open: Set<ID>; toggle: (id: ID) => void }) {
  const inv = useInventory();
  const kids = inv.childrenOf(c.id);
  const isOpen = open.has(c.id);
  const t = inv.totals(c.id, true);
  const drop = useDropTarget(c.id, c.name);
  return (
    <li>
      <div
        className={`tree-row ${activeId === c.id ? 'active' : ''} ${drop.over ? 'drop-over' : ''}`}
        style={{ paddingLeft: 6 + depth * 16 }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DND_CONTAINER, c.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        {...drop.props}
      >
        <button className={`tree-toggle ${kids.length ? '' : 'invisible'}`} onClick={() => toggle(c.id)} aria-label={isOpen ? 'Collapse' : 'Expand'} aria-expanded={isOpen}>
          <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={14} />
        </button>
        <a className="tree-link" href={`#${links.container(c.id)}`}>
          <span className="tree-icon"><BoxIcon c={c} /></span>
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
  const view = useView();
  // Stores containers whose open/closed state differs from the default (top level open, the rest closed).
  const [flipped, setFlipped] = useLocalState<ID[]>('rembry.treeFlipped', []);
  const activeId = view.page === 'list' && view.list.kind === 'container' ? view.list.id : null;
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
  const [over, setOver] = useState(false);
  return (
    <div className="tree">
      <div className="tree-head">
        <span>Locations</span>
        <button className="link-btn" onClick={() => go(links.newContainer(null))}>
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
    </div>
  );
}

// ------------------------------------------------------------------ search

export function SearchFilters({ compact, hideLocation, hideStatus }: { compact?: boolean; hideLocation?: boolean; hideStatus?: boolean } = {}) {
  const inv = useInventory();
  const s = useSearch();
  const cats = categoriesInUse(inv);
  const allContainers = [...inv.containers.values()].map((c) => ({ id: c.id, path: inv.pathString(c.id) })).sort((a, b) => a.path.localeCompare(b.path));
  return (
    <div className={`filters ${compact ? 'filters-compact' : ''}`}>
      {!compact && <label>
        Sort
        <select value={s.sort} onChange={(e) => setSearch({ sort: e.target.value as SearchState['sort'] })}>
          <option value="edited">Recently edited</option>
          <option value="added">Recently added</option>
          <option value="name">Name (A–Z)</option>
          <option value="value">Value (high–low)</option>
        </select>
      </label>}
      {!hideStatus && <label>
        Status
        <select value={s.status} onChange={(e) => setSearch({ status: e.target.value as SearchState['status'] })}>
          <option value="active">In inventory</option>
          <option value="archived">Archived</option>
          <option value="all">All</option>
        </select>
      </label>}
      <label>
        Category
        <select value={s.category} onChange={(e) => setSearch({ category: e.target.value })}>
          <option value="">Any</option>
          {cats.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      {!hideLocation && <label>
        Location
        <select value={s.containerId} onChange={(e) => setSearch({ containerId: e.target.value })}>
          <option value="">Anywhere</option>
          {allContainers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.path}
            </option>
          ))}
        </select>
      </label>}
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
  const view = useView();
  const results = useMemo(() => runSearch(inv, s), [inv, s]);
  const shown = limit ? results.slice(0, limit) : results;
  const activeId = view.page === 'list' && view.detail?.kind === 'item' ? view.detail.id : null;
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
                <Thumb src={inv.coverThumb(it)} category={it.values.category ?? ''} size={40} />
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

// ------------------------------------------------------------------ left pane

function NavLink({
  href,
  icon,
  label,
  count,
  badge,
  zero,
  active,
}: {
  href: string;
  icon: string;
  label: string;
  count?: number;
  badge?: { n: number; tone?: 'danger' | 'warn'; title?: string };
  /** Show a 0 when empty (nothing to do is worth seeing). */
  zero?: boolean;
  active: boolean;
}) {
  return (
    <a href={`#${href}`} className={`nav-link ${active ? 'active' : ''}`}>
      <span className="nav-icon">{icon}</span>
      <span className="tree-name">{label}</span>
      {badge && badge.n > 0 ? (
        <span className={`nav-badge ${badge.tone ?? ''}`} title={badge.title}>
          {badge.n}
        </span>
      ) : (
        count !== undefined && (count > 0 || zero) && <span className="tree-meta">{count}</span>
      )}
    </a>
  );
}

/** Left pane: where to look. Shortcuts, then the location tree. */
export function NavPane() {
  const inv = useInventory();
  const view = useView();
  const { canUndo, canRedo } = useHistoryState();
  const kind = view.page === 'list' ? view.list.kind : view.page;
  const live = inv.items.filter((i) => i.instances.some((u) => u.status === 'active')).length;
  const archived = inv.items.filter((i) => i.instances.some((u) => u.status !== 'active')).length;
  const unassigned = inv.totals(null, false).items;
  const inbox = inv.items.filter((i) => i.inbox).length;
  const wearing = useMemo(() => endOfLife(inv.items), [inv]);
  const wearingPast = wearing.filter((e) => e.left <= 0).length;
  const loans = allLoans(inv);
  const late = loans.filter((e) => loanState(e.loan) === 'overdue').length;
  const soon = loans.filter((e) => loanState(e.loan) === 'due-soon').length;
  return (
    <aside className="nav-pane">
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
        </div>
      </header>
      <div className="side-sync">
        <SyncIndicator />
      </div>
      <div className="side-add">
        <button className="btn accent small" onClick={openQuickAdd} title="Add an item with just a name (Q)">
          <span aria-hidden>⚡</span> Quick add
        </button>
        <button className="btn small" onClick={() => go(links.bulk())} title="Add many items in a grid">
          <Icon name="grid" size={14} /> Add several
        </button>
      </div>
      <div className="side-scroll">
        <nav className="nav-links">
          <NavLink href={links.home()} icon="📊" label="Dashboard" active={kind === 'dashboard'} />
          <NavLink href={links.all()} icon="🗂️" label="All items" count={live} active={kind === 'all'} />
          {unassigned > 0 && <NavLink href={links.unassigned()} icon="❔" label="Unassigned" count={unassigned} active={kind === 'unassigned'} />}
          <NavLink href={links.inbox()} icon="📥" label="Inbox" count={0} zero badge={{ n: inbox, tone: 'warn', title: 'Quick-added, waiting for details' }} active={kind === 'inbox'} />
          {(loans.length > 0 || kind === 'loans') && (
            <NavLink
              href={links.loans()}
              icon="🤝"
              label="On loan"
              count={loans.length}
              badge={late || soon ? { n: late || soon, tone: late ? 'danger' : 'warn', title: late ? `${late} overdue` : `${soon} due soon` } : undefined}
              active={kind === 'loans'}
            />
          )}
          {(wearing.length > 0 || kind === 'lifespan') && (
            <NavLink
              href={links.lifespan()}
              icon="⏳"
              label="Wearing out"
              count={wearing.length}
              badge={wearingPast ? { n: wearing.length, tone: 'warn', title: `${wearingPast} past their expected life, ${wearing.length - wearingPast} coming up` } : undefined}
              active={kind === 'lifespan'}
            />
          )}
          <NavLink href={links.archive()} icon="🗃️" label="Archive" count={archived} active={kind === 'archive'} />
        </nav>
        <Tree />
      </div>
      <nav className="side-nav">
        <a href={`#${links.export()}`} className={`side-nav-link ${kind === 'export' ? 'on' : ''}`}>
          <Icon name="export" /> Export
        </a>
        <a href={`#${links.settings()}`} className={`side-nav-link ${kind === 'settings' ? 'on' : ''}`}>
          <Icon name="settings" /> Settings
        </a>
      </nav>
    </aside>
  );
}
