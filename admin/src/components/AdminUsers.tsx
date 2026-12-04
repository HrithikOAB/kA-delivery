/** Super admin: manage admin accounts (roles, deactivate, password reset, delete). */
import { useState } from 'react';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useAsync } from '@/hooks/useAsync';
import { parseApiDate } from '@/lib/time';
import { AsyncView, Avatar } from '@/ui/kit';
import type { AdminRoleName, AdminUser } from '@/api/types';

const ROLES: { id: AdminRoleName; label: string; help: string }[] = [
  { id: 'super_admin', label: 'Super admin', help: 'Everything, including admin accounts and API keys' },
  { id: 'operations', label: 'Operations', help: 'Orders, assignment, partners, salary, shifts' },
  { id: 'partner_verification', label: 'Partner verification', help: 'Review documents, approve partners' },
  { id: 'support', label: 'Support', help: 'Read-only dashboards, issues and notes' },
];

export function AdminUsers() {
  const { me } = useAuth();
  const { data, loading, error, stale, reload } = useAsync(() => api.admins(), []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({ email: '', full_name: '', password: '', admin_role: 'operations' as AdminRoleName });

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try { await fn(); await reload(); return true; } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); return false; } finally { setBusy(false); }
  };

  const create = async () => {
    if (await act(() => api.createAdmin(form))) setForm({ email: '', full_name: '', password: '', admin_role: 'operations' });
  };
  const resetPassword = (a: AdminUser) => {
    const pw = window.prompt(`New password for ${a.email} (at least 10 characters)`);
    if (pw && pw.length >= 10) void act(() => api.resetAdminPassword(a.id, pw));
    else if (pw) setErr('Password must be at least 10 characters');
  };
  const remove = (a: AdminUser) => {
    if (window.confirm(`Delete admin ${a.email}? They lose access immediately.`)) void act(() => api.deleteAdmin(a.id));
  };

  const validNew = /\S+@\S+\.\S+/.test(form.email) && form.full_name.trim().length >= 2 && form.password.length >= 10;

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Admin team</h3>
      <p className="muted" style={{ fontSize: 13, marginTop: -6 }}>Add colleagues and choose what each role can do.</p>
      {err && <div className="alert alert-red" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 12 }}>
        <div className="field" style={{ flex: '1 1 200px', marginBottom: 0 }}><label htmlFor="na-email">Email</label>
          <input id="na-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        <div className="field" style={{ flex: '1 1 160px', marginBottom: 0 }}><label htmlFor="na-name">Name</label>
          <input id="na-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></div>
        <div className="field" style={{ flex: '1 1 160px', marginBottom: 0 }}><label htmlFor="na-pw">Password (10+ chars)</label>
          <input id="na-pw" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
        <div className="field" style={{ flex: '1 1 160px', marginBottom: 0 }}><label htmlFor="na-role">Role</label>
          <select id="na-role" value={form.admin_role} onChange={(e) => setForm({ ...form, admin_role: e.target.value as AdminRoleName })}>
            {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select></div>
        <button className="btn" style={{ flex: '0 0 auto' }} disabled={busy || !validNew} onClick={create}>Add admin</button>
      </div>
      <AsyncView data={data} loading={loading} error={error} onRetry={reload} stale={stale} isEmpty={(d) => d.length === 0} emptyTitle="No admins.">
        {(admins) => (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th>Admin</th><th>Role</th><th>Status</th><th>Added</th><th /></tr></thead>
              <tbody>
                {admins.map((a) => {
                  const self = a.id === me?.id;
                  return (
                    <tr key={a.id}>
                      <td><div className="cell-user"><Avatar name={a.full_name} size={32} /><div><strong>{a.full_name}</strong>{self && <span className="muted"> (you)</span>}<div className="muted" style={{ fontSize: 12 }}>{a.email}</div></div></div></td>
                      <td>
                        <select value={a.admin_role} disabled={busy || self} title={ROLES.find((r) => r.id === a.admin_role)?.help}
                          onChange={(e) => void act(() => api.updateAdmin(a.id, { admin_role: e.target.value as AdminRoleName }))}>
                          {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                        </select>
                      </td>
                      <td>{a.is_active
                        ? <span className="pill pill-green"><i />Active</span>
                        : <span className="pill pill-grey"><i />Deactivated</span>}</td>
                      <td className="muted">{parseApiDate(a.created_at).toLocaleDateString('en-IN')}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="btn secondary sm" disabled={busy} onClick={() => resetPassword(a)}>Reset password</button>{' '}
                        {!self && (
                          <>
                            <button className="btn secondary sm" disabled={busy} onClick={() => void act(() => api.updateAdmin(a.id, { is_active: !a.is_active }))}>
                              {a.is_active ? 'Deactivate' : 'Activate'}
                            </button>{' '}
                            <button className="btn outline-danger sm" disabled={busy} onClick={() => remove(a)}>Delete</button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </AsyncView>
    </div>
  );
}
