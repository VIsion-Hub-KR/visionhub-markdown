import { Fragment, Slice, type Node as PMNode, type ResolvedPos } from '@milkdown/kit/prose/model';
import { NodeSelection, PluginKey, Selection, SelectionRange, TextSelection, type Command, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import type { Mappable } from '@milkdown/kit/prose/transform';
import { isBlock, isBlockContent } from '../schema';
import {
  blockAround, blockAt, blocksInRange, commitScope, detach, endOf, hasText, lastVisibleDescendant, mblockOf, nextVisible, openScope,
  prevVisible, resolvePoint, textEnd, textStart, topMost, trackPoint, visibleBlocks, type BlockRef,
} from './structure';

// Block selection (blue cover) over whole containers. REA §3-5 Esc, §4-3, §4-4, 부록6C §4

/** Selection of one or more whole block containers (top-most only, document order). */
export class BlockSelection extends Selection {
  readonly positions: readonly number[];
  /** Containers where a Shift+↑/↓ extension started and currently ends. 부록6C §4-1 */
  readonly anchorBlock: number;
  readonly headBlock: number;

  constructor(doc: PMNode, positions: readonly number[], anchorBlock?: number, headBlock?: number) {
    const sorted = [...new Set(positions)].sort((a, b) => a - b);
    if (!sorted.length) throw new RangeError('BlockSelection needs at least one block');
    const ranges = sorted.map(pos => {
      const node = doc.nodeAt(pos);
      if (!isBlock(node)) throw new RangeError(`No block at ${pos}`);
      return new SelectionRange(doc.resolve(pos), doc.resolve(pos + node.nodeSize));
    });
    const anchor = anchorBlock ?? sorted[0], head = headBlock ?? sorted[sorted.length - 1];
    super(doc.resolve(anchor), doc.resolve(head), ranges);
    this.positions = sorted;
    this.anchorBlock = anchor;
    this.headBlock = head;
  }

  /** Build from any container positions: invalid ones dropped, nested ones folded into their parent. */
  static create(doc: PMNode, positions: readonly number[], anchorBlock?: number, headBlock?: number): BlockSelection {
    const refs = topMost(positions.map(pos => blockAt(doc, pos)).filter((ref): ref is BlockRef => !!ref));
    const keep = refs.map(ref => ref.pos);
    const valid = (pos: number | undefined) => (pos !== undefined && isBlock(doc.nodeAt(pos)) ? pos : undefined);
    return new BlockSelection(doc, keep, valid(anchorBlock) ?? keep[0], valid(headBlock) ?? keep[keep.length - 1]);
  }

  map(doc: PMNode, mapping: Mappable): Selection {
    // The block's start maps to itself even when only its attrs changed (setNodeMarkup), so `deleted` is ignored.
    const mapBlock = (pos: number) => {
      const mapped = mapping.map(pos, 1);
      return isBlock(doc.nodeAt(mapped)) ? mapped : null;
    };
    const positions = this.positions.map(mapBlock).filter((pos): pos is number => pos !== null);
    if (!positions.length) return Selection.near(doc.resolve(Math.min(mapping.map(this.from), doc.content.size)));
    return BlockSelection.create(doc, positions, mapBlock(this.anchorBlock) ?? undefined, mapBlock(this.headBlock) ?? undefined);
  }

  eq(other: Selection): boolean {
    return other instanceof BlockSelection && other.anchorBlock === this.anchorBlock && other.headBlock === this.headBlock
      && other.positions.length === this.positions.length && other.positions.every((pos, i) => pos === this.positions[i]);
  }

  content(): Slice {
    return new Slice(Fragment.from(this.positions.map(pos => this.$from.doc.nodeAt(pos)!)), 0, 0);
  }

  replace(tr: Transaction, content: Slice = Slice.empty) {
    const mapFrom = tr.steps.length;
    for (let i = this.positions.length - 1; i >= 0; i--) {
      const pos = this.positions[i];
      tr.deleteRange(pos, pos + tr.doc.nodeAt(pos)!.nodeSize);
    }
    const at = tr.mapping.slice(mapFrom).map(this.positions[0]);
    if (content.size) tr.replaceRange(at, at, content);
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at, tr.doc.content.size)), -1));
  }

  toJSON() {
    return { type: 'notionBlock', positions: [...this.positions], anchor: this.anchorBlock, head: this.headBlock };
  }

  static fromJSON(doc: PMNode, json: { positions: number[]; anchor?: number; head?: number }): BlockSelection {
    return BlockSelection.create(doc, json.positions, json.anchor, json.head);
  }

  getBookmark() {
    return new BlockBookmark(this.positions, this.anchorBlock, this.headBlock);
  }
}
BlockSelection.prototype.visible = false; // drawn by the `.nb-selection` cover, not the native selection. 설계 §4
Selection.jsonID('notionBlock', BlockSelection);

class BlockBookmark {
  constructor(readonly positions: readonly number[], readonly anchor: number, readonly head: number) {}
  map(mapping: Mappable) {
    return new BlockBookmark(this.positions.map(pos => mapping.map(pos, 1)), mapping.map(this.anchor, 1), mapping.map(this.head, 1));
  }
  resolve(doc: PMNode): Selection {
    const positions = this.positions.filter(pos => pos <= doc.content.size && isBlock(doc.nodeAt(pos)));
    return positions.length ? BlockSelection.create(doc, positions, this.anchor, this.head) : Selection.near(doc.resolve(Math.min(this.positions[0] ?? 0, doc.content.size)));
  }
}

/**
 * No caret and nothing highlighted: Notion's state after turning blocks into a block equation (추가측정 §3-3 T-10, T-14).
 * Sits between blocks. The editor keeps the focus, so ⌘Z still works; typing and editing keys do nothing (keymap.ts);
 * arrows and clicks bring a caret back.
 */
export class NoCaretSelection extends Selection {
  constructor($pos: ResolvedPos) {
    super($pos, $pos);
  }
  map(doc: PMNode, mapping: Mappable): Selection {
    return new NoCaretSelection(doc.resolve(mapping.map(this.head)));
  }
  eq(other: Selection): boolean {
    return other instanceof NoCaretSelection && other.head === this.head;
  }
  toJSON() {
    return { type: 'notionNoCaret', pos: this.head };
  }
  static fromJSON(doc: PMNode, json: { pos: number }): NoCaretSelection {
    return new NoCaretSelection(doc.resolve(json.pos));
  }
  getBookmark() {
    return new NoCaretBookmark(this.head);
  }
}
NoCaretSelection.prototype.visible = false; // hidden native caret (ProseMirror-hideselection)
Selection.jsonID('notionNoCaret', NoCaretSelection);

class NoCaretBookmark {
  constructor(readonly pos: number) {}
  map(mapping: Mappable) { return new NoCaretBookmark(mapping.map(this.pos)); }
  resolve(doc: PMNode): Selection { return new NoCaretSelection(doc.resolve(Math.min(this.pos, doc.content.size))); }
}

/** Containers covered by a block selection (or by a node selection of block content). */
export function selectedContainers(state: EditorState): BlockRef[] {
  const { selection, doc } = state;
  if (selection instanceof BlockSelection) return selection.positions.map(pos => blockAt(doc, pos)!);
  if (selection instanceof NodeSelection && isBlockContent(selection.node)) {
    const ref = blockAround(doc.resolve(selection.from));
    return ref ? [ref] : [];
  }
  return [];
}

/** Blocks a block-level command acts on: the selected blocks, else the top-most blocks touched by the text selection. */
export function targetContainers(state: EditorState): BlockRef[] {
  const selected = selectedContainers(state);
  if (selected.length) return selected;
  const { selection, doc } = state;
  if (selection.empty) {
    const ref = blockAround(selection.$from);
    return ref ? [ref] : [];
  }
  return topMost(blocksInRange(doc, selection.from, selection.to));
}

/** The blocks to move as one unit: consecutive siblings (a text range is widened to its common parent level). */
export function selectedSiblingRun(state: EditorState): BlockRef[] | null {
  const { selection, doc } = state;
  const selected = topMost(selectedContainers(state));
  if (selected.length) {
    const ok = selected.every((ref, i) => !i || (ref.depth === selected[0].depth && ref.pos === endOf(selected[i - 1])));
    return ok ? selected : null;
  }
  let a = blockAround(selection.$from), b = blockAround(selection.$to);
  if (!a || !b) return null;
  const ancestorAt = (ref: BlockRef, depth: number): BlockRef => {
    if (depth === ref.depth) return ref;
    const $pos = doc.resolve(ref.pos);
    return { node: $pos.node(depth), pos: $pos.before(depth), depth };
  };
  let depth = Math.min(a.depth, b.depth);
  a = ancestorAt(a, depth); b = ancestorAt(b, depth);
  while (depth > 1 && doc.resolve(a.pos).node(depth - 1) !== doc.resolve(b.pos).node(depth - 1)) {
    depth -= 2;
    a = ancestorAt(a, depth); b = ancestorAt(b, depth);
  }
  const run = [a];
  for (let current = a; current.pos < b.pos;) {
    current = blockAt(doc, endOf(current))!;
    run.push(current);
  }
  return run;
}

export function selectBlocks(tr: Transaction, positions: number[]) {
  return tr.setSelection(BlockSelection.create(tr.doc, positions));
}

/** Caret at the end of a container's own text (a callout: the end of its last line). */
function caretAtEnd(tr: Transaction, ref: BlockRef): boolean {
  const target = hasText(ref.node) ? ref : lastVisibleDescendant(ref);
  if (!hasText(target.node)) return false;
  tr.setSelection(TextSelection.create(tr.doc, textEnd(target)));
  return true;
}

/** Esc: select the caret block; in code first jump to the code start; Esc on a block selection clears it. REA §3-5, 추가측정 L-27, C-15 */
export const selectBlock: Command = (state, dispatch) => {
  const { selection, doc } = state;
  if (selection instanceof BlockSelection) {
    if (dispatch) {
      const tr = state.tr;
      if (!caretAtEnd(tr, blockAt(doc, selection.positions[0])!)) tr.setSelection(Selection.near(doc.resolve(selection.from)));
      dispatch(tr);
    }
    return true;
  }
  const { $from } = selection;
  if (selection.empty && $from.parent.type.name === 'code_block' && $from.parentOffset > 0) {
    dispatch?.(state.tr.setSelection(TextSelection.create(doc, $from.start())));
    return true;
  }
  const refs = targetContainers(state);
  if (!refs.length) return false;
  dispatch?.(state.tr.setSelection(BlockSelection.create(doc, refs.map(ref => ref.pos))));
  return true;
};

/** Shift+↑/↓ on a block selection: grow or shrink from the head block. 부록6C §4-1 */
export function extendBlockSelection(dir: 1 | -1): Command {
  return (state, dispatch) => {
    const { selection, doc } = state;
    if (!(selection instanceof BlockSelection)) return false;
    const order = visibleBlocks(doc);
    const indexOf = (pos: number) => order.findIndex(ref => ref.pos === pos);
    let anchor = indexOf(selection.anchorBlock), head = indexOf(selection.headBlock);
    if (anchor < 0 || head < 0) { anchor = indexOf(selection.positions[0]); head = indexOf(selection.positions[selection.positions.length - 1]); }
    if (anchor < 0 || head < 0) return false;
    let next: number;
    if (dir > 0 && head >= anchor) {
      const end = endOf(order[head]);
      next = order.findIndex((ref, i) => i > head && ref.pos >= end); // children are already inside the head block
    } else next = head + dir;
    if (next < 0 || next >= order.length) return true;
    const range = order.slice(Math.min(anchor, next), Math.max(anchor, next) + 1);
    dispatch?.(state.tr.setSelection(BlockSelection.create(doc, topMost(range).map(ref => ref.pos), order[anchor].pos, order[next].pos)).scrollIntoView());
    return true;
  };
}

/** ↑/↓ on a block selection: select the block above / below instead. 부록1 §3.3 "다른 블록 선택" */
export function moveBlockSelection(dir: 1 | -1): Command {
  return (state, dispatch) => {
    const { selection, doc } = state;
    if (!(selection instanceof BlockSelection)) return false;
    const order = visibleBlocks(doc);
    const edge = dir > 0 ? selection.positions[selection.positions.length - 1] : selection.positions[0];
    const index = order.findIndex(ref => ref.pos === edge);
    const target = order[index + dir];
    if (index < 0 || !target) return true;
    dispatch?.(state.tr.setSelection(BlockSelection.create(doc, [target.pos])).scrollIntoView());
    return true;
  };
}

/** Nearest visible block with text above `ref` (skips dividers, images, empty callouts). */
export function prevTextBlock(doc: PMNode, ref: BlockRef): BlockRef | null {
  let current = prevVisible(doc, ref);
  while (current && !hasText(current.node)) current = prevVisible(doc, current);
  return current;
}
export function nextTextBlock(doc: PMNode, ref: BlockRef): BlockRef | null {
  let current = nextVisible(doc, ref, false);
  while (current && !hasText(current.node)) current = nextVisible(doc, current);
  return current;
}

/** Delete selected blocks with their children; caret goes to the end of the block above. REA §4-3 "선택한 블록에서 Backspace" */
export const deleteSelectedBlocks: Command = (state, dispatch) => {
  const refs = topMost(selectedContainers(state));
  if (!refs.length) return false;
  if (!dispatch) return true;
  const { doc } = state;
  const tr = state.tr;
  const scope = openScope(doc, refs.map(ref => ref.pos));
  const above = prevTextBlock(doc, refs[0]);
  const below = above ? null : nextTextBlock(doc, refs[refs.length - 1]);
  const anchor = above ?? below;
  const point = anchor ? trackPoint(scope, doc, above ? textEnd(above) : textStart(below!)) : null;
  for (const ref of refs) detach(mblockOf(scope, ref));
  const mapFrom = tr.steps.length;
  const positions = commitScope(tr, scope);
  const at = point ? resolvePoint(tr, positions, point, mapFrom) : null;
  tr.setSelection(at !== null ? TextSelection.create(tr.doc, at) : Selection.atStart(tr.doc));
  dispatch(tr.scrollIntoView());
  return true;
};

/** Enter on a selected block: caret at the end of its text. 부록1 §3.3 "블록 선택 상태 enter" */
export const editSelectedBlock: Command = (state, dispatch) => {
  const refs = selectedContainers(state);
  if (!refs.length) return false;
  const tr = state.tr;
  if (caretAtEnd(tr, refs[0])) { dispatch?.(tr.scrollIntoView()); return true; }
  // No text (divider, image…): open an empty text block right below it.
  const block = state.schema.nodes.block.create(null, state.schema.nodes.paragraph.create());
  const at = endOf(refs[0]);
  tr.insert(at, block).setSelection(TextSelection.create(tr.doc, at + 2));
  dispatch?.(tr.scrollIntoView());
  return true;
};

// ⌘A: 1st = the block's text, 2nd = every top-level block, 3rd = no change. Code: all ↔ caret at start. REA §4-3 K12, 부록6D D2-08
export const selectAllKey = new PluginKey<number>('notionSelectAll');
export const selectAllState = {
  init: () => 0,
  apply: (tr: Transaction, value: number) => {
    const meta = tr.getMeta(selectAllKey);
    if (meta !== undefined) return meta as number;
    return tr.docChanged || tr.selectionSet ? 0 : value;
  },
};

export const selectAll: Command = (state, dispatch) => {
  const { selection, doc } = state;
  const stage = selectAllKey.getState(state) ?? 0;
  const everything = () => {
    const positions: number[] = [];
    doc.forEach((_, offset) => positions.push(offset));
    dispatch?.(state.tr.setSelection(BlockSelection.create(doc, positions)).setMeta(selectAllKey, 2));
    return true;
  };
  if (!(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to) || !selection.$from.parent.isTextblock) return everything();
  const { $from } = selection;
  const start = $from.start(), end = $from.end();
  const whole = selection.from === start && selection.to === end;
  if ($from.parent.type.name === 'code_block') {
    const tr = state.tr.setSelection(whole && end > start ? TextSelection.create(doc, start) : TextSelection.create(doc, start, end));
    dispatch?.(tr.setMeta(selectAllKey, 1));
    return true;
  }
  if (whole && (end > start || stage === 1)) return everything();
  dispatch?.(state.tr.setSelection(TextSelection.create(doc, start, end)).setMeta(selectAllKey, 1));
  return true;
};
