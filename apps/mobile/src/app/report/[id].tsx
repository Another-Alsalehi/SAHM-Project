import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { AppText } from "../../components/AppText";
import { BackButton } from "../../components/BackButton";
import { Button } from "../../components/Button";
import { HAZARD_COLOR, HazardGlyph } from "../../components/hazards";
import { Screen } from "../../components/Screen";
import { StatusProgressBar } from "../../components/StatusProgressBar";
import { EmptyState } from "../../components/StateViews";
import { delaySeconds, shortRef } from "../../core/report";
import { useI18n } from "../../i18n";
import { useSync } from "../../state/SyncContext";
import { radius, space, useTheme } from "../../theme";

function Field({ label, children }: { label: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.field, { borderBottomColor: theme.line }]}>
      <AppText variant="caption" muted>
        {label}
      </AppText>
      {children}
    </View>
  );
}

export default function ReportDetail() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { t, lang, formatAgo, formatDateTime, formatDuration } = useI18n();
  const theme = useTheme();
  const router = useRouter();
  const { reports, loaded, retryRejected } = useSync();
  const writingDir = lang === "ar" ? "rtl" : "ltr";

  if (!id) return <Redirect href="/reports" />;

  const report = reports.find((r) => r.id === id);

  if (loaded && !report) {
    return (
      <Screen scroll={false} edges={["top", "bottom"]}>
        <EmptyState
          icon="file-question-outline"
          title={t("result.notFound")}
          action={{ label: t("result.viewReports"), onPress: () => router.replace("/reports") }}
        />
      </Screen>
    );
  }

  if (!report) {
    return (
      <Screen scroll={false} edges={["top", "bottom"]}>
        <View style={styles.loading}>
          <AppText muted>{t("reports.loading")}</AppText>
        </View>
      </Screen>
    );
  }

  const syncLabel =
    report.delivery === "queued"
      ? t("delivery.queued")
      : report.delivery === "rejected"
        ? t("delivery.rejected")
        : t(`status.${report.serverStatus ?? "new"}` as const);

  const coords =
    report.latitude != null && report.longitude != null
      ? `${report.latitude.toFixed(5)}, ${report.longitude.toFixed(5)}`
      : null;

  const delay = delaySeconds(report);
  const timing =
    delay === null
      ? null
      : delay >= 10 || report.attempts > 0
        ? t("reports.receivedLate", { d: formatDuration(delay) })
        : t("reports.receivedNow");

  return (
    <Screen
      edges={["top", "bottom"]}
      footer={
        report.delivery === "rejected" ? (
          <Button label={t("reports.tryAgain")} onPress={() => void retryRejected(report.id)} />
        ) : undefined
      }
    >
      <View style={styles.topBar}>
        <BackButton onPress={() => router.back()} />
        <AppText variant="title" weight="bold" accessibilityRole="header" style={styles.topTitle}>
          {t("detail.title")}
        </AppText>
        <View style={styles.back} />
      </View>

      <View style={[styles.hero, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <View style={[styles.heroIcon, { backgroundColor: HAZARD_COLOR[report.hazardType] }]}>
          <HazardGlyph
            hazard={report.hazardType}
            size={28}
            color="#FFFFFF"
            crescentColor={HAZARD_COLOR[report.hazardType]}
          />
        </View>
        <View style={styles.heroCopy}>
          <AppText weight="bold" style={{ writingDirection: writingDir }}>
            {t(`hazard.${report.hazardType}` as const)}
          </AppText>
          <AppText variant="caption" muted>
            {t("reports.ref", { ref: shortRef(report.id) })}
          </AppText>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <Field label={t("detail.description")}>
          <AppText style={{ writingDirection: writingDir }}>
            {report.description?.trim() ? report.description : t("detail.noDescription")}
          </AppText>
        </Field>

        <Field label={t("detail.hazard")}>
          <AppText weight="medium" style={{ writingDirection: writingDir }}>
            {t(`hazard.${report.hazardType}` as const)}
          </AppText>
        </Field>

        <Field label={t("detail.coordinates")}>
          {coords ? (
            <>
              <AppText style={styles.mono}>{coords}</AppText>
              {report.accuracyM != null ? (
                <AppText variant="caption" muted>
                  {t("detail.accuracy", { n: Math.round(report.accuracyM) })} ·{" "}
                  {t(`detail.locationSource.${report.locationSource}` as const)}
                </AppText>
              ) : (
                <AppText variant="caption" muted>
                  {t(`detail.locationSource.${report.locationSource}` as const)}
                </AppText>
              )}
            </>
          ) : (
            <AppText muted>{t("reports.noLocation")}</AppText>
          )}
        </Field>

        <Field label={t("detail.createdAt")}>
          <AppText>{formatDateTime(report.createdAt)}</AppText>
          <AppText variant="caption" muted>
            {t("reports.created", { time: formatAgo(report.createdAt) })}
          </AppText>
        </Field>

        <Field label={t("detail.syncStatus")}>
          <AppText weight="medium" style={{ writingDirection: writingDir }}>
            {syncLabel}
          </AppText>
          {timing ? (
            <AppText variant="caption" muted style={{ writingDirection: writingDir }}>
              {timing}
            </AppText>
          ) : null}
          {report.delivery !== "rejected" ? (
            <View style={styles.progress}>
              <StatusProgressBar delivery={report.delivery} serverStatus={report.serverStatus} />
            </View>
          ) : null}
        </Field>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <AppText weight="semibold" style={{ writingDirection: writingDir }}>
          {t("detail.attemptsLog")}
        </AppText>

        <View style={styles.logRow}>
          <MaterialCommunityIcons name="send-clock-outline" size={18} color={theme.ink2} />
          <AppText style={[styles.logText, { writingDirection: writingDir }]}>
            {report.attempts > 0
              ? t("detail.attemptsCount", { n: report.attempts })
              : t("detail.attemptsNone")}
          </AppText>
        </View>

        {report.lastError ? (
          <View style={styles.logRow}>
            <MaterialCommunityIcons name="alert-outline" size={18} color={theme.danger} />
            <View style={styles.logCopy}>
              <AppText variant="caption" muted>
                {t("detail.lastError")}
              </AppText>
              <AppText style={{ writingDirection: writingDir }}>{report.lastError}</AppText>
            </View>
          </View>
        ) : null}

        {report.delivery === "queued" && report.nextAttemptAt ? (
          <View style={styles.logRow}>
            <MaterialCommunityIcons name="timer-outline" size={18} color={theme.amber} />
            <View style={styles.logCopy}>
              <AppText variant="caption" muted>
                {t("detail.nextAttempt")}
              </AppText>
              <AppText>{formatDateTime(new Date(report.nextAttemptAt).toISOString())}</AppText>
            </View>
          </View>
        ) : null}

        {report.sentAt ? (
          <View style={styles.logRow}>
            <MaterialCommunityIcons name="upload-outline" size={18} color={theme.green} />
            <View style={styles.logCopy}>
              <AppText variant="caption" muted>
                {t("detail.sentAt")}
              </AppText>
              <AppText>{formatDateTime(report.sentAt)}</AppText>
            </View>
          </View>
        ) : null}

        {report.receivedAt ? (
          <View style={styles.logRow}>
            <MaterialCommunityIcons name="inbox-arrow-down-outline" size={18} color={theme.green} />
            <View style={styles.logCopy}>
              <AppText variant="caption" muted>
                {t("detail.receivedAt")}
              </AppText>
              <AppText>{formatDateTime(report.receivedAt)}</AppText>
            </View>
          </View>
        ) : null}
      </View>

      {report.serverStatus !== "resolved" && report.delivery !== "rejected" ? (
        <AppText weight="medium" color={theme.ink} style={[styles.guidance, { writingDirection: writingDir }]}>
          {t("guidance.worsens")}
        </AppText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    marginBottom: space.sm,
  },
  back: {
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
  hero: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: space.md,
  },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  heroCopy: {
    flex: 1,
    gap: 2,
  },
  card: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
    marginBottom: space.md,
    gap: space.xs,
  },
  field: {
    gap: 4,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  mono: {
    writingDirection: "ltr",
    textAlign: "left",
    letterSpacing: 0.3,
  },
  progress: {
    marginTop: space.sm,
  },
  logRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
    paddingVertical: space.sm,
  },
  logCopy: {
    flex: 1,
    gap: 2,
  },
  logText: {
    flex: 1,
  },
  guidance: {
    marginTop: space.xs,
    marginBottom: space.md,
    paddingHorizontal: space.xs,
    fontSize: 15,
    lineHeight: 24,
  },
});
