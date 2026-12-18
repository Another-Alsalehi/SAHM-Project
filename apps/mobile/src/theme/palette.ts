/**
 * Every colour, radius and space used by the app lives here.
 * Hazard tiles always pair a neon accent with an icon and a text label.
 * The navy end of each tile (tileScrim) keeps white labels at well above 4.5:1.
 */

/** Neon accent per hazard. Same in light and dark so the tiles match the reference. */
export const hazardAccent = {
  flood: "#3D9BFF",
  storm: "#C084FC",
  landslide: "#FFB020",
  fire: "#FF4D5A",
  medical: "#2EE6D0",
  other: "#C5CED8",
} as const;

/** Dark end of the tile overlay. White on this colour is well above 4.5:1. */
export const tileScrim = "#070D18";
export const tileLabel = "#FFFFFF";

const shared = {
  ...{
    hazardFlood: hazardAccent.flood,
    hazardStorm: hazardAccent.storm,
    hazardLandslide: hazardAccent.landslide,
    hazardFire: hazardAccent.fire,
    hazardMedical: hazardAccent.medical,
    hazardOther: hazardAccent.other,
  },
  tileLabel,
  tileScrim,
  emergencyBg: "#2A0C14",
  emergencyBorder: "#FF4D5A",
  emergencyText: "#FFF6F7",
  online: "#3DDC97",
  chipBg: "#102033",
  chipText: "#E8F2FA",
};

export const light = {
  bg: "#F3F5F7",
  bgTop: "#F7FAFD",
  bgBottom: "#E6EDF5",
  surface: "#FFFFFF",
  surface2: "#E9EDF1",
  glass: "#FFFFFF",
  glassBorder: "#D5DCE3",
  ink: "#13202C",
  ink2: "#4B5B69",
  line: "#D5DCE3",
  focus: "#21507E",
  crimson: "#C8325A",
  navy: "#21507E",
  purple: "#5A139A",
  green: "#367A3C",
  amber: "#8A5300",
  amberBg: "#FFF1D6",
  danger: "#B3261E",
  dangerBg: "#FDE7E5",
  onColor: "#FFFFFF",
  ...shared,
};
export type Theme = typeof light;

export const dark: Theme = {
  bg: "#070D18",
  bgTop: "#121A30",
  bgBottom: "#070D18",
  surface: "#121A2C",
  surface2: "#1A2436",
  glass: "#152033",
  glassBorder: "#2C3E58",
  ink: "#EAF0F5",
  ink2: "#A3B2C0",
  line: "#2B3947",
  focus: "#7DB4E8",
  crimson: "#B82A52",
  navy: "#2A6299",
  purple: "#6B24B3",
  green: "#2F6C35",
  amber: "#FFCB6B",
  amberBg: "#3A2C0E",
  danger: "#FF8A80",
  dangerBg: "#3B1512",
  onColor: "#FFFFFF",
  ...shared,
};

export function paletteFor(scheme: "light" | "dark"): Theme {
  return scheme === "dark" ? dark : light;
}

export const radius = { sm: 10, md: 16, lg: 22, pill: 28 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
