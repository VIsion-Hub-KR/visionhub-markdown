import { NOTION_COLORS } from '../schema';

// Per-device editor preferences in localStorage (Notion keeps the same values per device: LocalPreferenceStore).
// REA 부록6C §2-4 (최근 사용 색), 추가측정 §3-11 D-7~D-10 (새 콜아웃 기본 아이콘·색), 설계 §8 (첫 기본값 💡·색 없음).

export const PREF_KEYS = {
  recentColors: 'nb-recent-colors',
  calloutIcon: 'nb-callout-icon',
  calloutColor: 'nb-callout-color',
  recentEmoji: 'nb-recent-emoji',
} as const;

/** First default icon for a new callout (설계 §8: 💡, inference from Notion's examples). */
export const DEFAULT_CALLOUT_ICON = '💡';
const RECENT_COLOR_LIMIT = 5; // 부록6C §2-4: 최대 5개
const RECENT_EMOJI_LIMIT = 24; // two picker rows of 12 (G3 x04 "최근 사용한 항목")

function read(key: string): string | null {
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}
function write(key: string, value: string) {
  try { globalThis.localStorage?.setItem(key, value); } catch { /* storage unavailable: keep defaults */ }
}
function readList(key: string): string[] {
  try {
    const value: unknown = JSON.parse(read(key) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}
/** Most recent first, no duplicates, at most `limit`. */
function pushFront(key: string, value: string, limit: number): string[] {
  const next = [value, ...readList(key).filter(item => item !== value)].slice(0, limit);
  write(key, JSON.stringify(next));
  return next;
}

/** "red", "red_bg" … (no "default"). */
export function isColorValue(value: unknown): value is string {
  return typeof value === 'string' && (NOTION_COLORS as readonly string[]).includes(value.replace(/_bg$/, ''));
}

/** Recently used text/background colors, newest first (최근 사용, max 5). */
export function recentColors(): string[] {
  return readList(PREF_KEYS.recentColors).filter(isColorValue).slice(0, RECENT_COLOR_LIMIT);
}
/** A color was applied: move it to the front. 부록6C §2-4 "방금 쓴 색이 맨 앞. 이미 있으면 맨 앞으로" */
export function rememberColor(value: string): string[] {
  return isColorValue(value) ? pushFront(PREF_KEYS.recentColors, value, RECENT_COLOR_LIMIT) : recentColors();
}

/** Icon and color for a callout made in the UI (`/콜아웃`, 전환, `+`). D-7, D-8, D-10. icon "" = no icon. */
export function calloutDefaults(): { icon: string; color: string | null } {
  const icon = read(PREF_KEYS.calloutIcon);
  const color = read(PREF_KEYS.calloutColor);
  return { icon: icon ?? DEFAULT_CALLOUT_ICON, color: isColorValue(color) ? color : null };
}
/** Picker choice (emoji, 랜덤) or 제거 ("") becomes the next callout's icon. D-7 */
export function rememberCalloutIcon(icon: string) {
  write(PREF_KEYS.calloutIcon, icon);
}
/** Callout block-menu color ("red", "red_bg", null = default background) becomes the next callout's color. D-8 */
export function rememberCalloutColor(color: string | null) {
  write(PREF_KEYS.calloutColor, isColorValue(color) ? color : '');
}

/** Emoji picked in the picker or the `:` menu, newest first. */
export function recentEmoji(): string[] {
  return readList(PREF_KEYS.recentEmoji).slice(0, RECENT_EMOJI_LIMIT);
}
export function rememberEmoji(emoji: string): string[] {
  return emoji ? pushFront(PREF_KEYS.recentEmoji, emoji, RECENT_EMOJI_LIMIT) : recentEmoji();
}
