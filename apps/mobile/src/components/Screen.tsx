import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View, type RefreshControlProps } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { space, useTheme } from "../theme";
import { AppText } from "./AppText";

export function Screen(props: {
  title?: string;
  children: ReactNode;
  scroll?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  footer?: ReactNode;
  edges?: Array<"top" | "bottom" | "left" | "right">;
  /** Painted behind the page. Pointer events are off so it never blocks taps. */
  backdrop?: ReactNode;
}) {
  const theme = useTheme();
  const body = (
    <View style={[styles.pad, props.scroll === false ? styles.fill : null]}>
      {props.title ? <AppText variant="title" accessibilityRole="header" style={{ marginBottom: space.lg }}>{props.title}</AppText> : null}
      {props.children}
    </View>
  );
  return (
    <SafeAreaView edges={props.edges ?? ["top"]} style={[styles.fill, { backgroundColor: theme.bg }]}>
      {props.backdrop ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          {props.backdrop}
        </View>
      ) : null}
      {props.scroll === false ? (
        <View style={styles.fill}>{body}</View>
      ) : (
        <ScrollView refreshControl={props.refreshControl} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: space.xxl }}>
          {body}
        </ScrollView>
      )}
      {props.footer ? <View style={[styles.footer, { backgroundColor: theme.bg, borderTopColor: theme.line }]}>{props.footer}</View> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pad: { padding: space.lg, gap: space.md },
  footer: { padding: space.lg, gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
