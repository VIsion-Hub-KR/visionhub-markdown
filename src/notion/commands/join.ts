import { TextSelection, type Command, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { childBlocks, LIST_TYPES } from '../schema';
import { BlockSelection, deleteSelectedBlocks, prevTextBlock, selectedContainers } from './selection';
import {
  appendInline, blockAround, caretIn, childRefs, commitScope, detach, hasText, mblockOf, moveAfterParent, nextSibling, nextVisible, openScope,
  parentBlock, prevSibling, prevVisible, removeAndHoist, textStart, toParagraph, typeOf, type BlockRef,
} from './structure';

// Backspace at offset 0, Delete at the end, empty-block removal. REA §4-3, 추가측정 §3-1 (C-7~C-9), §3-2 (Q-4~Q-8),
// §3-6 (L-6~L-13). A block whose text is merged away leaves its children in its place (same depth). L-7, L-12

const STRUCTURAL = new Set(['column', 'column_list']);

/** Merge `ref`'s text onto the end of `target` and remove `ref` (its children stay where it was). */
function mergeInto(tr: Transaction, target: BlockRef, ref: BlockRef) {
  const scope = openScope(tr.doc, [target.pos, ref.pos]);
  const t = mblockOf(scope, target), b = mblockOf(scope, ref);
  const joinAt = t.content.content.size;
  t.content = appendInline(t.content, b.content);
  removeAndHoist(b);
  const positions = commitScope(tr, scope);
  caretIn(tr, positions.get(t)!, joinAt);
}

/** Backspace merge into the block drawn above (V2 #10, KX23, K21, C-8, C-9). Above a divider/image: select it (inference). */
function mergeBackward(tr: Transaction, ref: BlockRef, target: BlockRef | null = prevVisible(tr.doc, ref)) {
  const content = ref.node.firstChild!;
  if (!target || STRUCTURAL.has(typeOf(target))) {
    if (content.type.name !== 'paragraph') toParagraph(tr, ref);
    return;
  }
  if (hasText(target.node)) { mergeInto(tr, target, ref); return; }
  if (content.content.size) { tr.setSelection(BlockSelection.create(tr.doc, [target.pos])); return; }
  const scope = openScope(tr.doc, [target.pos, ref.pos]);
  const t = mblockOf(scope, target);
  removeAndHoist(mblockOf(scope, ref));
  const positions = commitScope(tr, scope);
  tr.setSelection(BlockSelection.create(tr.doc, [positions.get(t)!]));
}

/** Delete a block whose text is empty; caret at the end of the text block above. KX24 (empty heading), K7 (empty callout) */
function removeBlock(tr: Transaction, ref: BlockRef, hoist: boolean, fallback: () => void) {
  const above = prevTextBlock(tr.doc, ref);
  if (!above) { fallback(); return; }
  const scope = openScope(tr.doc, [above.pos, ref.pos]);
  const a = mblockOf(scope, above), m = mblockOf(scope, ref);
  if (hoist) removeAndHoist(m);
  else detach(m);
  const positions = commitScope(tr, scope);
  caretIn(tr, positions.get(a)!, 'end');
}

/** First line of a callout: an only, empty line deletes the callout (K7); otherwise the callout is unwrapped and the line joins the block above (K6). */
function calloutFirstLine(tr: Transaction, ref: BlockRef, callout: BlockRef) {
  const content = ref.node.firstChild!;
  const lines = childRefs(callout);
  if (lines.length === 1 && !content.content.size && !childBlocks(ref.node).length) {
    removeBlock(tr, callout, false, () => {
      const scope = openScope(tr.doc, [callout.pos]);
      removeAndHoist(mblockOf(scope, callout));
      caretIn(tr, commitScope(tr, scope).get(mblockOf(scope, ref))!, 0);
    });
    return;
  }
  const above = prevVisible(tr.doc, callout);
  const target = above && hasText(above.node) ? above : null;
  const scope = openScope(tr.doc, target ? [target.pos, callout.pos] : [callout.pos]);
  const b = mblockOf(scope, ref);
  removeAndHoist(mblockOf(scope, callout));
  let caret = b, offset = 0;
  if (target) {
    const t = mblockOf(scope, target);
    offset = t.content.content.size;
    t.content = appendInline(t.content, b.content);
    removeAndHoist(b);
    caret = t;
  }
  const positions = commitScope(tr, scope);
  caretIn(tr, positions.get(caret)!, offset);
}

function backspaceAtStart(tr: Transaction, ref: BlockRef): boolean {
  const doc = tr.doc;
  const content = ref.node.firstChild!;
  const type = content.type.name, size = content.content.size;
  const parent = parentBlock(doc, ref);
  const parentType = parent ? typeOf(parent) : null;
  if (type === 'code_block' || type === 'equation') {
    if (!size) toParagraph(tr, ref); // inference: an empty code/equation turns into text; a full one stays
    return true;
  }
  // 1st Backspace: list, to-do, toggle, quote → text in the same place and depth, children kept. L-10, L-13, KX24, KX35, Q-4, K5
  if (LIST_TYPES.has(type) || type === 'toggle' || type === 'quote') { toParagraph(tr, ref); return true; }
  if (parentType === 'callout') {
    // Callout lines never outdent; the first line unwraps the callout. K6, K7, C-8, C-9
    if (prevSibling(doc, ref)) mergeBackward(tr, ref);
    else calloutFirstLine(tr, ref, parent!);
    return true;
  }
  if (type === 'heading') {
    // Empty heading → deleted, caret to the end of the block above. Heading with text → joins the block above. KX24, K21
    if (!size) removeBlock(tr, ref, true, () => toParagraph(tr, ref));
    else mergeBackward(tr, ref);
    return true;
  }
  if (parentType === 'quote' && !parent!.node.firstChild!.content.size && !prevSibling(doc, ref)) {
    // First child of a quote with an empty title: 2+ children → join the block before the quote; one child → leaves the quote. Q-7
    if (childRefs(parent!).length > 1) mergeBackward(tr, ref, prevVisible(doc, parent!));
    else moveAfterParent(tr, ref, parent!);
    return true;
  }
  // Last child → one level out per press; top level or followed by siblings → join the block above. L-11, KX23, KX25
  if (parent && !nextSibling(doc, ref) && !STRUCTURAL.has(parentType!)) moveAfterParent(tr, ref, parent);
  else mergeBackward(tr, ref);
  return true;
}

/** Deleting the last title character of a quote with children moves the caret to the first child. Q-6 (inference) */
function quoteTitleEmptied(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { $from } = state.selection;
  const content = $from.parent;
  if (content.type.name !== 'quote' || $from.parentOffset !== content.content.size) return false;
  const ref = blockAround($from)!;
  const kids = childRefs(ref);
  if (!kids.length || Array.from(content.textBetween(0, content.content.size, '\n', '￼')).length !== 1) return false;
  const tr = state.tr.delete($from.start(), $from.end());
  const first = { ...kids[0], pos: tr.mapping.map(kids[0].pos) };
  if (hasText(first.node)) tr.setSelection(TextSelection.create(tr.doc, textStart(first)));
  dispatch?.(tr.scrollIntoView());
  return true;
}

/** Backspace. */
export const backspace: Command = (state, dispatch) => {
  if (selectedContainers(state).length) return deleteSelectedBlocks(state, dispatch);
  const { selection } = state;
  if (!selection.empty) { dispatch?.(state.tr.deleteSelection().scrollIntoView()); return true; }
  const { $from } = selection;
  if (!$from.parent.isTextblock) return false;
  if ($from.parentOffset > 0) return quoteTitleEmptied(state, dispatch);
  if ($from.parent.type.name === 'table_cell') return true;
  const ref = blockAround($from);
  if (!ref) return false;
  const tr = state.tr;
  backspaceAtStart(tr, ref);
  if (tr.docChanged || tr.selectionSet) dispatch?.(tr.scrollIntoView());
  return true;
};

/** Delete at the end: pull the next block in document order (own first child first; a callout gives its first line). L-6~L-8, C-7, Q-8 */
export const deleteForward: Command = (state, dispatch) => {
  if (selectedContainers(state).length) return deleteSelectedBlocks(state, dispatch);
  const { selection } = state;
  if (!selection.empty) { dispatch?.(state.tr.deleteSelection().scrollIntoView()); return true; }
  const { $from } = selection;
  const content = $from.parent;
  if (!content.isTextblock) return false;
  if ($from.parentOffset < content.content.size) return false;
  if (content.type.name === 'table_cell') return true;
  const ref = blockAround($from);
  if (!ref) return false;
  const tr = state.tr;
  let next = nextVisible(tr.doc, ref);
  while (next && !hasText(next.node) && ['callout', 'column_list', 'column'].includes(typeOf(next)) && childRefs(next).length) next = childRefs(next)[0];
  if (!next) return true;
  if (!hasText(next.node)) tr.setSelection(BlockSelection.create(tr.doc, [next.pos])); // divider, image… above: select (inference)
  else mergeInto(tr, ref, next);
  dispatch?.(tr.scrollIntoView());
  return true;
};
