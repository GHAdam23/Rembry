import { useEffect, useState } from 'react';
import { QUICK_ADD_EVENT, QuickAddModal, openQuickAdd } from './components/QuickAdd';
import { NavPane } from './components/Sidebar';
import { ListPane } from './components/ListPane';
import { Breadcrumbs, Empty, Stat, Toasts } from './components/common';
import { Icon } from './components/Icon';
import { SyncIndicator } from './components/SyncIndicator';
import { Dashboard } from './pages/Dashboard';
import { ContainerEditor, ContainerPage } from './pages/ContainerPage';
import { ItemPage } from './pages/ItemPage';
import { ExportPage } from './pages/ExportPage';
import { SettingsPage } from './pages/SettingsPage';
import { BulkAddPage } from './pages/BulkAddPage';
import { doRedo, doUndo, go, links, useInventory, useMediaQuery, useView, type View } from './state';
import { activeUnits } from './lib/model';
import { allLoans, loanState, notifyDueLoans } from './lib/loans';
import { money } from './lib/format';
import { endOfLife } from './lib/lifespan';

type ListView = Extract<View, { page: 'list' }>;

/** Right pane when nothing particular is selected in a non-container list. */
function ListSummary({ view }: { view: ListView }) {
  const inv = useInventory();
  if (view.list.kind === 'archive') {
    return (
      <div className="page">
        <Empty icon="archive" title="Archive">
          <p className="muted">Items marked lost, stolen, sold, donated or discarded. Each keeps its full record and the place it came from. Select one to see it or restore it.</p>
        </Empty>
      </div>
    );
  }
  if (view.list.kind === 'loans') {
    const loans = allLoans(inv);
    const overdue = loans.filter((e) => loanState(e.loan) === 'overdue').length;
    return (
      <div className="page">
        <Empty icon="grid" title="🤝 On loan">
          <p className="muted">
            {loans.length
              ? `${loans.length} thing${loans.length === 1 ? '' : 's'} lent out${overdue ? `, ${overdue} overdue` : ''}. Select one to see it or mark it returned.`
              : 'Nothing is lent out right now.'}
          </p>
          <p className="muted small">To lend something, open it and choose 🤝 Lend out from its ⋯ menu. Rembry reminds you when it's due back.</p>
        </Empty>
      </div>
    );
  }
  if (view.list.kind === 'lifespan') {
    const rows = endOfLife(inv.items);
    const past = rows.filter((e) => e.left <= 0).length;
    return (
      <div className="page">
        <Empty icon="grid" title="⏳ Wearing out">
          <p className="muted">
            {rows.length
              ? `${rows.length} thing${rows.length === 1 ? '' : 's'} near the end of ${rows.length === 1 ? 'its' : 'their'} life span${past ? `, ${past} already past it` : ''}. Plan replacements before they fail.`
              : 'Nothing is near the end of its life span.'}
          </p>
          <p className="muted small">Rembry adds the Life span field to the purchase date (or the manufactured date) to estimate when something will need replacing. Write life spans like “10 years” or “18 months”.</p>
        </Empty>
      </div>
    );
  }
  if (view.list.kind === 'inbox') {
    return (
      <div className="page">
        <Empty icon="grid" title="📥 Inbox">
          <p className="muted">Things you quick-added. Open one to fill in its details. It leaves the Inbox when you save it.</p>
        </Empty>
      </div>
    );
  }
  const t = view.list.kind === 'unassigned' ? inv.totals(null, false) : inv.grandTotals();
  return (
    <div className="page">
      <Empty icon="grid" title={view.list.kind === 'unassigned' ? 'Items without a location' : 'Everything you own'}>
        <p className="muted">Select an item to see its details.</p>
      </Empty>
      <div className="stats">
        <Stat label="Total value" value={money(t.value)} sub={t.unvalued ? `${t.unvalued} unit(s) without a value` : undefined} />
        <Stat label="Items" value={t.items} sub={t.units !== t.items ? `${t.units} units` : undefined} />
      </div>
    </div>
  );
}

/** Navigation bar above the record: a big Back button plus the record's location trail. */
function DetailBar({ view }: { view: ListView }) {
  const inv = useInventory();
  const { list, detail } = view;
  const cid = list.kind === 'container' ? list.id : null;
  const listLabel = (l: typeof list) =>
    l.kind === 'container' ? (inv.containers.get(l.id)?.name ?? 'Back') : l.kind === 'all' ? 'All items' : l.kind === 'unassigned' ? 'Unassigned' : l.kind === 'loans' ? 'On loan' : l.kind === 'inbox' ? 'Inbox' : l.kind === 'lifespan' ? 'Wearing out' : 'Archive';

  let back: { href: string; label: string } | null = null;
  let trail: string | null | undefined; // container whose path is shown
  let current: string | undefined;
  if (detail) {
    back = { href: view.base, label: listLabel(list) };
    if (detail.kind === 'item') {
      const it = inv.items.find((x) => x.id === detail.id);
      const units = it ? activeUnits(it) : [];
      trail = units.length ? units[0].containerId : cid;
    } else {
      trail = cid;
      current = detail.kind === 'new' ? 'New item' : detail.kind === 'add' ? 'New container' : detail.kind === 'edit' ? 'Edit' : undefined;
    }
  } else if (cid) {
    const c = inv.containers.get(cid);
    if (!c) return null;
    const parent = c.parentId ? inv.containers.get(c.parentId) : undefined;
    back = parent ? { href: links.container(parent.id), label: parent.name } : { href: links.browse(), label: 'All locations' };
    trail = c.parentId;
  } else return null;

  return (
    <div className="detail-bar">
      <button className="back-btn" onClick={() => go(back!.href)} title="Back">
        <Icon name="chevronLeft" size={20} />
        <span>{back.label}</span>
      </button>
      <div className="detail-bar-trail">
        {trail !== undefined && <Breadcrumbs containerId={trail} emptyLabel={detail ? 'Unassigned' : 'All locations'} />}
        {current && <span className="muted small"> · {current}</span>}
      </div>
    </div>
  );
}

function DetailPane({ view }: { view: ListView }) {
  const { list, detail } = view;
  const inv = useInventory();
  const cid = list.kind === 'container' ? list.id : null;
  switch (detail?.kind) {
    case 'item':
      return <ItemPage key={detail.id} id={detail.id} />;
    case 'new':
      return <ItemPage key={`new-${cid}`} id={null} newIn={cid} />;
    case 'add':
      return <ContainerEditor key={`add-${cid}`} parentId={cid} />;
    case 'edit': {
      const c = cid ? inv.containers.get(cid) : undefined;
      return c ? <ContainerEditor key={`edit-${cid}`} existing={c} /> : <ListSummary view={view} />;
    }
    default:
      return cid ? <ContainerPage key={cid} id={cid} /> : <ListSummary view={view} />;
  }
}

/** Legacy / external links like #/i/<id>: open the item inside its container's list. */
function ResolveItem({ id }: { id: string }) {
  const inv = useInventory();
  useEffect(() => {
    const it = inv.items.find((x) => x.id === id);
    const loc = it ? activeUnits(it)[0]?.containerId : null;
    const archived = it && activeUnits(it).length === 0;
    const base = archived ? links.archive() : loc && inv.containers.has(loc) ? links.container(loc) : it ? links.unassigned() : links.all();
    go(links.item(id, location.hash.includes('edit=1'), base), true);
  }, [id, inv]);
  return null;
}

function FullPage({ view }: { view: View }) {
  switch (view.page) {
    case 'export':
      return <ExportPage />;
    case 'settings':
      return <SettingsPage />;
    case 'bulk':
      return <BulkAddPage />;
    default:
      return <Dashboard />;
  }
}

function MobileTop({ view }: { view: View }) {
  const inv = useInventory();
  // "Up" walks the hierarchy: details -> list -> parent container -> locations.
  let up = links.browse();
  let label = 'Locations';
  const listName = (l: ListView['list']) =>
    l.kind === 'container' ? (inv.containers.get(l.id)?.name ?? 'Back') : ({ all: 'All items', unassigned: 'Unassigned', archive: 'Archive', loans: 'On loan', inbox: 'Inbox', lifespan: 'Wearing out' } as const)[l.kind];
  if (view.page === 'list') {
    if (view.detail) {
      up = view.base;
      label = listName(view.list);
    } else if (view.list.kind === 'container') {
      const c = inv.containers.get(view.list.id);
      const parent = c?.parentId ? inv.containers.get(c.parentId) : undefined;
      if (parent) {
        up = links.container(parent.id);
        label = parent.name;
      }
    }
  } else if (view.page === 'dashboard') label = '';
  return (
    <header className="mobile-top">
      {label ? (
        <button className="back-btn mobile" onClick={() => go(up)} aria-label={`Back to ${label}`}>
          <Icon name="chevronLeft" size={20} />
          <span>{label}</span>
        </button>
      ) : (
        <a href="#/" className="brand small">
          <img src="icon.svg" alt="" width={22} height={22} /> Rembry
        </a>
      )}
      <span className="grow" />
      <button className="icon-btn" onClick={() => void doUndo()} aria-label="Undo">
        <Icon name="undo" />
      </button>
      <SyncIndicator compact />
    </header>
  );
}

function MobileNav({ view }: { view: View }) {
  const at = view.page === 'list' ? (view.list.kind === 'archive' ? 'archive' : 'browse') : view.page;
  const addIn = view.page === 'list' && view.list.kind === 'container' ? view.list.id : null;
  const tab = (href: string, icon: string, label: string, active: boolean) => (
    <a href={`#${href}`} className={`tabbar-link ${active ? 'on' : ''}`}>
      <Icon name={icon} size={20} />
      <span>{label}</span>
    </a>
  );
  return (
    <nav className="tabbar">
      {tab(links.home(), 'dashboard', 'Home', at === 'dashboard')}
      {tab(links.browse(), 'folder', 'Browse', at === 'browse')}
      <a href={`#${links.newItem(addIn)}`} className="tabbar-add" aria-label="Add item">
        <Icon name="plus" size={26} />
      </a>
      {tab(links.archive(), 'archive', 'Archive', at === 'archive')}
      {tab(links.settings(), 'settings', 'More', at === 'settings' || at === 'export')}
    </nav>
  );
}

export function App() {
  const mobile = useMediaQuery('(max-width: 820px)');
  const view = useView();
  const inv = useInventory();
  const [quick, setQuick] = useState(false);
  useEffect(() => {
    const open = () => setQuick(true);
    window.addEventListener(QUICK_ADD_EVENT, open);
    return () => window.removeEventListener(QUICK_ADD_EVENT, open);
  }, []);
  const quickModal = quick && <QuickAddModal onClose={() => setQuick(false)} />;

  // Loan reminders: a notification (at most daily per loan) while Rembry is open.
  useEffect(() => {
    const check = () => notifyDueLoans(inv);
    check();
    const t = setInterval(check, 60 * 60 * 1000);
    return () => clearInterval(t);
  }, [inv]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void (e.shiftKey ? doRedo() : doUndo());
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        void doRedo();
      } else if (e.key.toLowerCase() === 'q' && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector('.modal')) {
        e.preventDefault();
        openQuickAdd();
      } else if (e.key === '/' && !e.ctrlKey && !e.metaKey) {
        const box = document.querySelector<HTMLInputElement>('.list-pane input[type=search], .dashboard input[type=search]');
        if (box) {
          e.preventDefault();
          box.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // On desktop the location tree is always visible, so "browse" means "all items".
  useEffect(() => {
    if (!mobile && view.page === 'browse') go(links.all(), true);
  }, [mobile, view]);

  if (view.page === 'resolve-item') return <ResolveItem id={view.id} />;

  if (mobile) {
    let body;
    if (view.page === 'browse') body = <NavPane />;
    else if (view.page === 'list') body = view.detail ? <DetailPane view={view} /> : <ListPane view={view} />;
    else body = <FullPage view={view} />;
    const scrolls = view.page !== 'browse' && !(view.page === 'list' && !view.detail);
    return (
      <div className="app mobile">
        {view.page !== 'browse' && <MobileTop view={view} />}
        <main className={`mobile-main ${scrolls ? 'content' : ''}`} key={location.hash}>
          {body}
        </main>
        <MobileNav view={view} />
        {quickModal}
        <Toasts />
      </div>
    );
  }

  return (
    <div className="app three">
      <NavPane />
      {view.page === 'list' ? (
        <>
          <ListPane view={view} />
          <main className="content detail-pane">
            <DetailBar view={view} />
            <DetailPane view={view} />
          </main>
        </>
      ) : (
        <main className="content full-pane">
          <FullPage view={view} />
        </main>
      )}
      {quickModal}
      <Toasts />
    </div>
  );
}
