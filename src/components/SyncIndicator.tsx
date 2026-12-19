import { useState, useSyncExternalStore } from 'react';
import { connectDrive, getStatus, subscribeStatus, syncNow } from '../sync/engine';
import { go, links, toast, useTick } from '../state';
import { relTime } from '../lib/format';
import { Icon } from './Icon';

/** "1:43 PM" today, "Dec 3, 1:43 PM" otherwise. */
function shortTime(t: number) {
  const d = new Date(t);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}

/** Always-visible indicator of whether changes are safely stored. */
export function SyncIndicator({ compact }: { compact?: boolean }) {
  const s = useSyncExternalStore(subscribeStatus, getStatus);
  const [busy, setBusy] = useState(false);
  useTick(20_000);

  let tone = 'ok';
  let icon = 'cloud';
  let label = '';
  let detail = '';
  switch (s.state) {
    case 'local':
      tone = 'neutral';
      icon = 'check';
      label = 'Saved on device';
      detail = 'Changes are saved on this device. Connect Google Drive in Settings to back up and sync.';
      break;
    case 'syncing':
      tone = 'busy';
      label = 'Syncing…';
      detail = s.pendingFiles ? `Uploading ${s.pendingFiles} file(s)` : 'Saving to Google Drive';
      break;
    case 'idle':
      if (s.dirty) {
        tone = 'busy';
        label = 'Saving…';
        detail = 'Changes are saved on this device and queued for Google Drive.';
      } else {
        label = s.lastSync ? `Synced ${shortTime(s.lastSync)}` : 'Synced';
        detail = `All changes are saved to Google Drive · last synced ${relTime(s.lastSync)}`;
      }
      break;
    case 'offline':
      tone = 'warn';
      icon = 'cloudOff';
      label = 'Offline';
      detail = 'Changes are saved on this device and will sync when you’re back online.';
      break;
    case 'auth':
      tone = 'warn';
      icon = 'cloudOff';
      label = 'Reconnect';
      detail = 'Google sign-in expired. Tap to reconnect; your changes are safe on this device.';
      break;
    case 'error':
      tone = 'error';
      icon = 'cloudOff';
      label = 'Sync error';
      detail = `${s.message ?? 'Unknown error'} — tap to retry. Changes are safe on this device.`;
      break;
  }

  const onClick = async () => {
    if (s.state === 'local') return go(links.settings('sync'));
    setBusy(true);
    try {
      if (s.state === 'auth') await connectDrive();
      else await syncNow();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button className={`sync sync-${tone} ${compact ? 'sync-compact' : ''}`} onClick={onClick} title={detail} aria-label={`${label}. ${detail}`} disabled={busy}>
      <span className={`sync-dot ${tone === 'busy' ? 'pulse' : ''}`}>
        <Icon name={icon} size={14} />
      </span>
      {!compact && <span className="sync-label">{label}</span>}
    </button>
  );
}
