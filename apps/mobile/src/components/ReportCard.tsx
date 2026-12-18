import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { I18nManager, Pressable, StyleSheet, View } from "react-native";
import type { LocalReport } from "../core/types";
import { useI18n } from "../i18n";
import { radius, space, useTheme } from "../theme";
import { AppText } from "./AppText";
import { HAZARD_COLOR, HazardGlyph } from "./hazards";

type Icon = ComponentProps<typeof MaterialCommunityIcons>["name"];

export function ReportCard({ report, onPress }: { report: LocalReport; onPress: () => void }) {
  const { t, formatAgo } = useI18n();
  const theme = useTheme();
  const rtl = I18nManager.isRTL;
  const hazardLabel = t(`hazard.${report.hazardType}` as const);

  const chip: { icon: Icon; color: string; label: string } =
    report.delivery === "queued"
      ? { icon: "clock-outline", color: theme.amber, label: t("delivery.queued") }
      : report.delivery === "rejected"
        ? { icon: "alert-circle-outline", color: theme.danger, label: t("delivery.rejected") }
        : {
            icon:
              report.serverStatus === "resolved"
                ? "check-circle-outline"
                : report.serverStatus === "dispatched"
                  ? "truck-fast-outline"
                  : report.serverStatus === "acknowledged"
                    ? "eye-outline"
                    : "inbox-arrow-down-outline",
            color: report.serverStatus === "resolved" ? theme.green : theme.navy,
            label: t(`status.${report.serverStatus ?? "new"}` as const),
          };

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${hazardLabel}, ${chip.label}`}
      accessibilityHint={t("reports.openDetails")}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: theme.surface, borderColor: theme.line, opacity: pressed ? 0.92 : 1 },
      ]}
    >
      <View style={[styles.icon, { backgroundColor: HAZARD_COLOR[report.hazardType] }]}>
        <HazardGlyph
          hazard={report.hazardType}
          size={24}
          color="#FFFFFF"
          crescentColor={HAZARD_COLOR[report.hazardType]}
        />
      </View>
      <View style={styles.copy}>
        <AppText weight="semibold" numberOfLines={1}>
          {hazardLabel}
        </AppText>
        <AppText variant="caption" muted numberOfLines={1}>
          {t("reports.created", { time: formatAgo(report.createdAt) })}
        </AppText>
        <View style={[styles.chip, { borderColor: chip.color }]}>
          <MaterialCommunityIcons name={chip.icon} size={14} color={chip.color} />
          <AppText variant="caption" weight="semibold" color={chip.color}>
            {chip.label}
          </AppText>
        </View>
      </View>
      <MaterialCommunityIcons name={rtl ? "chevron-left" : "chevron-right"} size={22} color={theme.ink2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  copy: {
    flex: 1,
    gap: 4,
  },
  chip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 2,
  },
});
