import { EditorState, Selection, TextSelection } from '@milkdown/kit/prose/state';
import { describe, expect, it } from 'vitest';
import { blockSelect, findBlock, md, press, run, selected, stateOf } from './_testkit';
import { BlockSelection, selectAll, selectBlock, selectedContainers, targetContainers } from './selection';

describe('Esc (REA §3-5, K17, C-15, L-27)', () => {
  it('K17 Esc selects the caret block; a text range turns into a block selection of the touched blocks', () => {
    expect(selected(run(stateOf('가‸나\n\n다'), selectBlock))).toEqual(['가나']);
    expect(selected(run(stateOf('가‸나\n\n다‸라\n\n마'), selectBlock))).toEqual(['가나', '다라']);
  });
  it('C-15 / KX59 Esc on the callout first line selects that line, not the callout', () => {
    expect(selected(run(stateOf('<callout icon="💡">\n첫‸\n\n둘\n</callout>'), selectBlock))).toEqual(['첫']);
  });
  it('L-27 / V2 #13 code: offset > 0 → first Esc moves the caret to the code start; at 0 the block is selected', () => {
    const once = run(stateOf('```js\nab\nc‸d\n```'), selectBlock);
    expect(md(once)).toBe('```js\n‸ab\ncd\n```');
    expect(selected(run(once, selectBlock))).toEqual(['ab\ncd']);
  });
  it('부록6C Esc twice: the second Esc clears the block selection (caret at the block end)', () => {
    const next = run(run(stateOf('가‸나'), selectBlock), selectBlock);
    expect(next.selection).toBeInstanceOf(TextSelection);
    expect(md(next)).toBe('가나‸');
  });
  it('keymap: Escape is bound', () => {
    expect(selected(press(stateOf('가‸'), 'Escape'))).toEqual(['가']);
  });
});

describe('Block selection keys (부록6C §4-1, 부록1 §3.3)', () => {
  it('부록6C Shift+↓ after Esc grows the block selection downward (children ride with their parent)', () => {
    let state = run(stateOf('가‸\n\n<p>\n나\n\n나1\n</p>\n\n다'), selectBlock);
    state = press(state, 'Shift-ArrowDown');
    expect(selected(state)).toEqual(['가', '나']);
    state = press(state, 'Shift-ArrowDown');
    expect(selected(state)).toEqual(['가', '나', '다']);
  });
  it('부록6C Shift+↑ shrinks from the far end, then grows upward past the start block', () => {
    let state = run(stateOf('가\n\n나‸\n\n다'), selectBlock);
    state = press(state, 'Shift-ArrowDown');
    expect(selected(state)).toEqual(['나', '다']);
    state = press(state, 'Shift-ArrowUp');
    expect(selected(state)).toEqual(['나']);
    state = press(state, 'Shift-ArrowUp');
    expect(selected(state)).toEqual(['가', '나']);
  });
  it('부록6C Shift+↓ with a caret (no block selection) is left to the default text selection', () => {
    expect(press(stateOf('가‸\n\n나'), 'Shift-ArrowDown').handled).toBe(false);
  });
  it('부록1 §3.3 ↑/↓ on a block selection selects the block above/below', () => {
    const state = blockSelect(stateOf('가\n\n나\n\n다'), '나');
    expect(selected(press(state, 'ArrowDown'))).toEqual(['다']);
    expect(selected(press(state, 'ArrowUp'))).toEqual(['가']);
    expect(press(stateOf('가‸'), 'ArrowDown').handled).toBe(false);
  });
  it('KX79 (unmeasured) typing over a block selection is ignored; nothing is lost', () => {
    const state = blockSelect(stateOf('가\n\n나'), '가');
    const plugin = state.plugins.find(p => p.props.handleTextInput)!;
    expect(plugin.props.handleTextInput!.call(plugin, { state } as never, 1, 1, 'x', () => state.tr)).toBe(true);
  });
  it('the block selection maps through edits and survives a JSON round trip', () => {
    const state = blockSelect(stateOf('가\n\n나'), '나');
    const shifted = state.apply(state.tr.insertText('앞', 2));
    expect(selected(shifted)).toEqual(['나']);
    const json = shifted.selection.toJSON();
    expect(selected(EditorState.create({ doc: shifted.doc, selection: Selection.fromJSON(shifted.doc, json) }))).toEqual(['나']);
    expect(shifted.selection.content().content.childCount).toBe(1);
  });
  it('selectedContainers / targetContainers: block selection first, else the caret block', () => {
    const caret = stateOf('가\n\n나‸');
    expect(selectedContainers(caret)).toEqual([]);
    expect(targetContainers(caret).map(ref => ref.pos)).toEqual([findBlock(caret.doc, '나').pos]);
    expect(selectedContainers(blockSelect(caret, '가')).map(ref => ref.pos)).toEqual([0]);
  });
});

describe('⌘A (REA §4-3 K12, 부록6C, 부록6D D2-08)', () => {
  it('K12 1st = the block text, 2nd = every top-level block (also inside callouts), 3rd = no change', () => {
    let state = stateOf('가\n\n<callout icon="💡">\n안‸쪽\n</callout>\n\n- 다\n  - 라');
    state = press(state, 'Mod-a');
    expect(md(state)).toBe('가\n\n<callout icon="💡">\n‸안쪽‸\n</callout>\n\n- 다\n  - 라');
    state = press(state, 'Mod-a');
    expect(selected(state)).toEqual(['가', 'callout', '다']);
    state = press(state, 'Mod-a');
    expect(selected(state)).toEqual(['가', 'callout', '다']);
  });
  it('K12 an empty block: 1st press keeps the (empty) text selection, 2nd selects every block', () => {
    let state = stateOf('가\n\n‸');
    state = press(state, 'Mod-a');
    expect(state.selection).toBeInstanceOf(TextSelection);
    state = press(state, 'Mod-a');
    expect(selected(state)).toEqual(['가', '']);
  });
  it('D2-08 code: 1st = all code, 2nd = caret at the code start, 3rd = all again', () => {
    let state = stateOf('```js\na‸b\n```');
    state = run(state, selectAll);
    expect(md(state)).toBe('```js\n‸ab‸\n```');
    state = run(state, selectAll);
    expect(md(state)).toBe('```js\n‸ab\n```');
    state = run(state, selectAll);
    expect(md(state)).toBe('```js\n‸ab‸\n```');
  });
});

describe('BlockSelection class', () => {
  it('folds nested positions into the top-most block and rejects non-blocks', () => {
    const state = stateOf('<p>\n부모\n\n자식\n</p>');
    const child = findBlock(state.doc, '자식').pos;
    expect(BlockSelection.create(state.doc, [0, child]).positions).toEqual([0]);
    expect(() => new BlockSelection(state.doc, [1])).toThrow();
  });
});
