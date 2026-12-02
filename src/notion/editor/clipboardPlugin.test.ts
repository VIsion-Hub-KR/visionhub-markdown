import { TextSelection } from '@milkdown/kit/prose/state';
import { EditorView } from '@milkdown/kit/prose/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const bus = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: bus.invoke }));
import { NOTION_BLOCKS_TYPE, NOTION_TEXT_TYPE } from '../clipboard/notionJson';
import { BlockSelection } from '../commands';
import { blockSelect, md, selected, stateOf } from '../commands/_testkit';
import { copyFlavors, notionClipboardPlugin, type NotionClipboardOptions } from './clipboardPlugin';

// Copy/cut/paste wiring with synthetic clipboard events (the system clipboard is never touched). REA 부록7, 추가측정 §3-7.

const views: EditorView[] = [];
afterEach(() => {
  views.splice(0).forEach(view => view.destroy());
  document.body.replaceChildren();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.clearAllMocks();
});

function setup(markdown: string, options: NotionClipboardOptions = {}, editable = true) {
  const base = stateOf(markdown);
  const state = base.reconfigure({ plugins: [notionClipboardPlugin(options), ...base.plugins] });
  const view = new EditorView(document.body.appendChild(document.createElement('div')), { state, editable: () => editable });
  views.push(view);
  return view;
}

/** Fake ClipboardEvent: a plain Event with a DataTransfer-like `clipboardData`. */
function fire(view: EditorView, type: 'copy' | 'cut' | 'paste', initial: Record<string, string> = {}) {
  const store: Record<string, string> = { ...initial };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: (kind: string) => store[kind] ?? '', setData: (kind: string, value: string) => { store[kind] = value; } } });
  view.dom.dispatchEvent(event);
  return { event, store };
}

const select = (view: EditorView, text: string, from: number, to: number) => {
  let start = -1;
  view.state.doc.descendants((node, pos) => { if (start < 0 && node.isTextblock && node.textContent === text) start = pos + 1; return start < 0; });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start + from, start + to)));
};

describe('paste event', () => {
  it('text/plain Markdown → blocks, default prevented, pasted blocks selected (P-6)', () => {
    const view = setup('<callout icon="💡">\n첫 줄\n\n‸\n</callout>');
    const { event } = fire(view, 'paste', { 'text/plain': '하나\n\n- 둘' });
    expect(event.defaultPrevented).toBe(true);
    expect(md(view.state)).toBe('<callout icon="💡">\n첫 줄\n\n하나\n\n- 둘\n</callout>');
    expect(selected(view.state)).toEqual(['하나', '둘']);
  });
  it("Notion's custom type wins over text/plain and text/html", () => {
    const view = setup('‸');
    const json = JSON.stringify({ blocks: [{ blockId: 'a', blockSubtree: { __version__: 3, block: { a: { value: { id: 'a', type: 'quote', properties: { title: [['인용']] }, format: { block_color: 'red' } } } } } }] });
    fire(view, 'paste', { 'text/plain': '> 인용', 'text/html': '<blockquote>인용</blockquote>', [NOTION_BLOCKS_TYPE]: json });
    expect(md(view.state)).toBe('<quote color="red">\n인용\n</quote>');
  });
  it('one line joins the caret line and keeps the caret after it', () => {
    const view = setup('앞‸뒤');
    fire(view, 'paste', { 'text/plain': '# 글' });
    expect(md(view.state)).toBe('앞# 글‸뒤');
  });
  it('read-only: nothing happens', () => {
    const view = setup('글‸', {}, false);
    const { event } = fire(view, 'paste', { 'text/plain': '하나\n\n둘' });
    expect(event.defaultPrevented).toBe(false);
    expect(md(view.state)).toBe('글‸');
  });
});

describe('copy and cut events', () => {
  it('block selection: Notion JSON + standard Markdown + HTML (A 방식)', () => {
    const view = setup('<callout icon="📌" color="blue_bg">\n본문\n</callout>\n\n> 인용\n\n끝');
    view.dispatch(view.state.tr.setSelection(BlockSelection.create(view.state.doc, [0, view.state.doc.child(0).nodeSize])));
    const { event, store } = fire(view, 'copy');
    expect(event.defaultPrevented).toBe(true);
    expect(store['text/plain']).toBe('📌 본문\n\n> 인용');
    expect(store['text/html']).toBe('<aside><p>📌 본문</p></aside><blockquote><p>인용</p></blockquote>');
    const json = JSON.parse(store[NOTION_BLOCKS_TYPE]);
    expect(json.blocks.map((entry: { blockId: string; blockSubtree: { block: Record<string, { value: { type: string } }> } }) => entry.blockSubtree.block[entry.blockId].value.type)).toEqual(['callout', 'quote']);
  });
  it('a range inside one line: text JSON + plain text without Markdown + inline HTML, no block JSON [측정 2026-12-02 메인 세션 M7]', () => {
    const view = setup('가 <b>굵게</b> 나');
    select(view, '가 굵게 나', 2, 4);
    const { store } = fire(view, 'copy');
    expect(store).toEqual({
      'text/plain': '굵게', 'text/html': '<strong>굵게</strong>',
      [NOTION_TEXT_TYPE]: '{"blockType":"text","editing":[["가 "],["굵게",[["b"]]],[" 나"]],"selection":{"startIndex":2,"endIndex":4},"action":"copy"}',
    });
  });
  it('a range across blocks: whole blocks with the range text', () => {
    const view = setup('첫 문단\n\n- 둘째 목록');
    const state = view.state;
    const end = state.doc.child(0).nodeSize + 2 + 2; // after "둘째"
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 2 + 2, end)));
    const { store } = fire(view, 'copy');
    expect(store['text/plain']).toBe('문단\n\n- 둘째');
    expect(JSON.parse(store[NOTION_BLOCKS_TYPE]).blocks).toHaveLength(2);
  });
  it('code: the plain text only', () => {
    const view = setup('```js\nlet a = "<b>";\n```');
    select(view, 'let a = "<b>";', 0, 14);
    expect(copyFlavors(view.state)).toEqual({ plain: 'let a = "<b>";', html: '', notionJson: null, notionText: null });
  });
  it('a caret copies nothing (browser default)', () => {
    const view = setup('글‸');
    expect(fire(view, 'copy').event.defaultPrevented).toBe(false);
  });
  it('cut writes, then deletes the range / the selected blocks', () => {
    const view = setup('가나다');
    select(view, '가나다', 1, 2);
    expect(fire(view, 'cut').store['text/plain']).toBe('나');
    expect(md(view.state)).toBe('가‸다');
    const blocks = setup('하나\n\n둘\n\n셋');
    blocks.updateState(blockSelect(blocks.state, '둘'));
    expect(fire(blocks, 'cut').store['text/plain']).toBe('둘');
    expect(md(blocks.state)).toBe('하나‸\n\n셋');
  });
  it('copy → paste inside the app keeps every block through the Notion JSON', () => {
    const source = '<callout icon="💡" color="gray_bg">\n콜아웃\n\n- 목록\n</callout>\n\n<toggle>\n토글\n\n자식\n</toggle>\n\n<quote color="red">\n인용\n</quote>';
    const from = setup(source);
    from.dispatch(from.state.tr.setSelection(BlockSelection.create(from.state.doc, [0, from.state.doc.child(0).nodeSize, from.state.doc.child(0).nodeSize + from.state.doc.child(1).nodeSize])));
    const { store } = fire(from, 'copy');
    const to = setup('‸');
    fire(to, 'paste', store);
    expect(md(to.state)).toBe(source);
  });
});

// A range copied inside one line: Notion's text JSON. [측정 2026-12-02 메인 세션 M7] (scratchpad g_main/m17.json, m18.json)
describe('partial line copy and paste (text/_notion-text-production)', () => {
  const ID = '0123456789abcdef0123456789abcdef', UUID = '01234567-89ab-cdef-0123-456789abcdef';
  const PAGE = `<mention url="https://app.notion.com/p/${ID}">REA-DP 데스크톱 붙여넣기</mention>`;
  const LINE = `LSE-p 앞 <b>굵게</b> <span color="red">빨강</span> <date start="2026-12-01" /> ${PAGE} 뒤`;
  const NOW = new Date(2026, 11, 2, 12); // 2026-12-01 = 어제
  // m17 text JSON, page ids made up; the app leaves out the workspace id of the page token (as in its blocks JSON).
  const M17 = `{"blockType":"text","editing":[["LSE-p 앞 "],["굵게",[["b"]]],[" "],["빨강",[["h","red"]]],[" "],["‣",[["d",{"type":"date","start_date":"2026-12-01","date_format":"relative"}]]],[" "],["‣",[["p","${UUID}"]]],[" 뒤"]],"selection":{"startIndex":6,"endIndex":18},"action":"copy"}`;
  /** Select [from, to) of the first text line (offsets count an atom as 1). */
  const range = (view: EditorView, from: number, to: number) => {
    let start = -1;
    view.state.doc.descendants((node, pos) => { if (start < 0 && node.isTextblock) start = pos + 1; return start < 0; });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start + from, start + to)));
  };

  it('copy reproduces the measured example: whole-line segments, indices 6..18, plain "@어제 @제목", no blocks JSON', () => {
    const view = setup(LINE);
    range(view, 6, 18); // "앞" … the space before "뒤"
    const data = copyFlavors(view.state, NOW)!;
    expect(data.notionText).toBe(M17);
    expect(data.plain).toBe('앞 굵게 빨강 @어제 @REA-DP 데스크톱 붙여넣기 ');
    expect(data.html).toBe(`앞 <strong>굵게</strong> 빨강 @어제 <a href="https://app.notion.com/p/${ID}">REA-DP 데스크톱 붙여넣기</a> `); // partial: date as "@어제" (M7)
    expect(data.notionJson).toBeNull();
  });
  it('plain text writes an inline equation as $TeX$, like Notion ([측정 2026-12-02 메인 세션 M12]: "앞 $a+b$ 뒤")', () => {
    const view = setup('LSE-ie 앞 $a+b$ 뒤');
    range(view, 7, 12); // "앞", " ", the equation, " ", "뒤"
    expect(copyFlavors(view.state, NOW)!.plain).toBe('앞 $a+b$ 뒤');
    expect(copyFlavors(view.state, NOW)!.html).toBe('앞 <span>a+b</span> 뒤'); // partial HTML: TeX in a span (M12)
  });
  it('indices count the joined segment text, not editor positions: a person mention is "@이름", an equation "⁍"', () => {
    const view = setup('<mention url="user://1">담당자</mention> 가<b>나</b> $x^2$ 다<br />끝');
    range(view, 3, 6); // "나", " ", the equation
    const data = copyFlavors(view.state, NOW)!;
    const json = JSON.parse(data.notionText!);
    expect(json.editing).toEqual([['@담당자 가'], ['나', [['b']]], [' '], ['⁍', [['e', 'x^2']]], [' 다\n끝']]);
    expect(json.selection).toEqual({ startIndex: 6, endIndex: 9 });
    expect(json.editing.map((run: [string]) => run[0]).join('').slice(6, 9)).toBe('나 ⁍');
    expect(data.plain).toBe('나 $x^2$'); // equation = $TeX$ [측정 2026-12-02 메인 세션 M12]
    range(view, 0, 1);
    expect(copyFlavors(view.state, NOW)!.plain).toBe('@담당자');
  });
  it('blockType = the Notion type of the line (same mapping as the blocks JSON)', () => {
    const typeOf = (markdown: string) => { const view = setup(markdown); range(view, 0, 1); return JSON.parse(copyFlavors(view.state)!.notionText!).blockType; };
    expect(typeOf('## 제목')).toBe('sub_header');
    expect(typeOf('#### 제목')).toBe('header_4');
    expect(typeOf('- 목록')).toBe('bulleted_list');
    expect(typeOf('1. 번호')).toBe('numbered_list');
    expect(typeOf('- [ ] 할 일')).toBe('to_do');
    expect(typeOf('> 인용')).toBe('quote');
    expect(typeOf('<toggle>\n토글\n</toggle>')).toBe('toggle');
    expect(typeOf('<callout icon="💡">\n줄\n</callout>')).toBe('text'); // a callout line is a text child
  });
  it('paste of the measured m18 JSON (selection 2..9) joins the caret line with bold, red and the date mention', () => {
    const view = setup('LSE-p2 붙일 곳‸');
    const json = JSON.stringify({ blockType: 'text', editing: [['X '], ['굵게', [['b']]], [' '], ['빨강', [['h', 'red']]], [' '], ['‣', [['d', { type: 'date', start_date: '2026-12-01', date_format: 'relative' }]]], [' 끝']], selection: { startIndex: 2, endIndex: 9 }, action: 'copy' });
    const { event } = fire(view, 'paste', { [NOTION_TEXT_TYPE]: json, 'text/plain': '굵게 빨강 @어제' });
    expect(event.defaultPrevented).toBe(true);
    expect(md(view.state)).toBe('LSE-p2 붙일 곳<b>굵게</b> <span color="red">빨강</span> <date start="2026-12-01" />‸');
  });
  it('copy → paste inside the app keeps formats and mentions (page title from the HTML flavor)', () => {
    const from = setup(LINE);
    range(from, 6, 18);
    const { store } = fire(from, 'copy');
    const to = setup('앞‸뒤');
    fire(to, 'paste', store);
    expect(md(to.state)).toBe(`앞앞 <b>굵게</b> <span color="red">빨강</span> <date start="2026-12-01" /> ${PAGE} ‸뒤`);
  });
  it('a selected range is replaced; the blocks JSON still wins over the text JSON', () => {
    const view = setup('가나다');
    select(view, '가나다', 1, 2);
    fire(view, 'paste', { [NOTION_TEXT_TYPE]: '{"editing":[["a"],["b",[["i"]]]],"selection":{"startIndex":0,"endIndex":2}}' });
    expect(md(view.state)).toBe('가a<i>b</i>‸다');
    const blocks = JSON.stringify({ blocks: [{ blockId: 'a', blockSubtree: { __version__: 3, block: { a: { value: { id: 'a', type: 'quote', properties: { title: [['인용']] } } } } } }] });
    const other = setup('‸');
    fire(other, 'paste', { [NOTION_BLOCKS_TYPE]: blocks, [NOTION_TEXT_TYPE]: '{"editing":[["글"]],"selection":{"startIndex":0,"endIndex":1}}', 'text/plain': '글' });
    expect(md(other.state)).toBe('> 인용');
  });
  it('code: copy writes the text only; a text JSON pasted into code is the plain text', () => {
    const view = setup('```js\nlet a = 1;\n```');
    select(view, 'let a = 1;', 4, 5);
    expect(fire(view, 'copy').store).toEqual({ 'text/plain': 'a' });
    select(view, 'let a = 1;', 10, 10);
    fire(view, 'paste', { [NOTION_TEXT_TYPE]: '{"editing":[["굵게",[["b"]]]],"selection":{"startIndex":0,"endIndex":2}}', 'text/plain': '굵게' });
    expect(md(view.state)).toBe('```js\nlet a = 1;굵게‸\n```');
  });
});

describe('in the app (Tauri)', () => {
  beforeEach(() => { Object.assign(window, { __TAURI_INTERNALS__: {} }); });

  it('paste reads the macOS pasteboard (Notion data WKWebView hides)', async () => {
    bus.invoke.mockResolvedValue({ plain: '> x', html: null, notionJson: JSON.stringify({ blocks: [{ blockId: 'a', blockSubtree: { block: { a: { value: { id: 'a', type: 'callout', format: { page_icon: '🧪' }, content: ['b'] } }, b: { value: { id: 'b', type: 'text', properties: { title: [['안']] } } } } } }] }) });
    const view = setup('‸');
    const { event } = fire(view, 'paste', { 'text/plain': '이벤트 글' });
    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(md(view.state)).toBe('<callout icon="🧪">\n안\n</callout>'));
    expect(bus.invoke).toHaveBeenCalledWith('clipboard_read_rich');
  });
  it('paste reads the text JSON from the macOS pasteboard; a range copy writes it natively', async () => {
    bus.invoke.mockResolvedValue({ plain: '굵게', html: null, notionJson: null, notionText: '{"blockType":"text","editing":[["앞 "],["굵게",[["b"]]]],"selection":{"startIndex":2,"endIndex":4},"action":"copy"}' });
    const view = setup('‸');
    fire(view, 'paste', { 'text/plain': '이벤트 글' });
    await vi.waitFor(() => expect(md(view.state)).toBe('<b>굵게</b>‸'));
    bus.invoke.mockResolvedValue(undefined);
    select(view, '굵게', 0, 2);
    fire(view, 'copy');
    // The copy-event path writes natively after WebKit commits the event data (60 ms).
    await vi.waitFor(() => expect(bus.invoke).toHaveBeenLastCalledWith('clipboard_write_rich', {
      plain: '굵게', html: '<strong>굵게</strong>', notionJson: '',
      notionText: '{"blockType":"text","editing":[["굵게",[["b"]]]],"selection":{"startIndex":0,"endIndex":2},"action":"copy"}',
    }));
  });
  it('a failed native read reports and pastes the event text', async () => {
    bus.invoke.mockRejectedValue(new Error('no pasteboard'));
    const onError = vi.fn();
    const view = setup('‸', { onError });
    fire(view, 'paste', { 'text/plain': '하나\n\n둘' });
    await vi.waitFor(() => expect(md(view.state)).toBe('하나\n\n둘'));
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('no pasteboard'));
  });
  it('⌘C / ⌘X on a block selection write natively (WebKit fires no copy event for it)', async () => {
    bus.invoke.mockResolvedValue(undefined);
    const view = setup('하나\n\n둘');
    view.updateState(blockSelect(view.state, '둘'));
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', metaKey: true, bubbles: true, cancelable: true }));
    expect(bus.invoke).toHaveBeenCalledWith('clipboard_write_rich', expect.objectContaining({ plain: '둘' }));
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', metaKey: true, bubbles: true, cancelable: true }));
    expect(md(view.state)).toBe('하나‸');
  });
  it('⌘C on a text range writes natively with the Notion text JSON and stops the browser copy (WebKit race)', async () => {
    bus.invoke.mockResolvedValue(undefined);
    const view = setup('앞 <b>굵게</b> 뒤');
    const text = view.state.doc.textContent;
    const start = text.indexOf('굵게');
    let from = -1;
    view.state.doc.descendants((node, pos) => { if (from < 0 && node.isText && node.text!.includes('굵게')) from = pos + node.text!.indexOf('굵게'); });
    expect(start).toBeGreaterThan(-1);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + 2)));
    const down = new KeyboardEvent('keydown', { key: 'c', metaKey: true, bubbles: true, cancelable: true });
    view.dom.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(bus.invoke).toHaveBeenCalledWith('clipboard_write_rich', expect.objectContaining({ plain: '굵게', notionText: expect.stringContaining('"selection"') }));
  });
});
