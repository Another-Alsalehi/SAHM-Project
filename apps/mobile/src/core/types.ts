/** Shared, framework-free types. Nothing in src/core may import React Native or Expo. */
export const HAZARDS = ["medical", "flood", "storm", "landslide", "fire", "other"] as const;
export type HazardType = (typeof HAZARDS)[number];

export const MAX_DESCRIPTION = 240;

export type DeliveryState = "queued" | "sent" | "rejected";
export type ServerStatus = "new" | "acknowledged" | "dispatched" | "resolved";
export type LocationSource = "gps" | "manual";

export interface LocalReport {
  /** UUID generated on the phone. Also the idempotency key the server de-duplicates on. */
  id: string;
  hazardType: HazardType;
  /** null = no GPS fix at the time of the report. Never a default/fake coordinate. */
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  /** "gps" for a live or last-known reading; "manual" for a map pick. Default gps. */
  locationSource: LocationSource;
  /** null = the phone could not read the battery. Never 0. */
  battery: number | null;
  description: string | null;
  createdAt: string; // ISO — moment the citizen pressed send
  delivery: DeliveryState;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: number | null; // epoch ms
  sentAt: string | null;
  receivedAt: string | null; // server receipt time (from the ack)
  serverStatus: ServerStatus | null;
}

export interface ReportDraft {
  hazardType: HazardType;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  locationSource?: LocationSource;
  battery: number | null;
  description: string | null;
}
