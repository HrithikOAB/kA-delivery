import { formatSilence, parseApiDate } from '@/lib/time';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '@/api/client';
import { Page } from '@/components/Layout';
import { MapView, type MapMarker } from '@/components/MapView';
import { fetchMultiStopRoute, type MultiStopRoute, type Stop } from '@/lib/directions';
import { money } from '@/theme';
import { Loading, OrderStatusPill, Pill, ReasonModal } from '@/ui/kit';
import type { CandidateRider, ExternalProvider, OrderDetail } from '@/api/types';

export function OrderDetailPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();
  const id = Number(orderId);
  const [o, setO] = useState<OrderDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [modal, setModal] = useState<'cancel' | 'delete' | null>(null);

  const load = () => api.order(id).then(setO).catch((e) => setErr(e.message));
  useEffect(() => { setO(null); setErr(null); if (!Number.isNaN(id)) void load(); /* eslint-disable-next-line */ }, [id]);

  const back = <button className="btn ghost sm" onClick={() => navigate('/orders')}>← Back to orders</button>;

  // Rider's live position while the order is with a KA partner.
  const [rider, setRider] = useState<{ lat: number; lng: number; is_stale: boolean; age_seconds: number } | null>(null);
  const trackable = !!o && o.fulfillment_type !== 'external' && !!o.assignment?.rider_id
    && !['delivered', 'cancelled'].includes(o.status);
  useEffect(() => {
    if (!trackable) { setRider(null); return; }
    let stop = false;
    const tick = () => api.orderTracking(id).then((t) => { if (!stop) setRider(t.rider_location); }).catch(() => {});
    void tick();
    const timer = setInterval(tick, 10_000);
    return () => { stop = true; clearInterval(timer); };
  }, [id, trackable]);

  const pickup = o?.mess && o.mess.lat != null && o.mess.lng != null ? { lat: o.mess.lat, lng: o.mess.lng } : null;
  const dropCoords = o?.customer && o.customer.dropoff_lat != null && o.customer.dropoff_lng != null
    ? { lat: o.customer.dropoff_lat, lng: o.customer.dropoff_lng }
    : null;
  // No drop coordinates from the platform: let Google Directions geocode the address.
  const dropAddress = o?.customer?.dropoff_text?.trim() || '';
  const dropStop: Stop | null = dropCoords ?? (dropAddress ? dropAddress : null);
  const pickedUp = !!o && ['picked_up', 'out_for_delivery'].includes(o.status);

  const chain: Stop[] = [];
  const chainLabels: string[] = [];
  if (rider) { chain.push({ lat: rider.lat, lng: rider.lng }); chainLabels.push('Rider'); }
  if (pickup && !(rider && pickedUp)) { chain.push(pickup); chainLabels.push('Mess'); }
  if (dropStop) { chain.push(dropStop); chainLabels.push('Drop'); }
  const chainKey = JSON.stringify([rider ? [rider.lat.toFixed(3), rider.lng.toFixed(3)] : null, pickup, dropStop, pickedUp]);

  const [route, setRoute] = useState<MultiStopRoute | null>(null);
  const [routeState, setRouteState] = useState<'idle' | 'loading' | 'done' | 'failed'>('idle');
  useEffect(() => {
    if (chain.length < 2) { setRoute(null); setRouteState('idle'); return; }
    let cancelled = false;
    setRouteState('loading');
    void fetchMultiStopRoute(chain).then((res) => {
      if (cancelled) return;
      setRoute(res);
      setRouteState(res ? 'done' : 'failed');
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainKey]);

  // Drop pin: platform coordinates, else where Google geocoded the address.
  const dropPoint = dropCoords ?? (route && typeof dropStop === 'string' ? route.stopPoints[route.stopPoints.length - 1] ?? null : null);
  const markers: MapMarker[] = [
    ...(pickup ? [{ ...pickup, kind: 'pickup' as const, label: o?.mess?.name ?? 'Mess (pickup)' }] : []),
    ...(dropPoint ? [{ ...dropPoint, kind: 'dropoff' as const, label: dropCoords ? 'Drop-off' : 'Drop-off (from address)' }] : []),
    ...(rider ? [{ lat: rider.lat, lng: rider.lng, kind: 'rider' as const, label: o?.assignment?.rider_name ?? 'Rider', stale: rider.is_stale }] : []),
  ];
  const fitPoints: [number, number][] = markers.map((m) => [m.lat, m.lng]);
  const mapCenter = useMemo<[number, number] | undefined>(() => {
    if (fitPoints.length === 0) return undefined;
    const lat = fitPoints.reduce((sum, p) => sum + p[0], 0) / fitPoints.length;
    const lng = fitPoints.reduce((sum, p) => sum + p[1], 0) / fitPoints.length;
    return [lat, lng];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(fitPoints)]);
  const routeLine: [number, number][] = route
    ? route.path.map((p) => [p.lat, p.lng] as [number, number])
    : fitPoints.length > 1 && routeState === 'failed' ? fitPoints : [];
  const legSummary = route
    ? route.legs.map((leg, i) => `${chainLabels[i]} → ${chainLabels[i + 1]}: ${leg.distanceText ?? '?'}, ${leg.durationText ?? '?'}`).join(' · ')
    : '';

  // Guard after all hooks so the hook order never changes between renders.
  if (Number.isNaN(id)) return <Page title="Order" action={back}><p className="muted">Invalid order id.</p></Page>;

  const canCancel = !!o && o.status !== 'delivered' && o.status !== 'cancelled';
  const canDelete = !!o && (o.status === 'placed' || o.status === 'cancelled');
  const actions = (
    <div className="row" style={{ gap: 8 }}>
      {canCancel && <button className="btn outline-danger sm" onClick={() => setModal('cancel')}>Cancel order</button>}
      {canDelete && <button className="btn danger sm" onClick={() => setModal('delete')}>Delete order</button>}
      {back}
    </div>
  );

  return (
    <Page
      title={o ? (o.external_order_ref ?? `Order #${o.order_id}`) : 'Order'}
      subtitle={o ? (
        <span className="order-sub">
          <OrderStatusPill status={o.status} />
          {o.delivery_status && <Pill tone="grey">Delivery: {o.delivery_status.replace(/_/g, ' ')}</Pill>}
          {o.external_order_status && <Pill tone="blue">Partner: {o.external_order_status.toLowerCase()}</Pill>}
          <span>{o.placed_at ? `Placed ${new Date(o.placed_at).toLocaleString('en-IN')} · ` : ''}Received {parseApiDate(o.created_at).toLocaleString('en-IN')}</span>
        </span>
      ) : undefined}
      action={actions}
    >
      {modal === 'cancel' && o && (
        <ReasonModal
          title={`Cancel ${o.external_order_ref ?? `order #${o.order_id}`}?`}
          description="The order is cancelled for everyone: any partner offer or assignment is withdrawn and the partner is notified. This cannot be undone."
          confirmLabel="Cancel order"
          danger
          onConfirm={async (r) => { await api.cancelOrder(o.order_id, r); await load(); }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'delete' && o && (
        <ReasonModal
          title={`Delete ${o.external_order_ref ?? `order #${o.order_id}`} permanently?`}
          description="The order is removed from the system. The audit log keeps a record of the deletion."
          confirmLabel="Delete order"
          danger
          confirmPhrase={o.external_order_ref ?? String(o.order_id)}
          onConfirm={async (r) => { await api.deleteOrder(o.order_id, r); navigate('/orders'); }}
          onClose={() => setModal(null)}
        />
      )}
      {err && <div className="alert alert-red">{err}</div>}
      {!o ? <Loading label="Loading order…" /> : (
        <>
          {o.external_error && (
            <div className="alert alert-amber">
              Could not load order details from the external order API: {o.external_error}. Showing what is stored locally.
            </div>
          )}

          {(markers.length > 0 || dropStop) && (
            <div style={{ marginBottom: 12 }}>
              <MapView markers={markers} height={320} center={mapCenter} fitPoints={fitPoints} fitKey={`order-${o.order_id}-${markers.length}`} route={routeLine} />
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                {routeState === 'loading' && 'Getting Google directions…'}
                {routeState === 'done' && <>Google Directions (live traffic) — {legSummary}{rider?.is_stale ? ' · rider GPS is stale' : ''}</>}
                {routeState === 'failed' && 'Google could not find a road route — showing a straight line. Check the drop address.'}
                {routeState === 'idle' && !pickup && 'This order has no mess location yet.'}
                {routeState === 'idle' && pickup && !dropStop && 'The customer has no drop address yet.'}
              </div>
            </div>
          )}

          <div className="od-grid">
            <div className="card od-stop od-pickup">
              <h4 style={{ marginTop: 0 }}>Pickup · kitchen</h4>
              {o.mess ? (
                <div style={{ fontSize: 13 }}>
                  <div><strong>{o.mess.name}</strong></div>
                  <div className="muted">{o.mess.address_text || '—'}</div>
                  {o.mess.contact_phone && <div>☎ {o.mess.contact_phone}</div>}
                  {pickup && <div className="muted" style={{ fontSize: 11 }}>{pickup.lat.toFixed(5)}, {pickup.lng.toFixed(5)}</div>}
                </div>
              ) : <p className="muted">—</p>}
            </div>
            <div className="card od-stop od-drop">
              <h4 style={{ marginTop: 0 }}>Drop-off · customer</h4>
              {o.customer ? (
                <div style={{ fontSize: 13 }}>
                  <div><strong>{o.customer.name || '—'}</strong></div>
                  {o.customer.phone && <div>☎ {o.customer.phone}</div>}
                  <div className="muted">{o.customer.dropoff_text || 'No address provided'}</div>
                  {dropPoint
                    ? <div className="muted" style={{ fontSize: 11 }}>{dropPoint.lat.toFixed(5)}, {dropPoint.lng.toFixed(5)}{dropCoords ? '' : ' (located from address by Google)'}</div>
                    : <div className="muted" style={{ fontSize: 11 }}>No map location yet</div>}
                  {o.customer.note && <div style={{ marginTop: 4 }}>Note: {o.customer.note}</div>}
                </div>
              ) : <p className="muted">—</p>}
            </div>
          </div>

          <h4>Items</h4>
          <div className="card od-items" style={{ padding: 0 }}>
            <table style={{ fontSize: 13 }}>
              <thead><tr><th>Item</th><th>Qty</th><th style={{ textAlign: 'right' }}>Line</th></tr></thead>
              <tbody>
                {o.items.map((it, i) => (
                  <tr key={i}>
                    <td>{it.name}{it.food_type && <div className="muted" style={{ fontSize: 11 }}>{it.food_type}</div>}</td>
                    <td>× {it.quantity}</td>
                    <td style={{ textAlign: 'right' }}>{money(it.line_total_cents)}</td>
                  </tr>
                ))}
                {o.items.length === 0 && <tr><td colSpan={3} className="muted">No line items</td></tr>}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 13, marginTop: 6, textAlign: 'right' }}>
            <div className="muted">
              Items {money(o.subtotal_cents)} · Delivery {money(o.delivery_fee_cents)}
              {o.tax_cents > 0 && <> · Other {money(o.tax_cents)}</>}
            </div>
            <div><strong>Total {money(o.total_cents)}</strong> · {o.payment_method || '—'} ({o.payment_status || '—'})</div>
            {o.amount_to_collect_cents != null && <div className="muted">To collect on delivery: {money(o.amount_to_collect_cents)}</div>}
          </div>

          <AssignmentPanel order={o} onChanged={load} />

          <h4>Delivery timeline</h4>
          <div className="card" style={{ maxHeight: 220, overflow: 'auto' }}>
            {o.timeline.map((e) => (
              <div key={e.id} style={{ fontSize: 13, padding: '4px 0', borderBottom: '1px solid #f0f1f5' }}>
                <strong>{e.event_type}</strong>{' '}
                {e.from_state && <span className="muted">{e.from_state} → {e.to_state}</span>}
                {e.detail && <span className="muted"> · {e.detail}</span>}
                {e.reason && <div className="muted">“{e.reason}”</div>}
                <span className="muted" style={{ float: 'right', fontSize: 11 }}>{parseApiDate(e.created_at).toLocaleTimeString()}</span>
              </div>
            ))}
            {o.timeline.length === 0 && <p className="muted" style={{ margin: 8 }}>No events yet.</p>}
          </div>

          <h4>Reported issues ({o.issues.length})</h4>
          {o.issues.map((i) => (
            <div key={i.id} className="card" style={{ marginBottom: 8 }}>
              <div><strong>{i.issue_type}</strong> · <span className="muted">{i.status}</span></div>
              <div className="muted" style={{ fontSize: 13 }}>{i.note}</div>
              {i.admin_note && <div style={{ fontSize: 13 }}>Note: {i.admin_note}</div>}
              <div className="row" style={{ marginTop: 8 }}>
                <input placeholder="Add resolution note" value={note} onChange={(e) => setNote(e.target.value)} style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #e5e7eb' }} />
                <button className="btn secondary sm" disabled={!note.trim()} onClick={async () => { await api.addIssueNote(i.id, note.trim()); setNote(''); void load(); }}>Add note</button>
                <button className="btn mint sm" onClick={async () => { await api.resolveIssue(i.id); void load(); }}>Resolve</button>
              </div>
            </div>
          ))}
          {o.issues.length === 0 && <p className="muted">None.</p>}
        </>
      )}
    </Page>
  );
}

const PROVIDERS: { value: ExternalProvider; label: string }[] = [
  { value: 'porter', label: 'Porter' },
  { value: 'rapido', label: 'Rapido' },
  { value: 'uber', label: 'Uber' },
  { value: 'zomato', label: 'Zomato' },
  { value: 'swiggy', label: 'Swiggy' },
  { value: 'other', label: 'Other' },
];
const VEHICLE_TYPES = ['bike', 'scooter', 'cycle', 'ev', 'auto', 'car', 'van'];
const BLOCKED_EXTERNAL_STATUSES = ['REJECTED', 'CANCELLED'];
const EXTERNAL_STEPS: ('assigned' | 'picked_up' | 'delivered')[] = ['assigned', 'picked_up', 'delivered'];

function AssignmentPanel({ order, onChanged }: { order: OrderDetail; onChanged: () => void }) {
  const terminal = order.status === 'delivered' || order.status === 'cancelled';
  const externallyClosed = BLOCKED_EXTERNAL_STATUSES.includes((order.external_order_status ?? '').toUpperCase());
  const [mode, setMode] = useState<'ka' | 'external'>(order.fulfillment_type === 'external' ? 'external' : 'ka');
  const a = order.assignment;

  return (
    <div className="card" style={{ background: '#f7f8fc', marginTop: 12 }}>
      <div className="pageheader" style={{ marginBottom: 8 }}>
        <h4 style={{ margin: 0 }}>Delivery assignment</h4>
        {a?.rider_name && <span className="muted">Rider: {a.rider_name}{a.offer_pending ? ' (offer sent)' : ''}</span>}
        {order.fulfillment_type === 'external' && order.external_rider?.name && (
          <span className="muted">
            Rider: {order.external_rider.name}
            {order.external_rider.phone ? ` · ${order.external_rider.phone}` : ''}
            {order.external_rider.vehicle_number ? ` · ${order.external_rider.vehicle_number}` : ''}
          </span>
        )}
        {order.fulfillment_type === 'external' && <span className="badge" style={{ background: '#fef3c7', color: '#d97706' }}>{(order.external_provider ?? 'EXTERNAL').toUpperCase()}</span>}
      </div>

      {terminal ? (
        <p className="muted" style={{ margin: 0 }}>Order is {order.status}; assignment is locked.</p>
      ) : externallyClosed ? (
        <p className="muted" style={{ margin: 0 }}>The external platform reports this order as {order.external_order_status}; it cannot be assigned.</p>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 10 }}>
            <button className={`btn sm ${mode === 'ka' ? '' : 'secondary'}`} onClick={() => setMode('ka')}>KA Delivery partner</button>
            <button className={`btn sm ${mode === 'external' ? 'mint' : 'secondary'}`} onClick={() => setMode('external')}>External platform</button>
          </div>
          {mode === 'ka' ? <KaAssign order={order} onChanged={onChanged} /> : <ExternalAssign order={order} onChanged={onChanged} />}
        </>
      )}
    </div>
  );
}

const PICKED_UP_STATUSES = ['picked_up', 'delivering', 'delivered'];

/** After pickup: mark delivered on the partner's behalf, or take the order back. */
function StuckActions({ order, onChanged, partnerName }: { order: OrderDetail; onChanged: () => void; partnerName: string | null }) {
  const [modal, setModal] = useState<'deliver' | 'release' | null>(null);
  const [credit, setCredit] = useState(true);
  const who = partnerName ?? 'the partner';
  return (
    <>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn sm" onClick={() => setModal('deliver')}>Mark delivered</button>
        <button className="btn danger sm" onClick={() => setModal('release')}>Take back from partner</button>
      </div>
      {modal === 'deliver' && (
        <ReasonModal
          title="Mark this order delivered?"
          description={`Use this when the customer received the food but ${who}'s app never confirmed it. The order closes and ${who} is free for new orders.`}
          confirmLabel="Mark delivered"
          onConfirm={async (r) => { await api.forceDeliver(order.order_id, r, credit); onChanged(); }}
          onClose={() => setModal(null)}
        >
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 8, fontSize: 13, margin: '4px 0 12px', cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto', margin: 0 }} checked={credit} onChange={(e) => setCredit(e.target.checked)} />
            Count this delivery for {who}
          </label>
        </ReasonModal>
      )}
      {modal === 'release' && (
        <ReasonModal
          title="Take this order back?"
          description={`${who} is removed from the order and notified. The order goes back to "ready" and is offered to another partner (not ${who}). Make sure the mess can hand over the food again.`}
          confirmLabel="Take back & reassign"
          danger
          onConfirm={async (r) => { await api.releaseOrder(order.order_id, r); onChanged(); }}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}

function KaAssign({ order, onChanged }: { order: OrderDetail; onChanged: () => void }) {
  const [data, setData] = useState<CandidateRider[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const a = order.assignment;
  const offerPending = a?.offer_pending === true;
  const assigned = a?.rider_id != null && !offerPending;
  const pickedUp = assigned && PICKED_UP_STATUSES.includes(a?.delivery_status ?? '');
  const onHold = a?.on_hold === true;
  // While an offer is live or a partner is on the job, we show the current
  // assignment + a Cancel action instead of the "Send offer" candidate list.
  const showAssignment = offerPending || assigned || onHold;

  const loadCandidates = () => {
    setLoading(true);
    api.orderCandidates(order.order_id)
      .then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : 'Failed to load partners'))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    if (showAssignment) { setLoading(false); return; }
    loadCandidates();
    /* eslint-disable-next-line */
  }, [order.order_id, showAssignment]);

  const offer = async (riderId: number) => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      await api.assignOrder(order.order_id, { mode: 'internal', rider_id: riderId });
      setMsg('Offer sent — waiting for the partner to accept.');
      onChanged();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Assign failed'); }
    finally { setBusy(false); }
  };

  const cancelAssignment = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      await api.unassignOrder(order.order_id);
      onChanged();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Cancel failed'); }
    finally { setBusy(false); }
  };

  if (onHold) {
    return (
      <div>
        {err && <div className="card" style={{ background: '#fee2e2', margin: '8px 0' }}>{err}</div>}
        <div className="alert alert-red" style={{ fontSize: 13 }}>
          <strong>On hold.</strong> Picked up by {a?.held_from_rider_name ?? 'a partner'}, who then stopped responding.
          The order was taken off them so they can work again. Decide what happened to the food:
        </div>
        <StuckActions order={order} onChanged={onChanged} partnerName={a?.held_from_rider_name ?? null} />
      </div>
    );
  }

  if (showAssignment) {
    const silent = a?.partner_silent_minutes ?? null;
    const silentWarn = assigned && silent != null && silent >= 15;
    return (
      <div>
        {err && <div className="card" style={{ background: '#fee2e2', margin: '8px 0' }}>{err}</div>}
        {silentWarn && (
          <div className="alert alert-red" style={{ fontSize: 13 }}>
            Partner has not been active for <strong>{formatSilence(silent)}</strong>
            {a?.rider_phone ? <> — call them on <a href={`tel:${a.rider_phone}`}>{a.rider_phone}</a></> : null}.
          </div>
        )}
        <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 13 }}>
            <div><strong>{a?.rider_name ?? 'Partner'}</strong></div>
            <div className="muted">
              {offerPending
                ? 'Offer sent — waiting for the partner to accept.'
                : `${pickedUp ? 'Picked up' : 'Accepted'} · ${(a?.delivery_status ?? 'assigned').replace(/_/g, ' ')}`}
              {assigned && silent != null ? ` · last active ${formatSilence(silent)} ago` : ''}
            </div>
          </div>
          {!pickedUp && (
            <button className="btn danger sm" disabled={busy} onClick={cancelAssignment}>
              {busy ? 'Cancelling…' : offerPending ? 'Cancel offer' : 'Cancel assignment'}
            </button>
          )}
        </div>
        {pickedUp ? (
          <>
            <p className="muted" style={{ fontSize: 12, margin: '8px 0' }}>
              The partner has the food. If they can't finish the trip, use one of these:
            </p>
            <StuckActions order={order} onChanged={onChanged} partnerName={a?.rider_name ?? null} />
          </>
        ) : (
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            Cancelling returns the order to the pool so you can offer another partner.
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="muted" style={{ fontSize: 12 }}>Approved online partners, nearest to the mess first.</span>
        <button className="btn secondary sm" onClick={loadCandidates} disabled={loading}>Refresh</button>
      </div>
      {err && <div className="card" style={{ background: '#fee2e2', margin: '8px 0' }}>{err}</div>}
      {msg && <div className="card" style={{ background: '#dcfce7', margin: '8px 0' }}>{msg}</div>}
      {loading && !data && <p className="muted">Finding partners…</p>}
      {data && data.length === 0 && <p className="muted">No approved online partners right now.</p>}
      <div style={{ maxHeight: 260, overflow: 'auto', marginTop: 8 }}>
        {(data ?? []).map((r) => (
          <div key={r.rider_id} className="card" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: r.available ? 1 : 0.6 }}>
            <div style={{ fontSize: 13 }}>
              <div>
                <span style={{ color: r.is_online ? '#16a34a' : '#9ca3af' }}>●</span>{' '}
                <strong>{r.full_name}</strong> · ⭐ {r.rating != null ? r.rating.toFixed(1) : '—'} · {r.vehicle_type}
              </div>
              <div className="muted">
                {r.distance_km != null ? `${r.distance_km.toFixed(2)} km from mess` : 'distance unknown'}
                {r.location_is_stale ? ' · location stale' : ''}
                {!r.available && r.unavailable_reason ? ` · ${r.unavailable_reason}` : ''}
              </div>
            </div>
            <button className="btn sm" disabled={busy || !r.available} onClick={() => offer(r.rider_id)}>Send offer</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ExternalAssign({ order, onChanged }: { order: OrderDetail; onChanged: () => void }) {
  const r = order.external_rider;
  const [provider, setProvider] = useState<ExternalProvider>((order.external_provider as ExternalProvider) ?? 'porter');
  const [reference, setReference] = useState(order.external_reference ?? '');
  const [note, setNote] = useState(order.external_note ?? '');
  const [riderName, setRiderName] = useState(r?.name ?? '');
  const [riderPhone, setRiderPhone] = useState(r?.phone ?? '');
  const [vehicleType, setVehicleType] = useState(r?.vehicle_type ?? 'bike');
  const [vehicleNumber, setVehicleNumber] = useState(r?.vehicle_number ?? '');
  const [trackingUrl, setTrackingUrl] = useState(r?.tracking_url ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const isExternal = order.fulfillment_type === 'external';
  const kaPickedUp = order.fulfillment_type !== 'external' && PICKED_UP_STATUSES.includes(order.assignment?.delivery_status ?? '');

  const phoneOk = !riderPhone.trim() || /^[0-9+\-\s()]{6,20}$/.test(riderPhone.trim());
  const urlOk = !trackingUrl.trim() || /^https?:\/\/\S+$/.test(trackingUrl.trim());
  const missingRider = !riderName.trim() || !riderPhone.trim();

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true); setErr(null); setMsg(null);
    try { await fn(); if (ok) setMsg(ok); onChanged(); } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); } finally { setBusy(false); }
  };

  const save = () => act(() => api.assignOrder(order.order_id, {
    mode: 'external',
    provider,
    reference: reference.trim() || undefined,
    note: note.trim() || undefined,
    rider_name: riderName.trim() || undefined,
    rider_phone: riderPhone.trim() || undefined,
    vehicle_type: vehicleType || undefined,
    vehicle_number: vehicleNumber.trim() || undefined,
    tracking_url: trackingUrl.trim() || undefined,
  }), 'Saved — the rider details now show in the customer app.');

  if (kaPickedUp) {
    return <p className="muted" style={{ margin: 0 }}>A KA partner has already picked up this order; it cannot be handed to an external courier.</p>;
  }

  return (
    <div>
      {err && <div className="card" style={{ background: '#fee2e2', marginBottom: 8 }}>{err}</div>}
      {msg && <div className="card" style={{ background: '#dcfce7', marginBottom: 8 }}>{msg}</div>}
      <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
        Booked a rider on Porter or another portal? Enter their details — the customer app shows them automatically.
      </p>
      <div className="row">
        <div className="field"><label htmlFor="ext-provider">Platform</label>
          <select id="ext-provider" value={provider} onChange={(e) => setProvider(e.target.value as ExternalProvider)}>
            {PROVIDERS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>
        <div className="field" style={{ flex: 1 }}><label htmlFor="ext-ref">Booking / tracking id</label>
          <input id="ext-ref" value={reference} maxLength={128} onChange={(e) => setReference(e.target.value)} placeholder="e.g. CRN12345678" />
        </div>
      </div>

      <h5 style={{ margin: '8px 0 6px' }}>Rider details</h5>
      <div className="row">
        <div className="field" style={{ flex: 1 }}><label htmlFor="ext-rname">Rider name</label>
          <input id="ext-rname" value={riderName} maxLength={128} onChange={(e) => setRiderName(e.target.value)} placeholder="e.g. Suresh Kumar" />
        </div>
        <div className="field" style={{ flex: 1 }}><label htmlFor="ext-rphone">Rider contact</label>
          <input id="ext-rphone" type="tel" value={riderPhone} maxLength={20} onChange={(e) => setRiderPhone(e.target.value)} placeholder="+91 98765 43210" />
          {!phoneOk && <span style={{ color: '#dc2626', fontSize: 12 }}>Enter a valid phone number</span>}
        </div>
      </div>
      <div className="row">
        <div className="field"><label htmlFor="ext-vtype">Vehicle</label>
          <select id="ext-vtype" value={vehicleType} onChange={(e) => setVehicleType(e.target.value)}>
            {VEHICLE_TYPES.map((v) => <option key={v} value={v}>{v.toUpperCase() === 'EV' ? 'EV' : v[0].toUpperCase() + v.slice(1)}</option>)}
          </select>
        </div>
        <div className="field" style={{ flex: 1 }}><label htmlFor="ext-vnum">Vehicle number</label>
          <input id="ext-vnum" value={vehicleNumber} maxLength={32} onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())} placeholder="MH12AB1234" />
        </div>
      </div>
      <div className="field"><label htmlFor="ext-url">Live tracking link (optional)</label>
        <input id="ext-url" type="url" value={trackingUrl} maxLength={512} onChange={(e) => setTrackingUrl(e.target.value)} placeholder="https://…" />
        {!urlOk && <span style={{ color: '#dc2626', fontSize: 12 }}>Link must start with http:// or https://</span>}
      </div>
      <div className="field"><label htmlFor="ext-note">Internal note</label><input id="ext-note" value={note} maxLength={512} onChange={(e) => setNote(e.target.value)} /></div>
      {missingRider && <p className="muted" style={{ fontSize: 12, margin: '0 0 8px' }}>Tip: add the rider name and contact so the customer knows who is coming.</p>}
      <button className="btn mint sm" disabled={busy || !phoneOk || !urlOk} onClick={save}>
        {isExternal ? 'Update rider details' : 'Assign external rider'}
      </button>

      {isExternal && (
        <div style={{ marginTop: 12 }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>Current status: <strong>{order.external_status ?? '—'}</strong></div>
          <div className="row">
            {EXTERNAL_STEPS.map((s) => (
              <button key={s} className={`btn sm ${order.external_status === s ? '' : 'secondary'}`} disabled={busy || order.external_status === s} onClick={() => act(() => api.setOrderExternalStatus(order.order_id, s))}>
                {s.replace('_', ' ')}
              </button>
            ))}
            <button className="btn danger sm" disabled={busy} onClick={() => {
              if (window.confirm('Mark this order as cancelled? This cancels the order for the customer.')) void act(() => api.setOrderExternalStatus(order.order_id, 'cancelled'));
            }}>cancelled</button>
          </div>
        </div>
      )}
    </div>
  );
}
