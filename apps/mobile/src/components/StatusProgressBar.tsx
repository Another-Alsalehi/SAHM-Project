import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { progressIndexForReport, STATUS_PROGRESS_STEPS } from "../core/statusProgress";
import type { DeliveryState, ServerStatus } from "../core/types";
import { useI18n, type Key } from "../i18n";
import { useTheme } from "../theme";
import { AppText } from "./AppText";
import { useReduceMotion } from "./useReduceMotion";

const STEP_LABEL: Record<(typeof STATUS_PROGRESS_STEPS)[number], Key> = {
  new: "status.new",
  acknowledged: "status.acknowledged",
  dispatched: "status.dispatched",
  resolved: "status.resolved",
};

/** Simple 4-step bar of statuses already returned by GET /api/reports/status. Text labels, not colour alone. */
export function StatusProgressBar(props: {
  delivery: DeliveryState;
  serverStatus: ServerStatus | null;
}) {
  const { t } = useI18n();
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const opacity = useSharedValue(reduceMotion ? 1 : 0);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));

  const index = progressIndexForReport({
    delivery: props.delivery,
    serverStatus: props.serverStatus,
  });

  useEffect(() => {
    if (reduceMotion) {
      opacity.value = 1;
      return;
    }
    opacity.value = 0;
    opacity.value = withTiming(1, { duration: 180 });
  }, [index, props.delivery, reduceMotion, opacity]);

  if (props.delivery === "queued") {
    return (
      <AppText variant="caption" muted accessibilityRole="text">
        {t("delivery.queued")}
      </AppText>
    );
  }

  if (index == null) return null;

  const labels = STATUS_PROGRESS_STEPS.map((step) => t(STEP_LABEL[step]));

  return (
    <Animated.View
      style={fade}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={`${t("reports.progress")}: ${labels[index]}`}
    >
      <View style={styles.row}>
        {STATUS_PROGRESS_STEPS.map((step, i) => {
          const on = i <= index;
          const current = i === index;
          return (
            <View key={step} style={styles.step}>
              <View style={styles.dotRow}>
                {i > 0 ? (
                  <View
                    style={[styles.connector, { backgroundColor: i <= index ? theme.navy : theme.line }]}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  />
                ) : (
                  <View style={styles.connectorSpacer} />
                )}
                <View
                  style={[
                    styles.dot,
                    {
                      backgroundColor: on ? theme.navy : theme.surface2,
                      borderColor: on ? theme.navy : theme.line,
                    },
                  ]}
                />
                {i < STATUS_PROGRESS_STEPS.length - 1 ? (
                  <View
                    style={[styles.connector, { backgroundColor: i < index ? theme.navy : theme.line }]}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  />
                ) : (
                  <View style={styles.connectorSpacer} />
                )}
              </View>
              <AppText
                variant="caption"
                weight={current ? "semibold" : "regular"}
                color={on ? theme.ink : theme.ink2}
                style={styles.label}
              >
                {t(STEP_LABEL[step])}
              </AppText>
            </View>
          );
        })}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start" },
  step: { flex: 1, alignItems: "center", gap: 6 },
  dotRow: { flexDirection: "row", alignItems: "center", width: "100%", height: 14 },
  connector: { flex: 1, height: 2, borderRadius: 1 },
  connectorSpacer: { flex: 1 },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  label: { textAlign: "center", paddingHorizontal: 2 },
});
