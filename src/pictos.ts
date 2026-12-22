import type { Level } from './burden';

export function renderCrowdingPictoSvg(level: Level, isLarge = false): string {
     const filledCount = level === 'good' ? 1 : (level === 'mid' ? 3 : 5);
     const w = isLarge ? 70 : 58;
     const h = isLarge ? 21 : 17;
     let personsHtml = '';
     for (let i = 0; i < 5; i++) {
          const x = i * 11.6;
          const opacity = i < filledCount ? '1' : '0.24';
          personsHtml += `
               <g transform="translate(${x}, 0)" opacity="${opacity}">
                    <circle cx="5" cy="3.8" r="2.5" fill="currentColor" />
                    <path d="M1 14.5c0-2.5 1.8-4.2 4-4.2s4 1.7 4 4.2" fill="currentColor" />
               </g>
          `;
     }
     return `<svg width="${w}" height="${h}" viewBox="0 0 56.4 16" aria-hidden="true">${personsHtml}</svg>`;
}

export function renderSlopeClimberPictoSvg(level: Level, isLarge = false): string {
     const w = isLarge ? 56 : 48;
     const h = isLarge ? 27 : 23;
     if (level === 'good') {
          return `
               <svg width="${w}" height="${h}" viewBox="0 0 46 22" fill="none" aria-hidden="true">
                    <path d="M4 19 L42 17.5 L42 19 Z" fill="currentColor" fill-opacity="0.2" />
                    <line x1="4" y1="19" x2="42" y2="17.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
                    <g transform="translate(20, 4)">
                         <circle cx="3" cy="2" r="2" fill="currentColor" />
                         <path d="M3 4.5 L2.5 9.5 M2.8 6 L0.5 8.5 M2.8 6 L5.2 8 M2.5 9.5 L0.5 14 M2.5 9.5 L5 13.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                    </g>
               </svg>
          `;
     }
     if (level === 'mid') {
          return `
               <svg width="${w}" height="${h}" viewBox="0 0 46 22" fill="none" aria-hidden="true">
                    <path d="M4 19.5 L42 11 L42 19.5 Z" fill="currentColor" fill-opacity="0.22" />
                    <line x1="4" y1="19.5" x2="42" y2="11" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
                    <g transform="translate(19, 2.5) rotate(8)">
                         <circle cx="3.5" cy="2" r="2" fill="currentColor" />
                         <path d="M3.2 4.5 L2.2 9.2 M3 5.8 L0.5 8.2 M3 5.8 L5.5 7.2 M2.2 9.2 L0.2 13.5 M2.2 9.2 L4.8 12.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                    </g>
               </svg>
          `;
     }
     return `
          <svg width="${w}" height="${h}" viewBox="0 0 46 22" fill="none" aria-hidden="true">
               <path d="M6 20 L38 4 L38 20 Z" fill="currentColor" fill-opacity="0.25" />
               <line x1="6" y1="20" x2="38" y2="4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
               <g transform="translate(16, 1.5) rotate(18)">
                    <circle cx="4" cy="2" r="2" fill="currentColor" />
                    <path d="M3.5 4.5 L2 9 M3.2 5.6 L0.8 8 M3.2 5.6 L6 6.5 M2 9 L0 13.2 M2 9 L4.8 11.2" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" />
               </g>
          </svg>
     `;
}

export function renderBusShakePictoSvg(level: Level, isLarge = false): string {
     const w = isLarge ? 70 : 58;
     const h = isLarge ? 27 : 22;
     let wavesHtml = '';
     if (level === 'good') {
          wavesHtml = '';
     } else if (level === 'mid') {
          wavesHtml = `
               <path d="M12.5 4.5 Q 10.5 7.5 12.5 10.5 T 12.5 16.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none" />
               <path d="M47.5 4.5 Q 49.5 7.5 47.5 10.5 T 47.5 16.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none" />
          `;
     } else {
          wavesHtml = `
               <path d="M13 3.5 Q 11 6.5 13 9.5 T 13 15 T 13 19" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none" />
               <path d="M8.5 3 Q 6.5 6.5 8.5 10 T 8.5 16.5 T 8.5 20" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none" />
               <path d="M4 4 Q 2 7.5 4 11 T 4 17.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none" opacity="0.75" />

               <path d="M47 3.5 Q 49 6.5 47 9.5 T 47 15 T 47 19" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none" />
               <path d="M51.5 3 Q 53.5 6.5 51.5 10 T 51.5 16.5 T 51.5 20" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none" />
               <path d="M56 4 Q 58 7.5 56 11 T 56 17.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none" opacity="0.75" />
          `;
     }

     return `
          <svg width="${w}" height="${h}" viewBox="0 0 60 22" fill="none" aria-hidden="true">
               ${wavesHtml}
               <g transform="translate(15.5, 2.5)">
                    <rect x="0" y="0.5" width="29" height="14" rx="2.6" fill="currentColor" />
                    <rect x="2" y="2.5" width="5.5" height="5" rx="0.8" fill="#FFFFFF" fill-opacity="0.88" />
                    <rect x="9" y="2.5" width="8.5" height="5" rx="0.8" fill="#FFFFFF" fill-opacity="0.88" />
                    <rect x="19" y="2.5" width="8" height="5" rx="0.8" fill="#FFFFFF" fill-opacity="0.88" />
                    <circle cx="6.5" cy="14.8" r="2.6" fill="currentColor" stroke="#FFFFFF" stroke-width="1.15" />
                    <circle cx="22.5" cy="14.8" r="2.6" fill="currentColor" stroke="#FFFFFF" stroke-width="1.15" />
               </g>
          </svg>
     `;
}

/* 検索画面のピクトグラムをB案・C案ともに坂を登る人で統一 */

/** 横から見たバスのピクトグラム（一覧・詳細の移動アイコン用） */
export function renderSideBusPictoSvg(className = ''): string {
  const cls = className ? ` class="${className}"` : '';
  return `<svg${cls} viewBox="0 0 26 24" width="1.15em" height="1em" fill="currentColor" aria-hidden="true" style="display:inline-block;vertical-align:-0.14em;">
    <path d="M3 5C1.9 5 1 5.9 1 7v8c0 .95.67 1.74 1.56 1.94A2.5 2.5 0 0 0 5 19a2.5 2.5 0 0 0 2.45-2h10.1a2.5 2.5 0 0 0 2.45 2 2.5 2.5 0 0 0 2.44-2.06C23.33 16.74 24 15.95 24 15V7.5C24 6.12 22.88 5 21.5 5H3zm0 2h4v4.5H3V7zm5.5 0h5v4.5h-5V7zm6.5 0h4v4.5h-4V7zm5.5 0h1c.28 0 .5.22.5.5v4h-1.5V7zM5 15.2a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6zm15 0a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z"/>
  </svg>`;
}
