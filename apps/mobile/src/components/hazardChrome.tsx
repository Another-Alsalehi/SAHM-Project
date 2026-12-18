import { StyleSheet, View } from "react-native";
import type { HazardType } from "../core/types";
import type { Theme } from "../theme";
import { HazardGlyph } from "./hazards";

export const HAZARD_ACCENT: Record<HazardType, keyof Theme> = {
  flood: "hazardFlood",
  storm: "hazardStorm",
  landslide: "hazardLandslide",
  fire: "hazardFire",
  medical: "hazardMedical",
  other: "hazardOther",
};

/** Mix a hex colour toward white. Amount 0 keeps the colour; 1 is white. */
export function mixWhite(hex: string, amount: number): string {
  const h = hex.replace("#", "");
  const channel = (i: number) => parseInt(h.slice(i, i + 2), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return `#${[mix(channel(0)), mix(channel(2)), mix(channel(4))].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const channel = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return `rgba(${channel(0)},${channel(2)},${channel(4)},${alpha})`;
}

/** The 64 dp icon badge used on confirm and related screens. */
export function HazardBadge({ hazard, accent }: { hazard: HazardType; accent: string }) {
  const iconColor = hazard === "medical" ? accent : mixWhite(accent, 0.82);
  return (
    <View
      style={[styles.badge, { backgroundColor: withAlpha(accent, 0.2), borderColor: accent }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <HazardGlyph hazard={hazard} size={46} color={iconColor} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    width: 64,
    height: 64,
    borderRadius: 18,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
});
