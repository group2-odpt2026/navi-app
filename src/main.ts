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

// ---------------------------------------------------------------- 状態

const prefs: Record<BurdenKey, boolean> = { sickness: true, crowding: false, slope: true };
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

function renderPrefs(): void {
  (Object.keys(prefs) as BurdenKey[]).forEach(key => {
    $(`card-${key}`).classList.toggle('checked', prefs[key]);
    $(`pill-${key}`).classList.toggle('inactive', !prefs[key]);
  });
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

/** 出発・到着の入力欄に、バス停の候補を出す */
function initPlaceInput(kind: 'origin' | 'dest'): void {
  const input = $<HTMLInputElement>(kind === 'origin' ? 'input-origin' : 'input-dest');
  const list = $(kind === 'origin' ? 'suggest-origin' : 'suggest-dest');
  input.value = places[kind]?.label ?? '';
  let timer: number | undefined;
  let seq = 0;

  const close = () => list.classList.remove('open');

  const render = (items: { label: string; sub?: string; pick: () => void | Promise<void> }[]) => {
    list.innerHTML = '';
    items.forEach(item => {
      const div = document.createElement('div');
      div.className = 'suggest-item';
      div.setAttribute('role', 'option');
      div.innerHTML = `<i class="bi ${item.sub === 'here' ? 'bi-crosshair' : 'bi-signpost-2'}"></i><span>${escapeHtml(item.label)}</span>`;
      // mousedown にしているのは、入力欄からフォーカスが外れる前に選べるようにするため
      div.addEventListener('mousedown', async e => {
        e.preventDefault();
        close();
        await item.pick();
      });
      list.appendChild(div);
    });
    list.classList.toggle('open', items.length > 0);
  };

  const hereItem = {
    label: '現在地',
    sub: 'here',
    pick: async () => {
      try {
        places[kind] = await currentPosition();
        input.value = '現在地';
      } catch (err) {
        toast((err as Error).message);
      }
    },
  };

  const update = async () => {
    const text = input.value.trim();
    const my = ++seq;
    if (!text) return render(kind === 'origin' ? [hereItem] : []);
    try {
      const stops = await searchStops(text);
      if (my !== seq) return; // 打っている途中の古い結果は捨てる
      const items = stops.map(p => ({
        label: p.label,
        pick: () => {
          places[kind] = p;
          input.value = p.label;
        },
      }));
      render(kind === 'origin' ? [hereItem, ...items] : items);
    } catch {
      render(kind === 'origin' ? [hereItem] : []);
    }
  };

  input.addEventListener('input', () => {
    places[kind] = null; // 打ち直したら、候補から選び直すまで未確定
    clearTimeout(timer);
    timer = window.setTimeout(update, 250);
  });
  input.addEventListener('focus', () => {
    input.select();
    update();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
}

/** 候補から選ばずに検索したときは、名前でいちばん近いバス停を使う */
async function resolvePlace(kind: 'origin' | 'dest'): Promise<Place> {
  const known = places[kind];
  if (known) return known;
  const input = $<HTMLInputElement>(kind === 'origin' ? 'input-origin' : 'input-dest');
  const text = input.value.trim();
  if (text === '現在地') return currentPosition();
  const found = (await searchStops(text))[0];
  if (!found) throw new OtpError(`「${text}」というバス停が見つかりませんでした。`);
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

function sortRoutesByPrefs(): void {
  const activeKeys = (Object.keys(prefs) as BurdenKey[]).filter(k => prefs[k]);
  if (activeKeys.length === 0) {
    routes.sort((a, b) => a.duration - b.duration || (a.fare ?? Infinity) - (b.fare ?? Infinity));
    return;
  }
  const scoreOf = (r: RouteView) =>
    activeKeys.reduce((sum, k) => sum + r.burdens[k].score, 0);
  routes.sort((a, b) =>
    scoreOf(a) - scoreOf(b) ||
    a.generalizedCost - b.generalizedCost ||
    a.duration - b.duration,
  );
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
  const anyPref = Object.values(prefs).some(Boolean);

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
            { title: '揺れ・酔い', b: b.sickness, fn: renderBusShakePictoSvg },
            { title: '混雑度', b: b.crowding, fn: renderCrowdingPictoSvg },
            { title: '坂の急さ', b: b.slope, fn: renderSlopeClimberPictoSvg },
          ].map(m => m.b.level === 'none'
            ? `<div class="v-metric-box level-none"><div class="v-metric-header">${m.title}</div><div class="v-metric-graphic"><span class="v-metric-none-dash">—</span></div><div class="v-metric-label">${m.b.label}</div></div>`
            : `<div class="v-metric-box level-${m.b.level}"><div class="v-metric-header">${m.title}</div><div class="v-metric-graphic">${m.fn(m.b.level)}</div><div class="v-metric-label">${m.b.label}</div></div>`
          ).join('')}
        </div>
        <div class="reason-line"><i class="bi bi-info-circle picto"></i><span>${escapeHtml(route.reason)}</span></div>
      </div>
      <span class="card-chevron" aria-hidden="true"><i class="bi bi-chevron-right"></i></span>
    `;
    card.addEventListener('click', () => openDetail(route));
    list.appendChild(card);
  });
}

function renderFootnote(): void {
  const provisional = routes.some(r => Object.values(r.burdens).some(b => b.provisional));
  const fnEl = $('results-footnote');
  fnEl.textContent = provisional
    ? '時刻と運賃は時刻表から計算しています。酔い・混雑・坂の表示は、いまは仮の値です。'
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
    <div class="detail-metrics-header">
      <span class="duration-big" style="font-size:30px;">${route.duration}分</span>
      <span class="fare-text" style="font-size:17px;">${fareText(route.fare)}</span>
      ${diffHtml(route, fastest)}
    </div>
    <div style="font-size:15.5px; color:var(--text-sub);">${route.timeRange.replace('→', '出発 →')} 到着</div>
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
  $('btn-start').addEventListener('click', () => toast('案内を開始しました'));
  window.addEventListener('resize', mapView.refreshSize);

  showScreen('screen-search');
}

init();
