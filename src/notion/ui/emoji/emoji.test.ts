import { describe, expect, it } from 'vitest';
import { allEmoji, CALLOUT_EMOJI, emojiGroups, emojiInfo, isEmoji, randomEmoji, searchEmoji, searchEmojiGrouped } from '.';

describe('built-in emoji list', () => {
  it('has every common group in Notion order with Korean names', () => {
    expect(emojiGroups().map(group => group.label)).toEqual(['사람', '동물과 자연', '음식과 음료', '활동', '여행과 장소', '사물', '기호', '깃발']);
    const all = allEmoji();
    expect(all.length).toBeGreaterThan(1800);
    expect(new Set(all.map(emoji => emoji.char)).size).toBe(all.length);
    expect(all.filter(emoji => !emoji.ko)).toEqual([]);
    expect(emojiGroups()[0].items.slice(0, 4).map(emoji => emoji.char)).toEqual(['😀', '😃', '😄', '😁']); // raw G3 x04 "사람"
    for (const group of emojiGroups()) expect(group.items.length).toBeGreaterThan(50);
  });
  it('callout section = Notion\'s 24 (G3 x04), all known', () => {
    expect(CALLOUT_EMOJI).toHaveLength(24);
    expect(CALLOUT_EMOJI.slice(0, 3)).toEqual(['💡', '👉', '☝️']);
    for (const char of CALLOUT_EMOJI) expect(emojiInfo(char).ko).not.toBe('');
  });
});

describe('search (부록6C C50·C51)', () => {
  it(':smile → 😄 first; English word prefix; Korean substring', () => {
    expect(searchEmoji(':smile')[0].char).toBe('😄');
    expect(searchEmoji('smi').length).toBeGreaterThan(5);
    expect(searchEmoji('thumbs up')[0].char).toBe('👍');
    expect(searchEmoji('웃').map(emoji => emoji.char)).toContain('😄');
    expect(searchEmoji('전구')[0].char).toBe('💡');
    expect(searchEmoji('fire')[0].char).toBe('🔥');
    expect(searchEmoji('zzqqxx')).toEqual([]);
    expect(searchEmoji('')).toEqual([]);
  });
  it('grouped results keep category order (1–2 letter `:` menu shows heads)', () => {
    const groups = searchEmojiGrouped('sm');
    expect(groups.length).toBeGreaterThan(1);
    expect(groups[0].label).toBe('사람');
  });
  it('an emoji typed into the filter is accepted; random comes from the list', () => {
    expect(isEmoji('🦖')).toBe(true);
    expect(isEmoji('🇰🇷')).toBe(true);
    expect(isEmoji('👩‍💻')).toBe(true);
    expect(isEmoji('가')).toBe(false);
    expect(isEmoji('🦖🦖')).toBe(false);
    expect(randomEmoji(() => 0)).toBe('😀');
    const random = randomEmoji();
    expect(allEmoji().some(emoji => emoji.char === random)).toBe(true);
  });
});
