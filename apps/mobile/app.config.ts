import type { ExpoConfig } from "expo/config";

/** Development on a LAN needs plain http. Never set this for a production build. */
const allowCleartext = process.env.SAHM_ALLOW_CLEARTEXT === "true";

/**
 * A developer's local .env is enough to turn cleartext back on, because Expo
 * loads .env for every build and only an explicitly-set environment variable
 * overrides it. eas.json pins SAHM_ALLOW_CLEARTEXT=false on the production
 * profile, but a local release build has no such guard — so fail the build
 * rather than quietly shipping an app that will talk plain HTTP.
 */
const isProductionBuild =
  process.env.EAS_BUILD_PROFILE === "production" || process.env.NODE_ENV === "production";
if (allowCleartext && isProductionBuild) {
  throw new Error(
    "SAHM_ALLOW_CLEARTEXT=true in a production build. Unset it (check apps/mobile/.env) — " +
      "production traffic must use https.",
  );
}

function packagerOrigin(): string | undefined {
  const proxy = process.env.EXPO_PACKAGER_PROXY_URL?.trim().replace(/\/$/, "");
  if (proxy) return proxy.replace(/^https:/, "http:");
  const host = process.env.REACT_NATIVE_PACKAGER_HOSTNAME?.trim();
  if (!host) return undefined;
  return host.startsWith("http") ? host.replace(/^https:/, "http:") : `http://${host}`;
}

const splashImageUrl = packagerOrigin() ? `${packagerOrigin()}/assets/assets/splash.png` : undefined;
const splash = {
  image: "./assets/splash.png",
  resizeMode: "contain" as const,
  backgroundColor: "#FFFFFF",
  ...(splashImageUrl ? { imageUrl: splashImageUrl } : {}),
};

const config = {
  name: "سهم SAHM",
  slug: "sahm",
  scheme: "sahm",
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  // Legacy key: Expo Go reads this from the manifest while the bundle downloads.
  splash,
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: "om.edu.squ.sahm",
    supportsTablet: false,
    splash,
    infoPlist: {
      // Only for local development; production must be https.
      ...(allowCleartext ? { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } } : {}),
    },
  },
  android: {
    package: "om.edu.squ.sahm",
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#C8325A",
    },
    splash,
  },
  /** Annotate / browser preview only — production stays Expo native. */
  web: {
    bundler: "metro",
    output: "single",
    splash,
  },
  plugins: [
    "expo-router",
    ["expo-splash-screen", splash],
    // Arabic first: lets the OS mirror the layout when the app is switched to RTL.
    ["expo-localization", { supportsRtl: true }],
    [
      "expo-location",
      {
        locationWhenInUsePermission: "SAHM uses your location to tell responders where you are. / يستخدم سهم موقعك ليعرف المستجيبون مكانك.",
      },
    ],
    // Encrypted local queue (SQLCipher). Needs a development/production build; Expo Go has plain SQLite.
    ["expo-sqlite", { useSQLCipher: true }],
    "expo-secure-store",
    ["expo-build-properties", { android: { usesCleartextTraffic: allowCleartext } }],
  ],
  experiments: { typedRoutes: false },
};

export default config as ExpoConfig;
