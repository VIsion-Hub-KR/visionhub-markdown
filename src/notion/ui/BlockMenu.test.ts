import { EditorState, TextSelection } from '@milkdown/kit/prose/state';
import { EditorView } from '@milkdown/kit/prose/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findBlock, md, selected, stateOf } from '../commands/_testkit';
import { splitBlock } from '../commands';
import { serializeNotionMarkdown } from '../markdown';
import { BlockSelection } from '../commands/selection';
import { toNotionBlocksJson } from '../clipboard/notionJson';
import { numberingPlugin } from '../editor/numbering';
import { handleOwner } from './BlockHandle';
import { blockMenuModel, colorGroups, menuTargets, runMenuAction, searchEntries, submenuGroups, TURN_ENTRIES, wordInfo } from './BlockMenu';
import { clickSelection, marqueeSelection, rangeSelection } from './BlockSelectionLayer';
import { box } from './drag/geometry';

const labels = (state: EditorState, ...texts: string[]) => {
  const model = blockMenuModel(state.doc, texts.map(text => findBlock(state.doc, text).pos));
  return { title: model.title, groups: model.groups.map(group => group.entries.map(entry => entry.label)), info: model.info };
};

describe('block menu items (REA §3-2, 검수4 b06)', () => {
  it('text block: 텍스트 | 전환 ›, 색 › | 복제 ⌘D, 삭제 Del | word count', () => {
    const state = stateOf('D 번호 1');
    expect(labels(state, 'D 번호 1')).toEqual({ title: '텍스트', groups: [['전환', '색'], ['복제', '삭제']], info: '3개의 단어, 6자' });
    const model = blockMenuModel(state.doc, [0]);
    expect(model.groups[0].entries.map(entry => entry.submenu)).toEqual(['turn', 'color']);
    expect(model.groups[1].entries.map(entry => entry.hint)).toEqual(['⌘D', 'Del']);
  });
  it('type names: headings (toggle headings too) 제목N, lists, quote, callout (raw b06 heads)', () => {
    const state = stateOf('# 하나\n\n<toggle heading="h2">\n둘\n</toggle>\n\n- 글머리\n\n- [ ] 할 일\n\n> 인용\n\n<callout icon="💡">\n줄\n</callout>');
    expect(labels(state, '하나').title).toBe('제목1');
    expect(labels(state, '둘').title).toBe('제목2');
    expect(labels(state, '글머리').title).toBe('글머리 기호 목록');
    expect(labels(state, '할 일').title).toBe('할 일 목록');
    expect(labels(state, '인용').groups[0]).toEqual(['전환', '색', '인용 크기']);
    const calloutPos = 0 + state.doc.child(0).nodeSize + state.doc.child(1).nodeSize + state.doc.child(2).nodeSize + state.doc.child(3).nodeSize + state.doc.child(4).nodeSize;
    const callout = blockMenuModel(state.doc, [calloutPos]);
    expect(callout.title).toBe('콜아웃');
    expect(callout.groups[0].entries.map(entry => entry.label)).toEqual(['전환', '색', '아이콘 편집']); // H-12
  });
  it('목록 형식 only on the first item of a numbered or bulleted run (부록6D D11, M2)', () => {
    const state = stateOf('1. 첫째\n2. 둘째\n\n- 글머리 첫째\n- 글머리 둘째');
    expect(labels(state, '첫째').groups[0]).toEqual(['전환', '색', '목록 형식']);
    expect(labels(state, '둘째').groups[0]).toEqual(['전환', '색']);
    expect(labels(state, '글머리 첫째').groups[0]).toEqual(['전환', '색', '목록 형식']);
    expect(labels(state, '글머리 둘째').groups[0]).toEqual(['전환', '색']);
    expect(blockMenuModel(state.doc, [findBlock(state.doc, '글머리 첫째').pos]).groups[0].entries[2]).toMatchObject({ submenu: 'bulletFormat' });
  });
  it('글머리 목록 형식: 기본 · 속이 찬 원 · 속이 빈 원 · 정사각형, no check mark on either submenu ([측정 2026-12-02 메인 세션 M2, M3])', () => {
    const entries = submenuGroups('bulletFormat', null)[0].entries;
    expect(submenuGroups('bulletFormat', null)[0].label).toBe('목록 형식');
    expect(entries.map(entry => entry.label)).toEqual(['기본', '속이 찬 원', '속이 빈 원', '정사각형']);
    expect(entries.map(entry => entry.action)).toContainEqual({ type: 'bulletFormat', format: 'square' });
    const keys = [...entries, ...submenuGroups('listFormat', null)[0].entries].flatMap(entry => Object.keys(entry));
    expect(new Set(keys)).toEqual(new Set(['id', 'label', 'action'])); // M3: no svg, no aria-checked
  });
  it('equation: 전환 only, no word count; divider: 복제·삭제 only; code: no 색 (raw b06, 검수4, 부록6D D2)', () => {
    const state = stateOf('$$\nx\n$$\n\n---\n\n```js\nlet a\n```');
    const [equation, divider, code] = [0, state.doc.child(0).nodeSize, state.doc.child(0).nodeSize + state.doc.child(1).nodeSize];
    expect(blockMenuModel(state.doc, [equation])).toMatchObject({ title: '수학 공식 블록', info: null });
    expect(blockMenuModel(state.doc, [equation]).groups[0].entries.map(entry => entry.label)).toEqual(['전환']);
    expect(blockMenuModel(state.doc, [divider]).groups.map(group => group.entries.map(entry => entry.label))).toEqual([[], ['복제', '삭제']]);
    expect(blockMenuModel(state.doc, [code]).groups[0].entries.map(entry => entry.label)).toEqual(['전환']);
  });
  it('전환: 21 targets in Notion order without 페이지·페이지 위치·동기화 블록 (T-1)', () => {
    expect(TURN_ENTRIES.map(entry => entry.label)).toEqual([
      '텍스트', '제목1', '제목2', '제목3', '제목4', '글머리 기호 목록', '번호 매기기 목록', '할 일 목록', '토글 목록', '코드', '인용', '콜아웃',
      '수학 공식 블록', '토글 제목1', '토글 제목2', '토글 제목3', '토글 제목4', '2개의 열', '3개의 열', '4개의 열', '5개의 열',
    ]);
  });
  it('색: 최근 사용 (⌘⇧H) + 텍스트 색상 10 + 배경 색상 10 in Notion order (검수3 B8)', () => {
    const groups = colorGroups('yellow_bg');
    expect(groups.map(group => group.label)).toEqual(['최근 사용', '텍스트 색상', '배경 색상']);
    expect(groups[0].entries[0]).toMatchObject({ label: '노란색 배경', hint: '⌘⇧H', action: { type: 'color', value: 'yellow_bg' } });
    expect(groups[1].entries.map(entry => entry.label)).toEqual(['기본 텍스트', '회색 텍스트', '갈색 텍스트', '주황색 텍스트', '노란색 텍스트', '초록색 텍스트', '파란색 텍스트', '보라색 텍스트', '분홍색 텍스트', '빨간색 텍스트']);
    expect(groups[2].entries.map(entry => entry.action)).toContainEqual({ type: 'color', value: 'red_bg' });
    expect(groups[2].entries[0]).toMatchObject({ label: '기본 배경', action: { type: 'color', value: null } });
    expect(colorGroups(null).map(group => group.label)).toEqual(['텍스트 색상', '배경 색상']);
    expect(submenuGroups('listFormat', null)[0].entries.map(entry => entry.label)).toEqual(['기본', '숫자', '글자', '로마 숫자']);
    expect(submenuGroups('quoteSize', null)[0].entries.map(entry => entry.label)).toEqual(['기본', '크게']);
  });
  it('search box filters actions, 전환 targets and colors', () => {
    const model = blockMenuModel(stateOf('글').doc, [0]);
    expect(searchEntries(model, '복제').map(entry => entry.label)).toEqual(['복제']);
    expect(searchEntries(model, '제목').map(entry => entry.label)).toEqual(['제목1', '제목2', '제목3', '제목4', '토글 제목1', '토글 제목2', '토글 제목3', '토글 제목4']);
    expect(searchEntries(model, '빨간').map(entry => entry.label)).toEqual(['빨간색 텍스트', '빨간색 배경']);
    expect(searchEntries(model, 'delete').map(entry => entry.label)).toEqual(['삭제']);
    expect(searchEntries(model, 'zzz')).toEqual([]);
  });
  it('word count spans the block and its children; spaces count as characters', () => {
    expect(wordInfo([stateOf('- 하나 둘\n  - 셋').doc.child(0)])).toBe('3개의 단어, 5자'); // "하나 둘" 4 + "셋" 1
  });
});

describe('block menu actions (T-13, K-7, D-8)', () => {
  let view: EditorView;
  const mount = (state: EditorState) => { view = new EditorView(document.body.appendChild(document.createElement('div')), { state }); return view; };
  beforeEach(() => localStorage.clear());
  afterEach(() => { view?.destroy(); });

  it('전환 from the block menu: the result is block-selected, no caret (T-13)', () => {
    const v = mount(stateOf('글‸자'));
    expect(runMenuAction(v, [0], { type: 'turn', target: { type: 'heading', level: 2 } })).toBe(true);
    expect(md(v.state)).toBe('## 글자');
    expect(selected(v.state)).toEqual(['글자']);
  });
  it('전환 → 콜아웃 uses the saved callout defaults (D-7~D-10), first default 💡', () => {
    localStorage.setItem('nb-callout-icon', '🔥');
    const v = mount(stateOf('글'));
    v.dispatch(v.state.tr.setSelection(BlockSelection.create(v.state.doc, [0])));
    runMenuAction(v, [0], { type: 'turn', target: { type: 'callout' } });
    expect(md(v.state)).toBe('<callout icon="🔥">\n글\n</callout>');
  });
  it('색 sets the block color, remembers it as recent; a callout color becomes the new-callout default (D-8)', () => {
    const v = mount(stateOf('글\n\n<callout icon="💡">\n줄\n</callout>'));
    runMenuAction(v, [0], { type: 'color', value: 'red_bg' });
    expect(v.state.doc.child(0).firstChild!.attrs.color).toBe('red_bg');
    expect(JSON.parse(localStorage.getItem('nb-recent-colors')!)).toEqual(['red_bg']);
    expect(localStorage.getItem('nb-callout-color')).toBeNull();
    const calloutPos = v.state.doc.child(0).nodeSize;
    runMenuAction(v, [calloutPos], { type: 'color', value: 'blue_bg' });
    expect(md(v.state)).toContain('<callout icon="💡" color="blue_bg">');
    expect(localStorage.getItem('nb-callout-color')).toBe('blue_bg');
  });
  it('복제 selects the copy (K-7); 삭제 removes the block with its children', () => {
    const v = mount(stateOf('가\n\n- 나\n  - 자식\n\n다'));
    const pos = findBlock(v.state.doc, '나').pos;
    v.dispatch(v.state.tr.setSelection(BlockSelection.create(v.state.doc, [pos])));
    runMenuAction(v, [pos], { type: 'duplicate' });
    expect(md(v.state)).toBe('가\n\n- 나\n  - 자식\n- 나\n  - 자식\n\n다');
    expect(selected(v.state)).toEqual(['나']);
    const copy = (v.state.selection as BlockSelection).positions[0];
    runMenuAction(v, [copy], { type: 'delete' });
    expect(md(v.state)).toBe('가\n\n- 나\n  - 자식‸\n\n다'); // caret at the end of the block above (W4a)
  });
  it('목록 형식 and 인용 크기 set the attribute; ⌘/ targets the caret block (K-8)', () => {
    const v = mount(stateOf('1. 하나\n2. 둘\n\n> 인‸용'));
    runMenuAction(v, [0], { type: 'listFormat', format: 'a' });
    expect(v.state.doc.child(0).firstChild!.attrs.format).toBe('a');
    const quote = findBlock(v.state.doc, '인용').pos;
    expect(menuTargets(v)).toEqual([quote]);
    runMenuAction(v, [quote], { type: 'quoteSize', size: 'large' });
    expect(findBlock(v.state.doc, '인용').node.firstChild!.attrs.size).toBe('large');
    expect(v.state.selection).toBeInstanceOf(TextSelection);
  });
});

describe('글머리 목록 형식 action and glyph (부록6D D11, [측정 2026-12-02 메인 세션 M2, M3])', () => {
  let view: EditorView;
  // With the numbering plugin: the shown glyph is the data-bullet decoration (own format ?? the run's first item format).
  const mount = (state: EditorState) => {
    view = new EditorView(document.body.appendChild(document.createElement('div')), { state: state.reconfigure({ plugins: [...state.plugins, numberingPlugin()] }) });
    return view;
  };
  afterEach(() => { view?.destroy(); });
  // [text, stored format (data-format), shown glyph (data-bullet)]
  const formats = (v: EditorView) => Array.from(v.dom.querySelectorAll('.nb-bulleted')).map(el => [el.textContent, el.getAttribute('data-format'), el.getAttribute('data-bullet')]);

  it('속이 빈 원 is stored on the target item only; the run shows it; children and the next run keep 기본 (M3)', () => {
    const v = mount(stateOf('- 하나\n  - 자식\n- 둘\n\n문단\n\n- 다른 목록'));
    const first = findBlock(v.state.doc, '하나').pos;
    expect(runMenuAction(v, [first], { type: 'bulletFormat', format: 'circle' })).toBe(true);
    expect(formats(v)).toEqual([['하나', 'circle', 'circle'], ['자식', null, null], ['둘', null, 'circle'], ['다른 목록', null, null]]);
    expect(serializeNotionMarkdown(v.state.doc)).toBe('- 하나\n  - 자식\n- 둘\n\n문단\n\n- 다른 목록\n'); // Markdown v2 does not store it (M2)
  });
  it('Enter at the end of the formatted first item: the new item has no format and shows ▪; 기본 clears the run (M3 rule 5)', () => {
    const v = mount(stateOf('- 하나‸\n- 둘'));
    runMenuAction(v, [0], { type: 'bulletFormat', format: 'square' });
    expect(formats(v)).toEqual([['하나', 'square', 'square'], ['둘', null, 'square']]);
    splitBlock(v.state, tr => v.dispatch(tr));
    expect(formats(v)).toEqual([['하나', 'square', 'square'], ['', null, 'square'], ['둘', null, 'square']]);
    runMenuAction(v, [0], { type: 'bulletFormat', format: null });
    expect(formats(v)).toEqual([['하나', null, null], ['', null, null], ['둘', null, null]]);
  });
  it('copy JSON: only the first item carries bullet_list_format after 정사각형 on the first item (M3 rule 7)', () => {
    const v = mount(stateOf('- 하나\n- 둘\n- 셋'));
    runMenuAction(v, [0], { type: 'bulletFormat', format: 'square' });
    const json = JSON.parse(toNotionBlocksJson(v.state.doc));
    const formatOf = (index: number) => json.blocks[index].blockSubtree.block[json.blocks[index].blockId].value.format;
    expect([0, 1, 2].map(formatOf)).toEqual([{ bullet_list_format: 'square' }, undefined, undefined]);
  });
  it('번호 목록 형식 is stored on the target item only too: 글자 → a. b. c. (M3)', () => {
    const v = mount(stateOf('1. 하나\n2. 둘\n3. 셋'));
    runMenuAction(v, [0], { type: 'listFormat', format: 'a' });
    expect([0, 1, 2].map(i => v.state.doc.child(i).firstChild!.attrs.format)).toEqual(['a', null, null]);
    expect(Array.from(v.dom.querySelectorAll('.nb-numbered')).map(el => el.getAttribute('data-number'))).toEqual(['a.', 'b.', 'c.']);
  });
});

describe('handle owner and block selection (H-5, H-6, 부록6C §4-2)', () => {
  it('a callout first line shows the callout handle; other lines their own; quote children use −47; columns none', () => {
    const state = stateOf('<callout icon="💡">\n첫 줄\n\n둘째 줄\n</callout>\n\n<quote>\n인용\n\n자식\n</quote>\n\n<columns>\n<column>\n왼\n</column>\n<column>\n오\n</column>\n</columns>');
    expect(handleOwner(state.doc, findBlock(state.doc, '첫 줄').pos)).toEqual({ pos: 0, quoteChild: false });
    expect(handleOwner(state.doc, findBlock(state.doc, '둘째 줄').pos)).toEqual({ pos: findBlock(state.doc, '둘째 줄').pos, quoteChild: false });
    expect(handleOwner(state.doc, findBlock(state.doc, '자식').pos)!.quoteChild).toBe(true);
    expect(handleOwner(state.doc, findBlock(state.doc, '인용').pos)!.quoteChild).toBe(false);
    let columnPos = -1;
    state.doc.descendants((node, pos) => { if (columnPos < 0 && node.type.name === 'block' && node.firstChild!.type.name === 'column') columnPos = pos; return true; });
    expect(handleOwner(state.doc, columnPos)).toBeNull();
  });
  it('caret + Shift+click in another block selects every block between; same block stays text selection', () => {
    const state = stateOf('가‸\n\n나\n\n- 다\n  - 라\n\n마');
    const next = clickSelection(state, findBlock(state.doc, '라').pos, false)!;
    expect(selected(state.apply(state.tr.setSelection(next)))).toEqual(['가', '나', '다']);
    expect(clickSelection(state, findBlock(state.doc, '가').pos, false)).toBeNull();
  });
  it('blocks + Shift+click: range from the anchor; ⌘⇧+click adds and removes single blocks', () => {
    let state = stateOf('가\n\n나\n\n다\n\n라');
    state = state.apply(state.tr.setSelection(BlockSelection.create(state.doc, [findBlock(state.doc, '나').pos])));
    expect(selected(state.apply(state.tr.setSelection(clickSelection(state, findBlock(state.doc, '라').pos, false)!)))).toEqual(['나', '다', '라']);
    const added = state.apply(state.tr.setSelection(clickSelection(state, findBlock(state.doc, '라').pos, true)!));
    expect(selected(added)).toEqual(['나', '라']);
    expect(selected(added.apply(added.tr.setSelection(clickSelection(added, findBlock(added.doc, '나').pos, true)!)))).toEqual(['라']);
    const caret = stateOf('가‸\n\n나\n\n다');
    expect(selected(caret.apply(caret.tr.setSelection(clickSelection(caret, findBlock(caret.doc, '다').pos, true)!)))).toEqual(['가', '다']);
  });
  it('marquee: rows meeting the box are selected, a parent row wins over its children', () => {
    const state = stateOf('가\n\n- 나\n  - 다\n\n라');
    const ref = (text: string) => findBlock(state.doc, text);
    // Outside columns the layer widens rows to the whole page, so a box drawn only in the margin still selects.
    const wide = (top: number, height: number) => box(-1e6, top, 2e6, height);
    const rows = [
      { ref: ref('가'), row: wide(0, 40) }, { ref: ref('나'), row: wide(40, 30) }, { ref: ref('다'), row: wide(70, 30) }, { ref: ref('라'), row: wide(100, 40) },
    ];
    const pick = (area: ReturnType<typeof box>) => { const s = marqueeSelection(state.doc, rows, area); return s ? selected(state.apply(state.tr.setSelection(s))) : []; };
    expect(pick(box(-50, 10, 60, 50))).toEqual(['가', '나']);
    expect(pick(box(-50, 75, 60, 10))).toEqual(['다']);
    expect(pick(box(-50, 200, 60, 10))).toEqual([]);
    expect(rangeSelection(state.doc, ref('라').pos, ref('가').pos)!.positions).toHaveLength(3);
  });
});
