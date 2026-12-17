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
import { renderBusShakePictoSvg, renderCrowdingPictoSvg, renderSlopeClimberPictoSvg } from './pictos';
import { toRouteViews, type RouteView, type Step } from './routes';
import { initSheetGesture, onSheetChange, setSheetState, toggleSheet } from './sheet';
import { departure, initTimePicker, timeLabel } from './timepicker';
import * as mapView from './map';
import { GEOCODE_CREDIT, searchPlaces } from './geocode';
import * as tracking from './tracking';

// ---------------------------------------------------------------- 状態

const prefs: Record<BurdenKey, boolean> = { sickness: true, crowding: false, slope: true };
const places: { origin: Place | null; dest: Place | null } = { origin: DEFAULT_ORIGIN, dest: DEFAULT_DEST };
let routes: RouteView[] = [];
/** 案内画面で開いているルート（GPSの追従で使う） */
let currentRoute: RouteView | null = null;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- 画面の切り替え

type ScreenId = 'screen-search' | 'screen-results' | 'screen-detail';
const THEME: Record<ScreenId, 'theme-b' | 'theme-c'> = {
  'screen-search': 'theme-c',
  'screen-results': 'theme-b',
  'screen-detail': 'theme-c',
};

function showScreen(id: ScreenId): void {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(id).classList.add('active');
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

function renderPrefs(): void {
  (Object.keys(prefs) as BurdenKey[]).forEach(key => {
    $(`card-${key}`).classList.toggle('checked', prefs[key]);
    $(`pill-${key}`).classList.toggle('inactive', !prefs[key]);
  });
}

function renderSearchPictos(): void {
  $('search-picto-sickness').innerHTML = renderBusShakePictoSvg('mid');
  $('search-picto-crowding').innerHTML = renderCrowdingPictoSvg('mid');
  $('search-picto-slope').innerHTML = renderSlopeClimberPictoSvg('mid');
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
 *   入力中：現在地（出発のみ）＋ バス停の候補（OTP）＋「地名・住所で探す」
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
  const icon = (t: Step['type']) =>
    t === 'walk' ? 'bi-person-walking' : t === 'train' ? 'bi-train-front-fill' : 'bi-bus-front-fill';
  const items = moves
    .map((s, i) => {
      const arrow = i < moves.length - 1 ? '<span class="mode-seq-arrow">›</span>' : '';
      const color = s.type === 'walk' ? 'walk-color' : '';
      return `<i class="bi ${icon(s.type)} mode-seq-icon ${color}" aria-label="${s.badge}"></i>${arrow}`;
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
  return parts.length ? `<span class="diff-text">最短より ${parts.join(' ')}</span>` : '';
}

const fareText = (fare: number | null) => (fare == null ? '運賃不明' : `${fare}円`);

/** いちばん早く着くルート（所要時間が同じなら運賃の安いほう） */
function fastestRoute(): RouteView {
  return routes.reduce((a, b) =>
    b.duration < a.duration || (b.duration === a.duration && (b.fare ?? Infinity) < (a.fare ?? Infinity)) ? b : a,
  );
}

function renderResults(): void {
  const list = $('route-list');
  list.innerHTML = '';
  if (!routes.length) {
    list.innerHTML = '<div class="state-box">ルートが見つかりませんでした。時刻や場所を変えて探してください。</div>';
    return;
  }
  const fastest = fastestRoute();
  const anyPref = Object.values(prefs).some(Boolean);

  routes.forEach((route, index) => {
    const isBest = index === 0 && anyPref;
    const isFastest = route === fastest;
    let badge = '';
    if (isBest) badge = '<span class="tag-badge tag-best"><i class="bi bi-emoji-smile-fill picto smile-icon-lg"></i><span>いちばんラク</span></span>';
    else if (isFastest) badge = '<span class="tag-badge tag-fast"><span>最短</span></span>';

    const b = route.burdens;
    const card = document.createElement('div');
    card.className = 'route-card';
    card.innerHTML = `
      <div class="card-top-row">
        <div class="card-left-head">
          <span class="duration-big">${route.duration}分</span>
          ${badge}
        </div>
        <span class="time-range"><i class="bi bi-clock picto"></i><span>${route.timeRange}</span></span>
      </div>
      <div class="modes-row">${renderModeSequence(route.steps)}</div>
      <div class="fare-diff-row">
        <span class="fare-text">${fareText(route.fare)}</span>
        ${diffHtml(route, fastest)}
      </div>
      <div class="visual-metrics-grid">
        <div class="v-metric-box level-${b.sickness.level}">
          <div class="v-metric-header">揺れ・酔い</div>
          <div class="v-metric-graphic">${renderBusShakePictoSvg(b.sickness.level)}</div>
          <div class="v-metric-label">${b.sickness.label}</div>
        </div>
        <div class="v-metric-box level-${b.crowding.level}">
          <div class="v-metric-header">混雑度</div>
          <div class="v-metric-graphic">${renderCrowdingPictoSvg(b.crowding.level)}</div>
          <div class="v-metric-label">${b.crowding.label}</div>
        </div>
        <div class="v-metric-box level-${b.slope.level}">
          <div class="v-metric-header">坂の急さ</div>
          <div class="v-metric-graphic">${renderSlopeClimberPictoSvg(b.slope.level)}</div>
          <div class="v-metric-label">${b.slope.label}</div>
        </div>
      </div>
      <div class="reason-line"><i class="bi bi-info-circle picto"></i><span>${escapeHtml(route.reason)}</span></div>
    `;
    card.addEventListener('click', () => openDetail(route));
    list.appendChild(card);
  });
}

function renderFootnote(): void {
  const provisional = routes.some(r => Object.values(r.burdens).some(b => b.provisional));
  $('results-footnote').textContent = provisional
    ? '時刻と運賃は時刻表から計算しています。酔い・混雑・坂の表示は、いまは仮の値です。'
    : '時刻と運賃は時刻表から計算しています。';
}

async function runSearch(): Promise<void> {
  const list = $('route-list');
  list.innerHTML = '<div class="state-box"><span class="spinner"></span>ルートを探しています…</div>';
  $('results-footnote').textContent = '';
  try {
    const [from, to] = await Promise.all([resolvePlace('origin'), resolvePlace('dest')]);
    $('results-title').textContent = `${from.label} → ${to.label}`;
    const weights = { sickness: prefs.sickness ? 1 : 0, crowding: prefs.crowding ? 1 : 0, slope: prefs.slope ? 1 : 0 };
    const its = await plan({ from, to, ...departure(), weights });
    routes = toRouteViews(its, to.label);
    $('results-subtitle').textContent = `${timeLabel()}・候補${routes.length}件`;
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
  showScreen('screen-results');
  await runSearch();
}

// ---------------------------------------------------------------- 案内画面（C案）

function openDetail(route: RouteView): void {
  if (currentRoute !== route) tracking.stop();
  currentRoute = route;
  const fastest = fastestRoute();
  const icon = (t: Step['type']) =>
    t === 'walk' ? 'bi-person-walking' : t === 'wait' ? 'bi-hourglass-split' : t === 'train' ? 'bi-train-front-fill' : 'bi-bus-front-fill';

  const steps = route.steps
    .map((s, i) => {
      const connector = i === route.steps.length - 1 ? '' : `<div class="c-connector-line line-${s.type}"></div>`;
      return `
        <div class="c-step-row">
          <div class="c-track-col">
            <div class="c-node-circle type-${s.type}" aria-label="${s.badge}"><i class="bi ${icon(s.type)}"></i></div>
            ${connector}
          </div>
          <div class="c-step-content">
            <div class="step-title">${escapeHtml(s.title)}</div>
            <div class="step-sub">${escapeHtml(s.sub)}</div>
          </div>
        </div>`;
    })
    .join('');

  const dMin = route.duration - fastest.duration;
  const summary =
    (dMin > 0 ? `最短のルートより${dMin}分長くかかります。` : 'いちばん早く着くルートです。') +
    `${route.reason}。`;

  $('detail-content').innerHTML = `
    <div class="detail-metrics-header">
      <span class="duration-big" style="font-size:30px;">${route.duration}分</span>
      <span class="fare-text" style="font-size:17px;">${fareText(route.fare)}</span>
      ${diffHtml(route, fastest)}
    </div>
    <div style="font-size:15.5px; color:var(--text-sub);">${route.timeRange.replace('→', '出発 →')} 到着</div>
    <div class="c-timeline">${steps}</div>
    <div class="summary-box"><i class="bi bi-lightbulb-fill picto" style="color:var(--primary); font-size:17px; margin-top:2px;"></i><span>${escapeHtml(summary)}</span></div>
  `;
  $('detail-content').scrollTop = 0;
  showScreen('screen-detail');
  setSheetState('default');
  requestAnimationFrame(() => mapView.drawRoute(route.legs));
}

// ---------------------------------------------------------------- つなぎ込み

function init(): void {
  renderSearchPictos();
  renderPrefs();
  initPlaceInput('origin');
  initPlaceInput('dest');
  initTimePicker();
  initSheetGesture();
  // シートを動かしたら、ルートが隠れないように地図を合わせ直す（シートの動きが終わってから）
  onSheetChange(() => setTimeout(mapView.recenter, 320));

  document.querySelectorAll<HTMLElement>('.check-card[data-pref]').forEach(card =>
    card.addEventListener('click', () => {
      const key = card.dataset.pref as BurdenKey;
      prefs[key] = !prefs[key];
      renderPrefs();
    }),
  );
  document.querySelectorAll<HTMLElement>('.filter-pill[data-pref]').forEach(pill =>
    pill.addEventListener('click', () => {
      const key = pill.dataset.pref as BurdenKey;
      prefs[key] = !prefs[key];
      renderPrefs();
      runSearch(); // 重みが変わるので探し直す
    }),
  );

  $('btn-swap').addEventListener('click', swapPlaces);
  $('btn-search').addEventListener('click', goToResults);
  $('btn-back-search').addEventListener('click', () => showScreen('screen-search'));
  $('btn-back-results').addEventListener('click', () => showScreen('screen-results'));
  $('btn-map-center').addEventListener('click', mapView.recenter);
  $('btn-sheet-toggle').addEventListener('click', toggleSheet);
  $('btn-zoom-in').addEventListener('click', () => mapView.zoom(1));
  $('btn-zoom-out').addEventListener('click', () => mapView.zoom(-1));
  $('btn-start').addEventListener('click', () => tracking.toggle(currentRoute));
  tracking.initTracking();
  window.addEventListener('resize', mapView.refreshSize);

  showScreen('screen-search');
}

init();
