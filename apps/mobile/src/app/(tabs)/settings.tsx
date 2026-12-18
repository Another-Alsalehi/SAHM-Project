import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { I18nManager, Linking, Pressable, StyleSheet, Switch, View } from "react-native";
import { useCallback, useEffect, useState } from "react";
import { AppText } from "../../components/AppText";
import { Button } from "../../components/Button";
import { Screen } from "../../components/Screen";
import { Banner } from "../../components/StateViews";
import { useI18n, type Key, type Lang } from "../../i18n";
import type { EncryptionState } from "../../data/encryption";
import { API_URL, APP_VERSION, EMERGENCY_NUMBER, IS_SECURE_URL } from "../../services/config";
import { locationPermission, requestLocationPermission, type PermissionState } from "../../services/device";
import { useSync } from "../../state/SyncContext";
import type { ThemePreference } from "../../state/preferencesLogic";
import { radius, space, useTheme } from "../../theme";

type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

function Section(props: { title: string; icon: IconName; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <View style={[styles.sectionIcon, { backgroundColor: `${theme.navy}26` }]}>
          <MaterialCommunityIcons name={props.icon} size={18} color={theme.navy} />
        </View>
        <AppText variant="heading" accessibilityRole="header" style={styles.sectionTitle}>
          {props.title}
        </AppText>
      </View>
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>{props.children}</View>
    </View>
  );
}

function ChoiceChip(props: {
  label: string;
  icon: IconName;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const on = props.selected;
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on, disabled: props.disabled }}
      accessibilityLabel={props.label}
      style={[
        styles.choice,
        {
          backgroundColor: on ? theme.navy : theme.surface2,
          borderColor: on ? theme.focus : theme.line,
        },
      ]}
    >
      <View
        style={[
          styles.choiceIcon,
          { backgroundColor: on ? "rgba(255,255,255,0.16)" : `${theme.navy}22` },
        ]}
      >
        <MaterialCommunityIcons name={props.icon} size={22} color={on ? theme.onColor : theme.navy} />
      </View>
      <AppText weight="semibold" color={on ? theme.onColor : theme.ink} style={styles.choiceLabel} numberOfLines={2}>
        {props.label}
      </AppText>
    </Pressable>
  );
}

function InfoRow(props: { icon: IconName; label: string; value?: string; valueColor?: string; valueLtr?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.infoRow}>
      <View style={[styles.rowIcon, { backgroundColor: theme.surface2 }]}>
        <MaterialCommunityIcons name={props.icon} size={18} color={theme.ink2} />
      </View>
      <AppText weight="medium" style={{ flex: 1 }}>
        {props.label}
      </AppText>
      {props.value ? (
        <AppText
          weight="semibold"
          color={props.valueColor ?? theme.ink}
          style={props.valueLtr ? { writingDirection: "ltr" } : undefined}
          numberOfLines={1}
        >
          {props.value}
        </AppText>
      ) : null}
    </View>
  );
}

export default function Settings() {
  const { t, isRTL } = useI18n();
  const theme = useTheme();
  const { preference, setThemePreference } = theme;
  const { lang, setLanguage, oneTap, setOneTap, speakHazard, setSpeakHazard, encryption } = useSync();
  const [permission, setPermission] = useState<PermissionState>("undetermined");
  const [switching, setSwitching] = useState(false);

  const encryptionView: Record<EncryptionState, { mark: string; tone: string; message: Key; icon: IconName }> = {
    encrypted: { mark: "✓", tone: theme.green, message: "settings.encryptedOn", icon: "lock-check-outline" },
    plaintext: { mark: "✗", tone: theme.danger, message: "settings.encryptedPlain", icon: "lock-open-alert-outline" },
    unsupported: { mark: "–", tone: theme.amber, message: "settings.encryptedOff", icon: "lock-off-outline" },
    empty: { mark: "–", tone: theme.amber, message: "settings.encryptedEmpty", icon: "lock-question" },
    unknown: { mark: "?", tone: theme.amber, message: "settings.encryptedUnknown", icon: "lock-question" },
  };
  const encryptionMeta = encryptionView[encryption.state];

  const load = useCallback(async () => setPermission(await locationPermission()), []);
  useEffect(() => {
    void load();
  }, [load]);

  const directionMatches = (value: Lang) => I18nManager.isRTL === (value === "ar");

  const pick = async (next: Lang) => {
    if (switching) return;
    if (next === lang && directionMatches(next)) return;
    setSwitching(true);
    try {
      await setLanguage(next);
    } finally {
      setSwitching(false);
    }
  };

  const pickTheme = async (next: ThemePreference) => {
    if (next === preference) return;
    await setThemePreference(next);
  };

  return (
    <Screen>
      <View
        style={[styles.pageTitle, { backgroundColor: theme.surface, borderColor: theme.line }]}
        accessibilityRole="header"
      >
        <MaterialCommunityIcons name="cog-outline" size={22} color={theme.navy} />
        <AppText variant="heading" weight="bold" style={{ writingDirection: isRTL ? "rtl" : "ltr", letterSpacing: 0 }}>
          {t("settings.title")}
        </AppText>
      </View>

      <Section title={t("settings.language")} icon="translate">
        <View style={styles.choiceRow} accessibilityRole="radiogroup">
          <ChoiceChip
            label={t("settings.arabic")}
            icon="abjad-arabic"
            selected={lang === "ar" && directionMatches("ar")}
            disabled={switching}
            onPress={() => void pick("ar")}
          />
          <ChoiceChip
            label={t("settings.english")}
            icon="alphabetical-variant"
            selected={lang === "en" && directionMatches("en")}
            disabled={switching}
            onPress={() => void pick("en")}
          />
        </View>
        <View style={[styles.noteRow, { backgroundColor: theme.surface2 }]}>
          <MaterialCommunityIcons name="information-outline" size={16} color={theme.ink2} />
          <AppText variant="caption" muted style={{ flex: 1 }}>
            {t("settings.languageRestart")}
          </AppText>
        </View>
      </Section>

      <Section title={t("settings.theme")} icon="palette-outline">
        <View style={styles.choiceRow} accessibilityRole="radiogroup">
          <ChoiceChip
            label={t("settings.themeLight")}
            icon="white-balance-sunny"
            selected={preference === "light"}
            onPress={() => void pickTheme("light")}
          />
          <ChoiceChip
            label={t("settings.themeDark")}
            icon="moon-waning-crescent"
            selected={preference === "dark"}
            onPress={() => void pickTheme("dark")}
          />
          <ChoiceChip
            label={t("settings.themeSystem")}
            icon="theme-light-dark"
            selected={preference === "system"}
            onPress={() => void pickTheme("system")}
          />
        </View>
      </Section>

      <Section title={t("settings.oneTap")} icon="gesture-tap">
        <View style={styles.between}>
          <View style={[styles.rowIcon, { backgroundColor: theme.surface2 }]}>
            <MaterialCommunityIcons name="flash-outline" size={18} color={theme.crimson} />
          </View>
          <AppText variant="small" muted style={{ flex: 1 }}>
            {t("settings.oneTapHelp")}
          </AppText>
          <Switch
            value={oneTap}
            onValueChange={(v) => void setOneTap(v)}
            accessibilityLabel={t("settings.oneTap")}
            trackColor={{ true: theme.crimson }}
          />
        </View>
      </Section>

      <Section title={t("settings.speakHazard")} icon="volume-high">
        <View style={styles.between}>
          <View style={[styles.rowIcon, { backgroundColor: theme.surface2 }]}>
            <MaterialCommunityIcons name="account-voice" size={18} color={theme.navy} />
          </View>
          <AppText variant="small" muted style={{ flex: 1 }}>
            {t("settings.speakHazard")}
          </AppText>
          <Switch
            value={speakHazard}
            onValueChange={(v) => void setSpeakHazard(v)}
            accessibilityLabel={t("settings.speakHazard")}
            trackColor={{ true: theme.crimson }}
          />
        </View>
      </Section>

      <Section title={t("settings.permissions")} icon="shield-key-outline">
        <InfoRow
          icon="map-marker-radius-outline"
          label={t("settings.location")}
          value={
            permission === "granted"
              ? t("settings.locationGranted")
              : permission === "denied"
                ? t("settings.locationDenied")
                : t("settings.locationAsk")
          }
          valueColor={permission === "granted" ? theme.green : theme.amber}
        />
        {permission !== "granted" ? (
          <Button
            variant="secondary"
            label={permission === "denied" ? t("confirm.openSettings") : t("confirm.allow")}
            onPress={() =>
              void (permission === "denied" ? Linking.openSettings() : requestLocationPermission().then(setPermission))
            }
          />
        ) : null}
      </Section>

      <Section title={t("settings.privacy")} icon="shield-lock-outline">
        <InfoRow
          icon={encryptionMeta.icon}
          label={t("settings.encrypted")}
          value={encryptionMeta.mark}
          valueColor={encryptionMeta.tone}
        />
        <AppText variant="small" muted>
          {t(encryptionMeta.message)}
        </AppText>
        {encryption.state === "plaintext" ? (
          <Banner tone="danger" icon="lock-open-alert-outline">
            {t("settings.encryptedPlain")}
          </Banner>
        ) : null}
        <View style={[styles.noteRow, { backgroundColor: theme.surface2 }]}>
          <MaterialCommunityIcons name="account-off-outline" size={16} color={theme.ink2} />
          <AppText variant="caption" muted style={{ flex: 1 }}>
            {t("settings.anonymous")}
          </AppText>
        </View>
      </Section>

      <Section title={t("settings.about")} icon="information-outline">
        <InfoRow icon="tag-outline" label={t("settings.version", { v: APP_VERSION })} />
        <InfoRow icon="server" label={t("settings.server")} value={API_URL} valueLtr />
        <InfoRow icon="phone-alert-outline" label={t("settings.emergency")} value={EMERGENCY_NUMBER} valueLtr />
        {!IS_SECURE_URL ? (
          <Banner tone="warning" icon="lock-open-alert-outline">
            {t("settings.insecure")}
          </Banner>
        ) : null}
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pageTitle: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    minHeight: 48,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: space.sm,
  },
  section: { gap: space.sm },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  sectionIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionTitle: { flexShrink: 1 },
  card: { borderWidth: 1, borderRadius: radius.lg, padding: space.lg, gap: space.md },
  between: { flexDirection: "row", alignItems: "center", gap: space.md },
  infoRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  noteRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
  },
  choiceRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: {
    flexGrow: 1,
    flexBasis: "30%",
    minWidth: 96,
    minHeight: 96,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.md,
    borderRadius: radius.md,
    borderWidth: 1.5,
  },
  choiceIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  choiceLabel: { textAlign: "center", fontSize: 13, lineHeight: 18 },
});
