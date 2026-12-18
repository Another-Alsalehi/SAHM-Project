import { Stack, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, Dimensions, I18nManager, Image, View } from "react-native";
import { useReduceMotion } from "../components/useReduceMotion";
import { ErrorState } from "../components/StateViews";
import { I18nProvider, makeI18n, type Lang } from "../i18n";
import { useBootstrap } from "../state/bootstrap";
import { SyncProvider } from "../state/SyncContext";
import { ThemeProvider, useTheme } from "../theme";

void SplashScreen.preventAutoHideAsync();

/** Last line of defence: a crash must never hide the fact that saved reports are safe. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const i18n = makeI18n(I18nManager.isRTL ? "ar" : "en");
  void error;
  return (
    <ThemeProvider>
      <I18nProvider lang={i18n.lang}>
        <ErrorState title={i18n.t("common.errorTitle")} body={i18n.t("common.errorBody")} retryLabel={i18n.t("common.retry")} onRetry={retry} />
      </I18nProvider>
    </ThemeProvider>
  );
}

function Splash() {
  const theme = useTheme();
  const logoWidth = Math.min(Dimensions.get("window").width * 0.82, 340);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF", paddingHorizontal: 28 }}>
      <Image
        source={require("../../assets/sahm-logo.png")}
        style={{ width: logoWidth, height: logoWidth / (1114 / 537) }}
        resizeMode="contain"
        accessibilityLabel="SAHM"
        accessibilityIgnoresInvertColors
      />
      <ActivityIndicator size="large" color={theme.crimson} style={{ marginTop: 28 }} />
    </View>
  );
}

function BootstrappedApp() {
  const boot = useBootstrap();
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const [lang, setLang] = useState<Lang | null>(null);
  const [holdSplash, setHoldSplash] = useState(true);

  useEffect(() => {
    // Expo Go's native splash is the app name on white. Hide it as soon as JS
    // can paint the logo, instead of covering the logo until boot finishes.
    void SplashScreen.hideAsync();
  }, []);

  useEffect(() => {
    const ms = reduceMotion ? 0 : 1600;
    const id = setTimeout(() => setHoldSplash(false), ms);
    return () => clearTimeout(id);
  }, [reduceMotion]);

  const booting = boot.status === "loading" || boot.status === "restarting" || holdSplash;

  if (booting) return <Splash />;
  if (boot.status === "error") {
    const i18n = makeI18n(I18nManager.isRTL ? "ar" : "en");
    return (
      <I18nProvider lang={i18n.lang}>
        <ErrorState title={i18n.t("common.errorTitle")} body={i18n.t("common.errorBody")} retryLabel={i18n.t("common.retry")} onRetry={boot.retry} />
      </I18nProvider>
    );
  }

  const active = lang ?? boot.lang;
  return (
    <I18nProvider lang={active}>
      <SyncProvider database={boot.database} lang={active} oneTap={boot.oneTap} speakHazard={boot.speakHazard} onLangChange={setLang}>
        <StatusBar style={theme.scheme === "dark" ? "light" : "dark"} />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="confirm"
            options={{
              presentation: "card",
              animation: reduceMotion ? "none" : "fade_from_bottom",
              animationDuration: 230,
            }}
          />
          <Stack.Screen name="pick-map" options={{ presentation: "modal" }} />
          <Stack.Screen name="report/[id]" options={{ presentation: "card" }} />
          <Stack.Screen name="result" options={{ gestureEnabled: false }} />
        </Stack>
      </SyncProvider>
    </I18nProvider>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <BootstrappedApp />
    </ThemeProvider>
  );
}
