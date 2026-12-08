import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { dismissToast, go, links, useInventory, useToasts } from '../state';
import type { FieldValue, ID } from '../db/schema';
import type { FieldLike } from '../lib/model';
import { displayValue } from '../lib/format';

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.modal-x)');
    first?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn modal-x" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useToasts();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone === 'error' ? 'toast-error' : ''}`}>
          <span>{t.text}</span>
          {t.action && (
            <button
              className="toast-action"
              onClick={() => {
                t.action!.run();
                dismissToast(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="icon-btn" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Breadcrumbs({ containerId, linkLast = true, emptyLabel = 'Unassigned' }: { containerId: ID | null; linkLast?: boolean; emptyLabel?: string }) {
  const inv = useInventory();
  const path = inv.path(containerId);
  return (
    <nav className="crumbs" aria-label="Location">
      <a href="#/browse" className="crumb crumb-home" onClick={(e) => { e.preventDefault(); go(links.home()); }} aria-label="All locations">
        <Icon name="home" size={14} />
      </a>
      {path.length === 0 && emptyLabel && <span className="crumb muted">{emptyLabel}</span>}
      {path.map((c, i) => (
        <span key={c.id} className="crumb-wrap">
          <Icon name="chevronRight" size={12} className="crumb-sep" />
          {i === path.length - 1 && !linkLast ? (
            <span className="crumb current">{c.name}</span>
          ) : (
            <a className="crumb" href={`#${links.container(c.id)}`}>
              {c.name}
            </a>
          )}
        </span>
      ))}
    </nav>
  );
}

export function FieldInput({
  field,
  value,
  onChange,
  id,
}: {
  field: FieldLike;
  value: FieldValue | undefined;
  onChange: (v: FieldValue) => void;
  id: string;
}) {
  const v = value ?? '';
  switch (field.type) {
    case 'longtext':
      return <textarea id={id} rows={3} value={String(v)} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
    case 'number':
      return <input id={id} type="number" inputMode="decimal" value={v === '' ? '' : Number(v)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />;
    case 'currency':
      return (
        <div className="money-input">
          <input
            id={id}
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={v === '' ? '' : Number(v)}
            onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
          />
        </div>
      );
    case 'date':
      return <input id={id} type="date" value={String(v)} onChange={(e) => onChange(e.target.value || null)} />;
    case 'url':
      return <input id={id} type="url" inputMode="url" value={String(v)} placeholder="https://" onChange={(e) => onChange(e.target.value)} />;
    case 'checkbox':
      return (
        <label className="check">
          <input id={id} type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> Yes
        </label>
      );
    case 'select':
      // A combobox: pick a suggestion or type anything.
      return (
        <>
          <input id={id} list={`${id}-list`} value={String(v)} placeholder="Choose or type…" onChange={(e) => onChange(e.target.value)} />
          <datalist id={`${id}-list`}>
            {(field.options ?? []).map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </>
      );
    default:
      return <input id={id} type="text" value={String(v)} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
  }
}

export function FieldView({ field, value }: { field: FieldLike; value: FieldValue | undefined }) {
  const text = displayValue(value, field.type);
  if (field.type === 'url' && text) {
    const safe = /^https?:\/\//i.test(text) ? text : `https://${text}`;
    return (
      <a href={safe} target="_blank" rel="noopener noreferrer" className="field-link">
        {text} <Icon name="external" size={12} />
      </a>
    );
  }
  return <span className={field.type === 'longtext' ? 'prewrap' : ''}>{text}</span>;
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={28} />
      </div>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function Thumb({ src, icon = 'grid', size = 44 }: { src?: string; icon?: string; size?: number }) {
  return (
    <div className="thumb" style={{ width: size, height: size }}>
      {src ? <img src={src} alt="" loading="lazy" /> : <Icon name={icon} size={size * 0.42} />}
    </div>
  );
}
