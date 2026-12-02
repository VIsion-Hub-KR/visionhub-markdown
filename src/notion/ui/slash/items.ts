import type { TurnTarget } from '../../commands/turnInto';
import { NOTION_COLORS } from '../../schema';

// `/` menu catalog. Groups and order: REA 추가측정 §3-4 S-3, raw t2a_slash.seq·g4/s02_slash_empty_filter (2026-12-02).
// Only blocks and actions this local-file editor supports are listed (설계 §1 제외: DB·AI·댓글·멘션·하위 페이지·동기화 블록).
// The 전환 group is Notion's 24 targets in order (T-1, S-1) minus 페이지, 페이지 위치:, 동기화 블록 (Notion server
// features, T-15) — the same 21 entries as the block menu "전환" (ui/BlockMenu.tsx TURN_ENTRIES).

export type SlashGroupId = 'recent' | 'basic' | 'media' | 'advanced' | 'inline' | 'turn' | 'actions' | 'text-color' | 'bg-color';

export const SLASH_GROUP_LABELS: Record<SlashGroupId, string> = {
  recent: '추천', basic: '기본 블록', media: '미디어', advanced: '고급 블록', inline: '인라인', turn: '전환', actions: '작업',
  'text-color': '텍스트 색상', 'bg-color': '배경 색상',
};
/** Label of the single group shown for a filtered query (g4/s02 "필터링된 결과"). */
export const FILTERED_LABEL = '필터링된 결과';

/** New block made by a basic item. */
export type BlockSpec =
  | { type: 'paragraph' } | { type: 'heading'; level: 1 | 2 | 3 | 4; toggle?: boolean } | { type: 'bulleted' } | { type: 'numbered' }
  | { type: 'todo' } | { type: 'toggle' } | { type: 'callout' } | { type: 'quote' } | { type: 'table' } | { type: 'divider' }
  | { type: 'image' } | { type: 'code_block'; language: string } | { type: 'toc' } | { type: 'equation' } | { type: 'columns'; count: number };

export type SlashAction =
  | { kind: 'block'; spec: BlockSpec } // S-4/S-5: empty paragraph → in place, otherwise a new sibling below
  | { kind: 'turn'; target: TurnTarget | { type: 'columns'; count: number } } // S-10 "· 전환"
  | { kind: 'inline-equation' }
  | { kind: 'date-mention' } // "/query" → "@" with the `@` menu open (부록6C §6-1 M8)
  | { kind: 'emoji' } // "/query" → ":" with the emoji menu open on it ([측정 2026-12-02 M9])
  | { kind: 'color'; color: string | null } // 부록6C §7: always the block color
  | { kind: 'duplicate' }
  | { kind: 'delete' };

export type SlashIcon =
  | 'text' | 'h1' | 'h2' | 'h3' | 'h4' | 'bulleted' | 'numbered' | 'todo' | 'toggle' | 'callout' | 'quote'
  | 'table' | 'divider' | 'image' | 'code' | 'mermaid' | 'toc' | 'equation' | 'date' | 'emoji' | 'inline-equation'
  | 'columns2' | 'columns3' | 'columns4' | 'columns5' | 'duplicate' | 'delete' | `text-color:${string}` | `bg-color:${string}`;

export type SlashItem = {
  id: string;
  label: string;
  group: SlashGroupId;
  icon: SlashIcon;
  /** Right-hand Markdown shortcut or key hint (REA §3-3 "항목 오른쪽"). */
  hint?: string;
  /** Extra search words (English names, Korean synonyms). */
  aliases: readonly string[];
  action: SlashAction;
};

const block = (id: string, label: string, group: SlashGroupId, icon: SlashIcon, spec: BlockSpec, aliases: string[], hint?: string): SlashItem =>
  ({ id, label, group, icon, hint, aliases, action: { kind: 'block', spec } });

const BASIC: SlashItem[] = [
  block('text', '텍스트', 'basic', 'text', { type: 'paragraph' }, ['text', 'plain text', 'paragraph']),
  block('h1', '제목1', 'basic', 'h1', { type: 'heading', level: 1 }, ['heading 1', 'h1', 'title'], '#'),
  block('h2', '제목2', 'basic', 'h2', { type: 'heading', level: 2 }, ['heading 2', 'h2'], '##'),
  block('h3', '제목3', 'basic', 'h3', { type: 'heading', level: 3 }, ['heading 3', 'h3'], '###'),
  block('h4', '제목4', 'basic', 'h4', { type: 'heading', level: 4 }, ['heading 4', 'h4'], '####'),
  block('bulleted', '글머리 기호 목록', 'basic', 'bulleted', { type: 'bulleted' }, ['bulleted list', 'bullet', 'unordered list', 'ul'], '-'),
  block('numbered', '번호 매기기 목록', 'basic', 'numbered', { type: 'numbered' }, ['numbered list', 'ordered list', 'ol'], '1.'),
  block('todo', '할 일 목록', 'basic', 'todo', { type: 'todo' }, ['to-do list', 'todo', 'checkbox', 'task'], '[]'),
  block('toggle', '토글 목록', 'basic', 'toggle', { type: 'toggle' }, ['toggle list', 'toggle', 'collapse'], '>'),
  block('callout', '콜아웃', 'basic', 'callout', { type: 'callout' }, ['callout']),
  block('quote', '인용', 'basic', 'quote', { type: 'quote' }, ['quote', 'blockquote'], '"'),
  block('table', '표', 'basic', 'table', { type: 'table' }, ['table', 'simple table']),
  block('divider', '구분선', 'basic', 'divider', { type: 'divider' }, ['divider', 'separator', 'hr', 'line'], '---'),
];

const MEDIA: SlashItem[] = [
  block('image', '이미지', 'media', 'image', { type: 'image' }, ['image', 'picture', 'photo', 'img']),
  block('code', '코드', 'media', 'code', { type: 'code_block', language: 'txt' }, ['code', 'snippet'], '```'), // ``` = Plain Text (M14)
];

const ADVANCED: SlashItem[] = [
  block('toc', '목차', 'advanced', 'toc', { type: 'toc' }, ['table of contents', 'toc', 'outline']),
  block('equation', '수학 공식 블록', 'advanced', 'equation', { type: 'equation' }, ['block equation', 'equation', 'math', 'tex', 'latex', '수식']),
  block('toggle-h1', '토글 제목1', 'advanced', 'h1', { type: 'heading', level: 1, toggle: true }, ['toggle heading 1'], '# >'),
  block('toggle-h2', '토글 제목2', 'advanced', 'h2', { type: 'heading', level: 2, toggle: true }, ['toggle heading 2'], '## >'),
  block('toggle-h3', '토글 제목3', 'advanced', 'h3', { type: 'heading', level: 3, toggle: true }, ['toggle heading 3'], '### >'),
  ...[2, 3, 4, 5].map(count => block(`columns-${count}`, `${count}개의 열`, 'advanced', `columns${count}` as SlashIcon, { type: 'columns', count }, [`${count} columns`, 'columns'])),
  block('mermaid', '코드 - Mermaid', 'advanced', 'mermaid', { type: 'code_block', language: 'mermaid' }, ['mermaid', 'diagram']),
];

// Notion order (REA 본문 §2-4): 사용자 멘션, 페이지·데이터 소스 멘션 (server search, left out), 날짜 또는 리마인더, 이모지,
// 인라인 수학 공식. Aliases beyond the labels are inference.
const INLINE: SlashItem[] = [
  { id: 'date', label: '날짜 또는 리마인더', group: 'inline', icon: 'date', aliases: ['date', 'reminder', '날짜', '리마인더'], action: { kind: 'date-mention' } },
  { id: 'emoji', label: '이모지', group: 'inline', icon: 'emoji', aliases: ['emoji', '이모지', '이모티콘'], action: { kind: 'emoji' } },
  // "텍스트" alias: Notion lists 인라인 수학 공식 for `/텍스트` (g4/s02 filter_텍스트).
  { id: 'inline-equation', label: '인라인 수학 공식', group: 'inline', icon: 'inline-equation', aliases: ['inline equation', 'inline math', 'tex', 'latex', '텍스트'], action: { kind: 'inline-equation' } },
];

/** Turn-into targets in Notion order, same list as the block menu "전환" submenu. REA 추가측정 §3-3 T-1, SL74, V2 #1 */
export type TurnIntoEntry = { id: string; label: string; icon: SlashIcon; target: TurnTarget | { type: 'columns'; count: number }; aliases: readonly string[] };
export const TURN_INTO_ITEMS: readonly TurnIntoEntry[] = [
  { id: 'text', label: '텍스트', icon: 'text', target: { type: 'paragraph' }, aliases: ['text', 'paragraph'] },
  ...([1, 2, 3, 4] as const).map(level => ({ id: `h${level}`, label: `제목${level}`, icon: `h${level}` as SlashIcon, target: { type: 'heading' as const, level }, aliases: [`heading ${level}`, `h${level}`] })),
  { id: 'bulleted', label: '글머리 기호 목록', icon: 'bulleted', target: { type: 'bulleted' }, aliases: ['bulleted list', 'bullet'] },
  { id: 'numbered', label: '번호 매기기 목록', icon: 'numbered', target: { type: 'numbered' }, aliases: ['numbered list'] },
  { id: 'todo', label: '할 일 목록', icon: 'todo', target: { type: 'todo' }, aliases: ['to-do list', 'todo'] },
  { id: 'toggle', label: '토글 목록', icon: 'toggle', target: { type: 'toggle' }, aliases: ['toggle list', 'toggle'] },
  { id: 'code', label: '코드', icon: 'code', target: { type: 'code_block', language: 'txt' }, aliases: ['code'] },
  { id: 'quote', label: '인용', icon: 'quote', target: { type: 'quote' }, aliases: ['quote'] },
  { id: 'callout', label: '콜아웃', icon: 'callout', target: { type: 'callout' }, aliases: ['callout'] },
  { id: 'equation', label: '수학 공식 블록', icon: 'equation', target: { type: 'equation' }, aliases: ['block equation', 'equation'] },
  ...([1, 2, 3, 4] as const).map(level => ({ id: `toggle-h${level}`, label: `토글 제목${level}`, icon: `h${level}` as SlashIcon, target: { type: 'heading' as const, level, toggle: true }, aliases: [`toggle heading ${level}`] })),
  ...[2, 3, 4, 5].map(count => ({ id: `columns-${count}`, label: `${count}개의 열`, icon: `columns${count}` as SlashIcon, target: { type: 'columns' as const, count }, aliases: [`${count} columns`] })),
];

const TURN: SlashItem[] = TURN_INTO_ITEMS.map(entry => ({
  id: `turn:${entry.id}`, label: entry.label, group: 'turn', icon: entry.icon, aliases: entry.aliases,
  action: { kind: 'turn', target: entry.target },
}));

const ACTIONS: SlashItem[] = [
  { id: 'duplicate', label: '복제', group: 'actions', icon: 'duplicate', hint: '⌘D', aliases: ['duplicate', 'copy'], action: { kind: 'duplicate' } },
  { id: 'delete', label: '삭제', group: 'actions', icon: 'delete', hint: 'Del', aliases: ['delete', 'remove'], action: { kind: 'delete' } },
];

/** Color names in Notion menu order (기본 first). REA §3-2 색 이름 */
const COLOR_NAMES: Record<string, string> = {
  default: '기본', gray: '회색', brown: '갈색', orange: '주황색', yellow: '노란색', green: '초록색', blue: '파란색', purple: '보라색', pink: '분홍색', red: '빨간색',
};
const COLOR_KEYS = ['default', ...NOTION_COLORS];
const TEXT_COLORS: SlashItem[] = COLOR_KEYS.map(key => ({
  id: `color:${key}`, label: `${COLOR_NAMES[key]} 텍스트`, group: 'text-color', icon: `text-color:${key}`,
  aliases: [`${key} text`, key === 'gray' ? 'grey text' : `${key} color`], action: { kind: 'color', color: key === 'default' ? null : key },
}));
const BG_COLORS: SlashItem[] = COLOR_KEYS.map(key => ({
  id: `bg:${key}`, label: `${COLOR_NAMES[key]} 배경`, group: 'bg-color', icon: `bg-color:${key}`,
  aliases: [`${key} background`, `${key} highlight`], action: { kind: 'color', color: key === 'default' ? null : `${key}_bg` },
}));

/** Every item in menu order (without 추천). */
export const SLASH_ITEMS: readonly SlashItem[] = [...BASIC, ...MEDIA, ...ADVANCED, ...INLINE, ...TURN, ...ACTIONS, ...TEXT_COLORS, ...BG_COLORS];
const BY_ID = new Map(SLASH_ITEMS.map(item => [item.id, item]));
export const slashItemById = (id: string) => BY_ID.get(id) ?? null;

// ── Matching ────────────────────────────────────────────────────────────────────────────────────────
// Korean is compared jamo by jamo so a syllable still being composed ("젬" on the way to "제목") keeps matching.

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅗㅏ', 'ㅗㅐ', 'ㅗㅣ', 'ㅛ', 'ㅜ', 'ㅜㅓ', 'ㅜㅔ', 'ㅜㅣ', 'ㅠ', 'ㅡ', 'ㅡㅣ', 'ㅣ'];
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄱㅅ', 'ㄴ', 'ㄴㅈ', 'ㄴㅎ', 'ㄷ', 'ㄹ', 'ㄹㄱ', 'ㄹㅁ', 'ㄹㅂ', 'ㄹㅅ', 'ㄹㅌ', 'ㄹㅍ', 'ㄹㅎ', 'ㅁ', 'ㅂ', 'ㅂㅅ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const COMPOUND: Record<string, string> = { ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ', ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' };

/** Lower-case, no spaces, Hangul syllables split into basic jamo. */
export function searchKey(text: string): string {
  let out = '';
  for (const char of text.toLowerCase().replace(/\s+/g, '')) {
    const code = char.charCodeAt(0) - 0xac00;
    if (code >= 0 && code < 11172) out += CHO[Math.floor(code / 588)] + JUNG[Math.floor((code % 588) / 28)] + JONG[code % 28];
    else out += COMPOUND[char] ?? char;
  }
  return out;
}

/** 0 = name starts with the query, 1 = a word of the name does, 2 = name contains it, 3 = an alias matches; null = no match. */
export function matchClass(item: Pick<SlashItem, 'label' | 'aliases'>, query: string): number | null {
  const q = searchKey(query);
  if (!q) return 0;
  const name = searchKey(item.label);
  if (name.startsWith(q)) return 0;
  if (item.label.split(/[\s-]+/).some(word => searchKey(word).startsWith(q))) return 1;
  if (name.includes(q)) return 2;
  if (item.aliases.some(alias => searchKey(alias).startsWith(q) || alias.split(/[\s-]+/).some(word => searchKey(word).startsWith(q)))) return 3;
  return null;
}

/**
 * Filtered results: "· 전환" entries are mixed in only here (S-2). Order: match class, then normal items before
 * "· 전환" items, then menu order. Reproduces g4/s02 `/텍스트` `/열` `/콜아웃` `/할`; `/제목` `/토글` keep Notion's
 * item set but Notion's own (usage-weighted) order is not reproducible from the samples.
 */
export function filterSlashItems(query: string): SlashItem[] {
  const scored: { item: SlashItem; rank: number; index: number }[] = [];
  SLASH_ITEMS.forEach((item, index) => {
    const match = matchClass(item, query);
    if (match !== null) scored.push({ item, rank: match * 2 + (item.group === 'turn' ? 1 : 0), index });
  });
  return scored.sort((a, b) => a.rank - b.rank || a.index - b.index).map(entry => entry.item);
}

export type SlashSection = { id: SlashGroupId | 'filtered'; label: string; items: SlashItem[] };
export type SlashModel = { query: string; filtered: boolean; sections: SlashSection[]; items: SlashItem[] };

/** Menu content for a query. Empty query: groups in S-3 order (전환 names only); 추천 = the last used item. */
export function slashModel(query: string, recentId: string | null = null): SlashModel {
  const filtered = query.trim().length > 0;
  let sections: SlashSection[];
  if (filtered) {
    const items = filterSlashItems(query);
    sections = items.length ? [{ id: 'filtered', label: FILTERED_LABEL, items }] : [];
  } else {
    const recent = recentId ? slashItemById(recentId) : null;
    const groups: SlashGroupId[] = ['basic', 'media', 'advanced', 'inline', 'turn', 'actions', 'text-color', 'bg-color'];
    sections = groups.map(id => ({ id, label: SLASH_GROUP_LABELS[id], items: SLASH_ITEMS.filter(item => item.group === id) }));
    if (recent && recent.group !== 'turn') sections.unshift({ id: 'recent', label: SLASH_GROUP_LABELS.recent, items: [recent] });
  }
  return { query, filtered, sections, items: sections.flatMap(section => section.items) };
}

/** Next index from `from` in direction `dir`, wrapping at both ends (↑↓). -1 for an empty list. */
export function stepIndex(count: number, from: number, dir: 1 | -1): number {
  return count ? (((from + dir) % count) + count) % count : -1;
}

/**
 * Closes after the 4th consecutive character with no result (block start, mid-line and `+` alike). REA §3-3 결과 없음,
 * 검수3 S18 (raw t2d_blockstart·t2f_plus: `/z` 6 results, `/zz`…`/zzzz` empty and open, `/zzzzq` closed).
 */
export function shouldAutoClose(query: string): boolean {
  if (filterSlashItems(query).length) return false;
  const chars = Array.from(query);
  let matched = 0;
  for (let i = chars.length - 1; i > 0; i--) {
    const prefix = chars.slice(0, i).join('');
    if (!prefix.trim() || filterSlashItems(prefix).length) { matched = i; break; }
  }
  return chars.length - matched >= 4;
}
