import { inset, type Box } from './geometry';

// Where a dragged block lands, from the pointer and the laid-out block under it. Pure (no DOM): the drag
// controller measures the blocks. REA 본문 §9-2, 검수3 D6~D10 (raw t7b_drag, t7c_nest, t7d_drop).

/** One laid-out block container (viewport pixels). */
export type LayoutBlock = {
  pos: number;
  type: string;
  /** The whole `.nb-block` (children included). */
  rect: Box;
  /** Its own row: block top → bottom of its content (children excluded). */
  row: Box;
  /** Where its text starts (list items: after the marker). */
  textLeft: number;
  /** Left/right edge a new first child would get (the first child's own edges when there are children). */
  childLeft: number;
  childRight: number;
  /** Top of the first visible child, or null (none, or a closed toggle). */
  childrenTop: number | null;
  /** Toggle list or toggle heading (open or closed). */
  toggleLike: boolean;
  /** May take dragged blocks as children (schema rule, 설계 §3). */
  canHaveChildren: boolean;
};

export type DropMode = 'before' | 'after' | 'firstChild' | 'lastChild' | 'column';
export type DropPlan = { mode: DropMode; target: number };
export type DropVisual = {
  /** 4px line: horizontal (left, top, width) or vertical (left, top, height). */
  line: { left: number; top: number; length: number; vertical: boolean } | null;
  /** Blue cover: strong over a toggle (drop inside), weak over the callout that will hold the block. */
  cover: { rect: Box; weak: boolean } | null;
};
export type Drop = { plan: DropPlan; visual: DropVisual };

export type DropInput = {
  x: number;
  y: number;
  /** Deepest block under the pointer (by row; the dragged block itself counts too). */
  hit: LayoutBlock;
  /** The hit's parent container, or null at the page top level. */
  parent: LayoutBlock | null;
  /** Columns may be made next to page-level blocks and blocks directly inside a column. */
  columnAllowed: boolean;
  /** The hit is one of the dragged blocks (or inside one): it can only be dropped before/after itself. */
  hitDragged: boolean;
};

const LIST_ITEMS = new Set(['bulleted', 'numbered', 'todo']);
/** Notion draws the line at the boundary (top of the line = boundary y): before = 374 = block top, after = 414 = bottom (raw t7b). */
const lineAt = (left: number, top: number, width: number) => ({ left, top, length: width, vertical: false });

export function computeDrop(input: DropInput): Drop {
  const { x, y, hit, parent } = input;
  const calloutCover = parent?.type === 'callout' ? { rect: inset(parent.rect, 2), weak: true } : null; // 검수3 D9: 0.07 cover (365, w716)
  const before = (): Drop => ({ plan: { mode: 'before', target: hit.pos }, visual: { line: lineAt(hit.rect.left, hit.rect.top, hit.rect.width), cover: calloutCover } });
  const after = (): Drop => ({ plan: { mode: 'after', target: hit.pos }, visual: { line: lineAt(hit.rect.left, hit.rect.bottom, hit.rect.width), cover: calloutCover } });

  // Right of the block by 1px or more: vertical line 4×block height at right + 4; dropping makes columns. 검수3 D10
  if (input.columnAllowed && !input.hitDragged && x >= hit.rect.right + 1) {
    return { plan: { mode: 'column', target: hit.pos }, visual: { line: { left: hit.rect.right + 4, top: hit.rect.top, length: hit.rect.height, vertical: true }, cover: null } };
  }
  if (input.hitDragged) return y < hit.row.top + hit.row.height / 2 ? before() : after();

  // Callout box area (padding, icon) outside its lines: before or after the callout.
  if (hit.type === 'callout') return y < hit.rect.top + hit.rect.height / 2 ? before() : after();

  const onRow = y < hit.row.bottom;
  if (!onRow) return after(); // bottom padding below the children

  // Toggle title: the whole toggle gets the blue cover and the block goes inside (closed: hidden). 검수3 D8.
  // The top quarter still drops before the toggle so a block can be placed above it (inference).
  if (hit.toggleLike) {
    if (y < hit.row.top + hit.row.height / 4) return before();
    return { plan: { mode: 'lastChild', target: hit.pos }, visual: { line: null, cover: { rect: hit.rect, weak: false } } };
  }

  if (y < hit.row.top + hit.row.height / 2) return before();
  // Lower half of a block with visible children: between the text and its first child.
  if (hit.childrenTop !== null) {
    return { plan: { mode: 'firstChild', target: hit.pos }, visual: { line: lineAt(hit.childLeft, hit.childrenTop, hit.childRight - hit.childLeft), cover: null } };
  }
  // List items only: the pointer over or right of the item's text nests one level (never deeper); left of it
  // stays on the same level. Paragraphs never nest (16/16). 검수3 D7, raw t7c_nest
  if (LIST_ITEMS.has(hit.type) && hit.canHaveChildren && x >= hit.textLeft) {
    return { plan: { mode: 'firstChild', target: hit.pos }, visual: { line: lineAt(hit.childLeft, hit.rect.bottom, hit.childRight - hit.childLeft), cover: null } };
  }
  return after();
}

/** Pointer above the first or below the last page block: drop before the first / after the last. */
export function edgeDrop(first: LayoutBlock, last: LayoutBlock, y: number): Drop {
  return y < first.rect.top
    ? { plan: { mode: 'before', target: first.pos }, visual: { line: lineAt(first.rect.left, first.rect.top, first.rect.width), cover: null } }
    : { plan: { mode: 'after', target: last.pos }, visual: { line: lineAt(last.rect.left, last.rect.bottom, last.rect.width), cover: null } };
}
