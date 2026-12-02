import { CALLOUT_EMOJI, EMOJI_GROUP_SOURCES } from './data';

// Built-in emoji list and search for the icon picker and the `:` menu (설계 §8: 앱 내장 목록, 네트워크 없음).
// Search: Korean name substring (`:웃`), English word prefix (`:smi`), chat shortcodes (`:smile` → 😄). 부록6C C50·C51

export type Emoji = { char: string; ko: string; en: string; alias: string };
export type EmojiGroup = { id: string; label: string; icon: string; items: Emoji[] };

export { CALLOUT_EMOJI };

let groups: EmojiGroup[] | null = null;
let byChar: Map<string, Emoji> | null = null;
const bare = (text: string) => text.replace(/️/g, '');

export function emojiGroups(): EmojiGroup[] {
  if (!groups) {
    groups = EMOJI_GROUP_SOURCES.map(({ id, label, icon, rows }) => ({
      id, label, icon,
      items: rows.split('\n').map(row => {
        const [char, ko = '', en = '', alias = ''] = row.split('\t');
        return { char, ko, en, alias };
      }),
    }));
    byChar = new Map(groups.flatMap(group => group.items.map(item => [bare(item.char), item] as const)));
  }
  return groups;
}

export function allEmoji(): Emoji[] {
  return emojiGroups().flatMap(group => group.items);
}

/** Entry for an emoji (variation selectors ignored), or a bare entry for one that is not in the list. */
export function emojiInfo(char: string): Emoji {
  emojiGroups();
  return byChar!.get(bare(char)) ?? { char, ko: '', en: '', alias: '' };
}

/** True when the text is one pictographic emoji (used to accept emoji typed into the filter box). */
export function isEmoji(text: string): boolean {
  const value = text.trim();
  if (!value || !/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(value)) return false;
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].length === 1;
}

const normalize = (text: string) => text.normalize('NFC').toLowerCase().trim();

/** Rank of one emoji for a query (lower = better), or -1 when it does not match. */
function rank(emoji: Emoji, query: string, words: string[]): number {
  if (bare(emoji.char) === bare(query)) return 0;
  const aliases = emoji.alias ? emoji.alias.split(' ') : [];
  if (aliases.includes(query)) return 1;
  if (aliases.some(alias => alias.startsWith(query))) return 2;
  const ko = emoji.ko.normalize('NFC');
  if (ko.startsWith(query)) return 3;
  const en = emoji.en.toLowerCase();
  if (en.startsWith(query)) return 4;
  const enWords = [...en.split(/[\s:,_-]+/), ...aliases.flatMap(alias => alias.split('_'))];
  const hit = (word: string) => ko.includes(word) || enWords.some(token => token.startsWith(word));
  return words.length && words.every(hit) ? 5 : -1;
}

/** Emoji matching `query` (a leading ":" is ignored), best first, list order within a rank. */
export function searchEmoji(query: string, limit = Infinity): Emoji[] {
  const q = normalize(query).replace(/^:/, '');
  if (!q) return [];
  const words = q.split(/[\s_]+/).filter(Boolean);
  const scored: Array<{ emoji: Emoji; score: number; index: number }> = [];
  allEmoji().forEach((emoji, index) => {
    const score = rank(emoji, q, words);
    if (score >= 0) scored.push({ emoji, score, index });
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.slice(0, limit).map(entry => entry.emoji);
}

/** Search results grouped by category in list order (the `:` picker for 1–2 letters shows category heads, 부록6C s46). */
export function searchEmojiGrouped(query: string): EmojiGroup[] {
  const hits = new Set(searchEmoji(query).map(emoji => emoji.char));
  return emojiGroups().map(group => ({ ...group, items: group.items.filter(item => hits.has(item.char)) })).filter(group => group.items.length);
}

/** A random emoji from the whole list (랜덤 button, H-11). */
export function randomEmoji(random: () => number = Math.random): string {
  const pool = allEmoji();
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))].char;
}
