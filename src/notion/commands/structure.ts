import { Fragment, type Node as PMNode, type ResolvedPos, type Schema } from '@milkdown/kit/prose/model';
import { TextSelection, type Transaction } from '@milkdown/kit/prose/state';
import { canContainChild, childBlocks, contentOf, createBlock, isBlock, newBlockId } from '../schema';

// Block-tree helpers shared by every editing command. Depth words follow the REA: the page top level is
// depth 0 ("level" here); a child block is one deeper. 추가측정 §2 "깊이"

/** A block container in a document: the node, the position before it and its resolved depth. */
export type BlockRef = { node: PMNode; pos: number; depth: number };

export const levelOf = (ref: BlockRef) => (ref.depth - 1) / 2;
export const typeOf = (ref: BlockRef) => contentOf(ref.node).type.name;
/** Position of the first inline position of the container's content node. */
export const textStart = (ref: BlockRef) => ref.pos + 2;
export const endOf = (ref: BlockRef) => ref.pos + ref.node.nodeSize;
/** Position right after the container's own text (before its children). */
export const textEnd = (ref: BlockRef) => ref.pos + contentOf(ref.node).nodeSize;

/** Nearest block container around a resolved position. */
export function blockAround($pos: ResolvedPos): BlockRef | null {
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (isBlock(node)) return { node, pos: $pos.before(d), depth: d };
  }
  return null;
}

/** The container that starts exactly at `pos`. */
export function blockAt(doc: PMNode, pos: number): BlockRef | null {
  const $pos = doc.resolve(pos);
  const node = $pos.nodeAfter;
  return isBlock(node) ? { node, pos, depth: $pos.depth + 1 } : null;
}

export function parentBlock(doc: PMNode, ref: BlockRef): BlockRef | null {
  if (ref.depth < 3) return null;
  const $pos = doc.resolve(ref.pos);
  return { node: $pos.node(ref.depth - 2), pos: $pos.before(ref.depth - 2), depth: ref.depth - 2 };
}

export function prevSibling(doc: PMNode, ref: BlockRef): BlockRef | null {
  const before = doc.resolve(ref.pos).nodeBefore;
  return isBlock(before) ? { node: before, pos: ref.pos - before.nodeSize, depth: ref.depth } : null;
}

export function nextSibling(doc: PMNode, ref: BlockRef): BlockRef | null {
  const after = doc.resolve(endOf(ref)).nodeAfter;
  return isBlock(after) ? { node: after, pos: endOf(ref), depth: ref.depth } : null;
}

export function childRefs(ref: BlockRef): BlockRef[] {
  const out: BlockRef[] = [];
  let pos = ref.pos + 1 + contentOf(ref.node).nodeSize + 1;
  for (const child of childBlocks(ref.node)) {
    out.push({ node: child, pos, depth: ref.depth + 2 });
    pos += child.nodeSize;
  }
  return out;
}

/** Closed toggles and closed toggle headings hide their children. REA §4-3 토글 */
export function childrenHidden(block: PMNode): boolean {
  const content = contentOf(block);
  return (content.type.name === 'toggle' || (content.type.name === 'heading' && !!content.attrs.toggle)) && !content.attrs.open;
}
export const isToggleLike = (content: PMNode) => content.type.name === 'toggle' || (content.type.name === 'heading' && !!content.attrs.toggle);

export function lastVisibleDescendant(ref: BlockRef): BlockRef {
  let current = ref;
  for (;;) {
    if (childrenHidden(current.node)) return current;
    const kids = childRefs(current);
    if (!kids.length) return current;
    current = kids[kids.length - 1];
  }
}

/** Block drawn right above `ref` (previous sibling's last visible descendant, else the parent). V2 #10 */
export function prevVisible(doc: PMNode, ref: BlockRef): BlockRef | null {
  const prev = prevSibling(doc, ref);
  return prev ? lastVisibleDescendant(prev) : parentBlock(doc, ref);
}

/** Next block in document order: own first visible child, else the next sibling of the nearest ancestor. */
export function nextVisible(doc: PMNode, ref: BlockRef, intoChildren = true): BlockRef | null {
  if (intoChildren && !childrenHidden(ref.node)) {
    const kids = childRefs(ref);
    if (kids.length) return kids[0];
  }
  for (let current: BlockRef | null = ref; current; current = parentBlock(doc, current)) {
    const next = nextSibling(doc, current);
    if (next) return next;
  }
  return null;
}

/** Every visible container in document order (closed toggle children and bare columns skipped). */
export function visibleBlocks(doc: PMNode): BlockRef[] {
  const out: BlockRef[] = [];
  const walk = (node: PMNode, pos: number, depth: number) => {
    const ref = { node, pos, depth };
    if (contentOf(node).type.name !== 'column') out.push(ref);
    if (!childrenHidden(node)) for (const child of childRefs(ref)) walk(child.node, child.pos, child.depth);
  };
  let pos = 0;
  doc.forEach(block => { walk(block, pos, 1); pos += block.nodeSize; });
  return out;
}

/** Reduce containers to the top-most ones (drop those inside another listed container), in document order. */
export function topMost(refs: BlockRef[]): BlockRef[] {
  const sorted = [...refs].sort((a, b) => a.pos - b.pos);
  const out: BlockRef[] = [];
  let coverEnd = -1;
  for (const ref of sorted) {
    if (ref.pos < coverEnd) continue;
    out.push(ref);
    coverEnd = endOf(ref);
  }
  return out;
}

/** Containers whose content node lies in [from, to] (each textblock touched by a text range). */
export function blocksInRange(doc: PMNode, from: number, to: number): BlockRef[] {
  const out: BlockRef[] = [];
  doc.nodesBetween(from, Math.max(from, to), (node, pos) => {
    if (!isBlock(node)) return true;
    const inlineStart = pos + 2, inlineEnd = pos + contentOf(node).nodeSize;
    if (inlineStart <= to && inlineEnd >= from) out.push(blockAt(doc, pos)!);
    return true;
  });
  if (!out.length) { const ref = blockAround(doc.resolve(from)); if (ref) out.push(ref); }
  return out;
}

/** Whether `ref`'s content offers text (an inline caret target). */
export const hasText = (block: PMNode) => contentOf(block).isTextblock;

/** May blocks be nested under `parent` by Tab? Callouts and columns are excluded. 추가측정 L-19, OP23 */
export function acceptsIndent(parent: PMNode, child: PMNode): boolean {
  const type = contentOf(parent).type.name;
  if (type === 'callout' || type === 'column_list' || type === 'column') return false;
  return canContainChild(parent, child);
}

// ---------------------------------------------------------------------------------------------
// Mutable tree. Structural edits copy the affected sibling run into plain objects, edit them, then
// write the run back with one replace step. Content nodes are reused, so text, marks and ids survive.

export type MBlock = { id: string; content: PMNode; children: MBlock[]; parent: MBlock | null };

export function toMBlock(node: PMNode, parent: MBlock | null): MBlock {
  const m: MBlock = { id: node.attrs.id, content: contentOf(node), children: [], parent };
  m.children = childBlocks(node).map(child => toMBlock(child, m));
  return m;
}

export function newMBlock(content: PMNode, children: MBlock[] = []): MBlock {
  const m: MBlock = { id: newBlockId(), content, children: [], parent: null };
  setChildren(m, children);
  return m;
}

export function setChildren(m: MBlock, children: MBlock[]) {
  m.children = children;
  for (const child of children) child.parent = m;
}
export const indexIn = (m: MBlock) => m.parent!.children.indexOf(m);
export function detach(m: MBlock) {
  const parent = m.parent!;
  parent.children.splice(parent.children.indexOf(m), 1);
  m.parent = null;
}
export function insertAt(parent: MBlock, index: number, ...items: MBlock[]) {
  for (const item of items) item.parent = parent;
  parent.children.splice(index, 0, ...items);
}
export function insertAfter(ref: MBlock, ...items: MBlock[]) {
  insertAt(ref.parent!, indexIn(ref) + 1, ...items);
}
/** Remove `m` and put its children in its place (same depth). 추가측정 L-7, L-12 */
export function removeAndHoist(m: MBlock) {
  const parent = m.parent!, index = indexIn(m);
  parent.children.splice(index, 1);
  insertAt(parent, index, ...m.children);
  m.parent = null;
}

export type Scope = { root: MBlock; from: number; to: number; depth: number; whole: boolean; byContent: Map<PMNode, MBlock> };

/** Open the shortest sibling run (in the deepest common parent) that contains every given container. */
export function openScope(doc: PMNode, positions: number[]): Scope {
  const resolved = positions.map(pos => doc.resolve(pos));
  let depth = Math.min(...resolved.map($pos => $pos.depth));
  const same = (d: number) => resolved.every($pos => $pos.node(d) === resolved[0].node(d));
  while (depth > 0 && (depth % 2 === 1 || !same(depth))) depth--;
  const indexes = resolved.map($pos => $pos.index(depth));
  const first = Math.min(...indexes), last = Math.max(...indexes);
  const $any = resolved[0];
  const parent = $any.node(depth);
  const from = $any.posAtIndex(first, depth), to = $any.posAtIndex(last + 1, depth);
  const root: MBlock = { id: '', content: parent, children: [], parent: null };
  const run: PMNode[] = [];
  for (let i = first; i <= last; i++) run.push(parent.child(i));
  setChildren(root, run.map(node => toMBlock(node, root)));
  const byContent = new Map<PMNode, MBlock>();
  const index = (m: MBlock) => { byContent.set(m.content, m); m.children.forEach(index); };
  root.children.forEach(index);
  return { root, from, to, depth, whole: first === 0 && last === parent.childCount - 1, byContent };
}

/** Write the run back. Returns the new position of every container written. */
export function commitScope(tr: Transaction, scope: Scope): Map<MBlock, number> {
  const positions = new Map<MBlock, number>();
  if (!scope.root.children.length && scope.whole) {
    // A `children` node may not be empty: drop it. The page keeps one empty text block.
    if (scope.depth > 0) { tr.delete(scope.from - 1, scope.to + 1); return positions; }
    insertAt(scope.root, 0, newMBlock(tr.doc.type.schema.nodes.paragraph.create()));
  }
  const build = (m: MBlock, at: number): PMNode => {
    positions.set(m, at);
    let inner = at + 1 + m.content.nodeSize + 1;
    const kids = m.children.map(child => {
      const node = build(child, inner);
      inner += node.nodeSize;
      return node;
    });
    return createBlock(m.content, kids, m.id || newBlockId());
  };
  let pos = scope.from;
  const nodes = scope.root.children.map(m => {
    const node = build(m, pos);
    pos += node.nodeSize;
    return node;
  });
  tr.replaceWith(scope.from, scope.to, nodes);
  return positions;
}

export function mblockOf(scope: Scope, ref: BlockRef): MBlock {
  const m = scope.byContent.get(contentOf(ref.node));
  if (!m) throw new Error('block outside scope');
  return m;
}

/** Caret inside the content of the container now at `pos` (offset clamped; "end" = after the text). */
export function caretIn(tr: Transaction, pos: number, offset: number | 'end' = 0) {
  const content = tr.doc.nodeAt(pos + 1)!;
  const size = content.content.size;
  const at = offset === 'end' ? size : Math.max(0, Math.min(offset, size));
  tr.setSelection(TextSelection.create(tr.doc, pos + 2 + at));
}

/** A position remembered across a scope rewrite: inside a rewritten block, or mapped when outside. */
export type Point = { m: MBlock; offset: number } | { pos: number };

export function trackPoint(scope: Scope, doc: PMNode, pos: number): Point {
  const $pos = doc.resolve(pos);
  const m = $pos.parent.isTextblock ? scope.byContent.get($pos.parent) : undefined;
  return m ? { m, offset: $pos.parentOffset } : { pos };
}

export function resolvePoint(tr: Transaction, positions: Map<MBlock, number>, point: Point, mapFrom = 0): number | null {
  if ('pos' in point) return tr.mapping.slice(mapFrom).map(point.pos);
  const pos = positions.get(point.m);
  if (pos === undefined) return null;
  return pos + 2 + Math.min(point.offset, tr.doc.nodeAt(pos + 1)!.content.size);
}

/** Records the text selection as (block, offset) pairs so it survives a scope rewrite. */
export class SelectionTracker {
  private points: [Point, Point] | null;
  private mapFrom: number;
  constructor(tr: Transaction, scope: Scope) {
    const selection = tr.selection;
    this.mapFrom = tr.steps.length;
    this.points = selection instanceof TextSelection ? [trackPoint(scope, tr.doc, selection.anchor), trackPoint(scope, tr.doc, selection.head)] : null;
  }
  restore(tr: Transaction, positions: Map<MBlock, number>): boolean {
    if (!this.points) return false;
    const anchor = resolvePoint(tr, positions, this.points[0], this.mapFrom), head = resolvePoint(tr, positions, this.points[1], this.mapFrom);
    if (anchor === null || head === null) return false;
    tr.setSelection(TextSelection.create(tr.doc, anchor, head));
    return true;
  }
}

/** Copy a content node into a fresh instance (keeps attrs, inline content and marks). */
export const freshContent = (content: PMNode) => content.type.create(content.attrs, content.content, content.marks);

/** Plain text → inline nodes; "\n" becomes a hard break (code text leaving a code block). 추가측정 L-24 */
export function textToInline(schema: Schema, text: string): PMNode[] {
  const out: PMNode[] = [];
  text.split('\n').forEach((part, i) => {
    if (i) out.push(schema.nodes.hard_break.create());
    if (part) out.push(schema.text(part));
  });
  return out;
}

/** Inline content → plain text for code/equation targets: hard break → "\n", inline equation → its TeX. 추가측정 T-5, T-10 */
export function inlineToText(content: PMNode | Fragment): string {
  let text = '';
  content.forEach(node => {
    if (node.isText) text += node.text;
    else if (node.type.name === 'hard_break') text += '\n';
    else if (node.type.name === 'equation_inline') text += node.attrs.tex;
    else if (node.type.name === 'raw_inline') text += node.attrs.source;
  });
  return text;
}

/** Table cell helpers (Notion tables never merge cells). 부록6D D1 */
export function cellPosition(table: PMNode, tableStart: number, row: number, col: number): number | null {
  if (row < 0 || row >= table.childCount) return null;
  let pos = tableStart;
  for (let r = 0; r < row; r++) pos += table.child(r).nodeSize;
  const rowNode = table.child(row);
  if (col < 0 || col >= rowNode.childCount) return null;
  pos += 1;
  for (let c = 0; c < col; c++) pos += rowNode.child(c).nodeSize;
  return pos;
}

/** Same block (id, type, children) moved right after its parent. KX21 L-9, KX54 C-4/C-5, L-11 */
export function moveAfterParent(tr: Transaction, ref: BlockRef, parent: BlockRef) {
  const offset = tr.selection.$from.parent === ref.node.firstChild ? tr.selection.$from.parentOffset : 0;
  const scope = openScope(tr.doc, [parent.pos]);
  const m = mblockOf(scope, ref), p = mblockOf(scope, parent);
  detach(m);
  insertAfter(p, m);
  const positions = commitScope(tr, scope);
  caretIn(tr, positions.get(m)!, offset);
}

/** Change the block's kind to text in place (keeps block color, children and the caret). */
export function toParagraph(tr: Transaction, ref: BlockRef) {
  const content = ref.node.firstChild!;
  if (content.type.name === 'code_block' || content.type.name === 'equation') {
    tr.replaceWith(ref.pos + 1, ref.pos + 1 + content.nodeSize, content.type.schema.nodes.paragraph.create({ color: content.attrs.color }, textToInline(content.type.schema, content.textContent)));
    tr.setSelection(TextSelection.create(tr.doc, ref.pos + 2));
    return;
  }
  tr.setNodeMarkup(ref.pos + 1, content.type.schema.nodes.paragraph, { color: content.attrs.color });
}

/** `target`'s text followed by `source`'s text (plain text when either side is code or an equation). */
export function appendInline(target: PMNode, source: PMNode): PMNode {
  const schema = target.type.schema;
  const plainTarget = target.type.spec.code, plainSource = source.type.spec.code;
  if (plainTarget) {
    const text = inlineToText(source);
    return text ? target.copy(target.content.append(Fragment.from(schema.text(text)))) : target;
  }
  const extra = plainSource ? Fragment.fromArray(textToInline(schema, source.textContent)) : source.content;
  return target.copy(target.content.append(extra));
}

