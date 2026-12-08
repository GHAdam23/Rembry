import { useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { Empty, Thumb } from '../components/common';
import { LocationPicker } from '../components/LocationPicker';
import { done, links, useInventory } from '../state';
import { ARCHIVE_STATUSES, type ID, type Instance, type Item } from '../db/schema';
import { restoreInstance } from '../db/ops';
import { itemTitle, unitValue } from '../lib/model';
import { dateTime, money } from '../lib/format';

/** One place for everything lost, sold, donated… each still showing where it came from. */
export function ArchivePage() {
  const inv = useInventory();
  const [status, setStatus] = useState('');
  const [restoring, setRestoring] = useState<{ item: Item; unit: Instance } | null>(null);
  const rows = useMemo(() => {
    const out: { item: Item; unit: Instance }[] = [];
    for (const item of inv.items) for (const unit of item.instances) if (unit.status !== 'active' && (!status || unit.status === status)) out.push({ item, unit });
    return out.sort((a, b) => (b.unit.archivedAt ?? 0) - (a.unit.archivedAt ?? 0));
  }, [inv, status]);

  const restore = async (item: Item, unit: Instance, to: ID | null) => {
    await restoreInstance(item.id, unit.id, to);
    done(`Restored “${itemTitle(item)}” to ${inv.pathString(to)}`);
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>
          <Icon name="archive" size={22} /> Archive
        </h1>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {ARCHIVE_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      {rows.length === 0 ? (
        <Empty icon="archive" title="Archive is empty">
          <p className="muted">When something is sold, lost, donated or thrown away, archive it from its item page. Its full record and the place it came from are kept here.</p>
        </Empty>
      ) : (
        <ul className="item-list archive-list">
          {rows.map(({ item, unit }) => {
            const v = unitValue(item, unit);
            const label = ARCHIVE_STATUSES.find((s) => s.value === unit.status)?.label ?? unit.status;
            const origin = unit.archivedFromContainerId && inv.containers.has(unit.archivedFromContainerId) ? unit.archivedFromContainerId : null;
            return (
              <li key={unit.id} className="archive-row">
                <a className="item-row" href={`#${links.item(item.id)}`}>
                  <Thumb src={inv.coverThumb(item)} />
                  <span className="item-row-body">
                    <span className="item-row-title">
                      {itemTitle(item)} <span className={`badge status-${unit.status}`}>{label}</span>
                    </span>
                    <span className="muted small">
                      From {unit.archivedFromPath || 'unknown'} · {dateTime(unit.archivedAt)}
                    </span>
                    {unit.archiveNote && <span className="small">{unit.archiveNote}</span>}
                  </span>
                  <span className="item-row-value">{v.basis !== 'none' ? money(v.value) : ''}</span>
                </a>
                <button className="btn small" onClick={() => (origin ? void restore(item, unit, origin) : setRestoring({ item, unit }))} title={origin ? `Restore to ${inv.pathString(origin)}` : 'Restore'}>
                  <Icon name="restore" size={14} /> Restore
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {restoring && (
        <LocationPicker
          title="Restore to…"
          onClose={() => setRestoring(null)}
          onPick={(cid) => {
            const r = restoring;
            setRestoring(null);
            void restore(r.item, r.unit, cid);
          }}
        />
      )}
    </div>
  );
}
