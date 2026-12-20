import { useMemo } from 'react';
import { Icon } from '../components/Icon';
import { BoxIcon, Empty, Stat, Thumb } from '../components/common';
import { ResultList, SearchFilters, setSearch, useSearch } from '../components/Sidebar';
import { go, links, useInventory } from '../state';
import { itemTitle } from '../lib/model';
import { money, dateTime } from '../lib/format';
import { isFiltering } from '../lib/search';
import { loadSampleData } from '../db/sample';
import { isSyncEnabled } from '../sync/engine';
import { GapFinder } from '../components/GapFinder';
import { endOfLife, lifeState, lifeText } from '../lib/lifespan';
import { allLoans, dueText, loanState } from '../lib/loans';
import type { Item } from '../db/schema';

function RecentList({ title, items, field }: { title: string; items: Item[]; field: 'createdAt' | 'updatedAt' }) {
  const inv = useInventory();
  return (
    <section className="card">
      <h2 className="card-title">{title}</h2>
      {items.length === 0 ? (
        <p className="muted small">Nothing yet.</p>
      ) : (
        <ul className="recent">
          {items.map((it) => (
            <li key={it.id}>
              <a href={`#${links.item(it.id)}`} className="recent-row">
                <Thumb src={inv.coverThumb(it)} category={it.values.category ?? ''} size={36} />
                <span className="result-body">
                  <span className="result-title">{itemTitle(it)}</span>
                  <span className="muted small">{inv.pathString(it.instances.find((u) => u.status === 'active')?.containerId ?? null)}</span>
                </span>
                <time className="muted small" dateTime={new Date(it[field]).toISOString()}>
                  {dateTime(it[field])}
                </time>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Loans and things wearing out, when there's something to say. */
function DashAlerts() {
  const inv = useInventory();
  const loans = allLoans(inv);
  const wearing = useMemo(() => endOfLife(inv.items), [inv]);
  if (!loans.length && !wearing.length) return null;
  return (
    <div className="dash-alerts">
      {wearing.length > 0 && (
        <section className="card">
          <h2 className="card-title">
            <a href={`#${links.lifespan()}`}>⏳ Wearing out · {wearing.length}</a>
          </h2>
          <ul className="recent">
            {wearing.slice(0, 4).map((e) => (
              <li key={e.unit.id}>
                <a href={`#${links.item(e.item.id, false, links.lifespan())}`} className="recent-row">
                  <Thumb src={inv.coverThumb(e.item)} category={e.item.values.category ?? ''} size={36} />
                  <span className="result-body">
                    <span className="result-title">{itemTitle(e.item)}</span>
                    <span className="muted small">{inv.pathString(e.unit.containerId)}</span>
                  </span>
                  <span className={`life-pill ${lifeState(e)}`}>{lifeText(e)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {loans.length > 0 && (
        <section className="card">
          <h2 className="card-title">
            <a href={`#${links.loans()}`}>🤝 On loan · {loans.length}</a>
          </h2>
          <ul className="recent">
            {loans.slice(0, 4).map((e) => (
              <li key={e.key}>
                <a href={`#${e.kind === 'unit' ? links.item(e.item.id, false, links.loans()) : links.container(e.container.id)}`} className="recent-row">
                  <span className="result-body">
                    <span className="result-title">{e.title}</span>
                    <span className="muted small">{e.loan.to}</span>
                  </span>
                  <span className={`loan-pill ${loanState(e.loan)}`}>{dueText(e.loan)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function Dashboard() {
  const inv = useInventory();
  const s = useSearch();
  const t = inv.grandTotals();
  const live = inv.items.filter((i) => i.instances.some((u) => u.status === 'active'));
  const recentAdded = useMemo(() => [...live].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6), [live]);
  const recentEdited = useMemo(() => [...live].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6), [live]);
  const archived = inv.items.filter((i) => i.instances.some((u) => u.status !== 'active')).length;
  const roots = inv.childrenOf(null);

  if (inv.items.length === 0 && inv.containers.size === 0) {
    return (
      <div className="page">
        <Empty icon="home" title="Welcome to Rembry">
          <p className="muted">
            Start with a place, such as your home, then add rooms, shelves and bins inside it. Add items wherever they live. Everything is saved on this device; connect
            Google Drive to back up and sync between your phone and computer. Already use Rembry on another device? Connect Google Drive first and your inventory will appear.
          </p>
          <div className="row gap center">
            <button className="btn primary" onClick={() => go(links.newContainer(null))}>
              <Icon name="plus" size={16} /> Add your first location
            </button>
            <button className="btn" onClick={() => go(links.newItem(null))}>
              <Icon name="plus" size={16} /> Add an item
            </button>
            {!isSyncEnabled() && (
              <button className="btn" onClick={() => go(links.settings('sync'))}>
                <Icon name="cloud" size={16} /> Connect Google Drive
              </button>
            )}
            <button className="btn" onClick={() => void loadSampleData()}>
              Try with sample data
            </button>
          </div>
        </Empty>
      </div>
    );
  }

  return (
    <div className="page dashboard">
      <div className="page-head">
        <h1>Dashboard</h1>
        <div className="row gap">
          <button className="btn primary" onClick={() => go(links.newItem(null))}>
            <Icon name="plus" size={16} /> Add item
          </button>
          <button className="btn" onClick={() => go(links.export())}>
            <Icon name="export" size={16} /> Export
          </button>
        </div>
      </div>
      <section className="card dash-search">
        <div className="search-input big">
          <Icon name="search" size={18} />
          <input type="search" placeholder="Search everything: names, brands, serial numbers, notes, places…" value={s.q} onChange={(e) => setSearch({ q: e.target.value })} />
        </div>
        <SearchFilters />
        {isFiltering(s) || s.sort !== 'name' ? <ResultList limit={50} /> : <p className="muted small">Type to search, or change the sort or filters to list items.</p>}
      </section>

      <div className="stats">
        <Stat label="Total value" value={money(t.value)} sub={t.unvalued ? `${t.unvalued} unit${t.unvalued === 1 ? '' : 's'} missing a value` : 'All units valued'} />
        <Stat label="Items" value={t.items} sub={t.units !== t.items ? `${t.units} units` : undefined} />
        <Stat label="Locations" value={inv.containers.size} />
        <Stat label="Archived" value={archived} sub={<a href={`#${links.archive()}`}>View archive</a>} />
      </div>

      <DashAlerts />

      <GapFinder />

      <div className="two-col">
        <RecentList title="Recently added" items={recentAdded} field="createdAt" />
        <RecentList title="Recently edited" items={recentEdited} field="updatedAt" />
      </div>

      {roots.length > 0 && (
        <section className="card">
          <h2 className="card-title">Locations</h2>
          <div className="box-grid">
            {roots.map((c) => {
              const ct = inv.totals(c.id, true);
              return (
                <a key={c.id} className="box-card" href={`#${links.container(c.id)}`}>
                  <span className="box-icon"><BoxIcon c={c} /></span>
                  <span className="box-name">{c.name}</span>
                  <span className="muted small">{ct.items} items</span>
                  <span className="box-value">{money(ct.value)}</span>
                </a>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
