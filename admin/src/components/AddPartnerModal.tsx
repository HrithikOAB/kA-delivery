/** Ops onboard a partner directly; they then sign in with an admin login code. */
import { useState } from 'react';
import { api } from '@/api/client';

const VEHICLES = [
  { id: 'bike', label: 'Motorcycle' },
  { id: 'scooter', label: 'Scooter / EV' },
  { id: 'bicycle', label: 'Bicycle' },
  { id: 'three_wheeler', label: 'Three-wheeler' },
];

export function AddPartnerModal({ onClose, onCreated }: { onClose: () => void; onCreated: (riderId: number) => void }) {
  const [form, setForm] = useState({
    full_name: '', phone: '', email: '', vehicle_type: 'bike', vehicle_number: '', license_number: '',
    emergency_contact: '', operating_hub: '', salary: '', approve: true,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  const digits = form.phone.replace(/\D/g, '').slice(-10);
  const salaryOk = !form.salary.trim() || /^\d+(\.\d{1,2})?$/.test(form.salary.trim());
  const valid = form.full_name.trim().length >= 2 && digits.length === 10 && salaryOk;

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.createPartner({
        full_name: form.full_name.trim(),
        phone: digits,
        email: form.email.trim() || undefined,
        vehicle_type: form.vehicle_type,
        vehicle_number: form.vehicle_number.trim(),
        license_number: form.license_number.trim() || undefined,
        emergency_contact: form.emergency_contact.trim() || undefined,
        operating_hub: form.operating_hub.trim() || undefined,
        monthly_salary_cents: form.salary.trim() ? Math.round(Number(form.salary) * 100) : null,
        approve: form.approve,
      });
      onCreated(r.rider_id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create partner');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Add delivery partner</h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
          After creating, open the partner and generate a login code so they can sign in to the app.
        </p>
        {err && <div className="card" style={{ background: '#fee2e2', marginBottom: 12 }}>{err}</div>}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div className="field" style={{ flex: '1 1 220px' }}><label htmlFor="np-name">Full name *</label>
            <input id="np-name" value={form.full_name} onChange={(e) => set('full_name', e.target.value)} /></div>
          <div className="field" style={{ flex: '1 1 180px' }}><label htmlFor="np-phone">Mobile (10 digits) *</label>
            <input id="np-phone" inputMode="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="98765 43210" /></div>
          <div className="field" style={{ flex: '1 1 220px' }}><label htmlFor="np-email">Email</label>
            <input id="np-email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></div>
          <div className="field" style={{ flex: '1 1 160px' }}><label htmlFor="np-veh">Vehicle</label>
            <select id="np-veh" value={form.vehicle_type} onChange={(e) => set('vehicle_type', e.target.value)}>
              {VEHICLES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select></div>
          <div className="field" style={{ flex: '1 1 160px' }}><label htmlFor="np-vnum">Vehicle number</label>
            <input id="np-vnum" value={form.vehicle_number} onChange={(e) => set('vehicle_number', e.target.value.toUpperCase())} /></div>
          <div className="field" style={{ flex: '1 1 160px' }}><label htmlFor="np-lic">Driving licence</label>
            <input id="np-lic" value={form.license_number} onChange={(e) => set('license_number', e.target.value)} /></div>
          <div className="field" style={{ flex: '1 1 160px' }}><label htmlFor="np-em">Emergency contact</label>
            <input id="np-em" value={form.emergency_contact} onChange={(e) => set('emergency_contact', e.target.value)} /></div>
          <div className="field" style={{ flex: '1 1 160px' }}><label htmlFor="np-hub">Hub</label>
            <input id="np-hub" value={form.operating_hub} onChange={(e) => set('operating_hub', e.target.value)} /></div>
          <div className="field" style={{ flex: '1 1 160px' }}><label htmlFor="np-sal">Monthly salary (₹)</label>
            <input id="np-sal" inputMode="decimal" value={form.salary} onChange={(e) => set('salary', e.target.value)} placeholder="e.g. 18000" />
            {!salaryOk && <span style={{ color: '#dc2626', fontSize: 12 }}>Enter a rupee amount</span>}</div>
        </div>
        <label className="pe-check" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" checked={form.approve} onChange={(e) => set('approve', e.target.checked)} />
          Approve now (documents already checked offline). Untick to send them through Partner Verification.
        </label>
        <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn" onClick={submit} disabled={busy || !valid}>{busy ? 'Creating…' : 'Create partner'}</button>
        </div>
      </div>
    </div>
  );
}
