/** Keeps rider GPS flowing to ops while the partner app is open and online. */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/api/client';
import { useAuth } from '@/auth/auth-context';
import { config } from '@/config';
import {
  lastBackgroundPost,
  startRiderBackgroundLocation,
  stopRiderBackgroundLocation,
  type BackgroundPostResult,
} from '@/lib/background-location';
import { useRiderLocationBroadcast, type LocationStatus } from '@/lib/rider-location';

interface RiderLocationContextValue {
  status: LocationStatus;
  lastError: string | null;
}

const RiderLocationContext = createContext<RiderLocationContextValue>({
  status: 'idle',
  lastError: null,
});

export function useRiderLocationStatus() {
  return useContext(RiderLocationContext);
}

export function RiderLiveLocation({ children }: { children?: ReactNode }) {
  const { token, isApproved } = useAuth();
  const [online, setOnline] = useState(false);
  // True once background updates are actually running, so we don't also post
  // from the foreground interval (avoids double-posting every tick).
  const [backgroundActive, setBackgroundActive] = useState(false);
  const [bgLast, setBgLast] = useState<BackgroundPostResult | null>(null);
  const isOnline = !!token && isApproved && online;

  useEffect(() => {
    if (!token || !isApproved) return;

    let cancelled = false;
    const refresh = async () => {
      try {
        const me = await api.me();
        if (!cancelled) setOnline(me.rider_profile?.is_online ?? false);
      } catch (err) {
        // Only a real auth failure means "not online". A network blip must
        // not stop background tracking — keep the last known state.
        if (!cancelled && err instanceof ApiError && err.status === 401) setOnline(false);
      }
      if (!cancelled) setBgLast(await lastBackgroundPost());
    };

    void refresh();
    const timer = setInterval(refresh, config.locationIntervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, isApproved]);

  // Start/stop battery-friendly background tracking as the partner goes on/offline.
  useEffect(() => {
    let cancelled = false;
    if (isOnline) {
      void startRiderBackgroundLocation().then((ok) => {
        if (!cancelled) setBackgroundActive(ok);
      });
    } else {
      void stopRiderBackgroundLocation();
    }
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  // Foreground broadcaster runs only when the background service isn't handling
  // it — i.e. web, Expo Go, or when the "Always" permission was denied.
  const bgActive = isOnline && backgroundActive;
  const fg = useRiderLocationBroadcast(isOnline && !bgActive);
  const bg = backgroundStatus(bgActive, bgLast);
  const status = bgActive ? bg.status : fg.status;
  const lastError = bgActive ? bg.lastError : fg.lastError;
  const value = useMemo(() => ({ status, lastError }), [status, lastError]);

  return (
    <RiderLocationContext.Provider value={value}>
      {children}
    </RiderLocationContext.Provider>
  );
}

/** Status of the background task from its latest recorded post. */
function backgroundStatus(
  active: boolean,
  last: BackgroundPostResult | null,
): { status: LocationStatus; lastError: string | null } {
  if (!active) return { status: 'idle', lastError: null };
  // No post recorded in the last 2 minutes: still waiting for the first fix.
  if (!last || Date.now() - last.at > 120_000) return { status: 'requesting', lastError: null };
  return last.ok ? { status: 'tracking', lastError: null } : { status: 'error', lastError: last.error ?? 'Location update failed' };
}
