/** Orders: server-side search, status and fulfilment filters, pagination,
 * auto-refresh. Table on desktop, cards on phones. */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '@/api/client';
import { useAsync } from '@/hooks/useAsync';
import type { OrderSummary } from '@/api/types';
import { formatDateTime, timeAgo } from '@/lib/time';
import { money } from '@/theme';
import { IconRefresh } from '@/components/NavIcons';
import { Alert, Avatar, ErrorView, OrderStatusPill, ORDER_STATUS, PageHeader, Pagination, SearchInput, Segmented, Skeleton } from '@/ui/kit';

const PAGE_SIZE = 25;
type Fulfilment = 'all' | 'internal' | 'external';

export function Orders() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const fulfilment = (params.get('f') as Fulfilment) || 'all';
  const page = Number(params.get('page') ?? 0) || 0;
  const [search, setSearch] = useState(q);

  // Keep the box in sync when the header search changes ?q=.
  useEffect(() => { setSearch(q); }, [q]);
  // Debounce typing into the URL (which drives the request).
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => update({ q: search, page: '' }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function update(next: Record<string, string>) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k); }
    setParams(p, { replace: true });
  }

  const { data, loading, error, stale, reload } = useAsync(
    () => api.orders({
      q: q || undefined,
      status: status || undefined,
      fulfillment: fulfilment === 'all' ? undefined : fulfilment,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    }),
    [q, status, fulfilment, page],
    20000,
  );

  const filtered = !!(q || status || fulfilment !== 'all');

  return (
    <div className="content">
      <PageHeader
        title="Orders"
        subtitle={data ? `${data.total.toLocaleString('en-IN')} order${data.total === 1 ? '' : 's'}${filtered ? ' match your filters' : ' in total'} · refreshes every 20s` : 'Loading…'}
        actions={<button type="button" className="btn secondary" onClick={() => void reload()}><IconRefresh width={16} height={16} /> Refresh</button>}
      />

      <div className="panel">
        <div className="toolbar" style={{ padding: 14, borderBottom: '1px solid var(--border-light)' }}>
          <SearchInput value={search} onChange={setSearch} placeholder="Search order id (ORD-…) or number" />
          <select value={status} onChange={(e) => update({ status: e.target.value, page: '' })} aria-label="Status" style={{ height: 38 }}>
            <option value="">All statuses</option>
            {Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <Segmented<Fulfilment>
            value={fulfilment}
            onChange={(v) => update({ f: v === 'all' ? '' : v, page: '' })}
            options={[{ value: 'all', label: 'All' }, { value: 'internal', label: 'Own fleet' }, { value: 'external', label: 'External' }]}
          />
          {filtered && <button type="button" className="btn ghost sm" onClick={() => { setSearch(''); setParams(new URLSearchParams(), { replace: true }); }}>Clear filters</button>}
        </div>

        <div className="quick-status">
          {['', 'placed', 'assigned', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled'].map((s) => (
            <button key={s || 'all'} type="button" className={`chip${status === s ? ' active' : ''}`} onClick={() => update({ status: s, page: '' })}>
              {s ? ORDER_STATUS[s].label : 'Everything'}
            </button>
          ))}
        </div>

        {stale && data && <div style={{ padding: '0 14px 12px' }}><Alert tone="amber">Connection lost — showing last results.</Alert></div>}

        {!data && loading ? <div style={{ padding: 14 }}><Skeleton rows={8} /></div>
          : !data && error ? <ErrorView message={error} onRetry={reload} />
          : data && data.items.length === 0 ? (
            <div className="state"><div className="state-icon">∅</div><b style={{ color: 'var(--text)' }}>No orders found</b><span>{filtered ? 'Try a different search or filter.' : 'Orders from partner apps will appear here.'}</span></div>
          ) : data && (
            <>
              <div className="table-wrap desktop-only">
                <table>
                  <thead>
                    <tr><th>Order</th><th>Customer</th><th>Kitchen</th><th>Delivery</th><th className="num">Amount</th><th>Status</th><th>Received</th></tr>
                  </thead>
                  <tbody>
                    {data.items.map((o) => (
                      <tr key={o.order_id} className="clickable" onClick={() => navigate(`/orders/${o.order_id}`)}>
                        <td>
                          <span className="order-id">{o.external_order_ref ?? `#${o.order_id}`}</span>
                          {o.is_test && <span className="badge test" style={{ marginLeft: 6 }}>TEST</span>}
                        </td>
                        <td>{o.customer_name ?? <span className="muted">—</span>}</td>
                        <td>{o.mess_name ?? <span className="muted">—</span>}</td>
                        <td><DeliveryCell o={o} /></td>
                        <td className="num"><b>{o.total_cents ? money(o.total_cents) : '—'}</b></td>
                        <td>
                          <OrderStatusPill status={o.status} />
                          {o.external_order_status && <div className="cell-muted" style={{ marginTop: 3 }}>Partner: {o.external_order_status.toLowerCase()}</div>}
                        </td>
                        <td title={formatDateTime(o.created_at)}>
                          <div>{timeAgo(o.created_at)}</div>
                          <div className="cell-muted">{formatDateTime(o.created_at)}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mobile-list mobile-only">
                {data.items.map((o) => (
                  <button key={o.order_id} type="button" className="m-card" onClick={() => navigate(`/orders/${o.order_id}`)}>
                    <div className="m-card-top">
                      <span className="order-id">{o.external_order_ref ?? `#${o.order_id}`}</span>
                      <OrderStatusPill status={o.status} />
                    </div>
                    <div className="m-card-mid">
                      <span>{o.customer_name ?? 'Customer'}{o.mess_name ? ` · ${o.mess_name}` : ''}</span>
                      <b>{o.total_cents ? money(o.total_cents) : ''}</b>
                    </div>
                    <div className="m-card-foot">
                      <DeliveryCell o={o} />
                      <span className="muted">{timeAgo(o.created_at)}</span>
                    </div>
                  </button>
                ))}
              </div>

              <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={(p) => { update({ page: p ? String(p) : '' }); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
            </>
          )}
      </div>
    </div>
  );
}

function DeliveryCell({ o }: { o: OrderSummary }) {
  if (o.fulfillment_type === 'external') return <span className="pill pill-amber">{(o.external_provider ?? 'External').toUpperCase()}</span>;
  if (o.rider_name) return <span className="cell-user"><Avatar name={o.rider_name} size={26} /><span>{o.rider_name}</span></span>;
  if (o.status === 'cancelled' || o.status === 'delivered') return <span className="muted">—</span>;
  return <span className="pill pill-red">Unassigned</span>;
}
