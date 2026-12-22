import type { OtpItinerary } from "./otp";

export type Level = "good" | "mid" | "bad" | "none";
export type BurdenKey = "sickness" | "crowding" | "slope";

export interface Burden {
  level: Level;
  label: string;
  score: 0 | 1 | 2 | 3;
  provisional: boolean;
  otpScore?: number | null;
}

const LABELS: Record<Exclude<Level, "none">, string> = { good: "少なめ", mid: "ふつう", bad: "多め" };
const SCORES: Record<Exclude<Level, "none">, 1 | 2 | 3> = { good: 1, mid: 2, bad: 3 };

function make(level: Exclude<Level, "none">, provisional: boolean): Burden {
  return { level, label: LABELS[level], score: SCORES[level], provisional };
}

function makeNone(): Burden {
  return { level: "none", label: "対象外", score: 0, provisional: false };
}

function byThreshold(value: number, goodMax: number, midMax: number): Exclude<Level, "none"> {
  if (value <= goodMax) return "good";
  if (value <= midMax) return "mid";
  return "bad";
}

export function sicknessBurden(it: OtpItinerary): Burden {
  const transitLegs = it.legs.filter(l => l.transitLeg);
  if (transitLegs.length === 0) return makeNone();

  // 電車(RAIL/SUBWAY)はバスより揺れが少ないため0.5倍、乗り換え1回ごとに+3分相当の負荷を加算
  const effectiveRideMin = transitLegs.reduce((sum, l) => {
    const isRail = l.mode === "RAIL" || l.mode === "SUBWAY" || l.mode === "TRAM";
    return sum + (l.duration / 60) * (isRail ? 0.5 : 1.0);
  }, 0) + Math.max(0, it.numberOfTransfers) * 3;

  return make(byThreshold(effectiveRideMin, 16, 32), true);
}

export function crowdingBurden(it: OtpItinerary): Burden {
  const transitLegs = it.legs.filter(l => l.transitLeg);
  if (transitLegs.length === 0) return makeNone();

  // 出発時刻のラッシュ度合い + 乗り換え回数 + 主要ターミナル経由で混雑指数を算出
  const d = new Date(it.startTime);
  const hour = d.getHours() + d.getMinutes() / 60;
  const isMorningRush = hour >= 7.5 && hour <= 9.25;
  const isEveningRush = hour >= 17.5 && hour <= 19.5;
  const isDayOffPeak = hour >= 10.0 && hour <= 15.5;

  let crowdIndex = 1.0;
  if (isMorningRush || isEveningRush) crowdIndex += 1.4;
  else if (!isDayOffPeak) crowdIndex += 0.6;

  // 乗り換えが多い・乗車時間が長いほど混雑遭遇率アップ
  const rideMin = transitLegs.reduce((sum, l) => sum + l.duration / 60, 0);
  crowdIndex += Math.max(0, it.numberOfTransfers) * 0.6;
  if (rideMin > 25) crowdIndex += 0.5;

  // 横浜駅・川崎駅などの主要ターミナル発着は混雑しやすい
  const hasMajorHub = transitLegs.some(l =>
    /横浜駅|川崎駅|新横浜/.test(l.from.name) || /横浜駅|川崎駅|新横浜/.test(l.to.name)
  );
  if (hasMajorHub) crowdIndex += 0.6;

  return make(byThreshold(crowdIndex, 1.8, 2.9), true);
}

export function slopeBurden(it: OtpItinerary): Burden {
  const walkMeters = it.walkDistance;
  const gain = it.elevationGained;

  // OTPから獲得標高(elevationGained)が返っている場合は実際の高低差も加味
  if (typeof gain === "number" && gain > 0) {
    const slopeScore = gain + walkMeters / 120;
    return make(byThreshold(slopeScore, 14, 32), true);
  }

  // 獲得標高がない場合は現実的な徒歩距離閾値で判定（800m以下=少なめ / 1800m以下=ふつう / 超=多め）
  return make(byThreshold(walkMeters, 800, 1800), true);
}

function sumWalkLegSlopeScore(it: OtpItinerary): number | null {
  if (!Array.isArray(it.legs) || it.legs.length === 0) {
    return null;
  }
  let sum = 0;
  let hasScore = false;
  for (const leg of it.legs) {
    if (leg.transitLeg) continue;
    const s = (leg as { slopeScore?: number | null }).slopeScore;
    if (typeof s === "number" && Number.isFinite(s)) {
      sum += s;
      hasScore = true;
    }
  }
  return hasScore ? sum : null;
}

export function burdensOf(it: OtpItinerary): Record<BurdenKey, Burden> {
  const sickness = sicknessBurden(it);
  const crowding = crowdingBurden(it);
  const slope = slopeBurden(it);
  sickness.otpScore = it.sicknessScore ?? null;
  crowding.otpScore = it.crowdingScore ?? null;
  slope.otpScore = sumWalkLegSlopeScore(it) ?? it.slopeScore ?? null;
  return { sickness, crowding, slope };
}
