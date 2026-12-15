/**
 * 出発時刻のドラムロール。プロトタイプの動きをそのまま移し、OTPに渡す日付・時刻を作れるようにしたもの。
 */
const ITEM_HEIGHT = 46;
const LOOP_SETS = 5;
const DAYS = ['今日', '明日'];

export const timeState = { isNow: true, dayIndex: 0, hour: 0, minute: 0 };

function buildStaticColumn(el: HTMLElement, items: string[], onSelect: (i: number) => void) {
  el.innerHTML = '';
  items.forEach((label, idx) => {
    const div = document.createElement('div');
    div.className = 'wheel-item';
    div.textContent = label;
    div.onclick = () => el.scrollTo({ top: idx * ITEM_HEIGHT, behavior: 'smooth' });
    el.appendChild(div);
  });
  let timer: number | undefined;
  el.addEventListener('scroll', () => {
    const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / ITEM_HEIGHT)));
    Array.from(el.children).forEach((c, i) => c.classList.toggle('selected', i === idx));
    clearTimeout(timer);
    timer = window.setTimeout(() => onSelect(idx), 80);
  }, { passive: true });
}

function buildLoopColumn(el: HTMLElement, items: string[], onSelect: (i: number) => void) {
  el.innerHTML = '';
  const n = items.length;
  const center = Math.floor(LOOP_SETS / 2) * n;
  for (let s = 0; s < LOOP_SETS; s++) {
    items.forEach((label, idx) => {
      const abs = s * n + idx;
      const div = document.createElement('div');
      div.className = 'wheel-item';
      div.textContent = label;
      div.onclick = () => el.scrollTo({ top: abs * ITEM_HEIGHT, behavior: 'smooth' });
      el.appendChild(div);
    });
  }
  let timer: number | undefined;
  let adjusting = false;
  el.addEventListener('scroll', () => {
    if (adjusting) return;
    const raw = Math.round(el.scrollTop / ITEM_HEIGHT);
    const mod = ((raw % n) + n) % n;
    Array.from(el.children).forEach((c, i) => c.classList.toggle('selected', i === raw));
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (raw < n || raw >= (LOOP_SETS - 1) * n) {
        adjusting = true;
        el.style.scrollSnapType = 'none';
        el.scrollTop = (center + mod) * ITEM_HEIGHT;
        Array.from(el.children).forEach((c, i) => c.classList.toggle('selected', i === center + mod));
        requestAnimationFrame(() => {
          el.style.scrollSnapType = 'y mandatory';
          adjusting = false;
        });
      }
      onSelect(mod);
    }, 80);
  }, { passive: true });
}

function syncPositions() {
  const day = document.getElementById('wheel-day')!;
  const hour = document.getElementById('wheel-hour')!;
  const min = document.getElementById('wheel-minute')!;
  const h = Math.floor(LOOP_SETS / 2) * 24 + timeState.hour;
  const m = Math.floor(LOOP_SETS / 2) * 60 + timeState.minute;
  day.scrollTo({ top: timeState.dayIndex * ITEM_HEIGHT });
  hour.scrollTo({ top: h * ITEM_HEIGHT });
  min.scrollTo({ top: m * ITEM_HEIGHT });
  ([[day, timeState.dayIndex], [hour, h], [min, m]] as [HTMLElement, number][]).forEach(([el, active]) =>
    Array.from(el.children).forEach((c, i) => c.classList.toggle('selected', i === active)),
  );
}

function open() {
  if (timeState.isNow) {
    const now = new Date();
    timeState.dayIndex = 0;
    timeState.hour = now.getHours();
    timeState.minute = now.getMinutes();
  }
  document.getElementById('time-picker-backdrop')!.classList.add('open');
  document.getElementById('time-picker-sheet')!.classList.add('open');
  requestAnimationFrame(syncPositions);
}

function close() {
  document.getElementById('time-picker-backdrop')!.classList.remove('open');
  document.getElementById('time-picker-sheet')!.classList.remove('open');
}

/** 画面に出す文言（「今すぐ出発」「明日 08:30 出発」など） */
export function timeLabel(): string {
  if (timeState.isNow) return '今すぐ出発';
  const hh = String(timeState.hour).padStart(2, '0');
  const mm = String(timeState.minute).padStart(2, '0');
  return `${DAYS[timeState.dayIndex]} ${hh}:${mm} 出発`;
}

/** OTPに渡す日付（YYYY-MM-DD）と時刻（HH:MM） */
export function departure(): { date: string; time: string } {
  const d = new Date();
  if (!timeState.isNow) {
    d.setDate(d.getDate() + timeState.dayIndex);
    d.setHours(timeState.hour, timeState.minute, 0, 0);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

export function initTimePicker(): void {
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
  const minutes = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
  buildStaticColumn(document.getElementById('wheel-day')!, DAYS, i => (timeState.dayIndex = i));
  buildLoopColumn(document.getElementById('wheel-hour')!, hours, v => (timeState.hour = v));
  buildLoopColumn(document.getElementById('wheel-minute')!, minutes, v => (timeState.minute = v));

  const input = document.getElementById('input-time') as HTMLInputElement;
  document.getElementById('row-time')!.addEventListener('click', open);
  document.getElementById('time-picker-backdrop')!.addEventListener('click', close);
  document.getElementById('btn-time-now')!.addEventListener('click', () => {
    timeState.isNow = true;
    input.value = timeLabel();
    close();
  });
  document.getElementById('btn-time-ok')!.addEventListener('click', () => {
    timeState.isNow = false;
    input.value = timeLabel();
    close();
  });
}
