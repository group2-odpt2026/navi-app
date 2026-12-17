/**
 * 案内画面の地図（OpenStreetMap＋Leaflet）。OTPが返した経路の線をそのまま描く。
 */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { decodePolyline, type OtpLeg } from './otp';

const PRIMARY = '#2B7069';
const DEST = '#C4562B';

let map: L.Map | null = null;
let routeLayer: L.LayerGroup | null = null;
let bounds: L.LatLngBounds | null = null;

function ensureMap(): L.Map {
  if (map) return map;
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView([35.4658, 139.6223], 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  return map;
}

function dot(latlng: L.LatLngExpression, color: string, radius: number): L.CircleMarker {
  return L.circleMarker(latlng, { radius, color: '#FFFFFF', weight: 2.5, fillColor: color, fillOpacity: 1 });
}

function stopDot(latlng: L.LatLngExpression): L.CircleMarker {
  return L.circleMarker(latlng, { radius: 6, color: PRIMARY, weight: 3.5, fillColor: '#FFFFFF', fillOpacity: 1 });
}

/** ルートを描き直す */
export function drawRoute(legs: OtpLeg[]): void {
  const m = ensureMap();
  routeLayer!.clearLayers();
  const all: L.LatLng[] = [];

  for (const leg of legs) {
    const pts = leg.legGeometry?.points ? decodePolyline(leg.legGeometry.points) : [
      [leg.from.lat, leg.from.lon] as [number, number],
      [leg.to.lat, leg.to.lon] as [number, number],
    ];
    pts.forEach(p => all.push(L.latLng(p[0], p[1])));
    if (leg.transitLeg) {
      // 白いふちどり＋本体の2本で、背景の道路と見分けやすくする
      L.polyline(pts, { color: '#FFFFFF', weight: 10, opacity: 1 }).addTo(routeLayer!);
      L.polyline(pts, { color: PRIMARY, weight: 6, opacity: 1 }).addTo(routeLayer!);
      stopDot([leg.from.lat, leg.from.lon]).bindTooltip(leg.from.name).addTo(routeLayer!);
      stopDot([leg.to.lat, leg.to.lon]).bindTooltip(leg.to.name).addTo(routeLayer!);
    } else {
      L.polyline(pts, { color: PRIMARY, weight: 5, opacity: 0.9, dashArray: '2 9', lineCap: 'round' }).addTo(routeLayer!);
    }
  }

  const first = legs[0];
  const last = legs[legs.length - 1];
  if (first) dot([first.from.lat, first.from.lon], PRIMARY, 8).addTo(routeLayer!);
  if (last) dot([last.to.lat, last.to.lon], DEST, 9).addTo(routeLayer!);

  bounds = all.length ? L.latLngBounds(all) : null;
  m.invalidateSize();
  recenter();
}

/** ルート全体が、下から出ているシートに隠れないように収める */
export function recenter(): void {
  if (!map || !bounds) return;
  const container = map.getContainer().getBoundingClientRect();
  const sheet = document.getElementById('detail-sheet')!.getBoundingClientRect();
  const hidden = Math.max(0, container.bottom - sheet.top);
  map.fitBounds(bounds, { paddingTopLeft: [32, 90], paddingBottomRight: [32, hidden + 32] });
}

export function zoom(delta: number): void {
  if (!map) return;
  if (delta > 0) map.zoomIn();
  else map.zoomOut();
}

export function refreshSize(): void {
  map?.invalidateSize();
}

/** 地図そのもの（現在地の表示などで使う）。まだ作っていなければ null */
export function leafletMap(): L.Map | null {
  return map;
}
