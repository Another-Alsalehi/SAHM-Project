import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, View, type ViewStyle } from "react-native";
import { radius, useTheme } from "../theme";
import { AppText } from "./AppText";
import { ScalePressable } from "./ScalePressable";

type Icon = ComponentProps<typeof MaterialCommunityIcons>["name"];

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger";
  icon?: Icon;
  busy?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
  accessibilityHint?: string;
}) {
  const theme = useTheme();
  const variant = props.variant ?? "primary";
  const bg = variant === "primary" ? theme.crimson : variant === "danger" ? theme.danger : "transparent";
  const fg = variant === "secondary" ? theme.ink : theme.onColor;
  const disabled = props.disabled || props.busy;
  const [down, setDown] = useState(false);
  return (
    <ScalePressable
      onPress={props.onPress}
      onPressIn={() => setDown(true)}
      onPressOut={() => setDown(false)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled: !!disabled, busy: !!props.busy }}
      style={[
        styles.base,
        {
          backgroundColor: bg,
          borderColor: variant === "secondary" ? theme.ink2 : bg,
          borderWidth: variant === "secondary" ? 2 : 1.5,
          opacity: disabled ? 0.55 : down ? 0.85 : 1,
        },
        props.style,
      ]}
    >
      <View style={styles.row}>
        {props.busy ? <ActivityIndicator color={fg} /> : props.icon ? <MaterialCommunityIcons name={props.icon} size={22} color={fg} /> : null}
        <AppText weight="bold" color={fg} style={styles.label}>
          {props.label}
        </AppText>
      </View>
    </ScalePressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 56, borderRadius: radius.md, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  label: { fontSize: 17 },
});
