import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import type { HazardType } from "../core/types";

type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

export const HAZARD_ICON: Record<HazardType, IconName> = {
  flood: "home-flood",
  storm: "weather-windy",
  landslide: "landslide",
  fire: "fire",
  medical: "heart-pulse",
  other: "alert-octagon",
};

/** Saturated tiles as in the reference design; each tile also carries an icon and a text label. */
export const HAZARD_COLOR: Record<HazardType, string> = {
  flood: "#21507E",
  storm: "#5A139A",
  landslide: "#7A4B00",
  fire: "#C8325A",
  medical: "#1F6F80",
  other: "#4F5E6B",
};

/** Hazard mark used on tiles, cards, and confirm. */
export function HazardGlyph(props: { hazard: HazardType; size: number; color: string; crescentColor?: string }) {
  void props.crescentColor;
  return <MaterialCommunityIcons name={HAZARD_ICON[props.hazard]} size={props.size} color={props.color} />;
}
