/**
 * Road routes for admin maps from the Google Maps **Directions API**
 * (google.maps.DirectionsService, using the admin's browser key — the
 * Directions API must be enabled for VITE_GOOGLE_MAPS_KEY).
 *
 * - Multi-stop: one request per partner (origin → waypoints → destination), so
 *   a partner with a pickup and several drops costs one call, not one per leg.
 * - Traffic-aware ETAs (duration_in_traffic) for each leg.
 * - Results are cached briefly to keep API usage down while the map refreshes.
 * - If the browser Directions call fails, falls back to the backend's Google
 *   Routes API proxy; if both fail, callers draw a dashed straight line.
 */
import { api } from '@/api/client';

export interface LatLngLiteral {
  lat: number;
  lng: number;
}

export interface RouteLeg {
  distanceMeters: number | null;
  durationSeconds: number | null;
  /** e.g. "12 mins" as Google formats it. */
  durationText: string | null;
  distanceText: string | null;
}

/** A stop is coordinates, or an address Google will geocode while routing. */
export type Stop = LatLngLiteral | string;

export interface MultiStopRoute {
  path: LatLngLiteral[];
  legs: RouteLeg[];
  /** Where Google placed each stop (useful when a stop was an address). */
  stopPoints: LatLngLiteral[];
  source: 'google_directions' | 'google_routes';
}

/** Back-compat single-leg shape used by the order page. */
export interface RoadRoute {
  /** [lat, lng] tuples following the road. */
  points: [number, number][];
  distanceMeters: number | null;
  durationSeconds: number | null;
}

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: MultiStopRoute | null }>();

function keyFor(stops: Stop[]) {
  // ~10 m precision: tiny GPS jitter does not trigger a new request.
  return stops.map((p) => (typeof p === 'string' ? p.trim().toLowerCase() : `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)).join('|');
}

/** Wait until the Maps JS API (loaded by the map component) is ready. */
async function waitForGoogle(timeoutMs = 10_000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (typeof google !== 'undefined' && google.maps?.DirectionsService) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function viaDirectionsService(stops: Stop[]): Promise<MultiStopRoute | null> {
  if (!(await waitForGoogle())) return null;
  const service = new google.maps.DirectionsService();
  const origin = stops[0];
  const destination = stops[stops.length - 1];
  const waypoints = stops.slice(1, -1).map((location) => ({ location, stopover: true }));
  try {
    const res = await service.route({
      origin,
      destination,
      waypoints,
      optimizeWaypoints: false, // keep the dispatch order (pickup first, then drops)
      travelMode: google.maps.TravelMode.DRIVING,
      drivingOptions: { departureTime: new Date(), trafficModel: google.maps.TrafficModel.BEST_GUESS },
      region: 'in',
    });
    const route = res.routes[0];
    if (!route) return null;
    // Detailed path from every step (follows the road closely), not the
    // simplified overview polyline.
    const path: LatLngLiteral[] = [];
    for (const leg of route.legs) {
      for (const step of leg.steps) {
        for (const p of step.path) path.push({ lat: p.lat(), lng: p.lng() });
      }
    }
    const legs: RouteLeg[] = route.legs.map((leg) => {
      const dur = leg.duration_in_traffic ?? leg.duration;
      return {
        distanceMeters: leg.distance?.value ?? null,
        durationSeconds: dur?.value ?? null,
        durationText: dur?.text ?? null,
        distanceText: leg.distance?.text ?? null,
      };
    });
    const stopPoints: LatLngLiteral[] = route.legs.length
      ? [
          { lat: route.legs[0].start_location.lat(), lng: route.legs[0].start_location.lng() },
          ...route.legs.map((l) => ({ lat: l.end_location.lat(), lng: l.end_location.lng() })),
        ]
      : [];
    return {
      path: path.length > 1 ? path : route.overview_path.map((p) => ({ lat: p.lat(), lng: p.lng() })),
      legs,
      stopPoints,
      source: 'google_directions',
    };
  } catch (err) {
    console.warn('Google Directions request failed', err);
    return null;
  }
}

async function viaBackendRoutes(input: Stop[]): Promise<MultiStopRoute | null> {
  // The backend proxy needs coordinates for every stop.
  if (input.some((p) => typeof p === 'string')) return null;
  const stops = input as LatLngLiteral[];
  const legs: RouteLeg[] = [];
  const path: LatLngLiteral[] = [];
  for (let i = 1; i < stops.length; i++) {
    try {
      const res = await api.directions(stops[i - 1], stops[i]);
      if (res.source !== 'google' || res.points.length < 2) return null;
      path.push(...(path.length ? res.points.slice(1) : res.points));
      legs.push({
        distanceMeters: res.distance_meters,
        durationSeconds: res.duration_seconds,
        durationText: res.duration_seconds != null ? `${Math.round(res.duration_seconds / 60)} mins` : null,
        distanceText: res.distance_meters != null ? `${(res.distance_meters / 1000).toFixed(1)} km` : null,
      });
    } catch {
      return null;
    }
  }
  return { path, legs, stopPoints: stops, source: 'google_routes' };
}

/** Google road route through all stops in order (2–25 points). */
export async function fetchMultiStopRoute(stops: Stop[]): Promise<MultiStopRoute | null> {
  if (stops.length < 2) return null;
  const key = keyFor(stops);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = (await viaDirectionsService(stops.slice(0, 25))) ?? (await viaBackendRoutes(stops.slice(0, 25)));
  cache.set(key, { at: Date.now(), value });
  return value;
}

export async function fetchRoadRoute(
  origin: LatLngLiteral,
  destination: LatLngLiteral,
  signal?: AbortSignal,
): Promise<RoadRoute | null> {
  const res = await fetchMultiStopRoute([origin, destination]);
  if (!res || signal?.aborted) return null;
  return {
    points: res.path.map((p) => [p.lat, p.lng] as [number, number]),
    distanceMeters: res.legs[0]?.distanceMeters ?? null,
    durationSeconds: res.legs[0]?.durationSeconds ?? null,
  };
}
