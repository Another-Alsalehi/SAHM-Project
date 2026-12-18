import { useMemo, useRef } from "react";
import { StyleSheet } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { LEAFLET_VERSION, OMAN_DEFAULT_CENTER } from "../core/location";
import { API_URL } from "../services/config";
import { LEAFLET_CSS, LEAFLET_JS } from "../vendor/leaflet/assets";

export { LEAFLET_VERSION };

/** Tile URL the picker loads. Only z/x/y placeholders — no lat/lng query string. */
export function mapPickerTileUrlTemplate(apiBase: string = API_URL): string {
  return `${apiBase.replace(/\/$/, "")}/api/tiles/{z}/{x}/{y}.png`;
}

export interface MapPickerProps {
  latitude?: number;
  longitude?: number;
  onCenterChange: (coords: { latitude: number; longitude: number }) => void;
}

function leafletHtml(lat: number, lon: number, tileUrl: string): string {
  const startLat = Number.isFinite(lat) ? lat : OMAN_DEFAULT_CENTER.latitude;
  const startLon = Number.isFinite(lon) ? lon : OMAN_DEFAULT_CENTER.longitude;
  // Leaflet chrome stays LTR inside the WebView so zoom controls are not mirrored.
  // Tiles come from our API; a failed tile leaves a blank square and picking still works.
  return `<!DOCTYPE html>
<html dir="ltr" lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <style>${LEAFLET_CSS}</style>
  <style>
    html, body, #map { height: 100%; margin: 0; padding: 0; background: #dce6d4; }
    .leaflet-control-attribution { font-size: 11px; }
    .pin {
      position: absolute;
      top: 50%;
      left: 50%;
      width: 28px;
      height: 28px;
      margin-left: -14px;
      margin-top: -28px;
      z-index: 500;
      pointer-events: none;
    }
    .pin-dot {
      width: 18px;
      height: 18px;
      margin: 0 auto;
      border-radius: 50% 50% 50% 0;
      background: #C8325A;
      border: 2px solid #fff;
      transform: rotate(-45deg);
      box-shadow: 0 1px 4px rgba(0,0,0,0.4);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div class="pin" aria-hidden="true"><div class="pin-dot"></div></div>
  <script>${LEAFLET_JS}</script>
  <script>
    var map = L.map('map', { zoomControl: true, attributionControl: true }).setView([${startLat}, ${startLon}], 14);
    L.tileLayer(${JSON.stringify(tileUrl)}, {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    function emit() {
      var c = map.getCenter();
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ latitude: c.lat, longitude: c.lng }));
      }
    }
    map.on('moveend', emit);
    emit();
  </script>
</body>
</html>`;
}

export function MapPicker(props: MapPickerProps) {
  const lat = props.latitude ?? OMAN_DEFAULT_CENTER.latitude;
  const lon = props.longitude ?? OMAN_DEFAULT_CENTER.longitude;
  const html = useMemo(() => leafletHtml(lat, lon, mapPickerTileUrlTemplate()), [lat, lon]);
  const onCenterChange = useRef(props.onCenterChange);
  onCenterChange.current = props.onCenterChange;

  function onMessage(event: WebViewMessageEvent) {
    try {
      const data = JSON.parse(event.nativeEvent.data) as { latitude?: number; longitude?: number };
      if (typeof data.latitude === "number" && typeof data.longitude === "number") {
        onCenterChange.current({ latitude: data.latitude, longitude: data.longitude });
      }
    } catch {
      /* ignore malformed messages */
    }
  }

  return (
    <WebView
      originWhitelist={["*"]}
      source={{ html }}
      onMessage={onMessage}
      javaScriptEnabled
      setSupportMultipleWindows={false}
      style={styles.fill}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: "#dce6d4" },
});
