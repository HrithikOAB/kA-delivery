import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { IconMenu, IconSearch, IconVerification } from '@/components/NavIcons';

const TITLES: [RegExp, string][] = [
  [/^\/$/, 'Dashboard'],
  [/^\/orders\/\d+/, 'Order details'],
  [/^\/orders/, 'Orders'],
  [/^\/operations/, 'Live fleet'],
  [/^\/partners\/\d+\/edit/, 'Edit partner'],
  [/^\/partners\/\d+/, 'Partner profile'],
  [/^\/partners/, 'Delivery partners'],
  [/^\/verification/, 'Verification'],
  [/^\/shift-slots/, 'Shift slots'],
  [/^\/salary\/\d+/, 'Salary invoice'],
  [/^\/salary/, 'Salary'],
  [/^\/settings/, 'Settings'],
];

export function AppHeader({ pendingCount = 0, onlineCount, onMenu }: { pendingCount?: number; onlineCount?: number; onMenu: () => void }) {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const title = TITLES.find(([re]) => re.test(pathname))?.[1] ?? 'Console';
  const role = (me?.admin_role ?? 'admin').replace(/_/g, ' ');

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  return (
    <header className="app-header">
      <button type="button" className="icon-btn menu-btn" onClick={onMenu} aria-label="Open menu">
        <IconMenu />
      </button>
      <div className="header-left">
        <span className="header-title">{title}</span>
        <button
          type="button"
          className={`live-chip${onlineCount ? '' : ' off'}`}
          onClick={() => navigate('/operations')}
          title="Open live fleet map"
        >
          <span className="live-chip-dot" />
          {onlineCount == null ? '…' : <><b>{onlineCount}</b><span className="hide-sm">&nbsp;online</span></>}
        </button>
      </div>

      <form
        className="header-search"
        onSubmit={(e) => {
          e.preventDefault();
          const q = new FormData(e.currentTarget).get('q')?.toString().trim();
          if (q) navigate(`/orders?q=${encodeURIComponent(q)}`);
        }}
      >
        <IconSearch className="search-icon-svg" />
        <input name="q" placeholder="Search order id…" aria-label="Search orders" />
        <kbd className="hide-sm">↵</kbd>
      </form>

      <div className="header-actions">
        <button type="button" className={`header-pending${pendingCount ? '' : ' zero'}`} onClick={() => navigate('/verification')} title="Pending verifications">
          <IconVerification width={18} height={18} />
          <span className="hide-sm">{pendingCount} pending</span>
          {pendingCount > 0 && <span className="header-pending-dot">{pendingCount}</span>}
        </button>
        <div className="user-menu" ref={menuRef}>
          <button type="button" className="header-user" onClick={() => setMenu((v) => !v)} aria-expanded={menu}>
            <span className="avatar">{me?.full_name?.charAt(0) ?? 'A'}</span>
            <span className="user-meta">
              <strong>{me?.full_name ?? 'Admin'}</strong>
              <small>{role}</small>
            </span>
          </button>
          {menu && (
            <div className="menu-pop" role="menu">
              <div className="menu-pop-head">
                <strong>{me?.full_name}</strong>
                <span>{me?.email}</span>
              </div>
              <button type="button" role="menuitem" onClick={() => { setMenu(false); navigate('/settings'); }}>Settings</button>
              <button type="button" role="menuitem" className="danger" onClick={() => { logout(); navigate('/login'); }}>Sign out</button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
