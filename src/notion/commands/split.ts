import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { TextSelection, type Command, type Transaction } from '@milkdown/kit/prose/state';
import { LIST_TYPES } from '../schema';
import { BlockSelection, editSelectedBlock, selectedContainers } from './selection';
import {
  blockAround, caretIn, cellPosition, commitScope, endOf, insertAfter, insertAt, isToggleLike, mblockOf, moveAfterParent, newMBlock,
  nextSibling, openScope, parentBlock, setChildren, textToInline, toParagraph, typeOf, type BlockRef,
} from './structure';

// Enter and Shift+Enter. REA §4-3 키 동작, 추가측정 §3-1 (C-1~C-6), §3-2 (Q-1~Q-3), §3-6 (L-1~L-5, L-9, L-16, L-17, L-23, L-24)

/** Content of the block that receives the text after the caret. Same type for text/lists (to-do unchecked), text otherwise. */
function tailFor(content: PMNode, keepColor: boolean, inline = content.type.schema.nodes.paragraph.create().content): PMNode {
  const { nodes } = content.type.schema;
  const color = keepColor ? content.attrs.color : null;
  switch (content.type.name) {
    // New list items carry no 목록 형식: they show the run's first item format (numbering.ts). [측정 2026-12-02 메인 세션 M3]
    case 'bulleted': return nodes.bulleted.create({ color, format: null }, inline);
    case 'numbered': return nodes.numbered.create({ color, format: null }, inline);
    case 'todo': return nodes.todo.create({ color, checked: false }, inline); // KX18 L-5, KX14
    case 'toggle': return nodes.toggle.create({ color, open: false }, inline); // closed toggle → closed sibling. KX34
    case 'paragraph': return nodes.paragraph.create({ color }, inline);
    default: return nodes.paragraph.create(null, inline); // heading, quote, toggle heading → text. KX10, KX40, KX37
  }
}

/** Offset-0 Enter: an empty block above, caret stays at the start. Text above; a list item gets an empty item of its kind
 *  above and keeps its children. L-3, C-2, KX41, KX53, [측정 2026-12-02 메인 세션 M1]
 *  The empty list item above takes the item's 목록 형식 too (i. ii. / ▪ ▪). [측정 2026-12-02 메인 세션 M5] */
function insertAbove(tr: Transaction, ref: BlockRef, content: PMNode) {
  const schema = content.type.schema;
  const tail = tailFor(content, false);
  const formatted = content.type.name === 'bulleted' || content.type.name === 'numbered';
  const above = LIST_TYPES.has(content.type.name) || content.type.name === 'toggle'
    ? (formatted ? tail.type.create({ ...tail.attrs, format: content.attrs.format }) : tail)
    : schema.nodes.paragraph.create();
  const block = schema.nodes.block.create(null, above);
  const offset = tr.selection.$from.parentOffset;
  tr.insert(ref.pos, block);
  tr.setSelection(TextSelection.create(tr.doc, ref.pos + block.nodeSize + 2 + offset));
}

function cellEnter(tr: Transaction): boolean {
  // Enter in a table cell moves to the cell below (caret at its end); never adds a row. 부록6D D1-05, D1-08
  const { $from } = tr.selection;
  const d = $from.depth;
  const table = $from.node(d - 2);
  const below = cellPosition(table, $from.start(d - 2), $from.index(d - 2) + 1, $from.index(d - 1));
  if (below !== null) tr.setSelection(TextSelection.create(tr.doc, below + 1 + tr.doc.nodeAt(below)!.content.size));
  return true;
}

function codeNewline(tr: Transaction) {
  // Enter in code = newline that keeps the previous line's indentation. L-23, 부록6D D2-07
  const { $from } = tr.selection;
  const before = $from.parent.textContent.slice(0, $from.parentOffset);
  const indent = /^[\t ]*/.exec(before.slice(before.lastIndexOf('\n') + 1))![0];
  tr.insertText('\n' + indent);
}

function enterAt(tr: Transaction): boolean {
  const { $from } = tr.selection;
  const content = $from.parent;
  if (!content.isTextblock) return false;
  const type = content.type.name;
  if (type === 'table_cell') return cellEnter(tr);
  if (type === 'code_block') { codeNewline(tr); return true; }
  const ref = blockAround($from);
  if (!ref) return false;
  if (type === 'equation') { tr.setSelection(BlockSelection.create(tr.doc, [ref.pos])); return true; } // 부록6D D6-03 Enter = done, block selected
  const doc = tr.doc;
  const offset = $from.parentOffset, size = content.content.size;
  const parent = parentBlock(doc, ref);
  const parentType = parent ? typeOf(parent) : null;
  const last = !nextSibling(doc, ref);
  const columnChild = parentType === 'column' || parentType === 'column_list';

  if (size === 0 && LIST_TYPES.has(type)) {
    // Empty list item: top level or followed by siblings → text in place; last child → one level out (same kind). KX21 L-9
    if (!parent || !last || columnChild) toParagraph(tr, ref);
    else moveAfterParent(tr, ref, parent);
    return true;
  }
  if (size === 0 && parentType === 'callout' && last) { moveAfterParent(tr, ref, parent!); return true; } // C-4, C-5
  if (size === 0 && type === 'quote') { toParagraph(tr, ref); return true; } // 빈 인용 Enter → 텍스트. K2
  if (offset === 0 && !(isToggleLike(content) && size === 0)) { insertAbove(tr, ref, content); return true; } // L-3, C-6

  const scope = openScope(doc, [ref.pos]);
  const m = mblockOf(scope, ref);
  const tailInline = content.content.cut(offset);
  const middle = offset < size;
  m.content = content.cut(0, offset);
  let tail;
  if (isToggleLike(content)) {
    if (content.attrs.open) {
      // Open toggle: the new text becomes its first child (before existing children). L-16, L-17
      tail = newMBlock(content.type.schema.nodes.paragraph.create(null, tailInline));
      insertAt(m, 0, tail);
    } else {
      // Closed toggle: a closed toggle sibling (toggle heading: text sibling); hidden children stay. L-16, L-17
      tail = newMBlock(tailFor(content, middle, tailInline));
      insertAfter(m, tail);
    }
  } else if (type === 'quote') {
    // Quote: text after the caret leaves as a sibling text block that takes all the quote's children. Q-1, Q-2
    tail = newMBlock(tailFor(content, false, tailInline), m.children);
    setChildren(m, []);
    insertAfter(m, tail);
  } else if (type === 'heading') {
    tail = newMBlock(tailFor(content, false, tailInline));
    insertAfter(m, tail);
  } else {
    // Text and lists: the new block takes the children (end and middle alike). L-1, L-2, C-1, C-3
    tail = newMBlock(tailFor(content, middle, tailInline), m.children);
    setChildren(m, []);
    insertAfter(m, tail);
  }
  const positions = commitScope(tr, scope);
  caretIn(tr, positions.get(tail)!, 0);
  return true;
}

/** Enter. */
export const splitBlock: Command = (state, dispatch) => {
  if (selectedContainers(state).length) return editSelectedBlock(state, dispatch);
  const tr = state.tr;
  if (!state.selection.empty) tr.deleteSelection();
  if (!enterAt(tr)) return false;
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** Shift+Enter: line break inside the block; in code it leaves the block. L-24, KX72, V2 #13 */
export const softBreak: Command = (state, dispatch) => {
  if (selectedContainers(state).length) return false;
  const tr = state.tr;
  if (!state.selection.empty) tr.deleteSelection();
  const { $from } = tr.selection;
  const content = $from.parent;
  if (!content.isTextblock) return false;
  const schema = content.type.schema;
  if (content.type.name === 'code_block') {
    const ref = blockAround($from)!;
    const offset = $from.parentOffset, size = content.content.size;
    const tail = content.textBetween(offset, size);
    // End: empty text below. Middle: code ends at the caret, the rest becomes a text block below (newlines → <br />).
    if (offset < size) tr.delete($from.pos, $from.end());
    const at = endOf({ ...ref, node: tr.doc.nodeAt(ref.pos)! });
    tr.insert(at, schema.nodes.block.create(null, schema.nodes.paragraph.create(null, textToInline(schema, tail))));
    tr.setSelection(TextSelection.create(tr.doc, at + 2));
  } else if (content.type.name === 'equation') {
    tr.insertText('\n'); // 부록6D D6-03 Shift+Enter = newline in the TeX
  } else {
    tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView();
  }
  dispatch?.(tr.scrollIntoView());
  return true;
};
