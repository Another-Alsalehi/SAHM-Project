import type { Key } from "../i18n/dictionary";

/**
 * Confirm-screen GPS timeout copy. Online keeps the map-picker hint;
 * offline does not, because the map cannot load without internet.
 */
export function confirmUnavailableKey(online: boolean): Key {
  return online ? "confirm.unavailable" : "confirm.unavailableOffline";
}
