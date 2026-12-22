import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { decodePolyline, type OtpLeg } from "./otp";

const PRIMARY = "#10B981";
const PRIMARY_DARK = "#059669";
const MUTED = "#64748B";
const DEST = "#EA580C";

let map: L.Map | null = null;
let routeLayer: L.LayerGroup | null = null;
let bounds: L.LatLngBounds | null = null;
let currentLegs: OtpLeg[] = [];
let legPtsList: [number, number][][] = [];
let activeHighlightIndex: number | null = null;

function ensureMap(): L.Map {
  if (map) return map;
  map = L.map("map", { zoomControl: false, attributionControl: true }).setView([35.4658, 139.6223], 14);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors",
  }).addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  return map;
}

function dot(latlng: L.LatLngExpression, color: string, radius: number): L.CircleMarker {
  return L.circleMarker(latlng, { radius, color: "#FFFFFF", weight: 3, fillColor: color, fillOpacity: 1 });
}

function stopDot(latlng: L.LatLngExpression, stroke = PRIMARY_DARK): L.CircleMarker {
  return L.circleMarker(latlng, { radius: 6.5, color: stroke, weight: 3.5, fillColor: "#FFFFFF", fillOpacity: 1 });
}

function fitWithSheet(targetBounds: L.LatLngBounds): void {
  if (!map) return;
  const container = map.getContainer().getBoundingClientRect();
  const sheetEl = document.getElementById("detail-sheet")!;
  const sheet = sheetEl.getBoundingClientRect();
  const isMinimized = sheetEl.classList.contains("minimized");
  const hidden = isMinimized ? 150 : Math.max(0, container.bottom - sheet.top);
  map.fitBounds(targetBounds, { paddingTopLeft: [24, 76], paddingBottomRight: [24, hidden + 20] });
}

function renderLegs(): void {
  if (!routeLayer) return;
  routeLayer.clearLayers();
  const hasSelection = activeHighlightIndex != null;

  // 非選択（灰色）を先に描き、選択区間（明るい緑）を上から重ねる
  const order = currentLegs.map((_, idx) => idx).sort((a, b) => {
    const aSel = a === activeHighlightIndex ? 1 : 0;
    const bSel = b === activeHighlightIndex ? 1 : 0;
    return aSel - bSel;
  });

  for (const i of order) {
    const leg = currentLegs[i];
    const pts = legPtsList[i];
    if (!pts || !pts.length) continue;

    const isSelected = !hasSelection || i === activeHighlightIndex;

    if (leg.transitLeg) {
      if (isSelected) {
        // 明るい緑：白い縁取り＋鮮やかなエメラルドグリーン本体
        L.polyline(pts, { color: "#FFFFFF", weight: 11, opacity: 1 }).addTo(routeLayer);
        L.polyline(pts, { color: PRIMARY, weight: 6.5, opacity: 1 }).addTo(routeLayer);
        stopDot([leg.from.lat, leg.from.lon], PRIMARY_DARK).bindTooltip(leg.from.name).addTo(routeLayer);
        stopDot([leg.to.lat, leg.to.lon], PRIMARY_DARK).bindTooltip(leg.to.name).addTo(routeLayer);
      } else {
        // 非選択（灰色）：外側に白い光がはみ出すハロー＋白縁取り＋灰色本体
        L.polyline(pts, { color: "#FFFFFF", weight: 15, opacity: 0.55 }).addTo(routeLayer);
        L.polyline(pts, { color: "#FFFFFF", weight: 10, opacity: 0.95 }).addTo(routeLayer);
        L.polyline(pts, { color: MUTED, weight: 5.5, opacity: 0.9 }).addTo(routeLayer);
        stopDot([leg.from.lat, leg.from.lon], MUTED).bindTooltip(leg.from.name).addTo(routeLayer);
        stopDot([leg.to.lat, leg.to.lon], MUTED).bindTooltip(leg.to.name).addTo(routeLayer);
      }
    } else {
      if (isSelected) {
        // 徒歩（選択・通常時）：白縁取り＋明るい緑の波線
        L.polyline(pts, { color: "#FFFFFF", weight: 8.5, opacity: 0.95, dashArray: "8 8", lineCap: "round" }).addTo(routeLayer);
        L.polyline(pts, { color: PRIMARY, weight: 5, opacity: 1, dashArray: "8 8", lineCap: "round" }).addTo(routeLayer);
      } else {
        // 徒歩（非選択・灰色）：外側に白い光がはみ出すハロー＋灰色の波線
        L.polyline(pts, { color: "#FFFFFF", weight: 12, opacity: 0.55, dashArray: "8 8", lineCap: "round" }).addTo(routeLayer);
        L.polyline(pts, { color: "#FFFFFF", weight: 8, opacity: 0.95, dashArray: "8 8", lineCap: "round" }).addTo(routeLayer);
        L.polyline(pts, { color: MUTED, weight: 4.5, opacity: 0.85, dashArray: "8 8", lineCap: "round" }).addTo(routeLayer);
      }
    }
  }

  const first = currentLegs[0];
  const last = currentLegs[currentLegs.length - 1];
  if (first) {
    const startColor = !hasSelection || activeHighlightIndex === 0 ? PRIMARY_DARK : MUTED;
    dot([first.from.lat, first.from.lon], startColor, 8.5).addTo(routeLayer);
  }
  if (last) {
    const endColor = !hasSelection || activeHighlightIndex === currentLegs.length - 1 ? DEST : MUTED;
    dot([last.to.lat, last.to.lon], endColor, 9.5).addTo(routeLayer);
  }
}

export function drawRoute(legs: OtpLeg[]): void {
  const m = ensureMap();
  currentLegs = legs;
  legPtsList = legs.map(leg =>
    leg.legGeometry?.points
      ? decodePolyline(leg.legGeometry.points)
      : ([
          [leg.from.lat, leg.from.lon],
          [leg.to.lat, leg.to.lon],
        ] as [number, number][]),
  );
  activeHighlightIndex = null;

  const all: L.LatLng[] = [];
  legPtsList.forEach(pts => pts.forEach(p => all.push(L.latLng(p[0], p[1]))));
  bounds = all.length ? L.latLngBounds(all) : null;

  renderLegs();
  m.invalidateSize();
  recenter();
}

export function highlightLeg(legIndex: number | null): number | null {
  ensureMap();
  if (legIndex == null || legIndex === activeHighlightIndex || !currentLegs[legIndex]) {
    activeHighlightIndex = null;
    renderLegs();
    recenter();
    return null;
  }
  activeHighlightIndex = legIndex;
  renderLegs();

  const pts = legPtsList[legIndex];
  if (pts && pts.length) {
    const legBounds = L.latLngBounds(pts.map(p => L.latLng(p[0], p[1])));
    fitWithSheet(legBounds);
  }
  return activeHighlightIndex;
}

export function recenter(): void {
  if (!map || !bounds) return;
  fitWithSheet(bounds);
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
