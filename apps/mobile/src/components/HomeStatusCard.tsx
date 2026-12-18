import { MaterialCommunityIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useMemo } from "react";
import { Linking, StyleSheet, View } from "react-native";
import type { AccuracyView } from "../core/accuracyUi";
import { accuracyView } from "../core/accuracyUi";
import { batteryTone } from "../core/batteryUi";
import { useI18n } from "../i18n";
import { EMERGENCY_NUMBER } from "../services/config";
import { radius, space, useTheme } from "../theme";
import { AppText } from "./AppText";
import { ScalePressable } from "./ScalePressable";

/**
 * Grouped home chrome: red emergency bar + connection / battery / accuracy.
 * Display only — does not touch send, queue, or sync.
 */
export function HomeStatusCard(props: {
  online: boolean;
  battery: number | null;
  location: { source: "gps" | "manual" | "none"; accuracyM: number | null; timestampMs: number | null };
  nowMs?: number;
}) {
  const { t, isRTL } = useI18n();
  const theme = useTheme();
  const writingDir = isRTL ? "rtl" : "ltr";
  const offline = !props.online;
  const batTone = batteryTone(props.battery);
  const statusBg = offline ? theme.amberBg : theme.chipBg;
  const netColor = offline ? theme.amber : theme.online;
  const defaultStatusInk = offline ? theme.amber : theme.chipText;
  const netLabel = offline ? t("strip.offline") : t("strip.online");
  const batLabel =
    props.battery === null ? t("strip.batteryUnknown") : t("strip.battery", { n: props.battery });
  // On the offline amber strip, keep battery ink dark when the level is fine so
  // only connection/offline copy (and warn/critical battery) read as amber.
  const batInk =
    batTone === "critical"
      ? theme.danger
      : batTone === "warn"
        ? theme.amber
        : offline
          ? theme.ink
          : defaultStatusInk;

  const view: AccuracyView = useMemo(
    () =>
      accuracyView({
        source: props.location.source,
        accuracyM: props.location.accuracyM,
        timestampMs: props.location.timestampMs,
        nowMs: props.nowMs ?? Date.now(),
      }),
    [props.location, props.nowMs],
  );

  const bandKey =
    view.word === "high" ? "strip.acc.high" : view.word === "medium" ? "strip.acc.medium" : view.word === "low" ? "strip.acc.low" : null;
  const accLabel =
    view.kind === "manual"
      ? t("strip.acc.manual")
      : view.kind === "outdated"
        ? t("strip.acc.outdated")
        : view.kind === "gps" && view.accuracyM != null && bandKey
          ? t("strip.acc.gps", { n: Math.round(view.accuracyM), band: t(bandKey) })
          : t("strip.acc.unavailable");
  const accColor =
    view.kind === "gps" && view.word === "high"
      ? theme.online
      : view.kind === "gps" && view.word === "medium"
        ? theme.amber
        : view.kind === "gps" && view.word === "low"
          ? theme.danger
          : offline
            ? theme.amber
            : theme.ink2;
  const accIcon =
    view.kind === "manual"
      ? "map-marker-check-outline"
      : view.kind === "gps"
        ? "crosshairs-gps"
        : "map-marker-off-outline";

  const emergency = t("home.emergency", { number: "\u0001" });
  const [beforeNum, afterNum = ""] = emergency.split("\u0001");
  const summaryLabel = `${netLabel}. ${batLabel}. ${accLabel}`;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.surface,
          shadowColor: offline ? theme.amber : theme.emergencyBorder,
        },
      ]}
      accessibilityRole="summary"
    >
      <LinearGradient
        colors={[`${theme.emergencyBorder}18`, "transparent"]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      <ScalePressable
        onPress={() => void Linking.openURL(`tel:${EMERGENCY_NUMBER}`)}
        accessibilityRole="button"
        accessibilityLabel={t("home.call", { number: EMERGENCY_NUMBER })}
        style={[styles.emergency, { backgroundColor: theme.emergencyBg }]}
      >
        <MaterialCommunityIcons name="phone" size={20} color={theme.emergencyText} />
        <AppText weight="semibold" color={theme.emergencyText} style={[styles.emergencyText, { writingDirection: writingDir }]}>
          {beforeNum}
          <AppText weight="bold" color="#FFFFFF" style={styles.emergencyNumber}>
            {EMERGENCY_NUMBER}
          </AppText>
          {afterNum}
        </AppText>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.callAffordance}
        >
          <MaterialCommunityIcons name="phone-outgoing" size={18} color={theme.emergencyText} />
        </View>
      </ScalePressable>

      <View style={[styles.statusBlock, { backgroundColor: statusBg }]} accessible accessibilityLabel={summaryLabel}>
        <View style={styles.statusRow}>
          <View style={styles.statusItem}>
            <View style={[styles.dot, { backgroundColor: netColor }]} />
            <MaterialCommunityIcons name={offline ? "wifi-off" : "wifi"} size={16} color={netColor} />
            <AppText variant="caption" weight="semibold" color={defaultStatusInk} style={{ flexShrink: 1 }}>
              {netLabel}
            </AppText>
          </View>
          <View style={[styles.divider, { backgroundColor: offline ? `${theme.amber}66` : `${theme.chipText}33` }]} />
          <View style={styles.statusItem}>
            <MaterialCommunityIcons
              name={batTone === "critical" ? "battery-alert" : "battery-medium"}
              size={16}
              color={batInk}
            />
            <AppText variant="caption" weight="semibold" color={batInk} style={{ flexShrink: 1 }}>
              {batLabel}
            </AppText>
          </View>
        </View>

        <View style={styles.accRow}>
          <MaterialCommunityIcons name={accIcon} size={16} color={accColor} />
          <AppText variant="caption" weight="semibold" color={accColor} style={[styles.accText, { writingDirection: writingDir }]}>
            {accLabel}
          </AppText>
        </View>
        {view.kind === "gps" && view.word === "low" ? (
          <AppText variant="caption" muted style={{ writingDirection: writingDir }}>
            {t("strip.acc.hintLow")}
          </AppText>
        ) : null}

        {offline ? (
          <View style={styles.offlineNote}>
            <MaterialCommunityIcons name="information-outline" size={16} color={theme.amber} />
            <AppText variant="caption" weight="medium" color={theme.amber} style={[styles.offlineText, { writingDirection: writingDir }]}>
              {t("home.offline")}
            </AppText>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    overflow: "hidden",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 3,
  },
  emergency: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: 52,
  },
  emergencyText: { flex: 1, fontSize: 15, lineHeight: 22 },
  callAffordance: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 246, 247, 0.16)",
  },
  emergencyNumber: { fontSize: 15, lineHeight: 22, letterSpacing: 0 },
  statusBlock: {
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.sm,
  },
  statusItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexGrow: 1,
    flexBasis: "40%",
    minHeight: 28,
  },
  accRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
  },
  accText: { flex: 1, fontSize: 12, lineHeight: 18 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: "stretch",
    minHeight: 20,
  },
  offlineNote: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    paddingTop: space.xs,
  },
  offlineText: { flex: 1, fontSize: 13, lineHeight: 20 },
});
