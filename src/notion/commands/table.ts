import type { Attrs, Node as PMNode } from '@milkdown/kit/prose/model';
import { Selection, TextSelection, type Command, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { normalizeColor, type TableCol } from '../schema';
import { cellPosition } from './structure';

// Table edits for the row/column handle menus, the + bars and the table block menu. REA 부록6D D1-02~D1-23.
// Pure: each returns one Transaction (= one undo step), or null when there is no table at `tablePos`, an index is out of
// range, or nothing would change. The caret is not moved (D1-02·D1-03 "커서 이동 없음"): it stays at its place in its
// cell, and goes with that cell when rows or columns move.

/** Narrowest column: dragging below it stays 35px. 부록6D D1-09 */
export const MIN_COLUMN_WIDTH = 35;
/** Width of a column inserted into a table that has a colgroup. 부록6D D1-03, D1-12 "새 열 폭 120px" */
export const NEW_COLUMN_WIDTH = 120;

export interface TableRef { node: PMNode; pos: number }

/**
 * The table at `pos`: the table node starting there, the table of the block container starting there, or the table
 * around `pos` (e.g. a caret in a cell). `pos` of the result is the table node's own position.
 */
export function tableAt(state: EditorState, pos: number): TableRef | null {
  const { doc } = state;
  if (!Number.isInteger(pos) || pos < 0 || pos > doc.content.size) return null;
  const node = doc.nodeAt(pos);
  if (node?.type.name === 'table') return { node, pos };
  if (node?.type.name === 'block' && node.firstChild?.type.name === 'table') return { node: node.firstChild, pos: pos + 1 };
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) if ($pos.node(depth).type.name === 'table') return { node: $pos.node(depth), pos: $pos.before(depth) };
  return null;
}

export function rowCount(table: PMNode): number {
  return table.childCount;
}
/** Rows are padded to the same length (parse.ts, paste.ts); the longest row counts. */
export function columnCount(table: PMNode): number {
  let count = 0;
  table.forEach(row => { count = Math.max(count, row.childCount); });
  return count;
}
/** No text in any cell of the row (colors do not count). */
export function isRowEmpty(table: PMNode, index: number): boolean {
  if (index < 0 || index >= table.childCount) return false;
  let empty = true;
  table.child(index).forEach(cell => { if (cell.content.size) empty = false; });
  return empty;
}
export function isColumnEmpty(table: PMNode, index: number): boolean {
  if (index < 0 || index >= columnCount(table)) return false;
  let empty = true;
  table.forEach(row => { if (index < row.childCount && row.child(index).content.size) empty = false; });
  return empty;
}

// ── the edit core ────────────────────────────────────────────────

/** A cell of the new table; `from` = [row, column] of the old cell whose caret it keeps (null for new cells and copies). */
type Cell = { node: PMNode; from: [number, number] | null };
type Row = { attrs: Attrs; cells: Cell[] };
type Edit = { ref: TableRef; rows: Row[]; cols: TableCol[] | null; columns: number };

function editOf(state: EditorState, tablePos: number): Edit | null {
  const ref = tableAt(state, tablePos);
  if (!ref) return null;
  const rows: Row[] = [];
  ref.node.forEach((row, _offset, r) => {
    const cells: Cell[] = [];
    row.forEach((cell, _at, c) => cells.push({ node: cell, from: [r, c] }));
    rows.push({ attrs: row.attrs, cells });
  });
  return { ref, rows, cols: ref.node.attrs.cols as TableCol[] | null, columns: columnCount(ref.node) };
}

const inRange = (index: number, length: number) => Number.isInteger(index) && index >= 0 && index < length;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const emptied = (cell: PMNode) => cell.type.create(cell.attrs); // text removed, color kept
const blankCell = (state: EditorState): Cell => ({ node: state.schema.nodes.table_cell.create(), from: null });
const copied = (cells: Cell[]): Cell[] => cells.map(cell => ({ node: cell.node, from: null }));
/** A colgroup with nothing set says nothing: back to none, so the table can be a pipe table again. (inference) */
const meaningful = (cols: TableCol[] | null) => (cols?.some(col => col.width != null || col.color != null) ? cols : null);
/** Cols padded to the column count (null entries), for a table that had no colgroup. */
const colsFor = (edit: Edit): TableCol[] => Array.from({ length: edit.columns }, (_, index) => edit.cols?.[index] ?? { width: null, color: null });

/** One transaction: changed table attributes, then the new rows (when given) with the caret kept. Null when nothing changed. */
function commit(state: EditorState, edit: Edit, rows: Row[] | null, attrs: Attrs = {}): Transaction | null {
  const { ref } = edit;
  const tr = state.tr;
  for (const [key, value] of Object.entries(attrs)) if (!same(ref.node.attrs[key], value)) tr.setNodeAttribute(ref.pos, key, value);
  if (rows) {
    const { table_row } = state.schema.nodes;
    const content = rows.map(row => table_row.create(row.attrs, row.cells.map(cell => cell.node)));
    const changed = content.length !== ref.node.childCount || content.some((row, index) => !row.eq(ref.node.child(index)));
    if (changed) {
      tr.replaceWith(ref.pos + 1, ref.pos + ref.node.nodeSize - 1, content);
      keepCaret(state, tr, ref, rows);
    }
  }
  return tr.docChanged ? tr : null;
}

/** Old [row, column, offset] of a position inside a cell of the table, else null. */
function cellAt(ref: TableRef, pos: number): [number, number, number] | null {
  let rowPos = ref.pos + 1;
  for (let r = 0; r < ref.node.childCount; r++) {
    const row = ref.node.child(r);
    let cellPos = rowPos + 1;
    for (let c = 0; c < row.childCount; c++) {
      const cell = row.child(c);
      if (pos > cellPos && pos < cellPos + cell.nodeSize) return [r, c, pos - cellPos - 1];
      cellPos += cell.nodeSize;
    }
    rowPos += row.nodeSize;
  }
  return null;
}

/**
 * The caret (and a text range's ends) stays at the same offset of its cell wherever that cell went. In a removed cell it
 * goes to the end of the cell now at that place, like Tab/Enter land at a cell's text end (D1-06·D1-08). (inference)
 */
function keepCaret(state: EditorState, tr: Transaction, ref: TableRef, rows: Row[]) {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return; // block and node selections map as they are
  const map = (pos: number): number => {
    const at = cellAt(ref, pos);
    if (!at) return tr.mapping.map(pos);
    const kept = (cell: Cell) => cell.from?.[0] === at[0] && cell.from[1] === at[1];
    let r = rows.findIndex(row => row.cells.some(kept));
    let c = r < 0 ? -1 : rows[r].cells.findIndex(kept);
    let offset = at[2];
    if (r < 0) { r = Math.min(at[0], rows.length - 1); c = Math.min(at[1], rows[r].cells.length - 1); offset = Infinity; }
    let rowPos = ref.pos + 1;
    for (let k = 0; k < r; k++) rowPos += tr.doc.nodeAt(rowPos)!.nodeSize;
    const row = tr.doc.nodeAt(rowPos)!;
    let cellPos = rowPos + 1;
    for (let k = 0; k < c; k++) cellPos += row.child(k).nodeSize;
    return cellPos + 1 + Math.min(offset, row.child(c).content.size);
  };
  tr.setSelection(TextSelection.create(tr.doc, map(selection.anchor), map(selection.head)));
}

// ── rows and columns: insert, delete, duplicate, clear, move ─────

/** Empty row at `index` (0…rowCount): "위에·아래에 삽입", + bar. A new first row is the header row (header-row is the table's). D1-02, D1-12 */
export function insertRow(state: EditorState, tablePos: number, index: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.rows.length + 1)) return null;
  const rows = [...edit.rows];
  rows.splice(index, 0, { attrs: { color: null }, cells: Array.from({ length: edit.columns }, () => blankCell(state)) });
  return commit(state, edit, rows);
}

/** Empty column at `index` (0…columnCount), 120px when the table has a colgroup. D1-03, D1-12 */
export function insertColumn(state: EditorState, tablePos: number, index: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.columns + 1)) return null;
  const rows = edit.rows.map(row => ({ ...row, cells: [...row.cells.slice(0, index), blankCell(state), ...row.cells.slice(index)] }));
  const cols = edit.cols ? colsFor(edit) : null;
  cols?.splice(index, 0, { width: NEW_COLUMN_WIDTH, color: null });
  return commit(state, edit, rows, { cols });
}

/** "삭제", no confirmation. Null when it is the last row (a table keeps one; inference). Row 0 gone → the next row is the header. D1-12 */
export function deleteRow(state: EditorState, tablePos: number, index: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || edit.rows.length < 2 || !inRange(index, edit.rows.length)) return null;
  return commit(state, edit, edit.rows.filter((_, r) => r !== index));
}

/** Column "삭제" with its colgroup entry. Null when it is the last column (inference). D1-12 */
export function deleteColumn(state: EditorState, tablePos: number, index: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || edit.columns < 2 || !inRange(index, edit.columns)) return null;
  const rows = edit.rows.map(row => ({ ...row, cells: row.cells.filter((_, c) => c !== index) }));
  const cols = edit.cols ? colsFor(edit).filter((_, c) => c !== index) : null;
  return commit(state, edit, rows, { cols: meaningful(cols) });
}

/** "복제": the same text, cell colors and row color right below. D1-12 */
export function duplicateRow(state: EditorState, tablePos: number, index: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.rows.length)) return null;
  const rows = [...edit.rows];
  rows.splice(index + 1, 0, { attrs: edit.rows[index].attrs, cells: copied(edit.rows[index].cells) });
  return commit(state, edit, rows);
}

/** Column "복제": cells and the colgroup entry (width, color) right after it. D1-12 */
export function duplicateColumn(state: EditorState, tablePos: number, index: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.columns)) return null;
  const rows = edit.rows.map(row => ({ ...row, cells: index < row.cells.length ? [...row.cells.slice(0, index + 1), ...copied([row.cells[index]]), ...row.cells.slice(index + 1)] : row.cells }));
  const cols = edit.cols ? colsFor(edit) : null;
  cols?.splice(index + 1, 0, { ...cols[index] });
  return commit(state, edit, rows, { cols });
}

/** "콘텐츠 삭제": the row stays, only its text goes; colors stay. D1-12 "행은 남고 글만 지움" */
export function clearRow(state: EditorState, tablePos: number, index: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.rows.length)) return null;
  const rows = edit.rows.map((row, r) => (r === index ? { ...row, cells: row.cells.map(cell => ({ ...cell, node: emptied(cell.node) })) } : row));
  return commit(state, edit, rows);
}

export function clearColumn(state: EditorState, tablePos: number, index: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.columns)) return null;
  const rows = edit.rows.map(row => ({ ...row, cells: row.cells.map((cell, c) => (c === index ? { ...cell, node: emptied(cell.node) } : cell)) }));
  return commit(state, edit, rows);
}

/** Drag a row pill: the row ends at index `to`; the header row is the table's, so a new first row becomes it. D1-22 */
export function moveRow(state: EditorState, tablePos: number, from: number, to: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(from, edit.rows.length) || !inRange(to, edit.rows.length) || from === to) return null;
  const rows = [...edit.rows];
  rows.splice(to, 0, ...rows.splice(from, 1));
  return commit(state, edit, rows);
}

/** Drag a column pill: the column ends at index `to`; its colgroup entry and cell colors go with it (inference, D1-23). */
export function moveColumn(state: EditorState, tablePos: number, from: number, to: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(from, edit.columns) || !inRange(to, edit.columns) || from === to) return null;
  const move = <T>(items: T[]) => { const out = [...items]; out.splice(to, 0, ...out.splice(from, 1)); return out; };
  const rows = edit.rows.map(row => ({ ...row, cells: move(row.cells) }));
  return commit(state, edit, rows, { cols: edit.cols ? move(colsFor(edit)) : null });
}

// ── header switches, colors, widths ──────────────────────────────

/** "제목 행" switch (first row header). D1-13 */
export function setHeaderRow(state: EditorState, tablePos: number, on: boolean): Transaction | null {
  const edit = editOf(state, tablePos);
  return edit && commit(state, edit, null, { headerRow: on });
}

/** Header column switch (first column = TH: bold, header background). D1-13 */
export function setHeaderColumn(state: EditorState, tablePos: number, on: boolean): Transaction | null {
  const edit = editOf(state, tablePos);
  return edit && commit(state, edit, null, { headerColumn: on });
}

/** Row "색": text ("red") or background ("blue_bg"); null = 기본. D1-17 */
export function setRowColor(state: EditorState, tablePos: number, index: number, color: string | null): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.rows.length)) return null;
  const rows = edit.rows.map((row, r) => (r === index ? { ...row, attrs: { ...row.attrs, color: normalizeColor(color) } } : row));
  return commit(state, edit, rows);
}

/** Column "색", kept in the colgroup (created when the table has none). D1-17 */
export function setColumnColor(state: EditorState, tablePos: number, index: number, color: string | null): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.columns)) return null;
  const cols = colsFor(edit);
  cols[index] = { ...cols[index], color: normalizeColor(color) };
  return commit(state, edit, null, { cols: meaningful(cols) });
}

/** Column border drag: width in px, at least 35. D1-09 (`<col width="215" />`) */
export function setColumnWidth(state: EditorState, tablePos: number, index: number, width: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !inRange(index, edit.columns) || !Number.isFinite(width)) return null;
  const cols = colsFor(edit);
  cols[index] = { ...cols[index], width: Math.max(MIN_COLUMN_WIDTH, width) };
  return commit(state, edit, null, { cols });
}

/**
 * "너비에 맞추기": every column gets total / columns. One-time, not a switch, and it does not write fit-page-width.
 * D1-14, 부록6D §3. `total` = the sum of the column widths: Notion's table measured 708px wide got 4 × 176.75 = 707, so
 * the extra 1px is probably the collapsed outer border (inference). Below 35 each stays 35 (inference).
 */
export function fitToWidth(state: EditorState, tablePos: number, total: number): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit || !edit.columns || !Number.isFinite(total)) return null;
  const width = Math.max(MIN_COLUMN_WIDTH, total / edit.columns);
  return commit(state, edit, null, { cols: colsFor(edit).map(col => ({ ...col, width })) });
}

// ── cell ranges (D1-15) ──────────────────────────────────────────

/** A cell by its row and column index. */
export type CellIndex = { row: number; col: number };
/** A rectangle of cells, both ends included. */
export type CellRect = { top: number; left: number; bottom: number; right: number };

/** The rectangle spanned by two cells, in any corner order (press cell → cell under the pointer). D1-15 */
export function cellRect(a: CellIndex, b: CellIndex): CellRect {
  return { top: Math.min(a.row, b.row), left: Math.min(a.col, b.col), bottom: Math.max(a.row, b.row), right: Math.max(a.col, b.col) };
}

/** Position of a cell's text start (a caret at offset 0), or null when the table has no such cell. */
export function cellTextStart(ref: TableRef, row: number, col: number): number | null {
  if (!inRange(row, ref.node.childCount)) return null;
  let pos = ref.pos + 1;
  for (let r = 0; r < row; r++) pos += ref.node.child(r).nodeSize;
  const cells = ref.node.child(row);
  if (!inRange(col, cells.childCount)) return null;
  pos += 1;
  for (let c = 0; c < col; c++) pos += cells.child(c).nodeSize;
  return pos + 1;
}

/**
 * Backspace / Delete on a cell range: the text of every cell in `rect` goes, the cells and their colors stay (like
 * "콘텐츠 삭제", D1-12). One transaction = one undo step; null when nothing changes. (inference: Notion's keys on a range
 * were not measured)
 */
export function clearCells(state: EditorState, tablePos: number, rect: CellRect): Transaction | null {
  const edit = editOf(state, tablePos);
  if (!edit) return null;
  const inside = (r: number, c: number) => r >= rect.top && r <= rect.bottom && c >= rect.left && c <= rect.right;
  const rows = edit.rows.map((row, r) => ({ ...row, cells: row.cells.map((cell, c) => (inside(r, c) ? { ...cell, node: emptied(cell.node) } : cell)) }));
  return commit(state, edit, rows);
}

/**
 * ↓ / ↑ in a cell: the cell below / above in the same column at the same character offset (부록6D D1-07 "D 나 1번째 →
 * D 마 1번째"); ↓ on the last row leaves the table to the next block (D1-07). ↑ on the first row → the block before
 * (inference). Only on the cell's last / first line, so a multi-line cell moves inside first. Without this the editor's
 * default motion goes to the next cell in document order (the cell to the right).
 */
export function cellArrow(dir: 1 | -1): Command {
  return (state, dispatch, view) => {
    const { selection } = state;
    if (!(selection instanceof TextSelection) || !selection.empty) return false;
    const $pos = selection.$head, d = $pos.depth;
    if ($pos.parent.type.name !== 'table_cell' || !view?.endOfTextblock(dir > 0 ? 'down' : 'up')) return false;
    const cell = cellPosition($pos.node(d - 2), $pos.start(d - 2), $pos.index(d - 2) + dir, $pos.index(d - 1));
    const target = cell !== null
      ? TextSelection.create(state.doc, cell + 1 + Math.min($pos.parentOffset, state.doc.nodeAt(cell)!.content.size))
      : Selection.findFrom(state.doc.resolve(dir > 0 ? $pos.after(d - 3) : $pos.before(d - 3)), dir, true);
    if (target) dispatch?.(state.tr.setSelection(target).scrollIntoView());
    return true;
  };
}
