import { describe, expect, it } from 'vitest';
import { parseNotionMarkdown, serializeNotionMarkdown } from '.';
import {
  addDays, dateFromNotion, dateLabel, dateSource, dateText, mentionItems, mentionLabel, mentionQueryDead, mentionText, notionDate,
  pageMentionSource, pageUuid, parseDateInput, parseMention, parseTime, relativeDay, timeLabel, type DateValue,
} from './mention';

// Base day of the measurements: 2026-12-02 (수). [측정 2026-12-02 메인 세션 M6] (m12.json, m13.json)
const NOW = new Date(2026, 11, 2, 15, 0);
const day = (offset: number) => addDays('2026-12-02', offset);
const value = (start: string, extra: Partial<DateValue> = {}): DateValue => ({ start, end: null, startTime: null, endTime: null, timeZone: null, ...extra });
const ID = '0123456789abcdef0123456789abcdef';

describe('relative date label (부록6C §6-1)', () => {
  it('matches the measured table: week = 월–일, 오늘/내일/어제, weekday, 지난주/다음주, else the absolute day', () => {
    const measured: [number, string][] = [
      [-200, '2026년 5월 16일'], [-10, '2026년 11월 22일'], [-9, '지난주 월요일'], [-8, '지난주 화요일'], [-7, '지난주 수요일'],
      [-6, '지난주 목요일'], [-5, '지난주 금요일'], [-4, '지난주 토요일'], [-3, '지난주 일요일'], [-2, '월요일'], [-1, '어제'],
      [0, '오늘'], [1, '내일'], [2, '금요일'], [3, '토요일'], [4, '일요일'], [5, '다음주 월요일'], [6, '다음주 화요일'],
      [7, '다음주 수요일'], [8, '다음주 목요일'], [11, '다음주 일요일'], [12, '2026년 12월 14일'], [40, '2027년 1월 11일'],
      [200, '2027년 6월 20일'], [400, '2028년 1월 6일'],
    ];
    expect(measured.map(([offset]) => [offset, relativeDay(day(offset), NOW)])).toEqual(measured);
  });
  it('어제/내일 win over the week rule (Monday, Sunday)', () => {
    expect(relativeDay('2026-11-29', new Date(2026, 10, 30))).toBe('어제'); // today 월요일, yesterday = last week's Sunday
    expect(relativeDay('2026-11-30', new Date(2026, 10, 29))).toBe('내일');
  });
  it('time "오늘 오전 9:30", range "어제 → 다음주 목요일" (m12 LSE-t1, LSE-t2), absolute copy text', () => {
    expect(dateLabel(value('2026-12-02', { startTime: '09:30' }), NOW)).toBe('오늘 오전 9:30');
    expect(dateLabel(value(day(-1), { end: day(8) }), NOW)).toBe('어제 → 다음주 목요일');
    expect(dateText(value('2026-11-13'))).toBe('2026년 11월 13일');
    expect(dateText(value('2026-12-01', { end: '2026-12-05' }))).toBe('2026년 12월 1일 → 2026년 12월 5일');
    expect(['00:05', '09:30', '12:00', '13:45', '23:59'].map(timeLabel)).toEqual(['오전 12:05', '오전 9:30', '오후 12:00', '오후 1:45', '오후 11:59']);
  });
});

describe('reading mention sources (부록2 §4-2)', () => {
  it('v2 and v1 dates, with range, times and time zone; ISO date-time read too', () => {
    expect(parseMention('<date start="2026-12-01" />')).toEqual({ kind: 'date', date: value('2026-12-01'), attrs: { start: '2026-12-01' } });
    const full = parseMention('<date start="2026-12-01" end="2026-12-02" start-time="09:00" end-time="18:30" time-zone="Asia/Seoul" />');
    expect(full?.kind === 'date' && full.date).toEqual({ start: '2026-12-01', end: '2026-12-02', startTime: '09:00', endTime: '18:30', timeZone: 'Asia/Seoul' });
    const v1 = parseMention('<mention-date start="2026-11-02" startTime="09:30" timeZone="America/Los_Angeles"/>');
    expect(v1?.kind === 'date' && v1.date).toEqual(value('2026-11-02', { startTime: '09:30', timeZone: 'America/Los_Angeles' }));
    const iso = parseMention('<date start="2026-12-02T09:30:00+09:00" />');
    expect(iso && mentionLabel(iso, NOW)).toBe('오늘 오전 9:30');
  });
  it('pages, databases, people, data sources, agents, groups (v2 and v1)', () => {
    expect(parseMention(`<mention url="https://app.notion.com/p/${ID}">시험 페이지</mention>`)).toEqual({ kind: 'page', url: `https://app.notion.com/p/${ID}`, text: '시험 페이지' });
    expect(parseMention(`<mention-page url="https://app.notion.com/p/${ID}"/>`)).toMatchObject({ kind: 'page', text: '' });
    expect(parseMention(`<mention-page url="https://app.notion.com/p/${ID}">옛 표기</mention-page>`)).toMatchObject({ kind: 'page', text: '옛 표기' });
    expect(parseMention(`<mention url="https://app.notion.com/p/${ID}" type="database">표</mention>`)).toMatchObject({ kind: 'database', text: '표' });
    expect(parseMention('<mention url="user://00000000" />')).toMatchObject({ kind: 'user', text: '' });
    expect(parseMention('<mention-user url="user://1"/>')).toMatchObject({ kind: 'user' });
    expect(parseMention('<mention url="collection://1">자료</mention>')).toMatchObject({ kind: 'data-source', text: '자료' });
    expect(parseMention('<mention url="agent://1">도우미</mention>')).toMatchObject({ kind: 'agent', text: '도우미' });
    expect(parseMention('<mention url="group://1">모임</mention>')).toMatchObject({ kind: 'group' });
    expect(parseMention('<mention url="URL">글</mention>')).toMatchObject({ kind: 'other' }); // not a web address: no link
  });
  it('anything else stays a raw source (null)', () => {
    for (const source of ['<date start>', '<date>', '<date start="2026-13-01" />', '<date start="2026-12-01" start-time="25:00" />',
      '<date start="2026-12-01">', '<mention>글</mention>', '<mention url="u">글', '<kbd>⌘</kbd>', '[[문서]]', '<date start="2026-12-01" /> 뒤']) {
      expect(parseMention(source)).toBeNull();
    }
  });
  it('labels: fallback words for self-closing mentions; copy text "@이름" for people (inference)', () => {
    expect(mentionLabel(parseMention(`<mention-page url="https://app.notion.com/p/${ID}"/>`)!)).toBe('Notion 페이지');
    expect(mentionLabel(parseMention('<mention url="user://1" />')!)).toBe('사용자');
    expect(mentionText(parseMention('<mention url="agent://1">도우미</mention>')!)).toBe('@도우미');
    expect(mentionText(parseMention(`<mention url="https://app.notion.com/p/${ID}">a &amp; b</mention>`)!)).toBe('a & b');
  });
  it('page ids: plain, dashed, after a title slug, before a view query', () => {
    const uuid = '01234567-89ab-cdef-0123-456789abcdef';
    expect(pageUuid(`https://app.notion.com/p/${ID}`)).toBe(uuid);
    expect(pageUuid(`https://www.notion.so/Cafe-Face-${ID}?v=ffffffffffffffffffffffffffffffff`)).toBe(uuid);
    expect(pageUuid(`https://www.notion.so/${uuid}`)).toBe(uuid);
    expect(pageUuid('https://example.com/a')).toBeNull();
  });
});

describe('writing date sources (v2, 부록2 §4-2)', () => {
  it('attribute names and order as documented; unknown attributes kept; reads back', () => {
    expect(dateSource(value('2026-12-01'))).toBe('<date start="2026-12-01" />');
    const range = value('2026-12-01', { end: '2026-12-05', startTime: '09:30', endTime: '18:00', timeZone: 'Asia/Seoul' });
    const source = dateSource(range, { start: 'x', 'start-time': 'x', reminder: '1d' });
    expect(source).toBe('<date start="2026-12-01" end="2026-12-05" start-time="09:30" end-time="18:00" time-zone="Asia/Seoul" reminder="1d" />');
    expect(parseMention(source)).toMatchObject({ kind: 'date', date: range });
    expect(dateSource(value('2026-12-01', { timeZone: 'Asia/Seoul' }))).toBe('<date start="2026-12-01" />'); // no time → no zone
  });
  it('pasted page mention: app.notion.com/p/<32hex>, label kept literal-safe', () => {
    expect(pageMentionSource('01234567-89ab-cdef-0123-456789abcdef', '제목')).toBe(`<mention url="https://app.notion.com/p/${ID}">제목</mention>`);
    expect(pageMentionSource(ID, '')).toBe(`<mention url="https://app.notion.com/p/${ID}" />`);
    const odd = pageMentionSource(ID, 'a </mention> b');
    expect(mentionLabel(parseMention(odd)!)).toBe('a </mention> b');
  });
  it('the v2 page and date forms Notion saves survive a parse/serialize round trip byte for byte', () => {
    const source = [
      `오늘 <date start="2026-12-01" /> 회의, <mention url="https://app.notion.com/p/${ID}">시험 페이지</mention> 참고`,
      '<p>\n끝 빈칸 <date start="2026-12-01" end="2026-12-05" /> \n</p>',
      `- <mention-page url="https://app.notion.com/p/${ID}"/> <mention url="user://1" /> <mention-date start="2026-11-02" startTime="09:30" timeZone="Asia/Seoul"/>`,
      '<date start="2026-12-01" start-time="09:00" time-zone="Asia/Seoul" /> <date start> <date>',
    ].join('\n\n') + '\n';
    expect(serializeNotionMarkdown(parseNotionMarkdown(source))).toBe(source);
  });
});

describe('Notion copy JSON date segment (부록6C §6-1)', () => {
  it('measured date and daterange; times inferred; read back', () => {
    expect(notionDate(value('2026-11-13'))).toEqual({ type: 'date', start_date: '2026-11-13', date_format: 'relative' });
    expect(JSON.stringify(notionDate(value('2026-12-01', { end: '2026-12-05' })))).toBe('{"type":"daterange","start_date":"2026-12-01","end_date":"2026-12-05","date_format":"relative"}');
    const timed = value('2026-12-01', { startTime: '09:30', timeZone: 'Asia/Seoul' });
    expect(notionDate(timed)).toEqual({ type: 'datetime', start_date: '2026-12-01', start_time: '09:30', time_zone: 'Asia/Seoul', date_format: 'relative' });
    expect(dateFromNotion(notionDate(timed))).toEqual(timed);
    expect(dateFromNotion({ type: 'daterange', start_date: '2026-12-01', end_date: '2026-12-05' })).toEqual(value('2026-12-01', { end: '2026-12-05' }));
    expect(dateFromNotion({ type: 'date', start_date: 'soon' })).toBeNull();
    expect(dateFromNotion(null)).toBeNull();
  });
});

describe('typed dates (`@` menu, date editor)', () => {
  it('words and numeric forms; the menu item text', () => {
    expect(parseDateInput('내일', NOW)).toEqual({ day: '2026-12-03', word: '내일' });
    expect(parseDateInput('어제', NOW)).toEqual({ day: '2026-12-01', word: '어제' });
    expect(parseDateInput('Today', NOW)).toEqual({ day: '2026-12-02', word: '오늘' });
    expect(parseDateInput('모레', NOW)).toEqual({ day: '2026-12-04', word: null });
    for (const text of ['12/25', '12월 25일', '12월25일', '2026-12-25', '2026/12/25', '2026. 12. 25.', '2026년 12월 25일']) expect(parseDateInput(text, NOW)?.day).toBe('2026-12-25');
    for (const text of ['13/40', '2026-02-30', '다음 주', '', '12']) expect(parseDateInput(text, NOW)).toBeNull();
    expect(mentionItems('', NOW)).toEqual([{ label: '오늘', day: '2026-12-02' }]);
    expect(mentionItems('내일', NOW)).toEqual([{ label: '내일', day: '2026-12-03' }]);
    expect(mentionItems('12/25', NOW)).toEqual([{ label: '2026년 12월 25일', day: '2026-12-25' }]);
    expect(mentionItems('사과', NOW)).toEqual([]);
  });
  it('the menu keeps following partial dates and a Korean composition; stops after 4 dead characters or spaces', () => {
    for (const query of ['1', '12', '12월', '12월 2', 'ㄴ', '내이', 'tom']) expect(mentionQueryDead(query)).toBe(false);
    for (const query of [' ', '12  ', 'abcd', '사과바나나', '12월 사과바나나']) expect(mentionQueryDead(query)).toBe(true);
    expect(mentionQueryDead('abc')).toBe(false);
  });
  it('times typed in the editor', () => {
    expect(['9:30', '09:30', '오전 9:30', '오후 2:05', '14:05', '오후 12:00', '오전 12:00', '2pm'].map(parseTime)).toEqual(['09:30', '09:30', '09:30', '14:05', '14:05', '12:00', '00:00', '14:00']);
    for (const text of ['25:00', '오후 13:00', '9', '9:75', '']) expect(parseTime(text)).toBeNull();
  });
});
