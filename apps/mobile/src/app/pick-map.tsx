import NetInfo from "@react-native-community/netinfo";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { AppText } from "../components/AppText";
import { Button } from "../components/Button";
import { EmergencyLine } from "../components/EmergencyLine";
import { MapPicker } from "../components/MapPicker";
import { Screen } from "../components/Screen";
import { Banner } from "../components/StateViews";
import { OMAN_DEFAULT_CENTER, hasCoordinates } from "../core/location";
import { useI18n } from "../i18n";
import { publishManualPick } from "../state/manualPick";
import { space } from "../theme";

export default function PickMap() {
  const { t, isRTL } = useI18n();
  const router = useRouter();
  const params = useLocalSearchParams<{ lat?: string; lon?: string }>();
  const startLat = Number(params.lat);
  const startLon = Number(params.lon);
  const initial = hasCoordinates(startLat, startLon)
    ? { latitude: startLat, longitude: startLon }
    : { latitude: OMAN_DEFAULT_CENTER.latitude, longitude: OMAN_DEFAULT_CENTER.longitude };

  const [center, setCenter] = useState(initial);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    // Same rule as SyncContext: phone network path, not API health (localhost fails on device).
    const apply = (state: { isConnected: boolean | null; isInternetReachable: boolean | null }) => {
      setOnline(state.isConnected === true && state.isInternetReachable !== false);
    };
    const unsub = NetInfo.addEventListener(apply);
    void NetInfo.fetch().then(apply);
    return unsub;
  }, []);

  function confirm() {
    if (!online || !hasCoordinates(center.latitude, center.longitude)) return;
    publishManualPick({ latitude: center.latitude, longitude: center.longitude });
    router.back();
  }

  return (
    <Screen title={t("map.title")} edges={["top", "bottom"]} scroll={false} footer={
      <>
        <Button
          label={t("map.confirm")}
          icon="map-marker-check"
          onPress={confirm}
          disabled={!online}
          accessibilityHint={!online ? t("map.offline") : undefined}
        />
        <Button label={t("confirm.cancel")} variant="secondary" onPress={() => router.back()} />
      </>
    }>
      <View style={styles.body}>
        <AppText muted style={{ writingDirection: isRTL ? "rtl" : "ltr" }}>{t("map.help")}</AppText>
        {!online ? (
          <Banner tone="warning" icon="cloud-off-outline">
            <AppText variant="small" style={{ writingDirection: isRTL ? "rtl" : "ltr" }}>{t("map.offline")}</AppText>
            <EmergencyLine />
          </Banner>
        ) : (
          <View style={styles.map}>
            <MapPicker latitude={initial.latitude} longitude={initial.longitude} onCenterChange={setCenter} />
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, gap: space.md },
  map: { flex: 1, minHeight: 280, overflow: "hidden", borderRadius: 12 },
});
