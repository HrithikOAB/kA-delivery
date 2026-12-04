/**
 * Road route between two points from Google (Routes API via our backend, so
 * the server key never ships in the app).
 *
 * Only Google routes are drawn. If Google can't answer (Routes API not
 * enabled, quota, offline) the result is a dashed straight line marked
 * `source: 'straight'` — never a route from another provider passed off as
 * Google. A new route is fetched only when the rider has moved more than
 * REFETCH_METERS or the destination changes, to keep Routes API usage low.
 */
import { useEffect, useRef, useState } from 'react';
import { api } from '@/api/client';
import type { DirectionsResult } from '@/hooks/directions.types';
import { distanceMeters, interpolateRoute, type LatLng } from '@/lib/map-route';

export type { DirectionsResult } from '@/hooks/directions.types';

const REFETCH_METERS = 50;
const IDLE: DirectionsResult = { route: [], distanceKm: null, durationMinutes: null, source: 'idle' };

function straight(origin: LatLng, destination: LatLng): LatLng[] {
  return [origin, ...interpolateRoute(origin, destination, 8), destination];
}

export function useDirectionsRoute(
  origin: LatLng | null,
  destination: LatLng | null,
  enabled = true,
): DirectionsResult {
  const [result, setResult] = useState<DirectionsResult>(IDLE);
  const fetchedFor = useRef<{ origin: LatLng; destination: LatLng } | null>(null);

  const oLat = origin?.lat;
  const oLng = origin?.lng;
  const dLat = destination?.lat;
  const dLng = destination?.lng;

  useEffect(() => {
    if (!enabled || oLat == null || oLng == null || dLat == null || dLng == null) return;
    const o = { lat: oLat, lng: oLng };
    const d = { lat: dLat, lng: dLng };
    const prev = fetchedFor.current;
    if (
      prev &&
      distanceMeters(prev.destination, d) < 1 &&
      distanceMeters(prev.origin, o) < REFETCH_METERS
    ) {
      return; // still on the same route — reuse it
    }
    fetchedFor.current = { origin: o, destination: d };

    let cancelled = false;
    void (async () => {
      try {
        const res = await api.directions(o.lat, o.lng, d.lat, d.lng);
        if (cancelled) return;
        const isGoogle = res.source === 'google' && res.points.length > 1;
        setResult({
          route: isGoogle ? res.points : straight(o, d),
          distanceKm: isGoogle && res.distance_meters != null ? res.distance_meters / 1000 : null,
          durationMinutes: isGoogle && res.duration_seconds != null ? Math.round(res.duration_seconds / 60) : null,
          source: isGoogle ? 'google' : 'straight',
        });
      } catch {
        if (cancelled) return;
        fetchedFor.current = null; // retry on the next position update
        setResult({ route: straight(o, d), distanceKm: null, durationMinutes: null, source: 'straight' });
      }
    })();
    return () => { cancelled = true; };
  }, [enabled, oLat, oLng, dLat, dLng]);

  if (!enabled || origin == null || destination == null) return IDLE;
  return result;
}
