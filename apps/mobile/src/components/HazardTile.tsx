import { MaterialCommunityIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { I18nManager, StyleSheet, View } from "react-native";
import { hapticLight } from "../core/haptics";
import type { HazardType } from "../core/types";
import { useI18n } from "../i18n";
import { useTheme } from "../theme";
import { AppText } from "./AppText";
import { HAZARD_ACCENT, withAlpha } from "./hazardChrome";
import { HazardGlyph } from "./hazards";
import { ScalePressable } from "./ScalePressable";

/** Medical first so the emergency kit sits at the top of the home grid. */
export const HOME_HAZARDS: readonly HazardType[] = ["medical", "flood", "storm", "landslide", "fire", "other"];

export function HazardTile({
  hazard,
  onPress,
  disabled,
  oneTap,
}: {
  hazard: HazardType;
  onPress: () => void;
  disabled?: boolean;
  oneTap?: boolean;
}) {
  const { t } = useI18n();
  const theme = useTheme();
  const label = t(`hazard.${hazard}` as const);
  const accent = theme[HAZARD_ACCENT[hazard]];
  const rtl = I18nManager.isRTL;

  return (
    <ScalePressable
      onPress={() => {
        hapticLight();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[
        styles.outer,
        {
          opacity: disabled ? 0.5 : 1,
          shadowColor: accent,
        },
      ]}
    >
      <View style={[styles.tile, { borderColor: withAlpha(accent, 0.75), backgroundColor: theme.tileScrim }]}>
        <LinearGradient
          colors={[withAlpha(accent, 0.5), withAlpha(accent, 0.16), theme.tileScrim]}
          locations={[0, 0.48, 1]}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {/* Soft local atmosphere — no photos, no network. */}
        <View
          pointerEvents="none"
          style={[styles.blob, styles.blobLarge, { backgroundColor: withAlpha(accent, 0.28) }]}
        />
        <View
          pointerEvents="none"
          style={[styles.blob, styles.blobSmall, { backgroundColor: withAlpha(accent, 0.18) }]}
        />
        <LinearGradient
          colors={["rgba(255,255,255,0.28)", "rgba(255,255,255,0)"]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.topHighlight}
          pointerEvents="none"
        />
        <LinearGradient
          colors={["rgba(7,13,24,0)", "rgba(7,13,24,0.72)"]}
          locations={[0.38, 1]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View style={styles.content}>
          <View style={styles.iconWrap} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <HazardGlyph hazard={hazard} size={48} color={theme.tileLabel} />
          </View>
          <View style={styles.footer}>
            <AppText
              weight="bold"
              color={theme.tileLabel}
              numberOfLines={2}
              style={[styles.label, { textAlign: rtl ? "right" : "left" }]}
            >
              {label}
            </AppText>
            <View
              style={[styles.openHint, { borderColor: withAlpha(accent, 0.85), backgroundColor: withAlpha(accent, 0.22) }]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <MaterialCommunityIcons name={oneTap ? "flash" : "open-in-new"} size={16} color={theme.tileLabel} />
            </View>
          </View>
        </View>
      </View>
    </ScalePressable>
  );
}

const styles = StyleSheet.create({
  outer: {
    flexBasis: "47%",
    flexGrow: 1,
    minHeight: 168,
    borderRadius: 22,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 4,
  },
  tile: {
    flex: 1,
    minHeight: 168,
    borderRadius: 22,
    borderWidth: 1.5,
    overflow: "hidden",
  },
  blob: {
    position: "absolute",
    borderRadius: 999,
  },
  blobLarge: {
    width: 140,
    height: 140,
    top: -36,
    end: -28,
  },
  blobSmall: {
    width: 72,
    height: 72,
    bottom: 28,
    start: -18,
  },
  topHighlight: {
    position: "absolute",
    top: 0,
    left: 10,
    right: 10,
    height: 14,
  },
  content: {
    flex: 1,
    paddingTop: 16,
    paddingBottom: 12,
    paddingHorizontal: 14,
    justifyContent: "space-between",
  },
  iconWrap: {
    alignSelf: "center",
    marginTop: 4,
  },
  footer: {
    alignSelf: "stretch",
    minHeight: 44,
    justifyContent: "center",
    paddingEnd: 38,
  },
  label: {
    fontSize: 15,
    lineHeight: 21,
    letterSpacing: 0,
  },
  openHint: {
    position: "absolute",
    end: 0,
    bottom: 0,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
  },
});
