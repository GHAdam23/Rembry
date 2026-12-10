import { useMemo, useState } from 'react';
import { Icon } from './Icon';
import { Breadcrumbs, Thumb } from './common';
import { DND_CONTAINER, DND_ITEM, SearchFilters, setSearch, useDropTarget, useSearch } from './Sidebar';
import { go, links, useInventory, useLocalState, type ListCtx, type View } from '../state';
import { activeUnits, Inventory, isEmptyValue, itemTitle, quantityOf, unitValue } from '../lib/model';
import { isFiltering, runSearch, sortItems, type SearchState, type SortKey } from '../lib/search';
import { money, relTime } from '../lib/format';
import { ARCHIVE_STATUSES, type Container, type ID, type Instance, type Item } from '../db/schema';

type ListView = Extract<View, { page: 'list' }>;

function listTitle(inv: Inventory, list: ListCtx): { icon: string; name: string } {
  switch (list.kind) {
    case 'container': {
      const c = inv.containers.get(list.id);
      return { icon: inv.iconOf(c), name: c?.name ?? 'Missing container' };
    }
    case 'all':
      return { icon: '🗂️', name: 'All items' };
    case 'unassigned':
      return { icon: '❔', name: 'Unassigned' };
    case 'archive':
      return { icon: '🗃️', name: 'Archive' };
  }
}

/** The line shown on the right of a row: the date or value the list is sorted by. */
function sortNote(it: Item, sort: SortKey, value: number) {
  if (sort === 'added') return relTime(it.createdAt);
  if (sort === 'edited') return relTime(it.updatedAt);
  return value ? money(value) : '';
}

function ItemRow({
  it,
  href,
  selected,
  sub,
  value,
  qty,
  sort,
  fromContainerId,
}: {
  it: Item;
  href: string;
  selected: boolean;
  sub: string;
  value: number;
  qty: number;
  sort: SortKey;
  fromContainerId: ID | null;
}) {
  const inv = useInventory();
  const when = sort === 'added' ? it.createdAt : it.updatedAt;
  return (
    <li>
      <a
        className={`row-link ${selected ? 'selected' : ''}`}
        href={`#${href}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DND_ITEM, JSON.stringify({ itemId: it.id, fromContainerId }));
          e.dataTransfer.effectAllowed = 'move';
        }}
        title={sort === 'added' || sort === 'edited' ? `${sort === 'added' ? 'Added' : 'Edited'} ${new Date(when).toLocaleString()}` : undefined}
      >
        <Thumb src={inv.coverThumb(it)} size={40} />
        <span className="row-body">
          <span className="row-title">
            {itemTitle(it)}
            {qty > 1 && <span className="qty-badge">×{qty}</span>}
          </span>
          {sub && <span className="row-sub">{sub}</span>}
        </span>
        <span className="row-note">{sortNote(it, sort, value)}</span>
      </a>
    </li>
  );
}

function ContainerRow({ c, href }: { c: Container; href: string }) {
  const inv = useInventory();
  const t = inv.totals(c.id, true);
  const kids = inv.childrenOf(c.id).length;
  const drop = useDropTarget(c.id, c.name);
  return (
    <li>
      <a
        className={`row-link ${drop.over ? 'drop-over' : ''}`}
        href={`#${href}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DND_CONTAINER, c.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        {...drop.props}
      >
        <span className="row-box-icon">{inv.iconOf(c)}</span>
        <span className="row-body">
          <span className="row-title">{c.name}</span>
          <span className="row-sub">
            {t.items} item{t.items === 1 ? '' : 's'}
            {kids ? ` · ${kids} container${kids === 1 ? '' : 's'}` : ''}
            {t.value ? ` · ${money(t.value)}` : ''}
          </span>
        </span>
        <Icon name="chevronRight" size={16} className="row-chevron" />
      </a>
    </li>
  );
}

function ArchiveRow({ it, u, href, selected }: { it: Item; u: Instance; href: string; selected: boolean }) {
  const inv = useInventory();
  const label = ARCHIVE_STATUSES.find((s) => s.value === u.status)?.label ?? u.status;
  return (
    <li>
      <a className={`row-link ${selected ? 'selected' : ''}`} href={`#${href}`}>
        <Thumb src={inv.coverThumb(it)} size={40} />
        <span className="row-body">
          <span className="row-title">
            {itemTitle(it)} <span className={`badge status-${u.status}`}>{label}</span>
          </span>
          <span className="row-sub">From {u.archivedFromPath || 'unknown'}</span>
        </span>
        <span className="row-note">{u.archivedAt ? relTime(u.archivedAt) : ''}</span>
      </a>
    </li>
  );
}

/** Middle pane: what's in the selected place (or the search results within it). */
export function ListPane({ view }: { view: ListView }) {
  const inv = useInventory();
  const s = useSearch();
  const { list, base, detail } = view;
  const [showFilters, setShowFilters] = useState(false);
  const [nested, setNested] = useLocalState('rembry.list.nested', false);
  const [addMenu, setAddMenu] = useState(false);
  const selectedItem = detail?.kind === 'item' ? detail.id : null;
  const { icon, name } = listTitle(inv, list);
  const container = list.kind === 'container' ? inv.containers.get(list.id) : undefined;
  const searching = isFiltering(s);

  const itemHref = (id: ID) => links.item(id, false, base);
  const locOf = (it: Item) => activeUnits(it)[0]?.containerId ?? null;
  const describe = (it: Item, showPath: boolean) =>
    showPath
      ? inv.pathString(locOf(it))
      : [it.values.brand, it.values.model].filter((x) => !isEmptyValue(x)).join(' · ') || String(it.values.category ?? '');

  // ---- figure out the rows
  const scoped: SearchState = useMemo(() => {
    if (list.kind === 'container') return { ...s, containerId: list.id, status: s.status === 'active' ? 'active' : s.status };
    if (list.kind === 'archive') return { ...s, status: 'archived' };
    return s;
  }, [s, list]);

  const content = useMemo(() => {
    const valueHere = (it: Item, where: Set<ID | null> | null) =>
      activeUnits(it)
        .filter((u) => !where || where.has(u.containerId && inv.containers.has(u.containerId) ? u.containerId : null))
        .reduce(
          (acc, u) => ({ value: acc.value + unitValue(it, u).value, qty: acc.qty + (u.qty || 1) }),
          { value: 0, qty: 0 },
        );

    if (list.kind === 'archive') {
      const pool = searching ? runSearch(inv, scoped) : inv.items;
      const rows: { it: Item; u: Instance }[] = [];
      for (const it of pool) for (const u of it.instances) if (u.status !== 'active') rows.push({ it, u });
      rows.sort((a, b) => (b.u.archivedAt ?? 0) - (a.u.archivedAt ?? 0));
      return { kind: 'archive' as const, rows };
    }

    let pool: Item[];
    let where: Set<ID | null> | null = null;
    let containers: Container[] = [];
    if (list.kind === 'container') {
      where = nested || searching ? new Set<ID | null>(inv.descendants(list.id)) : new Set<ID | null>([list.id]);
      pool = nested || searching ? inv.items.filter((it) => activeUnits(it).some((u) => where!.has(u.containerId))) : inv.direct.get(list.id) ?? [];
      if (!searching) containers = inv.childrenOf(list.id);
      if (searching) pool = runSearch(inv, scoped, s.status === 'active' ? pool : inv.items);
    } else if (list.kind === 'unassigned') {
      where = new Set<ID | null>([null]);
      pool = inv.direct.get(null) ?? [];
      if (searching) pool = runSearch(inv, scoped, pool);
    } else {
      pool = searching ? runSearch(inv, scoped) : inv.items.filter((it) => activeUnits(it).length > 0);
    }
    const items = sortItems(pool, s.sort).map((it) => ({ it, ...valueHere(it, where) }));
    if (s.sort === 'value') items.sort((a, b) => b.value - a.value);
    return { kind: 'items' as const, containers, items, showPath: list.kind === 'all' || nested || searching };
  }, [inv, list, s, scoped, nested, searching]);

  const count = content.kind === 'archive' ? content.rows.length : content.items.length;

  return (
    <section className="list-pane" aria-label={`${name} contents`}>
      <div className="list-top">
        <div className="search-input">
          <Icon name="search" size={16} />
          <input type="search" placeholder={`Search in ${name}`} value={s.q} onChange={(e) => setSearch({ q: e.target.value })} aria-label={`Search in ${name}`} />
          {s.q && (
            <button className="icon-btn tiny" onClick={() => setSearch({ q: '' })} aria-label="Clear search">
              <Icon name="x" size={14} />
            </button>
          )}
        </div>
        <button
          className={`icon-btn ${showFilters || (searching && !s.q) ? 'on' : ''}`}
          onClick={() => setShowFilters(!showFilters)}
          aria-label="Filters and sort"
          aria-expanded={showFilters}
          title="Filters and sort"
        >
          <Icon name="filter" />
        </button>
      </div>
      {showFilters && <SearchFilters compact hideLocation={list.kind !== 'all'} hideStatus={list.kind === 'archive'} />}

      <header className="list-head-bar">
        {container?.parentId && <Breadcrumbs containerId={container.parentId} emptyLabel="" />}
        <div className="list-title-row">
          <h2 className="list-title">
            <span className="list-title-icon">{icon}</span>
            {name}
          </h2>
          <div className="row">
            {container && (
              <a className="icon-btn info-btn" href={`#${links.containerInfo(container.id)}`} aria-label={`About ${container.name}`} title="Details">
                <Icon name="info" />
              </a>
            )}
            {list.kind !== 'archive' && (
              <div className="menu-wrap">
                <button className="icon-btn on" onClick={() => setAddMenu(!addMenu)} aria-label="Add" aria-expanded={addMenu} title="Add">
                  <Icon name="plus" />
                </button>
                {addMenu && (
                  <div className="menu" onClick={() => setAddMenu(false)}>
                    <button onClick={() => go(links.newItem(container?.id ?? null))}>
                      <Icon name="grid" size={16} /> New item{container ? ` in ${container.name}` : ''}
                    </button>
                    <button onClick={() => go(links.newContainer(container?.id ?? null))}>
                      <Icon name="folder" size={16} /> {container ? `New container inside ${container.name}` : 'New top-level location'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="list-tools">
          {container && !searching && (
            <label className="check small" title="Also list items stored in containers inside this one">
              <input type="checkbox" checked={nested} onChange={(e) => setNested(e.target.checked)} /> Everything inside
            </label>
          )}
          <span className="grow" />
          {list.kind !== 'archive' && <select className="small-select" value={s.sort} onChange={(e) => setSearch({ sort: e.target.value as SortKey })} aria-label="Sort by">
            <option value="name">A–Z</option>
            <option value="edited">Recently edited</option>
            <option value="added">Recently added</option>
            <option value="value">Value</option>
          </select>}
        </div>
      </header>

      <div className="list-scroll">
        {content.kind === 'archive' ? (
          <ul className="rows">
            {content.rows.map(({ it, u }) => (
              <ArchiveRow key={u.id} it={it} u={u} href={itemHref(it.id)} selected={selectedItem === it.id} />
            ))}
          </ul>
        ) : (
          <>
            {content.containers.length > 0 && (
              <>
                <div className="rows-label">Containers · {content.containers.length}</div>
                <ul className="rows">
                  {content.containers.map((c) => (
                    <ContainerRow key={c.id} c={c} href={links.container(c.id)} />
                  ))}
                </ul>
              </>
            )}
            {content.items.length > 0 && (
              <>
                <div className="rows-label">{searching ? `${count} match${count === 1 ? '' : 'es'}` : `Items · ${count}`}</div>
                <ul className="rows">
                  {content.items.map(({ it, value, qty }) => (
                    <ItemRow
                      key={it.id}
                      it={it}
                      href={itemHref(it.id)}
                      selected={selectedItem === it.id}
                      sub={describe(it, content.showPath)}
                      value={value}
                      qty={qty || quantityOf(it)}
                      sort={s.sort}
                      fromContainerId={list.kind === 'container' && !content.showPath ? list.id : locOf(it)}
                    />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        {count === 0 && (content.kind === 'archive' || content.containers.length === 0) && (
          <div className="list-empty">
            {searching ? (
              <>
                <p>No matches in {name}.</p>
                <button className="link-btn" onClick={() => setSearch({ q: '', category: '', photos: '', unvalued: false, containerId: '' })}>
                  Clear search
                </button>
              </>
            ) : list.kind === 'archive' ? (
              <p>Nothing archived. Sold, lost or donated items go here, with where they came from.</p>
            ) : (
              <>
                <p>Nothing here yet.</p>
                <div className="row gap center">
                  <button className="btn primary small" onClick={() => go(links.newItem(container?.id ?? null))}>
                    <Icon name="plus" size={14} /> Item
                  </button>
                  <button className="btn small" onClick={() => go(links.newContainer(container?.id ?? null))}>
                    <Icon name="plus" size={14} /> Container
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
