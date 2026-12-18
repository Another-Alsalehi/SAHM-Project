import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";
import { useI18n } from "../i18n";
import { radius, space, useTheme } from "../theme";
import { AppText } from "./AppText";

/** Connection and battery from data the app already has. Not tappable. */
export function StatusStrip(props: { online: boolean; battery: number | null; queued: number }) {
  const { t } = useI18n();
  const theme = useTheme();
  const chip = (icon: React.ComponentProps<typeof MaterialCommunityIcons>["name"], text: string, color: string, key: string) => (
    <View
      key={key}
      style={[styles.chip, { backgroundColor: theme.chipBg, borderColor: color }]}
      accessible
      accessibilityLabel={text}
    >
      <MaterialCommunityIcons name={icon} size={16} color={color} />
      <AppText variant="caption" weight="semibold" color={theme.chipText}>{text}</AppText>
    </View>
  );
  return (
    <View style={styles.row} accessibilityRole="summary">
      {chip(props.online ? "wifi" : "wifi-off", props.online ? t("strip.online") : t("strip.offline"), props.online ? theme.online : theme.amber, "net")}
      {chip("battery-medium", props.battery === null ? t("strip.batteryUnknown") : t("strip.battery", { n: props.battery }), theme.chipText, "bat")}
      {props.queued > 0 ? chip("clock-outline", t("strip.waiting", { n: props.queued }), theme.amber, "q") : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
  },
});
