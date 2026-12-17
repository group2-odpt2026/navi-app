/**
 * 地名・住所の検索（OpenStreetMap の Nominatim を使う）。
 *
 * Nominatim の公式サーバーの利用ルール：
 *   - アプリ全体で 1秒に1回まで
 *   - 入力しながら候補を出す使い方（オートコンプリート）は禁止
 *   - 出典（© OpenStreetMap）を表示する
 * なので、ここは「地名・住所で探す」を押したとき／Enterを押したときにだけ呼ぶ。
 * 入力中の候補は、今までどおり OTP のバス停検索（otp.ts の searchStops）で出す。
 */
import './geocode.css';
import type { Place } from './otp';

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

/** 探す範囲：横浜市・川崎市のあたり（OTPに入れているOSMデータの範囲）。左,上,右,下 */
const VIEWBOX = '139.45,35.65,139.80,35.30';

export interface FoundPlace extends Place {
  /** 候補の2行目に出す補足（「横浜市中区」など） */
  area: string;
}

const cache = new Map<string, FoundPlace[]>();
let lastRequest = 0;
let queue: Promise<unknown> = Promise.resolve();

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface NominatimItem {
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
}

/** display_name（「横浜市役所, 6-50-10, 本町, 中区, 横浜市, 神奈川県, 231-0005, 日本」）から「横浜市中区」を作る */
function areaOf(displayName: string): string {
  const parts = displayName.split(',').map(s => s.trim());
  const city = [...parts].reverse().find(p => /市$/.test(p)) ?? '';
  const ward = [...parts].reverse().find(p => /区$/.test(p)) ?? '';
  return city + ward || parts.slice(1, 3).join(' ');
}

async function request(q: string): Promise<FoundPlace[]> {
  // 1秒に1回までに抑える（前の問い合わせから1.1秒あける）
  const wait = lastRequest + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();

  const params = new URLSearchParams({
    q,
    format: 'jsonv2',
    limit: '6',
    countrycodes: 'jp',
    'accept-language': 'ja',
    viewbox: VIEWBOX,
    bounded: '1',
  });
  const res = await fetch(`${NOMINATIM_URL}?${params}`);
  if (!res.ok) throw new Error(`地名検索がエラーを返しました（${res.status}）`);
  const items = (await res.json()) as NominatimItem[];
  return items.map(it => ({
    label: it.name || it.display_name.split(',')[0],
    lat: Number(it.lat),
    lon: Number(it.lon),
    area: areaOf(it.display_name),
  }));
}

/** 地名・住所で探す。同じ言葉は2回目から問い合わせずに覚えた結果を返す */
export function searchPlaces(text: string): Promise<FoundPlace[]> {
  const q = text.trim();
  if (!q) return Promise.resolve([]);
  const hit = cache.get(q);
  if (hit) return Promise.resolve(hit);
  // 問い合わせは1つずつ順番に送る（同時に送らない）
  const run = queue.then(() => request(q));
  queue = run.catch(() => undefined);
  return run.then(found => {
    cache.set(q, found);
    return found;
  });
}

/** 候補の一覧の下に出す出典 */
export const GEOCODE_CREDIT = '地名検索：© OpenStreetMap contributors（Nominatim）';
