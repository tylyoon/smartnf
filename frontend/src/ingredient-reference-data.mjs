export function referenceValue(nutrients,key){const value=nutrients?.[key];return typeof value==='number'&&Number.isFinite(value)?value:null;}
export function preparation(name){return String(name).match(/생것|삶은것|데친것|구운것(?:\(팬\))?|찐것|튀긴것|말린것/)?.[0]||'원자료에 별도 조리 상태 표시 없음 · 확인 필요';}
