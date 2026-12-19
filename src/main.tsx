import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { InventoryProvider, toast } from './state';
import { ensureSeeded } from './db/db';
import { startSync } from './sync/engine';
import './styles.css';
import { applyTheme } from './lib/theme';

applyTheme();
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

async function boot() {
  // Ask the browser not to evict our data under storage pressure.
  void navigator.storage?.persist?.();
  await ensureSeeded();
  await startSync();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <InventoryProvider>
        <App />
      </InventoryProvider>
    </StrictMode>,
  );
  const update = registerSW({
    onNeedRefresh() {
      toast('A new version of Rembry is ready.', { ms: 60_000, action: { label: 'Reload', run: () => void update(true) } });
    },
  });
}

boot().catch((e) => {
  document.getElementById('root')!.innerHTML = `<div class="boot">Rembry couldn’t start: ${String(e?.message ?? e)}</div>`;
});
