import { TextSelection } from '@milkdown/kit/prose/state';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotionEditorInstance } from './editor/createEditor';
import { NotionEditor } from './NotionEditor';

const created = vi.hoisted(() => [] as NotionEditorInstance[]);
vi.mock('./editor/createEditor', async importOriginal => {
  const actual = await importOriginal<typeof import('./editor/createEditor')>();
  return { ...actual, createNotionEditor: (options: Parameters<typeof actual.createNotionEditor>[0]) => { const editor = actual.createNotionEditor(options); created.push(editor); return editor; } };
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  created.length = 0;
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
// BOM, CRLF, extra blank lines and trailing spaces: parse → serialize would not give these bytes back.
const SOURCE = '﻿# 제목\r\n\r\n**굵게** 본문  \r\n\r\n\r\n- 목록\r\n';

async function mount(props: Partial<Parameters<typeof NotionEditor>[0]> = {}) {
  const onChange = vi.fn(), onError = vi.fn();
  let snapshot: (() => string | null) | null = null;
  await act(async () => { root.render(<NotionEditor source={SOURCE} onChange={onChange} onError={onError} onSnapshotReady={read => { snapshot = read; }} {...props} />); });
  return { onChange, onError, snapshot: () => snapshot, editor: created[created.length - 1], frame: host.querySelector<HTMLElement>('.nb-editor')! };
}
const arm = (frame: HTMLElement) => act(async () => { frame.querySelector('.nb-doc')!.dispatchEvent(new Event('pointerdown', { bubbles: true })); });

describe('NotionEditor (props of VisualEditor)', () => {
  it('renders .nb-editor[data-theme] with the ProseMirror .nb-doc and an empty .nb-overlay', async () => {
    const { frame } = await mount({ theme: 'dark' });
    expect(frame.getAttribute('data-theme')).toBe('dark');
    const doc = frame.querySelector('.nb-doc')!;
    expect(doc.classList.contains('ProseMirror')).toBe(true);
    expect(doc.getAttribute('contenteditable')).toBe('true');
    expect(doc.getAttribute('aria-label')).toBe('문서 시각 편집');
    expect(frame.querySelector(':scope > .nb-overlay')!.childElementCount).toBe(0);
    expect(doc.querySelectorAll('.nb-block')).toHaveLength(3);
  });
  it('draws the page title above the document, outside the editable area, without changing the source', async () => {
    const { frame, onChange } = await mount({ title: '대본_v1_02' });
    const title = frame.querySelector(':scope > h1.nb-page-title')!;
    expect(title.textContent).toBe('대본_v1_02');
    expect(title.nextElementSibling?.classList.contains('nb-doc')).toBe(true);
    expect(frame.querySelector('.nb-doc')!.contains(title)).toBe(false);
    expect(frame.querySelector('.nb-doc')!.textContent).not.toContain('대본_v1_02');
    await act(async () => { await wait(200); });
    expect(onChange).not.toHaveBeenCalled();
  });
  it('draws no page title when none is given', async () => {
    const { frame } = await mount();
    expect(frame.querySelector('.nb-page-title')).toBeNull();
  });
  it('never writes startup normalization or selection-only updates back to source', async () => {
    const { onChange, snapshot, editor, frame } = await mount();
    expect(snapshot()!()).toBeNull(); // not armed yet
    await arm(frame);
    await act(async () => { editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 3))); });
    await act(async () => { await wait(200); });
    expect(onChange).not.toHaveBeenCalled();
    expect(snapshot()!()).toBe(SOURCE); // unchanged → exact original bytes
  });
  it('writes real user changes and restores the exact original bytes when edited back', async () => {
    const { onChange, editor, frame } = await mount();
    await arm(frame);
    const { view } = editor;
    await act(async () => { view.dispatch(view.state.tr.insertText('!', 4)); await wait(200); });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(editor.getMarkdown());
    expect(editor.getMarkdown()).toMatch(/^# 제목!\n\n/);
    await act(async () => { view.dispatch(view.state.tr.delete(4, 5)); await wait(200); });
    expect(onChange).toHaveBeenLastCalledWith(SOURCE);
  });
  it('provides the latest synchronous snapshot before the debounced change fires; unmount delivers it', async () => {
    const { onChange, snapshot, editor, frame } = await mount();
    await arm(frame);
    await act(async () => { editor.view.dispatch(editor.view.state.tr.insertText('X', 4)); });
    expect(snapshot()!()).toBe(editor.getMarkdown());
    expect(snapshot()!()).toContain('# 제목X');
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { root.unmount(); });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toContain('# 제목X');
    root = createRoot(host);
  });
  it('editable prop switches the view to read-only and back', async () => {
    const onChange = vi.fn();
    await act(async () => { root.render(<NotionEditor source="글" onChange={onChange} onError={vi.fn()} editable={false} />); });
    const doc = host.querySelector('.nb-doc')!;
    expect(doc.getAttribute('contenteditable')).toBe('false');
    await act(async () => { root.render(<NotionEditor source="글" onChange={onChange} onError={vi.fn()} editable />); });
    expect(doc.getAttribute('contenteditable')).toBe('true');
    expect(created).toHaveLength(1); // same editor, not remounted
  });
  it('reports headings (toggle headings and nested ones too) with unique ids on their blocks, and follows edits', async () => {
    const onHeadings = vi.fn();
    const { editor } = await mount({ source: '# 개요\n\n<toggle heading="h2">\n접는 제목\n\n<callout>\n### 개요\n</callout>\n</toggle>\n\n## \n\n문단\n', onHeadings });
    expect(onHeadings).toHaveBeenCalledTimes(1);
    expect(onHeadings).toHaveBeenLastCalledWith([{ id: '개요', text: '개요', level: 1 }, { id: '접는-제목', text: '접는 제목', level: 2 }, { id: '개요-2', text: '개요', level: 3 }]);
    for (const id of ['개요', '접는-제목', '개요-2']) expect(document.getElementById(id)?.classList.contains('nb-block')).toBe(true);
    await act(async () => { editor.view.dispatch(editor.view.state.tr.insertText('!', 4)); });
    expect(onHeadings).toHaveBeenLastCalledWith(expect.arrayContaining([{ id: '개요', text: '개요!', level: 1 }]));
    expect(document.getElementById('개요')?.textContent).toBe('개요!'); // "!" is not part of the slug
    await act(async () => { editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 3))); });
    expect(onHeadings).toHaveBeenCalledTimes(2); // selection only: no new report
  });
  it('read-only view: onReady after drawing, follows a new source without reporting a change', async () => {
    const onReady = vi.fn(), onChange = vi.fn(), onHeadings = vi.fn();
    const render = (source: string) => act(async () => { root.render(<NotionEditor source={source} editable={false} onChange={onChange} onError={vi.fn()} onReady={onReady} onHeadings={onHeadings} />); });
    await render('# 처음\n\n본문\n');
    expect(onReady).toHaveBeenCalledTimes(1);
    const doc = host.querySelector('.nb-doc')!;
    doc.dispatchEvent(new Event('pointerdown', { bubbles: true })); // a click while reading arms like VisualEditor
    await render('# 다른 창의 편집\n\n새 본문\n');
    expect(created).toHaveLength(1); // same view, new document
    expect(host.querySelector('.nb-doc')).toBe(doc);
    expect(doc.textContent).toBe('다른 창의 편집새 본문');
    expect(onReady).toHaveBeenCalledTimes(2);
    expect(onHeadings).toHaveBeenLastCalledWith([{ id: '다른-창의-편집', text: '다른 창의 편집', level: 1 }]);
    await act(async () => { await wait(200); });
    expect(onChange).not.toHaveBeenCalled();
  });
  it('editable view keeps its document when source echoes its own change', async () => {
    const onChange = vi.fn();
    await act(async () => { root.render(<NotionEditor source="글" onChange={onChange} onError={vi.fn()} />); });
    await act(async () => { root.render(<NotionEditor source={'﻿글\r\n편집\r\n'} onChange={onChange} onError={vi.fn()} />); });
    expect(host.querySelector('.nb-doc')!.textContent).toBe('글');
  });
  it('read-only link clicks: #anchor scrolls to the heading id, other links go to onLink; editing never intercepts', async () => {
    const onLink = vi.fn();
    const source = '# 제목 하나\n\n[다음 문서](../다음%20문서.md) [웹](https://example.com) [위로](#%EC%A0%9C%EB%AA%A9-%ED%95%98%EB%82%98)\n';
    await act(async () => { root.render(<NotionEditor source={source} editable={false} onChange={vi.fn()} onError={vi.fn()} onLink={onLink} />); });
    const click = (text: string) => {
      const anchor = Array.from(host.querySelectorAll('a')).find(a => a.textContent === text)!;
      let prevented = false;
      const record = (event: Event) => { prevented = event.defaultPrevented; event.preventDefault(); }; // jsdom cannot navigate
      window.addEventListener('click', record);
      anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      window.removeEventListener('click', record);
      return prevented;
    };
    const scroll = vi.fn();
    document.getElementById('제목-하나')!.scrollIntoView = scroll;
    expect(click('다음 문서')).toBe(true);
    expect(click('웹')).toBe(true);
    expect(onLink.mock.calls).toEqual([['../다음%20문서.md'], ['https://example.com']]);
    expect(click('위로')).toBe(true);
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(onLink).toHaveBeenCalledTimes(2);
    await act(async () => { root.render(<NotionEditor source={source} editable onChange={vi.fn()} onError={vi.fn()} onLink={onLink} />); });
    expect(click('웹')).toBe(false);
    expect(onLink).toHaveBeenCalledTimes(2);
  });
  it('wiki link atoms: reading follows them through onLink; editing never lets the browser follow them', async () => {
    const onLink = vi.fn();
    const source = '[[다른 문서]] 글\n';
    await act(async () => { root.render(<NotionEditor source={source} editable={false} onChange={vi.fn()} onError={vi.fn()} onLink={onLink} />); });
    const click = () => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      host.querySelector('a.nb-wiki-link')!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(click()).toBe(true);
    expect(onLink.mock.calls).toEqual([['%EB%8B%A4%EB%A5%B8%20%EB%AC%B8%EC%84%9C.md']]);
    await act(async () => { root.render(<NotionEditor source={source} editable onChange={vi.fn()} onError={vi.fn()} onLink={onLink} />); });
    expect(host.querySelector('a.nb-wiki-link')!.getAttribute('contenteditable')).toBe('false'); // an atom: the browser would follow it
    expect(click()).toBe(true);
    expect(onLink).toHaveBeenCalledTimes(1);
  });
  it('image file paste is refused with a notice (same as VisualEditor)', async () => {
    const { onError, frame } = await mount();
    const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    event.clipboardData = { files: [{ type: 'image/png' }] };
    await act(async () => { frame.querySelector('.nb-doc')!.dispatchEvent(event); });
    expect(onError).toHaveBeenCalledWith('이미지 파일 추가는 아직 지원하지 않습니다. 기존 내용은 그대로 유지했습니다.');
    expect(event.defaultPrevented).toBe(true);
  });
});
