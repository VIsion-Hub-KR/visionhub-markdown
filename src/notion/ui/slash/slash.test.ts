import { undo } from '@milkdown/kit/prose/history';
import { EditorState, TextSelection, type Transaction } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { md, selected, stateOf } from '../../commands/_testkit';
import { BlockSelection, NoCaretSelection } from '../../commands/selection';
import { blockAround } from '../../commands/structure';
import { runSlashItem, slashItemTransaction } from './execute';
import { filterSlashItems, matchClass, searchKey, shouldAutoClose, slashItemById, slashModel, stepIndex, TURN_INTO_ITEMS, type SlashItem } from './items';
import { SLASH_LEFT_FROM_CARET, slashPlacement, slashMaxHeight } from './placement';
import { handleSlashKey, openSlashMenuAt, PLUS_PLACEHOLDER, plusOpensMenu, SLASH_HINT, slashAllowedAfter, slashMenuPlugin } from './plugin';
import { openState, slashKey } from './state';

const labels = (items: SlashItem[]) => items.map(item => (item.group === 'turn' ? `${item.label} · 전환` : item.label));
const item = (id: string) => slashItemById(id)!;

/** Editor state with the `/` plugin (after the keymap, as installSlashMenu adds it). "‸" = caret. */
function slashState(markdown: string): EditorState {
  const state = stateOf(markdown);
  return state.reconfigure({ plugins: [...state.plugins, slashMenuPlugin()] });
}
/** Type text one character at a time at the caret (what the DOM observer dispatches). */
function type(state: EditorState, text: string): EditorState {
  for (const char of text) state = state.apply(state.tr.insertText(char));
  return state;
}
const backspace = (state: EditorState) => state.apply(state.tr.delete(state.selection.from - 1, state.selection.from));

/** Minimal view for key handling and item runs. */
function fakeView(state: EditorState, focused = true) {
  const view = {
    state, editable: true, dom: null,
    dispatch(tr: Transaction) { view.state = view.state.apply(tr); },
    focus() {}, hasFocus: () => focused, nodeDOM: () => null,
  };
  return view as unknown as EditorView;
}
function key(view: EditorView, name: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key: name, cancelable: true, ...init });
  return { handled: handleSlashKey(view, event), prevented: event.defaultPrevented };
}
/** Type "/query" then run the item through the menu. */
function run(markdown: string, typed: string, id: string): EditorState {
  const state = type(slashState(markdown), typed);
  expect(openState(state)).not.toBeNull();
  const tr = slashItemTransaction(state, item(id))!;
  return state.apply(tr);
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('catalog and filter (추가측정 §3-4 S-1~S-3, raw g4/s02)', () => {
  it('S-3 group order (supported groups only); 전환 = 21 of Notion 24, same order as T-1', () => {
    expect(slashModel('').sections.map(section => section.label)).toEqual(['기본 블록', '미디어', '고급 블록', '인라인', '전환', '작업', '텍스트 색상', '배경 색상']);
    expect(TURN_INTO_ITEMS.map(entry => entry.label)).toEqual([
      '텍스트', '제목1', '제목2', '제목3', '제목4', '글머리 기호 목록', '번호 매기기 목록', '할 일 목록', '토글 목록', '코드', '인용', '콜아웃',
      '수학 공식 블록', '토글 제목1', '토글 제목2', '토글 제목3', '토글 제목4', '2개의 열', '3개의 열', '4개의 열', '5개의 열',
    ]);
  });
  it('기본 블록 order and Markdown hints as measured (t2a seq)', () => {
    const basic = slashModel('').sections[0].items;
    expect(basic.map(entry => [entry.label, entry.hint ?? ''])).toEqual([
      ['텍스트', ''], ['제목1', '#'], ['제목2', '##'], ['제목3', '###'], ['제목4', '####'], ['글머리 기호 목록', '-'], ['번호 매기기 목록', '1.'],
      ['할 일 목록', '[]'], ['토글 목록', '>'], ['콜아웃', ''], ['인용', '"'], ['표', ''], ['구분선', '---'],
    ]);
    expect(slashModel('').sections[2].items.slice(2, 5).map(entry => entry.hint)).toEqual(['# >', '## >', '### >']);
  });
  it('S-1/S-2: 전환 items show only their names in the group and mix into filtered results only', () => {
    const empty = slashModel('');
    expect(empty.filtered).toBe(false);
    expect(empty.sections.find(section => section.id === 'turn')!.items).toHaveLength(21);
    expect(labels(filterSlashItems('콜아웃'))).toEqual(['콜아웃', '콜아웃 · 전환']);
    expect(labels(filterSlashItems('할'))).toEqual(['할 일 목록', '할 일 목록 · 전환']);
    expect(labels(filterSlashItems('2개'))).toEqual(['2개의 열', '2개의 열 · 전환']);
  });
  it('`/열` and `/텍스트` give Notion\'s order (s02)', () => {
    expect(labels(filterSlashItems('열'))).toEqual(['2개의 열', '3개의 열', '4개의 열', '5개의 열', '2개의 열 · 전환', '3개의 열 · 전환', '4개의 열 · 전환', '5개의 열 · 전환']);
    expect(labels(filterSlashItems('텍스트'))).toEqual([
      '텍스트', '텍스트 · 전환', '기본 텍스트', '회색 텍스트', '갈색 텍스트', '주황색 텍스트', '노란색 텍스트', '초록색 텍스트', '파란색 텍스트', '보라색 텍스트',
      '분홍색 텍스트', '빨간색 텍스트', '인라인 수학 공식',
    ]);
  });
  it('`/제목` gives the same 15 entries as Notion (order differs: Notion ranks by usage)', () => {
    const notion = ['제목1', '제목2', '제목3', '토글 제목1', '제목1 · 전환', '제목2 · 전환', '제목3 · 전환', '토글 제목1 · 전환', '제목4', '토글 제목2', '제목4 · 전환', '토글 제목2 · 전환', '토글 제목4 · 전환', '토글 제목3', '토글 제목3 · 전환'];
    expect(labels(filterSlashItems('제목')).sort()).toEqual([...notion].sort());
  });
  it('colors: `/빨간색` 2 items, `/빨간색 배경` 1 item (부록6C §7)', () => {
    expect(labels(filterSlashItems('빨간색'))).toEqual(['빨간색 텍스트', '빨간색 배경']);
    expect(labels(filterSlashItems('빨간색 배경'))).toEqual(['빨간색 배경']);
  });
  it('English names work too; a Korean syllable still being composed keeps matching', () => {
    expect(labels(filterSlashItems('callout'))).toEqual(['콜아웃', '콜아웃 · 전환']);
    expect(labels(filterSlashItems('h2'))[0]).toBe('제목2');
    expect(searchKey('제목')).toBe('ㅈㅔㅁㅗㄱ');
    expect(matchClass(item('h1'), '젬')).toBe(0); // 제 + ㅁ on the way to 제목
    expect(matchClass(item('h1'), '헤')).toBeNull();
  });
  it('4 consecutive characters without a result close the menu (검수3 S18, t2d)', () => {
    expect(['z', 'zz', 'zzz'].map(shouldAutoClose)).toEqual([false, false, false]);
    expect(shouldAutoClose('zzzz')).toBe(true);
    expect(shouldAutoClose('제목zzz')).toBe(false); // 3 after the last matching prefix
    expect(shouldAutoClose('제목zzzz')).toBe(true);
  });
  it('↑↓ wrap', () => {
    expect(stepIndex(5, 4, 1)).toBe(0);
    expect(stepIndex(5, 0, -1)).toBe(4);
    expect(stepIndex(0, 0, 1)).toBe(-1);
  });
  it('추천 = the last item run (shown first, highlighted first)', () => {
    expect(slashModel('', 'callout').sections[0]).toMatchObject({ label: '추천', items: [{ id: 'callout' }] });
    expect(slashModel('', 'turn:h1').sections[0].label).toBe('기본 블록'); // 전환 items are not remembered
  });
});

describe('trigger (검수3 K18, 추가측정 S-7)', () => {
  it('opens at line start, after a space or Korean; not after Latin letters or digits', () => {
    expect([undefined, ' ', ' ', '험', 'ㄱ', '.'].map(slashAllowedAfter)).toEqual([true, true, true, true, true, true]);
    expect(['c', 'Z', 'é', '1', '_'].map(slashAllowedAfter)).toEqual([false, false, false, false, false]);
    expect(openState(type(slashState('‸'), '/'))).toMatchObject({ mode: 'slash', query: '' });
    expect(openState(type(slashState('가나 ‸'), '/'))).not.toBeNull();
    expect(openState(type(slashState('슬래시시험‸'), '/'))).not.toBeNull();
    expect(openState(type(slashState('abc‸'), '/'))).toBeNull();
  });
  it('not in code or equation text, not on paste, not when the caret just moves next to a "/"', () => {
    expect(openState(type(slashState('```js\na‸\n```'), ' /'))).toBeNull();
    let state = slashState('‸');
    state = state.apply(state.tr.insertText('/').setMeta('uiEvent', 'paste'));
    expect(openState(state)).toBeNull();
    state = slashState('a /b‸');
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)));
    expect(openState(state)).toBeNull();
  });
  it('a selection replaced by "/" opens the menu (부록6C §5)', () => {
    const state = slashState('R1 ‸빨간색‸ 시험');
    expect(openState(state.apply(state.tr.insertText('/')))).not.toBeNull();
  });
});

describe('open menu: query, Esc, Backspace, caret (검수3 S8·S18, t2d)', () => {
  it('follows the typed query; the "/query" mark carries the hint only while the query is empty', () => {
    let state = type(slashState('‸'), '/');
    const decos = (s: EditorState) => slashKey.get(s)!.props.decorations!.call(slashKey.get(s)!, s) as unknown as { find(): { type: { attrs: Record<string, string> } }[] };
    expect(decos(state).find()[0].type.attrs).toEqual({ class: 'nb-slash-query', 'data-hint': SLASH_HINT });
    state = type(state, '제목');
    expect(openState(state)!.query).toBe('제목');
    expect(decos(state).find()[0].type.attrs).toEqual({ class: 'nb-slash-query' });
  });
  it('Esc closes and keeps "/제목" and the caret', () => {
    const view = fakeView(type(slashState('‸'), '/제목'));
    expect(key(view, 'Escape')).toEqual({ handled: true, prevented: true });
    expect(openState(view.state)).toBeNull();
    expect(md(view.state)).toBe('/제목‸');
  });
  it('Backspace past "/" closes; moving the caret out closes', () => {
    let state = type(slashState('‸'), '/a');
    state = backspace(state);
    expect(openState(state)!.query).toBe('');
    expect(openState(backspace(state))).toBeNull();
    state = type(slashState('글 ‸'), '/');
    expect(openState(state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2))))).toBeNull();
  });
  it('closes at the 4th non-matching character; the text stays', () => {
    let state = type(slashState('‸'), '/zzz');
    expect(openState(state)).not.toBeNull();
    state = type(state, 'z');
    expect(openState(state)).toBeNull();
    expect(md(state)).toBe('/zzzz‸');
  });
  it('↑↓ move with wrap, first item highlighted after each query change; Tab is swallowed', () => {
    const view = fakeView(type(slashState('‸'), '/'));
    expect(openState(view.state)!.active).toBe(0);
    key(view, 'ArrowUp');
    expect(openState(view.state)!.active).toBe(slashModel('').items.length - 1);
    key(view, 'ArrowDown');
    expect(openState(view.state)!.active).toBe(0);
    key(view, 'ArrowDown');
    expect(openState(view.state)!.active).toBe(1);
    view.dispatch(view.state.tr.insertText('제'));
    expect(openState(view.state)!.active).toBe(0);
    expect(key(view, 'Tab')).toEqual({ handled: true, prevented: true });
    expect(key(view, 'ArrowDown', { isComposing: true }).handled).toBe(false);
  });
  it('Enter runs the highlighted item; with no result Enter goes to the editor', () => {
    const view = fakeView(type(slashState('‸'), '/제목'));
    key(view, 'ArrowDown');
    expect(key(view, 'Enter')).toEqual({ handled: true, prevented: true });
    expect(md(view.state)).toBe('## ‸');
    const empty = fakeView(type(slashState('‸'), '/zz'));
    expect(key(empty, 'Enter').handled).toBe(false);
    expect(openState(empty.state)).toBeNull();
  });
});

describe('running items (추가측정 §3-4 S-4~S-10, C-17·C-18, Q-12·Q-13)', () => {
  it('S-4: an empty text block changes in place', () => {
    expect(md(run('‸', '/제목2', 'h2'))).toBe('## ‸');
    expect(md(run('앞\n\n‸\n\n뒤', '/', 'todo'))).toBe('앞\n\n- [ ] ‸\n\n뒤');
  });
  it('S-4/S-8: a block with text stays; the new block is its next sibling; "/query" goes, the space before it stays', () => {
    expect(md(run('글 ‸', '/제목2', 'h2'))).toBe('<p>\n글 \n</p>\n\n## ‸'); // trailing space kept (S-8)
  });
  it('S-7: right after a Korean letter, same as after a space', () => {
    expect(md(run('슬래시시험‸', '/', 'text'))).toBe('슬래시시험\n\n‸');
  });
  it('S-4/S-5: empty list item stays; a child item gets its parent\'s next child (TR16)', () => {
    expect(md(run('- ‸\n- 뒤', '/', 'h2'))).toBe('<ul>\n<li></li>\n</ul>\n\n## ‸\n\n- 뒤');
    expect(md(run('- 부모\n  - ‸\n  - 형제', '/', 'h2'))).toBe('- 부모\n  <ul>\n  <li></li>\n  </ul>\n\n  ## ‸\n\n  - 형제');
  });
  it('S-9: a new callout puts the caret in its first line; icon and color come from the user defaults (D-7~D-10)', () => {
    expect(md(run('글‸', '/콜아웃', 'callout'))).toBe('글\n\n<callout icon="💡">\n‸\n</callout>');
    localStorage.setItem('nb-callout-icon', '🔥');
    localStorage.setItem('nb-callout-color', 'red_bg');
    const view = fakeView(type(slashState('‸'), '/콜아웃'));
    expect(runSlashItem(view, item('callout'))).toBe(true);
    expect(md(view.state)).toBe('<callout icon="🔥" color="red_bg">\n‸\n</callout>');
    expect(localStorage.getItem('nb-slash-recent')).toBe('callout');
  });
  it('C-17/C-18: callout line with text → next line inside; empty callout line → in place', () => {
    expect(md(run('<callout icon="💡">\n첫 줄‸\n\n둘째\n</callout>', '/', 'h2'))).toBe('<callout icon="💡">\n첫 줄\n\n## ‸\n\n둘째\n</callout>');
    expect(md(run('<callout icon="💡">\n첫 줄\n\n‸\n</callout>', '/', 'h2'))).toBe('<callout icon="💡">\n첫 줄\n\n## ‸\n</callout>');
  });
  it('Q-12/Q-13: quote line with text → after the quote and its children; empty quote child line → in place', () => {
    expect(md(run('<quote>\n인용‸\n\n자식\n</quote>\n\n뒤', '/', 'text'))).toBe('<quote>\n인용\n\n자식\n</quote>\n\n‸\n\n뒤');
    expect(md(run('<quote>\n인용\n\n‸\n</quote>', '/', 'h2'))).toBe('<quote>\n인용\n\n## ‸\n</quote>');
  });
  it('divider and table of contents: caret in a new text block below (like `---`); toc is gray (D-13)', () => {
    expect(md(run('‸', '/', 'divider'))).toBe('---\n\n‸');
    expect(md(run('글‸', '/', 'toc'))).toBe('글\n\n<table-of-contents color="gray" />\n\n‸');
  });
  it('table: caret in the first cell; columns: caret in column 1; image: block selected', () => {
    const table = run('‸', '/', 'table');
    expect(table.selection.$from.parent.type.name).toBe('table_cell');
    const columns = run('‸', '/', 'columns-3');
    expect(md(columns)).toBe('<columns>\n<column>\n‸\n</column>\n<column>\n<p />\n</column>\n<column>\n<p />\n</column>\n</columns>');
    const image = run('글 ‸', '/', 'image');
    expect(image.selection).toBeInstanceOf(BlockSelection);
    expect(image.doc.child(1).firstChild!.type.name).toBe('image');
  });
  it('toggle, toggle heading and code: open toggles, code is Plain Text (txt)', () => {
    expect(run('‸', '/', 'toggle').selection.$from.parent.attrs.open).toBe(true);
    const heading = run('‸', '/', 'toggle-h2').selection.$from.parent;
    expect(heading.attrs).toMatchObject({ level: 2, toggle: true, open: true });
    expect(md(run('‸', '/', 'code'))).toBe('```txt\n‸\n```');
    expect(md(run('‸', '/', 'mermaid'))).toBe('```mermaid\n‸\n```');
  });
  it('S-10/T-14: "· 전환" changes the current block in place, caret stays at the text end', () => {
    expect(md(run('전환 **굵게** 문단‸\n\n뒤', '/제목', 'turn:h2'))).toBe('## 전환 <b>굵게</b> 문단‸\n\n뒤');
    const callout = run('글‸', '/콜아웃', 'turn:callout');
    expect(md(callout)).toBe('<callout icon="💡">\n글\n</callout>');
    expect(selected(callout)).toEqual(['글']); // T-14: inner text block selected
    expect(md(run('글‸', '/열', 'turn:columns-2'))).toBe('<columns>\n<column>\n‸글\n</column>\n<column>\n<p />\n</column>\n</columns>');
    const equation = run('**x**^2 글‸\n\n뒤', '/수학', 'turn:equation'); // T-10/T-14: no caret, no selection
    expect(md(equation)).toBe('$$\nx^2 글\n$$\n\n뒤');
    expect(equation.selection).toBeInstanceOf(NoCaretSelection);
    expect(selected(equation)).toEqual([]);
  });
  it('colors set the whole block color, text or background, replacing the old one (부록6C §7)', () => {
    expect(md(run('<p color="red_bg">\nR2 ‸\n</p>', '/파란색', 'color:blue'))).toBe('<p color="blue">\nR2 ‸\n</p>');
    expect(md(run('글 ‸', '/빨간색 배경', 'bg:red'))).toBe('<p color="red_bg">\n글 ‸\n</p>');
    expect(md(run('<p color="red">\n글 ‸\n</p>', '/', 'color:default'))).toBe('글 ‸');
  });
  it('작업: 복제 copies the block and selects the copy (K-7); 삭제 removes it', () => {
    const copied = run('글‸\n\n뒤', '/복제', 'duplicate');
    expect(md(copied)).toBe('글\n\n글\n\n뒤');
    expect(copied.selection).toBeInstanceOf(BlockSelection);
    expect(md(run('앞\n\n글‸\n\n뒤', '/삭제', 'delete'))).toBe('앞‸\n\n뒤');
  });
  it('inline equation: "/query" goes; the editor key (⌘⇧E) is sent, else a bare token is put at the "/"', () => {
    expect(md(run('a ‸b', '/인라인', 'inline-equation'))).toBe('a ‸b');
    const dom = document.createElement('div');
    const keys: string[] = [];
    dom.addEventListener('keydown', event => keys.push(`${event.shiftKey ? 'Shift-' : ''}${event.code}`));
    const view = Object.assign(fakeView(type(slashState('a ‸b'), '/인라인')), { dom });
    runSlashItem(view, item('inline-equation'));
    expect(keys).toEqual(['Shift-KeyE']);
    expect(view.state.selection.$from.nodeBefore?.type.name).toBe('equation_inline'); // nobody handled the key: fallback
    expect(view.state.selection.$from.parent.textContent).toBe('a b');
  });
  it('one undo step brings "/query" back', () => {
    const view = fakeView(type(slashState('‸'), '/제목2'));
    runSlashItem(view, item('h2'));
    expect(md(view.state)).toBe('## ‸');
    undo(view.state, view.dispatch);
    expect(md(view.state)).toBe('/제목2‸');
  });
});

describe('`+` handle (V3 B12)', () => {
  const posOf = (state: EditorState, text: string) => { let found = -1; state.doc.descendants((node, pos) => { if (found < 0 && node.type.name === 'block' && node.firstChild!.textContent === text) found = pos; return found < 0; }); return found; };
  it('caret already in the block (focused): new empty block below + `+` menu with its guide text', () => {
    const view = fakeView(slashState('대상‸\n\n뒤'));
    expect(openSlashMenuAt(view, posOf(view.state, '대상'))).toBe(true);
    expect(md(view.state)).toBe('대상\n\n‸\n\n뒤');
    expect(openState(view.state)).toMatchObject({ mode: 'plus', query: '' });
    const deco = slashKey.get(view.state)!.props.decorations!.call(slashKey.get(view.state)!, view.state) as unknown as { find(): { type: { attrs: Record<string, string> } }[] };
    expect(deco.find()[0].type.attrs['data-placeholder']).toBe(PLUS_PLACEHOLDER);
    view.dispatch(view.state.tr.insertText('제목2'));
    expect(openState(view.state)!.query).toBe('제목2');
    key(view, 'Enter');
    expect(md(view.state)).toBe('대상\n\n## ‸\n\n뒤');
  });
  it('caret elsewhere or no focus: only an empty text block, caret in it, no menu; Option+click inserts above', () => {
    const view = fakeView(slashState('대상\n\n뒤‸'));
    expect(openSlashMenuAt(view, posOf(view.state, '대상'))).toBe(false);
    expect(md(view.state)).toBe('대상\n\n‸\n\n뒤');
    expect(openState(view.state)).toBeNull();
    const unfocused = fakeView(slashState('대상‸'), false);
    expect(openSlashMenuAt(unfocused, 0, { above: true })).toBe(false);
    expect(md(unfocused.state)).toBe('‸\n\n대상');
  });
  it('a block selection on the block also opens it; `+` mode closes after 4 misses too (t2f)', () => {
    let state = slashState('대상\n\n뒤');
    state = state.apply(state.tr.setSelection(BlockSelection.create(state.doc, [0])));
    expect(plusOpensMenu(state, 0, false)).toBe(true);
    const view = fakeView(state, false);
    expect(openSlashMenuAt(view, 0)).toBe(true);
    for (const char of 'zzz') view.dispatch(view.state.tr.insertText(char));
    expect(openState(view.state)).not.toBeNull();
    view.dispatch(view.state.tr.insertText('z'));
    expect(openState(view.state)).toBeNull();
    expect(blockAround(view.state.selection.$from)!.node.textContent).toBe('zzzz');
  });
});

describe('placement math (REA §7, 검수3 S9~S11)', () => {
  it('visible height = 40% of the window up to 448 (t2g 347.19 at 868, t2a 448 at 1560)', () => {
    expect(slashMaxHeight(868)).toBeCloseTo(347.2, 1);
    expect(slashMaxHeight(1560)).toBe(448);
  });
  it('below = caret bottom + 12; flips above (caret top − 12) when room < card + 12 (t2b, t2c, t2g rows)', () => {
    const viewport = { width: 1461, height: 1560 };
    expect(slashPlacement({ left: 375.56, top: 445.19, bottom: 463.19 }, 364.56, viewport)).toEqual({ placement: 'bottom', left: 364.56, y: 475.19 });
    expect(slashPlacement({ left: 0, top: 1060, bottom: 1078.19 }, 364.56, viewport).placement).toBe('bottom'); // room 481.8
    expect(slashPlacement({ left: 210, top: 445, bottom: 463 }, 199, { ...viewport, left: 248 }).left).toBe(248); // sidebar covers x < 248
    expect(slashPlacement({ left: 0, top: 1049, bottom: 1098.19 }, 364.56, viewport).placement).toBe('bottom'); // room 461.8
    expect(slashPlacement({ left: 0, top: 1085.19, bottom: 1103.19 }, 364.56, viewport)).toEqual({ placement: 'top', left: 364.56, y: 1073.19 }); // room 456.8
    const small = { width: 1441, height: 868 };
    expect(slashPlacement({ left: 0, top: 455, bottom: 473 }, 354.56, small).placement).toBe('bottom'); // room 395
    expect(slashPlacement({ left: 0, top: 505, bottom: 523 }, 354.56, small)).toEqual({ placement: 'top', left: 354.56, y: 493 }); // room 345
  });
  it('stays inside the window horizontally', () => {
    expect(slashPlacement({ left: 0, top: 0, bottom: 20 }, 1300, { width: 1441, height: 868 }).left).toBe(1441 - 324);
  });
  it('§7 card left: "/" glyph left − 6.5 in text, block left + 1.6 at an empty block start (W12 app glyphs, "/" 4.5625 wide)', () => {
    const left = (glyph: [number, number]) => glyph[1] - SLASH_LEFT_FROM_CARET; // caret right after "/" = glyph right
    expect(left([424.5625, 429.125]) - 424.5625).toBeCloseTo(-6.5, 0); // −6.44
    expect(left([365, 369.5625]) - 357).toBeCloseTo(1.6, 0); // block left 357 → +1.56
  });
});

it('an item transaction without an open menu does nothing', () => {
  expect(slashItemTransaction(slashState('‸'), item('h1'))).toBeNull();
});
