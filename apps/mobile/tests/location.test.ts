import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { confirmUnavailableKey } from "../src/core/confirmCopy";
import {
  CONFIRM_LIVE_ATTEMPTS,
  LAST_KNOWN_MAX_ACCURACY_M,
  LAST_KNOWN_MAX_AGE_MS,
  LEAFLET_VERSION,
  MANUAL_PICK_ACCURACY_M,
  OMAN_DEFAULT_CENTER,
  canSubmitReport,
  classifyLocationState,
  isUsableLastKnown,
  locationSourceOrGps,
  mapCenterForPick,
  manualPickFix,
  nextConfirmLocateAction,
  nextOneTapLocateAction,
  requireCoordinates,
  resolveConfirmLocation,
  resolveOneTapLocation,
  MissingCoordinatesError,
  type LastKnownReading,
} from "../src/core/location";
import { buildReport } from "../src/core/report";
import { toWireBody } from "../src/core/sender";
import { dictionaries } from "../src/i18n/dictionary";
import { rtlFlagsFor } from "../src/state/preferencesLogic";
import { LEAFLET_CSS, LEAFLET_JS } from "../src/vendor/leaflet/assets";

const now = Date.UTC(2026, 0, 1, 12, 0, 0);
const lastKnown = (over: Partial<LastKnownReading> = {}): LastKnownReading => ({
  latitude: 23.6,
  longitude: 58.5,
  accuracyM: 40,
  timestampMs: now - 60_000,
  ...over,
});

describe("classifyLocationState", () => {
  it("permission_denied when not granted, including permanently blocked", () => {
    assert.equal(
      classifyLocationState({ permission: "denied", servicesEnabled: true, hasUsableFix: false }),
      "permission_denied",
    );
    assert.equal(
      classifyLocationState({ permission: "undetermined", servicesEnabled: true, hasUsableFix: true }),
      "permission_denied",
    );
  });
  it("services_off when permission is granted but GPS services are off", () => {
    assert.equal(
      classifyLocationState({ permission: "granted", servicesEnabled: false, hasUsableFix: false }),
      "services_off",
    );
  });
  it("ok when permission and services are fine and a usable fix exists", () => {
    assert.equal(
      classifyLocationState({ permission: "granted", servicesEnabled: true, hasUsableFix: true }),
      "ok",
    );
  });
  it("timeout when permission and services are fine but there is no usable fix", () => {
    assert.equal(
      classifyLocationState({ permission: "granted", servicesEnabled: true, hasUsableFix: false }),
      "timeout",
    );
  });
});

describe("no coordinates means Send disabled / submit refuses", () => {
  it("canSubmitReport is false without a finite lat/lon pair", () => {
    assert.equal(canSubmitReport({ latitude: null, longitude: null }), false);
    assert.equal(canSubmitReport({ latitude: 23.6, longitude: null }), false);
    assert.equal(canSubmitReport({ latitude: 23.6, longitude: 58.5 }), true);
  });
  it("requireCoordinates throws and does not invent a location", () => {
    assert.throws(() => requireCoordinates({ latitude: null, longitude: null }), MissingCoordinatesError);
    assert.doesNotThrow(() => requireCoordinates({ latitude: 23.6, longitude: 58.5 }));
  });
  it("confirm replaces Send with the send-disabled notice until a location exists", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/app/confirm.tsx"), "utf8");
    assert.match(src, /!hasFix && !leaving/);
    assert.match(src, /confirm\.sendDisabled/);
    assert.equal(src.includes('name={!hasFix ? "send-lock" : "send"}'), false);
  });
});

describe("locationSource default", () => {
  it("omitted source is gps; manual is kept", () => {
    assert.equal(locationSourceOrGps(undefined), "gps");
    assert.equal(locationSourceOrGps(null), "gps");
    assert.equal(locationSourceOrGps("gps"), "gps");
    assert.equal(locationSourceOrGps("manual"), "manual");
  });
  it("buildReport and the wire body default locationSource to gps", () => {
    const r = buildReport(
      { hazardType: "flood", latitude: 23.6, longitude: 58.5, accuracyM: 12, battery: 50, description: null },
      { uuid: () => "00000000-0000-4000-8000-000000000001", now: () => new Date("2026-01-01T00:00:00Z") },
    );
    assert.equal(r.locationSource, "gps");
    assert.equal(toWireBody(r, false).locationSource, "gps");
  });
});

describe("retry then last-known order", () => {
  it("confirm screen tries live GPS three times, then last-known, then timeout", () => {
    const steps: string[] = [];
    let liveAttemptsDone = 0;
    let lastKnownTried = false;
    for (let i = 0; i < 6; i++) {
      const action = nextConfirmLocateAction({ liveAttemptsDone, lastKnownTried });
      steps.push(action);
      if (action === "live") liveAttemptsDone += 1;
      else if (action === "last_known") lastKnownTried = true;
      else break;
    }
    assert.deepEqual(steps, ["live", "live", "live", "last_known", "timeout"]);
    assert.equal(CONFIRM_LIVE_ATTEMPTS, 3);
  });
  it("three failed lives then a usable last-known yields that last-known, not a fourth live attempt", () => {
    const result = resolveConfirmLocation({
      liveResults: [null, null, null],
      lastKnown: lastKnown({ accuracyM: 80, timestampMs: now - 2 * 60_000 }),
      nowMs: now,
    });
    assert.equal(result.kind, "ok");
    if (result.kind === "ok") {
      assert.equal(result.fix.origin, "last_known");
      assert.equal(result.fix.accuracyM, 80);
    }
  });
});

describe("one-tap locate order", () => {
  it("tries last-known, then live, then gives up without opening confirm", () => {
    assert.equal(nextOneTapLocateAction({ lastKnownTried: false, liveTried: false }), "last_known");
    assert.equal(nextOneTapLocateAction({ lastKnownTried: true, liveTried: false }), "live");
    assert.equal(nextOneTapLocateAction({ lastKnownTried: true, liveTried: true }), "give_up");
  });
  it("sends last-known when usable, live of any accuracy otherwise, and never invents coordinates", () => {
    const fromLast = resolveOneTapLocation({
      lastKnown: lastKnown({ accuracyM: 40, timestampMs: now - 60_000 }),
      live: null,
      nowMs: now,
    });
    assert.equal(fromLast.kind, "ok");
    if (fromLast.kind === "ok") {
      assert.equal(fromLast.fix.origin, "last_known");
      assert.equal(fromLast.fix.accuracyM, 40);
    }

    const fromLive = resolveOneTapLocation({
      lastKnown: lastKnown({ accuracyM: 300, timestampMs: now - 60_000 }),
      live: { latitude: 23.61, longitude: 58.51, accuracyM: 300 },
      nowMs: now,
    });
    assert.equal(fromLive.kind, "ok");
    if (fromLive.kind === "ok") {
      assert.equal(fromLive.fix.origin, "live");
      assert.equal(fromLive.fix.accuracyM, 300);
    }

    const none = resolveOneTapLocation({ lastKnown: null, live: null, nowMs: now });
    assert.equal(none.kind, "give_up");
  });
});

describe("last-known boundaries", () => {
  it("accuracy 100 m is accepted; 101 m is rejected and the map is centred on it", () => {
    const ok = isUsableLastKnown(lastKnown({ accuracyM: LAST_KNOWN_MAX_ACCURACY_M }), now);
    const bad = isUsableLastKnown(lastKnown({ accuracyM: LAST_KNOWN_MAX_ACCURACY_M + 1 }), now);
    assert.equal(ok, true);
    assert.equal(bad, false);
    const timedOut = resolveConfirmLocation({
      liveResults: [null, null, null],
      lastKnown: lastKnown({ accuracyM: 101 }),
      nowMs: now,
    });
    assert.equal(timedOut.kind, "timeout");
    if (timedOut.kind === "timeout") {
      assert.equal(timedOut.mapCenter.latitude, 23.6);
      assert.equal(timedOut.mapCenter.longitude, 58.5);
    }
  });
  it("missing accuracy is rejected", () => {
    assert.equal(isUsableLastKnown(lastKnown({ accuracyM: null }), now), false);
  });
  it("age 9 min is accepted; 11 min is rejected", () => {
    assert.equal(isUsableLastKnown(lastKnown({ timestampMs: now - 9 * 60_000 }), now), true);
    assert.equal(isUsableLastKnown(lastKnown({ timestampMs: now - 11 * 60_000 }), now), false);
    assert.equal(LAST_KNOWN_MAX_AGE_MS, 10 * 60 * 1000);
  });
});

describe("fresh live fix", () => {
  it("accepts accuracy 300 m and stores 300 — live GPS is never run through the last-known gate", () => {
    const result = resolveConfirmLocation({
      liveResults: [{ latitude: 23.61, longitude: 58.51, accuracyM: 300 }, null, null],
      lastKnown: lastKnown({ accuracyM: 20 }),
      nowMs: now,
    });
    assert.equal(result.kind, "ok");
    if (result.kind === "ok") {
      assert.equal(result.fix.origin, "live");
      assert.equal(result.fix.accuracyM, 300);
    }
  });
});

describe("manual pick constants", () => {
  it("MANUAL_PICK_ACCURACY_M is 100 so it sits in the existing Medium band", () => {
    assert.equal(MANUAL_PICK_ACCURACY_M, 100);
    assert.equal(LAST_KNOWN_MAX_ACCURACY_M, 100);
    const pick = manualPickFix(21.5, 56);
    assert.equal(pick.accuracyM, 100);
    assert.equal(pick.origin, "manual");
  });
  it("map centres on last-known when present, otherwise Oman", () => {
    assert.deepEqual(mapCenterForPick(null), { latitude: OMAN_DEFAULT_CENTER.latitude, longitude: OMAN_DEFAULT_CENTER.longitude });
    assert.deepEqual(mapCenterForPick({ latitude: 23.6, longitude: 58.5 }), { latitude: 23.6, longitude: 58.5 });
  });
  it("Leaflet is pinned to an exact version and vendored (not loaded from a CDN)", () => {
    assert.equal(LEAFLET_VERSION, "1.9.4");
    assert.match(LEAFLET_JS, /Leaflet 1\.9\.4/);
    assert.equal(LEAFLET_JS.includes("unpkg.com"), false);
    assert.equal(LEAFLET_CSS.includes("unpkg.com"), false);
  });
  it("the map picker loads tiles from the API, not from OSM", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/components/MapPicker.tsx"), "utf8");
    assert.equal(src.includes("tile.openstreetmap.org"), false);
    assert.match(src, /\/api\/tiles\/\{z\}\/\{x\}\/\{y\}\.png/);
  });
});

describe("new location copy is bilingual and RTL-safe", () => {
  const keys = [
    "confirm.servicesOff",
    "confirm.enableLocation",
    "confirm.chooseOnMap",
    "confirm.sendDisabled",
    "confirm.emergencyLine",
    "confirm.denied",
    "confirm.unavailable",
    "confirm.unavailableOffline",
    "map.title",
    "map.confirm",
    "map.help",
    "map.offline",
    "home.oneTapNeedLocation",
    "home.oneTapSendFailed",
  ] as const;

  it("every new string exists in Arabic and English, and the Arabic has Arabic letters", () => {
    for (const key of keys) {
      assert.ok(dictionaries.en[key].length > 0, key);
      assert.ok(dictionaries.ar[key].length > 0, key);
      assert.match(dictionaries.ar[key], /[\u0600-\u06FF]/, key);
      assert.equal(dictionaries.en[key].includes("9999") && key !== "confirm.emergencyLine", false, `${key} must use {number}`);
    }
    assert.equal(dictionaries.en["confirm.emergencyLine"].includes("{number}"), true);
    assert.equal(dictionaries.ar["confirm.emergencyLine"].includes("{number}"), true);
  });

  it("Arabic still forces RTL without disabling allowRTL on English", () => {
    assert.deepEqual(rtlFlagsFor("ar"), { allowRTL: true, forceRTL: true });
    assert.deepEqual(rtlFlagsFor("en"), { allowRTL: true, forceRTL: false });
  });
});

describe("confirm GPS-timeout copy when online vs offline", () => {
  it("failure + online keeps the existing map-picker sentence in both languages", () => {
    assert.equal(confirmUnavailableKey(true), "confirm.unavailable");
    assert.equal(
      dictionaries.en["confirm.unavailable"],
      "Could not find your location. Try again, or choose a point on the map.",
    );
    assert.equal(
      dictionaries.ar["confirm.unavailable"],
      "تعذّر تحديد موقعك. حاول مرة أخرى، أو اختر نقطة على الخريطة.",
    );
  });

  it("failure + offline uses the window/open-area sentence in both languages", () => {
    assert.equal(confirmUnavailableKey(false), "confirm.unavailableOffline");
    assert.equal(
      dictionaries.en["confirm.unavailableOffline"],
      "We couldn't find your location. Move near a window or to an open area, then try again.",
    );
    assert.equal(
      dictionaries.ar["confirm.unavailableOffline"],
      "تعذّر تحديد موقعك. تحرّك قرب نافذة أو إلى مكان مفتوح، ثم حاول مرة أخرى.",
    );
  });

  it("confirm screen uses SyncContext online for both copies, and keeps retry plus map pick", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/app/confirm.tsx"), "utf8");
    assert.match(src, /const \{ submit, speakHazard, online \} = useSync\(\)/);
    assert.match(src, /confirmUnavailableKey\(online\)/);
    assert.equal((src.match(/unavailableText/g) ?? []).length >= 3, true);
    assert.match(src, /confirm\.retryLocation/);
    assert.match(src, /confirm\.chooseOnMap/);
    assert.match(src, /<EmergencyLine \/>/);
    assert.equal(src.includes('t("confirm.unavailable")'), false);
  });
});
