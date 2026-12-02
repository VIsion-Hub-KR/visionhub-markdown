// Last item run from the `/` menu, per device (localStorage). Shown as 추천 ("추천 항목은 최근 사용에 따라 바뀜",
// REA §3-3 검수3; raw t2a/g4 s01: the used 콜아웃 or 노란색 배경 shows up there). New-callout defaults live in ../prefs.ts.

const RECENT_KEY = 'nb-slash-recent';

export function recentSlashItem(): string | null {
  try { return globalThis.localStorage?.getItem(RECENT_KEY) ?? null; } catch { return null; }
}
export function rememberSlashItem(id: string) {
  try { globalThis.localStorage?.setItem(RECENT_KEY, id); } catch { /* storage unavailable: no 추천 */ }
}
