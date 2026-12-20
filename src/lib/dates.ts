// Dates that can be as precise as you know them: "2021", "June 2021" or "June 6, 2021".
// Stored as YYYY, YYYY-MM or YYYY-MM-DD so they sort and export cleanly.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');

function monthOf(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, '');
  if (w.length < 3) return null;
  const i = MONTHS.findIndex((m) => w.startsWith(m) || (w === 'sept' && m === 'sep'));
  return i < 0 ? null : i + 1;
}

const year = (y: number) => (y < 100 ? (y + 2000 > new Date().getFullYear() + 1 ? 1900 + y : 2000 + y) : y);
const validDay = (y: number, m: number, d: number) => d >= 1 && d <= new Date(y, m, 0).getDate();

/** Does the browser's locale write the day before the month (6/12/2021 = 6 December)? */
function dayFirst(): boolean {
  try {
    const parts = new Intl.DateTimeFormat(undefined).formatToParts(new Date(2021, 11, 6));
    return parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month');
  } catch {
    return false;
  }
}

/**
 * Understands "2021", "6/2021", "2021-06", "June 2021", "Jun '21", "June 6 2021", "6 June 2021",
 * "6/6/2021", "2021-06-06", "jun 6th, 2021". Returns null when it can't tell.
 */
export function parseFuzzyDate(input: string, preferDayFirst = dayFirst()): string | null {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/[,]/g, ' ')
    .replace(/['’](\d{2})\b/g, (_, y) => String(year(+y))) // "Jun '21"
    .replace(/\s+/g, ' ');
  if (!s) return null;

  // ISO-like: 2021, 2021-06, 2021-06-06, 2021/6/6
  let m = s.match(/^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/);
  if (m) {
    const y = +m[1];
    if (!m[2]) return String(y);
    const mo = +m[2];
    if (mo < 1 || mo > 12) return null;
    if (!m[3]) return `${y}-${pad(mo)}`;
    return validDay(y, mo, +m[3]) ? `${y}-${pad(mo)}-${pad(+m[3])}` : null;
  }
  // Numeric month/year: 6/2021, 06-21
  m = s.match(/^(\d{1,2})[-/.](\d{4}|\d{2})$/);
  if (m && +m[1] >= 1 && +m[1] <= 12 && (m[2].length === 4 || +m[1] <= 12)) {
    const y = year(+m[2]);
    return `${y}-${pad(+m[1])}`;
  }
  // Numeric full date: 6/12/2021 (month-first unless the locale or the numbers say otherwise)
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = year(+m[3]);
    let mo = preferDayFirst ? b : a;
    let d = preferDayFirst ? a : b;
    if (mo > 12 && d <= 12) [mo, d] = [d, mo];
    return mo >= 1 && mo <= 12 && validDay(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  // Words: "june 2021", "june 6 2021", "6 june 2021", "june 6" (this year)
  const tokens = s.split(/[\s/.-]+/).filter(Boolean);
  const mi = tokens.findIndex((t) => monthOf(t) !== null);
  if (mi >= 0) {
    const mo = monthOf(tokens[mi])!;
    const nums = tokens.filter((_, i) => i !== mi).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) return null;
    const yIdx = nums.findIndex((n) => n > 31 || String(n).length === 4);
    let y = yIdx >= 0 ? nums[yIdx] : null;
    const rest = nums.filter((_, i) => i !== yIdx);
    if (y === null && rest.length === 2) y = rest.pop()!; // "june 6 21"
    if (y !== null) y = year(y);
    if (rest.length > 1) return null;
    if (rest.length === 0) return y !== null ? `${y}-${pad(mo)}` : null;
    const yy = y ?? new Date().getFullYear();
    return validDay(yy, mo, rest[0]) ? `${yy}-${pad(mo)}-${pad(rest[0])}` : null;
  }
  return null;
}

/** "2021", "Jun 2021" or "Jun 6, 2021". Unknown text is shown as typed. */
export function formatFuzzyDate(v: string): string {
  const m = String(v).match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (!m) return String(v);
  const [, y, mo, d] = m;
  if (!mo) return y;
  const date = new Date(+y, +mo - 1, d ? +d : 1);
  return d
    ? date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short' });
}

/** The earliest day a fuzzy date can mean, as a Date (for life span and warranty sums). */
export function fuzzyToDate(v: unknown): Date | null {
  const m = String(v ?? '').match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (!m) return null;
  return new Date(+m[1], m[2] ? +m[2] - 1 : 0, m[3] ? +m[3] : 1);
}
