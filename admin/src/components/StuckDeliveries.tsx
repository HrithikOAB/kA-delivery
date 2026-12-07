/** Deliveries stuck on a partner who went silent mid-trip, and per-partner trip clearing. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { useAsync } from '@/hooks/useAsync';
import { formatSilence } from '@/lib/time';
import { Card, ReasonModal } from '@/ui/kit';

function stageLabel(s: { on_hold: boolean; picked_up: boolean }): string {
  if (s.on_hold) return 'On hold — taken off partner';
  return s.picked_up ? 'Picked up — partner silent' : 'Accepted — partner silent';
}

/** Overview card: only shown while something needs ops attention. */
export function StuckDeliveriesCard() {
  const { data } = useAsync(() => api.stuckDeliveries(), [], 30000);
  if (!data || data.items.length === 0) return null;
  const t = data.thresholds;
  return (
    <Card
      title={`Stuck deliveries (${data.items.length})`}
      subtitle={`Partner silent ${t.alert_picked_minutes}+ min after pickup. Unpicked trips return to the pool after ${t.release_unpicked_minutes} min; picked-up trips go on hold after ${t.hard_limit_hours} h.`}
      flush
    >
      <div className="table-wrap"><table className="partners-table compact">
        <thead>
          <tr><th>Order</th><th>Partner</th><th>State</th><th>Silent for</th><th /></tr>
        </thead>
        <tbody>
          {data.items.map((s) => (
            <tr key={s.delivery_id}>
              <td><Link to={`/orders/${s.order_id}`}>{s.order_ref}</Link></td>
              <td>
                {s.rider_id ? <Link to={`/partners/${s.rider_id}`}>{s.rider_name ?? `Partner ${s.rider_id}`}</Link> : '—'}
                {s.rider_phone ? <div className="muted" style={{ fontSize: 12 }}><a href={`tel:${s.rider_phone}`}>{s.rider_phone}</a></div> : null}
              </td>
              <td>{stageLabel(s)}</td>
              <td>{s.partner_silent_minutes != null ? formatSilence(s.partner_silent_minutes) : '—'}</td>
              <td><Link className="btn sm secondary" to={`/orders/${s.order_id}`}>Resolve</Link></td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </Card>
  );
}

/** Partner profile: trips still attached to this partner, with "Clear stuck trip". */
export function PartnerTripsCard({ riderId, name }: { riderId: number; name: string }) {
  const { data, reload } = useAsync(() => api.partnerActiveTrips(riderId), [riderId], 30000);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (!data || data.length === 0) return null;
  return (
    <section className="panel" style={{ padding: 16 }}>
      <h3 style={{ marginTop: 0 }}>Active trip</h3>
      {msg && <div className="alert alert-green">{msg}</div>}
      <ul style={{ margin: '0 0 12px', paddingLeft: 18, fontSize: 13 }}>
        {data.map((t) => (
          <li key={t.order_id}>
            <Link to={`/orders/${t.order_id}`}>{t.order_ref}</Link> · {t.delivery_status.replace(/_/g, ' ')}
            {' · '}last active {formatSilence(t.partner_silent_minutes)} ago
          </li>
        ))}
      </ul>
      <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
        While a trip is attached, {name} gets no new orders. If they are stuck (phone lost, came back after days), clear it.
      </p>
      <button className="btn danger sm" onClick={() => setOpen(true)}>Clear stuck trip</button>
      {open && (
        <ReasonModal
          title={`Clear ${name}'s trip?`}
          description="Each order is taken off this partner and returned to the pool for another partner. If the food was already delivered, open the order and use “Mark delivered” instead."
          confirmLabel="Clear trip"
          danger
          onConfirm={async (r) => {
            const res = await api.clearPartnerTrips(riderId, r);
            setMsg(`Released ${res.released_order_ids.length} order(s). ${name} can take new orders now.`);
            await reload();
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}
