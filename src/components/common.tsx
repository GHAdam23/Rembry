import { categoryLook } from '../lib/theme';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { ScanButton } from './Scanner';
import { ItemRefsInput, ItemRefsView } from './ItemRefs';
import { formatFuzzyDate, parseFuzzyDate } from '../lib/dates';
import { dismissToast, links, useInventory, useToasts } from '../state';
import type { Container, FieldValue, ID } from '../db/schema';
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
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    // Focus the first control once, when the dialog opens.
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.modal-x)');
    first?.focus();
  }, []);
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
      <a href="#/browse" className="crumb crumb-home" aria-label="All locations">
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

const parseNum = (t: string): number | null | undefined => {
  const clean = t.replace(/[\s,$€£¥]/g, '');
  if (clean === '') return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : undefined; // undefined = not a number (yet)
};

/**
 * A number box that behaves like a text box: it keeps exactly what you type,
 * selects its contents on focus so typing replaces them, and accepts "1,299.99".
 * With `commitOnBlur`, the value is only reported on blur / Enter.
 */
export function NumberInput({
  id,
  value,
  onChange,
  commitOnBlur,
  className,
  placeholder,
}: {
  id?: string;
  value: number | null;
  onChange: (v: number | null) => void;
  commitOnBlur?: boolean;
  className?: string;
  placeholder?: string;
}) {
  const shown = value === null || Number.isNaN(value) ? '' : String(value);
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  // Follow outside changes (undo, sync) while not being edited.
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);
  const commit = () => {
    const n = parseNum(text);
    if (n !== undefined && n !== value) onChange(n);
    else setText(shown);
  };
  return (
    <input
      id={id}
      className={className}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      placeholder={placeholder}
      value={focused ? text : shown}
      onFocus={(e) => {
        setFocused(true);
        setText(shown);
        const el = e.currentTarget;
        requestAnimationFrame(() => el.select());
      }}
      onBlur={() => {
        setFocused(false);
        if (commitOnBlur) commit();
      }}
      onKeyDown={(e) => {
        if (commitOnBlur && e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
      onChange={(e) => {
        setText(e.target.value);
        if (!commitOnBlur) {
          const n = parseNum(e.target.value);
          if (n !== undefined) onChange(n);
        }
      }}
    />
  );
}

/** Fields where "N/A" (not available / not applicable) is a valid answer. */
const NA_FIELDS = new Set(['serialNumber', 'assetNumber']);

/**
 * A date you can type loosely: "2021", "June 2021", "6/6/21", "June 6 2021".
 * It's understood as you type and tidied up when you leave the box.
 */
export function FuzzyDateInput({ id, value, onChange, className }: { id?: string; value: string | null; onChange: (v: string | null) => void; className?: string }) {
  const shown = value ? formatFuzzyDate(value) : '';
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);
  const parsed = text.trim() ? parseFuzzyDate(text) : null;
  const bad = text.trim() !== '' && !parsed;
  return (
    <div className="fuzzy-date">
      <input
        id={id}
        className={`${className ?? ''} ${bad ? 'invalid' : ''}`}
        type="text"
        value={focused ? text : shown}
        placeholder="Year, month & year, or full date"
        autoComplete="off"
        onFocus={() => {
          setFocused(true);
          setText(shown);
        }}
        onChange={(e) => {
          setText(e.target.value);
          const p = e.target.value.trim() ? parseFuzzyDate(e.target.value) : null;
          if (p || !e.target.value.trim()) onChange(p);
        }}
        onBlur={() => setFocused(false)}
      />
      {focused && text.trim() !== '' && (
        <span className={`fuzzy-hint ${bad ? 'bad' : ''}`}>{bad ? 'Try “2021”, “June 2021” or “6/6/2021”' : `= ${formatFuzzyDate(parsed!)}`}</span>
      )}
    </div>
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
      return <NumberInput id={id} value={v === '' ? null : Number(v)} onChange={onChange} />;
    case 'currency':
      return (
        <div className="money-input">
          <NumberInput id={id} value={v === '' ? null : Number(v)} onChange={onChange} />
        </div>
      );
    case 'date':
      return <FuzzyDateInput id={id} value={v === '' ? null : String(v)} onChange={onChange} />;
    case 'items':
      return <ItemRefsInput id={id} value={v} onChange={onChange} placeholder={field.placeholder} />;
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
    default: {
      const box = <input id={id} type="text" value={String(v)} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
      if (field.key === 'upc')
        return (
          <div className="input-with">
            {box}
            <ScanButton mode="barcode" onResult={(code) => onChange(code)} />
          </div>
        );
      if (NA_FIELDS.has(field.key)) {
        const na = String(v).toUpperCase() === 'N/A';
        return (
          <div className="input-with">
            {na ? <input id={id} type="text" value="Not available / not applicable" disabled /> : box}
            {field.key === 'serialNumber' && !na && <ScanButton mode="text" onResult={(code) => onChange(code)} />}
            <label className="check small na-check" title="Not available or not applicable">
              <input type="checkbox" checked={na} onChange={(e) => onChange(e.target.checked ? 'N/A' : '')} /> N/A
            </label>
          </div>
        );
      }
      return box;
    }
  }
}

export function FieldView({ field, value }: { field: FieldLike; value: FieldValue | undefined }) {
  if (field.type === 'items') return <ItemRefsView value={value} />;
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

/** A container's icon: its own photo when it has one, else its type's emoji. */
export function BoxIcon({ c, className }: { c: Container | undefined; className?: string }) {
  const inv = useInventory();
  const thumb = inv.containerThumb(c);
  return thumb ? <img className={`box-photo ${className ?? ''}`} src={thumb} alt="" /> : <>{inv.iconOf(c)}</>;
}

export function Thumb({
  src,
  icon = 'grid',
  size = 44,
  category,
  emoji,
}: {
  src?: string;
  icon?: string;
  size?: number;
  /** Item category: picks a colourful emoji placeholder when there is no photo. */
  category?: unknown;
  /** Explicit emoji placeholder (e.g. a container icon). */
  emoji?: string;
}) {
  if (!src && (category !== undefined || emoji)) {
    const look = categoryLook(category);
    const hue = emoji ? 28 : look.hue;
    return (
      <div
        className="thumb cat"
        style={{
          width: size,
          height: size,
          fontSize: size * 0.48,
          background: `hsl(${hue} 85% var(--thumb-l, 92%))`,
        }}
      >
        <span className="thumb-emoji">{emoji ?? look.emoji}</span>
      </div>
    );
  }
  return (
    <div className="thumb" style={{ width: size, height: size }}>
      {src ? <img src={src} alt="" loading="lazy" /> : <Icon name={icon} size={size * 0.42} />}
    </div>
  );
}
