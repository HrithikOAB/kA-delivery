/**
 * Battery-friendly background location for the rider app.
 *
 * While the partner is online we keep GPS flowing to ops even when the app is
 * minimized or the screen is locked, using expo-location background updates
 * (Android foreground service + iOS background location). Updates are throttled
 * by time AND distance so a stationary rider posts far less often than a moving
 * one — the "battery-friendly" trade-off (not strictly every 5s when idle).
 *
 * The TaskManager task runs in a headless JS context that does NOT share the
 * in-memory `api` client / auth state, so it reads the token from the shared
 * session store (src/lib/session.ts), renews it on 401, and posts with a plain
 * fetch. Each attempt's outcome is saved so the app can show the real status.
 *
 * Requires a custom dev/prod build — background tasks do not run in Expo Go.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { APP_BUILD_HEADERS, config } from '@/config';
import { safeGetItem, safeSetItem } from '@/lib/safe-storage';
import { getAccessToken, refreshAccessToken } from '@/lib/session';

export const RIDER_LOCATION_TASK = 'rider-location-updates';

/** Outcome of the latest background post, read by the app to show GPS status. */
const LAST_POST_KEY = 'digimess.bgLocation.last';

export interface BackgroundPostResult {
  at: number; // epoch ms of the attempt
  ok: boolean;
  error?: string;
}

async function recordResult(result: BackgroundPostResult) {
  await safeSetItem(LAST_POST_KEY, JSON.stringify(result));
}

export async function lastBackgroundPost(): Promise<BackgroundPostResult | null> {
  const raw = await safeGetItem(LAST_POST_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as BackgroundPostResult;
  } catch {
    return null;
  }
}

async function send(loc: Location.LocationObject, token: string): Promise<Response> {
  return fetch(`${config.apiUrl}/api/v1/rider/location`, {
    method: 'POST',
    headers: {
      ...APP_BUILD_HEADERS,
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      lat: loc.coords.latitude,
      lng: loc.coords.longitude,
      accuracy: loc.coords.accuracy ?? undefined,
      heading: loc.coords.heading ?? undefined,
      speed: loc.coords.speed ?? undefined,
      client_timestamp: new Date(loc.timestamp).toISOString(),
    }),
  });
}

async function postFix(loc: Location.LocationObject): Promise<void> {
  let token = await getAccessToken();
  if (!token) {
    await recordResult({ at: Date.now(), ok: false, error: 'Not signed in' });
    return;
  }
  try {
    let resp = await send(loc, token);
    if (resp.status === 401) {
      // Access token expired while the app was in the background: renew it.
      token = await refreshAccessToken();
      resp = await send(loc, token);
    }
    if (resp.ok) {
      await recordResult({ at: Date.now(), ok: true });
    } else {
      let detail = `Location rejected (${resp.status})`;
      try {
        detail = ((await resp.json()) as { detail?: string }).detail ?? detail;
      } catch {
        // ignore
      }
      await recordResult({ at: Date.now(), ok: false, error: detail });
    }
  } catch (err) {
    // Network blip or session ended — the next fix retries.
    await recordResult({ at: Date.now(), ok: false, error: err instanceof Error ? err.message : 'Network error' });
  }
}

// Registered at module load (imported from the root layout) so the OS can
// relaunch the task headless. Only the most recent fix in a batch is posted.
TaskManager.defineTask(RIDER_LOCATION_TASK, async ({ data, error }) => {
  if (error) return;
  const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
  const latest = locations?.[locations.length - 1];
  if (latest) await postFix(latest);
});

/**
 * Begin background tracking. Returns true when background updates are running,
 * false when unavailable (Expo Go, permission denied) so the caller can fall
 * back to the foreground broadcaster.
 */
export async function startRiderBackgroundLocation(): Promise<boolean> {
  try {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') return false;

    const bg = await Location.requestBackgroundPermissionsAsync();
    if (bg.status !== 'granted') return false;

    const alreadyRunning = await Location.hasStartedLocationUpdatesAsync(RIDER_LOCATION_TASK).catch(
      () => false,
    );
    if (alreadyRunning) return true;

    await Location.startLocationUpdatesAsync(RIDER_LOCATION_TASK, {
      accuracy: Location.Accuracy.BestForNavigation, // satellite GPS, highest precision
      timeInterval: config.locationIntervalMs, // Android: one fix per interval
      // 0 = keep sending while standing still (e.g. waiting at the kitchen).
      // A distance filter stopped all updates for a stationary partner, so ops
      // lost them and the presence check marked them offline.
      distanceInterval: 0,
      deferredUpdatesInterval: config.locationIntervalMs,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true, // iOS status-bar indicator
      foregroundService: {
        notificationTitle: 'Khana Delivery — Online',
        notificationBody: 'Sharing your live location with ops while you are online.',
        notificationColor: '#5B3DF5',
      },
    });
    return true;
  } catch {
    // Not supported in this runtime (e.g. Expo Go) — caller falls back to foreground.
    return false;
  }
}

export async function stopRiderBackgroundLocation(): Promise<void> {
  try {
    const running = await Location.hasStartedLocationUpdatesAsync(RIDER_LOCATION_TASK).catch(
      () => false,
    );
    if (running) await Location.stopLocationUpdatesAsync(RIDER_LOCATION_TASK);
  } catch {
    // Nothing to stop.
  }
}
