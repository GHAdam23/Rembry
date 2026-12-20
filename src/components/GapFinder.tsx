import { useMemo, useState } from 'react';
import type { FieldValue, Item } from '../db/schema';
import { moveInstances, saveItem } from '../db/ops';
import { DEFAULT_CATEGORIES } from '../db/defaults';
import { done, links, useInventory } from '../state';
import { completeness, findGaps, loadSkipped, saveSkipped, type Gap } from '../lib/gaps';
import { categoriesInUse } from '../lib/search';
import { itemTitle } from '../lib/model';
import { ingestFiles } from './Attachments';
import { LocationPicker } from './LocationPicker';
import { FuzzyDateInput, NumberInput, Thumb } from './common';
import { Icon } from './Icon';
import { ScanButton } from './Scanner';

/** Dashboard card that asks for one missing detail at a time ("fill in the gaps"). */
export function GapFinder() {
  const inv = useInventory();
  const [skipped, setSkipped] = useState(loadSkipped);
  const [later, setLater] = useState<Set<string>>(new Set());
  const gaps = useMemo(() => findGaps(inv, skipped), [inv, skipped]);
  const queue = gaps.filter((g) => !later.has(g.key));
  const gap = queue[0];
  const pct = completeness(inv, gaps);
  const itemsWithGaps = new Set(gaps.map((g) => g.item.id)).size;

  if (!inv.items.length) return null;
  return (
    <section className="card gap-card">
      <div className="gap-head">
        <h2 className="card-title">🎣 Fill in the gaps</h2>
        <span className="muted small">{gaps.length ? `${gaps.length} missing detail${gaps.length === 1 ? '' : 's'} across ${itemsWithGaps} item${itemsWithGaps === 1 ? '' : 's'}` : ''}</span>
        <div className="gap-meter" title={`${pct}% complete`}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <b className="small">{pct}%</b>
      </div>
      {gap ? (
        <GapQuestion
          key={gap.key}
          gap={gap}
          onNext={() => setLater((s) => new Set(s).add(gap.key))}
          onNever={() => {
            const next = new Set(skipped).add(gap.key);
            saveSkipped(next);
            setSkipped(next);
          }}
        />
      ) : gaps.length ? (
        <div className="gap-done">
          <p>That’s all for now. 👍</p>
          <button className="btn small" onClick={() => setLater(new Set())}>
            Show skipped ones again
          </button>
        </div>
      ) : (
        <p className="gap-done">Every item has its key details. Nice work! 🎉</p>
      )}
    </section>
  );
}

function GapQuestion({ gap, onNext, onNever }: { gap: Gap; onNext: () => void; onNever: () => void }) {
  const inv = useInventory();
  const it = gap.item;
  const [text, setText] = useState('');
  const [num, setNum] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  const write = async (fn: (it: Item) => Item, what: string) => {
    setBusy(true);
    try {
      await saveItem(fn(it), false);
      done(`${itemTitle(it)}: ${what} saved`);
    } finally {
      setBusy(false);
    }
  };
  const setUnit = (key: string, v: FieldValue) =>
    write((x) => ({ ...x, instances: x.instances.map((u) => (u.id === gap.unit?.id ? { ...u, values: { ...u.values, [key]: v } } : u)) }), key === 'purchasePrice' ? 'price' : key === 'serialNumber' ? 'serial number' : 'date');
  const setItem = (key: string, v: FieldValue, what: string) => write((x) => ({ ...x, values: { ...x.values, [key]: v } }), what);

  let control: React.ReactNode = null;
  let submit: (() => void) | null = null;
  switch (gap.kind) {
    case 'location':
      control = (
        <button className="btn primary" onClick={() => setPicking(true)}>
          📍 Choose a place
        </button>
      );
      break;
    case 'value':
      control = <NumberInput value={num} onChange={setNum} placeholder="0.00" className="gap-input money" />;
      submit = num !== null ? () => void setUnit('purchasePrice', num) : null;
      break;
    case 'serialNumber':
      control = (
        <>
          <input className="gap-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Serial number" autoComplete="off" />
          <ScanButton mode="text" onResult={(v) => setText(v)} label="Scan label" />
          <button className="btn small" onClick={() => void setUnit('serialNumber', 'N/A')} title="Not available or not applicable">
            N/A
          </button>
        </>
      );
      submit = text.trim() ? () => void setUnit('serialNumber', text.trim()) : null;
      break;
    case 'purchaseDate':
      control = <FuzzyDateInput className="gap-input" value={text || null} onChange={(v) => setText(v ?? '')} />;
      submit = text ? () => void setUnit('purchaseDate', text) : null;
      break;
    case 'brand':
      control = <input className="gap-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Brand or maker" />;
      submit = text.trim() ? () => void setItem('brand', text.trim(), 'brand') : null;
      break;
    case 'category': {
      const cats = [...new Set([...categoriesInUse(inv), ...DEFAULT_CATEGORIES])];
      control = (
        <div className="chips">
          {cats.map((c) => (
            <button key={c} className="chip" disabled={busy} onClick={() => void setItem('category', c, 'category')}>
              {c}
            </button>
          ))}
        </div>
      );
      break;
    }
    case 'photo':
      control = (
        <label className="btn primary">
          <Icon name="camera" size={16} /> Take or choose a photo
          <input
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={async (e) => {
              const files = e.target.files;
              if (!files?.length) return;
              const ids = await ingestFiles(files, inv.settings.photoMaxEdge, inv.settings.photoQuality);
              await write((x) => ({ ...x, attachments: [...x.attachments, ...ids], coverId: x.coverId ?? ids[0] }), 'photo');
            }}
          />
        </label>
      );
      break;
  }

  return (
    <div className="gap-q">
      <a className="gap-item" href={`#${links.item(it.id)}`} title="Open item">
        <Thumb src={inv.coverThumb(it)} category={it.values.category ?? ''} size={48} />
      </a>
      <div className="gap-body">
        <div className="gap-question">{gap.question}</div>
        {gap.hint && <div className="muted small">{gap.hint}</div>}
        <form
          className="gap-controls"
          onSubmit={(e) => {
            e.preventDefault();
            submit?.();
          }}
        >
          {control}
          {submit !== null && (
            <button className="btn primary" disabled={busy}>
              Save
            </button>
          )}
        </form>
        <div className="gap-skip">
          <button className="link-btn small" onClick={onNext}>
            Ask me later
          </button>
          <button className="link-btn small muted" onClick={onNever}>
            Don’t ask about this
          </button>
        </div>
      </div>
      {picking && (
        <LocationPicker
          title={`Where is the ${itemTitle(it)}?`}
          current={null}
          allowNone={false}
          onClose={() => setPicking(false)}
          onPick={async (cid) => {
            setPicking(false);
            await moveInstances(it.id, gap.unit ? [gap.unit.id] : 'all', cid);
            done(`${itemTitle(it)} is in ${inv.pathString(cid)}`);
          }}
        />
      )}
    </div>
  );
}
