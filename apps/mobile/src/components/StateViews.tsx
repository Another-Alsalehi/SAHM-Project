import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import { ActivityIndicator, I18nManager, StyleSheet, View } from "react-native";
import { radius, space, useTheme } from "../theme";
import { AppText } from "./AppText";
import { Button } from "./Button";

type Icon = ComponentProps<typeof MaterialCommunityIcons>["name"];

export function EmptyState(props: { icon: Icon; title: string; body?: string; action?: { label: string; onPress: () => void } }) {
  const theme = useTheme();
  return (
    <View style={styles.center} accessibilityRole="summary">
      <MaterialCommunityIcons name={props.icon} size={56} color={theme.ink2} />
      <AppText variant="heading" style={styles.centerText}>{props.title}</AppText>
      {props.body ? <AppText muted style={styles.centerText}>{props.body}</AppText> : null}
      {props.action ? <Button label={props.action.label} onPress={props.action.onPress} style={{ alignSelf: "stretch", marginTop: space.md }} /> : null}
    </View>
  );
}

export function LoadingState({ label }: { label: string }) {
  const theme = useTheme();
  return (
    <View style={styles.center} accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator size="large" color={theme.navy} />
      <AppText muted>{label}</AppText>
    </View>
  );
}

export function ErrorState(props: { title: string; body: string; retryLabel: string; onRetry: () => void }) {
  const theme = useTheme();
  return (
    <View style={styles.center} accessibilityRole="alert">
      <MaterialCommunityIcons name="alert-circle-outline" size={56} color={theme.danger} />
      <AppText variant="heading" style={styles.centerText}>{props.title}</AppText>
      <AppText muted style={styles.centerText}>{props.body}</AppText>
      <Button label={props.retryLabel} onPress={props.onRetry} style={{ alignSelf: "stretch", marginTop: space.md }} />
    </View>
  );
}

export function Banner(props: { tone: "info" | "warning" | "danger"; icon: Icon; children: ReactNode }) {
  const theme = useTheme();
  const rtl = I18nManager.isRTL;
  const palette =
    props.tone === "warning"
      ? { bg: theme.amberBg, fg: theme.amber, border: theme.amber, iconBg: `${theme.amber}26` }
      : props.tone === "danger"
        ? { bg: theme.dangerBg, fg: theme.danger, border: theme.danger, iconBg: `${theme.danger}26` }
        : { bg: theme.surface2, fg: theme.ink, border: theme.line, iconBg: theme.surface };
  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
        },
      ]}
      accessibilityRole={props.tone === "danger" ? "alert" : undefined}
    >
      <View style={[styles.iconBadge, { backgroundColor: palette.iconBg }]}>
        <MaterialCommunityIcons name={props.icon} size={20} color={palette.fg} />
      </View>
      <View style={styles.bannerBody}>
        {typeof props.children === "string" ? (
          <AppText
            variant="small"
            weight="medium"
            color={palette.fg}
            style={{
              textAlign: rtl ? "right" : "left",
              writingDirection: rtl ? "rtl" : "ltr",
            }}
          >
            {props.children}
          </AppText>
        ) : (
          props.children
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.md, padding: space.xl },
  centerText: { textAlign: "center" },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  bannerBody: {
    flex: 1,
    flexShrink: 1,
    gap: 4,
    justifyContent: "center",
  },
});
