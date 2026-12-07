import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { AppHeader } from '@/components/AppHeader';
import { api } from '@/api/client';
import { useAsync } from '@/hooks/useAsync';
import { PageHeader } from '@/ui/kit';
import {
  IconDashboard,
  IconLogout,
  IconOrders,
  IconPartners,
  IconSalary,
  IconSettings,
  IconShifts,
  IconTracking,
  IconVerification,
} from '@/components/NavIcons';

const NAV_GROUPS = [
  {
    title: 'Operations',
    items: [
      { to: '/', label: 'Dashboard', Icon: IconDashboard, end: true },
      { to: '/orders', label: 'Orders', Icon: IconOrders },
      { to: '/operations', label: 'Live fleet map', Icon: IconTracking, live: true },
    ],
  },
  {
    title: 'Fleet',
    items: [
      { to: '/partners', label: 'Delivery partners', Icon: IconPartners },
      { to: '/verification', label: 'Verification', Icon: IconVerification, badge: 'pending' as const },
      { to: '/shift-slots', label: 'Shift slots', Icon: IconShifts },
      { to: '/salary', label: 'Salary', Icon: IconSalary },
    ],
  },
  {
    title: 'Admin',
    items: [{ to: '/settings', label: 'Settings', Icon: IconSettings }],
  },
];

export function Layout() {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const { data: overview } = useAsync(() => api.overview(), [], 30000);
  const pending = overview?.metrics.pending_applications ?? 0;
  const online = overview?.metrics.online_partners;

  // Close the mobile drawer whenever the route changes.
  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  return (
    <div className={`app${open ? ' nav-open' : ''}`}>
      <div className="scrim" onClick={() => setOpen(false)} aria-hidden />
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <span className="brand-mark" aria-hidden>K</span>
          <span className="brand-text">Khana<span>Delivery</span></span>
        </div>
        <nav className="nav">
          {NAV_GROUPS.map((g) => (
            <div key={g.title} className="nav-group">
              <div className="nav-group-title">{g.title}</div>
              {g.items.map((item) => (
                <NavLink key={item.to} to={item.to} end={'end' in item ? item.end : undefined} className={({ isActive }) => `navlink${isActive ? ' active' : ''}`}>
                  <span className="nav-icon"><item.Icon /></span>
                  <span className="nav-label">{item.label}</span>
                  {'live' in item && online != null && online > 0 && <span className="nav-live">{online}</span>}
                  {'badge' in item && pending > 0 && <span className="nav-badge">{pending}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="sidebar-user">
            <span className="avatar">{me?.full_name?.charAt(0) ?? 'A'}</span>
            <div className="sidebar-user-meta">
              <strong>{me?.full_name ?? 'Admin'}</strong>
              <small>{(me?.admin_role ?? '').replace(/_/g, ' ')}</small>
            </div>
            <button
              className="icon-btn"
              type="button"
              title="Sign out"
              aria-label="Sign out"
              onClick={() => { logout(); navigate('/login'); }}
            >
              <IconLogout width={18} height={18} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main">
        <AppHeader pendingCount={pending} onlineCount={online} onMenu={() => setOpen(true)} />
        <Outlet />
      </div>
    </div>
  );
}

export function Page({ title, subtitle, action, children }: { title: string; subtitle?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="content">
      <PageHeader title={title} subtitle={subtitle} actions={action} />
      {children}
    </div>
  );
}
