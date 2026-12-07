/**
 * Public runtime configuration. Values come from EXPO_PUBLIC_* env vars, which
 * Expo inlines at build time. Backend secrets are never present here.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Sent on every API request. The backend serves app builds released before
 * the salary model (which send no such header) a compatibility response shape.
 */
export const APP_BUILD_HEADERS: Record<string, string> = {
  'X-App-Build': String(Constants.expoConfig?.version ?? '1'),
};

export const config = {
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8001',
  wsUrl: process.env.EXPO_PUBLIC_WS_URL ?? 'ws://localhost:8001',
  mapProvider: process.env.EXPO_PUBLIC_MAP_PROVIDER ?? 'none',
  mapApiKey: process.env.EXPO_PUBLIC_MAP_API_KEY ?? '',
  locationIntervalMs: num(process.env.EXPO_PUBLIC_LOCATION_INTERVAL_MS, 5000),
  wsReconnectBaseMs: 1000,
  wsReconnectMaxMs: 15000,
};

/** Whether map API credentials are configured. */
/** Google Maps is the only map provider; it needs the key in this build. */
export const hasMapCredentials = config.mapApiKey.trim().length > 0;

const isExpoGo = Constants.appOwnership === 'expo';

/**
 * Google provider on native needs the Maps SDK key baked into a custom build
 * (EAS env EXPO_PUBLIC_MAP_API_KEY). Without it Android renders a blank grid.
 */
export const useNativeGoogleMaps = hasMapCredentials && Platform.OS !== 'web' && !isExpoGo;

/** Native Google map renders only when the key is in this build. */
export const useNativeMap = Platform.OS !== 'web' && hasMapCredentials;

/** Interactive map: Google JS on web (needs key); native map per useNativeMap. */
export const useInteractiveMap = Platform.OS === 'web' ? hasMapCredentials : useNativeMap;

if (__DEV__ && !hasMapCredentials) {
  // Surfaces the most common "maps not working" cause in dev builds.
  console.warn(
    'EXPO_PUBLIC_MAP_API_KEY is not set for this build: Google Maps is disabled. ' +
      'Add it to mobile/.env (local builds) or EAS env (cloud builds).',
  );
}
