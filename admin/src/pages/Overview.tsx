/**
 * Operations dashboard: live KPIs (refresh every 15 s) plus trend charts for
 * the selected period (refresh every minute). All numbers come from the
 * backend — nothing is estimated in the browser.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useAsync } from '@/hooks/useAsync';
import { StuckDeliveriesCard } from '@/components/StuckDeliveries';
import type { ActiveDelivery, Analytics, OrderSummary } from '@/api/types';
import { formatGmv, money } from '@/theme';
import { BarChart, CHART_COLORS, DonutChart, LineChart, RankBars, Sparkline } from '@/ui/charts';
import { IconOrders, IconPartners, IconRefresh, IconTracking, IconVerification } from '@/components/NavIcons';
import { Alert, Avatar, Card, ErrorView, OrderStatusPill, ORDER_STATUS, PageHeader, Pagination, Segmented, Skeleton, StatCard } from '@/ui/kit';

type Range = '7' | '14' | '30' | '90';
const PAGE_SIZE = 6;

const STATUS_COLORS: Record<string, string> = {
  placed: '#3B82F6', accepted: '#60A5FA', preparing: '#F59E0B', ready: '#FBBF24',
  assigned: '#8B5CF6', picked_up: '#7C3AED', out_for_delivery: '#5B3DF5',
  delivered: '#16A34A', cancelled: '#EF4444',
};
const FULFILLMENT_LABEL: Record<string, string> = { own_fleet: 'Own fleet', porter: 'Porter', rapido: 'Rapido', uber: 'Uber', external: 'External' };

function pctChange(cur: number | null | undefined, prev: number | null | undefined) {
  if (cur == null || prev == null) return null;
  if (prev === 0) return cur === 0 ? 0 : null;
  return ((cur - prev) / prev) * 100;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;

export function Overview() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const [range, setRange] = useState<Range>('14');
  const [trend, setTrend] = useState<'orders' | 'gmv'>('orders');
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(Date.now());

  const live = useAsync(async () => {
    const [overview, active, recent] = await Promise.all([api.overview(), api.activeDeliveries(), api.orders({ limit: 100 })]);
    return { overview, active, orderMap: new Map(recent.items.map((o) => [o.order_id, o])), at: Date.now() };
  }, [], 15000);
  const stats = useAsync(() => api.analytics(Number(range)), [range], 60000);

  // Tick so "updated Xs ago" stays current.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);

  const firstName = me?.full_name?.split(' ')[0] ?? 'there';
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const age = live.data ? Math.max(0, Math.round((now - live.data.at) / 1000)) : null;

  return (
    <div className="content dashboard">
      <PageHeader
        title={`${greeting()}, ${firstName}`}
        subtitle={<>{today} · <span className="updated-tag"><span className="live-chip-dot" />{age == null ? 'Loading…' : `Live · updated ${age < 5 ? 'just now' : `${age}s ago`}`}</span></>}
        actions={(
          <>
            <Segmented<Range>
              value={range}
              onChange={setRange}
              options={[{ value: '7', label: '7D' }, { value: '14', label: '14D' }, { value: '30', label: '30D' }, { value: '90', label: '90D' }]}
            />
            <button type="button" className="btn secondary" onClick={() => { void live.reload(); void stats.reload(); }}>
              <IconRefresh width={16} height={16} /> Refresh
            </button>
            <button type="button" className="btn" onClick={() => navigate('/operations')}>
              <IconTracking width={16} height={16} /> Live map
            </button>
          </>
        )}
      />

      {(live.error && !live.data) ? <ErrorView message={live.error} onRetry={live.reload} /> : null}
      {live.stale && live.data && <Alert tone="amber">Connection lost — showing the last data received. Retrying…</Alert>}

      <StuckDeliveriesCard />
      <PeriodKpis analytics={stats.data} days={Number(range)} />
      <LiveKpis live={live.data} />

      <div className="dash-grid">
        <Card
          className="span-8"
          title={trend === 'orders' ? 'Orders trend' : 'Revenue trend'}
          subtitle={`Last ${range} days · ${trend === 'orders' ? 'placed vs delivered vs cancelled' : 'GMV excluding cancelled orders'}`}
          actions={<Segmented size="sm" value={trend} onChange={setTrend} options={[{ value: 'orders', label: 'Orders' }, { value: 'gmv', label: 'Revenue' }]} />}
        >
          {!stats.data ? <Skeleton rows={1} height={260} /> : trend === 'orders' ? (
            <>
              <div className="legend" style={{ marginBottom: 8 }}>
                <span><i style={{ background: CHART_COLORS[0] }} />Orders</span>
                <span><i style={{ background: CHART_COLORS[1] }} />Delivered</span>
                <span><i style={{ background: CHART_COLORS[3] }} />Cancelled</span>
              </div>
              <LineChart
                labels={stats.data.series.map((d) => shortDate(d.date))}
                series={[
                  { key: 'orders', label: 'Orders', values: stats.data.series.map((d) => d.orders), color: CHART_COLORS[0] },
                  { key: 'delivered', label: 'Delivered', values: stats.data.series.map((d) => d.delivered), color: CHART_COLORS[1] },
                  { key: 'cancelled', label: 'Cancelled', values: stats.data.series.map((d) => d.cancelled), color: CHART_COLORS[3], area: false, dashed: true },
                ]}
              />
            </>
          ) : (
            <LineChart
              labels={stats.data.series.map((d) => shortDate(d.date))}
              series={[{ key: 'gmv', label: 'Revenue', values: stats.data.series.map((d) => d.gmv_cents / 100), color: CHART_COLORS[1] }]}
              format={(v) => `₹${v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : Math.round(v)}`}
            />
          )}
        </Card>

        <Card className="span-4" title="Order status" subtitle={`Share of orders, last ${range} days`}>
          {!stats.data ? <Skeleton rows={1} height={200} /> : (
            <DonutChart
              centerLabel="orders"
              slices={stats.data.status_mix.map((s) => ({ label: ORDER_STATUS[s.status]?.label ?? s.status, value: s.count, color: STATUS_COLORS[s.status] }))}
            />
          )}
        </Card>

        <ActiveDeliveries live={live.data} page={page} setPage={setPage} />

        <Card className="span-4" title="Top partners" subtitle={`Delivered orders, last ${range} days`} actions={<Link to="/partners" className="btn ghost sm">All partners</Link>}>
          {!stats.data ? <Skeleton rows={4} height={28} /> : (
            <RankBars items={stats.data.top_partners.map((p) => ({ label: p.full_name, value: p.deliveries, to: `/partners/${p.rider_id}` }))} color={CHART_COLORS[0]} />
          )}
        </Card>

        <Card className="span-8" title="Orders by hour" subtitle={`When orders come in (${stats.data?.timezone ?? 'local time'}), last ${range} days`}>
          {!stats.data ? <Skeleton rows={1} height={220} /> : (
            <BarChart
              labels={stats.data.hourly.map((_, h) => hourLabel(h))}
              values={stats.data.hourly}
              highlight={new Date().getHours()}
              valueLabel="Orders"
              tooltipTitle={(l) => `${l.replace('a', ' AM').replace('p', ' PM')}`}
            />
          )}
        </Card>

        <Card className="span-4" title="Fulfilment" subtitle="Own fleet vs external providers">
          {!stats.data ? <Skeleton rows={1} height={200} /> : (
            <DonutChart
              size={150}
              centerLabel="orders"
              slices={stats.data.fulfillment.map((f, i) => ({ label: FULFILLMENT_LABEL[f.type] ?? f.type, value: f.count, color: f.type === 'own_fleet' ? CHART_COLORS[0] : CHART_COLORS[(i + 1) % CHART_COLORS.length] }))}
            />
          )}
        </Card>

        <Card className="span-8" title="Delivery time" subtitle="Average minutes from order to delivered, per day">
          {!stats.data ? <Skeleton rows={1} height={220} /> : (
            <LineChart
              height={220}
              labels={stats.data.series.map((d) => shortDate(d.date))}
              series={[{ key: 'mins', label: 'Avg minutes', values: stats.data.series.map((d) => d.avg_delivery_minutes), color: CHART_COLORS[2] }]}
              format={(v) => `${Math.round(v)}m`}
              emptyText="No delivered orders with timings yet"
            />
          )}
        </Card>

        <Card className="span-4" title="Top kitchens" subtitle={`Orders, last ${range} days`}>
          {!stats.data ? <Skeleton rows={4} height={28} /> : (
            <RankBars items={stats.data.top_messes.map((m) => ({ label: m.name, value: m.orders }))} color={CHART_COLORS[1]} />
          )}
        </Card>

        <VerificationQueue live={live.data} />
      </div>
    </div>
  );
}

function PeriodKpis({ analytics: a, days }: { analytics: Analytics | null; days: number }) {
  if (!a) return <div className="stat-grid">{Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton" style={{ height: 128 }} />)}</div>;
  const t = a.totals;
  const p = a.previous;
  const vs = `vs previous ${days}d`;
  return (
    <div className="stat-grid">
      <StatCard label={`Orders · ${days}d`} value={t.orders.toLocaleString('en-IN')} delta={{ value: pctChange(t.orders, p.orders) }} sub={vs} tone="purple" icon={<IconOrders width={18} height={18} />}>
        <Sparkline values={a.series.map((d) => d.orders)} color={CHART_COLORS[0]} />
      </StatCard>
      <StatCard label={`Revenue · ${days}d`} value={formatGmv(t.gmv_cents)} delta={{ value: pctChange(t.gmv_cents, p.gmv_cents) }} sub={`Avg ${money(t.avg_order_cents)}`} tone="mint" icon={<span style={{ fontWeight: 800 }}>₹</span>}>
        <Sparkline values={a.series.map((d) => d.gmv_cents)} color={CHART_COLORS[1]} />
      </StatCard>
      <StatCard
        label="Completion rate"
        value={t.completion_rate == null ? '—' : `${t.completion_rate}%`}
        delta={{ value: t.completion_rate != null && p.completion_rate != null ? t.completion_rate - p.completion_rate : null }}
        sub={`${t.delivered} delivered · ${t.cancelled} cancelled`}
        tone="green"
        icon={<span style={{ fontWeight: 800 }}>✓</span>}
      >
        <div className="progress"><div style={{ width: `${t.completion_rate ?? 0}%`, background: 'linear-gradient(90deg,#19C6A5,#16A34A)' }} /></div>
      </StatCard>
      <StatCard
        label="Avg delivery time"
        value={t.avg_delivery_minutes == null ? '—' : <>{Math.round(t.avg_delivery_minutes)}<small> min</small></>}
        sub="order placed → delivered"
        tone="amber"
        icon={<span style={{ fontWeight: 800 }}>⏱</span>}
      >
        <Sparkline values={a.series.map((d) => d.avg_delivery_minutes ?? 0)} color={CHART_COLORS[2]} />
      </StatCard>
    </div>
  );
}

type Live = { overview: import('@/api/types').Overview; active: ActiveDelivery[]; orderMap: Map<number, OrderSummary>; at: number };

function LiveKpis({ live }: { live: Live | null }) {
  const navigate = useNavigate();
  if (!live) return <div className="stat-grid">{Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton" style={{ height: 120 }} />)}</div>;
  const m = live.overview.metrics;
  const fleetPct = m.approved_partners ? Math.round((m.online_partners / m.approved_partners) * 100) : 0;
  const liveTotal = m.live_kitchen + m.live_picked_up + m.live_en_route;
  return (
    <div className="stat-grid">
      <StatCard label="Live orders" value={liveTotal} tone="blue" icon={<IconOrders width={18} height={18} />} onClick={() => navigate('/orders')}>
        <div className="pipeline" style={{ marginTop: 4 }}>
          <div className="pipeline-step" style={{ ['--c' as string]: '#F59E0B' }}><b>{m.live_kitchen}</b><span>Kitchen</span></div>
          <div className="pipeline-step" style={{ ['--c' as string]: '#8B5CF6' }}><b>{m.live_en_route}</b><span>Assigned</span></div>
          <div className="pipeline-step" style={{ ['--c' as string]: '#16A34A' }}><b>{m.live_picked_up}</b><span>Picked up</span></div>
        </div>
      </StatCard>
      <StatCard label="Fleet online" value={<>{m.online_partners}<small>/{m.approved_partners}</small></>} sub={`${fleetPct}% of approved partners`} tone="green" icon={<IconPartners width={18} height={18} />} onClick={() => navigate('/operations')}>
        <div className="progress"><div style={{ width: `${fleetPct}%`, background: 'linear-gradient(90deg,#19C6A5,#16A34A)' }} /></div>
      </StatCard>
      <StatCard
        label="Needs attention"
        value={m.unassigned_orders + m.delayed_or_issue_deliveries}
        sub={`${m.unassigned_orders} unassigned · ${m.delayed_or_issue_deliveries} open issues`}
        tone={m.unassigned_orders + m.delayed_or_issue_deliveries ? 'red' : 'grey'}
        icon={<span style={{ fontWeight: 800 }}>!</span>}
        onClick={() => navigate('/orders?status=placed')}
      />
      <StatCard
        label="Pending verifications"
        value={m.pending_applications}
        sub={m.pending_applications ? 'Review partner documents' : 'All caught up'}
        tone="amber"
        icon={<IconVerification width={18} height={18} />}
        onClick={() => navigate('/verification')}
      />
    </div>
  );
}

function ActiveDeliveries({ live, page, setPage }: { live: Live | null; page: number; setPage: (p: number) => void }) {
  const navigate = useNavigate();
  const rows = live?.active ?? [];
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safe = Math.min(page, pages - 1);
  const slice = rows.slice(safe * PAGE_SIZE, safe * PAGE_SIZE + PAGE_SIZE);
  const orderMap = live?.orderMap;
  const items = slice.map((d) => ({ d, o: orderMap?.get(d.order_id) }));

  return (
    <Card
      className="span-8"
      title={<>Active deliveries {live && <span className="seg-count" style={{ marginLeft: 6 }}>{rows.length}</span>}</>}
      subtitle="Orders currently being prepared or delivered"
      actions={<Link to="/operations" className="btn ghost sm">Open map →</Link>}
      flush
    >
      {!live ? <div style={{ padding: '0 20px 16px' }}><Skeleton rows={4} /></div> : rows.length === 0 ? (
        <div className="state" style={{ padding: 32 }}><div className="state-icon">✓</div><b style={{ color: 'var(--text)' }}>No active deliveries</b><span>New orders appear here automatically.</span></div>
      ) : (
        <>
          <table>
            <thead>
              <tr><th>Order</th><th>Customer</th><th>Kitchen</th><th>Partner</th><th className="num">Amount</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {items.map(({ d, o }) => (
                <tr key={d.order_id} className="clickable" onClick={() => navigate(`/orders/${d.order_id}`)}>
                  <td><span className="order-id">{o?.external_order_ref ?? `#${d.order_id}`}</span></td>
                  <td>
                    <div className="cell-primary">{o?.customer_name ?? 'Customer'}</div>
                    <div className="cell-muted" style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.dropoff_text ?? '—'}</div>
                  </td>
                  <td>{d.pickup_label ?? o?.mess_name ?? '—'}</td>
                  <td>
                    {d.rider_name
                      ? <div className="cell-user"><Avatar name={d.rider_name} size={28} /><span>{d.rider_name}</span></div>
                      : o?.fulfillment_type === 'external'
                        ? <span className="pill pill-amber">{(o.external_provider ?? 'external').toUpperCase()}</span>
                        : <span className="pill pill-red">Unassigned</span>}
                  </td>
                  <td className="num"><b>{o?.total_cents ? money(o.total_cents) : '—'}</b></td>
                  <td><OrderStatusPill status={d.order_status} /></td>
                  <td className="t-actions">
                    {d.eta_minutes != null && <span className="muted" style={{ fontSize: 12 }}>ETA {d.eta_minutes}m</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={safe} pageSize={PAGE_SIZE} total={rows.length} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

function VerificationQueue({ live }: { live: Live | null }) {
  const apps = live?.overview.recent_applications ?? [];
  return (
    <Card className="span-12" title="Verification queue" subtitle="Partners waiting for document review" actions={<Link to="/verification" className="btn ghost sm">Review all →</Link>}>
      {!live ? <Skeleton rows={3} height={40} /> : apps.length === 0 ? (
        <p className="muted empty-copy">No pending applications — all caught up.</p>
      ) : (
        <div className="list-rows">
          {apps.map((a) => (
            <div key={a.rider_id} className="list-row">
              <Avatar name={a.full_name} />
              <div className="list-row-body">
                <strong>{a.full_name}</strong>
                <span>{a.vehicle_type} · {a.phone ?? a.email ?? 'Partner'}</span>
              </div>
              <Link to="/verification" className="btn secondary sm">Review</Link>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
