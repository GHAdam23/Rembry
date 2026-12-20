import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/db';
import { defaultSettings } from './db/defaults';
import { Inventory } from './lib/model';
import { setCurrency } from './lib/format';
import { redo, undo } from './db/ops';

// ------------------------------------------------------------------ router

export interface Route {
  parts: string[];
  query: URLSearchParams;
}

function parseHash(): Route {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(qs || '') };
}

let route = parseHash();
const routeSubs = new Set<() => void>();
window.addEventListener('hashchange', () => {
  route = parseHash();
  routeSubs.forEach((f) => f());
});

export function useRoute(): Route {
  return useSyncExternalStore(
    (f) => {
      routeSubs.add(f);
      return () => routeSubs.delete(f);
    },
    () => route,
  );
}

export function go(to: string, replace = false) {
  const h = '#' + (to.startsWith('/') ? to : '/' + to);
  if (replace) {
    history.replaceState(null, '', h);
    route = parseHash();
    routeSubs.forEach((f) => f());
  } else {
    location.hash = h;
  }
}

/** What the middle pane lists. */
export type ListCtx =
  | { kind: 'container'; id: string }
  | { kind: 'all' }
  | { kind: 'unassigned' }
  | { kind: 'archive' }
  | { kind: 'loans' }
  | { kind: 'inbox' }
  | { kind: 'lifespan' };
/** What the right pane shows. */
export type Detail =
  | { kind: 'item'; id: string }
  | { kind: 'new' } // new item in the listed container
  | { kind: 'info' } // container details (mobile needs this explicitly)
  | { kind: 'edit' } // edit the listed container
  | { kind: 'add' } // new container inside the listed one
  | null;

export type View =
  | { page: 'dashboard' | 'export' | 'settings' | 'browse' | 'bulk' }
  | { page: 'resolve-item'; id: string }
  | { page: 'list'; list: ListCtx; base: string; detail: Detail };

export function parseView(parts: string[]): View {
  const [head, a, ...rest] = parts;
  let list: ListCtx;
  let tail: string[] = [];
  switch (head) {
    case undefined:
      return { page: 'dashboard' };
    case 'export':
    case 'settings':
    case 'browse':
    case 'bulk':
      return { page: head };
    case 'i':
      return a ? { page: 'resolve-item', id: a } : { page: 'dashboard' };
    case 'c':
      if (!a) return { page: 'browse' };
      list = { kind: 'container', id: a };
      tail = rest;
      break;
    case 'all':
    case 'unassigned':
    case 'archive':
    case 'loans':
    case 'inbox':
    case 'lifespan':
      list = { kind: head };
      tail = a ? [a, ...rest] : [];
      break;
    default:
      return { page: 'dashboard' };
  }
  const base = list.kind === 'container' ? `/c/${encodeURIComponent(list.id)}` : `/${list.kind}`;
  let detail: Detail = null;
  if (tail[0] === 'i' && tail[1]) detail = { kind: 'item', id: tail[1] };
  else if (tail[0] === 'new' || tail[0] === 'info' || tail[0] === 'edit' || tail[0] === 'add') detail = { kind: tail[0] };
  return { page: 'list', list, base, detail };
}

export function useView(): View {
  const r = useRoute();
  return useMemo(() => parseView(r.parts), [r]);
}

/** The middle pane's base path right now, if a list is showing. */
function currentBase(): string | null {
  const v = parseView(route.parts);
  return v.page === 'list' ? v.base : null;
}

export const links = {
  home: () => '/',
  browse: () => '/browse',
  all: () => '/all',
  unassigned: () => '/unassigned',
  archive: () => '/archive',
  loans: () => '/loans',
  inbox: () => '/inbox',
  lifespan: () => '/lifespan',
  bulk: () => '/bulk',
  container: (id: string) => `/c/${encodeURIComponent(id)}`,
  containerInfo: (id: string) => `/c/${encodeURIComponent(id)}/info`,
  containerEdit: (id: string) => `/c/${encodeURIComponent(id)}/edit`,
  /** New container inside `parentId` (or at the top level). */
  newContainer: (parentId: string | null) => (parentId ? `/c/${encodeURIComponent(parentId)}/add` : '/all/add'),
  /** Opens an item, keeping the current list in the middle pane when there is one. */
  item: (id: string, edit = false, base: string | null = currentBase()) =>
    `${base ?? ''}/i/${encodeURIComponent(id)}${edit ? '?edit=1' : ''}`,
  newItem: (containerId: string | null) => (containerId ? `/c/${encodeURIComponent(containerId)}/new` : '/unassigned/new'),
  export: (containerId?: string | null) => `/export${containerId ? `?c=${encodeURIComponent(containerId)}` : ''}`,
  settings: (tab?: string) => `/settings${tab ? `?tab=${tab}` : ''}`,
};

// ------------------------------------------------------------------ inventory

const InventoryCtx = createContext<Inventory | null>(null);

export function InventoryProvider({ children }: { children: ReactNode }) {
  const data = useLiveQuery(async () => {
    const [items, containers, types, attachments, fields, settings] = await Promise.all([
      db.items.toArray(),
      db.containers.toArray(),
      db.containerTypes.toArray(),
      db.attachments.toArray(),
      db.fields.toArray(),
      db.settings.toArray(),
    ]);
    return { items, containers, types, attachments, fields, settings: settings[0] ?? defaultSettings() };
  });
  const inv = useMemo(
    () =>
      data
        ? new Inventory(data.items, data.containers, data.types, data.attachments, data.fields, data.settings)
        : null,
    [data],
  );
  if (inv) setCurrency(inv.settings.currency);
  if (!inv) return <div className="boot">Loading…</div>;
  return <InventoryCtx.Provider value={inv}>{children}</InventoryCtx.Provider>;
}

export function useInventory(): Inventory {
  const v = useContext(InventoryCtx);
  if (!v) throw new Error('no inventory');
  return v;
}

// ------------------------------------------------------------------ toasts

export interface Toast {
  id: number;
  text: string;
  tone?: 'info' | 'error';
  action?: { label: string; run: () => void };
}

let toasts: Toast[] = [];
let nextToast = 1;
const toastSubs = new Set<() => void>();
const emitToasts = () => toastSubs.forEach((f) => f());

export function toast(text: string, opts: Omit<Toast, 'id' | 'text'> & { ms?: number } = {}) {
  const t: Toast = { id: nextToast++, text, tone: opts.tone, action: opts.action };
  toasts = [...toasts.slice(-1), t];
  emitToasts();
  setTimeout(() => dismissToast(t.id), opts.ms ?? 5000);
}

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emitToasts();
}

export function useToasts() {
  return useSyncExternalStore(
    (f) => {
      toastSubs.add(f);
      return () => toastSubs.delete(f);
    },
    () => toasts,
  );
}

/** Shows a toast for a completed change with an Undo button. */
export function done(text: string) {
  toast(text, { action: { label: 'Undo', run: () => void doUndo() } });
}

export async function doUndo() {
  const label = await undo();
  toast(label ? `Undid: ${label}` : 'Nothing to undo', { action: label ? { label: 'Redo', run: () => void doRedo() } : undefined });
}

export async function doRedo() {
  const label = await redo();
  toast(label ? `Redid: ${label}` : 'Nothing to redo');
}

export function useHistoryState() {
  return (
    useLiveQuery(async () => ({
      canUndo: (await db.history.where('state').equals('done').count()) > 0,
      canRedo: (await db.history.where('state').equals('undone').count()) > 0,
    })) ?? { canUndo: false, canRedo: false }
  );
}

// ------------------------------------------------------------------ misc hooks

export function useMediaQuery(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const fn = () => setM(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [q]);
  return m;
}

/** Re-render every `ms` (for relative times). */
export function useTick(ms = 30_000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export function useLocalState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (nv: T) => {
      setV(nv);
      localStorage.setItem(key, JSON.stringify(nv));
    },
    [key],
  );
  return [v, set];
}
