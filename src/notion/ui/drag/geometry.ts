// Pure geometry of the block UI (handle, block menu, drag). Viewport (client) pixels; the components convert to
// `.nb-overlay` coordinates. REA 본문 §3-1·§3-2·§7·§9-2, 추가측정 §3-8, 검수3 B5·B9·D1·D10, 검증 V1 #5·#6, V2 #5.

export type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
export type Size = { width: number; height: number };
/** Window size; `left` = left edge of the visible editor area (cards past it are cut off by the scroll area). */
export type Viewport = Size & { left?: number };
export type Placed = { left: number; top: number; placement: 'left' | 'right' | 'bottom-start' | 'top-start' | 'point' | 'point-top' };

export const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height, right: left + width, bottom: top + height });
export const toBox = (rect: { left: number; top: number; width: number; height: number }): Box => box(rect.left, rect.top, rect.width, rect.height);
export const inset = (b: Box, by: number): Box => box(b.left + by, b.top + by, Math.max(0, b.width - by * 2), Math.max(0, b.height - by * 2));
export const intersects = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
/** Rectangle spanned by two points (marquee). */
export const spanBox = (x1: number, y1: number, x2: number, y2: number): Box => box(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));

// ── handle ────────────────────────────────────────────────────────

/** + 24×24 and ⋮⋮ 18×24; ⋮⋮ left = block left − 28 (quote children − 47); + sits 24px left of ⋮⋮. H-4, H-5, 본문 §3-1 */
export const HANDLE = { plus: 24, drag: 18, height: 24, offset: 28, quoteChildOffset: 47 } as const;
/** The handle shows while the pointer is left of block left + 70% of the block width. H-1, V1 #5 */
export const HANDLE_ZONE = 0.7;

/**
 * Whether the pointer keeps the handle of `block` visible. Right of 70% is Notion's comment-button area (no
 * comments in this app: nothing shows there). Left of the page's top-level handle the handle hides too
 * (검수4 b08: pointer at x 120 with the block at 363 → hidden).
 */
export function inHandleZone(x: number, block: { left: number; width: number }, pageLeft: number): boolean {
  return x <= block.left + block.width * HANDLE_ZONE && x >= pageLeft - HANDLE.offset - HANDLE.plus;
}

/** Vertical anchor of the handle: first text line (centred, 24 = paragraph line), callout box top, or the block centre. */
export type HandleAnchor =
  | { kind: 'line'; lineTop: number; lineHeight: number }
  | { kind: 'top'; top: number }
  | { kind: 'center'; blockTop: number; blockHeight: number };

/**
 * Top of the handle. Paragraph: line top (block + 8, 검수3 H3). Heading 2: text box + 5.5 = line centred (부록6D D10).
 * Callout: box top = block + 8 (H-6, V1 #6). Divider: block centre ("블록 위 −5", 부록6D D9).
 */
export function handleTop(anchor: HandleAnchor): number {
  if (anchor.kind === 'line') return anchor.lineTop + (anchor.lineHeight - HANDLE.height) / 2;
  if (anchor.kind === 'center') return anchor.blockTop + (anchor.blockHeight - HANDLE.height) / 2;
  return anchor.top;
}

/** Left/top of the `.nb-handle` row (+ then ⋮⋮) for a block. */
export function handleOrigin(blockLeft: number, top: number, quoteChild: boolean): { left: number; top: number } {
  return { left: blockLeft - (quoteChild ? HANDLE.quoteChildOffset : HANDLE.offset) - HANDLE.plus, top };
}

// ── menus ─────────────────────────────────────────────────────────

/** Menus keep 12px from the window edge (submenu tops measured at 11.8~11.9, raw t3_blockmenu). */
export const MENU_MARGIN = 12;
/** ⋮⋮ menu: card right = handle left − 5 (검수3 B5). Submenus overlap the card by 4 (검수3 B9). */
export const MENU_GAP = 5;
export const SUBMENU_OVERLAP = 4;

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)));

/**
 * ⋮⋮ click: the card opens left of the handle and is centred on it vertically (raw t3_blockmenu: handle centre
 * 467.19 = card centre 467.2), kept inside the window. No room on the left → right of the handle (inference).
 */
export function besideHandle(handle: Box, card: Size, viewport: Viewport): Placed {
  const minLeft = (viewport.left ?? 0) + MENU_MARGIN;
  let left = handle.left - MENU_GAP - card.width, placement: Placed['placement'] = 'left';
  if (left < minLeft) { left = handle.right + MENU_GAP; placement = 'right'; }
  left = clamp(left, minLeft, viewport.width - MENU_MARGIN - card.width);
  const top = clamp(handle.top + handle.height / 2 - card.height / 2, MENU_MARGIN, viewport.height - MENU_MARGIN - card.height);
  return { left, top, placement };
}

/**
 * ⌘/: card left = block left, card top = block bottom; when the room below is shorter than the card it opens above
 * (card bottom = block top). BM21, V2 #5. Neither fits → the larger side, kept inside the window (inference).
 */
export function belowBlock(block: Box, card: Size, viewport: Viewport): Placed {
  const left = clamp(block.left, (viewport.left ?? 0) + MENU_MARGIN, viewport.width - MENU_MARGIN - card.width);
  const maxTop = viewport.height - MENU_MARGIN - card.height;
  const below = viewport.height - MENU_MARGIN - block.bottom, above = block.top - MENU_MARGIN;
  if (card.height <= below || (card.height > above && below >= above)) return { left, top: clamp(block.bottom, MENU_MARGIN, maxTop), placement: 'bottom-start' };
  return { left, top: clamp(block.top - card.height, MENU_MARGIN, maxTop), placement: 'top-start' };
}

/** Right click: the card's top-left corner at the point; moves up when there is no room below (검수4 우클릭). */
export function atPoint(x: number, y: number, card: Size, viewport: Viewport): Placed {
  const left = clamp(x, (viewport.left ?? 0) + MENU_MARGIN, viewport.width - MENU_MARGIN - card.width);
  if (y + card.height <= viewport.height - MENU_MARGIN) return { left, top: y, placement: 'point' };
  return { left, top: clamp(y - card.height, MENU_MARGIN, viewport.height - MENU_MARGIN - card.height), placement: 'point-top' };
}

/** Next to a button (code toolbar ⋯ opens the menu to its right, 부록6D D2-06), top aligned, kept inside the window. */
export function rightOf(anchor: Box, card: Size, viewport: Viewport): Placed {
  let left = anchor.right + SUBMENU_OVERLAP, placement: Placed['placement'] = 'right';
  if (left + card.width > viewport.width - MENU_MARGIN) { left = anchor.left - SUBMENU_OVERLAP - card.width; placement = 'left'; }
  return { left: clamp(left, (viewport.left ?? 0) + MENU_MARGIN, viewport.width - MENU_MARGIN - card.width), top: clamp(anchor.top, MENU_MARGIN, viewport.height - MENU_MARGIN - card.height), placement };
}

/**
 * Submenu (전환, 색, 목록 형식, 인용 크기): right of the card overlapping it by 4, centred on the hovered row and kept
 * inside the window (raw t3_blockmenu: both submenus clamped to top 11.9). No room on the right → left side (inference).
 */
export function submenuBeside(card: Box, row: Box, sub: Size, viewport: Viewport): Placed {
  let left = card.right - SUBMENU_OVERLAP, placement: Placed['placement'] = 'right';
  if (left + sub.width > viewport.width - MENU_MARGIN) { left = card.left + SUBMENU_OVERLAP - sub.width; placement = 'left'; }
  const top = clamp(row.top + row.height / 2 - sub.height / 2, MENU_MARGIN, viewport.height - MENU_MARGIN - sub.height);
  return { left: clamp(left, (viewport.left ?? 0) + MENU_MARGIN, viewport.width - MENU_MARGIN - sub.width), top, placement };
}

// ── drag ──────────────────────────────────────────────────────────

/** Dragging starts at 7px (3~6px is a click that opens the block menu). 검수3 D1 */
export const DRAG_THRESHOLD = 7;
export const passedDragThreshold = (dx: number, dy: number) => Math.max(Math.abs(dx), Math.abs(dy)) >= DRAG_THRESHOLD;
/** Page-margin marquee: a 3px move is still a click (부록6C §4-2). */
export const MARQUEE_THRESHOLD = 4;

/**
 * Auto-scroll speed (px/s) at `distance` px from the edge. REA §9-2: 60px → about 55px in 0.2s, 10px → 300~400px in
 * 0.2s. A linear ramp over a 70px zone fits both (295 and 1770 px/s); the start distance itself was not measured.
 */
export const AUTOSCROLL_ZONE = 70;
export function autoScrollSpeed(distance: number): number {
  if (distance >= AUTOSCROLL_ZONE) return 0;
  return 29.5 * (AUTOSCROLL_ZONE - Math.max(0, distance));
}
