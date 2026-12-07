const appJson = require('./app.json');

/** Expo config — injects Google Maps API key for native react-native-maps builds. */

module.exports = () => {
  const mapApiKey = (process.env.EXPO_PUBLIC_MAP_API_KEY ?? '').trim();

  const profile = process.env.EAS_BUILD_PROFILE;
  const isReleaseBuild = profile === 'production' || profile === 'preview';
  // A release build must talk to the real backend, never a localhost default.
  if (isReleaseBuild && !(process.env.EXPO_PUBLIC_API_URL ?? '').startsWith('https://')) {
    throw new Error('EXPO_PUBLIC_API_URL must be set to the https:// backend URL for release builds.');
  }

  // The app uses Google Maps only. A build without the key shows no map, so
  // refuse to make a production/preview build without it and warn locally.
  if (!mapApiKey) {
    const msg =
      'EXPO_PUBLIC_MAP_API_KEY is not set: Google Maps will not show in this build. ' +
      'Add it to mobile/.env (local builds) or `eas env:create` (EAS builds).';
    if (isReleaseBuild) throw new Error(msg);
    console.warn(`\n⚠️  ${msg}\n`);
  }

  return {
    ...appJson,

    expo: {
      ...appJson.expo,

      owner: 'hrithik7378',

      plugins: [
        ...(appJson.expo.plugins ?? []),
        [
          'react-native-maps',
          {
            androidGoogleMapsApiKey: mapApiKey,
            iosGoogleMapsApiKey: mapApiKey,
          },
        ],
        [
          'expo-image-picker',
          {
            cameraPermission:
              'Khana Delivery uses your camera to take a proof-of-delivery photo at the doorstep.',
            photosPermission:
              'Khana Delivery uses your photos to attach a proof-of-delivery image.',
          },
        ],
        [
          'expo-location',
          {
            locationWhenInUsePermission:
              'Khana Delivery uses your location to show your position on the delivery map and share live tracking with the customer while you are on a trip.',
            locationAlwaysAndWhenInUsePermission:
              'Khana Delivery shares your live location with ops and customers every few seconds while you are online — including when the app is in the background — so deliveries can be tracked in real time.',
            isIosBackgroundLocationEnabled: true,
            isAndroidBackgroundLocationEnabled: true,
            isAndroidForegroundServiceEnabled: true,
          },
        ],
      ],

      extra: {
        ...(appJson.expo.extra ?? {}),
        eas: {
          ...(appJson.expo.extra?.eas ?? {}),
          projectId: '5f6a61b8-5400-4fca-870b-c80940426f80',
        },
      },

      android: {
        ...appJson.expo.android,
        package: 'com.digimess.rider',
        config: {
          ...(appJson.expo.android?.config ?? {}),
          googleMaps: { apiKey: mapApiKey },
        },
      },

      ios: {
        ...appJson.expo.ios,
        bundleIdentifier: 'com.digimess.rider',
        config: {
          ...(appJson.expo.ios?.config ?? {}),
          googleMapsApiKey: mapApiKey,
        },
      },
    },
  };
};
