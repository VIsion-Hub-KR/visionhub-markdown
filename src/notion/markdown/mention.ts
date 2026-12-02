// Notion mentions stay raw_inline atoms whose source is saved byte for byte (설계 §2). This file reads that source,
// makes the labels Notion draws, and writes the v2 source of a date the editor creates or changes.
// v2/v1 forms: REA 부록2 §4-2. Labels and copy forms: 부록6C §6·§6-1 [측정 2026-12-02 메인 세션 M6].
// No imports: schema.ts draws the tokens with these helpers.

/** A date mention. Days are "YYYY-MM-DD", times "HH:mm" (24 h), timeZone an IANA name. */
export type DateValue = { start: string; end: string | null; startTime: string | null; endTime: string | null; timeZone: string | null };
export type MentionKind = 'page' | 'database' | 'data-source' | 'user' | 'agent' | 'group' | 'other';
export type Mention =
  | { kind: 'date'; date: DateValue; /** attributes as written (lower-case names) */ attrs: Record<string, string> }
  | { kind: MentionKind; url: string; /** label between the tags ("" when self-closing) */ text: string };

const OPEN = /^<(date|mention(?:-[a-z]+)*)((?:\s+[^\s=/>"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"'=`]+))?)*)\s*(\/?)>/i;
const ATTR = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'=`]+)))?/g;

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|quot|lt|gt|apos));/gi, (all, dec, hex, name) => {
    if (name) return ({ amp: '&', quot: '"', lt: '<', gt: '>', apos: "'" } as Record<string, string>)[name.toLowerCase()];
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}
function readAttrs(text: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of text.matchAll(ATTR)) attrs[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return attrs;
}

// ── days and times ──────────────────────────────────────────────

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
/** "YYYY-MM-DD" of a valid calendar day, else null. */
export function makeDay(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (year < 1 || year > 9999 || d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
}
const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / DAY_MS;
const fromNumber = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
/** Local calendar day of `now` ("today" of the relative labels). */
export const todayOf = (now: Date) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const addDays = (day: string, n: number) => fromNumber(dayNumber(day) + n);
/** 0 = 일요일 … 6 = 토요일 */
export const weekdayOf = (day: string) => new Date(dayNumber(day) * DAY_MS).getUTCDay();
const parts = (day: string) => day.split('-').map(Number) as [number, number, number];

const WEEKDAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
/** "2026년 11월 13일" (year always shown). */
export function absoluteDay(day: string): string {
  const [y, m, d] = parts(day);
  return `${y}년 ${m}월 ${d}일`;
}
/** Date input text "2026. 12. 1." (부록6C C49). */
export function inputDay(day: string): string {
  const [y, m, d] = parts(day);
  return `${y}. ${m}. ${d}.`;
}
/**
 * Notion's relative label. Week = 월요일–일요일. 0 오늘, ±1 내일/어제, this week the weekday, last/next week "지난주 화요일" /
 * "다음주 월요일", else the absolute day. [측정 2026-12-02 메인 세션 M6]
 */
export function relativeDay(day: string, now: Date): string {
  const today = dayNumber(todayOf(now)), target = dayNumber(day);
  const diff = target - today;
  if (diff === 0) return '오늘';
  if (diff === 1) return '내일';
  if (diff === -1) return '어제';
  const monday = (n: number) => n - ((new Date(n * DAY_MS).getUTCDay() + 6) % 7);
  const weeks = (monday(target) - monday(today)) / 7;
  const name = WEEKDAYS[weekdayOf(day)];
  if (weeks === 0) return name;
  if (weeks === -1) return `지난주 ${name}`;
  if (weeks === 1) return `다음주 ${name}`;
  return absoluteDay(day);
}
/** "HH:mm" → "오전 9:30" / "오후 12:00". */
export function timeLabel(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${pad(m)}`;
}
/** "9:30", "09:30", "오후 2:05", "14:05" → "HH:mm", else null. */
export function parseTime(text: string): string | null {
  const m = /^\s*(오전|오후|am|pm)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(text);
  if (!m) return null;
  const period = (m[1] ?? m[4] ?? '').toLowerCase();
  let hour = Number(m[2]);
  const minute = m[3] ? Number(m[3]) : 0;
  if (minute > 59) return null;
  if (period) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (period === '오후' || period === 'pm' ? 12 : 0);
  } else if (hour > 23 || (!m[3] && !period)) return null;
  return `${pad(hour)}:${pad(minute)}`;
}
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const cleanTime = (value: string | undefined): string | null | undefined => {
  if (value === undefined || value === '') return undefined;
  const m = TIME.exec(value);
  return m ? `${pad(Number(m[1]))}:${m[2]}` : null; // null = written but unreadable
};

/** Label of a date mention: relative days, times, range with " → ". */
export function dateLabel(value: DateValue, now: Date = new Date()): string {
  const part = (day: string, time: string | null) => relativeDay(day, now) + (time ? ` ${timeLabel(time)}` : '');
  return value.end ? `${part(value.start, value.startTime)} → ${part(value.end, value.endTime)}` : part(value.start, value.startTime);
}
/** Copy text of a date (text/plain, text/html): absolute days. 부록6C §6-1 */
export function dateText(value: DateValue): string {
  const part = (day: string, time: string | null) => absoluteDay(day) + (time ? ` ${timeLabel(time)}` : '');
  return value.end ? `${part(value.start, value.startTime)} → ${part(value.end, value.endTime)}` : part(value.start, value.startTime);
}

/** "YYYY-MM-DD" or an ISO date-time "YYYY-MM-DDTHH:mm[:ss][Z|±HH:MM]" (read only; inference: older generators). */
function readDay(value: string | undefined): { day: string; time: string | null } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value ?? '');
  const day = m && makeDay(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!m || !day) return null;
  return { day, time: m[4] !== undefined ? cleanTime(`${m[4]}:${m[5]}`) ?? null : null };
}

function readDate(attrs: Record<string, string>): DateValue | null {
  const start = readDay(attrs.start);
  const end = attrs.end ? readDay(attrs.end) : null;
  if (!start || (attrs.end && !end)) return null;
  // v2 start-time / end-time / time-zone; v1 startTime / endTime / timeZone (names are read lower-case). 부록2 §4-2
  const startTime = cleanTime(attrs['start-time'] ?? attrs.starttime), endTime = cleanTime(attrs['end-time'] ?? attrs.endtime);
  if (startTime === null || endTime === null) return null; // unreadable time: keep the source as it is
  return {
    start: start.day, end: end?.day ?? null,
    startTime: startTime ?? start.time, endTime: endTime ?? end?.time ?? null,
    timeZone: attrs['time-zone'] || attrs.timezone || null,
  };
}

// ── mention source ──────────────────────────────────────────────

const V1_KINDS: Record<string, MentionKind> = { 'mention-page': 'page', 'mention-database': 'database', 'mention-data-source': 'data-source', 'mention-user': 'user', 'mention-agent': 'agent' };

function kindOf(name: string, url: string, type: string | undefined): MentionKind {
  let kind: MentionKind = V1_KINDS[name] ?? 'other';
  if (name === 'mention') {
    const scheme = /^([a-z][\w+.-]*):/i.exec(url)?.[1].toLowerCase();
    kind = scheme === 'user' ? 'user' : scheme === 'agent' ? 'agent' : scheme === 'collection' ? 'data-source' : scheme === 'group' ? 'group'
      : scheme === 'http' || scheme === 'https' ? (type === 'database' ? 'database' : 'page') : 'other';
  }
  return kind === 'page' && !/^https?:\/\//i.test(url) ? 'other' : kind;
}

/**
 * Read a raw_inline source that is exactly one mention: `<date …/>`, `<mention …/>`, `<mention …>제목</mention>` (v2) or the
 * v1 `<mention-page>`, `<mention-date>` … forms. Anything else (no url, bad date, extra text) → null: drawn as source.
 */
export function parseMention(source: string): Mention | null {
  const m = OPEN.exec(source);
  if (!m) return null;
  const name = m[1].toLowerCase(), attrs = readAttrs(m[2]);
  let text = '';
  if (m[3] === '/') {
    if (m[0].length !== source.length) return null;
  } else {
    const close = `</${name}>`;
    if (source.length < m[0].length + close.length || source.slice(-close.length).toLowerCase() !== close) return null;
    text = source.slice(m[0].length, -close.length);
    if (text.toLowerCase().includes(`<${name}`) || text.toLowerCase().includes(close)) return null;
  }
  if (name === 'date' || name === 'mention-date') {
    const date = readDate(attrs);
    return date && { kind: 'date', date, attrs };
  }
  if (!attrs.url) return null;
  return { kind: kindOf(name, attrs.url, attrs.type), url: attrs.url, text: decode(text) }; // labels are literal (부록2 §5-2)
}

// A self-closing mention has no title in the file; Notion shows the live title from its server. "제목 없음" would claim the
// page is untitled, so the kind is named instead (inference).
const FALLBACK: Record<MentionKind, string> = { page: 'Notion 페이지', database: 'Notion 데이터베이스', 'data-source': '데이터 소스', user: '사용자', agent: '에이전트', group: '그룹', other: '멘션' };
/** Text drawn after "@" (or as the page title). Self-closing mentions have no name in the file: a kind word (inference). */
export function mentionName(mention: Exclude<Mention, { kind: 'date' }>): string {
  return mention.text.trim() ? mention.text : FALLBACK[mention.kind];
}
/** Visible label: relative date, page title, or the name. */
export function mentionLabel(mention: Mention, now: Date = new Date()): string {
  return mention.kind === 'date' ? dateLabel(mention.date, now) : mentionName(mention);
}
/** text/plain of a mention: absolute date, page title; people and others "@이름" (inference). 부록6C §6-1 */
export function mentionText(mention: Mention): string {
  if (mention.kind === 'date') return dateText(mention.date);
  return mention.kind === 'page' || mention.kind === 'database' || mention.kind === 'data-source' ? mentionName(mention) : `@${mentionName(mention)}`;
}

/** Notion page id of a page/database URL as a dashed UUID, or null. The last id of the path (`…/제목-<id>?v=<보기>`). */
export function pageUuid(url: string): string | null {
  const ids = url.split(/[?#]/)[0].match(/(?<![0-9a-f])(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9a-f])/gi);
  const hex = ids?.[ids.length - 1].replace(/-/g, '').toLowerCase();
  return hex ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` : null;
}

const attr = (value: string) => value.replace(/&(?=#?[a-zA-Z0-9]+;)/g, '&amp;').replace(/"/g, '&quot;');
const KNOWN = new Set(['start', 'end', 'start-time', 'end-time', 'time-zone', 'starttime', 'endtime', 'timezone']);

/**
 * v2 source of a date: `<date start="2026-12-01" end="…" start-time="09:30" end-time="…" time-zone="Asia/Seoul" />`.
 * Attribute names and order as Notion documents them (부록2 §4-2). `keep` = the edited mention's attributes; unknown ones are
 * written back after the known ones.
 */
export function dateSource(value: DateValue, keep: Record<string, string> = {}): string {
  const out: [string, string | null][] = [
    ['start', value.start], ['end', value.end], ['start-time', value.startTime], ['end-time', value.end ? value.endTime : null],
    ['time-zone', value.startTime || (value.end && value.endTime) ? value.timeZone : null],
  ];
  for (const [name, text] of Object.entries(keep)) if (!KNOWN.has(name)) out.push([name, text]);
  return `<date${out.filter(([, text]) => text).map(([name, text]) => ` ${name}="${attr(text!)}"`).join('')} />`;
}

/** v2 source of a page mention pasted from Notion: `<mention url="https://app.notion.com/p/<32hex>">제목</mention>`; without a
 *  known title the documented self-closing form `<mention url="…" />` (Notion fills in the live title). */
export function pageMentionSource(id: string, title: string): string {
  const label = title.replace(/\s*\n\s*/g, ' ').replace(/</g, '&lt;'); // a "<" could end the label early
  const url = `https://app.notion.com/p/${id.replace(/-/g, '').toLowerCase()}`;
  return label ? `<mention url="${url}">${label}</mention>` : `<mention url="${url}" />`;
}

// ── Notion copy JSON ────────────────────────────────────────────

/**
 * Date segment of Notion's copy JSON: `["d", {"type":"date","start_date":"2026-11-13","date_format":"relative"}]`, a range
 * `type:"daterange"` + `end_date` (measured, 부록6C §6-1). Times as `datetime`/`datetimerange` + `start_time`/`end_time`/
 * `time_zone` (inference: Notion record format, not measured).
 */
export function notionDate(value: DateValue): Record<string, string> {
  const timed = !!value.startTime;
  const out: Record<string, string> = { type: `${timed ? 'datetime' : 'date'}${value.end ? 'range' : ''}`, start_date: value.start };
  if (value.startTime) out.start_time = value.startTime;
  if (value.end) out.end_date = value.end;
  if (value.end && value.endTime) out.end_time = value.endTime;
  if (timed && value.timeZone) out.time_zone = value.timeZone;
  out.date_format = 'relative';
  return out;
}
/** Inverse of notionDate (paste). */
export function dateFromNotion(data: unknown): DateValue | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  const str = (key: string) => (typeof record[key] === 'string' ? record[key] as string : undefined);
  const start = readDay(str('start_date')), end = str('end_date') ? readDay(str('end_date')) : null;
  if (!start || (str('end_date') && !end)) return null;
  const startTime = cleanTime(str('start_time')) ?? null, endTime = cleanTime(str('end_time')) ?? null;
  return { start: start.day, end: end?.day ?? null, startTime, endTime: end ? endTime : null, timeZone: startTime ? str('time_zone') ?? null : null };
}

// ── typed dates (`@` menu, date editor input) ───────────────────

/** Words the `@` menu reads. Notion shows 오늘/내일/어제 as the item text (부록6C §6-1 `@내일` → "내일"). 모레 is an extra (inference). */
const WORDS: [string[], number, string | null][] = [
  [['오늘', 'today'], 0, '오늘'], [['내일', 'tomorrow'], 1, '내일'], [['어제', 'yesterday'], -1, '어제'], [['모레'], 2, null],
];

/**
 * A typed date → day: 오늘/내일/어제/모레 (and English), "12/25", "12월 25일", "2026-12-25", "2026. 12. 1.", "2026년 12월 25일".
 * A month/day without a year is in the current year (inference). `word` = the item text Notion shows for a word.
 */
export function parseDateInput(input: string, now: Date): { day: string; word: string | null } | null {
  const text = input.trim().replace(/\s+/g, ' ');
  const lower = text.toLowerCase();
  for (const [names, offset, word] of WORDS) if (names.includes(lower)) return { day: addDays(todayOf(now), offset), word };
  let m = /^(\d{4}) ?[-./년] ?(\d{1,2}) ?[-./월] ?(\d{1,2}) ?[.일]?$/.exec(text);
  if (m) { const day = makeDay(Number(m[1]), Number(m[2]), Number(m[3])); return day ? { day, word: null } : null; }
  m = /^(\d{1,2}) ?[/.월] ?(\d{1,2}) ?[.일]?$/.exec(text);
  if (m) { const day = makeDay(now.getFullYear(), Number(m[1]), Number(m[2])); return day ? { day, word: null } : null; }
  return null;
}

export type MentionItem = { label: string; day: string };
/** `@` menu items (group "날짜" only; people, pages and reminders are server features). Empty query → 오늘. */
export function mentionItems(query: string, now: Date = new Date()): MentionItem[] {
  if (!query) return [{ label: '오늘', day: todayOf(now) }];
  const hit = parseDateInput(query, now);
  return hit ? [{ label: hit.word ?? absoluteDay(hit.day), day: hit.day }] : [];
}

const couldBeDate = (text: string) => /^[\d ./\-년월일]{1,16}$/.test(text) || WORDS.some(([names]) => names.some(name => name.startsWith(text.toLowerCase())));
/**
 * Does the `@` menu stop following the typed text? A leading space, two spaces or a line break: yes. Otherwise after the 4th
 * character that cannot lead to a date (same count as the `/` menu, 검수3 S18; inference for `@`). The count lets a Korean
 * composition (ㄴ → 내 → 내이 → 내일) pass.
 */
export function mentionQueryDead(query: string): boolean {
  if (/^\s|\s\s|￼/.test(query)) return true;
  if (!query || mentionItems(query).length) return false;
  const chars = Array.from(query);
  let alive = 0;
  for (let i = chars.length; i > 0; i--) if (couldBeDate(chars.slice(0, i).join(''))) { alive = i; break; }
  return chars.length - alive >= 4;
}
