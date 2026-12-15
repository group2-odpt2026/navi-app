/**
 * 3つの負担（酔い・混雑・坂）の「少なめ／ふつう／多め」を決めるところ。
 *
 * ★今は仮の値です。
 *   - 酔い：バスに乗っている時間の合計から仮に決めている
 *   - 混雑：データがないので、いつも「ふつう」
 *   - 坂　：歩く距離から仮に決めている
 * OTPが区間ごとの値（酔いなら S）を返すようになったら、この中身だけを差し替えます。
 * 画面側は Burden を受け取って描くだけなので、ここ以外は変えなくて済みます。
 */
import type { OtpItinerary } from './otp';

export type Level = 'good' | 'mid' | 'bad';
export type BurdenKey = 'sickness' | 'crowding' | 'slope';

export interface Burden {
  level: Level;
  label: string;
  score: 1 | 2 | 3;
  /** 仮の値なら true（画面の注記に使う） */
  provisional: boolean;
}

const LABELS: Record<Level, string> = { good: '少なめ', mid: 'ふつう', bad: '多め' };
const SCORES: Record<Level, 1 | 2 | 3> = { good: 1, mid: 2, bad: 3 };

function make(level: Level, provisional: boolean): Burden {
  return { level, label: LABELS[level], score: SCORES[level], provisional };
}

/** 2つのしきい値で3段階に分ける */
function byThreshold(value: number, goodMax: number, midMax: number): Level {
  if (value <= goodMax) return 'good';
  if (value <= midMax) return 'mid';
  return 'bad';
}

/** 酔い（仮）：バスに乗っている合計分数。10分以下＝少なめ、25分以下＝ふつう */
export function sicknessBurden(it: OtpItinerary): Burden {
  const rideMin = it.legs.filter(l => l.transitLeg).reduce((sum, l) => sum + l.duration / 60, 0);
  return make(byThreshold(rideMin, 10, 25), true);
}

/** 混雑（仮）：データがないので「ふつう」 */
export function crowdingBurden(_it: OtpItinerary): Burden {
  return make('mid', true);
}

/** 坂（仮）：歩く距離の合計。500m以下＝少なめ、1200m以下＝ふつう */
export function slopeBurden(it: OtpItinerary): Burden {
  return make(byThreshold(it.walkDistance, 500, 1200), true);
}

export function burdensOf(it: OtpItinerary): Record<BurdenKey, Burden> {
  return { sickness: sicknessBurden(it), crowding: crowdingBurden(it), slope: slopeBurden(it) };
}
