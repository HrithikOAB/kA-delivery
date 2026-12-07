/** Runtime config from VITE_* env (inlined at build time). No secrets here. */
const center = (import.meta.env.VITE_MAP_CENTER ?? '18.5204,73.8567')
  .split(',')
  .map(Number);

const googleMapsKey = (import.meta.env.VITE_GOOGLE_MAPS_KEY ?? '').trim();

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  apiUrl: import.meta.env.VITE_API_URL ?? 'http://localhost:8000',
  /** Poll interval for live rider markers on the ops map (ms). */
  liveTrackingPollMs: num(import.meta.env.VITE_LIVE_TRACKING_POLL_MS, 5000),
  /** Live fleet map: reload every partner's location this often (seconds). */
  fleetRefreshSeconds: Math.max(10, num(import.meta.env.VITE_FLEET_REFRESH_SECONDS, 120)),
  mapCenter: [Number.isFinite(center[0]) ? center[0] : 18.5204, Number.isFinite(center[1]) ? center[1] : 73.8567] as [number, number],
  mapZoom: Number(import.meta.env.VITE_MAP_ZOOM ?? 12),
  googleMapsKey,
};

export const hasGoogleMaps = googleMapsKey.length > 0;
