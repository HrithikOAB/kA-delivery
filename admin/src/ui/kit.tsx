import type { ReactNode } from 'react';
import { useState } from 'react';
import { approvalMeta } from '@/theme';

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="state">
      <div className="spinner" />
      {label}
    </div>
  );
}

export function ErrorView({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state">
      <div className="state-icon err-icon">!</div>
      <div className="err">{message}</div>
      {onRetry && (
        <button className="btn secondary sm" style={{ marginTop: 12 }} onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyView({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="state">
      <div className="state-icon">∅</div>
      <div style={{ fontWeight: 700, color: 'var(--text)' }}>{title}</div>
      {subtitle && <div style={{ marginTop: 6 }}>{subtitle}</div>}
    </div>
  );
}

/** Wraps async view state: loading / error / empty / content. `stale` shows a banner. */
export function AsyncView<T>({
  data,
  loading,
  error,
  onRetry,
  isEmpty,
  emptyTitle = 'Nothing here yet',
  stale,
  children,
}: {
  data: T | null;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  isEmpty?: (d: T) => boolean;
  emptyTitle?: string;
  stale?: boolean;
  children: (d: T) => ReactNode;
}) {
  if (loading && data === null) return <Loading />;
  if (error && data === null) return <ErrorView message={error} onRetry={onRetry} />;
  if (data === null) return <Loading />;
  if (isEmpty && isEmpty(data)) return <EmptyView title={emptyTitle} />;
  return (
    <>
      {stale && (
        <div className="alert alert-amber">Showing last known data — reconnecting…</div>
      )}
      {error && !stale && <div className="alert alert-red">{error}</div>}
      {children(data)}
    </>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const meta = approvalMeta[status];
  const color = meta?.color ?? '#6b7280';
  const soft = meta?.soft ?? '#e5e7eb';
  return (
    <span className="badge" style={{ background: soft, color }}>
      {meta?.label ?? status}
    </span>
  );
}

export function TestBadge() {
  return <span className="badge test">TEST</span>;
}

/** Simple confirm/prompt modal with an optional required reason. */
export function ReasonModal({
  title,
  confirmLabel,
  requireReason,
  description,
  danger,
  confirmPhrase,
  children,
  onConfirm,
  onClose,
}: {
  /** Extra controls shown above the reason field. */
  children?: ReactNode;
  title: string;
  confirmLabel: string;
  requireReason?: boolean;
  /** Explains the consequences, shown above the reason field. */
  description?: string;
  /** Red confirm button for destructive actions. */
  danger?: boolean;
  /** When set, the admin must type this exactly to enable the button. */
  confirmPhrase?: string;
  onConfirm: (reason: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Action failed');
      setBusy(false);
    }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {description && <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>{description}</p>}
        {err && <div className="alert alert-red">{err}</div>}
        {children}
        {(requireReason ?? true) && (
          <div className="field">
            <label>Reason (recorded in the audit log)</label>
            <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        )}
        {confirmPhrase && (
          <div className="field">
            <label>Type <strong>{confirmPhrase}</strong> to confirm</label>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </div>
        )}
        <div className="modal-actions">
          <button className="btn secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className={danger ? 'btn danger' : 'btn'}
            onClick={submit}
            disabled={
              busy ||
              ((requireReason ?? true) && reason.trim().length < 3) ||
              (!!confirmPhrase && typed.trim() !== confirmPhrase)
            }
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// --- Layout & data-display primitives ------------------------------------

export function PageHeader({ title, subtitle, actions, crumbs }: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  crumbs?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div className="page-head-text">
        {crumbs && <div className="page-crumbs">{crumbs}</div>}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export type Tone = 'purple' | 'green' | 'amber' | 'red' | 'blue' | 'grey' | 'mint';

export function Pill({ tone = 'grey', children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return <span className={`pill pill-${tone}`}>{dot && <i />}{children}</span>;
}

export function Avatar({ name, size = 36, tone }: { name: string; size?: number; tone?: string }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
  // Stable colour per name.
  const palette = ['#5B3DF5', '#19C6A5', '#F59E0B', '#3B82F6', '#EC4899', '#8B5CF6', '#10B981', '#EF4444'];
  const hash = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return (
    <span className="avatar-c" style={{ width: size, height: size, fontSize: size * 0.36, background: tone ?? palette[hash % palette.length] }}>
      {letters}
    </span>
  );
}

export function StatCard({ label, value, sub, delta, tone = 'purple', icon, children, onClick, active }: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  /** Percent change vs previous period; positive is good unless `invert`. */
  delta?: { value: number | null; invert?: boolean };
  tone?: Tone;
  icon?: ReactNode;
  children?: ReactNode;
  onClick?: () => void;
  active?: boolean;
}) {
  const d = delta?.value;
  const good = d != null && (delta?.invert ? d < 0 : d > 0);
  const body = (
    <>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {icon && <span className={`stat-icon tone-bg-${tone}`}>{icon}</span>}
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-foot">
        {d != null && Number.isFinite(d) && (
          <span className={`stat-delta ${d === 0 ? 'flat' : good ? 'up' : 'down'}`}>
            {d > 0 ? '▲' : d < 0 ? '▼' : '•'} {Math.abs(Math.round(d))}%
          </span>
        )}
        {sub && <span className="stat-sub">{sub}</span>}
      </div>
      {children}
    </>
  );
  const cls = `stat-card tone-${tone}${active ? ' active' : ''}`;
  return onClick
    ? <button type="button" className={cls} onClick={onClick}>{body}</button>
    : <div className={cls}>{body}</div>;
}

export function Segmented<T extends string>({ value, options, onChange, size }: {
  value: T;
  options: { value: T; label: ReactNode; count?: number }[];
  onChange: (v: T) => void;
  size?: 'sm';
}) {
  return (
    <div className={`segmented${size ? ` ${size}` : ''}`} role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count != null && <span className="seg-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…', autoFocus }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className="search-input">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
      <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} />
      {value && <button type="button" aria-label="Clear" onClick={() => onChange('')}>✕</button>}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const from = page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  // Window of up to 5 page numbers around the current page.
  const start = Math.max(0, Math.min(page - 2, pages - 5));
  const nums = Array.from({ length: Math.min(5, pages) }, (_, i) => start + i);
  return (
    <div className="pagination-bar">
      <span className="muted">Showing <b>{from}–{to}</b> of <b>{total.toLocaleString('en-IN')}</b></span>
      <div className="pagination-btns">
        <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)} aria-label="Previous page">‹</button>
        {nums.map((n) => (
          <button key={n} type="button" className={n === page ? 'on' : ''} onClick={() => onPage(n)}>{n + 1}</button>
        ))}
        <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} aria-label="Next page">›</button>
      </div>
    </div>
  );
}

export function Card({ title, subtitle, actions, children, className = '', flush }: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** No body padding (tables). */
  flush?: boolean;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="panel-head">
          <div>
            {title && <h3>{title}</h3>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="panel-actions">{actions}</div>}
        </header>
      )}
      <div className={flush ? 'panel-body flush' : 'panel-body'}>{children}</div>
    </section>
  );
}

export function Skeleton({ rows = 4, height = 44 }: { rows?: number; height?: number }) {
  return <div className="skeleton-list">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ height }} />)}</div>;
}

export function Alert({ tone = 'red', children, onClose }: { tone?: 'red' | 'amber' | 'green' | 'blue'; children: ReactNode; onClose?: () => void }) {
  return (
    <div className={`alert alert-${tone}`} role="alert">
      <div style={{ flex: 1 }}>{children}</div>
      {onClose && <button type="button" className="alert-x" onClick={onClose} aria-label="Dismiss">✕</button>}
    </div>
  );
}

/** Order status → label + tone, shared by every order view. */
export const ORDER_STATUS: Record<string, { label: string; tone: Tone }> = {
  placed: { label: 'Placed', tone: 'blue' },
  accepted: { label: 'Accepted', tone: 'blue' },
  preparing: { label: 'Preparing', tone: 'amber' },
  ready: { label: 'Ready', tone: 'amber' },
  assigned: { label: 'Assigned', tone: 'purple' },
  picked_up: { label: 'Picked up', tone: 'purple' },
  out_for_delivery: { label: 'Out for delivery', tone: 'purple' },
  delivered: { label: 'Delivered', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'red' },
};

export function OrderStatusPill({ status }: { status: string }) {
  const m = ORDER_STATUS[status] ?? { label: status.replace(/_/g, ' '), tone: 'grey' as Tone };
  return <Pill tone={m.tone} dot>{m.label}</Pill>;
}
