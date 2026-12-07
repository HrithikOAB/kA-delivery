/**
 * Persistent partner session (no React — also used by the background GPS task).
 *
 * The partner stays signed in until they log out or the app is uninstalled:
 * a short-lived access token is renewed with a long-lived refresh token
 * whenever the API answers 401. Only an explicit server rejection of the
 * refresh token (logout elsewhere, suspension) ends the session — network
 * errors never do.
 *
 * Tokens live in the OS keystore (expo-secure-store) on iOS/Android and in
 * local storage on web. The headless background-location task reads the same
 * store, so it always posts with the current token.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { APP_BUILD_HEADERS, config } from '@/config';
import { safeGetItem, safeRemoveItem, safeSetItem } from '@/lib/safe-storage';

const ACCESS_KEY = 'digimess.session.access';
const REFRESH_KEY = 'digimess.session.refresh';
/** Pre-session app versions stored the access token here (AsyncStorage). */
const LEGACY_TOKEN_KEY = 'digimess.token';

const useSecureStore = Platform.OS !== 'web';

async function readKey(key: string): Promise<string | null> {
  if (useSecureStore) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      return null;
    }
  }
  return safeGetItem(key);
}

async function writeKey(key: string, value: string): Promise<void> {
  if (useSecureStore) {
    try {
      await SecureStore.setItemAsync(key, value);
      return;
    } catch {
      // fall through to safe storage (e.g. keystore unavailable)
    }
  }
  await safeSetItem(key, value);
}

async function deleteKey(key: string): Promise<void> {
  if (useSecureStore) {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // ignore
    }
  }
  await safeRemoveItem(key);
}

let cachedAccess: string | null = null;

export async function getAccessToken(): Promise<string | null> {
  if (cachedAccess) return cachedAccess;
  cachedAccess = (await readKey(ACCESS_KEY)) ?? (await safeGetItem(ACCESS_KEY));
  if (!cachedAccess) {
    // One-time migration from the old AsyncStorage key.
    const legacy = await safeGetItem(LEGACY_TOKEN_KEY);
    if (legacy) {
      await writeKey(ACCESS_KEY, legacy);
      await safeRemoveItem(LEGACY_TOKEN_KEY);
      cachedAccess = legacy;
    }
  }
  return cachedAccess;
}

export async function getRefreshToken(): Promise<string | null> {
  return (await readKey(REFRESH_KEY)) ?? (await safeGetItem(REFRESH_KEY));
}

export async function saveSession(access: string, refresh?: string | null): Promise<void> {
  cachedAccess = access;
  await writeKey(ACCESS_KEY, access);
  if (refresh) await writeKey(REFRESH_KEY, refresh);
}

export async function clearSession(): Promise<void> {
  cachedAccess = null;
  await Promise.all([deleteKey(ACCESS_KEY), deleteKey(REFRESH_KEY), safeRemoveItem(LEGACY_TOKEN_KEY)]);
}

// --- Session-expired notification (UI logs out) ---------------------------

type Listener = () => void;
const listeners = new Set<Listener>();

export function onSessionExpired(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Thrown when the server rejected the refresh token: the partner must sign in again. */
export class SessionExpiredError extends Error {
  constructor(message = 'Session expired. Please sign in again.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

let inFlight: Promise<string> | null = null;

/**
 * Get a new access token with the refresh token. Concurrent callers share one
 * request. Resolves with the new token; rejects with SessionExpiredError when
 * the server says the session is over (session is cleared + listeners told),
 * or with a plain Error on network problems (session kept).
 */
export function refreshAccessToken(): Promise<string> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const refresh = await getRefreshToken();
    if (!refresh) {
      await expire();
      throw new SessionExpiredError();
    }
    let resp: Response;
    try {
      resp = await fetch(`${config.apiUrl}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { ...APP_BUILD_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refresh }),
      });
    } catch {
      throw new Error('Network error while renewing session');
    }
    if (resp.status === 401 || resp.status === 403) {
      let detail: string | undefined;
      try {
        detail = ((await resp.json()) as { detail?: string })?.detail;
      } catch {
        // ignore
      }
      await expire();
      throw new SessionExpiredError(detail);
    }
    if (!resp.ok) throw new Error(`Could not renew session (${resp.status})`);
    const data = (await resp.json()) as { access_token: string; refresh_token?: string | null };
    await saveSession(data.access_token, data.refresh_token ?? refresh);
    return data.access_token;
  })();
  inFlight.finally(() => { inFlight = null; }).catch(() => undefined);
  return inFlight;
}

async function expire() {
  await clearSession();
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      // ignore listener errors
    }
  });
}
