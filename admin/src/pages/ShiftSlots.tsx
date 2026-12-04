/** Shift slots: define the daily working windows riders can pick. */
import { useState } from 'react';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useAsync } from '@/hooks/useAsync';
import { Alert, AsyncView, Card, PageHeader, Pill, StatCard } from '@/ui/kit';
import type { RiderSlots, ShiftSlot } from '@/api/types';

const CAN_EDIT = ['super_admin', 'operations'];

export function ShiftSlots() {
  const { me } = useAuth();
  const canEdit = CAN_EDIT.includes(me?.admin_role ?? '');
  const { data, loading, error, stale, reload } = useAsync(() => api.shiftSlots(), []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<ShiftSlot | null>(null);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try { await fn(); await reload(); return true; } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); return false; } finally { setBusy(false); }
  };

  const remove = (s: ShiftSlot) => {
    if (!window.confirm(`Delete slot "${s.name}"? ${s.rider_count} partner(s) lose this slot.`)) return;
    void act(() => api.deleteShiftSlot(s.id));
  };

  const slots = data ?? [];
  const active = slots.filter((x) => x.is_active);
  const assigned = slots.reduce((n, x) => n + x.rider_count, 0);

  return (
    <div className="content">
      <PageHeader title="Shift slots" subtitle="Daily working windows. Partners go online automatically during their assigned slots." />

      <div className="stat-grid">
        <StatCard label="Active slots" value={active.length} sub={`${slots.length - active.length} inactive`} tone="purple" />
        <StatCard label="Partner assignments" value={assigned} sub="across all slots" tone="green" />
        <StatCard label="Hours covered / day" value={`${coveredHours(active)}h`} sub="by active slots" tone="blue" />
        <StatCard label="Enforcement" value={active.length ? 'On' : 'Off'} sub={active.length ? 'Online only during slots' : 'Partners can go online any time'} tone={active.length ? 'mint' : 'grey'} />
      </div>

      <Card title="Today's timeline" subtitle="Active slots across the day (business time)">
        <SlotTimeline slots={active} />
      </Card>

      {canEdit && <SlotForm key={editing?.id ?? 'new'} slot={editing} busy={busy} onCancel={() => setEditing(null)}
        onSave={async (body) => {
          const ok = await act(() => (editing ? api.updateShiftSlot(editing.id, body) : api.createShiftSlot(body)));
          if (ok) setEditing(null);
        }} />}
      {err && <Alert tone="red" onClose={() => setErr(null)}>{err}</Alert>}

      <Card title="All slots" flush>
        <AsyncView data={data} loading={loading} error={error} onRetry={reload} stale={stale} isEmpty={(d) => d.length === 0}
          emptyTitle="No slots yet. Partners can go online any time until you add one.">
          {(list) => (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Slot</th><th>Time</th><th>Partners</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {list.map((x) => (
                    <tr key={x.id}>
                      <td><span className="slot-swatch" style={{ background: slotColor(x.id) }} /><b>{x.name}</b></td>
                      <td>{x.label}</td>
                      <td>
                        <b>{x.rider_count}</b>{x.max_riders != null ? <span className="muted"> / {x.max_riders}</span> : <span className="muted"> · no limit</span>}
                        {x.max_riders != null && <div className="progress" style={{ width: 90, marginTop: 4 }}><div style={{ width: `${Math.min(100, (x.rider_count / x.max_riders) * 100)}%` }} /></div>}
                      </td>
                      <td>{x.is_active ? <Pill tone="green" dot>Active</Pill> : <Pill tone="grey" dot>Inactive</Pill>}</td>
                      <td className="t-actions">
                        {canEdit && <>
                          <button className="btn secondary sm" disabled={busy} onClick={() => { setEditing(x); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button>
                          <button className="btn secondary sm" disabled={busy} onClick={() => void act(() => api.updateShiftSlot(x.id, { is_active: !x.is_active }))}>
                            {x.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                          <button className="btn outline-danger sm" disabled={busy} onClick={() => remove(x)}>Delete</button>
                        </>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AsyncView>
      </Card>
    </div>
  );
}

const SLOT_COLORS = ['#5B3DF5', '#19C6A5', '#F59E0B', '#3B82F6', '#EC4899', '#8B5CF6'];
const slotColor = (id: number) => SLOT_COLORS[id % SLOT_COLORS.length];
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };

/** Split overnight slots into same-day segments (minutes from midnight). */
function segments(s: ShiftSlot): [number, number][] {
  const a = toMin(s.start_time); const b = toMin(s.end_time);
  return b > a ? [[a, b]] : [[a, 1440], [0, b]];
}

function coveredHours(slots: ShiftSlot[]) {
  const covered = new Array(1440).fill(false);
  slots.forEach((s) => segments(s).forEach(([a, b]) => { for (let i = a; i < b; i++) covered[i] = true; }));
  return Math.round((covered.filter(Boolean).length / 60) * 10) / 10;
}

function SlotTimeline({ slots }: { slots: ShiftSlot[] }) {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  if (!slots.length) return <p className="muted empty-copy">No active slots.</p>;
  return (
    <div className="slot-timeline">
      <div className="slot-hours">{[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => <span key={h} style={{ left: `${(h / 24) * 100}%` }}>{h === 24 ? '' : `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`}</span>)}</div>
      {slots.map((s) => (
        <div key={s.id} className="slot-lane">
          <span className="slot-lane-label">{s.name}</span>
          <div className="slot-track">
            {segments(s).map(([a, b], i) => (
              <div key={i} className="slot-bar" style={{ left: `${(a / 1440) * 100}%`, width: `${((b - a) / 1440) * 100}%`, background: slotColor(s.id) }} title={`${s.name} · ${s.label}`}>
                {i === 0 && <span>{s.label} · {s.rider_count}</span>}
              </div>
            ))}
            <div className="slot-now" style={{ left: `${(nowMin / 1440) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function SlotForm({ slot, busy, onSave, onCancel }: {
  slot: ShiftSlot | null;
  busy: boolean;
  onSave: (body: { name: string; start_time: string; end_time: string; max_riders: number | null }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(slot?.name ?? '');
  const [start, setStart] = useState(slot?.start_time ?? '11:00');
  const [end, setEnd] = useState(slot?.end_time ?? '14:00');
  const [cap, setCap] = useState(slot?.max_riders != null ? String(slot.max_riders) : '');
  const capNum = cap.trim() ? Number(cap) : null;
  const valid = name.trim() && start && end && start !== end && (capNum == null || (Number.isInteger(capNum) && capNum > 0));

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>{slot ? `Edit “${slot.name}”` : 'Add a slot'}</h3>
      <div className="form-grid">
        <div className="field" style={{ flex: 2, minWidth: 140, marginBottom: 0 }}>
          <label htmlFor="slot-name">Name</label>
          <input id="slot-name" value={name} maxLength={64} placeholder="e.g. Lunch" onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1, minWidth: 110, marginBottom: 0 }}>
          <label htmlFor="slot-start">Starts</label>
          <input id="slot-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1, minWidth: 110, marginBottom: 0 }}>
          <label htmlFor="slot-end">Ends</label>
          <input id="slot-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1, minWidth: 110, marginBottom: 0 }}>
          <label htmlFor="slot-cap">Max partners</label>
          <input id="slot-cap" inputMode="numeric" value={cap} placeholder="No limit" onChange={(e) => setCap(e.target.value)} />
        </div>
        <button className="btn" style={{ flex: '0 0 auto' }} disabled={busy || !valid}
          onClick={() => onSave({ name: name.trim(), start_time: start, end_time: end, max_riders: capNum })}>
          {slot ? 'Save' : 'Add slot'}
        </button>
        {slot && <button className="btn ghost" style={{ flex: '0 0 auto' }} onClick={onCancel}>Cancel</button>}
      </div>
      {end < start && start !== end && <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>Ends next day (overnight slot).</p>}
    </div>
  );
}

/** Partner profile panel: which slots this partner works; ops can change them. */
export function PartnerSlotsPanel({ riderId }: { riderId: number }) {
  const { me } = useAuth();
  const canEdit = CAN_EDIT.includes(me?.admin_role ?? '');
  const { data, error, reload } = useAsync<RiderSlots>(() => api.partnerSlots(riderId), [riderId]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const toggle = async (slotId: number) => {
    if (!data) return;
    const current = data.slots.filter((s) => s.selected).map((s) => s.id);
    const next = current.includes(slotId) ? current.filter((id) => id !== slotId) : [...current, slotId];
    setBusy(true); setErr(null);
    try { await api.setPartnerSlots(riderId, next); await reload(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); }
    finally { setBusy(false); }
  };

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h3 style={{ marginTop: 0 }}>Working slots</h3>
      {error && <p className="muted">{error}</p>}
      {err && <div className="alert alert-red" style={{ marginBottom: 8 }}>{err}</div>}
      {data && data.slots.length === 0 && <p className="muted" style={{ margin: 0 }}>No shift slots configured — partner can go online any time.</p>}
      {data && data.slots.length > 0 && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {data.slots.map((s) => (
            <button key={s.id} type="button" disabled={!canEdit || busy || (s.is_full && !s.selected)}
              className={`btn sm ${s.selected ? 'mint' : 'secondary'}`} onClick={() => void toggle(s.id)}
              title={s.is_full && !s.selected ? 'Slot is full' : undefined}>
              {s.selected ? '✓ ' : ''}{s.name} · {s.label}{s.is_running ? ' (now)' : ''}
            </button>
          ))}
        </div>
      )}
      {data && data.enforced && !data.slots.some((s) => s.selected) && (
        <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>No slot selected — this partner cannot go online.</p>
      )}
    </div>
  );
}
