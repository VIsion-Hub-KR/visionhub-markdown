import { act, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { undo } from '@milkdown/kit/prose/history';
import { EditorState, TextSelection, type Transaction } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { md, stateOf } from '../../commands/_testkit';
import type { NotionBridge } from '../../editor/bridge';
import { createNotionEditor, type NotionEditorInstance } from '../../editor/createEditor';
import { emojiPickerPlacement } from '../EmojiMenu';
import { InlineMenus, useInlineMenus } from '../InlineMenus';
import { insertMentionTrigger, mentionMenuPlugin, openMention } from '../mention/plugin';
import { PREF_KEYS, recentEmoji } from '../prefs';
import { EMOJI_PICKER_EVENT, runSlashItem, slashItemTransaction } from './execute';
import { filterSlashItems, slashItemById, slashModel } from './items';
import { slashMenuPlugin } from './plugin';
import { openState } from './state';

// `/` group 인라인: 날짜 또는 리마인더, 이모지, 인라인 수학 공식 (REA 본문 §2-4). `/날짜` → "@" + `@` menu
// (부록6C §6-1 [측정 2026-12-02 메인 세션 M8]); `/이모지` → ":" + 408×356 picker, Esc leaves ":" ([측정 2026-12-02 메인 세션 M9], raw s47).
// Real editor in jsdom: no layout, coordsAtPos stubbed (caret box 100 / 50–70).

let host: HTMLDivElement;
let root: Root;
let editor: NotionEditorInstance;

function Harness({ source }: { source: string }) {
  const doc = useRef<HTMLDivElement>(null);
  const [bridge, setBridge] = useState<NotionBridge | null>(null);
  const inline = useInlineMenus();
  useEffect(() => {
    const instance = createNotionEditor({ mount: doc.current!, source, hooks: inline.with({}) });
    instance.view.coordsAtPos = () => ({ left: 100, right: 100, top: 50, bottom: 70 });
    instance.view.dom.tabIndex = 0;
    editor = instance;
    setBridge(instance.bridge);
    return () => { setBridge(null); instance.destroy(); };
  }, [inline, source]);
  return <div className="nb-editor"><div ref={doc} className="nb-doc" /><div className="nb-overlay"><InlineMenus controller={inline} bridge={bridge} /></div></div>;
}

const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const $$ = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const markdown = () => editor.getMarkdown().trimEnd();
async function mount(source: string, caret: number) {
  await act(async () => { root.render(<Harness source={source} />); });
  editor.view.focus();
  await act(async () => { editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, caret))); });
}
/** One keystroke-like insertion per character (the `/` menu opens on a "/" typed on its own). */
const typeText = (text: string) => act(async () => { for (const char of text) editor.view.dispatch(editor.view.state.tr.insertText(char)); });
const key = (init: KeyboardEventInit) => act(async () => { editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })); });
const click = (element: Element | null) => act(async () => {
  element!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  element!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
});
const picker = () => $('.nb-emoji-menu[role="dialog"]');
const heads = () => $$('.nb-emoji-menu .nb-menu-label').map(label => label.textContent);
const labels = (query: string) => filterSlashItems(query).map(item => item.label);

beforeEach(() => {
  localStorage.clear();
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollBy = () => {};
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  localStorage.clear();
});

describe('catalog (REA 본문 §2-4)', () => {
  it('인라인 group in Notion order (no people/page mentions: server search)', () => {
    const inline = slashModel('').sections.find(section => section.id === 'inline')!;
    expect(inline.label).toBe('인라인');
    expect(inline.items.map(item => item.label)).toEqual(['날짜 또는 리마인더', '이모지', '인라인 수학 공식']);
  });
  it('`/날짜` and `/이모지` show exactly one item; English names and other words find them too', () => {
    expect(labels('날짜')).toEqual(['날짜 또는 리마인더']); // M8
    expect(labels('이모지')).toEqual(['이모지']); // s47 slashEmojiMenu n = 1
    expect(labels('리마인더')).toEqual(['날짜 또는 리마인더']);
    expect(labels('date')).toEqual(['날짜 또는 리마인더']);
    expect(labels('emoji')).toEqual(['이모지']);
    expect(labels('이모티콘')).toEqual(['이모지']);
  });
});

describe('`/날짜` → "@" + `@` menu (부록6C §6-1 M8)', () => {
  it('Enter: "/날짜" becomes "@" with the menu open on it (날짜: 오늘); Esc leaves the "@"', async () => {
    await mount('', 2);
    await typeText('/날짜');
    expect(openState(editor.view.state)!.query).toBe('날짜');
    await key({ key: 'Enter' });
    expect(openState(editor.view.state)).toBeNull();
    expect(markdown()).toBe('@');
    expect(openMention(editor.view.state)).toMatchObject({ from: 2, to: 3, query: '' });
    expect($$('.nb-mention-menu .nb-menu-item').map(item => item.textContent)).toEqual(['오늘']);
    expect($('.nb-mention-query')!.textContent).toBe('@');
    expect(editor.view.state.selection.from).toBe(3);
    await key({ key: 'Escape' });
    expect($('.nb-mention-menu')).toBeNull();
    expect(markdown()).toBe('@');
  });
  it('the menu keeps working: Enter inserts the date; mid-text the space before "/" stays; one undo brings "/날짜" back', async () => {
    await mount('회의 뒤', 5);
    await typeText('/날짜');
    await key({ key: 'Enter' });
    expect(markdown()).toBe('회의 @뒤');
    await key({ key: 'Enter' });
    expect(markdown()).toMatch(/^회의 <date start="\d{4}-\d\d-\d\d" \/> 뒤$/);

    await mount('글 뒤', 4);
    await typeText('/날짜');
    await key({ key: 'Enter' });
    expect(markdown()).toBe('글 @뒤');
    await act(async () => { undo(editor.view.state, editor.view.dispatch); });
    expect(markdown()).toBe('글 /날짜뒤');
    expect(openMention(editor.view.state)).toBeNull();
  });
  it('the explicit open also works where a typed "@" stays text (after a Latin letter)', () => {
    let state = stateOf('abc‸');
    state = state.reconfigure({ plugins: [...state.plugins, mentionMenuPlugin()] });
    state = state.apply(state.tr.insertText('@'));
    expect(openMention(state)).toBeNull(); // e-mail rule
    state = state.apply(state.tr.delete(state.selection.from - 1, state.selection.from));
    state = state.apply(insertMentionTrigger(state));
    expect(md(state)).toBe('abc@‸');
    expect(openMention(state)).toMatchObject({ from: 5, to: 6, query: '' }); // "@" after "abc" (text starts at 2)
  });
  it('the item transaction itself only removes "/query" (the "@" comes after it)', () => {
    let state: EditorState = stateOf('‸');
    state = state.reconfigure({ plugins: [...state.plugins, slashMenuPlugin()] });
    for (const char of '/날짜') state = state.apply(state.tr.insertText(char));
    expect(md(state.apply(slashItemTransaction(state, slashItemById('date')!)!))).toBe('‸');
  });
});

describe('`/이모지` → ":" + emoji menu ([측정 2026-12-02 메인 세션 M9], raw s47)', () => {
  it('Enter: "/이모지" becomes ":" and the 408×356 picker opens with every category; Enter replaces the ":" with the emoji', async () => {
    await mount('', 2);
    await typeText('/이모지');
    expect(openState(editor.view.state)!.query).toBe('이모지');
    await key({ key: 'Enter' });
    expect(markdown()).toBe(':');
    expect(editor.view.state.selection.from).toBe(3);
    const card = picker()!;
    expect(card.className).toBe('nb-menu-card nb-emoji-menu'); // the `:` card look (408×356, not is-compact)
    expect(card.style.left).toBe('100px'); // caret 100 [측정 2026-12-02 메인 세션 M10]
    expect(card.style.top).toBe('74px'); // caret bottom 70 + 4 (s47: 344 vs `/` card 352)
    expect(heads()).toEqual(['사람', '동물과 자연', '음식과 음료', '활동', '여행과 장소', '사물', '기호', '깃발']);
    expect($('.nb-emoji-menu [data-active]')!.textContent).toBe('😀'); // first cell highlighted
    await key({ key: 'Enter' });
    expect(picker()).toBeNull();
    expect(markdown()).toBe('😀');
    expect(editor.view.state.selection.from).toBe(2 + '😀'.length);
    expect(recentEmoji()).toEqual(['😀']);
  });
  it('최근 사용한 항목 first (s47 heads); arrows move, a click replaces the ":" in the middle of text', async () => {
    localStorage.setItem(PREF_KEYS.recentEmoji, JSON.stringify(['🔥', '👍']));
    await mount('글 뒤', 4);
    await typeText('/이모지');
    await key({ key: 'Enter' });
    expect(markdown()).toBe('글 :뒤');
    expect(heads().slice(0, 2)).toEqual(['최근 사용한 항목', '사람']);
    await key({ key: 'ArrowRight' });
    expect($('.nb-emoji-menu [data-active]')!.textContent).toBe('👍');
    await key({ key: 'ArrowDown' }); // 12 per row
    expect($$('.nb-emoji-menu .nb-icon-picker-cell').indexOf($('.nb-emoji-menu [data-active]')!)).toBe(13);
    await click($$('.nb-emoji-menu .nb-icon-picker-cell').find(cell => cell.textContent === '😄')!);
    expect(picker()).toBeNull();
    expect(markdown()).toBe('글 😄뒤');
    expect(recentEmoji()).toEqual(['😄', '🔥', '👍']);
  });
  it('Esc closes and leaves the ":" (M9 afterEsc ":")', async () => {
    await mount('글 뒤', 4);
    await typeText('/이모지');
    await key({ key: 'Enter' });
    expect(picker()).not.toBeNull();
    await key({ key: 'Escape' });
    expect($('.nb-emoji-menu')).toBeNull();
    expect(markdown()).toBe('글 :뒤');
    expect(editor.view.state.selection.from).toBe(5);
    expect(recentEmoji()).toEqual([]);
    await typeText('s');
    expect($('.nb-emoji-menu')).toBeNull(); // stays closed, like Esc in the `:` menu
  });
  it('letters after the ":" search like the `:` menu (1–2: categories, 3+: grid), also right after a letter; the emoji replaces ":query"', async () => {
    await mount('시험', 4);
    await typeText('/이모지');
    await key({ key: 'Enter' });
    expect(markdown()).toBe('시험:');
    await typeText('s');
    expect(heads()[0]).not.toBe('최근 사용한 항목');
    expect($('.nb-emoji-menu')!.classList.contains('is-compact')).toBe(false);
    await typeText('mile');
    const card = $('.nb-emoji-menu')!;
    expect(card.classList.contains('is-compact')).toBe(true);
    expect([card.style.left, card.style.top]).toEqual(['100px', '74px']); // the card stays where it opened
    expect(card.querySelector('[data-active]')!.textContent).toBe('😄');
    await key({ key: 'Enter' });
    expect(markdown()).toBe('시험😄');
    expect($('.nb-emoji-menu')).toBeNull();
  });
  it('a space, a caret move or Backspace past the ":" ends it; Esc after letters keeps them', async () => {
    const text = () => editor.view.state.doc.textContent;
    // A new one-letter source each time remounts the editor (same source = same editor).
    const open = async (source: string) => { await mount(source, 3); await typeText(' /이모지'); await key({ key: 'Enter' }); expect(picker()).not.toBeNull(); };
    await open('가');
    await typeText(' ');
    expect($('.nb-emoji-menu')).toBeNull();
    expect(text()).toBe('가 : ');

    await open('나');
    await act(async () => { editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 2))); });
    expect($('.nb-emoji-menu')).toBeNull();

    await open('다');
    await act(async () => { const { from } = editor.view.state.selection; editor.view.dispatch(editor.view.state.tr.delete(from - 1, from)); });
    expect($('.nb-emoji-menu')).toBeNull();
    expect(text()).toBe('다 ');

    await open('라');
    await typeText('웃');
    expect($('.nb-emoji-menu')).not.toBeNull();
    await key({ key: 'Escape' });
    expect($('.nb-emoji-menu')).toBeNull();
    expect(text()).toBe('라 :웃');
  });
  it('one undo step: "/이모지" comes back for the ":"', async () => {
    await mount('글 뒤', 4);
    await typeText('/이모지');
    await key({ key: 'Enter' });
    await act(async () => { undo(editor.view.state, editor.view.dispatch); });
    expect(markdown()).toBe('글 /이모지뒤');
    expect($('.nb-emoji-menu')).toBeNull();
  });
  it('the item transaction puts the ":"; the request carries it; nobody answering leaves the ":" as text', () => {
    const dom = document.createElement('div');
    const seen: unknown[] = [];
    dom.addEventListener(EMOJI_PICKER_EVENT, event => seen.push((event as CustomEvent).detail));
    let state: EditorState = stateOf('가 ‸나');
    state = state.reconfigure({ plugins: [...state.plugins, slashMenuPlugin()] });
    for (const char of '/이모지') state = state.apply(state.tr.insertText(char));
    expect(md(state.apply(slashItemTransaction(state, slashItemById('emoji')!)!))).toBe('가 :‸나');
    // No layout (no coordsAtPos): anchor = null, the UI then measures the ":" itself.
    const view = { state, dom, dispatch(tr: Transaction) { view.state = view.state.apply(tr); }, focus() {} };
    expect(runSlashItem(view as unknown as EditorView, slashItemById('emoji')!)).toBe(true);
    expect(md(view.state)).toBe('가 :‸나');
    expect(seen).toEqual([{ pos: 4, anchor: null }]); // "가 " = 2..4, ":" at 4
  });
  it('a request without a caret box: the menu measures the ":" itself and marks the event handled', async () => {
    await mount('글 :', 5);
    const event = new CustomEvent(EMOJI_PICKER_EVENT, { detail: { pos: 4, anchor: null }, cancelable: true });
    await act(async () => { editor.view.dom.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(picker()!.style.top).toBe('74px');
  });
  it('placement: below at caret bottom + 4, above when there is no room, inside the window', () => {
    const vp = { width: 1461, height: 1560 };
    expect(emojiPickerPlacement({ left: 559.5, top: 322, bottom: 340 }, vp)).toEqual({ left: 559.5, top: 344 }); // left = caret, top = bottom + 4 [M10]
    expect(emojiPickerPlacement({ left: 559.5, top: 1400, bottom: 1418 }, vp)).toEqual({ left: 559.5, top: 1400 - 4 - 356 });
    expect(emojiPickerPlacement({ left: 200, top: 322, bottom: 340 }, { ...vp, left: 248 }).left).toBe(256); // sidebar covers x < 248
    expect(emojiPickerPlacement({ left: 559.5, top: 1400, bottom: 1418 }, vp, 104)).toEqual({ left: 559.5, top: 1422 }); // the grid fits below
    expect(emojiPickerPlacement({ left: 1400, top: 322, bottom: 340 }, vp).left).toBe(1461 - 408 - 8);
  });
});
