import { describe, expect, it } from 'vitest';
import { box } from './drag/geometry';
import {
  barDragCount, bottomBar, cellAtPoint, colPill, hoverAt, indicatorSegments, moveTarget, pressedButton, rangeBox, rangeHandle, resizeBar, resizedWidth,
  rightBar, rowPill, selectionBox, spanIndex, tableLayout, tableMenuAt, type Span,
} from './tableGeometry';

// Numbers from the Notion measurements, raw 200 Work/QA/CL_REA_6D/ (1441×868, page body 720).

/** Spans of `sizes` starting at `start` (cells share their borders). */
const spans = (start: number, ...sizes: number[]): Span[] => {
  let at = start;
  return sizes.map(size => { const span = { start: at, end: at + size }; at += size; return span; });
};
// t_table_add / t_table_bars: table x 367, y 438.016, 361 × 106; 3 × 3 cells of 120 × 35.
const ADD = tableLayout(spans(438.516, 35, 35, 35), spans(367.5, 120, 120, 120));
// t_row_move_up / t_col_move_right: 4 × 4, columns 176.75, the last row 55 high (Shift+Enter).
const MOVE = tableLayout(spans(506.1, 35, 35, 35, 55), spans(357.5, 176.75, 176.75, 176.75, 176.75));

describe('표 상자와 손잡이 위치 (D1-01)', () => {
  it('outer box = cell edges ± 0.5 (t_table_add: 367, 438.016, 361 × 106)', () => {
    expect(ADD.table).toMatchObject({ left: 367, right: 728, width: 361 });
    expect(ADD.table.top).toBeCloseTo(438.016, 3);
    expect(ADD.table.height).toBeCloseTo(106, 3);
  });
  it('column pill 18×6 centred on the column, 2px above the table (t_table_hover2: 538.5, 436)', () => {
    expect(colPill(ADD, 1)).toMatchObject({ left: 538.5, width: 18, height: 6 });
    expect(colPill(ADD, 1)!.top).toBeCloseTo(436.016, 3);
    expect(colPill(ADD, 0)!.left).toBe(418.5); // t_firstmenus first column
  });
  it('row pill 6×18 at table left − 2, centred on the row (t_table_bars: 365, 447.016 / 517.016)', () => {
    expect(rowPill(ADD, 0)).toMatchObject({ left: 365, width: 6, height: 18 });
    expect(rowPill(ADD, 0).top).toBeCloseTo(447.016, 3);
    expect(rowPill(ADD, 2).top).toBeCloseTo(517.016, 3);
  });
  it('+ bars: bottom table width × 16, 8 below; right 16 × table height, 8 right (t_table_add)', () => {
    expect(bottomBar(ADD)).toMatchObject({ left: 367, width: 361, height: 16 });
    expect(bottomBar(ADD).top).toBeCloseTo(552.016, 3);
    expect(rightBar(ADD)).toMatchObject({ left: 736, width: 16 });
    expect(rightBar(ADD)!.height).toBeCloseTo(106, 3);
  });
  it('selection box: row = table width × 36, column = 121 × table height (t_handlemenus 481×36, 121×141)', () => {
    expect(selectionBox(ADD, 'row', 1)).toMatchObject({ left: 367, width: 361, height: 36 });
    expect(selectionBox(ADD, 'row', 1).top).toBeCloseTo(473.016, 3);
    expect(selectionBox(ADD, 'col', 1)).toMatchObject({ left: 487, width: 121 });
    expect(selectionBox(ADD, 'col', 1).height).toBeCloseTo(106, 3);
  });
  it('pressed button: row 14×22 right of it 0.5 left of the table, column 22×14 centred on the top border (t_row_move_up, t_col_move_right)', () => {
    expect(pressedButton(MOVE, 'row', 2, { x: 358, y: 584.1 })).toMatchObject({ left: 342.5, width: 14, height: 22 });
    expect(pressedButton(MOVE, 'row', 2, { x: 358, y: 584.1 }).top).toBeCloseTo(573.1, 3);
    const col = pressedButton(MOVE, 'col', 0, { x: 448.4, y: 506 });
    expect(col.top).toBeCloseTo(499.1, 3);
    expect([col.left, col.width, col.height]).toEqual([437.4, 22, 14]);
    expect(pressedButton(ADD, 'col', 1).left).toBe(536.5); // before moving: centred on the column (inference)
  });
  it('a scrolled table: row pill at the visible left edge, column pill hidden outside, right bar only when the right edge shows (inference)', () => {
    const scrolled = tableLayout(spans(100.5, 35), spans(-69.5, 120, 120, 120), { left: 100, right: 300 }); // table −70..291
    expect(rowPill(scrolled, 0).left).toBe(98);
    expect(colPill(scrolled, 0)).toBeNull(); // centre −9.5
    expect(colPill(scrolled, 1)!.left).toBe(101.5);
    expect(bottomBar(scrolled)).toMatchObject({ left: 100, width: 191 });
    expect(rightBar(scrolled)!.left).toBe(299);
    expect(rightBar(tableLayout(spans(100.5, 35), spans(-69.5, 120, 120, 120), { left: 100, right: 200 }))).toBeNull();
    // last column while its right edge is scrolled away: no right bar
    expect(hoverAt(tableLayout(spans(100.5, 35, 35), spans(-69.5, 120, 120, 120), { left: 100, right: 200 }), 190, 110, { row: 0, col: 2 })).toEqual({ row: 0, col: 2, bar: null });
  });
});

describe('어느 손잡이가 보이나 (D1-01, raw t_table_add·t_table_bars·t_table_hover2)', () => {
  it('a middle cell: its pills, no bar; the last row: bottom bar; the last column: right bar', () => {
    expect(hoverAt(ADD, 427.5, 491.016)).toEqual({ row: 1, col: 0, bar: null }); // ga
    expect(hoverAt(ADD, 427.5, 456.016)).toEqual({ row: 0, col: 0, bar: null }); // j1
    expect(hoverAt(ADD, 427, 529.016)).toEqual({ row: 2, col: 0, bar: 'bottom' }); // lastRowCell
    expect(hoverAt(ADD, 667.5, 456.016)).toEqual({ row: 0, col: 2, bar: 'right' }); // headerLast
  });
  it('bottom-right cell: only the nearer bar; within 8 of both edges neither (br_in_30_5, br_in_5_25, br_in_5_5, ba)', () => {
    expect(hoverAt(ADD, 728 - 30, 544.016 - 5)!.bar).toBe('bottom');
    expect(hoverAt(ADD, 728 - 5, 544.016 - 25)!.bar).toBe('right');
    expect(hoverAt(ADD, 728 - 5, 544.016 - 5)!.bar).toBeNull();
    expect(hoverAt(ADD, 667.5, 526.016)!.bar).toBe('bottom');
  });
  it('below / right of the table up to the bar: that bar only; off the corner: nothing (belowTable4·20, rightOf4·20, corner)', () => {
    expect(hoverAt(ADD, 467, 548.016)).toEqual({ row: null, col: null, bar: 'bottom' });
    expect(hoverAt(ADD, 467, 564.016)).toEqual({ row: null, col: null, bar: 'bottom' });
    expect(hoverAt(ADD, 732, 488.016)).toEqual({ row: null, col: null, bar: 'right' });
    expect(hoverAt(ADD, 748, 488.016)).toEqual({ row: null, col: null, bar: 'right' });
    expect(hoverAt(ADD, 738, 554.016)).toBeNull();
    expect(hoverAt(ADD, 467, 580)).toBeNull();
  });
  it('the cell element under the pointer wins over the spans', () => {
    expect(hoverAt(ADD, 0, 0, { row: 2, col: 2 })).toEqual({ row: 2, col: 2, bar: 'bottom' });
  });
});

describe('행·열 메뉴 위치 (D1-10, D1-11)', () => {
  const viewport = { width: 1441, height: 868 };
  it('row menu: pill right + 6, pill top + 1 (t_handlemenus 377, 448.117)', () => {
    const placed = tableMenuAt('row', box(365, 447.117, 6, 18), { width: 265, height: 181 }, viewport);
    expect(placed.left).toBe(377);
    expect(placed.top).toBeCloseTo(448.117, 3);
  });
  it('column menu: pill left, pill top + 13 (t_firstmenus 418.5, 414.117)', () => {
    const placed = tableMenuAt('col', box(418.5, 401.117, 18, 6), { width: 265, height: 258 }, viewport);
    expect(placed.left).toBe(418.5);
    expect(placed.top).toBeCloseTo(414.117, 3);
  });
  it('kept 12px inside the visible area (inference)', () => {
    expect(tableMenuAt('col', box(418.5, 800, 18, 6), { width: 265, height: 258 }, viewport).top).toBe(868 - 12 - 258);
    expect(tableMenuAt('row', box(1300, 100, 6, 18), { width: 265, height: 258 }, viewport).left).toBe(1441 - 12 - 265);
  });
});

describe('행·열 끌어 옮기기 (D1-22, D1-23)', () => {
  it('target = the row under the pointer, none inside its own row, clamped outside the table (inference)', () => {
    expect(moveTarget(MOVE.rows, 2, 583.59)).toBeNull(); // dy −10
    expect(moveTarget(MOVE.rows, 2, 573.59)).toBe(1); // dy −20
    expect(moveTarget(MOVE.rows, 2, 543.59)).toBe(1); // dy −50
    expect(moveTarget(MOVE.rows, 2, 533.59)).toBe(0); // dy −60
    expect(moveTarget(MOVE.rows, 2, 100)).toBe(0);
    expect(moveTarget(MOVE.rows, 2, 2000)).toBe(3);
    expect(spanIndex([], 5)).toBe(-1);
  });
  it('row moving up: 3px pieces per column at the target top + 0.5 (t_row_move_up: 541.6 / 506.6, x 357, width 177.75)', () => {
    const lines = indicatorSegments(MOVE, 'row', 2, 1);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatchObject({ left: 357, width: 177.75, height: 3 });
    expect(lines[0].top).toBeCloseTo(541.6, 3);
    expect(lines[1].left).toBeCloseTo(533.75, 3);
    expect(indicatorSegments(MOVE, 'row', 2, 0)[0].top).toBeCloseTo(506.6, 3);
  });
  it('column moving right: pieces per row at the target right − 3.5, row + 1 high; moving left: target left + 0.5 (t_col_move_right 707.5, t_col_move_left 358)', () => {
    const right = indicatorSegments(MOVE, 'col', 0, 1);
    expect(right.map(line => [line.left, line.width])).toEqual([[707.5, 3], [707.5, 3], [707.5, 3], [707.5, 3]]);
    expect(right.map(line => Math.round(line.height))).toEqual([36, 36, 36, 56]);
    expect(right[0].top).toBeCloseTo(505.6, 3);
    expect(moveTarget(MOVE.cols, 0, 545.875)).toBe(1); // dx 100
    expect(moveTarget(MOVE.cols, 0, 505.875)).toBeNull(); // dx 60
    expect(indicatorSegments(MOVE, 'col', 1, 0)[0].left).toBe(358);
    expect(indicatorSegments(MOVE, 'row', 1, 3)[0].top).toBeCloseTo(611.1 + 55 - 3.5, 3); // moving down: far edge − 3.5
  });
});

describe('+ 막대 끌기 행 수 (D1-04)', () => {
  it('+10 → 1 row, then one per 35; +80 → 3; back to the start → 0; never negative', () => {
    expect([0, 9, 10, 44, 45, 79, 80].map(dy => barDragCount(dy, 35))).toEqual([0, 0, 1, 1, 2, 2, 3]);
    expect(barDragCount(-50, 35)).toBe(0);
    expect(barDragCount(130, 120)).toBe(2); // columns step 120 (inference)
    expect(barDragCount(NaN, 35)).toBe(0);
  });
});

describe('열 너비 막대 (D1-09)', () => {
  // t_colresize: table x 367, y 333.117; first column 35 wide; rows 95 / 55 / 55 / 35 after the narrow column wrapped.
  const NARROW = tableLayout(spans(333.617, 95, 55, 55, 35), spans(367.5, 35, 120, 120, 120));
  it('3 wide on the column right border, row top − 0.5, row height + 1 (x 401; 333.117 / 96, 428.117 / 56, 538.117 / 36)', () => {
    expect([0, 1, 3].map(row => resizeBar(NARROW, row, 0)!).map(bar => [bar.left, bar.width, Math.round(bar.height)])).toEqual([[401, 3, 96], [401, 3, 56], [401, 3, 36]]);
    expect(resizeBar(NARROW, 0, 0)!.top).toBeCloseTo(333.117, 3);
    expect(resizeBar(NARROW, 1, 0)!.top).toBeCloseTo(428.117, 3);
    expect(resizeBar(NARROW, 3, 0)!.top).toBeCloseTo(538.117, 3);
    expect(resizeBar(NARROW, 0, 3)!.left).toBe(763 - 0.5 - 1.5); // the last column: its border is the table's right edge
  });
  it('a border scrolled out of the table box has no bar; an index past the table has none (inference)', () => {
    const scrolled = tableLayout(spans(100, 35), spans(50, 120, 120), { left: 100, right: 200 });
    expect(resizeBar(scrolled, 0, 0)).not.toBeNull(); // border 170
    expect(resizeBar(scrolled, 0, 1)).toBeNull(); // border 290
    expect(resizeBar(scrolled, 1, 0)).toBeNull();
  });
  it('width follows the pointer 1:1 and stays at least 35 (+180 → 35 → 215; t_colresize afterLeft 35, afterRight 215)', () => {
    expect(resizedWidth(35, 180)).toBe(215);
    expect(resizedWidth(120, -50)).toBe(70);
    expect(resizedWidth(120, -200)).toBe(35);
    expect(resizedWidth(176.75, 0.1 + 0.2)).toBe(177.05); // no float noise in the saved width
  });
});

describe('칸 범위 상자 (D1-15)', () => {
  // t_cellsel: coordinates relative to the table (0, 0); 4 × 4 cells of 120 × 35.
  const SEL = tableLayout(spans(0.5, 35, 35, 35, 35), spans(0.5, 120, 120, 120, 120));
  it('one box over the cells: edges ± 0.5 (rows 1..2, columns 0..1 → 0, 35, 241 × 71)', () => {
    expect(rangeBox(SEL, { top: 1, left: 0, bottom: 2, right: 1 })).toMatchObject({ left: 0, top: 35, width: 241, height: 71 });
    expect(rangeBox(SEL, { top: 2, left: 2, bottom: 2, right: 2 })).toMatchObject({ left: 240, top: 70, width: 121, height: 36 }); // one cell
    expect(rangeBox(SEL, { top: 0, left: 3, bottom: 9, right: 9 })).toMatchObject({ left: 360, width: 121, height: 141 }); // held to the table
  });
  it('t_cellmisc: columns 1..2 of 176.75 → x 176.8, 354.5 × 36; handle 6×12 at 527.3, 47', () => {
    const misc = tableLayout(spans(0.5, 35, 35), spans(0.5, 176.75, 176.75, 176.75, 176.75));
    const range = rangeBox(misc, { top: 1, left: 1, bottom: 1, right: 2 });
    expect(range.left).toBeCloseTo(176.75, 2);
    expect(range.width).toBeCloseTo(354.5, 3);
    expect(range.height).toBe(36);
    const handle = rangeHandle(range);
    expect(handle.left).toBeCloseTo(527.25, 2); // measured 527.3
    expect([handle.top, handle.width, handle.height]).toEqual([47, 6, 12]);
  });
  it('handle on the middle of the right border line (t_cellsel: 237, 64.5)', () => {
    expect(rangeHandle(rangeBox(SEL, { top: 1, left: 0, bottom: 2, right: 1 }))).toMatchObject({ left: 237, top: 64.5, width: 6, height: 12 });
  });
  it('cell under a point, held inside the table', () => {
    expect(cellAtPoint(SEL, 130, 40)).toEqual({ row: 1, col: 1 });
    expect(cellAtPoint(SEL, -50, -50)).toEqual({ row: 0, col: 0 });
    expect(cellAtPoint(SEL, 900, 900)).toEqual({ row: 3, col: 3 });
    expect(cellAtPoint(tableLayout([], []), 0, 0)).toBeNull();
  });
});
