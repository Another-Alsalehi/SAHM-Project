import { AppText } from "./AppText";
import { useI18n } from "../i18n";
import { EMERGENCY_NUMBER } from "../services/config";

/** Fixed emergency line on every blocking location/map failure. Number from EMERGENCY_NUMBER. */
export function EmergencyLine() {
  const { t, isRTL } = useI18n();
  return (
    <AppText
      variant="small"
      weight="semibold"
      style={{ marginTop: 6, writingDirection: isRTL ? "rtl" : "ltr" }}
    >
      {t("confirm.emergencyLine", { number: EMERGENCY_NUMBER })}
    </AppText>
  );
}
