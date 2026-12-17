/**
 * GPSでのルート追従（案内中の画面）。
 *
 *  - 「このルートで出発」で開始、「案内を終了」・一覧に戻る・到着で終了
 *  - 地図に現在地（青い点と、位置の誤差の円）を出し、現在地を追いかける
 *    （地図を指で動かしたら追いかけるのをやめ、「現在地」ボタンで戻る）
 *  - 今どの区間にいるかを、経路の線にいちばん近い場所から判断して、上の帯に出す
 *  - バスで降りるバス停の手前（約400m）で知らせる（画面表示と振動）
 *  - 経路から離れた状態が続いたら知らせる
 *
 * 位置情報は HTTPS のページ（開発中は localhost も可）でしか使えない。
 */
import './tracking.css';
import L from 'leaflet';
import { leafletMap } from './map';
import { decodePolyline, type OtpLeg } from './otp';
import { hhmm, type RouteView } from './routes';
import { setSheetState } from './sheet';

/** 降りるバス停がこれより近くなったら「まもなく」と知らせる（m） */
const ALIGHT_WARN_M = 400;
/** 目的地にこれより近づいたら到着とみなす（m） */
const ARRIVE_M = 40;
/** 経路からこれ以上離れたら「外れている」とみなす（m。GPSの誤差が大きいときは誤差の1.5倍） */
const OFF_ROUTE_M = 60;
/** 外れている判定が、この回数続いたら知らせる（1回だけのGPSのぶれで騒がないため） */
const OFF_ROUTE_COUNT = 3;

interface LegLine {
  leg: OtpLeg;
  pts: L.LatLng[];
  /** 線の始まりから各点までの距離（m） */
  cum: number[];
}

interface Progress {
  legIndex: number;
  /** その区間の線の上で、始まりからどこまで来たか（m） */
  along: number;
  /** 経路の線からの距離（m） */
  off: number;
}

let route: RouteView | null = null;
let lines: LegLine[] = [];
let watchId: number | null = null;
let following = true;
let lastIndex = 0;
let offCount = 0;
let warnedAlightFor = -1;
let lastPos: L.LatLng | null = null;
/** 最後に位置が届いた時刻（ミリ秒） */
let lastFixAt = 0;
let dotLayer: L.LayerGroup | null = null;
let banner: HTMLElement | null = null;
let followBtn: HTMLButtonElement | null = null;

const $ = (id: string) => document.getElementById(id)!;

export function isActive(): boolean {
  return watchId !== null;
}

// ---------------------------------------------------------------- 計算

function buildLines(legs: OtpLeg[]): LegLine[] {
  return legs.map(leg => {
    const raw = leg.legGeometry?.points
      ? decodePolyline(leg.legGeometry.points)
      : [
          [leg.from.lat, leg.from.lon] as [number, number],
          [leg.to.lat, leg.to.lon] as [number, number],
        ];
    const pts = raw.map(p => L.latLng(p[0], p[1]));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i - 1].distanceTo(pts[i]));
    return { leg, pts, cum };
  });
}

/** 点 p から線分 a-b へのいちばん近い点の、a からの割合（0〜1）と距離（m） */
function nearestOnSegment(p: L.LatLng, a: L.LatLng, b: L.LatLng): { t: number; d: number } {
  // 狭い範囲なので、緯度経度をメートルの平面に直して計算する
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110540;
  const ax = (a.lng - p.lng) * kx, ay = (a.lat - p.lat) * ky;
  const bx = (b.lng - p.lng) * kx, by = (b.lat - p.lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return { t, d: Math.hypot(ax + t * dx, ay + t * dy) };
}

/**
 * 今いる区間を探す。後戻りしないように、前回の区間の1つ前から先だけを見る
 * （行きと帰りで同じ道を通るときに、前の区間に戻ってしまうのを防ぐ）。
 */
function locate(p: L.LatLng): Progress {
  let best: Progress = { legIndex: lastIndex, along: 0, off: Infinity };
  for (let li = Math.max(0, lastIndex - 1); li < lines.length; li++) {
    const { pts, cum } = lines[li];
    for (let i = 0; i < pts.length - 1; i++) {
      const { t, d } = nearestOnSegment(p, pts[i], pts[i + 1]);
      // 同じくらい近ければ、先の区間を優先する（区間の境目で前に進みやすくする）
      if (d < best.off - 1 || (d <= best.off + 1 && li > best.legIndex)) {
        best = { legIndex: li, along: cum[i] + t * (cum[i + 1] - cum[i]), off: d };
      }
    }
  }
  return best;
}

const meters = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.max(10, Math.round(m / 10) * 10)}m`);

/** 区間の中で、まだ先にあるバス停の数 */
function stopsLeft(l: LegLine, along: number): number {
  const stops = l.leg.intermediateStops ?? [];
  if (!stops.length) return 1;
  // 途中のバス停の位置は分からないので、残りの距離の割合からおおよそを出す
  const total = l.cum[l.cum.length - 1] || 1;
  return Math.max(1, Math.ceil(((total - along) / total) * (stops.length + 1)));
}

// ---------------------------------------------------------------- 表示

function ensureUi(): void {
  const viewport = $('map-viewport');
  if (!banner) {
    banner = document.createElement('div');
    banner.className = 'nav-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    viewport.appendChild(banner);
  }
  if (!followBtn) {
    followBtn = document.createElement('button');
    followBtn.type = 'button';
    followBtn.className = 'nav-follow-btn';
    followBtn.innerHTML = '<i class="bi bi-cursor-fill"></i><span>現在地</span>';
    followBtn.addEventListener('click', () => {
      following = true;
      followBtn!.classList.remove('show');
      if (lastPos) leafletMap()?.setView(lastPos, Math.max(leafletMap()!.getZoom(), 17));
    });
    viewport.appendChild(followBtn);
  }
  banner.classList.add('show');
}

function setBanner(kind: 'walk' | 'ride' | 'wait' | 'warn' | 'alight' | 'done' | 'info', title: string, sub = ''): void {
  if (!banner) return;
  const icon = {
    walk: 'bi-person-walking',
    ride: 'bi-bus-front-fill',
    wait: 'bi-hourglass-split',
    warn: 'bi-exclamation-triangle-fill',
    alight: 'bi-bell-fill',
    done: 'bi-flag-fill',
    info: 'bi-crosshair',
  }[kind];
  banner.className = `nav-banner show kind-${kind}`;
  banner.innerHTML = `
    <i class="bi ${icon} nav-banner-icon"></i>
    <div class="nav-banner-texts">
      <div class="nav-banner-title"></div>
      <div class="nav-banner-sub"></div>
    </div>`;
  banner.querySelector('.nav-banner-title')!.textContent = title;
  banner.querySelector('.nav-banner-sub')!.textContent = sub;
}

function drawMe(p: L.LatLng, accuracy: number): void {
  const map = leafletMap();
  if (!map) return;
  if (!dotLayer) dotLayer = L.layerGroup().addTo(map);
  dotLayer.clearLayers();
  L.circle(p, { radius: accuracy, color: '#2F6FD6', weight: 1, opacity: 0.4, fillColor: '#2F6FD6', fillOpacity: 0.12, interactive: false }).addTo(dotLayer);
  L.circleMarker(p, { radius: 8, color: '#FFFFFF', weight: 3, fillColor: '#2F6FD6', fillOpacity: 1, interactive: false }).addTo(dotLayer);
  if (following) map.panTo(p, { animate: true });
}

function setStartButton(active: boolean): void {
  const label = document.querySelector('#btn-start span');
  const icon = document.querySelector('#btn-start i');
  if (label) label.textContent = active ? '案内を終了' : 'このルートで出発';
  if (icon) icon.className = `bi ${active ? 'bi-stop-circle' : 'bi-compass-fill'} picto`;
  $('btn-start').classList.toggle('nav-active', active);
  $('map-viewport').classList.toggle('nav-on', active || !!banner?.classList.contains('show'));
}

function notify(text: string): void {
  // 振動は、対応している端末（主にAndroid）だけ。iPhoneのブラウザは振動しない
  navigator.vibrate?.([200, 100, 200]);
  const t = $('toast');
  $('toast-text').textContent = text;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3500);
}

// ---------------------------------------------------------------- 位置が届いたとき

function onPosition(pos: GeolocationPosition): void {
  if (!route) return;
  const p = L.latLng(pos.coords.latitude, pos.coords.longitude);
  const acc = pos.coords.accuracy;
  lastPos = p;
  lastFixAt = Date.now();
  drawMe(p, acc);

  // 到着
  const last = route.legs[route.legs.length - 1];
  if (p.distanceTo(L.latLng(last.to.lat, last.to.lon)) <= Math.max(ARRIVE_M, Math.min(acc, 80))) {
    setBanner('done', '目的地に着きました', 'おつかれさまでした');
    notify('目的地に着きました');
    stop(false);
    return;
  }

  const prog = locate(p);
  // 外れているか
  if (prog.off > Math.max(OFF_ROUTE_M, acc * 1.5)) {
    offCount++;
    if (offCount >= OFF_ROUTE_COUNT) {
      setBanner('warn', 'ルートから外れています', `経路まで約${meters(prog.off)}。地図の線に戻るか、一覧に戻って探し直してください`);
    }
    // GPSが一瞬ぶれただけかもしれないので、それまでの案内はそのまま残す
    return;
  } else {
    offCount = 0;
  }
  lastIndex = prog.legIndex;

  const l = lines[prog.legIndex];
  const leg = l.leg;
  const left = Math.max(0, l.cum[l.cum.length - 1] - prog.along);
  const isLast = prog.legIndex === lines.length - 1;
  const routeName = leg.route?.shortName || leg.route?.longName || 'バス';

  if (!leg.transitLeg) {
    const next = lines[prog.legIndex + 1]?.leg;
    if (next?.transitLeg && left < 30) {
      const wait = Math.round((next.startTime - Date.now()) / 60000);
      setBanner('wait', `${next.from.name}で ${next.route?.shortName ?? 'バス'} を待つ`, `${hhmm(next.startTime)} 発${wait > 0 ? `（あと約${wait}分）` : ''}`);
    } else {
      setBanner('walk', isLast ? `目的地まで あと${meters(left)}` : `${leg.to.name}まで歩く`, isLast ? '地図の点線に沿って歩きます' : `あと${meters(left)}`);
    }
    return;
  }

  // バスの区間：まだ乗っていない（乗り場の近くで、発車前）
  if (prog.along < 30 && Date.now() < leg.startTime) {
    const wait = Math.round((leg.startTime - Date.now()) / 60000);
    setBanner('wait', `${leg.from.name}で ${routeName} を待つ`, `${hhmm(leg.startTime)} 発${wait > 0 ? `（あと約${wait}分）` : ''}${leg.headsign ? `・${leg.headsign}行き` : ''}`);
    return;
  }
  if (left <= ALIGHT_WARN_M) {
    setBanner('alight', `まもなく ${leg.to.name}`, '次で降ります。降車ボタンを押しましょう');
    if (warnedAlightFor !== prog.legIndex) {
      warnedAlightFor = prog.legIndex;
      notify(`まもなく ${leg.to.name}。次で降ります`);
    }
    return;
  }
  setBanner('ride', `${routeName} に乗車中`, `${leg.to.name}で降ります・あと約${stopsLeft(l, prog.along)}駅（${meters(left)}）`);
}

function onError(err: GeolocationPositionError): void {
  if (err.code === err.PERMISSION_DENIED) {
    setBanner('warn', '位置情報が許可されていません', '端末やブラウザの設定で、このページの位置情報を許可してください');
    stop(false);
  } else if (Date.now() - lastFixAt > 30000) {
    // 止まっているときなどに一時的に取れないことはよくあるので、30秒以上届かないときだけ知らせる
    setBanner('warn', '現在地を取得できません', '屋内や地下では取れないことがあります。そのまま待つと再開します');
  }
}

// ---------------------------------------------------------------- 開始・終了

export function start(r: RouteView): void {
  if (!navigator.geolocation) {
    notify('この端末では現在地を使えません');
    return;
  }
  stop(true);
  route = r;
  lines = buildLines(r.legs);
  following = true;
  lastIndex = 0;
  offCount = 0;
  warnedAlightFor = -1;
  lastFixAt = Date.now();
  ensureUi();
  setBanner('info', '現在地を探しています…', '位置情報の許可を求められたら「許可」を選んでください');
  setStartButton(true);
  setSheetState('minimized'); // 地図を広く見せる
  watchId = navigator.geolocation.watchPosition(onPosition, onError, {
    enableHighAccuracy: true,
    maximumAge: 2000,
    timeout: 20000,
  });
}

/**
 * @param clearBanner 上の帯も消すか（到着や許可なしのときは、知らせを残すので消さない）
 */
export function stop(clearBanner = true): void {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  setStartButton(false);
  followBtn?.classList.remove('show');
  if (clearBanner) {
    banner?.classList.remove('show');
    dotLayer?.clearLayers();
    document.getElementById('map-viewport')?.classList.remove('nav-on');
  }
}

export function toggle(r: RouteView | null): void {
  if (isActive()) stop();
  else if (r) start(r);
}

/** 1回だけ呼ぶ。地図を指で動かしたら追いかけるのをやめる、など */
export function initTracking(): void {
  // 一覧に戻ったら案内も終わる
  $('btn-back-results').addEventListener('click', () => stop());
  // 地図ができたら、指で動かしたときの動きを付ける（地図は最初にルートを開いたときにできる）
  const attach = () => {
    const map = leafletMap();
    if (!map) return false;
    map.on('dragstart', () => {
      if (!isActive()) return;
      following = false;
      followBtn?.classList.add('show');
    });
    return true;
  };
  if (!attach()) {
    const timer = setInterval(() => attach() && clearInterval(timer), 500);
  }
  // シートを動かすと、ルート全体が見えるように地図が合わせ直される。案内中は現在地に戻す
  new MutationObserver(() => {
    if (isActive() && following && lastPos) {
      setTimeout(() => leafletMap()?.panTo(lastPos!), 400);
    }
  }).observe($('detail-sheet'), { attributes: true, attributeFilter: ['class'] });
}
