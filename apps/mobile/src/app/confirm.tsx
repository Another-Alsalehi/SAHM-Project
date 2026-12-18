import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  AppState,
  I18nManager,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import Svg, { Rect } from "react-native-svg";
import { AppText } from "../components/AppText";
import { BackButton } from "../components/BackButton";
import { Button } from "../components/Button";
import { EmergencyLine } from "../components/EmergencyLine";
import { HAZARD_ACCENT, withAlpha } from "../components/hazardChrome";
import { HazardGlyph } from "../components/hazards";
import { ScalePressable } from "../components/ScalePressable";
import { Screen } from "../components/Screen";
import { Banner } from "../components/StateViews";
import { useReduceMotion } from "../components/useReduceMotion";
import { confirmUnavailableKey } from "../core/confirmCopy";
import {
  CONFIRM_FIX_TIMEOUT_MS,
  MANUAL_PICK_ACCURACY_M,
  canSubmitReport,
  classifyLocationState,
  isUsableLastKnown,
  mapCenterForPick,
  nextConfirmLocateAction,
  type LocationFlowState,
} from "../core/location";
import { isDangerPhrase, noteHasPhrase, phraseSeparator, phrasesFor, togglePhrase } from "../core/phrases";
import { createSendGuard } from "../core/sendGuard";
import { runGuardedSend } from "../core/sendWithFeedback";
import { shouldSpeak, speechPhrase, type SpeechVoice } from "../core/speech";
import { HAZARDS, MAX_DESCRIPTION, type HazardType } from "../core/types";
import { useI18n } from "../i18n";
import {
  enableLocationServices,
  freshFix,
  locationPermission,
  locationServicesEnabled,
  readBattery,
  readLastKnown,
  requestLocationPermission,
  type Fix,
} from "../services/device";
import { loadAvailableVoices, speakText, stopSpeech } from "../services/speech";
import { subscribeManualPick } from "../state/manualPick";
import { useSync } from "../state/SyncContext";
import { radius, space, useTheme } from "../theme";

/** How long the check mark stays before the existing navigation. Submit is not delayed by this. */
const SUCCESS_BEAT_MS = 480;

const WAVE_BARS = [4, 10, 7, 14, 9, 16, 8, 12, 6, 11, 15, 7, 13, 5, 9, 12];

function SpeechWave({ color }: { color: string }) {
  return (
    <Svg width={56} height={22} viewBox="0 0 56 22" accessibilityElementsHidden>
      {WAVE_BARS.map((h, i) => (
        <Rect key={i} x={i * 3.5} y={(22 - h) / 2} width={2} height={h} rx={1} fill={color} opacity={0.85} />
      ))}
    </Svg>
  );
}

export default function Confirm() {
  const params = useLocalSearchParams<{ hazard?: string }>();
  const hazard = HAZARDS.find((h) => h === params.hazard);
  if (!hazard) return <Redirect href="/" />;
  return <ConfirmScreen hazard={hazard} />;
}

function ConfirmScreen({ hazard }: { hazard: HazardType }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  const { submit, speakHazard, online } = useSync();
  const accent = theme[HAZARD_ACCENT[hazard]];
  const onAccent = theme.tileScrim;

  const [fix, setFix] = useState<Fix | null>(null);
  const [flow, setFlow] = useState<LocationFlowState | "locating">("locating");
  const [mapCenter, setMapCenter] = useState<{ latitude: number; longitude: number }>(mapCenterForPick(null));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [voices, setVoices] = useState<readonly SpeechVoice[] | null>(null);
  const alive = useRef(true);
  const fixRef = useRef<Fix | null>(null);
  const spokenFor = useRef("");
  const liveAttempts = useRef(0);
  const lastKnownTried = useRef(false);
  const locatingLock = useRef(false);
  const sendGuard = useRef(createSendGuard());
  const savedId = useRef<string | null>(null);
  const reduceRef = useRef(reduceMotion);
  reduceRef.current = reduceMotion;
  const shakeX = useSharedValue(0);
  const pulse = useSharedValue(1);
  const checkScale = useSharedValue(1);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shakeX.value }] }));
  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const checkStyle = useAnimatedStyle(() => ({ transform: [{ scale: checkScale.value }] }));

  useEffect(() => {
    if (saving && !succeeded && !reduceMotion) {
      pulse.value = withRepeat(withSequence(withTiming(0.72, { duration: 280 }), withTiming(1, { duration: 280 })), -1, false);
    } else {
      pulse.value = withTiming(1, { duration: reduceMotion ? 0 : 120 });
    }
  }, [saving, succeeded, reduceMotion, pulse]);

  useEffect(() => {
    if (!succeeded || reduceMotion) return;
    checkScale.value = withSequence(withTiming(1.18, { duration: 160 }), withTiming(1, { duration: 160 }));
  }, [succeeded, reduceMotion, checkScale]);

  const applyFix = useCallback((next: Fix) => {
    fixRef.current = next;
    setFix(next);
    setFlow("ok");
  }, []);

  const locate = useCallback(
    async (restart = true) => {
      if (locatingLock.current) return;
      locatingLock.current = true;
      if (restart) {
        liveAttempts.current = 0;
        lastKnownTried.current = false;
        fixRef.current = null;
        setFix(null);
      }
      setFlow("locating");
      try {
        let p = await locationPermission();
        if (p === "undetermined") p = await requestLocationPermission();
        if (!alive.current) return;
        const services = p === "granted" ? await locationServicesEnabled() : false;
        if (!alive.current) return;

        const classified = classifyLocationState({
          permission: p,
          servicesEnabled: services,
          hasUsableFix: false,
        });
        if (classified === "permission_denied" || classified === "services_off") {
          setFlow(classified);
          return;
        }

        for (;;) {
          const action = nextConfirmLocateAction({
            liveAttemptsDone: liveAttempts.current,
            lastKnownTried: lastKnownTried.current,
          });
          if (action === "live") {
            liveAttempts.current += 1;
            const fresh = await freshFix(CONFIRM_FIX_TIMEOUT_MS);
            if (!alive.current) return;
            if (fresh) {
              applyFix(fresh);
              return;
            }
            continue;
          }
          if (action === "last_known") {
            lastKnownTried.current = true;
            const last = await readLastKnown();
            if (!alive.current) return;
            if (last) setMapCenter(mapCenterForPick(last));
            if (last && isUsableLastKnown(last, Date.now())) {
              applyFix({
                latitude: last.latitude,
                longitude: last.longitude,
                accuracyM: last.accuracyM,
                source: "last_known",
              });
              return;
            }
            continue;
          }
          setFlow("timeout");
          return;
        }
      } finally {
        locatingLock.current = false;
      }
    },
    [applyFix],
  );

  useEffect(() => {
    alive.current = true;
    void locate(true);
    return () => {
      alive.current = false;
      stopSpeech();
    };
  }, [locate]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && (flow === "permission_denied" || flow === "services_off")) {
        void locate(true);
      }
    });
    return () => sub.remove();
  }, [flow, locate]);

  useEffect(() => {
    return subscribeManualPick((pick) => {
      setMapCenter(pick);
      applyFix({
        latitude: pick.latitude,
        longitude: pick.longitude,
        accuracyM: MANUAL_PICK_ACCURACY_M,
        source: "manual",
      });
    });
  }, [applyFix]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await loadAvailableVoices();
        if (!cancelled) setVoices(list);
      } catch {
        if (!cancelled) setVoices([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const canSpeak = voices !== null && shouldSpeak(speakHazard, voices, lang);
  const hasFix = canSubmitReport({ latitude: fix?.latitude ?? null, longitude: fix?.longitude ?? null });

  const speakNow = useCallback(() => {
    try {
      speakText(speechPhrase(hazard, lang), lang);
    } catch {
      // engine failure stays silent
    }
  }, [hazard, lang]);

  useEffect(() => {
    if (!canSpeak) return;
    const token = `${hazard}:${lang}`;
    if (spokenFor.current === token) return;
    spokenFor.current = token;
    speakNow();
  }, [canSpeak, hazard, lang, speakNow]);

  function triggerShake() {
    if (reduceRef.current) return;
    shakeX.value = withSequence(
      withTiming(-7, { duration: 45 }),
      withTiming(7, { duration: 45 }),
      withTiming(-5, { duration: 45 }),
      withTiming(5, { duration: 45 }),
      withTiming(0, { duration: 45 }),
    );
  }

  function send() {
    const current = fixRef.current;
    // The guard is the first step. Motion never runs before it, and never wraps the submit call.
    return runGuardedSend({
      guard: sendGuard.current,
      canSubmit: canSubmitReport({ latitude: current?.latitude ?? null, longitude: current?.longitude ?? null }),
      save: async () => {
        stopSpeech();
        setSaving(true);
        try {
          const id = await submit({
            hazardType: hazard,
            latitude: current!.latitude,
            longitude: current!.longitude,
            accuracyM: current!.source === "manual" ? MANUAL_PICK_ACCURACY_M : current!.accuracyM,
            locationSource: current!.source === "manual" ? "manual" : "gps",
            battery: await readBattery(),
            description: note,
          });
          savedId.current = id;
        } catch (error) {
          setSaving(false);
          throw error;
        }
      },
    }).then(async (outcome) => {
      if (outcome === "blocked" || outcome === "failed") {
        triggerShake();
        return;
      }
      const id = savedId.current;
      if (outcome !== "saved" || !id) return;
      if (!reduceRef.current) {
        setSucceeded(true);
        await new Promise((resolve) => setTimeout(resolve, SUCCESS_BEAT_MS));
      }
      router.replace({ pathname: "/result", params: { id } });
    });
  }

  function openPickMap() {
    router.push({
      pathname: "/pick-map",
      params: { lat: String(mapCenter.latitude), lon: String(mapCenter.longitude) },
    });
  }

  const acc = fix?.accuracyM != null ? Math.round(fix.accuracyM) : null;
  const unavailableText = t(confirmUnavailableKey(online));
  let locationStatusText = t("confirm.locating");
  if (flow === "permission_denied") locationStatusText = t("confirm.denied");
  else if (flow === "services_off") locationStatusText = t("confirm.servicesOff");
  else if (flow === "timeout") locationStatusText = unavailableText;
  else if (fix?.source === "manual") locationStatusText = t("confirm.gpsOkNoAcc");
  else if (fix?.source === "gps") locationStatusText = acc !== null ? t("confirm.gpsOk", { n: acc }) : t("confirm.gpsOkNoAcc");
  else if (fix) locationStatusText = acc !== null ? t("confirm.recent", { n: acc }) : t("confirm.recentNoAcc");

  const locationOk = flow === "ok" && hasFix;
  const locationNeedsHelp = flow === "permission_denied" || flow === "services_off" || flow === "timeout";

  let locationHelp: ReactNode = null;
  if (flow === "permission_denied") {
    locationHelp = (
      <>
        <Banner tone="warning" icon="map-marker-off-outline">
          <AppText variant="small" style={{ writingDirection: lang === "ar" ? "rtl" : "ltr" }}>
            {t("confirm.denied")}
          </AppText>
          <EmergencyLine />
        </Banner>
        <Button label={t("confirm.openSettings")} variant="secondary" onPress={() => void Linking.openSettings()} />
      </>
    );
  } else if (flow === "services_off") {
    locationHelp = (
      <>
        <Banner tone="warning" icon="crosshairs-gps">
          <AppText variant="small" style={{ writingDirection: lang === "ar" ? "rtl" : "ltr" }}>
            {t("confirm.servicesOff")}
          </AppText>
          <EmergencyLine />
        </Banner>
        <Button
          label={t("confirm.enableLocation")}
          variant="secondary"
          icon="crosshairs-gps"
          onPress={() => void enableLocationServices().then(() => locate(true))}
        />
      </>
    );
  } else if (flow === "timeout") {
    locationHelp = (
      <>
        <Banner tone="warning" icon="map-marker-off-outline">
          <AppText variant="small" style={{ writingDirection: lang === "ar" ? "rtl" : "ltr" }}>
            {unavailableText}
          </AppText>
          <EmergencyLine />
        </Banner>
        <Button label={t("confirm.retryLocation")} variant="secondary" icon="crosshairs-gps" onPress={() => void locate(true)} />
        <Button label={t("confirm.chooseOnMap")} variant="secondary" icon="map-outline" onPress={openPickMap} />
      </>
    );
  }

  const leaving = saving || succeeded;
  const sendLabel = leaving ? t("confirm.sending") : t("confirm.send");
  const rtl = I18nManager.isRTL;
  const writingDir = lang === "ar" ? "rtl" : "ltr";

  return (
    <Screen
      edges={["top", "bottom"]}
      footer={
        <Animated.View style={[{ gap: space.sm }, shakeStyle]}>
          {!hasFix && !leaving ? (
            <View style={styles.sendDisabledSlot}>
              <Banner tone="danger" icon="send-lock">
                <AppText
                  variant="small"
                  weight="semibold"
                  color={theme.danger}
                  style={{ writingDirection: writingDir }}
                >
                  {t("confirm.sendDisabled")}
                </AppText>
              </Banner>
            </View>
          ) : (
            <Animated.View style={pulseStyle}>
              <ScalePressable
                onPress={() => void send()}
                disabled={leaving}
                accessibilityRole="button"
                accessibilityLabel={sendLabel}
                accessibilityState={{ disabled: leaving, busy: leaving }}
                style={[styles.sendBtn, { backgroundColor: accent }]}
              >
                <View style={styles.sendRow}>
                  {succeeded ? (
                    <Animated.View style={checkStyle}>
                      <MaterialCommunityIcons name="check" size={28} color={onAccent} />
                    </Animated.View>
                  ) : saving ? (
                    <ActivityIndicator color={onAccent} />
                  ) : (
                    <MaterialCommunityIcons name="send" size={22} color={onAccent} />
                  )}
                  {succeeded ? null : (
                    <AppText weight="bold" color={onAccent} style={styles.sendLabel}>
                      {sendLabel}
                    </AppText>
                  )}
                </View>
              </ScalePressable>
            </Animated.View>
          )}
          <Button
            label={t("confirm.cancel")}
            variant="secondary"
            onPress={() => router.back()}
            disabled={leaving}
            style={styles.cancelBtn}
          />
        </Animated.View>
      }
    >
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ gap: space.lg }}>
        <View style={styles.topBar}>
          <BackButton onPress={() => router.back()} disabled={leaving} />
          <AppText variant="title" weight="bold" accessibilityRole="header" style={styles.topTitle}>
            {t("confirm.title")}
          </AppText>
          <Pressable
            onPress={() => router.push("/settings")}
            accessibilityRole="button"
            accessibilityLabel={t("tab.settings")}
            hitSlop={12}
            style={styles.topIcon}
          >
            <MaterialCommunityIcons name="cog-outline" size={24} color={theme.ink} />
          </Pressable>
        </View>

        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
          <View style={styles.typeRow}>
            <View style={[styles.typeIcon, { backgroundColor: withAlpha(accent, 0.16), borderColor: accent }]}>
              <HazardGlyph hazard={hazard} size={28} color={accent} />
            </View>
            <View style={styles.typeCopy}>
              <AppText variant="caption" muted style={{ writingDirection: writingDir }}>
                {t("confirm.reportType")}
              </AppText>
              <AppText weight="bold" style={[styles.typeName, { writingDirection: writingDir }]}>
                {t(`hazard.${hazard}` as const)}
              </AppText>
            </View>
            {canSpeak ? (
              <Pressable
                onPress={speakNow}
                accessibilityRole="button"
                accessibilityLabel={t("confirm.replay")}
                style={[styles.speechPlayer, { backgroundColor: withAlpha(accent, 0.12), borderColor: withAlpha(accent, 0.35) }]}
              >
                <View style={[styles.playBtn, { backgroundColor: accent }]}>
                  <MaterialCommunityIcons name="play" size={18} color={onAccent} />
                </View>
                <SpeechWave color={accent} />
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line, gap: space.md }]}>
          <View style={styles.sectionHead}>
            <MaterialCommunityIcons name="map-marker" size={20} color={accent} />
            <AppText weight="semibold">{t("confirm.location")}</AppText>
          </View>
          <Pressable
            onPress={locationOk || flow === "timeout" ? openPickMap : undefined}
            disabled={!(locationOk || flow === "timeout")}
            accessibilityRole="button"
            accessibilityLabel={locationStatusText}
            style={[styles.locationRow, { backgroundColor: theme.bg, borderColor: theme.line }]}
          >
            {flow === "locating" ? (
              <ActivityIndicator color={accent} />
            ) : (
              <View style={[styles.statusDot, { backgroundColor: locationOk ? "#3DDC97" : locationNeedsHelp ? theme.danger : theme.ink2 }]} />
            )}
            <AppText
              variant="small"
              weight="medium"
              numberOfLines={3}
              style={[styles.locationText, { writingDirection: writingDir }]}
            >
              {flow === "locating" ? t("confirm.locating") : locationStatusText}
            </AppText>
            {locationOk || flow === "timeout" ? (
              <MaterialCommunityIcons name={rtl ? "chevron-left" : "chevron-right"} size={22} color={theme.ink2} />
            ) : null}
          </Pressable>
          {locationHelp}
        </View>

        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line, gap: space.md }]}>
          <View style={styles.sectionHead}>
            <MaterialCommunityIcons name="text-box-outline" size={20} color={accent} />
            <AppText weight="semibold">{t("confirm.note")}</AppText>
            <View
              style={[styles.optionalBadge, { backgroundColor: accent }]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <AppText weight="bold" color={onAccent} style={styles.optionalBadgeText}>
                {t("confirm.optional")}
              </AppText>
            </View>
          </View>
          <View style={[styles.noteBox, { borderColor: theme.line, backgroundColor: theme.bg }]}>
            <TextInput
              value={note}
              onChangeText={setNote}
              maxLength={MAX_DESCRIPTION}
              multiline
              placeholder={t("confirm.notePlaceholder")}
              placeholderTextColor={theme.ink2}
              accessibilityLabel={`${t("confirm.note")}, ${t("confirm.optional")}`}
              style={[
                styles.input,
                {
                  color: theme.ink,
                  fontFamily: "IBMPlexSansArabic_400Regular",
                  writingDirection: writingDir,
                },
              ]}
              textAlign={lang === "ar" ? "right" : "left"}
              textAlignVertical="top"
            />
            <AppText variant="caption" muted style={styles.counter}>
              {t("confirm.counter", { n: note.length, max: MAX_DESCRIPTION })}
            </AppText>
          </View>
          <View
            style={[styles.quickAddsHead, { borderTopColor: theme.line }]}
            accessibilityRole="header"
          >
            <View style={[styles.quickAddsGlyph, { backgroundColor: withAlpha(accent, 0.16) }]}>
              <MaterialCommunityIcons name="lightning-bolt" size={18} color={accent} />
            </View>
            <AppText weight="semibold" style={{ writingDirection: writingDir }}>
              {t("confirm.quickAdds")}
            </AppText>
          </View>
          <View style={styles.chips}>
            {phrasesFor(hazard).map((key) => {
              const phrase = t(key);
              const selected = noteHasPhrase(note, phrase);
              const danger = isDangerPhrase(key);
              return (
                <Pressable
                  key={key}
                  onPress={() => setNote((current) => togglePhrase(current, phrase, MAX_DESCRIPTION, phraseSeparator(lang)))}
                  accessibilityRole="button"
                  accessibilityLabel={phrase}
                  accessibilityState={{ selected }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected
                        ? accent
                        : danger
                          ? withAlpha(theme.crimson, 0.12)
                          : theme.bg,
                      borderColor: selected ? accent : danger ? withAlpha(theme.crimson, 0.4) : theme.line,
                    },
                  ]}
                >
                  <AppText variant="small" weight="medium" color={selected ? onAccent : theme.ink}>
                    {phrase}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    marginBottom: space.sm,
  },
  topIcon: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  topTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 20,
    lineHeight: 28,
  },
  card: {
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  typeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  typeIcon: {
    width: 52,
    height: 52,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  typeCopy: {
    flex: 1,
    gap: 2,
  },
  typeName: {
    fontSize: 18,
    lineHeight: 26,
  },
  speechPlayer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  playBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.sm,
  },
  optionalBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radius.sm,
    minHeight: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  optionalBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0,
  },
  locationRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  locationText: {
    flex: 1,
  },
  noteBox: {
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingTop: space.md,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
    minHeight: 120,
  },
  input: {
    minHeight: 88,
    fontSize: 16,
    lineHeight: 24,
    padding: 0,
  },
  counter: {
    alignSelf: "flex-start",
    marginTop: space.sm,
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  quickAddsHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  quickAddsGlyph: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  chip: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: 40,
    justifyContent: "center",
  },
  sendBtn: {
    minHeight: 56,
    borderRadius: radius.lg,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    width: "100%",
  },
  sendDisabledSlot: {
    minHeight: 56,
    width: "100%",
    justifyContent: "center",
  },
  sendRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  sendLabel: {
    fontSize: 17,
  },
  cancelBtn: {
    width: "100%",
    borderRadius: radius.lg,
  },
});
