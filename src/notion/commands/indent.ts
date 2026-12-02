import { TextSelection, type Command, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { BlockSelection, selectedSiblingRun } from './selection';
import {
  acceptsIndent, cellPosition, commitScope, detach, indexIn, insertAfter, insertAt, isToggleLike, mblockOf, openScope, parentBlock,
  prevSibling, SelectionTracker, typeOf, type BlockRef, type MBlock,
} from './structure';

// Tab / Shift+Tab. REA §4-3, 추가측정 C-10~C-13, Q-9, Q-10, L-19~L-22, OP21, OP23, KX15; code/table keys 부록6D D1-06, D2-07

/** Tab/Shift+Tab inside code: add / remove one tab at the start of every touched line. 부록6D D2-07 */
function codeIndent(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, dir: 1 | -1): boolean {
  const { $from, $to } = state.selection;
  if (!$from.sameParent($to)) return true;
  const start = $from.start(), text = $from.parent.textContent;
  const lineStarts: number[] = [];
  const first = $from.parentOffset ? text.lastIndexOf('\n', $from.parentOffset - 1) + 1 : 0;
  for (let i = first; ; i = text.indexOf('\n', i) + 1) {
    lineStarts.push(i);
    const next = text.indexOf('\n', i);
    if (next < 0 || next >= $to.parentOffset) break;
  }
  const tr = state.tr;
  for (const at of lineStarts.reverse()) {
    if (dir > 0) tr.insertText('\t', start + at);
    else if (text[at] === '\t') tr.delete(start + at, start + at + 1);
  }
  dispatch?.(tr);
  return true;
}

/** Tab: next cell (row end → next row), Shift+Tab: cell start, then previous cell. No rows are added. 부록6D D1-05, D1-06 */
function cellMove(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, dir: 1 | -1): boolean {
  const { $from } = state.selection;
  const d = $from.depth;
  if (dir < 0 && $from.parentOffset > 0) {
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.start())));
    return true;
  }
  const table = $from.node(d - 2), tableStart = $from.start(d - 2);
  let row = $from.index(d - 2), col = $from.index(d - 1) + dir;
  if (col >= table.child(row).childCount) { row++; col = 0; }
  if (col < 0) { row--; col = row >= 0 ? table.child(row).childCount - 1 : 0; }
  const pos = cellPosition(table, tableStart, row, col);
  if (pos !== null) dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, pos + 1 + state.doc.nodeAt(pos)!.content.size)));
  return true;
}

function special(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, dir: 1 | -1): boolean | null {
  if (state.selection instanceof BlockSelection) return null;
  const type = state.selection.$from.parent.type.name;
  if (type === 'code_block') return codeIndent(state, dispatch, dir);
  if (type === 'table_cell') return cellMove(state, dispatch, dir);
  return null;
}

/** Keep the selection on the moved blocks: same block selection, or the same caret/range in the text. */
export function restoreAfterMove(state: EditorState, tr: Transaction, moved: MBlock[], positions: Map<MBlock, number>, tracker: SelectionTracker) {
  if (state.selection instanceof BlockSelection) tr.setSelection(BlockSelection.create(tr.doc, moved.map(m => positions.get(m)!)));
  else tracker.restore(tr, positions);
}

/** Tab: nest the block(s) under the previous sibling when it can take children. */
export const indent: Command = (state, dispatch) => {
  const handled = special(state, dispatch, 1);
  if (handled !== null) return handled;
  const run = selectedSiblingRun(state);
  if (!run) return true;
  const prev = prevSibling(state.doc, run[0]);
  // No previous sibling (callout first line too) or one that cannot hold children → nothing, no tab character. C-10, L-19, OP23
  if (!prev || !run.every(ref => acceptsIndent(prev.node, ref.node))) return true;
  if (!dispatch) return true;
  const tr = state.tr;
  const scope = openScope(state.doc, [prev.pos, ...run.map(ref => ref.pos)]);
  const tracker = new SelectionTracker(tr, scope);
  const host = mblockOf(scope, prev);
  const moved = run.map(ref => mblockOf(scope, ref));
  moved.forEach(detach);
  insertAt(host, host.children.length, ...moved);
  // A closed toggle (heading) opens when a block is tabbed into it. L-20
  if (isToggleLike(host.content) && !host.content.attrs.open) host.content = host.content.type.create({ ...host.content.attrs, open: true }, host.content.content, host.content.marks);
  const positions = commitScope(tr, scope);
  restoreAfterMove(state, tr, moved, positions, tracker);
  dispatch(tr.scrollIntoView());
  return true;
};

/** Shift+Tab: move the block(s) right after the parent; later siblings become their children. L-22, OP21, Q-9, C-12, C-13 */
export const outdent: Command = (state, dispatch) => {
  const handled = special(state, dispatch, -1);
  if (handled !== null) return handled;
  const run = selectedSiblingRun(state);
  if (!run) return true;
  const parent: BlockRef | null = parentBlock(state.doc, run[0]);
  if (!parent) return true;
  const parentType = typeOf(parent);
  if (parentType === 'callout' || parentType === 'column' || parentType === 'column_list') return true; // C-12
  if (!dispatch) return true;
  const tr = state.tr;
  const scope = openScope(state.doc, [parent.pos]);
  const tracker = new SelectionTracker(tr, scope);
  const host = mblockOf(scope, parent);
  const moved = run.map(ref => mblockOf(scope, ref));
  const last = moved[moved.length - 1];
  const following = host.children.slice(indexIn(last) + 1);
  following.forEach(detach);
  insertAt(last, last.children.length, ...following);
  moved.forEach(detach);
  insertAfter(host, ...moved);
  const positions = commitScope(tr, scope);
  restoreAfterMove(state, tr, moved, positions, tracker);
  dispatch(tr.scrollIntoView());
  return true;
};
