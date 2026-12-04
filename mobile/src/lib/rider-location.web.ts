/**
 * Web rider location broadcaster — posts GPS every configured interval while online.
 */
import { useEffect, useRef, useState } from 'react';

import { api, ApiError } from '@/api/client';
import { config } from '@/config';

export type LocationStatus =
  | 'idle'
  | 'requesting'
  | 'denied'
  | 'tracking'
  | 'error';

function geolocationSupported() {
  return typeof navigator !== 'undefined' && !!navigator.geolocation;
}

export function useRiderLocationBroadcast(active: boolean) {
  const [status, setStatus] = useState<LocationStatus>('idle');
  const [lastError, setLastError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    const stop = () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };

    if (!active) {
      stop();
      return stop;
    }

    if (!geolocationSupported()) return stop;

    let cancelled = false;

    const send = (coords: GeolocationCoordinates) => {
      if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) return;
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      void api.postLocation({
        lat: coords.latitude,
        lng: coords.longitude,
        accuracy: coords.accuracy ?? undefined,
        heading: coords.heading ?? undefined,
        speed: coords.speed ?? undefined,
        client_timestamp: new Date().toISOString(),
      }).then(() => {
        if (!cancelled) {
          setStatus('tracking');
          setLastError(null);
        }
      }).catch((err) => {
        if (!cancelled && err instanceof ApiError) setLastError(err.message);
      }).finally(() => {
        inFlightRef.current = false;
      });
    };

    const tick = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => send(pos.coords),
        (err) => {
          if (cancelled) return;
          if (err.code === err.PERMISSION_DENIED) setStatus('denied');
          else setStatus('error');
          setLastError(err.message || 'Could not read location');
        },
        // High accuracy = the phone's GPS. A fix up to 5 s old is reused so
        // desktop browsers (no GPS) still answer within the timeout.
        { enableHighAccuracy: true, timeout: 27000, maximumAge: 5000 },
      );
    };

    tick();
    timerRef.current = setInterval(tick, config.locationIntervalMs);

    return () => {
      cancelled = true;
      stop();
      // Next activation starts fresh ("requesting" until the first fix).
      setStatus('idle');
      setLastError(null);
    };
  }, [active]);

  if (!active) return { status: 'idle' as LocationStatus, lastError: null };
  if (!geolocationSupported()) {
    return { status: 'error' as LocationStatus, lastError: 'Geolocation is not available in this browser' };
  }
  // Active but no fix/answer yet: we are asking the browser for a position.
  return { status: status === 'idle' ? 'requesting' : status, lastError };
}
