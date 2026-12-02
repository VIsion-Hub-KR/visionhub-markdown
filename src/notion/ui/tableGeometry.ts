import { MIN_COLUMN_WIDTH, type CellIndex, type CellRect } from '../commands/table';
import { box, clamp, MENU_MARGIN, type Box, type Placed, type Size, type Viewport } from './drag/geometry';

// Pure geometry of the table controls (TableControls.tsx): row/column pills, + bars, the pressed button, the selection
// box, the row/column menu places, the drag target and its indicator, the + bar drag count, the column width bars and the
// cell range box. Viewport pixels.
// REA 부록6D D1-01~D1-04, D1-09, D1-10~D1-13, D1-15, D1-22, D1-23; raw 200 Work/QA/CL_REA_6D/t_table_add·t_table_bars·
// t_table_hover*·t_handlemenus·t_firstmenus·t_row_move_up·t_col_move_right·t_col_move_left·t_colresize·t_cellsel·t_cellmisc.json.
//
// Coordinates come from the cell rectangles. A cell rectangle runs from the middle of one 1px collapsed border to the
// middle of the next, so the table's outer box is the cell edges ± 0.5 (raw t_table_add: 3 cells of 120 → table 361;
// t_col_move_right: first cell x 357.5, indicator rows at 357 = table left).

/** A row's top..bottom or a column's left..right, from its cells (viewport px). */
export type Span = { start: number; end: number };
export type Axis = 'row' | 'col';
export type Bar = 'bottom' | 'right';
export type TableLayout = {
  /** Outer box: cell edges ± 0.5 (half the collapsed border). */
  table: Box;
  rows: Span[];
  cols: Span[];
  /** Visible x range of the table's scrolling box (`.nb-content.nb-table`, overflow-x auto). */
  clip: { left: number; right: number };
};

/** Measured sizes. */
export const TABLE_UI = {
  /** Pills 18×6 / 6×18; they stick out 2px over the table's top / left edge (raw t_table_bars: col pill y 436.016 for table 438.016; row pill x 365 for table 367). */
  pillLong: 18,
  pillShort: 6,
  pillOut: 2,
  /** + bars 16 thick, 8 from the table (t_table_add: bottom bar y 552 for table bottom 544.016, right bar x 736 for table right 728). */
  barGap: 8,
  barSize: 16,
  /** Pressed pill = button 14×22 (row) / 22×14 (column). D1-22 */
  buttonLong: 22,
  buttonShort: 14,
  /** Drop indicator thickness and its inset: far edge − 3.5, near edge + 0.5 (t_row_move_up, t_col_move_right). */
  indicator: 3,
  /** A pill press becomes a drag after 2px ("문턱 없음", D1-22). */
  dragStart: 2,
  /** + bar drag: first row at +10px, then one per row height 35 (D1-04). Columns: 120 per step (inference: only rows were measured). */
  barFirstStep: 10,
  rowStep: 35,
  colStep: 120,
  /** Column width bar 3 wide on a cell's right border (D1-09). */
  resizeBar: 3,
  /** Range handle 6×12 on the middle of the range's right border (D1-15). */
  handleWidth: 6,
  handleHeight: 12,
} as const;

export function tableLayout(rows: Span[], cols: Span[], clip?: { left: number; right: number }): TableLayout {
  const left = (cols[0]?.start ?? 0) - 0.5, right = (cols[cols.length - 1]?.end ?? 0) + 0.5;
  const top = (rows[0]?.start ?? 0) - 0.5, bottom = (rows[rows.length - 1]?.end ?? 0) + 0.5;
  return { table: box(left, top, right - left, bottom - top), rows, cols, clip: clip ?? { left: -Infinity, right: Infinity } };
}

const mid = (span: Span) => (span.start + span.end) / 2;

/** Index of the span holding `value`; before the first → 0, after the last → last (outside the table: clamp, inference). */
export function spanIndex(spans: Span[], value: number): number {
  if (!spans.length) return -1;
  for (let i = 0; i < spans.length; i++) if (value < spans[i].end) return i;
  return spans.length - 1;
}

// ── pills, bars, selection ────────────────────────────────────────

/**
 * Row pill 6×18 on the table's left edge (left = table − 2), centred on the row (t_table_bars: row 3 of 35 at 508.516 →
 * pill 517.016). Table scrolled to the left: kept at the visible left edge (inference).
 */
export function rowPill(layout: TableLayout, row: number): Box {
  const left = Math.max(layout.table.left, layout.clip.left) - TABLE_UI.pillOut;
  return box(left, mid(layout.rows[row]) - TABLE_UI.pillLong / 2, TABLE_UI.pillShort, TABLE_UI.pillLong);
}

/** Column pill 18×6 on the table's top edge (top = table − 2), centred on the column (t_table_hover: x 538.5 for 487.5..607.5). Null when scrolled out of view (inference). */
export function colPill(layout: TableLayout, col: number): Box | null {
  const center = mid(layout.cols[col]);
  if (center < layout.clip.left || center > layout.clip.right) return null;
  return box(center - TABLE_UI.pillLong / 2, layout.table.top - TABLE_UI.pillOut, TABLE_UI.pillLong, TABLE_UI.pillShort);
}

/** Bottom + bar: table width × 16, 8 below. The part of the table in view when it scrolls (inference). */
export function bottomBar(layout: TableLayout): Box {
  const left = Math.max(layout.table.left, layout.clip.left), right = Math.min(layout.table.right, layout.clip.right);
  return box(left, layout.table.bottom + TABLE_UI.barGap, Math.max(0, right - left), TABLE_UI.barSize);
}

/** Right + bar: 16 × table height, 8 right of the table. Null while the table's right edge is scrolled out of view (inference). */
export function rightBar(layout: TableLayout): Box | null {
  if (layout.table.right > layout.clip.right + 0.5) return null;
  return box(layout.table.right + TABLE_UI.barGap, layout.table.top, TABLE_UI.barSize, layout.table.height);
}

/** Selection box of a pressed row (table width × row + 1) or column (column + 1 × table height). t_handlemenus: 481×36, 121×141. */
export function selectionBox(layout: TableLayout, axis: Axis, index: number): Box {
  const { table } = layout;
  if (axis === 'row') { const span = layout.rows[index]; return box(table.left, span.start - 0.5, table.width, span.end - span.start + 1); }
  const span = layout.cols[index];
  return box(span.start - 0.5, table.top, span.end - span.start + 1, table.height);
}

/**
 * Pressed pill = button. Row: 14×22 with its right edge 0.5 left of the table (t_row_move_up: x 342.5 for table 357), centred
 * on the pointer's y while dragging. Column: 22×14 centred on the table's top border (t_col_move_right: y 499.1 for table
 * 505.6), on the pointer's x while dragging. Before the pointer moves: centred on the row / column (inference).
 */
export function pressedButton(layout: TableLayout, axis: Axis, index: number, pointer?: { x: number; y: number }): Box {
  const { buttonLong: long, buttonShort: short } = TABLE_UI;
  if (axis === 'row') {
    const centerY = pointer?.y ?? mid(layout.rows[index]);
    return box(Math.max(layout.table.left, layout.clip.left) - 0.5 - short, centerY - long / 2, short, long);
  }
  const centerX = pointer?.x ?? mid(layout.cols[index]);
  return box(centerX - long / 2, layout.table.top + 0.5 - short / 2, long, short);
}

// ── hover ─────────────────────────────────────────────────────────

export type TableHover = { row: number | null; col: number | null; bar: Bar | null };

/**
 * What the pointer at x, y shows (D1-01, raw t_table_add·t_table_bars·t_table_hover2):
 * - in a cell: its row pill and column pill; the bottom bar in the last row, the right bar in the last column; in the
 *   bottom-right cell only the nearer one (5 from the bottom, 30 from the right → bottom; 25 / 5 → right). Within 8px of
 *   both edges (Notion's 16×16 corner button, never visible in the tests) neither (raw br_in_5_5).
 * - in the 8 + 16 below the table (x over the table): the bottom bar only; right of the table likewise the right bar.
 * - elsewhere, also diagonally off the corner (raw corner 738, 554): nothing.
 * `cell` = the cell's own indices when the pointer is over a cell element (they win over the spans).
 */
export function hoverAt(layout: TableLayout, x: number, y: number, cell?: { row: number; col: number }): TableHover | null {
  const { table, rows, cols, clip } = layout;
  if (!rows.length || !cols.length) return null;
  const reach = TABLE_UI.barGap + TABLE_UI.barSize;
  const inX = x >= table.left && x <= table.right, inY = y >= table.top && y <= table.bottom;
  if (cell || (inX && inY && x >= clip.left && x <= clip.right)) {
    const row = cell?.row ?? spanIndex(rows, y), col = cell?.col ?? spanIndex(cols, x);
    const lastRow = row === rows.length - 1, lastCol = col === cols.length - 1;
    const toBottom = table.bottom - y, toRight = table.right - x;
    let bar: Bar | null = null;
    if (lastRow && lastCol) bar = toBottom < TABLE_UI.barGap && toRight < TABLE_UI.barGap ? null : toBottom <= toRight ? 'bottom' : 'right';
    else if (lastRow) bar = 'bottom';
    else if (lastCol) bar = 'right';
    if (bar === 'right' && !rightBar(layout)) bar = null;
    return { row, col, bar };
  }
  if (inX && y > table.bottom && y <= table.bottom + reach && x >= clip.left && x <= clip.right) return { row: null, col: null, bar: 'bottom' };
  if (inY && x > table.right && x <= table.right + reach && rightBar(layout)) return { row: null, col: null, bar: 'right' };
  return null;
}

// ── menus ─────────────────────────────────────────────────────────

/**
 * Row menu: card left = pill right + 6, card top = pill top + 1 (t_handlemenus: pill 365..371 / 447.117 → card 377 / 448.117).
 * Column menu: card left = pill left, card top = pill top + 13 (= pill centre + 10; t_firstmenus: pill 418.5 / 401.117 →
 * card 418.5 / 414.117). Kept 12px inside the visible area (inference, like the other menus).
 */
export function tableMenuAt(axis: Axis, pill: Box, card: Size, viewport: Viewport): Placed {
  const left = axis === 'row' ? pill.right + 6 : pill.left;
  const top = axis === 'row' ? pill.top + 1 : pill.top + 13;
  return {
    left: clamp(left, (viewport.left ?? 0) + MENU_MARGIN, viewport.width - MENU_MARGIN - card.width),
    top: clamp(top, MENU_MARGIN, viewport.height - MENU_MARGIN - card.height),
    placement: 'bottom-start',
  };
}

// ── row / column drag (D1-22, D1-23) ──────────────────────────────

/** Drop index under the pointer coordinate (y for rows, x for columns); null inside the dragged row / column itself. */
export function moveTarget(spans: Span[], from: number, value: number): number | null {
  const index = spanIndex(spans, value);
  return index < 0 || index === from ? null : index;
}

/** Indicator: at the target's far edge when moving down / right (edge − 3.5), at its near edge when moving up / left (edge + 0.5). */
export function indicatorAt(spans: Span[], from: number, to: number): number {
  return to > from ? spans[to].end - TABLE_UI.indicator - 0.5 : spans[to].start + 0.5;
}

/**
 * 3px pieces, one per cell across the table: a row drag draws one per column (column + 1 wide), a column drag one per row
 * (row + 1 high). t_row_move_up: x 357, width 177.8 for a 176.75 column; t_col_move_right: y 505.6, height 36 / 56.
 */
export function indicatorSegments(layout: TableLayout, axis: Axis, from: number, to: number): Box[] {
  const size = TABLE_UI.indicator;
  if (axis === 'row') {
    const y = indicatorAt(layout.rows, from, to);
    return layout.cols.map(col => box(col.start - 0.5, y, col.end - col.start + 1, size));
  }
  const x = indicatorAt(layout.cols, from, to);
  return layout.rows.map(row => box(x, row.start - 0.5, size, row.end - row.start + 1));
}

// ── + bar drag (D1-04) ────────────────────────────────────────────

/** Rows (columns) a + bar drag of `delta` px adds: 0 before +10, then 1 + one per `step` (+80 → 3 rows). Never below 0. */
export function barDragCount(delta: number, step: number, first: number = TABLE_UI.barFirstStep): number {
  if (!(delta >= first) || step <= 0) return 0;
  return 1 + Math.floor((delta - first) / step);
}

// ── column width (D1-09) ──────────────────────────────────────────

/**
 * Width bar of one cell: 3 wide centred on its column's right border, from the row top − 0.5, row height + 1 (raw
 * t_colresize: column 367.5..402.5 → x 401; rows 95 / 55 → bars 96 / 56 at 333.117 / 428.117 for a table top of 333.117).
 * Null when that border is scrolled out of the table's visible box (inference).
 */
export function resizeBar(layout: TableLayout, row: number, col: number): Box | null {
  const span = layout.cols[col], rowSpan = layout.rows[row];
  if (!span || !rowSpan || span.end < layout.clip.left || span.end > layout.clip.right) return null;
  const size = TABLE_UI.resizeBar;
  return box(span.end - size / 2, rowSpan.start - 0.5, size, rowSpan.end - rowSpan.start + 1);
}

/** The column's width after a border drag of `delta` px: follows the pointer 1:1, at least 35 (D1-09: +180 → 35 → 215). */
export function resizedWidth(start: number, delta: number): number {
  return Math.max(MIN_COLUMN_WIDTH, Math.round((start + delta) * 100) / 100);
}

// ── cell range (D1-15) ────────────────────────────────────────────

/** The cell under a point, held inside the table (a range drag that leaves the table keeps its edge cell; inference). */
export function cellAtPoint(layout: TableLayout, x: number, y: number): CellIndex | null {
  const row = spanIndex(layout.rows, y), col = spanIndex(layout.cols, x);
  return row < 0 || col < 0 ? null : { row, col };
}

/**
 * One 2px box around the cells of `rect`: their edges ± 0.5 (raw t_cellsel: rows 1..2 and columns 0..1 of 120 × 35 →
 * 0, 35, 241 × 71; t_cellmisc: two 176.75 columns → 354.5 wide). Indices past the table are held to its last row / column.
 */
export function rangeBox(layout: TableLayout, rect: CellRect): Box {
  const last = (spans: Span[], index: number) => spans[Math.min(index, spans.length - 1)];
  const top = last(layout.rows, rect.top), bottom = last(layout.rows, rect.bottom);
  const left = last(layout.cols, rect.left), right = last(layout.cols, rect.right);
  return box(left.start - 0.5, top.start - 0.5, right.end - left.start + 1, bottom.end - top.start + 1);
}

/** The 6×12 handle centred on the range box's right border line (raw t_cellsel: box 0..241 × 35..106 → 237, 64.5). */
export function rangeHandle(range: Box): Box {
  const { handleWidth: width, handleHeight: height } = TABLE_UI;
  return box(range.right - 1 - width / 2, range.top + range.height / 2 - height / 2, width, height);
}
