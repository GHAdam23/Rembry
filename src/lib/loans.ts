import type { Container, ID, Instance, Item, Loan } from '../db/schema';
import type { Inventory } from './model';
import { activeUnits, itemTitle } from './model';

/** Today as YYYY-MM-DD in local time. */
export function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Whole days from today until `date` (negative = past). */
export function daysUntil(date: string, now = new Date()): number {
  const [y, m, d] = date.split('-').map(Number);
  const a = Date.UTC(y, m - 1, d);
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((a - b) / 86_400_000);
}

export type LoanState = 'overdue' | 'due-soon' | 'out';
export const DUE_SOON_DAYS = 3;

export function loanState(loan: Loan, now = new Date()): LoanState {
  if (!loan.due) return 'out';
  const n = daysUntil(loan.due, now);
  return n < 0 ? 'overdue' : n <= DUE_SOON_DAYS ? 'due-soon' : 'out';
}

export function fmtDay(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const sameYear = y === new Date().getFullYear();
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** "due in 3 days", "due today", "2 days overdue", "no due date". */
export function dueText(loan: Loan, now = new Date()): string {
  if (!loan.due) return 'no due date';
  const n = daysUntil(loan.due, now);
  if (n === 0) return 'due today';
  if (n === 1) return 'due tomorrow';
  if (n > 1) return `due ${fmtDay(loan.due)} (in ${n} days)`;
  return n === -1 ? '1 day overdue' : `${-n} days overdue`;
}

export type LoanEntry =
  | { kind: 'unit'; key: string; item: Item; units: Instance[]; loan: Loan; title: string }
  | { kind: 'container'; key: string; container: Container; loan: Loan; title: string };

/** Everything currently lent out, most urgent first. */
export function allLoans(inv: Inventory): LoanEntry[] {
  const out: LoanEntry[] = [];
  for (const it of inv.items) {
    // Units of one item lent together show as one entry.
    const groups = new Map<string, Instance[]>();
    for (const u of activeUnits(it)) {
      if (!u.loan) continue;
      const k = JSON.stringify([u.loan.to, u.loan.since, u.loan.due]);
      groups.set(k, [...(groups.get(k) ?? []), u]);
    }
    for (const units of groups.values()) {
      const n = units.reduce((a, u) => a + (u.qty || 1), 0);
      out.push({ kind: 'unit', key: units[0].id, item: it, units, loan: units[0].loan!, title: itemTitle(it) + (n > 1 ? ` ×${n}` : '') });
    }
  }
  for (const c of inv.containers.values()) if (c.loan) out.push({ kind: 'container', key: c.id, container: c, loan: c.loan, title: c.name });
  const rank = (l: Loan) => (l.due ? daysUntil(l.due) : 1e6);
  return out.sort((a, b) => rank(a.loan) - rank(b.loan) || a.title.localeCompare(b.title));
}

/** The loan covering a container, its own or one of its parents'. */
export function containerLoan(inv: Inventory, id: ID | null): { loan: Loan; by: Container } | null {
  for (const c of [...inv.path(id)].reverse()) if (c.loan) return { loan: c.loan, by: c };
  return null;
}

/** People things were lent to before, for autocomplete. */
export function borrowers(inv: Inventory): string[] {
  const set = new Set<string>();
  for (const e of allLoans(inv)) set.add(e.loan.to);
  for (const it of inv.items) for (const u of it.instances) if (u.loan?.to) set.add(u.loan.to);
  return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

// ------------------------------------------------------------------ calendar file

const icsEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** An .ics event on the due date with a morning alarm, so the phone's calendar reminds you even when Rembry is closed. */
export function loanICS(title: string, loan: Loan): string {
  const day = loan.due!.replace(/-/g, '');
  const [y, m, d] = loan.due!.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, '');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const desc = `Lent to ${loan.to} on ${loan.since}.${loan.note ? ` ${loan.note}` : ''}`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Rembry//Loans//EN',
    'BEGIN:VEVENT',
    `UID:${day}-${Math.random().toString(36).slice(2)}@rembry`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${day}`,
    `DTEND;VALUE=DATE:${next}`,
    `SUMMARY:${icsEscape(`Get back: ${title} (${loan.to})`)}`,
    `DESCRIPTION:${icsEscape(desc)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(`${title} is due back from ${loan.to}`)}`,
    'TRIGGER:-PT15H', // 9am the day before (all-day events start at midnight)
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(`${title} is due back today`)}`,
    'TRIGGER:PT9H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

// ------------------------------------------------------------------ notifications

const NOTIFIED_KEY = 'rembry.loanNotified';

/**
 * Shows a system notification (while Rembry is open) for loans that are due soon
 * or overdue, at most once a day per loan. Returns the entries that need attention.
 */
export function notifyDueLoans(inv: Inventory): LoanEntry[] {
  const urgent = allLoans(inv).filter((e) => loanState(e.loan) !== 'out');
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return urgent;
  const day = today();
  let seen: Record<string, string> = {};
  try {
    seen = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? '{}');
  } catch {
    /* ignore */
  }
  for (const e of urgent) {
    if (seen[e.key] === day) continue;
    seen[e.key] = day;
    try {
      new Notification(`${e.title}: ${dueText(e.loan)}`, { body: `Lent to ${e.loan.to}`, tag: `loan-${e.key}`, icon: 'icon-192.png' });
    } catch {
      // Some mobile browsers only allow notifications from a service worker.
      void navigator.serviceWorker?.ready.then((r) =>
        r.showNotification(`${e.title}: ${dueText(e.loan)}`, { body: `Lent to ${e.loan.to}`, tag: `loan-${e.key}`, icon: 'icon-192.png' }),
      );
    }
  }
  localStorage.setItem(NOTIFIED_KEY, JSON.stringify(seen));
  return urgent;
}
