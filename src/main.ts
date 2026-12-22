/**
 * 画面の動き全体。
 *   検索画面   … C案
 *   ルート選択 … B案
 *   案内画面   … C案
 */
import 'bootstrap-icons/font/bootstrap-icons.min.css';
import './prototype.css';
import './app.css';

import { DEFAULT_DEST, DEFAULT_ORIGIN } from './config';
import type { BurdenKey } from './burden';
import { OtpError, plan, searchStops, type Place } from './otp';
import { renderBusShakePictoSvg, renderCrowdingPictoSvg, renderSlopeClimberPictoSvg, renderSideBusPictoSvg } from './pictos';
import { toRouteViews, type RouteView, type Step } from './routes';
import { initSheetGesture, onSheetChange, setSheetState, toggleSheet } from './sheet';
import { departure, initTimePicker, timeLabel } from './timepicker';
import * as mapView from './map';
import { GEOCODE_CREDIT, searchPlaces } from './geocode';
import * as tracking from './tracking';

// ---------------------------------------------------------------- 状態

const prefs: Record<BurdenKey, boolean> = { sickness: true, crowding: false, slope: true };
const DEV_MODE_KEY = 'navi_dev_mode';
let devMode = localStorage.getItem(DEV_MODE_KEY) === '1';
let devDep: { date: string; time: string } | null = null;
let currentDetailRoute: RouteView | null = null;

function getTimeLabel() {
  return devMode && devDep ? '今日 09:30' : timeLabel();
}
function getDeparture() {
  return devMode && devDep ? devDep : departure();
}

function applyDefaultRouteInputs(resetPlaces = false) {
  if (resetPlaces) {
    places.origin = null;
    places.dest = null;
  }
  const o = document.getElementById('input-origin') as HTMLInputElement | null;
  const d = document.getElementById('input-dest') as HTMLInputElement | null;
  if (o && !o.value.trim()) o.value = '横浜駅';
  if (d && !d.value.trim()) d.value = '弘明寺';
}
function applyDevModeDefaults() {
  places.origin = null;
  places.dest = null;
  $<HTMLInputElement>('input-origin').value = '横浜駅';
  $<HTMLInputElement>('input-dest').value = '弘明寺';
  const now = new Date();
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  devDep = { date: d, time: '09:30' };
  $<HTMLInputElement>('input-time').value = '今日 09:30';
  (Object.keys(prefs) as BurdenKey[]).forEach(k => { prefs[k] = false; });
  filterPrefs = { ...prefs };
  renderPrefs();
}


let filterPrefs: Record<BurdenKey, boolean> = { ...prefs };
const places: { origin: Place | null; dest: Place | null } = { origin: DEFAULT_ORIGIN, dest: DEFAULT_DEST };
let routes: RouteView[] = [];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- 画面の切り替え

type ScreenId = 'screen-search' | 'screen-results' | 'screen-detail';
const THEME: Record<ScreenId, 'theme-b' | 'theme-c'> = {
  'screen-search': 'theme-c',
  'screen-results': 'theme-b',
  'screen-detail': 'theme-c',
};

function showScreen(id: ScreenId): void {
  document.querySelectorAll<HTMLElement>('.screen').forEach(s => {
    const isTarget = s.id === id;
    s.classList.toggle('active', isTarget);
    s.hidden = !isTarget;
  });
  document.body.classList.remove('theme-b', 'theme-c');
  document.body.classList.add(THEME[id]);
  $('cta-bar-detail').classList.toggle('visible', id === 'screen-detail');
}

function toast(text: string): void {
  $('toast-text').textContent = text;
  $('toast').classList.add('show');
  setTimeout(() => $('toast').classList.remove('show'), 2500);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ---------------------------------------------------------------- 検索画面（C案）

function syncDevUiState(): void {
  document.body.classList.toggle('dev-mode', Boolean(devMode));
  document.querySelectorAll<HTMLElement>('[data-dev-toggle]').forEach(el => {
    const wrap = el.closest('.dev-toggle, .dev-toggle-wrap, label, .topbar-dev, [class*="dev"]');
    if (wrap && wrap !== document.body) {
      const checked = (el as HTMLInputElement).checked ?? Boolean(devMode);
      wrap.classList.toggle('is-dev-on', checked);
    }
  });
}

function renderSearchPrefs(): void {
  (Object.keys(prefs) as BurdenKey[]).forEach(key => {
    $(`card-${key}`).classList.toggle('checked', prefs[key]);
  });
}

function renderFilterPrefs(): void {
  (Object.keys(filterPrefs) as BurdenKey[]).forEach(key => {
    $(`pill-${key}`).classList.toggle('inactive', !filterPrefs[key]);
  });
}

function renderPrefs(): void {
  renderSearchPrefs();
  renderFilterPrefs();
}

function renderSearchPictos(): void {
  $('search-picto-sickness').innerHTML = renderBusShakePictoSvg('mid', true);
  $('search-picto-crowding').innerHTML = renderCrowdingPictoSvg('mid', true);
  $('search-picto-slope').innerHTML = renderSlopeClimberPictoSvg('mid', true);
}

/** 「現在地」を選んだとき、ブラウザに位置を聞く */
function currentPosition(): Promise<Place> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('この端末では現在地を使えません'));
    navigator.geolocation.getCurrentPosition(
      p => resolve({ label: '現在地', lat: p.coords.latitude, lon: p.coords.longitude }),
      () => reject(new Error('現在地を取得できませんでした')),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });
}

/** 候補の一覧に並べる1行 */
interface SuggestItem {
  label: string;
  sub?: string;
  icon: string;
  className?: string;
  /** 押したときの動き。無いものは押せない行（「見つかりませんでした」など） */
  pick?: () => void | Promise<void>;
  /** 押したあとも一覧を閉じない（地名検索の結果に入れ替えるため） */
  keepOpen?: boolean;
}

/**
 * 出発・到着の入力欄。
 *   入力中：現在地（出発のみ）＋「地名・住所で探す」＋ バス停の候補（OTP）
 *   「地名・住所で探す」かEnter：地名検索（Nominatim）の結果に入れ替える
 */
function initPlaceInput(kind: 'origin' | 'dest'): void {
  const input = $<HTMLInputElement>(kind === 'origin' ? 'input-origin' : 'input-dest');
  const list = $(kind === 'origin' ? 'suggest-origin' : 'suggest-dest');
  input.value = places[kind]?.label ?? '';
  let timer: number | undefined;
  let seq = 0;

  const close = () => list.classList.remove('open');

  const render = (items: SuggestItem[], credit?: string) => {
    list.innerHTML = '';
    items.forEach(item => {
      const div = document.createElement('div');
      div.className = 'suggest-item' + (item.className ? ' ' + item.className : '');
      div.setAttribute('role', 'option');
      const sub = item.sub ? `<span class="suggest-sub">${escapeHtml(item.sub)}</span>` : '';
      div.innerHTML = `<i class="bi ${item.icon}"></i><span class="suggest-texts"><span>${escapeHtml(item.label)}</span>${sub}</span>`;
      // mousedown にしているのは、入力欄からフォーカスが外れる前に選べるようにするため
      div.addEventListener('mousedown', async e => {
        e.preventDefault();
        if (!item.pick) return;
        if (!item.keepOpen) close();
        await item.pick();
      });
      list.appendChild(div);
    });
    if (credit) {
      const c = document.createElement('div');
      c.className = 'suggest-credit';
      c.textContent = credit;
      list.appendChild(c);
    }
    list.classList.toggle('open', items.length > 0);
  };

  const choose = (p: Place, label = p.label) => {
    places[kind] = { ...p, label };
    input.value = label;
  };

  const hereItem: SuggestItem = {
    label: '現在地',
    icon: 'bi-crosshair',
    pick: async () => {
      try {
        choose(await currentPosition());
      } catch (err) {
        toast((err as Error).message);
      }
    },
  };

  /** 地名検索（Nominatim）。ボタンかEnterのときだけ呼ぶ */
  const geocode = async () => {
    const text = input.value.trim();
    if (!text) return;
    const my = ++seq;
    render([{ label: `「${text}」を探しています…`, icon: 'bi-hourglass-split', className: 'suggest-muted' }]);
    try {
      const found = await searchPlaces(text);
      if (my !== seq) return;
      if (!found.length) {
        render([{ label: '地名・住所では見つかりませんでした', icon: 'bi-question-circle', className: 'suggest-muted' }], GEOCODE_CREDIT);
        return;
      }
      render(
        found.map(p => ({ label: p.label, sub: p.area, icon: 'bi-geo-alt', pick: () => choose(p) })),
        GEOCODE_CREDIT,
      );
    } catch {
      if (my === seq) render([{ label: '地名検索につながりませんでした', icon: 'bi-exclamation-circle', className: 'suggest-muted' }]);
    }
  };

  const geocodeItem = (text: string): SuggestItem => ({
    label: `「${text}」を地名・住所で探す`,
    icon: 'bi-search',
    className: 'suggest-action',
    keepOpen: true,
    pick: geocode,
  });

  const update = async () => {
    const text = input.value.trim();
    const my = ++seq;
    const head = kind === 'origin' ? [hereItem] : [];
    if (!text) return render(head);
    let stops: SuggestItem[] = [];
    try {
      stops = (await searchStops(text)).map(p => ({ label: p.label, sub: 'バス停', icon: 'bi-signpost-2', pick: () => choose(p) }));
    } catch {
      // OTPにつながらなくても、地名検索はできるようにしておく
    }
    if (my !== seq) return; // 打っている途中の古い結果は捨てる
    render([...head, geocodeItem(text), ...stops]);
  };

  input.addEventListener('input', () => {
    places[kind] = null; // 打ち直したら、候補から選び直すまで未確定
    clearTimeout(timer);
    timer = window.setTimeout(update, 250);
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      clearTimeout(timer);
      geocode();
    }
  });
  input.addEventListener('focus', () => {
    input.select();
    update();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
}

/**
 * 候補から選ばずに検索したときの決め方：
 *   1. 名前がぴったり同じバス停 → 2. 地名・住所の1件目 → 3. バス停の1件目
 */
async function resolvePlace(kind: 'origin' | 'dest'): Promise<Place> {
  const known = places[kind];
  if (known) return known;
  const input = $<HTMLInputElement>(kind === 'origin' ? 'input-origin' : 'input-dest');
  const text = input.value.trim();
  if (text === '現在地') return currentPosition();
  const stops = await searchStops(text).catch(() => [] as Place[]);
  let found: Place | undefined = stops.find(s => s.label === text);
  if (!found) found = (await searchPlaces(text).catch(() => []))[0];
  if (!found) found = stops[0];
  if (!found) throw new OtpError(`「${text}」が見つかりませんでした。候補から選んでください。`);
  places[kind] = found;
  input.value = found.label;
  return found;
}

function swapPlaces(): void {
  [places.origin, places.dest] = [places.dest, places.origin];
  const o = $<HTMLInputElement>('input-origin');
  const d = $<HTMLInputElement>('input-dest');
  [o.value, d.value] = [d.value, o.value];
}

// ---------------------------------------------------------------- ルート選択画面（B案）

function renderModeSequence(steps: Step[]): string {
  const moves = steps.filter(s => s.type !== 'wait');
  const iconHtml = (t: Step['type'], color: string) => {
    if (t === 'ride') return renderSideBusPictoSvg(`mode-seq-icon ${color}`.trim());
    const cls = t === 'walk' ? 'bi-person-walking' : 'bi-train-front-fill';
    return `<i class="bi ${cls} mode-seq-icon ${color}" aria-hidden="true"></i>`;
  };
  const items = moves
    .map(s => {
      const arrow = "";
      const color = s.type === 'walk' ? 'walk-color' : '';
      return `<span aria-label="${s.badge}" style="display:inline-flex;align-items:center;">${iconHtml(s.type, color)}</span>${arrow}`;
    })
    .join('');
  return `<div class="mode-seq">${items}</div>`;
}

/** 「最短より +◯分 +◯円」：いちばん早く着くルートと比べた差 */
function diffHtml(route: RouteView, fastest: RouteView): string {
  const parts: string[] = [];
  const dMin = route.duration - fastest.duration;
  if (dMin > 0) parts.push(`+${dMin}分`);
  if (route.fare != null && fastest.fare != null && route.fare > fastest.fare) parts.push(`+${route.fare - fastest.fare}円`);
  return parts.length ? `<span class="diff-text">最短経路より ${parts.join(' ')}</span>` : '';
}

const fareText = (fare: number | null) => (fare == null ? '運賃不明' : `¥${fare}`);

/** いちばん早く着くルート（所要時間が同じなら運賃の安いほう） */
function fastestRoute(): RouteView {
  return routes.find(r => r.isFastest) ?? routes[0];
}

function applyRelativeLabelsByDeviation(list: RouteView[]): void {
  if (list.length === 0) return;
  const keys: BurdenKey[] = ['sickness', 'crowding', 'slope'];
  for (const key of keys) {
    const entries = list
      .map((r, idx) => ({ idx, v: r.burdens[key].otpScore }))
      .filter((x): x is { idx: number; v: number } => typeof x.v === 'number' && Number.isFinite(x.v));
    if (entries.length < 2) continue;
    const mean = entries.reduce((acc, x) => acc + x.v, 0) / entries.length;
    const variance = entries.reduce((acc, x) => acc + (x.v - mean) ** 2, 0) / entries.length;
    const sd = Math.sqrt(variance);
    if (sd < 1e-9) {
      for (const { idx } of entries) {
        list[idx].burdens[key].label = 'ふつう';
        list[idx].burdens[key].level = 'mid';
      }
      continue;
    }
    for (const { idx, v } of entries) {
      const z = (v - mean) / sd;
      if (z <= -0.5) {
        list[idx].burdens[key].label = '少なめ';
        list[idx].burdens[key].level = 'good';
      } else if (z >= 0.5) {
        list[idx].burdens[key].label = '多め';
        list[idx].burdens[key].level = 'bad';
      } else {
        list[idx].burdens[key].label = 'ふつう';
        list[idx].burdens[key].level = 'mid';
      }
    }
  }
}

const arrivalOf = (r: RouteView): number =>
  typeof r.endTime === 'number' && Number.isFinite(r.endTime) ? r.endTime : Number.POSITIVE_INFINITY;

function slopeSortValue(r: RouteView): number {
  if (typeof r.elevationGained === 'number' && Number.isFinite(r.elevationGained)) {
    return r.elevationGained;
  }
  const s = r.burdens.slope.otpScore;
  return typeof s === 'number' && Number.isFinite(s) ? s : Number.POSITIVE_INFINITY;
}

function sortRoutesByPrefs(): void {
  const activeKeys = (Object.keys(filterPrefs) as BurdenKey[]).filter(k => filterPrefs[k]);
  if (activeKeys.length === 0) {
    routes.sort((a, b) => arrivalOf(a) - arrivalOf(b) || (a.fare ?? Infinity) - (b.fare ?? Infinity));
    return;
  }

  const rankMaps = new Map<BurdenKey, Map<RouteView, number>>();
  const missingRank = routes.length + 1;

  for (const key of activeKeys) {
    const withScore = routes
      .map(r => ({
        r,
        v: key === 'slope' ? slopeSortValue(r) : r.burdens[key].otpScore,
      }))
      .filter((x): x is { r: RouteView; v: number } => typeof x.v === 'number' && Number.isFinite(x.v))
      .sort((a, b) => a.v - b.v || arrivalOf(a.r) - arrivalOf(b.r));

    const map = new Map<RouteView, number>();
    let currentRank = 1;
    for (let i = 0; i < withScore.length; i++) {
      if (i > 0 && Math.abs(withScore[i].v - withScore[i - 1].v) > 1e-9) {
        currentRank = i + 1;
      }
      map.set(withScore[i].r, currentRank);
    }
    rankMaps.set(key, map);
  }

  const rankSumOf = (r: RouteView) =>
    activeKeys.reduce((sum, key) => sum + (rankMaps.get(key)?.get(r) ?? missingRank), 0);

  routes.sort((a, b) =>
    rankSumOf(a) - rankSumOf(b) ||
    arrivalOf(a) - arrivalOf(b) ||
    a.generalizedCost - b.generalizedCost ||
    (a.fare ?? Infinity) - (b.fare ?? Infinity),
  );
}

function renderDetailBurdensHtml(route: RouteView): string {
  if (!devMode) return '';
  const b = route.burdens;
  const items = [
    { key: 'sickness' as const, short: '酔い', b: b.sickness },
    { key: 'crowding' as const, short: '混雑', b: b.crowding },
    { key: 'slope' as const, short: '坂', b: b.slope },
  ];
  return `<div class="detail-burdens">${items.map(m => {
    const offClass = filterPrefs[m.key] ? '' : ' is-weight-off';
    if (m.b.level === 'none') {
      return `<div class="detail-burden-chip level-none${offClass}">${m.short}<br>—<br>—</div>`;
    }
    const scoreText = m.key === 'slope' ? formatSlopeParensText(currentDetailRoute, m.b.otpScore) : formatOtpScoreText(m.b.otpScore);
    return `<div class="detail-burden-chip level-${m.b.level}${offClass}">${m.short}<br>${m.b.label}<br>（${scoreText}）</div>`;
  }).join('')}</div>`;
}

function renderResults(): void {
  const list = $('route-list');
  list.innerHTML = '';
  if (!routes.length) {
    list.innerHTML = '<div class="state-box">ルートが見つかりませんでした。時刻や場所を変えて探してください。</div>';
    return;
  }
  sortRoutesByPrefs();
  const fastest = fastestRoute();
  const anyPref = Object.values(filterPrefs).some(Boolean);

  routes.forEach((route, index) => {
    const isBest = index === 0 && anyPref;
    const isFastest = route.isFastest;
    const badges: string[] = [];
    if (isBest) badges.push('<span class="tag-badge tag-best"><i class="bi bi-emoji-smile-fill picto smile-icon-lg"></i><span>いちばんラク</span></span>');
    if (isFastest) badges.push('<span class="tag-badge tag-fast"><span>最短</span></span>');
    const badge = badges.length ? `<span class="card-badges">${badges.join('')}</span>` : '';

    const b = route.burdens;
    const card = document.createElement('div');
    card.className = 'route-card';
    card.innerHTML = `
      <div class="route-index-col" aria-label="候補${index + 1}">${index + 1}</div>
      <div class="route-card-body">
        <div class="card-top-row">
          <div class="card-left-head">
            <span class="time-range-main"><span>${route.timeRange}</span></span>
            ${badge}
          </div>
        </div>
        <div class="modes-row">${renderModeSequence(route.steps)}</div>
        <div class="fare-diff-row">
          <div class="fare-duration-group">
            <span class="fare-text">${route.duration}分</span>
            <span class="fare-text">${fareText(route.fare)}</span>
          </div>
          ${diffHtml(route, fastest)}
        </div>

        <div class="visual-metrics-grid">
          ${[
            { key: 'sickness' as const, title: '揺れ・酔い', b: b.sickness, fn: renderBusShakePictoSvg },
            { key: 'crowding' as const, title: '混雑度', b: b.crowding, fn: renderCrowdingPictoSvg },
            { key: 'slope' as const, title: '坂の急さ', b: b.slope, fn: renderSlopeClimberPictoSvg },
          ].map(m => {
            const scoreText = m.key === 'slope' ? formatSlopeParensText(route, m.b.otpScore) : formatOtpScoreText(m.b.otpScore);
            const offClass = filterPrefs[m.key] ? '' : ' is-weight-off';
            return m.b.level === 'none'
              ? `<div class="v-metric-box level-none${offClass}"><div class="v-metric-header">${m.title}</div><div class="v-metric-graphic"><span class="v-metric-none-dash">—</span></div>${devMode ? `<div class="v-metric-label"><span class="v-metric-score">（${scoreText}）</span></div>` : ''}</div>`
              : `<div class="v-metric-box level-${m.b.level}${offClass}"><div class="v-metric-header">${m.title}</div><div class="v-metric-graphic">${m.fn(m.b.level)}</div>${devMode ? `<div class="v-metric-label"><span class="v-metric-score">（${scoreText}）</span></div>` : ''}</div>`;
          }).join('')}
        </div>
        <div class="reason-line"><i class="bi bi-info-circle picto"></i><span>${escapeHtml(route.reason)}</span></div>
      </div>
      <span class="card-chevron" aria-hidden="true"><i class="bi bi-chevron-right"></i></span>
    `;
    card.addEventListener('click', () => openDetail(route));
    list.appendChild(card);
  });
}

function formatSlopeParensText(route: RouteView | null | undefined, fallbackScore: number | null | undefined): string {
  const gain = route?.elevationGained;
  if (typeof gain === 'number' && Number.isFinite(gain)) {
    return `↑${Math.round(gain)}m`;
  }
  return formatOtpScoreText(fallbackScore);
}

function formatOtpScoreText(score: number | null | undefined): string {
  if (typeof score !== 'number' || !Number.isFinite(score)) return '—';
  return score.toFixed(2);
}

function renderFootnote(): void {
  const provisional = routes.some(r => Object.values(r.burdens).some(b => b.provisional));
  const fnEl = $('results-footnote');
  fnEl.textContent = provisional
    ? '時刻と運賃は時刻表から計算しています。酔い・坂の算出は一部暫定で、経路や条件により数値が欠損（—）する場合があります。'
    : '時刻と運賃は時刻表から計算しています。';
  fnEl.hidden = !routes.length;
  const crEl = document.getElementById('results-credits');
  if (crEl) crEl.hidden = !routes.length;
}

async function runSearch(): Promise<void> {
  const list = $('route-list');
  list.innerHTML = '<div class="state-box"><span class="spinner"></span>ルートを探しています…</div>';
  $('results-footnote').textContent = '';
  try {
    const [from, to] = await Promise.all([resolvePlace('origin'), resolvePlace('dest')]);
    $('results-title').textContent = `${from.label} → ${to.label}`;
    filterPrefs = { ...prefs };
    renderFilterPrefs();
    const baseWeights = { sickness: prefs.sickness ? 1.5 : 0, crowding: prefs.crowding ? 0.1 : 0 };
    let its;
    if (prefs.slope) {
      its = await plan({ from, to, ...getDeparture(), weights: { ...baseWeights, slope: 8.0 } });
    } else {
      its = await plan({ from, to, ...getDeparture(), weights: { ...baseWeights, slope: 0 } });
    }
    routes = toRouteViews(its, to.label);
    applyRelativeLabelsByDeviation(routes);
    $('results-subtitle').textContent = `${getTimeLabel()}・候補${routes.length}件`;
    renderResults();
    renderFootnote();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    list.innerHTML = `<div class="state-box error">${escapeHtml(msg)}</div>`;
    $('results-subtitle').textContent = timeLabel();
  }
}

async function goToResults(): Promise<void> {
  const o = $<HTMLInputElement>('input-origin').value.trim();
  const d = $<HTMLInputElement>('input-dest').value.trim();
  if (!o || !d) {
    toast('出発と到着を入れてください');
    return;
  }
  $('results-title').textContent = `${o} → ${d}`;
  $('results-subtitle').textContent = timeLabel();
  $('route-list').innerHTML = '<div class="state-box"><span class="spinner"></span>ルートを探しています…</div>';
  $('results-footnote').textContent = '';
  $('results-footnote').hidden = true;
  const crEl = document.getElementById('results-credits');
  if (crEl) crEl.hidden = true;
  showScreen('screen-results');
  await runSearch();
}

// ---------------------------------------------------------------- 案内画面（C案）

function openDetail(route: RouteView): void {
  if (currentDetailRoute !== route) tracking.stop();
  currentDetailRoute = route;
  const fastest = fastestRoute();
  const iconHtml = (t: Step['type']) => {
    if (t === 'ride') return renderSideBusPictoSvg();
    const cls = t === 'walk' ? 'bi-person-walking' : t === 'wait' ? 'bi-hourglass-split' : 'bi-train-front-fill';
    return `<i class="bi ${cls}"></i>`;
  };

  const steps = route.steps
    .map((s, i) => {
      const connector = i === route.steps.length - 1 ? '' : `<div class="c-connector-line line-${s.type}"></div>`;
      const legAttr = s.legIndex != null ? ` data-leg-index="${s.legIndex}" title="タップして地図上でこの区間を強調表示"` : '';
      return `
        <div class="c-step-row"${legAttr}>
          <div class="c-track-col">
            <div class="c-node-circle type-${s.type}" aria-label="${s.badge}">${iconHtml(s.type)}</div>
            ${connector}
          </div>
          <div class="c-step-content">
            <div class="step-title">${escapeHtml(s.title)}</div>
            <div class="step-sub">${escapeHtml(s.sub).replace(
              /&lt;span class=&quot;time-arrow&quot; aria-hidden=&quot;true&quot;&gt;▶&lt;\/span&gt;/g,
              '<span class="time-arrow" aria-hidden="true">▶</span>'
            )}</div>
          </div>
        </div>`;
    })
    .join('');

  const dMin = route.duration - fastest.duration;
  const summary =
    (dMin > 0 ? `最短のルートより${dMin}分長くかかります。` : 'いちばん早く着くルートです。') +
    `${route.reason}。`;

  $('detail-content').innerHTML = `
    <div class="detail-summary-row">
      <div class="detail-summary-main">
        <div class="detail-metrics-header">
          <span class="duration-big" style="font-size:30px;">${route.duration}分</span>
          <span class="fare-text" style="font-size:17px;">${fareText(route.fare)}</span>
        </div>
        <div style="font-size:15.5px; color:var(--text-sub);">${route.timeRange.replace('→', '出発 →')} 到着</div>
        <div class="detail-diff-line">${diffHtml(route, fastest)}</div>
      </div>
      ${renderDetailBurdensHtml(route)}
    </div>
    <div class="c-timeline">${steps}</div>
    <div class="summary-box"><i class="bi bi-lightbulb-fill picto" style="color:var(--primary); font-size:17px; margin-top:2px;"></i><span>${escapeHtml(summary)}</span></div>
  `;
  $('detail-content').querySelectorAll<HTMLElement>('.c-step-row[data-leg-index]').forEach(row => {
    row.addEventListener('click', () => {
      const idx = Number(row.dataset.legIndex);
      const activeIdx = mapView.highlightLeg(idx);
      $('detail-content').querySelectorAll<HTMLElement>('.c-step-row[data-leg-index]').forEach(r => {
        r.classList.toggle('is-highlighted', activeIdx != null && Number(r.dataset.legIndex) === activeIdx);
      });
    });
  });
  $('detail-content').scrollTop = 0;
  showScreen('screen-detail');
  setSheetState('minimized');
  requestAnimationFrame(() => {
    mapView.drawRoute(route.legs);
    setTimeout(mapView.recenter, 320);
  });
}

// ---------------------------------------------------------------- つなぎ込み

function init(): void {
  renderSearchPictos();
  renderPrefs();

  applyDefaultRouteInputs(true);
  const toggles = Array.from(document.querySelectorAll<HTMLInputElement>('[data-dev-toggle]'));
  const syncToggles = () => toggles.forEach(el => { el.checked = devMode; });
  syncToggles();
  if (devMode) applyDevModeDefaults();
  toggles.forEach(dt => {
    dt.addEventListener('change', () => {
      devMode = dt.checked;
      localStorage.setItem(DEV_MODE_KEY, devMode ? '1' : '0');
      syncToggles();
      if (devMode) {
        applyDevModeDefaults();
      } else {
        devDep = null;
        applyDefaultRouteInputs(false);
      }
      syncDevUiState();
      if (routes.length > 0) renderResults();
      const detailEl = document.getElementById('detail-content');
      if (detailEl && currentDetailRoute) {
        detailEl.querySelectorAll('.detail-burdens').forEach(el => el.remove());
        const nextHtml = renderDetailBurdensHtml(currentDetailRoute);
        if (nextHtml) {
          const summaryEl = detailEl.querySelector('.detail-summary');
          const summaryMain = detailEl.querySelector('.detail-summary-main');
          if (summaryMain) {
            summaryMain.insertAdjacentHTML('afterend', nextHtml);
          } else if (summaryEl) {
            summaryEl.insertAdjacentHTML('beforeend', nextHtml);
          } else {
            detailEl.insertAdjacentHTML('afterbegin', nextHtml);
          }
        }
      }
    });
  });
  initPlaceInput('origin');
  initPlaceInput('dest');
  if (devMode) {
      const oEl = document.getElementById('input-origin') as HTMLInputElement | null;
      const dEl = document.getElementById('input-dest') as HTMLInputElement | null;
      if (oEl && !oEl.value.trim()) oEl.value = '横浜駅';
      if (dEl && !dEl.value.trim()) dEl.value = '弘明寺';
      if (typeof applyDevModeDefaults === 'function') {
        const tEl = document.getElementById('input-time') as HTMLInputElement | null;
        if (!tEl || !tEl.value.trim()) applyDevModeDefaults();
      }
    }
    syncDevUiState();
  initTimePicker();
  initSheetGesture();
  // シートを動かしたら、ルートが隠れないように地図を合わせ直す（シートの動きが終わってから）
  onSheetChange(() => setTimeout(mapView.recenter, 320));

  document.querySelectorAll<HTMLElement>('.check-card[data-pref]').forEach(card =>
    card.addEventListener('click', () => {
      const key = card.dataset.pref as BurdenKey;
      prefs[key] = !prefs[key];
      renderSearchPrefs();
    }),
  );
  document.querySelectorAll<HTMLElement>('.filter-pill[data-pref]').forEach(pill =>
    pill.addEventListener('click', () => {
      const key = pill.dataset.pref as BurdenKey;
      filterPrefs[key] = !filterPrefs[key];
      renderFilterPrefs();
      renderResults(); // 取得済みの候補を通信なしで並べ替える
    }),
  );

  $('btn-swap').addEventListener('click', swapPlaces);
  $('btn-search').addEventListener('click', goToResults);
  $('btn-back-search').addEventListener('click', () => showScreen('screen-search'));
  $('btn-back-results').addEventListener('click', () => showScreen('screen-results'));
  $('btn-map-center').addEventListener('click', () => { mapView.highlightLeg(null); document.querySelectorAll('.c-step-row.is-highlighted').forEach(r => r.classList.remove('is-highlighted')); });
  $('btn-sheet-toggle').addEventListener('click', toggleSheet);
  $('btn-zoom-in').addEventListener('click', () => mapView.zoom(1));
  $('btn-zoom-out').addEventListener('click', () => mapView.zoom(-1));
  $('btn-start').addEventListener('click', () => tracking.toggle(currentDetailRoute));
  tracking.initTracking();
  window.addEventListener('resize', mapView.refreshSize);

  showScreen('screen-search');
}

init();
