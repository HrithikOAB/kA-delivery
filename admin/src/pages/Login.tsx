import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';

export function Login() {
  const { me, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (me) return <Navigate to="/" replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await login(email.trim(), password);
      navigate('/');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Login failed');
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <aside className="login-hero">
        <div className="brand" style={{ padding: 0 }}>
          <span className="brand-mark" aria-hidden>K</span>
          <span className="brand-text">Khana<span>Delivery</span></span>
        </div>
        <div>
          <h1>Run every delivery from one console.</h1>
          <p>Live fleet tracking, order dispatch, partner verification, shifts and salaries — in real time.</p>
        </div>
        <div className="login-feats">
          <div><b>Live fleet map</b>Every partner, every order, with Google routes.</div>
          <div><b>Smart dispatch</b>Assign own fleet or Porter / Rapido in seconds.</div>
          <div><b>Shift slots</b>Partners go online automatically.</div>
          <div><b>Monthly salary</b>Generate, approve and track invoices.</div>
        </div>
      </aside>
      <main className="login-form-wrap">
        <form onSubmit={submit} className="login-form">
          <div className="brand login-brand-sm" style={{ padding: '0 0 24px' }}>
            <span className="brand-mark" aria-hidden>K</span>
            <span className="brand-text" style={{ color: 'var(--text)' }}>Khana<span style={{ color: 'var(--purple)' }}>Delivery</span></span>
          </div>
          <h2>Welcome back</h2>
          <p className="muted" style={{ margin: '0 0 22px' }}>Sign in to the operations console. Admin access only.</p>
          {err && <div className="alert alert-red" style={{ marginBottom: 14 }}>{err}</div>}
          <div className="field">
            <label htmlFor="email">Work email</label>
            <input id="email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="username" placeholder="you@company.com" autoFocus />
          </div>
          <div className="field">
            <label htmlFor="pw">Password</label>
            <div style={{ position: 'relative' }}>
              <input id="pw" value={password} onChange={(e) => setPassword(e.target.value)} type={show ? 'text' : 'password'} autoComplete="current-password" style={{ paddingRight: 64 }} />
              <button type="button" className="link-btn" style={{ position: 'absolute', right: 12, top: 11 }} onClick={() => setShow((v) => !v)}>{show ? 'Hide' : 'Show'}</button>
            </div>
          </div>
          <button className="btn block" style={{ height: 44, marginTop: 6 }} disabled={busy || !email || !password}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <p className="muted" style={{ fontSize: 12, marginTop: 18, textAlign: 'center' }}>Forgot your password? Ask a super admin to reset it.</p>
        </form>
      </main>
    </div>
  );
}
