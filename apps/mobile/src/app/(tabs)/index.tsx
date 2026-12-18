import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { AppText } from "../../components/AppText";
import { HOME_HAZARDS, HazardTile } from "../../components/HazardTile";
import { HomeStatusCard } from "../../components/HomeStatusCard";
import { OneTapCard } from "../../components/OneTapCard";
import { Screen } from "../../components/Screen";
import { Banner } from "../../components/StateViews";
import { hapticError, hapticSuccess } from "../../core/haptics";
import { oneTapSpeechPhrase, shouldSpeak, type SpeechVoice } from "../../core/speech";
import type { HazardType } from "../../core/types";
import { useHomeLocationAccuracy } from "../../hooks/useHomeLocationAccuracy";
import { useI18n } from "../../i18n";
import { CONFIRM_FIX_TIMEOUT_MS, canSubmitReport, resolveOneTapLocation } from "../../core/location";
import { freshFix, locationPermission, quickFix, readBattery, requestLocationPermission } from "../../services/device";
import { loadAvailableVoices, speakText } from "../../services/speech";
import { useSync } from "../../state/SyncContext";
import { radius, space, useTheme } from "../../theme";

export default function Home() {
  const { t, isRTL, lang } = useI18n();
  const theme = useTheme();
  const router = useRouter();
  const { online, battery, oneTap, setOneTap, speakHazard, submit } = useSync();
  const location = useHomeLocationAccuracy();
  const [busy, setBusy] = useState(false);
  const [oneTapError, setOneTapError] = useState<string | null>(null);
  const [voices, setVoices] = useState<readonly SpeechVoice[] | null>(null);
  const writingDir = isRTL ? "rtl" : "ltr";

  useEffect(() => {
    if (!oneTap || voices !== null) return;
    let cancelled = false;
    void loadAvailableVoices()
      .then((list) => !cancelled && setVoices(list))
      .catch(() => !cancelled && setVoices([]));
    return () => {
      cancelled = true;
    };
  }, [oneTap, voices]);

  async function onTile(hazard: HazardType) {
    if (!oneTap) {
      router.push({ pathname: "/confirm", params: { hazard } });
      return;
    }
    // One-tap never opens the confirm screen, which is where the hazard is normally spoken.
    if (voices && shouldSpeak(speakHazard, voices, lang)) speakText(oneTapSpeechPhrase(hazard, lang), lang);
    // Last-known first, then one live reading. Stay on home if there are still no coordinates.
    setBusy(true);
    setOneTapError(null);
    try {
      let permission = await locationPermission();
      if (permission === "undetermined") permission = await requestLocationPermission();
      if (permission !== "granted") {
        hapticError();
        setOneTapError(t("home.oneTapNeedLocation"));
        return;
      }
      const last = await quickFix();
      const live =
        last && canSubmitReport(last)
          ? null
          : await freshFix(CONFIRM_FIX_TIMEOUT_MS, Platform.OS === "web" ? "balanced" : "high");
      const resolved = resolveOneTapLocation({
        lastKnown: last
          ? {
              latitude: last.latitude,
              longitude: last.longitude,
              accuracyM: last.accuracyM,
              timestampMs: Date.now(),
            }
          : null,
        live: live
          ? { latitude: live.latitude, longitude: live.longitude, accuracyM: live.accuracyM }
          : null,
        nowMs: Date.now(),
      });
      if (resolved.kind !== "ok") {
        hapticError();
        setOneTapError(t("home.oneTapNeedLocation"));
        return;
      }
      try {
        const id = await submit({
          hazardType: hazard,
          latitude: resolved.fix.latitude,
          longitude: resolved.fix.longitude,
          accuracyM: resolved.fix.accuracyM,
          locationSource: "gps",
          battery: await readBattery(),
          description: null,
        });
        hapticSuccess();
        router.push({ pathname: "/result", params: { id } });
      } catch {
        hapticError();
        setOneTapError(t("home.oneTapSendFailed"));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      backdrop={<LinearGradient colors={[theme.bgTop, theme.bgBottom]} style={StyleSheet.absoluteFill} />}
    >
      <HomeStatusCard online={online} battery={battery} location={location} />
      {oneTapError ? (
        <Banner tone="warning" icon="map-marker-off-outline">
          {oneTapError}
        </Banner>
      ) : null}
      {busy ? <Banner tone="info" icon="send-clock-outline">{t("home.quickSending")}</Banner> : null}
      <OneTapCard enabled={oneTap} onChange={(next) => void setOneTap(next)} disabled={busy} />

      <View style={[styles.hazardsCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <View style={styles.intro}>
          <AppText
            variant="title"
            weight="bold"
            accessibilityRole="header"
            style={[styles.introTitle, { writingDirection: writingDir, textAlign: "center" }]}
          >
            {t("home.title")}
          </AppText>
          <AppText
            weight="medium"
            color={theme.ink2}
            style={[styles.introLead, { writingDirection: writingDir, textAlign: "center" }]}
          >
            {t(oneTap ? "home.leadOneTap" : "home.lead")}
          </AppText>
        </View>
        <View style={[styles.introRule, { backgroundColor: theme.line }]} />
        <View style={styles.grid}>
          {HOME_HAZARDS.map((hazard) => (
            <HazardTile
              key={hazard}
              hazard={hazard}
              oneTap={oneTap}
              onPress={() => void onTile(hazard)}
              disabled={busy}
            />
          ))}
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hazardsCard: {
    marginTop: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  intro: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.lg,
    alignItems: "center",
  },
  introTitle: {
    // Negative tracking squeezes Arabic glyphs; keep natural spacing.
    letterSpacing: 0,
    fontSize: 26,
    lineHeight: 36,
    textAlign: "center",
    alignSelf: "stretch",
  },
  introLead: {
    fontSize: 16,
    lineHeight: 28,
    textAlign: "center",
    alignSelf: "stretch",
    maxWidth: 440,
  },
  introRule: {
    height: StyleSheet.hairlineWidth,
    alignSelf: "stretch",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.md,
    padding: space.md,
  },
});
