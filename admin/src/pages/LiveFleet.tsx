/**
 * Live fleet map: every delivery partner on one Google map, tagged with the
 * orders they carry. Select a partner to see their pickup and every drop-off
 * (multi-drop) with Google road routes, plus contact details for each stop.
 *
 * Camera rules (so the map never "jumps" while the admin is looking at it):
 * - The map's centre/zoom props are fixed; data refreshes never move it.
 * - It fits to the fleet once on first load, and to a partner's route when
 *   that partner is selected. After that only the admin moves the map —
 *   unless "Follow" is on, which keeps the selected partner in view.
 */
import { GoogleMap, MarkerF, OverlayViewF, OverlayView, PolylineF } from '@react-google-maps/api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import type { Fleet, FleetOrder, FleetPartner } from '@/api/types';
import { config, hasGoogleMaps } from '@/config';
import { useGoogleMaps } from '@/hooks/useGoogleMaps';
import { fetchMultiStopRoute, type MultiStopRoute } from '@/lib/directions';

type StatusFilter = 'all' | 'on_delivery' | 'idle' | 'offline';
type GpsFilter = 'any' | 'live' | 'stale' | 'none';
type SortKey = 'status' | 'name' | 'gps' | 'orders';
/** Route for the selected partner; `stopEta[i]` = cumulative time/distance to stop i+1. */
type RouteState = {
  path: { lat: number; lng: number }[];
  google: boolean;
  loading: boolean;
  stopEta: { seconds: number | null; meters: number | null }[];
};
const NO_ROUTE: RouteState = { path: [], google: false, loading: false, stopEta: [] };
type LatLng = { lat: number; lng: number };

// Module constants: new objects on each render would make the map re-centre.
const MAP_CENTER: LatLng = { lat: config.mapCenter[0], lng: config.mapCenter[1] };
const MAP_STYLE = { width: '100%', height: '100%' };
const MAP_OPTIONS: google.maps.MapOptions = {
  streetViewControl: false,
  mapTypeControl: false,
  fullscreenControl: true,
  clickableIcons: false,
  gestureHandling: 'greedy',
};

const STATE_META: Record<FleetPartner['state'], { label: string; color: string; cls: string }> = {
  on_delivery: { label: 'On delivery', color: '#5B3DF5', cls: 'st-delivery' },
  idle: { label: 'Idle', color: '#16A34A', cls: 'st-idle' },
  offline: { label: 'Offline', color: '#9CA3AF', cls: 'st-offline' },
};
const STALE_COLOR = '#F59E0B';

const DELIVERY_LABEL: Record<string, string> = {
  offered: 'Offer sent',
  accepted: 'Going to pickup',
  en_route_to_mess: 'Going to pickup',
  picked_up: 'Picked up',
  delivering: 'Delivering',
};

function ago(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
}

function gpsOf(p: FleetPartner): Exclude<GpsFilter, 'any'> {
  if (!p.location) return 'none';
  return p.location.is_stale ? 'stale' : 'live';
}

function has(p: { lat: number | null; lng: number | null }): p is { lat: number; lng: number } {
  return p.lat != null && p.lng != null;
}

/** Stops in driving order: pickup (if not collected) then each drop by sequence. */
function stopsFor(partner: FleetPartner) {
  const orders = [...partner.orders].filter((o) => o.delivery_status !== 'offered').sort((a, b) => a.sequence - b.sequence);
  const active = orders.length ? orders : partner.orders;
  const pickups: { order: FleetOrder; point: LatLng }[] = [];
  const seen = new Set<string>();
  for (const o of active) {
    if (o.picked_up || !has(o.pickup)) continue;
    const key = `${o.pickup.lat},${o.pickup.lng}`;
    if (!seen.has(key)) { seen.add(key); pickups.push({ order: o, point: { lat: o.pickup.lat, lng: o.pickup.lng } }); }
  }
  const drops = active.filter((o) => has(o.dropoff)).map((o) => ({ order: o, point: { lat: o.dropoff.lat as number, lng: o.dropoff.lng as number } }));
  return { pickups, drops };
}

export function LiveFleet() {
  const [fleet, setFleet] = useState<Fleet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [gps, setGps] = useState<GpsFilter>('any');
  const [sort, setSort] = useState<SortKey>('status');
  const [includeOffline, setIncludeOffline] = useState(false);
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [fitAllTick, setFitAllTick] = useState(0);

  const [loading, setLoading] = useState(false);
  // Every partner's location reloads automatically on a fixed cycle; a manual
  // refresh (or changing filters) reloads now and restarts the countdown.
  const refreshMs = config.fleetRefreshSeconds * 1000;
  const [cycle, setCycle] = useState(0);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setFleet(await api.fleet(includeOffline));
      setError(null);
      setUpdatedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load live fleet');
    } finally {
      setLoading(false);
    }
  }, [includeOffline]);

  useEffect(() => {
    void load();
    if (paused) { setNextAt(null); return; }
    setNextAt(Date.now() + refreshMs);
    const t = setInterval(() => {
      void load();
      setNextAt(Date.now() + refreshMs);
    }, refreshMs);
    return () => clearInterval(t);
  }, [load, paused, refreshMs, cycle]);

  // Tick once a second for the countdown.
  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [paused]);

  const secondsLeft = nextAt == null ? null : Math.max(0, Math.ceil((nextAt - now) / 1000));
  const countdown = secondsLeft == null ? '' : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`;
  const progress = secondsLeft == null ? 0 : 1 - secondsLeft / config.fleetRefreshSeconds;
  const everyLabel = config.fleetRefreshSeconds % 60 === 0 ? `${config.fleetRefreshSeconds / 60} min` : `${config.fleetRefreshSeconds}s`;

  // Offline filter makes no sense once offline partners are hidden.
  useEffect(() => { if (!includeOffline && status === 'offline') setStatus('all'); }, [includeOffline, status]);

  const all = useMemo(() => fleet?.partners ?? [], [fleet]);

  const partners = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rank = { on_delivery: 0, idle: 1, offline: 2 } as const;
    const list = all.filter((p) => {
      if (status !== 'all' && p.state !== status) return false;
      if (gps !== 'any' && gpsOf(p) !== gps) return false;
      if (!q) return true;
      return [p.full_name, p.phone ?? '', p.partner_code ?? '', p.vehicle_number, ...p.orders.map((o) => o.order_ref)]
        .some((v) => v.toLowerCase().includes(q));
    });
    const byName = (a: FleetPartner, b: FleetPartner) => a.full_name.localeCompare(b.full_name);
    return [...list].sort((a, b) => {
      switch (sort) {
        case 'name': return byName(a, b);
        case 'gps': return (a.location?.age_seconds ?? Infinity) - (b.location?.age_seconds ?? Infinity) || byName(a, b);
        case 'orders': return b.orders.length - a.orders.length || byName(a, b);
        default: return rank[a.state] - rank[b.state] || byName(a, b);
      }
    });
  }, [all, status, gps, sort, query]);

  const selected = all.find((p) => p.rider_id === selectedId) ?? null;
  const route = useSelectedRoute(selected);

  const stats = useMemo(() => {
    const c = fleet?.counts;
    return {
      online: c?.online ?? 0,
      onDelivery: c?.on_delivery ?? 0,
      idle: c?.idle ?? 0,
      offline: c?.offline ?? 0,
      stale: all.filter((p) => p.state !== 'offline' && gpsOf(p) !== 'live').length,
      activeOrders: all.reduce((n, p) => n + p.orders.filter((o) => o.delivery_status !== 'offered').length, 0),
      offers: all.reduce((n, p) => n + p.orders.filter((o) => o.delivery_status === 'offered').length, 0),
    };
  }, [fleet, all]);

  const filtersActive = status !== 'all' || gps !== 'any' || query.trim() !== '';
  const clearFilters = () => { setStatus('all'); setGps('any'); setQuery(''); };

  return (
    <div className="content fleet-page">
      <div className="fleet-header">
        <div>
          <h1 className="page-title" style={{ margin: 0 }}>Live fleet</h1>
          <p className="fleet-updated">
            <span className={`fleet-live-dot ${paused ? 'paused' : ''}`} />
            {paused
              ? 'Auto-refresh paused'
              : loading
                ? 'Updating locations…'
                : `Locations update every ${everyLabel} · next in ${countdown}`}
            {updatedAt ? ` · last updated ${new Date(updatedAt).toLocaleTimeString()}` : ' · loading…'}
            {error ? <span className="fleet-error"> · {error}</span> : null}
          </p>
          {!paused && (
            <div className="fleet-countdown" aria-hidden="true">
              <div className="fleet-countdown-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
        </div>
        <div className="fleet-header-actions">
          <button type="button" className="fleet-btn" onClick={() => setPaused((v) => !v)}>{paused ? '▶ Resume' : '❚❚ Pause'}</button>
          <button type="button" className="fleet-btn" onClick={() => setCycle((c) => c + 1)} disabled={loading}>
            ↻ {loading ? 'Updating…' : paused ? 'Refresh' : `Refresh · ${countdown}`}
          </button>
        </div>
      </div>

      <div className="fleet-stats">
        <StatCard label="Online" value={stats.online} tone="green" />
        <StatCard label="On delivery" value={stats.onDelivery} tone="purple" active={status === 'on_delivery'} onClick={() => setStatus(status === 'on_delivery' ? 'all' : 'on_delivery')} />
        <StatCard label="Idle" value={stats.idle} tone="green" active={status === 'idle'} onClick={() => setStatus(status === 'idle' ? 'all' : 'idle')} />
        <StatCard label="Active orders" value={stats.activeOrders} hint={stats.offers ? `${stats.offers} offer${stats.offers > 1 ? 's' : ''} pending` : undefined} tone="blue" />
        <StatCard label="GPS stale / missing" value={stats.stale} tone={stats.stale ? 'amber' : 'grey'} active={gps === 'stale'} onClick={() => setGps(gps === 'stale' ? 'any' : 'stale')} />
        <StatCard label="Offline" value={stats.offline} tone="grey" active={includeOffline && status === 'offline'} onClick={() => { setIncludeOffline(true); setStatus(status === 'offline' ? 'all' : 'offline'); }} />
      </div>

      <div className="fleet-layout">
        <aside className="fleet-list">
          <div className="fleet-filters">
            <div className="fleet-search-wrap">
              <span className="fleet-search-icon">⌕</span>
              <input className="fleet-search" placeholder="Name, phone, vehicle, order id…" value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && <button type="button" className="fleet-search-clear" onClick={() => setQuery('')} aria-label="Clear search">✕</button>}
            </div>
            <div className="fleet-seg" role="tablist">
              {([
                ['all', 'All'],
                ['on_delivery', 'Delivering'],
                ['idle', 'Idle'],
                ...(includeOffline ? [['offline', 'Offline']] : []),
              ] as [StatusFilter, string][]).map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={status === key} className={status === key ? 'on' : ''} onClick={() => setStatus(key)}>{label}</button>
              ))}
            </div>
            <div className="fleet-filter-row">
              <select value={gps} onChange={(e) => setGps(e.target.value as GpsFilter)} aria-label="GPS filter">
                <option value="any">GPS: any</option>
                <option value="live">GPS: live</option>
                <option value="stale">GPS: stale</option>
                <option value="none">GPS: none yet</option>
              </select>
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
                <option value="status">Sort: status</option>
                <option value="name">Sort: name</option>
                <option value="gps">Sort: last GPS</option>
                <option value="orders">Sort: most orders</option>
              </select>
            </div>
            <div className="fleet-filter-row between">
              <label className="fleet-check">
                <input type="checkbox" checked={includeOffline} onChange={(e) => setIncludeOffline(e.target.checked)} />
                Include offline
              </label>
              <span className="muted" style={{ fontSize: 12 }}>
                {partners.length} of {all.length}
                {filtersActive && <> · <button type="button" className="fleet-link" onClick={clearFilters}>Clear</button></>}
              </span>
            </div>
          </div>

          <div className="fleet-rows">
            {!fleet && !error && Array.from({ length: 4 }).map((_, i) => <div key={i} className="fleet-skel" />)}
            {fleet && partners.length === 0 && (
              <div className="fleet-empty">
                <strong>{all.length === 0 ? 'No partners online' : 'No matches'}</strong>
                <span className="muted">{all.length === 0 ? 'Partners appear here when their shift starts.' : 'Try a different search or filter.'}</span>
                {filtersActive && <button type="button" className="fleet-btn" onClick={clearFilters}>Clear filters</button>}
              </div>
            )}
            {partners.map((p) => {
              const g = gpsOf(p);
              const meta = STATE_META[p.state];
              return (
                <button key={p.rider_id} type="button" className={`fleet-row ${selectedId === p.rider_id ? 'selected' : ''}`} onClick={() => setSelectedId(p.rider_id === selectedId ? null : p.rider_id)}>
                  <span className="fleet-avatar" style={{ background: meta.color }}>
                    {initials(p.full_name)}
                    <span className={`fleet-avatar-gps gps-${g}`} />
                  </span>
                  <span className="fleet-row-body">
                    <span className="fleet-row-top">
                      <strong className="fleet-name">{p.full_name}</strong>
                      <span className={`fleet-status ${meta.cls}`}>{meta.label}</span>
                    </span>
                    <span className="fleet-sub">
                      {[p.partner_code, p.phone, p.vehicle_number].filter(Boolean).join(' · ')}
                    </span>
                    <span className={`fleet-gps gps-${g}`}>
                      {g === 'none' ? 'No GPS yet' : `${g === 'stale' ? 'GPS stale · ' : 'GPS live · '}${ago(p.location!.age_seconds)}`}
                    </span>
                    {p.orders.length > 0 && (
                      <span className="fleet-tags">
                        {p.orders.map((o) => (
                          <span key={o.order_id} className={`fleet-tag ${o.delivery_status === 'offered' ? 'offer' : ''}`}>
                            {o.order_ref}{o.delivery_status === 'offered' ? ' · offer' : ''}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="fleet-map">
          {hasGoogleMaps ? (
            <FleetMap partners={partners} selected={selected} onSelect={setSelectedId} route={route} follow={follow} fitAllTick={fitAllTick} />
          ) : (
            <div className="dm-map dm-map-fallback" style={{ height: '100%' }}>
              <p>Google Maps is not configured.</p>
              <p className="dm-map-error-detail">Set <code>VITE_GOOGLE_MAPS_KEY</code> when building the admin panel.</p>
            </div>
          )}
          <div className="fleet-map-controls">
            <button type="button" className="fleet-btn" onClick={() => { setSelectedId(null); setFitAllTick((n) => n + 1); }}>⤢ Show all</button>
            {selected && (
              <label className="fleet-btn fleet-check">
                <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow {selected.full_name.split(' ')[0]}
              </label>
            )}
          </div>
          <div className="fleet-legend">
            <span><i style={{ background: STATE_META.on_delivery.color }} />Delivering</span>
            <span><i style={{ background: STATE_META.idle.color }} />Idle</span>
            <span><i style={{ background: STALE_COLOR }} />GPS stale</span>
            <span><i style={{ background: '#F59E0B', borderRadius: 3 }} />Pickup</span>
            <span><i style={{ background: '#10B981', borderRadius: 3 }} />Drop</span>
          </div>
          {selected && <PartnerPanel partner={selected} route={route} onClose={() => setSelectedId(null)} />}
        </section>
      </div>
    </div>
  );
}

function StatCard({ label, value, hint, tone, active, onClick }: { label: string; value: number; hint?: string; tone: 'green' | 'purple' | 'blue' | 'amber' | 'grey'; active?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span className="fleet-stat-label">{label}</span>
      <span className="fleet-stat-value">{value}</span>
      {hint && <span className="fleet-stat-hint">{hint}</span>}
    </>
  );
  return onClick
    ? <button type="button" className={`fleet-stat tone-${tone} ${active ? 'active' : ''}`} onClick={onClick}>{body}</button>
    : <div className={`fleet-stat tone-${tone}`}>{body}</div>;
}

/**
 * One Google Directions request for the selected partner: their position ->
 * pickup(s) -> every drop in order. Re-requested only when the partner moves
 * ~100 m or their stops change (results are also cached for a minute).
 */
function useSelectedRoute(selected: FleetPartner | null): RouteState {
  const [state, setState] = useState<RouteState>(NO_ROUTE);
  const stops = selected ? stopsFor(selected) : { pickups: [], drops: [] };
  const start = selected?.location ? { lat: selected.location.lat, lng: selected.location.lng } : null;
  const chain: LatLng[] = [...(start ? [start] : []), ...stops.pickups.map((s) => s.point), ...stops.drops.map((s) => s.point)];
  const key = JSON.stringify([selected?.rider_id, start ? [start.lat.toFixed(3), start.lng.toFixed(3)] : null, chain.slice(start ? 1 : 0)]);

  useEffect(() => {
    if (chain.length < 2) { setState(NO_ROUTE); return; }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    void fetchMultiStopRoute(chain).then((res: MultiStopRoute | null) => {
      if (cancelled) return;
      if (!res) { setState({ path: chain, google: false, loading: false, stopEta: [] }); return; }
      // Cumulative ETA to each stop after the start point.
      let secs = 0; let meters = 0; let unknown = false;
      const stopEta: RouteState['stopEta'] = [];
      if (!start) stopEta.push({ seconds: 0, meters: 0 });
      res.legs.forEach((leg) => {
        if (leg.durationSeconds == null || leg.distanceMeters == null) unknown = true;
        secs += leg.durationSeconds ?? 0; meters += leg.distanceMeters ?? 0;
        stopEta.push(unknown ? { seconds: null, meters: null } : { seconds: secs, meters });
      });
      setState({ path: res.path, google: true, loading: false, stopEta });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return selected ? state : NO_ROUTE;
}

function fmtEta(e: { seconds: number | null; meters: number | null } | undefined) {
  if (!e || e.seconds == null) return null;
  const mins = Math.max(1, Math.round(e.seconds / 60));
  const km = e.meters != null ? ` · ${(e.meters / 1000).toFixed(1)} km` : '';
  return `${mins} min${km}`;
}

function FleetMap({ partners, selected, onSelect, route, follow, fitAllTick }: {
  partners: FleetPartner[];
  selected: FleetPartner | null;
  onSelect: (id: number | null) => void;
  route: RouteState;
  follow: boolean;
  fitAllTick: number;
}) {
  const { isLoaded, loadError } = useGoogleMaps();
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const stops = useMemo(() => (selected ? stopsFor(selected) : { pickups: [], drops: [] }), [selected]);

  // Latest data for the camera effects, without making them re-run on polls.
  const latest = useRef({ partners, selected, stops });
  latest.current = { partners, selected, stops };

  const fit = useCallback((pts: LatLng[]) => {
    if (!map || !pts.length) return false;
    if (pts.length === 1) { map.panTo(pts[0]); map.setZoom(15); return true; }
    const b = new google.maps.LatLngBounds();
    pts.forEach((p) => b.extend(p));
    // Leave room for the partner panel on the right.
    map.fitBounds(b, { top: 70, bottom: 60, left: 60, right: latest.current.selected ? 400 : 60 });
    return true;
  }, [map]);

  // Whole fleet: once when data first arrives, and when "Show all" is pressed.
  const fittedAll = useRef<number | null>(null);
  const havePositions = partners.some((p) => p.location);
  useEffect(() => {
    if (!map || latest.current.selected || fittedAll.current === fitAllTick || !havePositions) return;
    const pts = latest.current.partners.filter((p) => p.location).map((p) => ({ lat: p.location!.lat, lng: p.location!.lng }));
    if (fit(pts)) fittedAll.current = fitAllTick;
  }, [map, fit, fitAllTick, havePositions]);

  // Selected partner: fit their position + stops once per selection (and again
  // if their stops change, e.g. a new order is assigned).
  const selKey = selected ? `${selected.rider_id}:${selected.orders.map((o) => `${o.order_id}/${o.picked_up}`).join(',')}` : null;
  const hasSelLocation = !!selected?.location;
  const fittedSel = useRef<string | null>(null);
  useEffect(() => {
    if (!map || !selKey) { fittedSel.current = null; return; }
    if (fittedSel.current === `${selKey}:${hasSelLocation}`) return;
    const { selected: s, stops: st } = latest.current;
    if (!s) return;
    const pts = [
      ...(s.location ? [{ lat: s.location.lat, lng: s.location.lng }] : []),
      ...st.pickups.map((x) => x.point),
      ...st.drops.map((x) => x.point),
    ];
    if (fit(pts)) fittedSel.current = `${selKey}:${hasSelLocation}`;
  }, [map, fit, selKey, hasSelLocation]);

  // Follow mode: keep the selected partner on screen as they move.
  const followLat = follow ? selected?.location?.lat : undefined;
  const followLng = follow ? selected?.location?.lng : undefined;
  useEffect(() => {
    if (!map || followLat == null || followLng == null) return;
    const pos = { lat: followLat, lng: followLng };
    if (!map.getBounds()?.contains(pos)) map.panTo(pos);
  }, [map, followLat, followLng]);

  if (loadError) {
    return <div className="dm-map dm-map-fallback" style={{ height: '100%' }}><p>Google Maps failed to load.</p><p className="dm-map-error-detail">{loadError.message}</p></div>;
  }
  if (!isLoaded) return <div className="dm-map dm-map-loading" style={{ height: '100%' }}>Loading map…</div>;

  const dot = (color: string, scale: number, stroke = '#fff') => ({
    path: google.maps.SymbolPath.CIRCLE, fillColor: color, fillOpacity: 1, strokeColor: stroke, strokeWeight: 3, scale,
  });

  return (
    <GoogleMap
      mapContainerStyle={MAP_STYLE}
      center={MAP_CENTER}
      zoom={config.mapZoom}
      onLoad={setMap}
      onUnmount={() => setMap(null)}
      onClick={() => onSelect(null)}
      options={MAP_OPTIONS}
    >
      {route.path.length > 1 && (
        <PolylineF
          path={route.path}
          options={route.google
            ? { strokeColor: '#5B3DF5', strokeOpacity: 0.9, strokeWeight: 5 }
            : { strokeOpacity: 0, icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.8, strokeColor: '#5B3DF5', scale: 3 }, offset: '0', repeat: '14px' }] }}
        />
      )}

      {stops.pickups.map((s, i) => (
        <MarkerF key={`p-${i}`} position={s.point} icon={dot('#F59E0B', 13)} label={{ text: 'P', color: '#fff', fontWeight: '700' }} title={`Pickup: ${s.order.pickup.name}`} zIndex={50} />
      ))}
      {stops.drops.map((s, i) => (
        <MarkerF key={`d-${i}`} position={s.point} icon={dot('#10B981', 13)} label={{ text: String(i + 1), color: '#fff', fontWeight: '700' }} title={`Drop ${i + 1}: ${s.order.order_ref} · ${s.order.dropoff.address}`} zIndex={50} />
      ))}

      {partners.filter((p) => p.location).map((p) => {
        const pos = { lat: p.location!.lat, lng: p.location!.lng };
        const isSel = selected?.rider_id === p.rider_id;
        const dimmed = !!selected && !isSel;
        const color = p.location!.is_stale ? STALE_COLOR : STATE_META[p.state].color;
        const tag = p.orders.length ? p.orders.map((o) => o.order_ref).join(', ') : STATE_META[p.state].label;
        return (
          <div key={p.rider_id}>
            <MarkerF
              position={pos}
              icon={dot(color, isSel ? 12 : 9, isSel ? '#111827' : '#fff')}
              title={`${p.full_name} — ${tag}`}
              zIndex={isSel ? 100 : 10}
              opacity={dimmed ? 0.45 : 1}
              onClick={() => onSelect(p.rider_id)}
            />
            <OverlayViewF position={pos} mapPaneName={OverlayView.OVERLAY_MOUSE_TARGET} getPixelPositionOffset={() => ({ x: 14, y: -34 })}>
              <button type="button" className={`fleet-map-tag ${isSel ? 'selected' : ''} ${dimmed ? 'dimmed' : ''}`} style={{ borderColor: color }} onClick={(e) => { e.stopPropagation(); onSelect(p.rider_id); }}>
                <strong>{p.full_name.split(' ')[0]}</strong>
                {p.orders.length > 0 && <span>{tag}</span>}
              </button>
            </OverlayViewF>
          </div>
        );
      })}
    </GoogleMap>
  );
}

function PartnerPanel({ partner, route, onClose }: { partner: FleetPartner; route: RouteState; onClose: () => void }) {
  const { pickups, drops } = stopsFor(partner);
  const dropIndex = new Map(drops.map((d, i) => [d.order.order_id, i + 1]));
  // stopEta is ordered like the chain: pickups first, then drops.
  const pickupEta = new Map(pickups.map((p, i) => [`${p.point.lat},${p.point.lng}`, route.stopEta[i]]));
  const dropEta = new Map(drops.map((d, i) => [d.order.order_id, route.stopEta[pickups.length + i]]));
  const lastEta = fmtEta(route.stopEta[route.stopEta.length - 1]);
  const meta = STATE_META[partner.state];
  const g = gpsOf(partner);
  return (
    <div className="fleet-panel">
      <div className="fleet-panel-head">
        <span className="fleet-avatar lg" style={{ background: meta.color }}>{initials(partner.full_name)}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong className="fleet-panel-name">{partner.full_name}</strong>
          <div className="muted" style={{ fontSize: 12 }}>
            {[partner.partner_code, `${partner.vehicle_type} ${partner.vehicle_number}`.trim()].filter(Boolean).join(' · ')}
          </div>
        </div>
        <button type="button" className="fleet-icon-btn" onClick={onClose} aria-label="Close">✕</button>
      </div>

      <div className="fleet-panel-meta">
        <span className={`fleet-status ${meta.cls}`}>{meta.label}</span>
        <span className={`fleet-gps gps-${g}`}>{g === 'none' ? 'No GPS yet' : `GPS ${g} · ${ago(partner.location!.age_seconds)}`}</span>
      </div>

      <div className="fleet-kv">
        {partner.phone && <div><span>Phone</span><a href={`tel:${partner.phone}`}>{partner.phone}</a></div>}
        {partner.shift_label && <div><span>Shift</span><b>{partner.shift_label}</b></div>}
        {partner.location?.speed != null && <div><span>Speed</span><b>{Math.round(partner.location.speed * 3.6)} km/h</b></div>}
        {partner.location?.accuracy != null && <div><span>Accuracy</span><b>±{Math.round(partner.location.accuracy)} m</b></div>}
        {lastEta && <div><span>Route left</span><b>{lastEta}</b></div>}
      </div>

      {partner.orders.length > 0 && (
        <div className="fleet-route-note">
          {route.loading ? 'Getting Google directions…' : route.google ? 'Route & ETAs from Google Directions (live traffic)' : route.path.length ? 'Google route unavailable — straight line shown' : 'No map points for these stops'}
        </div>
      )}

      <div className="fleet-section-title">Orders ({partner.orders.length})</div>
      {partner.orders.length === 0 ? (
        <p className="muted" style={{ fontSize: 13, margin: '4px 0 12px' }}>No active orders.</p>
      ) : partner.orders.map((o) => (
        <div key={o.order_id} className="fleet-order">
          <div className="fleet-order-head">
            <Link to={`/orders/${o.order_id}`}><strong>{o.order_ref}</strong></Link>
            <span className={`fleet-status ${o.delivery_status === 'offered' ? 'st-offer' : 'st-delivery'}`}>{DELIVERY_LABEL[o.delivery_status] ?? o.delivery_status}</span>
          </div>
          <div className="fleet-timeline">
            <div className={`fleet-stop ${o.picked_up ? 'done' : ''}`}>
              <span className="fleet-stop-pin" style={{ background: '#F59E0B' }}>P</span>
              <div>
                <div>
                  <strong>{o.pickup.name || 'Pickup'}</strong>
                  {o.picked_up ? <span className="fleet-done"> ✓ collected</span> : (() => {
                    const eta = fmtEta(pickupEta.get(`${o.pickup.lat},${o.pickup.lng}`));
                    return eta ? <span className="fleet-eta"> · {eta}</span> : null;
                  })()}
                </div>
                <div className="muted">{o.pickup.address || '—'}</div>
                {o.pickup.phone && <a href={`tel:${o.pickup.phone}`}>☎ {o.pickup.phone}</a>}
              </div>
            </div>
            <div className="fleet-stop">
              <span className="fleet-stop-pin" style={{ background: '#10B981' }}>{dropIndex.get(o.order_id) ?? '–'}</span>
              <div>
                <div>
                  <strong>{o.dropoff.customer_name || 'Customer'}</strong>
                  {(() => { const eta = fmtEta(dropEta.get(o.order_id)); return eta ? <span className="fleet-eta"> · {eta}</span> : null; })()}
                </div>
                <div className="muted">{o.dropoff.address || 'No address'}{o.dropoff.lat == null ? ' (no map location)' : ''}</div>
                {o.dropoff.phone && <a href={`tel:${o.dropoff.phone}`}>☎ {o.dropoff.phone}</a>}
                {o.dropoff.note && <div className="fleet-note">Note: {o.dropoff.note}</div>}
              </div>
            </div>
          </div>
        </div>
      ))}
      <Link className="fleet-btn primary block" to={`/partners/${partner.rider_id}`}>Open partner profile →</Link>
    </div>
  );
}
