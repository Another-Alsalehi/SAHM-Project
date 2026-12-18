import { MaterialCommunityIcons } from "@expo/vector-icons";
import { I18nManager, StyleSheet, View } from "react-native";
import { useI18n } from "../i18n";
import { radius, space, useTheme } from "../theme";
import { AppText } from "./AppText";
import { withAlpha } from "./hazardChrome";
import { ScalePressable } from "./ScalePressable";

/** Header back control: outlined pill with a directional arrow and a “Back” / “رجوع” label. */
export function BackButton(props: { onPress: () => void; disabled?: boolean }) {
  const { t } = useI18n();
  const theme = useTheme();
  const label = t("common.back");
  const rtl = I18nManager.isRTL;
  return (
    <ScalePressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!props.disabled }}
      hitSlop={8}
      style={[
        styles.btn,
        {
          opacity: props.disabled ? 0.45 : 1,
          borderColor: theme.ink,
          backgroundColor: theme.surface,
        },
      ]}
    >
      <View style={[styles.glyph, { backgroundColor: withAlpha(theme.ink, 0.12) }]}>
        <MaterialCommunityIcons name={rtl ? "arrow-right-bold" : "arrow-left-bold"} size={18} color={theme.ink} />
      </View>
      <AppText weight="bold" style={styles.label}>
        {label}
      </AppText>
    </ScalePressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingVertical: 4,
    paddingStart: 4,
    paddingEnd: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1.5,
  },
  glyph: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: 15,
    lineHeight: 22,
  },
});
