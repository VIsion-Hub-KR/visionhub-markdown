import { undo } from '@milkdown/kit/prose/history';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotionEditor, type NotionEditorInstance } from '../editor/createEditor';
import { BlockControls, openBlockMenu } from './BlockControls';
import { tableMenuEntries } from './TableMenu';
import { stateOf } from '../commands/_testkit';
import { cellRangeOf, rangeRect } from '../editor/tableRange';
import { serializeNotionMarkdown } from '../markdown';
import type { EditorState } from '@milkdown/kit/prose/state';

// Table controls in a real editor (jsdom). jsdom has no layout: cells are stubbed as 120 × 35 boxes from x 114.5, y 100.5
// (table box 114, 100), the table's scrolling box as 720 wide at x 100. REA 부록6D D1.

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
const cellX = (col: number) => 114.5 + 120 * col + 60;
const cellY = (row: number) => 100.5 + 35 * row + 17;

let host: HTMLDivElement, root: Root | null, editor: NotionEditorInstance | null;
const original = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = null; editor = null;
  host = document.createElement('div');
  host.className = 'nb-editor';
  document.body.append(host);
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this instanceof HTMLTableCellElement) return rect(114.5 + 120 * this.cellIndex, 100.5 + 35 * (this.parentElement as HTMLTableRowElement).rowIndex, 120, 35);
    if (this.matches('.nb-block[data-type="table"]')) return rect(100, 84, 720, 200);
    if (this.matches('.nb-content.nb-table')) return rect(100, 100, 720, 200);
    return rect(0, 0, 0, 0);
  };
});
afterEach(async () => {
  Element.prototype.getBoundingClientRect = original;
  document.documentElement.style.cursor = '';
  await act(async () => root?.unmount());
  editor?.destroy();
  host.remove();
});

async function mount(source: string) {
  const mountPoint = document.createElement('div');
  const overlay = document.createElement('div');
  overlay.className = 'nb-overlay';
  host.append(mountPoint, overlay);
  const instance = createNotionEditor({ mount: mountPoint, source, hooks: { openBlockMenu } });
  const reactRoot = createRoot(overlay);
  editor = instance; root = reactRoot;
  await act(async () => reactRoot.render(<BlockControls bridge={instance.bridge} />));
  return { overlay, view: instance.view, md: () => instance.getMarkdown().replace(/\n$/, '') };
}

const frame = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
const fire = (target: EventTarget, type: string, x = 0, y = 0, init: MouseEventInit = {}) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...init }));
const cell = (view: { dom: Element }, row: number, col: number) => (view.dom.querySelectorAll('tr')[row] as HTMLTableRowElement).cells[col];
async function hover(view: { dom: Element }, row: number, col: number, dx = 0, dy = 0) {
  await act(async () => { fire(cell(view, row, col), 'mousemove', cellX(col) + dx, cellY(row) + dy); });
  await frame();
}
const pill = (overlay: Element, axis: 'row' | 'col') => overlay.querySelector<HTMLElement>(`.nb-table-pill[data-axis="${axis}"]`);
const bar = (overlay: Element, side: 'bottom' | 'right') => overlay.querySelector<HTMLElement>(`.nb-table-bar[data-side="${side}"]`);
/** Press and release a pill without moving: opens its menu. */
async function openMenu(overlay: Element, axis: 'row' | 'col') {
  const el = pill(overlay, axis)!;
  await act(async () => { fire(el, 'pointerdown', 1, 1); });
  await act(async () => { fire(window, 'pointerup', 1, 1); });
  return overlay.querySelector<HTMLElement>('.nb-table-menu')!;
}
const texts = (menu: Element) => [...menu.querySelectorAll('.nb-menu-text')].map(el => el.textContent);
const item = (menu: Element, label: string) => [...menu.querySelectorAll('.nb-menu-text')].find(el => el.textContent === label)!.closest<HTMLElement>('.nb-menu-item')!;

const T = '| a | b |\n| --- | --- |\n| c | d |\n| e | f |';

describe('호버 손잡이 (D1-01)', () => {
  it('a middle cell shows its row pill (6×18 at table left − 2) and column pill (18×6 at table top − 2), no + bar', async () => {
    const { overlay, view } = await mount('| a | b | c |\n| --- | --- | --- |\n| d | e | f |\n| g | h | i |');
    await hover(view, 1, 1);
    const row = pill(overlay, 'row')!, col = pill(overlay, 'col')!;
    expect([row.style.left, row.style.top, row.style.width, row.style.height]).toEqual(['112px', `${100.5 + 35 + 17.5 - 9}px`, '6px', '18px']);
    expect([col.style.left, col.style.top, col.style.width, col.style.height]).toEqual([`${234.5 + 60 - 9}px`, '98px', '18px', '6px']);
    expect(overlay.querySelector('.nb-table-bar')).toBeNull();
  });
  it('last row: bottom bar (table width × 16, 8 below); last column: right bar (16 × table height, 8 right); bottom-right: the nearer one', async () => {
    const { overlay, view } = await mount(T);
    await hover(view, 2, 0);
    const bottom = bar(overlay, 'bottom')!;
    expect([bottom.style.left, bottom.style.top, bottom.style.width, bottom.style.height]).toEqual(['114px', `${100 + 106 + 8}px`, '241px', '16px']);
    expect(bar(overlay, 'right')).toBeNull();
    await hover(view, 0, 1);
    expect([bar(overlay, 'right')!.style.left, bar(overlay, 'right')!.style.height]).toEqual([`${355 + 8}px`, '106px']);
    await hover(view, 2, 1, 50, 10); // 30 from the right, 8 from the bottom
    expect(bar(overlay, 'bottom')).not.toBeNull();
    expect(bar(overlay, 'right')).toBeNull();
  });
  it('the pointer on a pill or bar keeps the controls; a read-only editor shows nothing', async () => {
    const { overlay, view } = await mount(T);
    await hover(view, 2, 1);
    await act(async () => { fire(bar(overlay, 'bottom')!, 'mousemove', 200, 220); });
    await frame();
    expect(pill(overlay, 'row')).not.toBeNull();
    expect(bar(overlay, 'bottom')).not.toBeNull();
    editor!.setEditable(false);
    await hover(view, 1, 1);
    expect(overlay.querySelector('.nb-table-pill, .nb-table-bar')).toBeNull();
  });
  it('bar tooltip: two lines with 클릭 / 드래그 in bold, under the bar centre + 6', async () => {
    const { overlay, view } = await mount(T);
    await hover(view, 0, 1);
    await act(async () => { bar(overlay, 'right')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    const tip = overlay.querySelector<HTMLElement>('.nb-table-bar-tip')!;
    expect([...tip.children].map(line => line.textContent)).toEqual(['새로운 열을 추가하려면 클릭하세요', '열을 추가하거나 제거하려면 드래그하세요.']);
    expect([...tip.querySelectorAll('b')].map(b => b.textContent)).toEqual(['클릭', '드래그']);
    expect([tip.style.left, tip.style.top]).toEqual([`${363 + 8}px`, `${100 + 106 + 6}px`]);
  });
});

describe('+ 막대로 행·열 추가 (D1-02~D1-04)', () => {
  it('click on the bottom bar: an empty row at the end, caret kept; on the right bar: an empty column at the end', async () => {
    const { overlay, view, md } = await mount(T);
    const caret = view.state.selection.from;
    await hover(view, 2, 0);
    await act(async () => { fire(bar(overlay, 'bottom')!, 'pointerdown', 200, 220); });
    await act(async () => { fire(window, 'pointerup', 200, 220); });
    expect(md()).toBe('| a | b |\n| --- | --- |\n| c | d |\n| e | f |\n|  |  |');
    expect(view.state.selection.from).toBe(caret);
    await hover(view, 0, 1);
    await act(async () => { fire(bar(overlay, 'right')!, 'pointerdown', 370, 150); });
    await act(async () => { fire(window, 'pointerup', 370, 150); });
    expect(md()).toBe('| a | b |  |\n| --- | --- | --- |\n| c | d |  |\n| e | f |  |\n|  |  |  |');
    await act(async () => { undo(view.state, view.dispatch); });
    expect(md()).toBe('| a | b |\n| --- | --- |\n| c | d |\n| e | f |\n|  |  |'); // each click its own undo step
  });
  it('drag the bottom bar: +80 → 3 rows live, back to +10 → 1; the drop is one undo step', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 2, 0);
    const rows = () => view.dom.querySelectorAll('tr').length;
    await act(async () => { fire(bar(overlay, 'bottom')!, 'pointerdown', 200, 220); });
    expect(document.documentElement.style.cursor).toBe('row-resize');
    await act(async () => { fire(window, 'pointermove', 200, 300); });
    expect(rows()).toBe(6);
    await act(async () => { fire(window, 'pointermove', 200, 230); });
    expect(rows()).toBe(4);
    await act(async () => { fire(window, 'pointerup', 200, 230); });
    expect(md()).toBe('| a | b |\n| --- | --- |\n| c | d |\n| e | f |\n|  |  |');
    await act(async () => { expect(undo(view.state, view.dispatch)).toBe(true); });
    expect(md()).toBe(T);
    await act(async () => { expect(undo(view.state, view.dispatch)).toBe(false); }); // the live rows left no history of their own
  });
  it('drag back to the start adds nothing; the right bar adds one column per 120px (inference)', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 2, 0);
    await act(async () => { fire(bar(overlay, 'bottom')!, 'pointerdown', 200, 220); });
    await act(async () => { fire(window, 'pointermove', 200, 260); });
    await act(async () => { fire(window, 'pointermove', 200, 221); });
    await act(async () => { fire(window, 'pointerup', 200, 221); });
    expect(md()).toBe(T);
    await hover(view, 0, 1);
    await act(async () => { fire(bar(overlay, 'right')!, 'pointerdown', 370, 150); });
    await act(async () => { fire(window, 'pointermove', 500, 150); });
    await act(async () => { fire(window, 'pointerup', 500, 150); });
    expect(md()).toBe('| a | b |  |  |\n| --- | --- | --- | --- |\n| c | d |  |  |\n| e | f |  |  |');
  });
});

describe('행·열 메뉴 (D1-10~D1-13, D1-17)', () => {
  it('model: first row / column get the 제목 행 switch first; others start with 색', () => {
    const table = stateOf(T).doc.firstChild!.firstChild!;
    expect(tableMenuEntries(table, 'row', 0).map(entry => [entry.label, entry.toggle, entry.icon])[0]).toEqual(['제목 행', true, 'headerRow']);
    expect(tableMenuEntries(table, 'col', 0)[0]).toMatchObject({ label: '제목 행', toggle: false, icon: 'headerColumn' });
    expect(tableMenuEntries(table, 'row', 1).map(entry => entry.label)).toEqual(['색', '위에 삽입', '아래에 삽입', '복제', '콘텐츠 삭제', '삭제']);
    expect(tableMenuEntries(table, 'col', 1).map(entry => entry.label)).toEqual(['색', '왼쪽에 삽입', '오른쪽에 삽입', '복제', '콘텐츠 삭제', '삭제']);
    expect(tableMenuEntries(table, 'row', 1).find(entry => entry.label === '복제')!.hint).toBe('⌘D');
  });
  it('pill press: blue box over the row and the pill becomes the button; release opens the menu with the search box focused', async () => {
    const { overlay, view } = await mount(T);
    await hover(view, 1, 1);
    await act(async () => { fire(pill(overlay, 'row')!, 'pointerdown', 113, 152); });
    const box = overlay.querySelector<HTMLElement>('.nb-table-selection')!;
    expect([box.style.left, box.style.top, box.style.width, box.style.height]).toEqual(['114px', '135px', '241px', '36px']);
    const button = pill(overlay, 'row')!;
    expect(button.hasAttribute('data-pressed')).toBe(true);
    expect([button.style.width, button.style.height, button.style.left]).toEqual(['14px', '22px', `${114 - 0.5 - 14}px`]);
    await act(async () => { fire(window, 'pointerup', 113, 152); });
    const menu = overlay.querySelector('.nb-table-menu')!;
    expect(menu.getAttribute('aria-label')).toBe('행 메뉴');
    expect(texts(menu)).toEqual(['색', '위에 삽입', '아래에 삽입', '복제', '콘텐츠 삭제', '삭제']);
    expect(document.activeElement).toBe(menu.querySelector('input'));
    expect((menu.querySelector('input') as HTMLInputElement).placeholder).toBe('작업을 검색하세요');
  });
  it('first row menu: 제목 행 switch on; flipping it keeps the menu open and the row selected', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 0, 0);
    const menu = await openMenu(overlay, 'row');
    expect(texts(menu)).toEqual(['제목 행', '색', '위에 삽입', '아래에 삽입', '복제', '콘텐츠 삭제', '삭제']);
    const toggle = () => menu.querySelector('[role="switch"]')!;
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    await act(async () => { item(menu, '제목 행').click(); });
    expect(overlay.querySelector('.nb-table-menu')).not.toBeNull();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(md()).toMatch(/^<table>\n<tr>/); // no header row: an HTML table without header-row
    expect(overlay.querySelector('.nb-table-selection')).not.toBeNull();
  });
  it('first column menu: 제목 행 (header column) switch off → on', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 1, 0);
    const menu = await openMenu(overlay, 'col');
    expect(menu.getAttribute('aria-label')).toBe('열 메뉴');
    expect(texts(menu)).toEqual(['제목 행', '색', '왼쪽에 삽입', '오른쪽에 삽입', '복제', '콘텐츠 삭제', '삭제']);
    await act(async () => { item(menu, '제목 행').click(); });
    expect(menu.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true');
    expect(md()).toContain('header-column="true"');
  });
  it('row actions: 위에 삽입, 아래에 삽입, 복제, 콘텐츠 삭제, 삭제 (no confirmation); the menu closes, the caret stays', async () => {
    const run = async (label: string) => {
      const { overlay, view, md } = await mount(T);
      const caret = view.state.selection.from;
      await hover(view, 1, 0);
      const menu = await openMenu(overlay, 'row');
      await act(async () => { item(menu, label).click(); });
      expect(overlay.querySelector('.nb-table-menu')).toBeNull();
      expect(view.state.selection.from).toBe(caret);
      const out = md();
      await act(async () => root?.unmount()); root = null; editor?.destroy(); editor = null; host.replaceChildren();
      return out;
    };
    expect(await run('위에 삽입')).toBe('| a | b |\n| --- | --- |\n|  |  |\n| c | d |\n| e | f |');
    expect(await run('아래에 삽입')).toBe('| a | b |\n| --- | --- |\n| c | d |\n|  |  |\n| e | f |');
    expect(await run('복제')).toBe('| a | b |\n| --- | --- |\n| c | d |\n| c | d |\n| e | f |');
    expect(await run('콘텐츠 삭제')).toBe('| a | b |\n| --- | --- |\n|  |  |\n| e | f |');
    expect(await run('삭제')).toBe('| a | b |\n| --- | --- |\n| e | f |');
  });
  it('column actions: 왼쪽에 삽입, 오른쪽에 삽입, 복제, 콘텐츠 삭제, 삭제', async () => {
    const run = async (label: string) => {
      const { overlay, view, md } = await mount(T);
      await hover(view, 1, 1);
      const menu = await openMenu(overlay, 'col');
      await act(async () => { item(menu, label).click(); });
      const out = md();
      await act(async () => root?.unmount()); root = null; editor?.destroy(); editor = null; host.replaceChildren();
      return out;
    };
    expect(await run('왼쪽에 삽입')).toBe('| a |  | b |\n| --- | --- | --- |\n| c |  | d |\n| e |  | f |');
    expect(await run('오른쪽에 삽입')).toBe('| a | b |  |\n| --- | --- | --- |\n| c | d |  |\n| e | f |  |');
    expect(await run('복제')).toBe('| a | b | b |\n| --- | --- | --- |\n| c | d | d |\n| e | f | f |');
    expect(await run('콘텐츠 삭제')).toBe('| a |  |\n| --- | --- |\n| c |  |\n| e |  |');
    expect(await run('삭제')).toBe('| a |\n| --- |\n| c |\n| e |');
  });
  it('색 ›: 텍스트 색상 10 + 배경 색상 10 on the right; 파란색 배경 colors the row, 빨간색 텍스트 the column (D1-17)', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 1, 1);
    let menu = await openMenu(overlay, 'row');
    await act(async () => { item(menu, '색').click(); });
    const sub = overlay.querySelector('.nb-submenu')!;
    expect([...sub.querySelectorAll('.nb-menu-label')].map(el => el.textContent)).toEqual(['텍스트 색상', '배경 색상']);
    expect(sub.querySelectorAll('.nb-menu-item')).toHaveLength(20);
    await act(async () => { item(sub, '파란색 배경').click(); });
    expect(overlay.querySelector('.nb-table-menu')).toBeNull();
    expect(md()).toContain('<tr color="blue_bg">');
    await hover(view, 1, 1);
    menu = await openMenu(overlay, 'col');
    await act(async () => { item(menu, '색').click(); });
    await act(async () => { item(overlay.querySelector('.nb-submenu')!, '빨간색 텍스트').click(); });
    expect(md()).toContain('<col color="red" />');
  });
  it('search filters the items and the colors; ⌘D (Ctrl+D here) duplicates; Esc closes and keeps the selection box', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 1, 1);
    let menu = await openMenu(overlay, 'row');
    const input = menu.querySelector('input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, '삽입');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(texts(menu)).toEqual(['위에 삽입', '아래에 삽입']);
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(overlay.querySelector('.nb-table-menu')).toBeNull();
    expect(overlay.querySelector('.nb-table-selection')).not.toBeNull(); // raw t_handlemenus afterEscOverlay
    await hover(view, 1, 1);
    menu = await openMenu(overlay, 'row');
    await act(async () => { menu.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true })); });
    expect(md()).toBe('| a | b |\n| --- | --- |\n| c | d |\n| c | d |\n| e | f |');
  });
  it('복제 shows ⌘D, and Ctrl+D on Windows', async () => {
    const { overlay, view } = await mount(T);
    const hint = (menu: Element) => item(menu, '복제').querySelector('.nb-menu-hint')?.textContent;
    const windows = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    try {
      await hover(view, 1, 1);
      const menu = await openMenu(overlay, 'row');
      expect(hint(menu)).toBe('Ctrl+D');
      await act(async () => { menu.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    } finally { windows.mockRestore(); }
    await hover(view, 1, 1);
    expect(hint(await openMenu(overlay, 'row'))).toBe('⌘D');
  });
  it('a press elsewhere drops the selection box', async () => {
    const { overlay, view } = await mount(T);
    await hover(view, 1, 1);
    await openMenu(overlay, 'row');
    await act(async () => { fire(view.dom, 'pointerdown'); });
    expect(overlay.querySelector('.nb-table-menu, .nb-table-selection')).toBeNull();
  });
});

describe('행·열 끌어 옮기기 (D1-22, D1-23)', () => {
  it('row: 2px starts the drag (ghost 0.9, cursor grabbing); moving up shows 3px pieces at the target top + 0.5; drop moves the row', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 2, 0);
    const y = cellY(2);
    await act(async () => { fire(pill(overlay, 'row')!, 'pointerdown', 113, y); });
    await act(async () => { fire(window, 'pointermove', 113, y - 1); });
    expect(overlay.querySelector('.nb-table-ghost')).toBeNull(); // 1px: still a click
    await act(async () => { fire(window, 'pointermove', 113, y - 2); });
    const ghost = overlay.querySelector<HTMLElement>('.nb-table-ghost')!;
    expect(ghost.querySelectorAll('.nb-table-ghost-cell')).toHaveLength(2);
    expect(ghost.textContent).toBe('ef');
    expect(document.documentElement.style.cursor).toBe('grabbing');
    expect(overlay.querySelectorAll('.nb-table-drop')).toHaveLength(0); // still inside its own row
    await act(async () => { fire(window, 'pointermove', 113, cellY(0)); });
    expect(ghost.style.transform).toBe(`translateY(${cellY(0) - y}px)`);
    const lines = [...overlay.querySelectorAll<HTMLElement>('.nb-table-drop')];
    expect(lines.map(line => [line.style.left, line.style.top, line.style.width, line.style.height])).toEqual([
      ['114px', '101px', '121px', '3px'], ['234px', '101px', '121px', '3px'],
    ]);
    expect(pill(overlay, 'row')!.style.top).toBe(`${cellY(0) - 11}px`); // the button follows the pointer
    await act(async () => { fire(window, 'pointerup', 113, cellY(0)); });
    expect(overlay.querySelector('.nb-table-ghost, .nb-table-drop, .nb-table-menu')).toBeNull();
    expect(document.documentElement.style.cursor).toBe('');
    expect(md()).toBe('| e | f |\n| --- | --- |\n| a | b |\n| c | d |');
    await act(async () => { undo(view.state, view.dispatch); });
    expect(md()).toBe(T);
  });
  it('column: moving right shows pieces at the target right − 3.5; Esc cancels (inference)', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 0, 0);
    await act(async () => { fire(pill(overlay, 'col')!, 'pointerdown', cellX(0), 100); });
    await act(async () => { fire(window, 'pointermove', cellX(1), 100); });
    const lines = [...overlay.querySelectorAll<HTMLElement>('.nb-table-drop')];
    expect(lines.map(line => [line.style.left, line.style.width, line.style.height])).toEqual([['351px', '3px', '36px'], ['351px', '3px', '36px'], ['351px', '3px', '36px']]);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(overlay.querySelector('.nb-table-ghost, .nb-table-drop')).toBeNull();
    await act(async () => { fire(window, 'pointerup', cellX(1), 100); });
    expect(md()).toBe(T);
    expect(overlay.querySelector('.nb-table-menu')).toBeNull();
    await hover(view, 0, 0);
    await act(async () => { fire(pill(overlay, 'col')!, 'pointerdown', cellX(0), 100); });
    await act(async () => { fire(window, 'pointermove', cellX(1), 100); });
    await act(async () => { fire(window, 'pointerup', cellX(1), 100); });
    expect(md()).toBe('| b | a |\n| --- | --- |\n| d | c |\n| f | e |');
  });
});

describe('표 블록 메뉴 (D1-14, D1-19)', () => {
  it('table: 너비에 맞추기, 제목 행 (header row), 제목 행 (header column), then 복제 / 삭제; no 데이터베이스로 전환', async () => {
    const { overlay, view } = await mount(T);
    await act(async () => { openBlockMenu(view, { pos: 0, anchor: document.createElement('button') }); });
    const menu = overlay.querySelector('.nb-block-menu')!;
    expect(menu.querySelector('.nb-menu-label')!.textContent).toBe('표');
    expect(texts(menu)).toEqual(['너비에 맞추기', '제목 행', '제목 행', '복제', '삭제']);
    expect([...menu.querySelectorAll('[role="switch"]')].map(el => el.getAttribute('aria-checked'))).toEqual(['true', 'false']);
  });
  it('너비에 맞추기 = block width − 13 split over the columns (720 → 2 × 353.5); the switches flip; the menu stays open', async () => {
    const { overlay, view, md } = await mount(T);
    await act(async () => { openBlockMenu(view, { pos: 0, anchor: document.createElement('button') }); });
    const menu = overlay.querySelector('.nb-block-menu')!;
    await act(async () => { item(menu, '너비에 맞추기').click(); });
    expect(md()).toContain('<col width="353.5" />');
    const switches = () => [...overlay.querySelectorAll('.nb-block-menu [role="switch"]')];
    await act(async () => { switches()[1].closest<HTMLElement>('.nb-menu-item')!.click(); });
    expect(switches().map(el => el.getAttribute('aria-checked'))).toEqual(['true', 'true']);
    expect(md()).toContain('header-column="true"');
    await act(async () => { switches()[0].closest<HTMLElement>('.nb-menu-item')!.click(); });
    expect(md()).toMatch(/^<table header-column="true">/); // header row off: the attribute is left out
    expect(overlay.querySelector('.nb-block-menu')).not.toBeNull();
  });
});

describe('열 너비 조절 (D1-09)', () => {
  const bars = (overlay: Element) => [...overlay.querySelectorAll<HTMLElement>('.nb-table-resize')];
  const at = (el: HTMLElement) => [el.style.left, el.style.top, el.style.width, el.style.height];
  const border = (col: number) => 114.5 + 120 * (col + 1); // a column's right border x in the stub layout
  async function drag(overlay: Element, col: number, dx: number) {
    const bar = bars(overlay).find(el => el.style.left === `${border(col) - 1.5}px`)!;
    await act(async () => { fire(bar, 'pointerdown', border(col), 120); });
    await act(async () => { fire(window, 'pointermove', border(col) + dx / 2, 120); });
    await act(async () => { fire(window, 'pointermove', border(col) + dx, 120); });
  }
  const WIDE = (first: number) => `<table header-row="true">\n<colgroup>\n<col width="${first}" />\n<col />\n</colgroup>\n<tr>\n<td>\na\n</td>\n<td>\nb\n</td>\n</tr>\n<tr>\n<td>\nc\n</td>\n<td>\nd\n</td>\n</tr>\n<tr>\n<td>\ne\n</td>\n<td>\nf\n</td>\n</tr>\n</table>`;

  it('a 3px bar on every cell right border: x = border − 1.5, row top − 0.5, row height + 1 (36); cursor col-resize class', async () => {
    const { overlay, view } = await mount(T);
    await hover(view, 1, 0);
    expect(bars(overlay)).toHaveLength(6); // 3 rows × 2 columns
    expect(at(bars(overlay)[0])).toEqual(['233px', '100px', '3px', '36px']);
    expect(bars(overlay).map(bar => bar.style.left)).toEqual(['233px', '233px', '233px', '353px', '353px', '353px']);
    expect(bars(overlay).map(bar => bar.style.top)).toEqual(['100px', '135px', '170px', '100px', '135px', '170px']);
    expect(bars(overlay).some(bar => bar.hasAttribute('data-active'))).toBe(false);
    // The right + bar stays 8px outside the last column: the last bar ends at the table's right edge + 1.5.
    await hover(view, 1, 1);
    expect(bar(overlay, 'right')!.style.left).toBe(`${355 + 8}px`);
    expect(parseFloat(bars(overlay)[5].style.left) + 3).toBeLessThan(355 + 8);
  });
  it('pointer on a bar: every bar of that column turns blue (data-active), the others stay', async () => {
    const { overlay, view } = await mount(T);
    await hover(view, 1, 0);
    await act(async () => { bars(overlay)[4].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect(bars(overlay).map(bar => bar.hasAttribute('data-active'))).toEqual([false, false, false, true, true, true]);
    await act(async () => { fire(cell(view, 1, 0), 'mousemove', cellX(0), cellY(1)); }); // back inside a cell
    expect(bars(overlay).some(bar => bar.hasAttribute('data-active'))).toBe(false);
  });
  it('drag: the width follows 1:1 live (only that column\'s bars, all blue), the release saves <col width> as one undo step', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 1, 0);
    await drag(overlay, 0, 95);
    expect(md()).toBe(WIDE(215)); // 120 + 95, live
    expect(bars(overlay)).toHaveLength(3);
    expect(bars(overlay).every(bar => bar.hasAttribute('data-active'))).toBe(true);
    expect(document.documentElement.style.cursor).toBe('col-resize');
    await act(async () => { fire(window, 'pointerup', border(0) + 95, 120); });
    expect(md()).toBe(WIDE(215));
    expect(document.documentElement.style.cursor).toBe('');
    await act(async () => { expect(undo(view.state, view.dispatch)).toBe(true); });
    expect(md()).toBe(T); // one step back to the pipe table (no colgroup)
    await act(async () => { expect(undo(view.state, view.dispatch)).toBe(false); }); // the live widths left no history
  });
  it('at least 35px: dragging far left stays 35; a second drag starts from the saved width (35 + 180 → 215)', async () => {
    const { overlay, view, md } = await mount(T);
    await hover(view, 1, 0);
    await drag(overlay, 0, -200);
    await act(async () => { fire(window, 'pointerup', border(0) - 200, 120); });
    expect(md()).toBe(WIDE(35));
    await hover(view, 1, 0);
    await drag(overlay, 0, 180); // the stub keeps 120-wide cells: the start width is the saved 35, not the drawn width
    await act(async () => { fire(window, 'pointerup', border(0) + 180, 120); });
    expect(md()).toBe(WIDE(215));
    await act(async () => { undo(view.state, view.dispatch); });
    expect(md()).toBe(WIDE(35));
  });
  it('a click on a bar or a drag back to the start changes nothing; Esc cancels and restores the width (inference)', async () => {
    const { overlay, view, md } = await mount(T);
    const caret = view.state.selection.from;
    await hover(view, 1, 0);
    const first = bars(overlay)[0];
    await act(async () => { fire(first, 'pointerdown', border(0), 120); });
    await act(async () => { fire(window, 'pointerup', border(0), 120); });
    expect(md()).toBe(T);
    await drag(overlay, 0, 40);
    await act(async () => { fire(window, 'pointermove', border(0), 120); });
    await act(async () => { fire(window, 'pointerup', border(0), 120); });
    expect(md()).toBe(T);
    await hover(view, 1, 0);
    await drag(overlay, 0, 60);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(md()).toBe(T);
    await act(async () => { fire(window, 'pointerup', border(0) + 60, 120); });
    expect(md()).toBe(T);
    expect(view.state.selection.from).toBe(caret);
    await act(async () => { expect(undo(view.state, view.dispatch)).toBe(false); });
  });
  it('read-only: no bars', async () => {
    const { overlay, view } = await mount(T);
    editor!.setEditable(false);
    await hover(view, 1, 0);
    expect(bars(overlay)).toHaveLength(0);
  });
});

describe('칸 범위 선택 (D1-15)', () => {
  const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const range = (overlay: Element) => overlay.querySelector<HTMLElement>('.nb-table-range');
  const handle = (overlay: Element) => overlay.querySelector<HTMLElement>('.nb-table-range-handle');
  const box = (el: HTMLElement) => [el.style.left, el.style.top, el.style.width, el.style.height];
  /** Press in cell `from`, move over the cells of `path`, release (unless `hold`). */
  async function select(view: { dom: Element }, from: [number, number], path: [number, number][], hold = false) {
    await act(async () => { fire(cell(view, ...from), 'pointerdown', cellX(from[1]), cellY(from[0])); });
    for (const [row, col] of path) await act(async () => { fire(cell(view, row, col), 'pointermove', cellX(col), cellY(row)); });
    if (!hold) {
      const [row, col] = path[path.length - 1];
      await act(async () => { fire(cell(view, row, col), 'pointerup', cellX(col), cellY(row)); });
      await tick();
    }
    await frame();
  }

  it('drag from a cell into another: one 2px box over the rectangle (241 × 71), the 6×12 handle on its right border, every row and column pill', async () => {
    const { overlay, view } = await mount('| a | b | c |\n| --- | --- | --- |\n| d | e | f |\n| g | h | i |');
    await select(view, [1, 0], [[1, 0], [2, 1]], true);
    expect(box(range(overlay)!)).toEqual(['114px', '135px', '241px', '71px']); // raw t_cellsel 0, 35, 241 × 71 from the table
    expect(box(handle(overlay)!)).toEqual(['351px', '164.5px', '6px', '12px']); // raw 237, 64.5
    const pills = (axis: string) => [...overlay.querySelectorAll<HTMLElement>(`.nb-table-pill[data-axis="${axis}"]`)];
    expect(pills('row').map(el => el.style.top)).toEqual([`${135.5 + 17.5 - 9}px`, `${170.5 + 17.5 - 9}px`]);
    expect(pills('col').map(el => el.style.left)).toEqual([`${114.5 + 60 - 9}px`, `${234.5 + 60 - 9}px`]);
    expect(view.state.selection.empty).toBe(true); // the caret, at the start of the press cell (raw sel offset 0)
    expect(view.state.selection.$from.parent.textContent).toBe('d');
    expect(view.state.selection.$from.parentOffset).toBe(0);
    expect(cellRangeOf(view.state)).toMatchObject({ anchor: { row: 1, col: 0 }, head: { row: 2, col: 1 }, dragging: true });
    await act(async () => { fire(cell(view, 0, 2), 'pointermove', cellX(2), cellY(0)); }); // the head follows the pointer
    await frame();
    expect(box(range(overlay)!)).toEqual(['114px', '100px', '361px', '71px']);
    await act(async () => { fire(window, 'pointermove', 900, 900); }); // outside: held to the nearest cell
    await frame();
    expect(rangeRect(cellRangeOf(view.state)!)).toEqual({ top: 1, left: 0, bottom: 2, right: 2 });
    await act(async () => { fire(window, 'pointerup', 900, 900); });
    await tick();
    expect(cellRangeOf(view.state)!.dragging).toBe(false);
    expect(range(overlay)).not.toBeNull();
    expect(view.dom.getAttribute('data-cell-range')).toBe('true'); // editor.css hides the focused-cell box (D1-16)
  });
  it('a drag inside one cell stays a text selection: no range', async () => {
    const { overlay, view } = await mount(T);
    await select(view, [1, 1], [[1, 1], [1, 1]]);
    expect(cellRangeOf(view.state)).toBeNull();
    expect(range(overlay)).toBeNull();
  });
  it('Backspace clears the range cells in one undo step; ⌘C copies tab-separated rows (inference)', async () => {
    const { overlay, view, md } = await mount(T);
    await select(view, [0, 1], [[2, 0]]);
    const store: Record<string, string> = {};
    const copy = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(copy, 'clipboardData', { value: { getData: (kind: string) => store[kind] ?? '', setData: (kind: string, value: string) => { store[kind] = value; } } });
    view.dom.dispatchEvent(copy);
    expect(store).toEqual({ 'text/plain': 'a\tb\nc\td\ne\tf' });
    await act(async () => { view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })); });
    expect(md()).toBe('|  |  |\n| --- | --- |\n|  |  |\n|  |  |');
    await frame();
    expect(range(overlay)).not.toBeNull();
    // One undo step brings every cell back (applied without dispatching: jsdom cannot measure the text caret to scroll to it).
    let undone: EditorState | null = null;
    expect(undo(view.state, tr => { undone = view.state.apply(tr); })).toBe(true);
    expect(serializeNotionMarkdown(undone!.doc).replace(/\n$/, '')).toBe(T);
  });
  it('Esc, a press elsewhere or a press on a pill clears it; ⌘/ (Ctrl+/ here) opens the table block menu', async () => {
    const { overlay, view } = await mount(T);
    await select(view, [0, 0], [[1, 1]]);
    await act(async () => { view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    await frame();
    expect(range(overlay)).toBeNull();
    expect(view.state.selection.constructor.name).toBe('TextSelection'); // Esc did not also select the block
    await select(view, [0, 0], [[1, 1]]);
    await act(async () => { fire(document.body, 'pointerdown', 5, 5); });
    await frame();
    expect(range(overlay)).toBeNull();
    await select(view, [0, 0], [[1, 1]]);
    await act(async () => { view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: '/', ctrlKey: true, bubbles: true, cancelable: true })); });
    const menu = overlay.querySelector('.nb-block-menu')!;
    expect(menu.querySelector('.nb-menu-label')!.textContent).toBe('표');
    expect(range(overlay)).not.toBeNull(); // the range box stays while the menu is open (inference)
    await act(async () => { fire(overlay.querySelector('.nb-block-menu')!, 'pointerdown', 5, 5); });
    await frame();
    expect(range(overlay)).toBeNull();
  });
  it('the drag does not start from a read-only table or with a modifier key', async () => {
    const { view } = await mount(T);
    await act(async () => { fire(cell(view, 0, 0), 'pointerdown', cellX(0), cellY(0), { shiftKey: true }); });
    await act(async () => { fire(cell(view, 1, 1), 'pointermove', cellX(1), cellY(1)); });
    await act(async () => { fire(cell(view, 1, 1), 'pointerup', cellX(1), cellY(1)); });
    expect(cellRangeOf(view.state)).toBeNull();
    editor!.setEditable(false);
    await select(view, [0, 0], [[1, 1]]);
    expect(cellRangeOf(view.state)).toBeNull();
  });
});
