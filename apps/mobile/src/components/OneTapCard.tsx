import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Alert, Platform, StyleSheet, View } from "react-native";
import { useI18n } from "../i18n";
import { radius, space, useTheme } from "../theme";
import { AppText } from "./AppText";
import { ScalePressable } from "./ScalePressable";

/**
 * Home shortcut for the one-tap setting. Turning it on asks first, because one-tap
 * sends a report without the confirm screen; turning it off never asks.
 */
export function OneTapCard(props: { enabled: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  const { t, isRTL } = useI18n();
  const theme = useTheme();
  const writingDir = isRTL ? "rtl" : "ltr";
  const on = props.enabled;

  const askToEnable = () => {
    const title = t("home.oneTapConfirmTitle");
    const body = t("home.oneTapConfirmBody");
    // react-native-web has no Alert implementation.
    if (Platform.OS === "web") {
      if (globalThis.confirm?.(`${title}\n\n${body}`)) props.onChange(true);
      return;
    }
    Alert.alert(title, body, [
      { text: t("confirm.cancel"), style: "cancel" },
      { text: t("home.oneTapTurnOn"), onPress: () => props.onChange(true) },
    ]);
  };

  return (
    <ScalePressable
      onPress={() => (on ? props.onChange(false) : askToEnable())}
      disabled={props.disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: props.disabled }}
      accessibilityLabel={t("settings.oneTap")}
      accessibilityHint={t(on ? "home.oneTapOn" : "home.oneTapOff")}
      style={[
        styles.card,
        {
          backgroundColor: on ? `${theme.crimson}1F` : theme.surface,
          borderColor: on ? theme.crimson : theme.line,
        },
      ]}
    >
      <MaterialCommunityIcons name={on ? "flash" : "gesture-tap"} size={30} color={on ? theme.crimson : theme.focus} />
      <View style={styles.text}>
        <AppText weight="bold" style={[styles.title, { writingDirection: writingDir }]}>
          {t("settings.oneTap")}
        </AppText>
        <AppText variant="small" color={on ? theme.ink : theme.ink2} style={{ writingDirection: writingDir }}>
          {t(on ? "home.oneTapOn" : "home.oneTapOff")}
        </AppText>
      </View>
      {on ? (
        <View style={[styles.badge, { backgroundColor: theme.crimson }]}>
          <AppText variant="caption" weight="bold" color={theme.onColor}>
            {t("home.oneTapBadge")}
          </AppText>
        </View>
      ) : null}
    </ScalePressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: 72,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  text: { flex: 1, gap: 2 },
  title: { fontSize: 17, lineHeight: 24, letterSpacing: 0 },
  badge: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
});
