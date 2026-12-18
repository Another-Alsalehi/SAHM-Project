import { Text, type TextProps, type TextStyle } from "react-native";
import { useTheme } from "../theme";

type Variant = "display" | "title" | "heading" | "body" | "small" | "caption";
type Weight = "regular" | "medium" | "semibold" | "bold";

const FONT: Record<Weight, string> = {
  regular: "IBMPlexSansArabic_400Regular",
  medium: "IBMPlexSansArabic_500Medium",
  semibold: "IBMPlexSansArabic_600SemiBold",
  bold: "IBMPlexSansArabic_700Bold",
};
const SIZE: Record<Variant, { fontSize: number; lineHeight: number; weight: Weight }> = {
  display: { fontSize: 30, lineHeight: 40, weight: "bold" },
  title: { fontSize: 24, lineHeight: 34, weight: "bold" },
  heading: { fontSize: 18, lineHeight: 28, weight: "semibold" },
  body: { fontSize: 16, lineHeight: 26, weight: "regular" },
  small: { fontSize: 14, lineHeight: 22, weight: "regular" },
  caption: { fontSize: 12, lineHeight: 18, weight: "regular" },
};

export interface AppTextProps extends TextProps {
  variant?: Variant;
  weight?: Weight;
  color?: string;
  muted?: boolean;
}

/** Every piece of text goes through here so the font, sizes and colours stay consistent. */
export function AppText({ variant = "body", weight, color, muted, style, ...rest }: AppTextProps) {
  const theme = useTheme();
  const v = SIZE[variant];
  const base: TextStyle = {
    fontFamily: FONT[weight ?? v.weight],
    fontSize: v.fontSize,
    lineHeight: v.lineHeight,
    color: color ?? (muted ? theme.ink2 : theme.ink),
    // Lets each string align by its own script (Arabic note inside an English UI, and vice versa).
    textAlign: "auto",
  };
  return <Text {...rest} style={[base, style]} />;
}
