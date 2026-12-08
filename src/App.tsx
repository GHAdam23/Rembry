import { useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { Toasts } from './components/common';
import { Icon } from './components/Icon';
import { SyncIndicator } from './components/SyncIndicator';
import { Dashboard } from './pages/Dashboard';
import { ContainerPage } from './pages/ContainerPage';
import { ItemPage } from './pages/ItemPage';
import { ArchivePage } from './pages/ArchivePage';
import { ExportPage } from './pages/ExportPage';
import { SettingsPage } from './pages/SettingsPage';
import { doRedo, doUndo, go, links, useMediaQuery, useRoute, useInventory } from './state';

function Content() {
  const { parts, query } = useRoute();
  switch (parts[0]) {
    case 'c':
      return <ContainerPage key={parts[1]} id={parts[1]} />;
    case 'i':
      return <ItemPage key={parts[1]} id={parts[1]} />;
    case 'new':
      return <ItemPage key={`new-${query.get('c')}`} id={null} newIn={query.get('c')} />;
    case 'archive':
      return <ArchivePage />;
    case 'export':
      return <ExportPage />;
    case 'settings':
      return <SettingsPage />;
    default:
      return <Dashboard />;
  }
}

function MobileTop() {
  const { parts } = useRoute();
  const inv = useInventory();
  // A sensible "up" target: an item goes to its container, a container to its parent.
  let up: string | null = links.browse();
  if (parts[0] === 'c' && parts[1]) {
    const c = inv.containers.get(parts[1]);
    up = c?.parentId ? links.container(c.parentId) : links.browse();
  } else if (parts[0] === 'i' && parts[1]) {
    const it = inv.items.find((x) => x.id === parts[1]);
    const cid = it?.instances.find((u) => u.status === 'active')?.containerId;
    up = cid ? links.container(cid) : links.browse();
  }
  return (
    <header className="mobile-top">
      <button className="icon-btn" onClick={() => (history.length > 1 ? history.back() : go(up!))} aria-label="Back">
        <Icon name="chevronLeft" />
      </button>
      <a href="#/" className="brand small">
        <img src="icon.svg" alt="" width={22} height={22} /> Rembry
      </a>
      <span className="grow" />
      <button className="icon-btn" onClick={() => void doUndo()} aria-label="Undo">
        <Icon name="undo" />
      </button>
      <SyncIndicator compact />
    </header>
  );
}

function MobileNav() {
  const { parts } = useRoute();
  const at = parts[0] ?? '';
  const tab = (href: string, icon: string, label: string, active: boolean) => (
    <a href={`#${href}`} className={`tabbar-link ${active ? 'on' : ''}`}>
      <Icon name={icon} size={20} />
      <span>{label}</span>
    </a>
  );
  return (
    <nav className="tabbar">
      {tab(links.home(), 'dashboard', 'Home', at === '')}
      {tab(links.browse(), 'folder', 'Browse', at === 'browse' || at === 'c')}
      <a href={`#${links.newItem(parts[0] === 'c' && parts[1] !== 'new' && parts[1] !== 'unassigned' ? parts[1] : null)}`} className="tabbar-add" aria-label="Add item">
        <Icon name="plus" size={26} />
      </a>
      {tab(links.archive(), 'archive', 'Archive', at === 'archive')}
      {tab(links.settings(), 'settings', 'More', at === 'settings' || at === 'export')}
    </nav>
  );
}

export function App() {
  const mobile = useMediaQuery('(max-width: 820px)');
  const { parts } = useRoute();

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
      } else if (e.key === '/' && !e.ctrlKey && !e.metaKey) {
        const box = document.querySelector<HTMLInputElement>('.sidebar input[type=search]');
        if (box) {
          e.preventDefault();
          box.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Desktop has the browser on the left at all times; /browse just shows the dashboard on the right.
  useEffect(() => {
    if (!mobile && parts[0] === 'browse') go(links.home(), true);
  }, [mobile, parts]);

  if (mobile) {
    const browsing = parts[0] === 'browse';
    return (
      <div className="app mobile">
        {browsing ? (
          <Sidebar />
        ) : (
          <>
            <MobileTop />
            <main className="content" key={parts.join('/')}>
              <Content />
            </main>
          </>
        )}
        <MobileNav />
        <Toasts />
      </div>
    );
  }

  return (
    <div className="app">
      <Sidebar />
      <main className="content">
        <Content />
      </main>
      <Toasts />
    </div>
  );
}
