import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import { AppText } from "../components/AppText";
import { ScalePressable } from "../components/ScalePressable";
import { Screen } from "../components/Screen";
import { EmptyState } from "../components/StateViews";
import { useReduceMotion } from "../components/useReduceMotion";
import { hapticLight } from "../core/haptics";
import { shortRef } from "../core/report";
import { useI18n } from "../i18n";
import { EMERGENCY_NUMBER } from "../services/config";
import { useSync } from "../state/SyncContext";
import { radius, space, useTheme } from "../theme";

type View_ = "sending" | "sent" | "queued" | "rejected";

const STATUS = {
  light: { good: "#367A3C", wait: "#8A5300", bad: "#B3261E" },
  dark: { good: "#3DDC97", wait: "#E0A84A", bad: "#FF8A80" },
} as const;

export default function Result() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { t, lang } = useI18n();
  const theme = useTheme();
  const router = useRouter();
  const { reports, syncing } = useSync();
  const reduceMotion = useReduceMotion();
  const [waited, setWaited] = useState(false);
  const [copied, setCopied] = useState(false);
  const check = useSharedValue(1);
  const checkStyle = useAnimatedStyle(() => ({ transform: [{ scale: check.value }] }));
  const writingDir = lang === "ar" ? "rtl" : "ltr";

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  const report = reports.find((r) => r.id === id);
  // "sending" only while the very first attempt is still in flight; after that the truth is "saved on phone".
  const view: View_ | null = !report
    ? null
    : report.delivery === "sent"
      ? "sent"
      : report.delivery === "rejected"
        ? "rejected"
        : report.attempts === 0 && (syncing || !waited)
          ? "sending"
          : "queued";

  useEffect(() => {
    if (reduceMotion || view !== "sent") {
      check.value = 1;
      return;
    }
    check.value = withSequence(withTiming(1.08, { duration: 160 }), withTiming(1, { duration: 160 }));
  }, [reduceMotion, view, check]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  if (!report || !view) {
    return (
      <Screen scroll={false} edges={["top", "bottom"]}>
        <EmptyState icon="file-question-outline" title={t("result.notFound")} action={{ label: t("result.done"), onPress: () => router.replace("/") }} />
      </Screen>
    );
  }

  const ref = shortRef(report.id);
  const scheme = theme.scheme === "light" ? "light" : "dark";
  const status = STATUS[scheme];
  const enter = reduceMotion ? undefined : FadeIn.duration(220);
  const content = {
    sending: { title: t("result.sending"), body: "" },
    sent: { title: t("result.sentTitle"), body: t("result.sentBody") },
    queued: { title: t("result.queuedTitle"), body: t("result.queuedBody") },
    rejected: { title: t("result.rejectedTitle"), body: t("result.rejectedBody") },
  }[view];

  const hero =
    view === "sent"
      ? { color: status.good, name: "check-circle-outline" as const }
      : view === "queued"
        ? { color: status.wait, name: "cloud-off-outline" as const }
        : view === "rejected"
          ? { color: status.bad, name: "alert-circle-outline" as const }
          : null;

  async function copyRef() {
    try {
      await Clipboard.setStringAsync(ref);
      setCopied(true);
      hapticLight();
    } catch {
      // A missing clipboard must not block Done or the rest of the screen.
    }
  }

  const lines: Array<{ name: "check" | "clock-outline"; color: string; text: string }> = [
    { name: "check", color: status.good, text: t("result.savedOnPhone") },
  ];
  if (view === "sent") lines.push({ name: "check", color: status.good, text: t("result.delivered") });
  if (view === "queued") lines.push({ name: "clock-outline", color: status.wait, text: t("result.waiting") });

  return (
    <Screen
      edges={["top", "bottom"]}
      footer={
        <View style={styles.actions}>
          <ScalePressable
            onPress={() => {
              hapticLight();
              router.replace("/");
            }}
            accessibilityRole="button"
            accessibilityLabel={t("result.done")}
            style={[styles.primaryBtn, { backgroundColor: theme.crimson }]}
          >
            <AppText weight="bold" color={theme.onColor} style={styles.primaryLabel}>
              {t("result.done")}
            </AppText>
          </ScalePressable>
          <Pressable
            onPress={() => router.replace("/reports")}
            accessibilityRole="button"
            accessibilityLabel={t("result.viewReports")}
            style={styles.secondaryLink}
          >
            <AppText weight="semibold" color={theme.ink2} style={styles.secondaryLabel}>
              {t("result.viewReports")}
            </AppText>
          </Pressable>
        </View>
      }
    >
      <View style={styles.body} accessibilityLiveRegion="polite">
        <Animated.View entering={enter} style={styles.hero}>
          {hero ? (
            <Animated.View style={view === "sent" ? checkStyle : undefined}>
              <MaterialCommunityIcons name={hero.name} size={40} color={hero.color} />
            </Animated.View>
          ) : (
            <ActivityIndicator size="large" color={theme.ink} />
          )}
        </Animated.View>

        <AppText variant="title" weight="bold" style={[styles.center, { writingDirection: writingDir }]}>
          {content.title}
        </AppText>
        {content.body ? (
          <AppText muted style={[styles.lead, { writingDirection: writingDir }]}>
            {content.body}
          </AppText>
        ) : null}

        {view !== "sending" ? (
          <Animated.View
            entering={enter}
            style={[styles.refBlock, { backgroundColor: theme.surface, borderColor: theme.line }]}
          >
            <View style={styles.refTop}>
              <View style={styles.refCopy}>
                <AppText variant="caption" muted style={{ writingDirection: writingDir }}>
                  {t("result.refLabel")}
                </AppText>
                <AppText weight="bold" numberOfLines={1} style={styles.ref}>
                  {ref}
                </AppText>
              </View>
              <Pressable
                onPress={() => void copyRef()}
                accessibilityRole="button"
                accessibilityLabel={copied ? t("result.copied") : t("result.copy")}
                style={[styles.copyBtn, { borderColor: theme.line, backgroundColor: theme.bg }]}
              >
                <MaterialCommunityIcons name={copied ? "check" : "content-copy"} size={18} color={theme.ink} />
                <AppText variant="small" weight="medium" color={theme.ink}>
                  {copied ? t("result.copied") : t("result.copy")}
                </AppText>
              </Pressable>
            </View>

            <View style={[styles.divider, { backgroundColor: theme.line }]} />

            <View style={styles.steps}>
              {lines.map((line, index) => (
                <View key={line.text} style={[styles.step, index > 0 ? styles.stepGap : null]}>
                  <MaterialCommunityIcons name={line.name} size={20} color={line.color} />
                  <AppText style={[styles.stepText, { writingDirection: writingDir }]}>{line.text}</AppText>
                </View>
              ))}
            </View>
          </Animated.View>
        ) : null}

        {(view === "sent" || view === "queued") && report.serverStatus !== "resolved" ? (
          <AppText muted style={[styles.guidance, { writingDirection: writingDir }]}>
            {t("guidance.worsens")}
          </AppText>
        ) : null}

        <ScalePressable
          onPress={() => void Linking.openURL(`tel:${EMERGENCY_NUMBER}`)}
          accessibilityRole="button"
          accessibilityLabel={t("result.stillDanger", { number: EMERGENCY_NUMBER })}
          style={[styles.emergency, { backgroundColor: theme.emergencyBg, borderColor: theme.emergencyBorder }]}
        >
          <MaterialCommunityIcons name="phone" size={20} color={theme.emergencyText} />
          <AppText weight="semibold" color={theme.emergencyText} style={[styles.emergencyText, { writingDirection: writingDir }]}>
            {t("result.stillDanger", { number: EMERGENCY_NUMBER })}
          </AppText>
        </ScalePressable>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.md,
  },
  hero: {
    alignSelf: "center",
    marginBottom: space.xs,
  },
  center: {
    textAlign: "center",
  },
  lead: {
    textAlign: "center",
    fontSize: 15,
    lineHeight: 24,
    paddingHorizontal: space.md,
  },
  refBlock: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: space.lg,
    gap: space.md,
  },
  refTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  refCopy: {
    flex: 1,
    gap: 4,
  },
  ref: {
    fontSize: 22,
    letterSpacing: 1.2,
    writingDirection: "ltr",
    textAlign: "left",
  },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    alignSelf: "stretch",
  },
  steps: {
    gap: space.sm,
  },
  step: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: 28,
  },
  stepGap: {
    marginTop: 2,
  },
  stepText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 22,
  },
  guidance: {
    textAlign: "center",
    fontSize: 14,
    lineHeight: 22,
    paddingHorizontal: space.sm,
  },
  emergency: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    minHeight: 56,
  },
  emergencyText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 22,
  },
  actions: {
    gap: space.sm,
  },
  primaryBtn: {
    minHeight: 56,
    borderRadius: radius.lg,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  primaryLabel: {
    fontSize: 17,
  },
  secondaryLink: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingVertical: space.sm,
  },
  secondaryLabel: {
    fontSize: 16,
  },
});
