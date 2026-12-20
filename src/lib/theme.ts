export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'rembry.theme';

export function getTheme(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}

/** Applies the theme choice to <html> (per device; not synced). */
export function applyTheme(pref: ThemePref = getTheme()) {
  const root = document.documentElement;
  if (pref === 'system') delete root.dataset.theme;
  else root.dataset.theme = pref;
  const dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#1d1a17' : '#f5efe6');
}

export function setTheme(pref: ThemePref) {
  if (pref === 'system') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, pref);
  applyTheme(pref);
  window.dispatchEvent(new Event('rembry-theme'));
}

/** A friendly emoji and hue per category, for items without a photo. */
const CATEGORY_LOOK: Record<string, [string, number]> = {
  appliances: ['🧺', 200],
  'art & decor': ['🖼️', 330],
  'books & media': ['📚', 25],
  'clothing & accessories': ['👕', 280],
  collectibles: ['🏆', 45],
  'digital assets': ['💿', 260],
  electronics: ['📺', 210],
  furniture: ['🛋️', 30],
  'jewelry & watches': ['💍', 300],
  kitchenware: ['🍳', 15],
  'musical instruments': ['🎸', 350],
  'outdoor & garden': ['🌱', 120],
  'sports & fitness': ['⚽', 160],
  'tools & hardware': ['🔧', 35],
  'toys & games': ['🧸', 10],
  'vehicles & parts': ['🚗', 190],
};

export function categoryLook(category: unknown): { emoji: string; hue: number } {
  const c = String(category ?? '').trim().toLowerCase();
  const hit = CATEGORY_LOOK[c];
  if (hit) return { emoji: hit[0], hue: hit[1] };
  let h = 0;
  for (const ch of c) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return { emoji: '📦', hue: c ? h : 28 };
}
