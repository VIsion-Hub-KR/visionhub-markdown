import { act, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TextSelection } from '@milkdown/kit/prose/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotionBridge } from '../editor/bridge';
import { createNotionEditor, type NotionEditorInstance } from '../editor/createEditor';
import { InlineMenus, useInlineMenus } from './InlineMenus';
import { openMention } from './mention/plugin';

// Mention tokens, the `@` menu and the date editor in a real editor (jsdom: no layout, coordsAtPos stubbed).
// 부록6C §6·§6-1 [측정 2026-12-02 메인 세션 M6]; "today" is fixed at 2026-12-02 (수) like the measurements.

const ID = '0123456789abcdef0123456789abcdef';
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
let host: HTMLDivElement;
let root: Root;
let editor: NotionEditorInstance;

function Harness({ source, editable }: { source: string; editable: boolean }) {
  const doc = useRef<HTMLDivElement>(null);
  const [bridge, setBridge] = useState<NotionBridge | null>(null);
  const inline = useInlineMenus();
  useEffect(() => {
    const instance = createNotionEditor({ mount: doc.current!, source, editable, hooks: inline.with({}) });
    instance.view.coordsAtPos = () => ({ left: 100, right: 100, top: 50, bottom: 70 });
    instance.view.dom.tabIndex = 0;
    editor = instance;
    setBridge(instance.bridge);
    return () => { setBridge(null); instance.destroy(); };
  }, [inline, source, editable]);
  return <div className="nb-editor"><div ref={doc} className="nb-doc" /><div className="nb-overlay"><InlineMenus controller={inline} bridge={bridge} /></div></div>;
}

const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const $$ = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const markdown = () => editor.getMarkdown().trimEnd();
async function mount(source: string, editable = true) {
  await act(async () => { root.render(<Harness source={source} editable={editable} />); });
  if (editable) editor.view.focus();
}
const caret = (pos: number) => act(async () => { editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, pos))); });
/** Each argument is one keystroke-like insertion (the `@` menu opens on an "@" typed on its own, like `/`). */
const typeText = (...parts: string[]) => act(async () => { for (const text of parts) editor.view.dispatch(editor.view.state.tr.insertText(text)); });
const key = (target: Element, init: KeyboardEventInit) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })); });
const click = (element: Element | null) => act(async () => {
  element!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  element!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
});
/** A token click without mousedown (ProseMirror's mousedown needs layout jsdom does not have). */
const tap = (element: Element | null) => act(async () => { element!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const row = (label: string) => $$('.nb-date-row').find(item => item.textContent === label)!;
const month = () => $('.nb-date-month')!.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 2, 15, 0));
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollBy = () => {};
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('mention tokens (부록6C §6-1)', () => {
  const SOURCE = [
    `오늘 <date start="2026-12-02" /> 기간 <date start="2026-12-01" end="2026-12-10" /> 시간 <date start="2026-12-02" start-time="09:30" time-zone="Asia/Seoul" />`,
    `쪽 <mention url="https://app.notion.com/p/${ID}">시험 페이지</mention> 옛 <mention-page url="https://app.notion.com/p/${ID}"/>`,
    '사람 <mention url="user://1" /> 자료 <mention url="collection://1">자료 모음</mention> 깨진 <date start>',
  ].join('\n\n');

  it('date: "@" + relative label (atom, not editable); page: icon box + arrow + title link; others "@" + name', async () => {
    await mount(SOURCE);
    const dates = $$('.nb-mention-date');
    expect(dates.map(date => date.textContent)).toEqual(['@오늘', '@어제 → 다음주 목요일', '@오늘 오전 9:30']);
    expect(dates[0].getAttribute('contenteditable')).toBe('false');
    expect(dates[0].querySelector('.nb-mention-at')!.textContent).toBe('@');
    expect(dates[0].querySelector('.nb-mention-label')!.textContent).toBe('오늘');
    const pages = $$('a.nb-mention-page');
    expect(pages.map(page => [page.getAttribute('href'), page.querySelector('.nb-mention-title')!.textContent])).toEqual([
      [`https://app.notion.com/p/${ID}`, '시험 페이지'], [`https://app.notion.com/p/${ID}`, 'Notion 페이지'],
    ]);
    expect(pages[0].querySelectorAll('.nb-mention-icon > svg')).toHaveLength(2);
    expect(pages[0].querySelector('.nb-mention-arrow')).not.toBeNull();
    expect(pages[0].getAttribute('contenteditable')).toBe('false');
    expect($('.nb-mention-user')!.textContent).toBe('@사용자');
    expect($('.nb-mention-data-source')!.textContent).toBe('@자료 모음');
    expect($('.nb-raw-inline')!.textContent).toBe('<date start>'); // unreadable: drawn as source, as before
    expect(markdown()).toBe(SOURCE); // storage unchanged
  });
  it('a date mention is drawn again at local midnight ("@오늘" → "@어제")', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 11, 2, 23, 59, 0));
    await mount('날 <date start="2026-12-02" />');
    expect($('.nb-mention-date .nb-mention-label')!.textContent).toBe('오늘');
    await act(async () => { vi.advanceTimersByTime(2 * 60 * 1000); });
    expect($('.nb-mention-date .nb-mention-label')!.textContent).toBe('어제');
    expect(markdown()).toBe('날 <date start="2026-12-02" />');
  });
  it('the reading view draws the same tokens; a date click opens nothing there', async () => {
    await mount(SOURCE, false);
    expect($$('.nb-mention').length).toBe(7);
    await tap($('.nb-mention-date'));
    expect($('.nb-date-popover')).toBeNull();
  });
});

describe('`@` menu (부록6C §6 C47·C48)', () => {
  it('"@" opens group 날짜 with "오늘" and marks "@query"; Enter inserts <date> + one space and removes the query', async () => {
    await mount('회의');
    await caret(4);
    await typeText(' ', '@');
    expect($('.nb-mention-menu .nb-menu-label')!.textContent).toBe('날짜');
    expect($$('.nb-mention-menu .nb-menu-item').map(item => item.textContent)).toEqual(['오늘']);
    expect($('.nb-mention-query')!.textContent).toBe('@');
    await key(editor.view.dom, { key: 'Enter' });
    expect(markdown()).toBe('<p>\n회의 <date start="2026-12-02" /> \n</p>'); // trailing space → tag form, as Notion (부록6C §10)
    expect($('.nb-mention-menu')).toBeNull();
    expect($('.nb-mention-query')).toBeNull();
    expect(editor.view.state.selection.from).toBe(editor.view.state.doc.resolve(2).end()); // caret after the space
    expect($('.nb-mention-date')!.textContent).toBe('@오늘');
  });
  it('"@내일" shows 내일, "@12/25" the absolute day; a click inserts', async () => {
    await mount('가');
    await caret(3);
    await typeText(' ', '@', '내일');
    expect($('.nb-mention-query')!.textContent).toBe('@내일');
    expect($('.nb-mention-menu [data-active]')!.textContent).toBe('내일');
    await key(editor.view.dom, { key: 'Enter' });
    expect(markdown()).toBe('<p>\n가 <date start="2026-12-03" /> \n</p>');
    await typeText('@', '12/25');
    expect($('.nb-mention-menu .nb-menu-item')!.textContent).toBe('2026년 12월 25일');
    await click($('.nb-mention-menu .nb-menu-item'));
    expect(markdown()).toBe('<p>\n가 <date start="2026-12-03" /> <date start="2026-12-25" /> \n</p>');
  });
  it('Esc closes and keeps the typed text; no date → no card; dead text closes the mark; an e-mail "@" stays text', async () => {
    await mount('글');
    await caret(3);
    await typeText(' ', '@', '내일');
    await key(editor.view.dom, { key: 'Escape' });
    expect($('.nb-mention-menu')).toBeNull();
    expect($('.nb-mention-query')).toBeNull();
    expect(markdown()).toBe('글 @내일');

    await typeText(' ', '@', '사과');
    expect(openMention(editor.view.state)).not.toBeNull(); // still following a possible date
    expect($('.nb-mention-menu')).toBeNull();
    await typeText('바나나');
    expect(openMention(editor.view.state)).toBeNull();
    expect(markdown()).toBe('글 @내일 @사과바나나');

    await typeText(' me', '@');
    expect(openMention(editor.view.state)).toBeNull();
  });
  it('not inside code', async () => {
    await mount('```js\nx\n```');
    await caret(3);
    await typeText('@');
    expect(openMention(editor.view.state)).toBeNull();
  });
});

describe('date editor (부록6C C49)', () => {
  const open = async (source: string) => {
    await mount(source);
    await tap($('.nb-mention-date'));
    return $('.nb-date-popover')!;
  };

  it('opens with the date input focused and selected, month header, 7×6 calendar with the day selected', async () => {
    const card = await open('날 <date start="2026-12-01" />');
    const input = $<HTMLInputElement>('.nb-date-input')!;
    expect(input.value).toBe('2026. 12. 1.');
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    expect(month()).toBe('2026년 12월');
    expect($$('.nb-date-weekday').map(cell => cell.textContent).join('')).toBe('일월화수목금토');
    const days = $$('.nb-date-day');
    expect(days).toHaveLength(42);
    expect(days[0].getAttribute('aria-label')).toBe('2026-11-29');
    expect(days.filter(cell => cell.hasAttribute('data-selected')).map(cell => cell.getAttribute('aria-label'))).toEqual(['2026-12-01']);
    expect($('[aria-label="2026-12-02"]')!.hasAttribute('data-today')).toBe(true);
    expect([...card.querySelectorAll('.nb-date-row')].map(item => item.textContent)).toEqual(['종료일', '시간 포함']);
    expect(card.textContent).not.toContain('리마인더');
    expect(card.textContent).not.toContain('날짜 형식');
  });
  it('a calendar click writes the day; ‹ › and 오늘 move; Esc closes with the caret after the mention', async () => {
    await open('날 <date start="2026-12-01" />');
    await click($('[aria-label="2026-12-05"]'));
    expect(markdown()).toBe('날 <date start="2026-12-05" />');
    expect($<HTMLInputElement>('.nb-date-input')!.value).toBe('2026. 12. 5.');
    await click($('[aria-label="다음 달"]'));
    expect(month()).toBe('2027년 1월');
    await click($('[aria-label="이전 달"]'));
    await click($('[aria-label="이전 달"]'));
    expect(month()).toBe('2026년 11월');
    await click($('.nb-date-today'));
    expect(markdown()).toBe('날 <date start="2026-12-02" />');
    expect(month()).toBe('2026년 12월');
    await key($('.nb-date-input')!, { key: 'Escape' });
    expect($('.nb-date-popover')).toBeNull();
    expect(editor.view.state.selection.from).toBe(5); // after the mention at 4
  });
  it('typing a date + Enter applies it and closes; unreadable text is shown back', async () => {
    await open('날 <date start="2026-12-01" />');
    const input = $<HTMLInputElement>('.nb-date-input')!;
    await type(input, '아무거나');
    await act(async () => { input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(input.value).toBe('2026. 12. 1.');
    await type(input, '2026. 12. 24.');
    await key(input, { key: 'Enter' });
    expect(markdown()).toBe('날 <date start="2026-12-24" />');
    expect($('.nb-date-popover')).toBeNull();
  });
  it('종료일 writes end= (the next click sets the end), 시간 포함 writes start-time/end-time/time-zone, both switch off again', async () => {
    await open('날 <date start="2026-12-01" />');
    await click(row('종료일'));
    expect(markdown()).toBe('날 <date start="2026-12-01" end="2026-12-01" />');
    expect(row('종료일').querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true');
    await click($('[aria-label="2026-12-08"]'));
    expect(markdown()).toBe('날 <date start="2026-12-01" end="2026-12-08" />');
    // Range: days between show nothing; the end is light blue, with a 2px blue ring while its field is active [M10].
    expect($('[aria-label="2026-12-04"]')!.hasAttribute('data-range-end')).toBe(false);
    expect($('[aria-label="2026-12-08"]')!.hasAttribute('data-range-end')).toBe(true);
    expect($('[aria-label="2026-12-01"]')!.hasAttribute('data-selected')).toBe(true);
    await click(row('시간 포함'));
    expect(markdown()).toBe(`날 <date start="2026-12-01" end="2026-12-08" start-time="09:00" end-time="09:00" time-zone="${ZONE}" />`);
    const time = $<HTMLInputElement>('.nb-date-time')!;
    expect(time.value).toBe('오전 9:00');
    await type(time, '오후 2:30');
    await key(time, { key: 'Enter' });
    expect(markdown()).toBe(`날 <date start="2026-12-01" end="2026-12-08" start-time="14:30" end-time="09:00" time-zone="${ZONE}" />`);
    await tap($('.nb-mention-date'));
    expect($('.nb-mention-date')!.textContent).toBe('@어제 오후 2:30 → 다음주 화요일 오전 9:00');
    await click(row('시간 포함'));
    await click(row('종료일'));
    expect(markdown()).toBe('날 <date start="2026-12-01" />');
  });
  it('an edited v1 date is written back as v2 (unknown attributes kept)', async () => {
    await open('날 <mention-date start="2026-12-01" startTime="09:30" timeZone="Asia/Seoul" reminder="1d"/>');
    await click($('[aria-label="2026-12-03"]'));
    expect(markdown()).toBe('날 <date start="2026-12-03" start-time="09:30" time-zone="Asia/Seoul" reminder="1d" />');
  });
  it('an ISO date-time start is written as v2 start-time + this computer\'s zone once edited', async () => {
    await open('날 <date start="2026-12-02T09:30:00+09:00" />');
    expect($('.nb-mention-date')!.textContent).toBe('@오늘 오전 9:30');
    await click($('[aria-label="2026-12-03"]'));
    expect(markdown()).toBe(`날 <date start="2026-12-03" start-time="09:30" time-zone="${ZONE}" />`);
  });
  it('삭제 removes the mention', async () => {
    await open('날 <date start="2026-12-01" /> 끝');
    await click($('.nb-date-delete'));
    expect(markdown()).toBe('날  끝');
    expect($('.nb-date-popover')).toBeNull();
    expect(editor.view.state.selection.from).toBe(4);
  });
});
