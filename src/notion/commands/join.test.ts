import { InputRule, inputRules } from '@milkdown/kit/prose/inputrules';
import { history } from '@milkdown/kit/prose/history';
import { EditorState, TextSelection } from '@milkdown/kit/prose/state';
import { EditorView } from '@milkdown/kit/prose/view';
import { describe, expect, it } from 'vitest';
import { notionKeymap } from '../keymap';
import { parseNotionMarkdown } from '../markdown';
import { blockSelect, findBlock, md, press, run, selected, stateOf } from './_testkit';
import { backspace, deleteForward } from './join';

const bs = (markdown: string, open: string[] = []) => md(run(stateOf(markdown, { open }), backspace));
const del = (markdown: string) => md(run(stateOf(markdown), deleteForward));

describe('Backspace at the start — lists, toggles (L-10~L-13)', () => {
  it('KX23 / L-10 1st Backspace on a list item → text in the same place', () => {
    expect(bs('- 가\n- ‸나\n- 다')).toBe('- 가\n\n‸나\n\n- 다');
  });
  it('KX25 / L-10 sub-item → text at the same depth (no outdent, no merge)', () => {
    expect(bs('- 가\n  - ‸나\n  - 다')).toBe('- 가\n  <p>\n  ‸나\n  </p>\n\n  - 다');
  });
  it('KX35 toggle with children → text; children stay (now visible)', () => {
    expect(bs('<toggle>\n‸토글\n\n안\n</toggle>')).toBe('<p>\n‸토글\n\n안\n</p>');
  });
  it('V2 #10 / L-11 2nd Backspace at depth 0 → joins the block drawn above', () => {
    expect(bs('- 가\n  - 나\n\n‸다')).toBe('- 가\n  - 나‸다');
  });
  it('V2 #10 / L-11 2nd Backspace on a last child → one level out per press, then joins', () => {
    let state = stateOf('- 가\n  - 나\n    - ‸다');
    const steps: string[] = [];
    for (let i = 0; i < 4; i++) { state = run(state, backspace); steps.push(md(state)); }
    expect(steps).toEqual([
      '- 가\n  - 나\n    <p>\n    ‸다\n    </p>',
      '- 가\n  - 나\n\n  <p>\n  ‸다\n  </p>',
      '- 가\n  - 나\n\n‸다',
      '- 가\n  - 나‸다',
    ]);
  });
  it('KX25 with later siblings → joins the parent (or previous sibling) at once', () => {
    expect(bs('- 가\n  <p>\n  ‸나\n  </p>\n\n  - 다')).toBe('- 가‸나\n  - 다');
  });
  it('L-12 the joined block\'s children stay in its place (same depth)', () => {
    expect(bs('가\n\n<p>\n‸나\n\n자식\n</p>')).toBe('가‸나\n\n자식');
  });
  it('KX24 / L-13 right after a shortcut: empty list/to-do/toggle/quote → empty text (no symbol back)', () => {
    expect(bs('- ‸')).toBe('‸');
    expect(bs('- [ ] ‸')).toBe('‸');
    expect(bs('<toggle>\n‸\n</toggle>', [''])).toBe('‸');
    expect(bs('> ‸')).toBe('‸');
  });
  it('KX24 / L-13 empty heading → deleted, caret at the end of the block above', () => {
    expect(bs('앞 글\n\n# ‸\n\n뒤')).toBe('앞 글‸\n\n뒤');
  });
  it('K21 heading with text at the start → joins the block above', () => {
    expect(bs('앞\n\n## ‸제목')).toBe('앞‸제목');
  });
  it('L-14 / L-15 right after a Markdown shortcut: Backspace → empty text; ⌘Z → the typed symbol comes back (keymap Mod-z → undoInputRule)', () => {
    const bullet = new InputRule(/^-\s$/, (state, _match, start, end) => state.tr.delete(start, end).setNodeMarkup(start - 1, state.schema.nodes.bulleted));
    const typeDashSpace = () => {
      const state = EditorState.create({ doc: parseNotionMarkdown('<p />'), plugins: [inputRules({ rules: [bullet] }), history(), notionKeymap()] });
      const view = new EditorView(document.createElement('div'), { state });
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)).insertText('-'));
      view.someProp('handleTextInput', f => f(view, 3, 3, ' ', () => view.state.tr.insertText(' ', 3, 3)));
      return view;
    };
    const key = (view: EditorView, init: KeyboardEventInit) => view.someProp('handleKeyDown', f => f(view, new KeyboardEvent('keydown', init)));
    const first = typeDashSpace();
    expect(md(first.state)).toBe('- ‸');
    key(first, { key: 'Backspace' }); // L-15: the conversion is already done when Backspace runs
    expect(md(first.state)).toBe('‸');
    first.destroy();
    const second = typeDashSpace();
    key(second, { key: 'z', ctrlKey: true });
    expect(md(second.state)).toBe('\\- ‸');
    key(second, { key: 'z', ctrlKey: true, shiftKey: true }); // nothing to redo: must not fall back to undo
    expect(md(second.state)).toBe('\\- ‸');
    second.destroy();
  });
  it('§4-3 ⌘Z / ⌘⇧Z undo and redo an edit (history)', () => {
    const split = press(stateOf('가‸나'), 'Enter');
    expect(md(split)).toBe('가\n\n‸나');
    const undone = press(split, 'Mod-z');
    expect(md(undone)).toBe('가‸나');
    expect(md(press(undone, 'Mod-Shift-z'))).toBe('가\n\n‸나');
  });
});

describe('Backspace — callout (추가측정 §3-1, 본문 §4-3 K6·K7)', () => {
  it('K6 first line start → the callout is unwrapped and the line joins the block above', () => {
    expect(bs('앞\n\n<callout icon="💡">\n‸첫\n\n둘째\n</callout>')).toBe('앞‸첫\n\n둘째');
  });
  it('K7 empty callout (one empty line) → callout deleted, caret at the end of the block above', () => {
    expect(bs('앞\n\n<callout icon="💡">\n‸\n</callout>\n\n뒤')).toBe('앞‸\n\n뒤');
  });
  it('C-8 / KX63 later line with text → joins the previous line; no outdent', () => {
    expect(bs('<callout icon="💡">\n첫\n\n‸둘째\n</callout>')).toBe('<callout icon="💡">\n첫‸둘째\n</callout>');
  });
  it('C-9 / KX64 empty later line → deleted, caret at the end of the previous line', () => {
    expect(bs('<callout icon="💡">\n첫\n\n‸\n</callout>')).toBe('<callout icon="💡">\n첫‸\n</callout>');
  });
  it('C-8 a list line: 1st press → text, 2nd press joins inside (never leaves the callout)', () => {
    const once = run(stateOf('<callout icon="💡">\n첫\n\n- ‸둘\n</callout>'), backspace);
    expect(md(once)).toBe('<callout icon="💡">\n첫\n\n‸둘\n</callout>');
    expect(md(run(once, backspace))).toBe('<callout icon="💡">\n첫‸둘\n</callout>');
  });
});

describe('Backspace — quote (추가측정 §3-2)', () => {
  it('K5 quote with text at the start → text', () => {
    expect(bs('> ‸인용')).toBe('‸인용');
  });
  it('Q-4 / KX45 empty quote → the same block becomes empty text', () => {
    const state = stateOf('앞\n\n> ‸');
    const id = state.selection.$from.node(state.selection.$from.depth - 1).attrs.id;
    const next = run(state, backspace);
    expect(md(next)).toBe('앞\n\n‸');
    expect(next.selection.$from.node(next.selection.$from.depth - 1).attrs.id).toBe(id);
  });
  it('Q-7 empty-title quote, first child: 2+ children → joins the block before the quote', () => {
    expect(bs('앞\n\n<quote>\n<p />\n\n‸하나\n\n둘\n</quote>')).toBe('앞‸하나\n\n<quote>\n<p />\n\n둘\n</quote>');
  });
  it('Q-7 empty-title quote, only child → the child leaves the quote, the quote stays empty', () => {
    expect(bs('앞\n\n<quote>\n<p />\n\n‸하나\n</quote>')).toBe('앞\n\n>\n\n‸하나');
  });
  it('Q-6 deleting the last title character of a quote with children → caret to the first child (inference)', () => {
    expect(md(run(stateOf('<quote>\n가‸\n\n자식\n</quote>'), backspace))).toBe('<quote>\n<p />\n\n‸자식\n</quote>');
  });
});

describe('Delete at the end (L-6~L-8, C-7, Q-8)', () => {
  it('KX07 / L-6 / L-7 pulls the next block\'s text; its children stay in its place', () => {
    expect(del('가‸\n\n<p>\n나\n\n자식\n</p>')).toBe('가‸나\n\n자식');
  });
  it('KX07 own first child first; its children take its place', () => {
    expect(del('<p>\n가‸\n\n- 나\n  - 손\n</p>')).toBe('<p>\n가‸나\n\n- 손\n</p>');
  });
  it('KX07 a list item gives only its text; the current kind stays', () => {
    expect(del('## 제목‸\n\n- 나')).toBe('## 제목‸나');
  });
  it('L-8 next is a callout → its first line text only; an empty callout remains', () => {
    expect(del('가‸\n\n<callout icon="💡">\n첫\n</callout>')).toBe('가‸첫\n\n<callout icon="💡"></callout>');
  });
  it('C-7 / KX58 callout first line end pulls the block after the callout; that block\'s children stay outside', () => {
    expect(del('<callout icon="💡">\n첫‸\n</callout>\n\n- 밖\n  - 손')).toBe('<callout icon="💡">\n첫‸밖\n</callout>\n\n- 손');
    expect(del('<callout icon="💡">\n첫‸\n\n둘\n</callout>')).toBe('<callout icon="💡">\n첫‸둘\n</callout>');
  });
  it('Q-8 / KX46 quote end pulls the first child, else the next sibling', () => {
    expect(del('<quote>\n인용‸\n\n자식\n</quote>')).toBe('> 인용‸자식');
    expect(del('> 인용‸\n\n1. 번호')).toBe('> 인용‸번호');
  });
  it('V2 #15 a pulled sibling\'s list children keep their kind at its depth', () => {
    expect(del('가‸\n\n- 나\n  - [ ] 할 일\n  - 글머리')).toBe('가‸나\n\n- [ ] 할 일\n\n- 글머리');
  });
});

describe('Selected blocks and edge cases', () => {
  it('§4-3 Backspace on selected blocks deletes them with their children; caret at the end of the block above', () => {
    const state = blockSelect(stateOf('위\n\n<p>\n선택\n\n자식\n</p>\n\n아래'), '선택');
    expect(md(run(state, backspace))).toBe('위‸\n\n아래');
    expect(md(run(blockSelect(stateOf('가\n\n나'), '가', '나'), deleteForward))).toBe('‸');
  });
  it('first block of the page: Backspace does nothing (consumed)', () => {
    const next = run(stateOf('‸가'), backspace);
    expect(next.handled).toBe(true);
    expect(md(next)).toBe('‸가');
  });
  it('above a divider: Backspace selects the divider (inference); Delete before a divider selects it', () => {
    expect(selected(run(stateOf('---\n\n‸가'), backspace))).toEqual(['divider']);
    expect(selected(run(stateOf('가‸\n\n---'), deleteForward))).toEqual(['divider']);
  });
  it('code: Backspace at the start of a non-empty code block changes nothing; empty code → text (inference)', () => {
    expect(bs('앞\n\n```js\n‸a\n```')).toBe('앞\n\n```js\n‸a\n```');
    expect(bs('```js\n‸\n```')).toBe('‸');
  });
  it('a text range is deleted as usual', () => {
    expect(bs('가‸나‸다')).toBe('가‸다');
  });
  it('keymap: Backspace and Delete are bound', () => {
    expect(md(press(stateOf('- ‸가'), 'Backspace'))).toBe('‸가');
    expect(md(press(stateOf('가‸\n\n나'), 'Delete'))).toBe('가‸나');
  });
  it('ids: the merged-into block keeps its id', () => {
    const state = stateOf('가\n\n‸나');
    const id = findBlock(state.doc, '가').node.attrs.id;
    expect(findBlock(run(state, backspace).doc, '가나').node.attrs.id).toBe(id);
  });
});
