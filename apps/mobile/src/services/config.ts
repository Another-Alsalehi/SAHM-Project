import Constants from "expo-constants";

/**
 * API base URL. Set EXPO_PUBLIC_API_URL (see .env.example). In production this MUST be https://.
 * There is deliberately no silent "demo mode": with a wrong URL reports simply stay queued on the phone.
 */
export const API_URL: string =
  (process.env.EXPO_PUBLIC_API_URL as string | undefined)?.trim() || "http://localhost:3001";

export const EMERGENCY_NUMBER = "9999";
export const APP_VERSION: string = Constants.expoConfig?.version ?? "1.0.0";
export const IS_SECURE_URL = API_URL.startsWith("https://");
