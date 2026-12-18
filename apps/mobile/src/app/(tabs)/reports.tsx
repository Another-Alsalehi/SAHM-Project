import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText } from "../../components/AppText";
import { ReportCard } from "../../components/ReportCard";
import { Banner, EmptyState, LoadingState } from "../../components/StateViews";
import { REPORT_FILTERS, reportMatchesFilter, reportMatchesQuery, type ReportFilter } from "../../core/reportFilter";
import { useI18n, type Key } from "../../i18n";
import { useSync } from "../../state/SyncContext";
import { radius, space, useTheme } from "../../theme";

const FILTER_LABEL: Record<ReportFilter, Key> = {
  waiting: "reports.filterWaiting",
  sent: "reports.filterSent",
  received: "reports.filterReceived",
  resolved: "reports.filterResolved",
};

export default function MyReports() {
  const { t, isRTL, lang } = useI18n();
  const theme = useTheme();
  const router = useRouter();
  const { reports, loaded, refresh, statusError } = useSync();
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<ReportFilter | null>(null);
  const [query, setQuery] = useState("");

  const filtered = useMemo(
    () =>
      reports.filter((report) => {
        if (!reportMatchesFilter(report, filter)) return false;
        return reportMatchesQuery(report, query, [t(`hazard.${report.hazardType}` as const)]);
      }),
    [reports, filter, query, t],
  );

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  const emptyTitle =
    reports.length === 0
      ? t("reports.empty")
      : query.trim()
        ? t("reports.searchEmpty")
        : t("reports.filterEmpty");

  return (
    <SafeAreaView edges={["top"]} style={[styles.fill, { backgroundColor: theme.bg }]}>
      {!loaded ? (
        <LoadingState label={t("reports.loading")} />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(r) => r.id}
          contentContainerStyle={[styles.list, filtered.length === 0 && styles.fill]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={theme.navy} />}
          ListHeaderComponent={
            <View style={styles.header}>
              <View
                style={[
                  styles.titleBanner,
                  { backgroundColor: theme.surface, borderColor: theme.line },
                ]}
                accessibilityRole="header"
              >
                <MaterialCommunityIcons name="clipboard-text-outline" size={22} color={theme.navy} />
                <AppText
                  variant="heading"
                  weight="bold"
                  style={{ writingDirection: isRTL ? "rtl" : "ltr", letterSpacing: 0 }}
                >
                  {t("reports.title")}
                </AppText>
              </View>
              {statusError ? <Banner tone="warning" icon="wifi-alert">{t("reports.refreshError")}</Banner> : null}
              <View
                style={[
                  styles.search,
                  { backgroundColor: theme.surface, borderColor: theme.line },
                ]}
              >
                <MaterialCommunityIcons name="magnify" size={20} color={theme.ink2} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t("reports.search")}
                  placeholderTextColor={theme.ink2}
                  accessibilityLabel={t("reports.search")}
                  autoCorrect={false}
                  autoCapitalize="none"
                  clearButtonMode="while-editing"
                  style={[
                    styles.searchInput,
                    {
                      color: theme.ink,
                      fontFamily: "IBMPlexSansArabic_400Regular",
                      writingDirection: isRTL ? "rtl" : "ltr",
                    },
                  ]}
                  textAlign={lang === "ar" ? "right" : "left"}
                />
                {query.length > 0 ? (
                  <Pressable
                    onPress={() => setQuery("")}
                    accessibilityRole="button"
                    accessibilityLabel={t("reports.search")}
                    hitSlop={8}
                  >
                    <MaterialCommunityIcons name="close-circle" size={18} color={theme.ink2} />
                  </Pressable>
                ) : null}
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filters}
                accessibilityRole="tablist"
              >
                {REPORT_FILTERS.map((key) => {
                  const selected = filter === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setFilter((current) => (current === key ? null : key))}
                      accessibilityRole="tab"
                      accessibilityState={{ selected }}
                      accessibilityLabel={t(FILTER_LABEL[key])}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected ? theme.crimson : theme.surface,
                          borderColor: selected ? theme.crimson : theme.line,
                        },
                      ]}
                    >
                      <AppText
                        variant="small"
                        weight="semibold"
                        color={selected ? theme.onColor : theme.ink}
                        numberOfLines={1}
                      >
                        {t(FILTER_LABEL[key])}
                      </AppText>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          }
          ListEmptyComponent={
            reports.length === 0 ? (
              <EmptyState
                icon="clipboard-text-outline"
                title={t("reports.empty")}
                body={t("reports.emptyHint")}
                action={{ label: t("reports.emptyCta"), onPress: () => router.navigate("/") }}
              />
            ) : (
              <EmptyState icon={query.trim() ? "magnify" : "filter-outline"} title={emptyTitle} />
            )
          }
          renderItem={({ item }) => (
            <ReportCard
              report={item}
              onPress={() => router.push({ pathname: "/report/[id]", params: { id: item.id } })}
            />
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { padding: space.lg, gap: space.md },
  header: { gap: space.md },
  titleBanner: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    minHeight: 48,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    maxWidth: "100%",
  },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    minHeight: 48,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    lineHeight: 22,
    paddingVertical: space.sm,
  },
  filters: {
    flexDirection: "row",
    gap: space.sm,
    paddingVertical: 2,
  },
  chip: {
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: 40,
    justifyContent: "center",
  },
});
