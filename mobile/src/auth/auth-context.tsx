/**
 * Rider authentication state.
 *
 * Sessions are persistent: tokens live in the secure session store
 * (src/lib/session.ts) and the API client renews the access token on 401.
 * The partner is signed out only when they tap Log out or the server rejects
 * the session (suspension) — never because of a network error or a slow start.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { api, ApiError, setAuthToken } from '@/api/client';
import type { ApprovalStatus, Role, Token } from '@/api/types';
import { safeGetItem, safeRemoveItem, safeSetItem } from '@/lib/safe-storage';
import { clearSession, getAccessToken, getRefreshToken, onSessionExpired, saveSession } from '@/lib/session';

const ROLE_KEY = 'digimess.role';
const ROLES_KEY = 'digimess.roles';
/** Last known approval status, so an offline start doesn't bounce to Documents. */
const APPROVAL_KEY = 'digimess.approval';

interface AuthState {
  token: string | null;
  role: Role | null;
  roles: Role[];
  loading: boolean;
  approvalStatus: ApprovalStatus | null;
  approvalLoading: boolean;
}

interface AuthContextValue extends AuthState {
  isApproved: boolean;
  refreshSession: () => Promise<void>;
  loginRiderOtp: (phone: string, code: string) => Promise<void>;
  registerRider: (body: {
    email: string;
    password: string;
    full_name: string;
    phone?: string;
    emergency_contact?: string;
    vehicle_type: string;
    vehicle_number: string;
    license_number: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

type RegisterRiderBody = Parameters<typeof api.registerRider>[0];

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    token: null,
    role: null,
    roles: [],
    loading: true,
    approvalStatus: null,
    approvalLoading: false,
  });

  const signedOut = useCallback(async () => {
    setAuthToken(null);
    await Promise.all([
      clearSession(),
      safeRemoveItem(ROLE_KEY),
      safeRemoveItem(ROLES_KEY),
      safeRemoveItem(APPROVAL_KEY),
    ]);
    setState({ token: null, role: null, roles: [], loading: false, approvalStatus: null, approvalLoading: false });
  }, []);

  // The server ended the session (logout elsewhere / suspension).
  useEffect(() => onSessionExpired(() => { void signedOut(); }), [signedOut]);

  // Restore the saved session on launch.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [token, refresh, role, rolesRaw, approval] = await Promise.all([
          getAccessToken(),
          getRefreshToken(),
          safeGetItem(ROLE_KEY),
          safeGetItem(ROLES_KEY),
          safeGetItem(APPROVAL_KEY),
        ]);
        if (cancelled) return;
        if (token) setAuthToken(token);
        setState({
          token: token ?? null,
          // Older installs saved the role separately; a token means a rider session.
          role: token ? (role === 'rider' || !role ? 'rider' : null) : null,
          roles: rolesRaw ? (JSON.parse(rolesRaw) as Role[]).filter((r) => r === 'rider') : token ? ['rider'] : [],
          loading: false,
          approvalStatus: (approval as ApprovalStatus | null) ?? null,
          approvalLoading: !!token,
        });
        // Sign-in from an app version without refresh tokens: upgrade it so
        // the partner is never logged out when the access token expires.
        if (token && !refresh) {
          try {
            const t = await api.startSession();
            await saveSession(t.access_token, t.refresh_token);
            setAuthToken(t.access_token);
          } catch {
            // Offline: try again next launch.
          }
        }
      } catch {
        if (!cancelled) {
          setState({ token: null, role: null, roles: [], loading: false, approvalStatus: null, approvalLoading: false });
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const refreshSession = useCallback(async (tokenOverride?: string | null) => {
    const activeToken = tokenOverride ?? state.token;
    if (!activeToken) {
      setState((s) => ({ ...s, approvalStatus: null, approvalLoading: false }));
      return;
    }
    setState((s) => ({ ...s, approvalLoading: true }));
    try {
      const me = await api.me();
      const approval = me.rider_profile?.approval_status ?? null;
      if (approval) await safeSetItem(APPROVAL_KEY, approval);
      setState((s) => ({ ...s, approvalStatus: approval, approvalLoading: false }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // The client already tried to renew; the server ended this session.
        await signedOut();
        return;
      }
      // Network problem / server hiccup: stay signed in with the cached status.
      setState((s) => ({ ...s, approvalLoading: false }));
    }
  }, [state.token, signedOut]);

  // Approval check once a rider session is restored or created.
  const needsApproval = !!state.token && state.role === 'rider' && state.approvalLoading;
  useEffect(() => {
    if (!needsApproval || !state.token) return;
    let cancelled = false;
    const token = state.token;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await refreshSession(token);
    })();
    return () => { cancelled = true; };
  }, [needsApproval, state.token, refreshSession]);

  const persist = useCallback(async (t: Token) => {
    setAuthToken(t.access_token);
    await Promise.all([
      saveSession(t.access_token, t.refresh_token),
      safeSetItem(ROLE_KEY, t.role),
      safeSetItem(ROLES_KEY, JSON.stringify(t.roles)),
    ]);
    setState({
      token: t.access_token,
      role: t.role,
      roles: t.roles,
      loading: false,
      approvalStatus: null,
      approvalLoading: true,
    });
  }, []);

  const loginRiderOtp = useCallback(
    async (phone: string, code: string) => {
      const token = await api.verifyRiderOtp(phone, code);
      await persist(token);
    },
    [persist]
  );

  const registerRider = useCallback(
    async (body: RegisterRiderBody) => {
      const token = await api.registerRider(body);
      await persist(token);
    },
    [persist]
  );

  const logout = useCallback(async () => {
    const refresh = await getRefreshToken();
    if (refresh) {
      // End the session on the server too (best effort; offline is fine).
      await api.logout(refresh).catch(() => undefined);
    }
    await signedOut();
  }, [signedOut]);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      isApproved: state.approvalStatus === 'approved',
      refreshSession,
      loginRiderOtp,
      registerRider,
      logout,
    }),
    [state, refreshSession, loginRiderOtp, registerRider, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
