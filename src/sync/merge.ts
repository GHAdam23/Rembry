import type { Snapshot, SyncedTable } from '../db/schema';
import { SYNCED_TABLES } from '../db/schema';

type Rec = { id: string; updatedAt: number };

export interface MergeResult {
  merged: Snapshot;
  /** Records where remote won and must be written locally. */
  toLocal: Partial<Record<SyncedTable, Rec[]>>;
  /** True when the merged snapshot differs from what is on the remote. */
  remoteNeedsUpdate: boolean;
  localChanged: number;
}

/**
 * Record-level last-writer-wins merge of two snapshots.
 * Ties keep the local copy. Deletions are tombstones, so they merge like edits.
 */
export function mergeSnapshots(local: Snapshot, remote: Snapshot | null): MergeResult {
  const merged: Snapshot = { ...local, exportedAt: Date.now() };
  const toLocal: MergeResult['toLocal'] = {};
  let remoteNeedsUpdate = !remote;
  let localChanged = 0;

  for (const t of SYNCED_TABLES) {
    const l = (local[t] ?? []) as Rec[];
    const r = ((remote?.[t] ?? []) as Rec[]);
    const byId = new Map<string, Rec>();
    for (const rec of l) byId.set(rec.id, rec);
    const remoteIds = new Set<string>();
    const winners: Rec[] = [];
    for (const rec of r) {
      remoteIds.add(rec.id);
      const mine = byId.get(rec.id);
      if (!mine || rec.updatedAt > mine.updatedAt) {
        byId.set(rec.id, rec);
        winners.push(rec);
      } else if (mine.updatedAt > rec.updatedAt) {
        remoteNeedsUpdate = true;
      }
    }
    for (const rec of l) if (!remoteIds.has(rec.id)) remoteNeedsUpdate = true;
    if (winners.length) {
      toLocal[t] = winners;
      localChanged += winners.length;
    }
    (merged as unknown as Record<string, Rec[]>)[t] = [...byId.values()];
  }
  return { merged, toLocal, remoteNeedsUpdate, localChanged };
}
