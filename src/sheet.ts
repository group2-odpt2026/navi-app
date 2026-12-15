/**
 * 案内画面の下から出るシート（3段階：広げる／ふつう／小さく）。プロトタイプの動きをそのまま移したもの。
 */
export type SheetState = 'default' | 'expanded' | 'minimized';

let sheetState: SheetState = 'default';
let onChange: (s: SheetState) => void = () => {};

export function onSheetChange(cb: (s: SheetState) => void): void {
  onChange = cb;
}

export function setSheetState(next: SheetState): void {
  sheetState = next;
  const sheet = document.getElementById('detail-sheet')!;
  const toggleBtn = document.getElementById('btn-sheet-toggle');
  sheet.style.transform = '';
  sheet.classList.remove('expanded', 'minimized');
  if (next === 'expanded') sheet.classList.add('expanded');
  if (next === 'minimized') sheet.classList.add('minimized');
  if (toggleBtn) toggleBtn.textContent = next === 'minimized' ? 'ルート詳細を表示' : '地図を広く見る';
  onChange(next);
}

export function toggleSheet(): void {
  setSheetState(sheetState === 'minimized' ? 'default' : 'minimized');
}

export function initSheetGesture(): void {
  const sheet = document.getElementById('detail-sheet')!;
  const handle = document.getElementById('sheet-handle-area')!;
  const body = document.getElementById('detail-content')!;

  let startY = 0;
  let currentDeltaY = 0;
  let isDragging = false;
  let startTime = 0;

  function offsetOf(state: SheetState): number {
    const h = sheet.offsetHeight || 500;
    if (state === 'expanded') return 0;
    if (state === 'minimized') return Math.max(140, h - 186);
    return Math.round(h * 0.26);
  }

  function onDragStart(y: number) {
    isDragging = true;
    startY = y;
    currentDeltaY = 0;
    startTime = Date.now();
    sheet.classList.add('dragging');
  }

  function onDragMove(y: number) {
    if (!isDragging) return;
    const rawDelta = y - startY;
    const maxT = offsetOf('minimized');
    let next = offsetOf(sheetState) + rawDelta;
    if (next < 0) next = next * 0.25;
    if (next > maxT) next = maxT + (next - maxT) * 0.25;
    currentDeltaY = rawDelta;
    sheet.style.transform = `translateY(${next}px)`;
  }

  function onDragEnd() {
    if (!isDragging) return;
    isDragging = false;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
    const elapsed = Date.now() - startTime;
    if (Math.abs(currentDeltaY) < 6 && elapsed < 250) {
      if (sheetState === 'minimized') setSheetState('default');
      else if (sheetState === 'default') setSheetState('expanded');
      else setSheetState('default');
      return;
    }
    if (currentDeltaY < -40) setSheetState(sheetState === 'minimized' ? 'default' : 'expanded');
    else if (currentDeltaY > 45) setSheetState(sheetState === 'expanded' ? 'default' : 'minimized');
    else setSheetState(sheetState);
  }

  handle.addEventListener('touchstart', e => onDragStart(e.touches[0].clientY), { passive: true });
  handle.addEventListener('touchmove', e => onDragMove(e.touches[0].clientY), { passive: true });
  handle.addEventListener('touchend', onDragEnd);
  handle.addEventListener('mousedown', e => {
    onDragStart(e.clientY);
    const move = (ev: MouseEvent) => onDragMove(ev.clientY);
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      onDragEnd();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });

  let listStartY = 0;
  let pulling = false;
  body.addEventListener('touchstart', e => {
    listStartY = e.touches[0].clientY;
    pulling = false;
  }, { passive: true });
  body.addEventListener('touchmove', e => {
    const y = e.touches[0].clientY;
    const dy = y - listStartY;
    const shouldPull =
      (sheetState !== 'expanded' && dy < -12) ||
      (sheetState !== 'minimized' && body.scrollTop <= 0 && dy > 8);
    if (!shouldPull) return;
    if (!pulling) {
      pulling = true;
      onDragStart(y);
    } else {
      onDragMove(y);
    }
  }, { passive: true });
  body.addEventListener('touchend', () => {
    if (pulling) {
      pulling = false;
      onDragEnd();
    }
  });
}
