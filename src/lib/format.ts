import type { FieldValue } from '../db/schema';

let currency = 'USD';
export function setCurrency(c: string) {
  currency = c || 'USD';
}

export function money(n: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: opts.compact || Math.abs(n) >= 1000 ? 0 : 2,
      notation: opts.compact && Math.abs(n) >= 100000 ? 'compact' : 'standard',
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

export function dateTime(ts: number | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function relTime(ts: number | null | undefined): string {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(ts).toLocaleDateString();
}

export function displayValue(v: FieldValue | undefined, type: string): string {
  if (v === null || v === undefined || v === '') return '';
  switch (type) {
    case 'currency':
      return money(typeof v === 'number' ? v : Number(v));
    case 'checkbox':
      return v ? 'Yes' : 'No';
    case 'date': {
      const d = new Date(String(v) + 'T00:00:00');
      return isNaN(d.getTime()) ? String(v) : d.toLocaleDateString(undefined, { dateStyle: 'medium' });
    }
    default:
      return String(v);
  }
}

export function fileSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
