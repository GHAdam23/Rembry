import { useRef, useState } from 'react';
import type { ID } from '../db/schema';
import { quickAddItems } from '../db/ops';
import { done, go, links, useInventory } from '../state';
import { Modal } from './common';
import { Icon } from './Icon';
import { LocationPicker } from './LocationPicker';

export const QUICK_ADD_EVENT = 'rembry-quick-add';
/** Opens the Quick add dialog from anywhere (also the Q key). */
export const openQuickAdd = () => window.dispatchEvent(new Event(QUICK_ADD_EVENT));

/** One line: type a name, press Enter, it's in the Inbox. Pasting several lines adds several items. */
export function QuickAddForm({ containerId = null, autoFocus, onAdded }: { containerId?: ID | null; autoFocus?: boolean; onAdded?: (n: number) => void }) {
  const [name, setName] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const add = async (names: string[]) => {
    const made = await quickAddItems(names, containerId);
    if (!made.length) return;
    setName('');
    done(made.length === 1 ? `“${made[0].values.name}” added to Inbox` : `${made.length} items added to Inbox`);
    onAdded?.(made.length);
    ref.current?.focus();
  };
  return (
    <form
      className="quick-add"
      onSubmit={(e) => {
        e.preventDefault();
        void add([name]);
      }}
    >
      <span className="quick-add-icon" aria-hidden>
        ⚡
      </span>
      <input
        ref={ref}
        value={name}
        autoFocus={autoFocus}
        onChange={(e) => setName(e.target.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text');
          if (text.includes('\n')) {
            e.preventDefault();
            void add(text.split(/\r?\n/));
          }
        }}
        placeholder="Quick add: just a name, details later"
        aria-label="Quick add item name"
        enterKeyHint="done"
      />
      <button className="btn primary small" disabled={!name.trim()}>
        Add
      </button>
    </form>
  );
}

/** Quick add from anywhere (nav "+" button). */
export function QuickAddModal({ onClose }: { onClose: () => void }) {
  const inv = useInventory();
  const [where, setWhere] = useState<ID | null>(null);
  const [picking, setPicking] = useState(false);
  const [count, setCount] = useState(0);
  return (
    <Modal
      title="Quick add  ·  press Q anywhere"
      onClose={onClose}
      footer={
        <>
          <button
            className="btn"
            onClick={() => {
              onClose();
              go(links.bulk());
            }}
          >
            <Icon name="grid" size={16} /> Add several…
          </button>
          <span className="grow" />
          <button
            className="btn"
            onClick={() => {
              onClose();
              go(links.inbox());
            }}
          >
            Open Inbox{count ? ` (${count} new)` : ''}
          </button>
        </>
      }
    >
      <QuickAddForm containerId={where} autoFocus onAdded={(n) => setCount((c) => c + n)} />
      <p className="muted small">
        Goes to{' '}
        <button className="link-btn" onClick={() => setPicking(true)}>
          {where ? inv.pathString(where) : 'no location yet'}
        </button>{' '}
        and waits in your 📥 Inbox until you fill in the details. Press Enter to keep adding; paste a list to add one item per line.
      </p>
      {picking && (
        <LocationPicker
          title="Put quick-added items in…"
          current={where}
          noneLabel="No location yet"
          onClose={() => setPicking(false)}
          onPick={(cid) => {
            setWhere(cid);
            setPicking(false);
          }}
        />
      )}
    </Modal>
  );
}
