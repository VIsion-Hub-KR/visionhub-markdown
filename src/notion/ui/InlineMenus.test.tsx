import { act, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TextSelection } from '@milkdown/kit/prose/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotionBridge } from '../editor/bridge';
import { createNotionEditor, type NotionEditorInstance } from '../editor/createEditor';
import { InlineMenus, useInlineMenus } from './InlineMenus';
import { TOOLBAR_DELAY } from './SelectionToolbar';

// Real editor + the inline UI in jsdom. jsdom has no layout, so coordsAtPos is stubbed (left 100, bottom 70).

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
    instance.view.dom.tabIndex = 0; // jsdom focuses contenteditable elements only with a tabindex
    editor = instance;
    setBridge(instance.bridge);
    return () => { setBridge(null); instance.destroy(); };
  }, [inline, source]);
  return <div className="nb-editor"><div ref={doc} className="nb-doc" /><div className="nb-overlay"><InlineMenus controller={inline} bridge={bridge} /></div></div>;
}

const wait = (ms: number) => act(() => new Promise<void>(resolve => setTimeout(resolve, ms)));
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const markdown = () => editor.getMarkdown().trimEnd();

async function mount(source: string) {
  await act(async () => { root.render(<Harness source={source} />); });
  editor.view.focus();
}
async function select(from: number, to = from) {
  await act(async () => { editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, from, to))); });
}
const click = (element: Element | null) => act(async () => {
  element!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  element!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
});
const key = (target: Element, init: KeyboardEventInit) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })); });
/** Type into a React-controlled input. */
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  window.scrollBy = () => {}; // jsdom: ProseMirror's scrollIntoView
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('selection toolbar (REA §3-4, 부록6C §2-1·§2-2)', () => {
  it('appears ~210ms after a text selection, at selection end +16 / bottom +16, with the measured buttons; a caret hides it at once', async () => {
    await mount('가나다라마');
    await select(3, 5);
    expect($('.nb-toolbar')).toBeNull();
    await wait(TOOLBAR_DELAY - 80);
    expect($('.nb-toolbar')).toBeNull();
    await wait(120);
    const toolbar = $('.nb-toolbar')!;
    expect(toolbar).not.toBeNull();
    expect([toolbar.style.left, toolbar.style.top]).toEqual(['116px', '86px']);
    expect($('.nb-toolbar-btn.is-wide')!.textContent).toBe('일반 텍스트');
    expect([...toolbar.querySelectorAll('.nb-toolbar-btn:not(.is-wide)')].map(button => button.getAttribute('aria-label'))).toEqual(
      ['텍스트 색', '굵게', '기울임꼴로 표시', '밑줄', '형식 초기화', '링크 추가', '취소선', '코드로 표시', '방정식으로 표시', '더 보기'],
    );
    await click($('[aria-label="굵게"]'));
    expect(editor.view.state.doc.rangeHasMark(3, 5, editor.view.state.schema.marks.bold)).toBe(true);
    expect($('[aria-label="굵게"]')!.getAttribute('aria-pressed')).toBe('true');
    await select(4);
    expect($('.nb-toolbar')).toBeNull();
  });
  it('a selection across blocks turns link, √x and … off', async () => {
    await mount('가나\n\n다라');
    await select(3, 8);
    await wait(TOOLBAR_DELAY + 40);
    for (const label of ['링크 추가', '방정식으로 표시', '더 보기']) expect($(`[aria-label="${label}"]`)!.getAttribute('aria-disabled')).toBe('true');
    expect($('[aria-label="굵게"]')!.getAttribute('aria-disabled')).toBeNull();
  });
  it('전환 turns the whole block and closes the toolbar; the text stays selected (부록6C §2-3)', async () => {
    await mount('가나다');
    await select(3, 4);
    await wait(TOOLBAR_DELAY + 40);
    await click($('.nb-toolbar-btn.is-wide'));
    const items = [...host.querySelectorAll('.nb-submenu .nb-menu-item')];
    expect(items).toHaveLength(21);
    expect(items[0].hasAttribute('data-active')).toBe(true); // 텍스트 ✓
    await click(items.find(item => item.textContent === '제목2')!);
    expect(markdown()).toBe('## 가나다');
    expect([editor.view.state.selection.from, editor.view.state.selection.to]).toEqual([3, 4]);
    expect($('.nb-toolbar')).toBeNull();
  });
});

describe('color menu (부록6C §2-4)', () => {
  it('applies a color mark, keeps the toolbar, and records the color as recently used', async () => {
    await mount('가나다라');
    await select(3, 5);
    await wait(TOOLBAR_DELAY + 40);
    await click($('[aria-label="텍스트 색"]'));
    expect(host.querySelectorAll('.nb-color-menu .nb-color-cell')).toHaveLength(20); // no 최근 사용 yet
    expect($('[aria-label="기본 텍스트"]')!.getAttribute('aria-pressed')).toBe('true');
    await click($('[aria-label="빨간색 텍스트"]'));
    expect(markdown()).toBe('가<span color="red">나다</span>라');
    expect(JSON.parse(localStorage.getItem('nb-recent-colors')!)).toEqual(['red']);
    expect($('.nb-color-menu')).toBeNull();
    expect($('.nb-toolbar')).not.toBeNull();
    await click($('[aria-label="텍스트 색"]'));
    expect(host.querySelectorAll('.nb-color-menu .nb-color-cell')).toHaveLength(21);
    expect($('.nb-toolbar-a')!.getAttribute('data-color')).toBe('red');
  });
  it('⌘⇧H applies the most recent color', async () => {
    localStorage.setItem('nb-recent-colors', JSON.stringify(['blue_bg', 'red']));
    await mount('가나다라');
    await select(3, 5);
    await key(editor.view.dom, { key: 'H', code: 'KeyH', ctrlKey: true, shiftKey: true });
    expect(markdown()).toBe('가<span color="blue_bg">나다</span>라');
  });
});

describe('callout icon picker (추가측정 §3-8 H-10~H-12, §3-11 D-7)', () => {
  it('stays inside the scroll area that clips the overlay: the recent-file sidebar covers x < 248 (2026-12-02 캡처)', async () => {
    const area = { left: 248, top: 68, right: 1100, bottom: 768, width: 852, height: 700 } as DOMRect;
    host.style.overflowX = 'auto';
    Object.defineProperty(host, 'clientWidth', { configurable: true, value: 852 });
    host.getBoundingClientRect = () => area;
    await mount('<callout icon="💡">\n안\n</callout>');
    $('.nb-overlay')!.getBoundingClientRect = () => area;
    await click($('.nb-callout-icon'));
    expect($('.nb-icon-picker')!.style.left).toBe('8px'); // window x 256 = area left 248 + 8
  });
  it('picking an emoji sets the icon and the default for new callouts; 랜덤 keeps the picker open; 제거 leaves ""', async () => {
    await mount('<callout icon="💡">\n안\n</callout>');
    await click($('.nb-callout-icon'));
    const picker = $('.nb-icon-picker')!;
    expect(picker.getAttribute('data-tabs')).toBe('3');
    expect(document.activeElement).toBe($('.nb-icon-picker input'));
    expect([...picker.querySelectorAll('.nb-menu-label')].slice(0, 2).map(label => label.textContent)).toEqual(['콜아웃', '사람']);
    await type($<HTMLInputElement>('.nb-icon-picker input')!, '압정');
    await click($('.nb-icon-picker-cell'));
    expect(markdown()).toBe('<callout icon="📌">\n안\n</callout>');
    expect(localStorage.getItem('nb-callout-icon')).toBe('📌');
    expect($('.nb-icon-picker')).toBeNull();

    await click($('.nb-callout-icon'));
    expect($('.nb-icon-picker .nb-menu-label')!.textContent).toBe('최근 사용한 항목');
    vi.spyOn(Math, 'random').mockReturnValue(0);
    await click($('[aria-label="랜덤"]'));
    vi.restoreAllMocks();
    expect(markdown()).toBe('<callout icon="😀">\n안\n</callout>');
    expect(localStorage.getItem('nb-callout-icon')).toBe('😀');
    expect($('.nb-icon-picker')).not.toBeNull();
    await click([...host.querySelectorAll('.nb-icon-picker-tab')].find(tab => tab.textContent === '제거')!);
    expect(markdown()).toBe('<callout>\n안\n</callout>');
    expect(localStorage.getItem('nb-callout-icon')).toBe('');
    expect($('.nb-icon-picker')).toBeNull();
  });
});

describe('link popover (부록6C §2-6)', () => {
  it('⌘K with a selection opens it; Enter applies the link; ⌘K on the link opens the edit window', async () => {
    await mount('가나다라');
    await select(3, 5);
    await key(editor.view.dom, { key: 'k', ctrlKey: true });
    const input = $<HTMLInputElement>('.nb-link-popover input')!;
    expect(input.placeholder).toBe('링크 붙여넣기 또는 페이지 검색');
    await type(input, 'https://example.com');
    expect($('.nb-link-popover .nb-menu-subtext')!.textContent).toBe('웹 페이지 링크');
    await key(input, { key: 'Enter' });
    expect(markdown()).toBe('가[나다](https://example.com)라');
    expect($('.nb-link-popover')).toBeNull();
    await select(4);
    await key(editor.view.dom, { key: 'k', ctrlKey: true });
    expect([...host.querySelectorAll('.nb-link-field-label')].map(label => label.textContent)).toEqual(['페이지 또는 URL', '링크 제목']);
    await click([...host.querySelectorAll('.nb-link-popover .nb-menu-item')].find(item => item.textContent === '링크 제거')!);
    expect(markdown()).toBe('가나다라');
  });
  it('a bare caret lets ⌘K through', async () => {
    await mount('가나');
    await select(3);
    await key(editor.view.dom, { key: 'k', ctrlKey: true });
    expect($('.nb-link-popover')).toBeNull();
  });
});

describe('inline equation (부록6C §2-8)', () => {
  it('⌘⇧E turns the selected text into an equation with its editor; Enter keeps an edit; Esc on a new one gives the text back', async () => {
    await mount('면적 x^2 입니다');
    await select(5, 8);
    await key(editor.view.dom, { key: 'E', code: 'KeyE', ctrlKey: true, shiftKey: true });
    expect(markdown()).toBe('면적 $x^2$ 입니다');
    const input = $<HTMLInputElement>('.nb-equation-popover input')!;
    expect(input.value).toBe('x^2');
    await type(input, 'x^3');
    expect(markdown()).toBe('면적 $x^3$ 입니다'); // live
    await key(input, { key: 'Escape' });
    expect(markdown()).toBe('면적 x^2 입니다');
    expect($('.nb-equation-popover')).toBeNull();

    await select(5, 8);
    await key(editor.view.dom, { key: 'E', code: 'KeyE', ctrlKey: true, shiftKey: true });
    await type($<HTMLInputElement>('.nb-equation-popover input')!, 'y');
    await key($('.nb-equation-popover input')!, { key: 'Enter' });
    expect(markdown()).toBe('면적 $y$ 입니다');
  });
});

describe('`:` emoji menu (부록6C C50)', () => {
  it(':smile shows the compact grid; Enter inserts 😄 and removes the query', async () => {
    await mount('시험');
    await select(4);
    await act(async () => { editor.view.dispatch(editor.view.state.tr.insertText(' :sm')); });
    expect($('.nb-emoji-menu')!.classList.contains('is-compact')).toBe(false);
    await act(async () => { editor.view.dispatch(editor.view.state.tr.insertText('ile')); });
    const menu = $('.nb-emoji-menu')!;
    expect(menu.classList.contains('is-compact')).toBe(true);
    expect(menu.querySelector('[data-active]')!.textContent).toBe('😄');
    await key(editor.view.dom, { key: 'Enter' });
    expect(markdown()).toBe('시험 😄');
    expect($('.nb-emoji-menu')).toBeNull();
    expect(JSON.parse(localStorage.getItem('nb-recent-emoji')!)).toEqual(['😄']);
  });
  it('Esc closes the menu and keeps the typed text', async () => {
    await mount('글');
    await select(3);
    await act(async () => { editor.view.dispatch(editor.view.state.tr.insertText(' :웃')); });
    expect($('.nb-emoji-menu')).not.toBeNull();
    await key(editor.view.dom, { key: 'Escape' });
    expect($('.nb-emoji-menu')).toBeNull();
    expect(markdown()).toBe('글 :웃');
  });
});
