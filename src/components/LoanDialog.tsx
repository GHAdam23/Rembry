import { useState } from 'react';
import type { Loan } from '../db/schema';
import { useInventory } from '../state';
import { borrowers, dueText, fmtDay, loanICS, loanState, today } from '../lib/loans';
import { downloadBlob } from '../lib/export';
import { Modal } from './common';
import { Icon } from './Icon';

const addDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return today(d);
};

export function downloadLoanICS(title: string, loan: Loan) {
  downloadBlob(new Blob([loanICS(title, loan)], { type: 'text/calendar' }), `return-${title.replace(/[^\w-]+/g, '-').slice(0, 40)}.ics`);
}

/** Lend something out, or edit / end an existing loan. */
export function LoanDialog({
  title,
  loan,
  onSave,
  onReturn,
  onClose,
}: {
  title: string;
  loan?: Loan | null;
  onSave: (loan: Loan) => void | Promise<void>;
  onReturn?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const inv = useInventory();
  const [to, setTo] = useState(loan?.to ?? '');
  const [since, setSince] = useState(loan?.since ?? today());
  const [due, setDue] = useState(loan?.due ?? '');
  const [note, setNote] = useState(loan?.note ?? '');
  const [calendar, setCalendar] = useState(false);
  const people = borrowers(inv);
  const valid = to.trim() !== '' && since !== '';

  const save = async () => {
    if (!valid) return;
    const next: Loan = { to: to.trim(), since, due: due || null, ...(note.trim() ? { note: note.trim() } : {}) };
    await onSave(next);
    if (next.due) {
      // Ask once for notifications so Rembry can nudge you while it's open.
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission();
      if (calendar) downloadLoanICS(title, next);
    }
    onClose();
  };

  return (
    <Modal
      title={loan ? `On loan: ${title}` : `Lend out ${title}`}
      onClose={onClose}
      footer={
        <>
          {loan && onReturn && (
            <button
              className="btn"
              onClick={async () => {
                await onReturn();
                onClose();
              }}
            >
              <Icon name="check" size={16} /> Mark returned
            </button>
          )}
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!valid} onClick={() => void save()}>
            {loan ? 'Save' : 'Lend out'}
          </button>
        </>
      }
    >
      <form
        className="loan-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="stack">
          Lent to
          <input value={to} onChange={(e) => setTo(e.target.value)} list="loan-people" placeholder="Name" autoComplete="off" />
          <datalist id="loan-people">
            {people.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </label>
        <div className="grid2">
          <label className="stack">
            Date lent
            <input type="date" value={since} onChange={(e) => setSince(e.target.value)} />
          </label>
          <label className="stack">
            Due back
            <input type="date" value={due} min={since} onChange={(e) => setDue(e.target.value)} />
          </label>
        </div>
        <div className="chips">
          {(
            [
              ['1 week', 7],
              ['2 weeks', 14],
              ['1 month', 30],
            ] as const
          ).map(([l, n]) => (
            <button key={l} type="button" className={`chip ${due === addDays(n) ? 'on' : ''}`} onClick={() => setDue(addDays(n))}>
              {l}
            </button>
          ))}
          {due && (
            <button type="button" className="chip" onClick={() => setDue('')}>
              No due date
            </button>
          )}
        </div>
        <label className="stack">
          Note
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
        </label>
        {due && (
          <label className="check">
            <input type="checkbox" checked={calendar} onChange={(e) => setCalendar(e.target.checked)} /> Also add a reminder to my calendar (.ics)
          </label>
        )}
        <p className="muted small">Rembry flags loans due within 3 days, on the dashboard and with a notification while it's open.</p>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** A coloured strip saying who has something and when it's due back. */
export function LoanStrip({
  loan,
  via,
  onEdit,
  onReturn,
}: {
  loan: Loan;
  /** Set when the loan belongs to a parent container. */
  via?: string;
  onEdit?: () => void;
  onReturn?: () => void;
}) {
  const state = loanState(loan);
  return (
    <div className={`loan-strip ${state}`}>
      <span className="loan-strip-icon" aria-hidden>
        🤝
      </span>
      <div className="loan-strip-text">
        <b>
          {via ? `In ${via}, lent to ${loan.to}` : `Lent to ${loan.to}`}
        </b>
        <span className="small">
          since {fmtDay(loan.since)} · {dueText(loan)}
          {loan.note ? ` · ${loan.note}` : ''}
        </span>
      </div>
      {onEdit && (
        <button className="btn small" onClick={onEdit}>
          Edit
        </button>
      )}
      {onReturn && (
        <button className="btn small primary" onClick={onReturn}>
          <Icon name="check" size={14} /> Returned
        </button>
      )}
    </div>
  );
}
