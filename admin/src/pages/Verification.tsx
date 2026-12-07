import { useEffect, useState } from 'react';
import { api, documentUrl, getToken } from '@/api/client';
import { useAsync } from '@/hooks/useAsync';
import { timeAgo } from '@/lib/time';
import { AsyncView, Avatar, Pill, PageHeader, ReasonModal, SearchInput, Segmented, StatusBadge } from '@/ui/kit';
import type { PartnerApplicationDetail } from '@/api/types';


const STATUS_TABS: { value: string; label: string }[] = [
  { value: 'submitted', label: 'Submitted' },
  { value: 'under_review', label: 'In review' },
  { value: 'needs_correction', label: 'Needs correction' },
  { value: 'pending', label: 'Draft' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: '', label: 'All' },
];

export function Verification() {
  const [status, setStatus] = useState('submitted');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const { data, loading, error, stale, reload } = useAsync(() => api.applications(status), [status], 20000);
  const items = (data?.items ?? []).filter((a) => {
    const t = q.trim().toLowerCase();
    return !t || [a.full_name, a.phone ?? '', a.email ?? '', a.vehicle_number].some((v) => v.toLowerCase().includes(t));
  });

  return (
    <div className="content">
      <PageHeader title="Partner verification" subtitle="Review documents and approve new delivery partners" />
      <div className="panel">
        <div className="toolbar" style={{ padding: 14, borderBottom: '1px solid var(--border-light)' }}>
          <Segmented value={status} onChange={setStatus} options={STATUS_TABS.map((t) => ({ ...t, count: t.value === status && data ? data.total : undefined }))} />
          <div className="toolbar-spacer" />
          <SearchInput value={q} onChange={setQ} placeholder="Search name, phone, vehicle" />
        </div>
        <AsyncView data={data} loading={loading} error={error} onRetry={reload} stale={stale}
          isEmpty={() => items.length === 0} emptyTitle={q ? 'No matches' : 'Nothing in this queue — all caught up'}>
          {() => (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Partner</th><th>Vehicle</th><th className="num">Documents</th><th>Status</th><th>Applied</th><th /></tr></thead>
                <tbody>
                  {items.map((a) => (
                    <tr key={a.rider_id} className="clickable" onClick={() => setSelected(a.rider_id)}>
                      <td>
                        <div className="cell-user">
                          <Avatar name={a.full_name} />
                          <div><div className="cell-primary">{a.full_name}</div><div className="cell-muted">{a.phone ?? a.email}</div></div>
                        </div>
                      </td>
                      <td><span style={{ textTransform: 'capitalize' }}>{a.vehicle_type}</span><div className="cell-muted">{a.vehicle_number}</div></td>
                      <td className="num">{a.document_count ? <Pill tone="blue">{a.document_count} files</Pill> : <Pill tone="amber">None</Pill>}</td>
                      <td><StatusBadge status={a.approval_status} /></td>
                      <td className="muted">{timeAgo(a.created_at)}</td>
                      <td className="t-actions"><button className="btn sm" type="button">Review</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AsyncView>
      </div>
      {selected !== null && <ApplicationDrawer riderId={selected} onClose={() => setSelected(null)} onChanged={reload} />}
    </div>
  );
}

function ApplicationDrawer({
  riderId,
  onClose,
  onChanged,
}: {
  riderId: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [app, setApp] = useState<PartnerApplicationDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [modal, setModal] = useState<null | 'reject' | 'correction'>(null);
  const [busy, setBusy] = useState(false);

  const load = () => api.application(riderId).then(setApp).catch((e) => setErr(e.message));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [riderId]);

  const act = async (fn: () => Promise<PartnerApplicationDetail>) => {
    setBusy(true);
    setErr(null);
    try {
      setApp(await fn());
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop drawer-backdrop" onClick={onClose}>
      <div className="modal drawer" onClick={(e) => e.stopPropagation()}>
        {!app ? (
          <div className="state"><div className="spinner" />Loading application…</div>
        ) : (
          <>
            <div className="drawer-head">
              <Avatar name={app.full_name} size={44} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <h3 style={{ margin: 0 }}>{app.full_name}</h3>
                <StatusBadge status={app.approval_status} />
              </div>
              <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
            </div>
            {err && <div className="alert alert-red" style={{ marginBottom: 12 }}>{err}</div>}
            <p className="muted" style={{ marginTop: 0 }}>
              {app.email ?? app.phone} · {app.vehicle_type} {app.vehicle_number} · Licence {app.license_number}
            </p>
            {app.correction_reason && (
              <div className="alert alert-amber" style={{ marginBottom: 12 }}>
                <span><strong>Correction requested:</strong> {app.correction_reason}</span>
              </div>
            )}

            <h4>Documents ({app.documents.length})</h4>
            {app.documents.length === 0 ? (
              <p className="muted">No documents submitted yet.</p>
            ) : (
              <div className="doc-grid">
                {app.documents.map((doc) => (
                  <a
                    key={doc.id}
                    href={`${documentUrl(doc.id)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="doc-tile"
                    onClick={async (e) => {
                      // Fetch with auth header, open as blob (endpoint requires Bearer).
                      e.preventDefault();
                      const r = await fetch(documentUrl(doc.id), {
                        headers: { Authorization: `Bearer ${getToken()}` },
                      });
                      if (r.ok) window.open(URL.createObjectURL(await r.blob()), '_blank');
                    }}
                  >
                    <span className="doc-icon">📄</span>
                    <div style={{ fontWeight: 700, textTransform: 'capitalize' }}>{doc.doc_type.replace(/_/g, ' ')}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{doc.content_type}</div>
                  </a>
                ))}
              </div>
            )}

            <h4>History</h4>
            <div style={{ maxHeight: 160, overflow: 'auto' }}>
              {app.history.length === 0 ? (
                <p className="muted">No history yet.</p>
              ) : (
                app.history.map((h) => (
                  <div key={h.id} style={{ fontSize: 13, padding: '4px 0', borderBottom: '1px solid #f0f1f5' }}>
                    <strong>{h.event_type}</strong> {h.detail && <span className="muted">· {h.detail}</span>}
                    {h.reason && <div className="muted">“{h.reason}”</div>}
                  </div>
                ))
              )}
            </div>

            <div className="drawer-actions">
              <button className="btn secondary" disabled={busy} onClick={() => act(() => api.review(riderId))}>
                Start review
              </button>
              <button className="btn mint" disabled={busy} onClick={() => act(() => api.approve(riderId))}>
                Approve
              </button>
              <button className="btn secondary" disabled={busy} onClick={() => setModal('correction')}>
                Request correction
              </button>
              <button className="btn danger" disabled={busy} onClick={() => setModal('reject')}>
                Reject
              </button>
            </div>
          </>
        )}
      </div>
      {modal === 'reject' && (
        <ReasonModal
          title="Reject application"
          confirmLabel="Reject"
          onConfirm={(reason) => act(() => api.reject(riderId, reason))}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'correction' && (
        <ReasonModal
          title="Request corrections"
          confirmLabel="Send request"
          onConfirm={(reason) => act(() => api.requestCorrection(riderId, reason))}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
