/**
 * OTP（GTFS GraphQL API）とのやり取りをまとめたところ。
 * 画面のコードは、ここの関数を呼ぶだけで OTP の細かい形を知らなくて済むようにしている。
 */
import { OTP_GRAPHQL_URL, NUM_ITINERARIES } from './config';
import type { BurdenKey } from './burden';

export interface Place {
  label: string;
  lat: number;
  lon: number;
}

export interface OtpPlace {
  name: string;
  lat: number;
  lon: number;
}

export interface OtpLeg {
  mode: string;
  transitLeg: boolean;
  startTime: number; // ミリ秒
  endTime: number; // ミリ秒
  duration: number; // 秒
  distance: number;
  slopeScore?: number | null; // メートル
  headsign: string | null;
  from: OtpPlace;
  to: OtpPlace;
  route: { shortName: string | null; longName: string | null } | null;
  legGeometry: { points: string } | null;
  intermediateStops: { name: string }[] | null;
  fareProducts: { id: string; product: { price?: { amount: number } } }[] | null;
}

export interface OtpItinerary {
  startTime: number;
  endTime: number;
  duration: number; // 秒
  generalizedCost: number;
  walkDistance: number;
  walkTime: number;
  waitingTime: number;
  numberOfTransfers: number;
  elevationGained?: number;
  crowdingScore?: number | null;
  sicknessScore?: number | null;
  slopeScore?: number | null;
  legs: OtpLeg[];
}

/** 3つの負担の重み。チェックが入っていれば 1、外れていれば 0 */
export type Weights = Record<BurdenKey, number>;

export interface PlanParams {
  from: Place;
  to: Place;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  weights: Weights;
}

export class OtpError extends Error {}

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(OTP_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
  } catch {
    throw new OtpError('OTPにつながりません。OTPが起動しているか確認してください。');
  }
  if (!res.ok) {
    throw new OtpError(`OTPがエラーを返しました（${res.status}）。OTPが起動しているか確認してください。`);
  }
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors?.length) {
    throw new OtpError('OTPがエラーを返しました：' + body.errors.map(e => e.message).join(' / '));
  }
  if (!body.data) throw new OtpError('OTPから結果が返ってきませんでした。');
  return body.data;
}

const PLAN_QUERY = /* GraphQL */ `
  query Plan(
    $from: InputCoordinates!,
    $to: InputCoordinates!,
    $date: String,
    $time: String,
    $n: Int,
    $sicknessWeight: Float,
    $crowdingWeight: Float,
    $slopeWeight: Float,
    $walkSpeed: Float
  ) {
    plan(
      from: $from,
      to: $to,
      date: $date,
      time: $time,
      numItineraries: $n,
      sicknessWeight: $sicknessWeight,
      crowdingWeight: $crowdingWeight,
      slopeWeight: $slopeWeight,
      walkSpeed: $walkSpeed
    ) {
      itineraries {
        startTime
        endTime
        duration
        generalizedCost
        walkDistance
        walkTime
        waitingTime
        numberOfTransfers
        elevationGained
        crowdingScore
        sicknessScore
        slopeScore
        legs {
          mode
          transitLeg
          startTime
          endTime
          duration
          distance
          headsign
          from { name lat lon }
          to { name lat lon }
          route { shortName longName }
          legGeometry { points }
          intermediateStops { name }
          fareProducts {
            id
            product { ... on DefaultFareProduct { price { amount } } }
          }
        }
      }
    }
  }
`;

/** ルートを探す */
export async function plan(p: PlanParams): Promise<OtpItinerary[]> {
  const weights = p.weights ?? ({} as Partial<Weights>);
  const data = await gql<{ plan: { itineraries: OtpItinerary[] } | null }>(PLAN_QUERY, {
    from: { lat: p.from.lat, lon: p.from.lon, address: p.from.label },
    to: { lat: p.to.lat, lon: p.to.lon, address: p.to.label },
    date: p.date,
    time: p.time,
    n: NUM_ITINERARIES,
    sicknessWeight: weights.sickness ?? 0,
    crowdingWeight: weights.crowding ?? 0,
    slopeWeight: weights.slope ?? 0,
    walkSpeed: 1.4,
  });
  return data.plan?.itineraries ?? [];
}

const STOPS_QUERY = /* GraphQL */ `
  query Stops($name: String) {
    stops(name: $name) { name lat lon }
  }
`;

/**
 * バス停を名前で探す。同じ名前ののりば（例：横浜駅西口の◯番のりば）は1つにまとめ、
 * 位置はのりばの平均にする。
 */
export async function searchStops(text: string): Promise<Place[]> {
  const q = text.trim();
  if (!q) return [];
  const data = await gql<{ stops: OtpPlace[] | null }>(STOPS_QUERY, { name: q });
  const groups = new Map<string, { lat: number; lon: number; n: number }>();
  for (const s of data.stops ?? []) {
    const g = groups.get(s.name) ?? { lat: 0, lon: 0, n: 0 };
    g.lat += s.lat;
    g.lon += s.lon;
    g.n += 1;
    groups.set(s.name, g);
  }
  return [...groups.entries()]
    .map(([name, g]) => ({ label: name, lat: g.lat / g.n, lon: g.lon / g.n }))
    .sort((a, b) => {
      // 入力で始まる名前を先に、そのあとは短い順
      const sa = a.label.startsWith(q) ? 0 : 1;
      const sb = b.label.startsWith(q) ? 0 : 1;
      return sa - sb || a.label.length - b.label.length;
    })
    .slice(0, 8);
}

/** Googleの圧縮形式（精度5桁）の線を [緯度, 経度] の並びに戻す */
export function decodePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0;
      let shift = 0;
      let b: number;
      do {
        b = encoded.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lon += delta;
    }
    points.push([lat / 1e5, lon / 1e5]);
  }
  return points;
}
