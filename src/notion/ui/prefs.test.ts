import { beforeEach, describe, expect, it } from 'vitest';
import { calloutDefaults, PREF_KEYS, recentColors, recentEmoji, rememberCalloutColor, rememberCalloutIcon, rememberColor, rememberEmoji } from './prefs';

beforeEach(() => localStorage.clear());

describe('recent colors (부록6C §2-4)', () => {
  it('newest first, an existing color moves to the front, at most 5, stored in nb-recent-colors', () => {
    for (const value of ['red', 'pink_bg', 'blue_bg', 'yellow_bg']) rememberColor(value);
    expect(recentColors()).toEqual(['yellow_bg', 'blue_bg', 'pink_bg', 'red']);
    rememberColor('red');
    rememberColor('blue_bg');
    expect(recentColors()).toEqual(['blue_bg', 'red', 'yellow_bg', 'pink_bg']);
    for (const value of ['gray', 'green', 'purple']) rememberColor(value);
    expect(recentColors()).toEqual(['purple', 'green', 'gray', 'blue_bg', 'red']);
    expect(JSON.parse(localStorage.getItem(PREF_KEYS.recentColors)!)).toHaveLength(5);
  });
  it('ignores unknown values and broken storage', () => {
    rememberColor('default');
    expect(recentColors()).toEqual([]);
    localStorage.setItem(PREF_KEYS.recentColors, '{oops');
    expect(recentColors()).toEqual([]);
  });
});

describe('new callout defaults (추가측정 §3-11 D-7~D-10, 설계 §8)', () => {
  it('first default is 💡 and no color', () => {
    expect(calloutDefaults()).toEqual({ icon: '💡', color: null });
  });
  it('a picked icon, 제거 (""), and a callout color become the next defaults', () => {
    rememberCalloutIcon('📌');
    rememberCalloutColor('gray_bg');
    expect(localStorage.getItem('nb-callout-icon')).toBe('📌');
    expect(localStorage.getItem('nb-callout-color')).toBe('gray_bg');
    expect(calloutDefaults()).toEqual({ icon: '📌', color: 'gray_bg' });
    rememberCalloutIcon('');
    rememberCalloutColor(null);
    expect(calloutDefaults()).toEqual({ icon: '', color: null });
  });
});

describe('recent emoji', () => {
  it('newest first without duplicates, at most 24', () => {
    for (let i = 0; i < 30; i++) rememberEmoji(String.fromCodePoint(0x1f600 + i));
    rememberEmoji('😀');
    const list = recentEmoji();
    expect(list).toHaveLength(24);
    expect(list[0]).toBe('😀');
    expect(new Set(list).size).toBe(24);
  });
});
