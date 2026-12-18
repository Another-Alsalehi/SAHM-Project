import type { ComponentType } from "react";
import type { Key } from "../i18n";
import {
  IconClear,
  IconCloudy,
  IconFog,
  IconPartly,
  IconRain,
  IconSnow,
  IconStorm,
  IconUnknown,
  type WeatherIconProps,
} from "./weatherIcons";

export type WeatherIcon = ComponentType<WeatherIconProps>;

/** Map Open-Meteo WMO weather codes to a short label and an SVG glyph we draw in-repo. */
export function weatherCondition(code: number | null): { key: Key; Icon: WeatherIcon } {
  if (code == null || !Number.isFinite(code)) return { key: "weather.condUnknown", Icon: IconUnknown };
  if (code === 0) return { key: "weather.condClear", Icon: IconClear };
  if (code === 1 || code === 2) return { key: "weather.condPartly", Icon: IconPartly };
  if (code === 3) return { key: "weather.condCloudy", Icon: IconCloudy };
  if (code === 45 || code === 48) return { key: "weather.condFog", Icon: IconFog };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { key: "weather.condRain", Icon: IconRain };
  if (code >= 71 && code <= 77) return { key: "weather.condSnow", Icon: IconSnow };
  if (code >= 95 && code <= 99) return { key: "weather.condStorm", Icon: IconStorm };
  return { key: "weather.condUnknown", Icon: IconUnknown };
}
