import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockSelection } from '../commands/selection';
import { createNotionEditor, type NotionEditorInstance } from '../editor/createEditor';
import { BlockControls, openBlockMenu } from './BlockControls';

// Wiring of the block UI in a real editor (jsdom: no layout, so only structure and calls are checked).

let host: HTMLDivElement, root: Root | null, editor: NotionEditorInstance | null;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = null; editor = null;
  host = document.createElement('div');
  host.className = 'nb-editor';
  document.body.append(host);
});
afterEach(async () => { await act(async () => root?.unmount()); editor?.destroy(); host.remove(); });

async function mount(source: string, onEditIcon = vi.fn()) {
  const mountPoint = document.createElement('div');
  const overlay = document.createElement('div');
  overlay.className = 'nb-overlay';
  host.append(mountPoint, overlay);
  const instance = createNotionEditor({ mount: mountPoint, source, hooks: { openBlockMenu } });
  const reactRoot = createRoot(overlay);
  editor = instance; root = reactRoot;
  await act(async () => reactRoot.render(<BlockControls bridge={instance.bridge} onEditIcon={onEditIcon} />));
  return { overlay, onEditIcon, view: instance.view };
}

describe('BlockControls', () => {
  it('renders nothing until a block is hovered or selected (overlay stays empty)', async () => {
    const { overlay } = await mount('문단');
    expect(overlay.childElementCount).toBe(0);
  });
  it('⌘/ hook opens the block menu for the caret block; Esc closes it and keeps the caret (K-8)', async () => {
    const { overlay, view } = await mount('하나\n\n둘');
    await act(async () => { expect(openBlockMenu(view)).toBe(true); });
    const menu = overlay.querySelector('.nb-block-menu')!;
    expect(menu.querySelector('.nb-menu-label')!.textContent).toBe('텍스트');
    expect([...menu.querySelectorAll('.nb-menu-text')].map(el => el.textContent)).toEqual(['전환', '색', '복제', '삭제']);
    expect((menu.querySelector('input') as HTMLInputElement).placeholder).toBe('작업을 검색하세요');
    await act(async () => { menu.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(overlay.querySelector('.nb-block-menu')).toBeNull();
  });
  it('code toolbar ⋯ path block-selects the block and draws the selection cover', async () => {
    const { overlay, view } = await mount('```js\nlet a\n```');
    const anchor = document.createElement('button');
    await act(async () => { openBlockMenu(view, { pos: 0, anchor }); });
    expect(view.state.selection).toBeInstanceOf(BlockSelection);
    expect(overlay.querySelector('.nb-block-menu .nb-menu-label')!.textContent).toBe('코드');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); }); // covers redraw on the next frame
    expect(overlay.querySelectorAll('.nb-selection')).toHaveLength(1);
  });
  it('아이콘 편집 asks for the icon picker with an anchor outside the icon button (2-tab picker, H-12)', async () => {
    const { overlay, onEditIcon, view } = await mount('<callout icon="💡">\n줄\n</callout>');
    await act(async () => { openBlockMenu(view, { pos: 0, anchor: document.createElement('button') }); });
    const item = [...overlay.querySelectorAll<HTMLElement>('.nb-block-menu .nb-menu-item')].find(el => el.textContent?.includes('아이콘 편집'))!;
    await act(async () => { item.click(); });
    expect(onEditIcon).toHaveBeenCalledTimes(1);
    const context = onEditIcon.mock.calls[0][0];
    expect(context).toMatchObject({ pos: 0, icon: '💡' });
    expect(context.anchor.closest('.nb-callout-icon')).toBeNull();
    expect(overlay.querySelector('.nb-block-menu')).toBeNull();
  });
  it('글머리 목록 형식: 4 options, no check mark; 속이 빈 원 → stored on the first item, shown on the run ([측정 2026-12-02 메인 세션 M2, M3])', async () => {
    const { overlay, view } = await mount('- 하나\n- 둘');
    const row = (root: Element, label: string) => [...root.querySelectorAll('.nb-menu-text')].find(el => el.textContent === label)!.closest<HTMLElement>('.nb-menu-item')!;
    const openFormats = async () => {
      await act(async () => { openBlockMenu(view, { pos: 0, anchor: document.createElement('button') }); });
      await act(async () => { row(overlay.querySelector('.nb-block-menu')!, '목록 형식').click(); });
      return overlay.querySelector('.nb-submenu')!;
    };
    const noCheck = (sub: Element) => expect([sub.querySelectorAll('[aria-checked]').length, sub.querySelectorAll('svg').length, sub.querySelectorAll('.nb-menu-check').length]).toEqual([0, 0, 0]);
    let sub = await openFormats();
    expect([...sub.querySelectorAll('.nb-menu-text')].map(el => el.textContent)).toEqual(['기본', '속이 찬 원', '속이 빈 원', '정사각형']);
    noCheck(sub);
    await act(async () => { row(sub, '속이 빈 원').click(); });
    expect(overlay.querySelector('.nb-block-menu')).toBeNull();
    expect([...view.dom.querySelectorAll('.nb-bulleted')].map(el => [el.getAttribute('data-format'), el.getAttribute('data-bullet')])).toEqual([['circle', 'circle'], [null, 'circle']]);
    sub = await openFormats();
    noCheck(sub); // M3: none while a format is active
  });
  it('without a mounted host the ⌘/ key passes through', () => {
    const other = createNotionEditor({ mount: document.createElement('div'), source: '글' });
    expect(openBlockMenu(other.view)).toBe(false);
    other.destroy();
  });
});
