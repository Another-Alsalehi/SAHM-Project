import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import type { ColorValue } from "react-native";
import { StyleSheet, Text, View } from "react-native";
import { useI18n } from "../../i18n";
import { useSync } from "../../state/SyncContext";
import { useTheme } from "../../theme";

export default function TabsLayout() {
  const { t } = useI18n();
  const theme = useTheme();
  const { queuedCount } = useSync();
  const icon = (name: "alarm-light" | "clipboard-text-outline" | "cog-outline") =>
    ({ color, size }: { color: ColorValue; size: number }) => (
      <MaterialCommunityIcons name={name} size={size} color={typeof color === "string" ? color : theme.ink2} />
    );
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.scheme === "light" ? theme.crimson : theme.hazardFire,
        tabBarInactiveTintColor: theme.ink2,
        tabBarStyle: {
          backgroundColor: theme.surface,
          borderTopColor: theme.line,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          overflow: "hidden",
          minHeight: 64,
          paddingTop: 6,
          paddingBottom: 8,
        },
        tabBarItemStyle: { minHeight: 48 },
        tabBarLabel: ({ color, focused, children }) => (
          <View style={styles.labelWrap}>
            <Text style={{ color, fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 12 }}>{children}</Text>
            <View style={[styles.underline, { backgroundColor: focused ? color : "transparent" }]} />
          </View>
        ),
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("tab.report"), tabBarIcon: icon("alarm-light") }} />
      <Tabs.Screen
        name="reports"
        options={{ title: t("tab.reports"), tabBarIcon: icon("clipboard-text-outline"), tabBarBadge: queuedCount > 0 ? queuedCount : undefined }}
      />
      <Tabs.Screen name="settings" options={{ title: t("tab.settings"), tabBarIcon: icon("cog-outline") }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  labelWrap: { alignItems: "center", minHeight: 22 },
  underline: { marginTop: 3, height: 2, width: 22, borderRadius: 1 },
});
