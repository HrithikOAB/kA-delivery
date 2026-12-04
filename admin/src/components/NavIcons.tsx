import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function Base({ children, ...props }: IconProps & { children: React.ReactNode }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...props}>
      {children}
    </svg>
  );
}

export function IconDashboard(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </Base>
  );
}

export function IconOrders(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M8 6h13" />
      <path d="M8 12h13" />
      <path d="M8 18h13" />
      <path d="M3 6h.01" />
      <path d="M3 12h.01" />
      <path d="M3 18h.01" />
    </Base>
  );
}

export function IconPartners(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 19c0-3.3 2.7-5 6-5s6 1.7 6 5" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M15 19c.3-2 1.8-3.5 4-3.5" />
    </Base>
  );
}

export function IconTracking(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 21s7-4.5 7-11a7 7 0 1 0-14 0c0 6.5 7 11 7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </Base>
  );
}

export function IconVerification(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M9 12l2 2 4-4" />
      <path d="M12 3l7 3v6c0 4.4-3 8.5-7 9-4-0.5-7-4.6-7-9V6l7-3z" />
    </Base>
  );
}

export function IconEarnings(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="3" y="6" width="18" height="14" rx="2" />
      <path d="M3 10h18" />
      <path d="M7 15h4" />
    </Base>
  );
}

export function IconSalary(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 9v.01" />
      <path d="M18 15v.01" />
    </Base>
  );
}

export function IconReports(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 19V5" />
      <path d="M4 19h16" />
      <path d="M8 15v-4" />
      <path d="M12 15V9" />
      <path d="M16 15v-2" />
    </Base>
  );
}

export function IconShifts(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Base>
  );
}

export function IconSettings(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="M4.9 4.9l1.4 1.4" />
      <path d="M17.7 17.7l1.4 1.4" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="M4.9 19.1l1.4-1.4" />
      <path d="M17.7 6.3l1.4-1.4" />
    </Base>
  );
}

export function IconSearch(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3-3" />
    </Base>
  );
}

export function IconBell(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M18 16H6l1.5-2.5V10a5.5 5.5 0 0 1 11 0v3.5L18 16z" />
      <path d="M10 19a2 2 0 0 0 4 0" />
    </Base>
  );
}

export function IconChevronRight(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M9 6l6 6-6 6" />
    </Base>
  );
}

export function IconMenu(props: IconProps) {
  return <Base {...props}><path d="M4 6h16M4 12h16M4 18h16" /></Base>;
}
export function IconClose(props: IconProps) {
  return <Base {...props}><path d="M6 6l12 12M18 6L6 18" /></Base>;
}
export function IconLogout(props: IconProps) {
  return <Base {...props}><path d="M15 17l5-5-5-5M20 12H9M12 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7" /></Base>;
}
export function IconRefresh(props: IconProps) {
  return <Base {...props}><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></Base>;
}
export function IconPlus(props: IconProps) {
  return <Base {...props}><path d="M12 5v14M5 12h14" /></Base>;
}
export function IconArrowUp(props: IconProps) {
  return <Base {...props}><path d="M7 14l5-5 5 5" /></Base>;
}
export function IconArrowDown(props: IconProps) {
  return <Base {...props}><path d="M7 10l5 5 5-5" /></Base>;
}
export function IconKey(props: IconProps) {
  return <Base {...props}><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3M15 8l2 2" /></Base>;
}
export function IconUsers(props: IconProps) {
  return <Base {...props}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6" /></Base>;
}
