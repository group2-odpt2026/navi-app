import { burdensOf, type Burden, type BurdenKey } from "./burden";
import type { OtpItinerary, OtpLeg } from "./otp";

export type StepType = "walk" | "ride" | "train" | "wait";

export interface Step {
  type: StepType;
  badge: string;
  title: string;
  sub: string;
  legIndex?: number;
}

export interface RouteView {
  id: string;
  duration: number;
  fare: number | null;
  timeRange: string;
  generalizedCost: number;
  endTime: number;
  elevationGained?: number;
  isFastest: boolean;
  burdens: Record<BurdenKey, Burden>;
  reason: string;
  steps: Step[];
  legs: OtpLeg[];
}

const timeFmt = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function hhmm(ms: number): string {
  return timeFmt.format(new Date(ms));
}

const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));

function isBus(leg: OtpLeg): boolean {
  return leg.mode === "BUS" || leg.mode === "COACH" || leg.mode === "TROLLEYBUS";
}

function routeName(leg: OtpLeg): string {
  return leg.route?.shortName || leg.route?.longName || (isBus(leg) ? "バス" : "電車");
}

function fareOf(it: OtpItinerary): number | null {
  let total = 0;
  for (const leg of it.legs.filter(l => l.transitLeg)) {
    const price = leg.fareProducts?.find(f => f.product.price)?.product.price?.amount;
    if (price == null) return null;
    total += price;
  }
  return total;
}

function formatStopName(raw: string): string {
  return raw.trim();
}

function formatHeadsign(raw: string | null | undefined): string {
  const s = (raw ?? "").trim();
  if (!s) return "";
  return `・${s}`;
}

function stepsOf(it: OtpItinerary, destLabel: string): Step[] {
  const steps: Step[] = [];
  it.legs.forEach((leg, i) => {
    const prev = it.legs[i - 1];
    const gap = prev ? (leg.startTime - prev.endTime) / 1000 : 0;
    const fromName = formatStopName(leg.from.name);
    const toName = formatStopName(leg.to.name);

    if (leg.transitLeg && gap >= 60) {
      steps.push({
        type: "wait",
        badge: "待つ",
        title: `${fromName}で待つ ${minutes(gap)}分`,
        sub: `${hhmm(leg.startTime)} 発`,
      });
    }

    if (!leg.transitLeg) {
      const isLast = i === it.legs.length - 1;
      const target = isLast ? destLabel : toName;
      steps.push({
        type: "walk",
        badge: "歩く",
        title: `${target}まで歩く ${minutes(leg.duration)}分`,
        sub: `約${Math.round(leg.distance / 10) * 10}m`,
        legIndex: i,
      });
      return;
    }

    const bus = isBus(leg);
    const stopCount = (leg.intermediateStops?.length ?? 0) + 1;
    const unit = bus ? "停留所先" : "駅先";
    const headsign = formatHeadsign(leg.headsign);
    steps.push({
      type: bus ? "ride" : "train",
      badge: bus ? "バス" : "電車",
      title: `${routeName(leg)} ${minutes(leg.duration)}分`,
      sub: `${hhmm(leg.startTime)} ${fromName} → ${hhmm(leg.endTime)} ${toName}（${stopCount}${unit}${headsign}）`,
      legIndex: i,
    });
  });
  return steps;
}

function reasonOf(it: OtpItinerary): string {
  const rides = it.legs.filter(l => l.transitLeg);
  const walkMin = minutes(it.walkTime);
  if (rides.length === 0) return `乗り物に乗らず、歩くだけ（${walkMin}分）`;
  const names = rides.map(routeName).join(" → ");
  const transfer = rides.length === 1 ? "乗り換えなし" : `乗り換え${rides.length - 1}回`;
  return `${names}・${transfer}・歩く合計${walkMin}分`;
}

function dedupe(its: OtpItinerary[]): OtpItinerary[] {
  const seen = new Set<string>();
  return its.filter(it => {
    const key = it.startTime + "|" + it.endTime + "|" + it.legs.map(l => l.mode + (l.route?.shortName ?? "")).join(",");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function toRouteViews(its: OtpItinerary[], destLabel: string): RouteView[] {
  const views = dedupe(its).map((it, i) => ({
    id: `r${i}`,
    duration: minutes(it.endTime / 1000 - it.startTime / 1000),
    fare: fareOf(it),
    timeRange: `${hhmm(it.startTime)} <span class="time-arrow" aria-hidden="true">▶</span> ${hhmm(it.endTime)}`,
    generalizedCost: it.generalizedCost,
    endTime: it.endTime,
    elevationGained: it.elevationGained,
    isFastest: false,
    burdens: burdensOf(it),
    reason: reasonOf(it),
    steps: stepsOf(it, destLabel),
    legs: it.legs,
  }));
  if (views.length > 0) {
    const fastest = views.reduce((a, b) =>
      b.duration < a.duration || (b.duration === a.duration && (b.fare ?? Infinity) < (a.fare ?? Infinity)) ? b : a,
    );
    fastest.isFastest = true;
  }
  return views;
}
