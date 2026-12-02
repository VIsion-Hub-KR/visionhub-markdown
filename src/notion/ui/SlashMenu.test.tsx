import { TextSelection } from '@milkdown/kit/prose/state';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNotionEditor, type NotionEditorInstance } from '../editor/createEditor';
import { SlashMenu } from './SlashMenu';
import { installSlashMenu, openSlashMenuAt } from './slash/plugin';
import { openState } from './slash/state';

// jsdom has no layout: the caret rectangle and the overlay box are faked with REA raw t2a numbers (1461×1560 window).
let root: Root;
let editor: NotionEditorInstance;
let overlay: HTMLDivElement;
const caret = { left: 375.56, right: 375.56, top: 445.19, bottom: 463.19 };

async function setup(source: string) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'innerHeight', { value: 1560, configurable: true });
  Object.defineProperty(window, 'innerWidth', { value: 1461, configurable: true });
  const frame = document.createElement('div');
  frame.className = 'nb-editor';
  const mount = document.createElement('div');
  overlay = document.createElement('div');
  overlay.className = 'nb-overlay';
  frame.append(mount, overlay);
  document.body.append(frame);
  editor = createNotionEditor({ mount, source });
  installSlashMenu(editor.view);
  editor.view.coordsAtPos = () => caret;
  overlay.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1461, bottom: 3000, width: 1461, height: 3000, x: 0, y: 0, toJSON() {} }) as DOMRect;
  root = createRoot(overlay);
  await act(async () => { root.render(<SlashMenu bridge={editor.bridge} />); });
  return editor.view;
}
const typeText = (text: string) => act(async () => {
  for (const char of text) editor.view.dispatch(editor.view.state.tr.insertText(char));
});
const card = () => overlay.querySelector<HTMLElement>('.nb-slash-menu');
const texts = (selector: string) => [...overlay.querySelectorAll(selector)].map(element => element.textContent);

beforeEach(() => { localStorage.clear(); });
afterEach(async () => {
  await act(async () => { root.unmount(); });
  editor.destroy();
  document.body.replaceChildren();
});

describe('SlashMenu', () => {
  it('nothing in the overlay until "/" is typed', async () => {
    await setup('글');
    expect(overlay.childElementCount).toBe(0);
  });
  it('opens below the caret, left = caret after "/" − 11, groups, first item highlighted, footer "메뉴 닫기 esc"', async () => {
    const view = await setup('');
    await act(async () => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))); });
    await typeText('/');
    const menu = card()!;
    expect(menu.dataset.placement).toBe('bottom-start');
    expect(menu.style.left).toBe('364.56px');
    expect(menu.style.top).toBe('475.19px'); // caret bottom + 12 (t2a dlg.y 475.2)
    expect(texts('.nb-menu-label')).toEqual(['기본 블록', '미디어', '고급 블록', '인라인', '전환', '작업', '텍스트 색상', '배경 색상']);
    expect(menu.querySelector('[data-active]')!.textContent).toBe('텍스트');
    expect(menu.querySelector('.nb-menu-footer')!.textContent).toBe('메뉴 닫기esc');
    expect(view.dom.querySelector('.nb-slash-query')!.getAttribute('data-hint')).toBe('검색어를 입력하세요');
  });
  it('filtered: one "필터링된 결과" group, "· 전환" suffix; no result: footer only', async () => {
    const view = await setup('');
    await act(async () => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))); });
    await typeText('/콜아웃');
    expect(texts('.nb-menu-label')).toEqual(['필터링된 결과']);
    expect(texts('.nb-menu-item[role=option]')).toEqual(['콜아웃', '콜아웃 · 전환']);
    await typeText('zz');
    expect(card()!.querySelector('.nb-menu-scroll')).toBeNull();
    expect(card()!.querySelector<HTMLElement>('.nb-menu-footer')!.style.borderTop).toMatch(/^0/);
  });
  it('flips above near the window bottom (card bottom = caret top − 12) and keeps the side while open', async () => {
    const view = await setup('');
    Object.assign(caret, { top: 1085.19, bottom: 1103.19 });
    await act(async () => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))); });
    await typeText('/');
    expect(card()!.dataset.placement).toBe('top-start');
    expect(card()!.style.bottom).toBe(`${3000 - 1073.19}px`);
    Object.assign(caret, { top: 445.19, bottom: 463.19 });
    await typeText('제');
    expect(card()!.dataset.placement).toBe('top-start');
  });
  it('follows the text when the frame width changes (page scrollbar: centered page 7.5px left, W10 §4-3)', async () => {
    const callbacks: ResizeObserverCallback[] = [];
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { constructor(callback: ResizeObserverCallback) { callbacks.push(callback); } observe() {} unobserve() {} disconnect() {} };
    try {
      const view = await setup('');
      await act(async () => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))); });
      await typeText('/');
      expect(card()!.style.left).toBe('364.56px');
      view.coordsAtPos = () => ({ ...caret, left: caret.left - 7.5, right: caret.right - 7.5 });
      await act(async () => { callbacks.at(-1)!([], {} as ResizeObserver); });
      expect(card()!.style.left).toBe('357.06px'); // 375.56 − 7.5 − 11
      expect(card()!.style.top).toBe('475.19px');
    } finally {
      globalThis.ResizeObserver = original;
    }
  });
  it('Esc (real keydown through ProseMirror) closes at once and keeps "/제"', async () => {
    const view = await setup('');
    await act(async () => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))); });
    await typeText('/제');
    await act(async () => { view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(card()).toBeNull();
    expect(editor.getMarkdown()).toBe('/제\n');
  });
  it('↓ moves the highlight; clicking an item runs it; mousedown on the card keeps the selection', async () => {
    const view = await setup('');
    await act(async () => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))); });
    await typeText('/제목');
    await act(async () => { view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
    expect(card()!.querySelector('[data-active]')!.getAttribute('data-item')).toBe('h2');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    card()!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    await act(async () => { card()!.querySelector<HTMLElement>('[data-item="h3"]')!.click(); });
    expect(card()).toBeNull();
    expect(editor.getMarkdown()).toBe('### \n');
  });
  it('a press outside the card and the text closes it', async () => {
    const view = await setup('');
    await act(async () => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))); });
    await typeText('/');
    await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(card()).toBeNull();
    expect(openState(view.state)).toBeNull();
  });
  it('`+` path: menu at the new block left with the `+` guide text', async () => {
    const view = await setup('대상');
    view.dom.focus();
    await act(async () => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 3))); });
    await act(async () => { openSlashMenuAt(view, 0, { focused: true }); });
    expect(card()).not.toBeNull();
    expect(view.dom.querySelector('[data-placeholder="필터링 기준을 입력하세요."]')).not.toBeNull();
  });
});
