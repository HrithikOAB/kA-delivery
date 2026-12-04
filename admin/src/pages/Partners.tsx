/** Delivery partners roster: KPIs, search, status/vehicle filters, sorting,
 * CSV export. Table on desktop, cards on phones. Refreshes every 20 s. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AddPartnerModal } from '@/components/AddPartnerModal';
import { api } from '@/api/client';
import { useAsync } from '@/hooks/useAsync';
import { timeAgo } from '@/lib/time';
import { money } from '@/theme';
import type { PartnerListItem } from '@/api/types';
import { IconPartners, IconPlus, IconVerification } from '@/components/NavIcons';
import { Alert, Avatar, ErrorView, PageHeader, Pagination, Pill, SearchInput, Segmented, Skeleton, StatCard, type Tone } from '@/ui/kit';

type Segment = 'all' | 'online' | 'offline' | 'pending' | 'suspended';
type SortKey = 'name' | 'deliveries' | 'seen' | 'salary';
const PAGE_SIZE = 12;
const PENDING = ['submitted', 'under_review', 'pending'];

function partnerId(p: PartnerListItem) {
  return p.partner_code ?? `KA-${String(p.rider_id).padStart(4, '0')}`;
}

function statusOf(p: PartnerListItem): { label: string; tone: Tone; sub: string | null } {
  if (!p.account_active) return { label: 'Suspended', tone: 'red', sub: p.suspended_reason };
  if (PENDING.includes(p.approval_status)) return { label: 'Pending review', tone: 'amber', sub: null };
  if (p.approval_status !== 'approved') return { label: p.approval_status.replace(/_/g, ' '), tone: 'red', sub: null };
  if (p.is_online && p.active_order_id) return { label: 'On delivery', tone: 'purple', sub: `Order #${p.active_order_id}` };
  if (p.is_online) return { label: 'Online', tone: 'green', sub: p.last_seen_at ? `seen ${timeAgo(p.last_seen_at)}` : null };
  return { label: 'Offline', tone: 'grey', sub: p.last_seen_at ? `seen ${timeAgo(p.last_seen_at)}` : 'never online' };
}

function exportCsv(rows: PartnerListItem[]) {
  const header = ['Name', 'Partner ID', 'Phone', 'Hub', 'Vehicle', 'Vehicle number', 'Status', 'Deliveries', 'Monthly salary'];
  const lines = rows.map((p) => [
    p.full_name, partnerId(p), p.phone ?? '', p.operating_hub, p.vehicle_model || p.vehicle_type, p.vehicle_number,
    statusOf(p).label, String(p.total_deliveries), p.monthly_salary_cents != null ? (p.monthly_salary_cents / 100).toFixed(2) : '',
  ].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','));
  const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `khana-delivery-partners-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  URL.revokeObjectURL(url);
}

export function Partners() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [segment, setSegment] = useState<Segment>('all');
  const [vehicle, setVehicle] = useState('');
  const [sort, setSort] = useState<SortKey>('name');
  const [page, setPage] = useState(0);
  const [adding, setAdding] = useState(false);

  useEffect(() => { const t = setTimeout(() => { setQ(search.trim()); setPage(0); }, 300); return () => clearTimeout(t); }, [search]);

  const { data, loading, error, stale, reload } = useAsync(() => api.partners({ q: q || undefined }), [q], 20000);
  const items = useMemo(() => data?.items ?? [], [data]);

  const counts = useMemo(() => ({
    all: items.length,
    online: items.filter((p) => p.is_online).length,
    offline: items.filter((p) => !p.is_online && p.account_active && p.approval_status === 'approved').length,
    pending: items.filter((p) => PENDING.includes(p.approval_status)).length,
    suspended: items.filter((p) => !p.account_active).length,
    onDelivery: items.filter((p) => p.is_online && p.active_order_id).length,
  }), [items]);

  const vehicles = useMemo(() => [...new Set(items.map((p) => p.vehicle_type.toLowerCase()).filter(Boolean))].sort(), [items]);

  const filtered = useMemo(() => {
    const list = items.filter((p) => {
      if (segment === 'online' && !p.is_online) return false;
      if (segment === 'offline' && (p.is_online || !p.account_active || p.approval_status !== 'approved')) return false;
      if (segment === 'pending' && !PENDING.includes(p.approval_status)) return false;
      if (segment === 'suspended' && p.account_active) return false;
      if (vehicle && p.vehicle_type.toLowerCase() !== vehicle) return false;
      return true;
    });
    const t = (s: string | null) => (s ? new Date(s).getTime() : 0);
    return list.sort((a, b) => {
      if (sort === 'deliveries') return b.total_deliveries - a.total_deliveries;
      if (sort === 'seen') return t(b.last_seen_at) - t(a.last_seen_at);
      if (sort === 'salary') return (b.monthly_salary_cents ?? -1) - (a.monthly_salary_cents ?? -1);
      return a.full_name.localeCompare(b.full_name);
    });
  }, [items, segment, vehicle, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const rows = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const payroll = items.filter((p) => p.account_active && p.approval_status === 'approved').reduce((s, p) => s + (p.monthly_salary_cents ?? 0), 0);

  return (
    <div className="content">
      <PageHeader
        title="Delivery partners"
        subtitle="Fleet roster, live status, verification and salaries"
        actions={(
          <>
            <button type="button" className="btn secondary" disabled={!filtered.length} onClick={() => exportCsv(filtered)}>Export CSV</button>
            <button type="button" className="btn" onClick={() => setAdding(true)}><IconPlus width={16} height={16} /> Add partner</button>
          </>
        )}
      />
      {adding && <AddPartnerModal onClose={() => setAdding(false)} onCreated={(id) => navigate(`/partners/${id}`)} />}

      <div className="stat-grid">
        <StatCard label="Total partners" value={data ? counts.all : '—'} sub={`${counts.all - counts.pending - counts.suspended} active`} tone="purple" icon={<IconPartners width={18} height={18} />} active={segment === 'all'} onClick={() => setSegment('all')} />
        <StatCard label="Online now" value={data ? counts.online : '—'} sub={`${counts.onDelivery} on a delivery`} tone="green" icon={<span className="live-chip-dot" />} active={segment === 'online'} onClick={() => setSegment('online')} />
        <StatCard label="Pending review" value={data ? counts.pending : '—'} sub="Documents to verify" tone="amber" icon={<IconVerification width={18} height={18} />} active={segment === 'pending'} onClick={() => setSegment('pending')} />
        <StatCard label="Monthly payroll" value={data ? money(payroll).replace(/\.00$/, '') : '—'} sub="Active partners' salaries" tone="mint" icon={<span style={{ fontWeight: 800 }}>₹</span>} onClick={() => navigate('/salary')} />
      </div>

      <div className="panel">
        <div className="toolbar" style={{ padding: 14, borderBottom: '1px solid var(--border-light)' }}>
          <SearchInput value={search} onChange={setSearch} placeholder="Search name or phone" />
          <Segmented<Segment>
            value={segment}
            onChange={(v) => { setSegment(v); setPage(0); }}
            options={[
              { value: 'all', label: 'All', count: counts.all },
              { value: 'online', label: 'Online', count: counts.online },
              { value: 'offline', label: 'Offline', count: counts.offline },
              { value: 'pending', label: 'Pending', count: counts.pending },
              { value: 'suspended', label: 'Suspended', count: counts.suspended },
            ]}
          />
          <div className="toolbar-spacer" />
          <select value={vehicle} onChange={(e) => { setVehicle(e.target.value); setPage(0); }} aria-label="Vehicle">
            <option value="">All vehicles</option>
            {vehicles.map((v) => <option key={v} value={v}>{v.charAt(0).toUpperCase() + v.slice(1)}</option>)}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
            <option value="name">Sort: name</option>
            <option value="deliveries">Sort: most deliveries</option>
            <option value="seen">Sort: recently active</option>
            <option value="salary">Sort: salary</option>
          </select>
        </div>

        {stale && data && <div style={{ padding: '12px 14px 0' }}><Alert tone="amber">Connection lost — showing last results.</Alert></div>}

        {!data && loading ? <div style={{ padding: 14 }}><Skeleton rows={8} height={52} /></div>
          : !data && error ? <ErrorView message={error} onRetry={reload} />
          : rows.length === 0 ? (
            <div className="state"><div className="state-icon">∅</div><b style={{ color: 'var(--text)' }}>No partners found</b><span>{items.length ? 'Try a different filter.' : 'Add your first delivery partner.'}</span></div>
          ) : (
            <>
              <div className="table-wrap desktop-only">
                <table>
                  <thead>
                    <tr><th>Partner</th><th>Contact</th><th>Vehicle</th><th>Status</th><th className="num">Deliveries</th><th className="num">Monthly salary</th><th /></tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => {
                      const st = statusOf(p);
                      return (
                        <tr key={p.rider_id} className="clickable" onClick={() => navigate(`/partners/${p.rider_id}`)}>
                          <td>
                            <div className="cell-user">
                              <Avatar name={p.full_name} />
                              <div>
                                <div className="cell-primary">{p.full_name}</div>
                                <div className="cell-muted">{partnerId(p)}{p.rating != null ? ` · ★ ${p.rating.toFixed(1)}` : ''}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div>{p.phone ?? '—'}</div>
                            <div className="cell-muted">{p.operating_hub || 'No hub'}</div>
                          </td>
                          <td>
                            <div style={{ textTransform: 'capitalize' }}>{p.vehicle_model || p.vehicle_type}</div>
                            <div className="cell-muted">{p.vehicle_number || '—'}</div>
                          </td>
                          <td>
                            <Pill tone={st.tone} dot>{st.label}</Pill>
                            {st.sub && <div className="cell-muted" style={{ marginTop: 3 }}>{st.sub}</div>}
                          </td>
                          <td className="num"><b>{p.total_deliveries}</b></td>
                          <td className="num">{p.monthly_salary_cents != null ? <b>{money(p.monthly_salary_cents)}</b> : <span className="muted">Not set</span>}</td>
                          <td className="t-actions" onClick={(e) => e.stopPropagation()}>
                            {PENDING.includes(p.approval_status)
                              ? <button type="button" className="btn sm" onClick={() => navigate('/verification')}>Review</button>
                              : <button type="button" className="btn secondary sm" onClick={() => navigate(`/partners/${p.rider_id}`)}>Open</button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mobile-list mobile-only">
                {rows.map((p) => {
                  const st = statusOf(p);
                  return (
                    <button key={p.rider_id} type="button" className="m-card" onClick={() => navigate(`/partners/${p.rider_id}`)}>
                      <div className="m-card-top">
                        <span className="cell-user"><Avatar name={p.full_name} size={32} /><span><b>{p.full_name}</b><br /><span className="cell-muted">{partnerId(p)} · {p.phone ?? '—'}</span></span></span>
                        <Pill tone={st.tone} dot>{st.label}</Pill>
                      </div>
                      <div className="m-card-foot">
                        <span className="muted" style={{ textTransform: 'capitalize' }}>{p.vehicle_type} · {p.vehicle_number}</span>
                        <span><b>{p.total_deliveries}</b> <span className="muted">deliveries</span></span>
                      </div>
                    </button>
                  );
                })}
              </div>
              <Pagination page={safePage} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} />
            </>
          )}
      </div>
    </div>
  );
}
