import { closeHistory } from '@milkdown/kit/prose/history';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { writeRichClipboard, type RichClipboardData } from '../clipboard/native';
import { toJsonNodes } from '../clipboard/notionJson';
import { inlinePlainText } from '../clipboard/plain';
import { cellRect, clearCells, columnCount, type CellIndex, type CellRect } from '../commands/table';
import { isNative } from '../../native';

// Cell range of a simple table (REA 부록6D D1-15): press in a cell and drag into another cell. The range is this plugin's
// state, not a ProseMirror selection: the selection stays a caret in the anchor cell (raw t_cellsel `sel`: collapsed, offset
// 0, in the press cell), so every existing key and click keeps working as before. ui/TableControls.tsx runs the drag and
// draws the range (one 2px box, the 6×12 handle, the pills of its rows and columns).
// Not prosemirror-tables' tableEditing(): it would replace ↑/↓ (D1-07 keeps the character column; its arrows jump to the
// cell start), triple click, paste into cells and the selection normalization.
//
// With a range:
// - Esc clears it (inference; the caret stays). A press anywhere also clears it (TableControls).
// - Backspace / Delete clear the text of its cells, one undo step; the range stays (inference).
// - ⌘C copies its cells as tab-separated rows, a cell with a tab or line break in quotes (inference).
// - Typing, arrows, Tab, Enter act on the caret as usual and drop the range (inference: Notion not measured; nothing is lost).
// - ⌘/ opens the table block menu as before (the caret is in the table). No right-click menu of our own (the browser's).

export type CellRange = {
  /** Position of the table node. */
  pos: number;
  anchor: CellIndex;
  head: CellIndex;
  /** The pointer is still down: ProseMirror keeps the caret while the browser stretches its own selection. */
  dragging: boolean;
};
/** `{ range }` sets or clears it; 'keep' = a change made on the range's own cells (it maps along). */
type Meta = { range: CellRange | null } | 'keep';

export const tableRangeKey = new PluginKey<CellRange | null>('notionTableRange');

export const cellRangeOf = (state: EditorState): CellRange | null => tableRangeKey.getState(state) ?? null;
export const setCellRange = (tr: Transaction, range: CellRange | null): Transaction => tr.setMeta(tableRangeKey, { range } satisfies Meta);
export const rangeRect = (range: CellRange): CellRect => cellRect(range.anchor, range.head);

/** The range when its table is still at `pos` and both cells exist there, else null. */
function checked(doc: PMNode, range: CellRange): CellRange | null {
  const table = doc.nodeAt(range.pos);
  if (table?.type.name !== 'table') return null;
  const rows = table.childCount, cols = columnCount(table);
  const ok = (cell: CellIndex) => cell.row >= 0 && cell.row < rows && cell.col >= 0 && cell.col < cols;
  return ok(range.anchor) && ok(range.head) ? range : null;
}

/** Backspace / Delete on the range: its cells' text goes in one undo step, the range stays. (inference) */
export function clearRange(state: EditorState): Transaction | null {
  const range = cellRangeOf(state);
  const tr = range && clearCells(state, range.pos, rangeRect(range));
  return tr && closeHistory(tr.setMeta(tableRangeKey, 'keep' satisfies Meta));
}

/** A cell's text for a tab-separated copy: quoted (quotes doubled) when it holds a tab or a line break. (inference) */
const field = (text: string) => (/[\t\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** Cells of `rect` as text: cells joined by tabs, rows by line breaks; mentions and equations as Notion's plain copy writes them. */
export function cellsText(table: PMNode, rect: CellRect, now: Date = new Date()): string {
  const lines: string[] = [];
  for (let r = rect.top; r <= rect.bottom && r < table.childCount; r++) {
    const row = table.child(r), cells: string[] = [];
    for (let c = rect.left; c <= rect.right && c < row.childCount; c++) cells.push(field(inlinePlainText(toJsonNodes(row.child(c).content), now)));
    lines.push(cells.join('\t'));
  }
  return lines.join('\n');
}

/** Clipboard data of the range (text only), or null without a range. */
export function rangeClipboard(state: EditorState, now: Date = new Date()): RichClipboardData | null {
  const range = cellRangeOf(state), table = range && state.doc.nodeAt(range.pos);
  if (!range || !table) return null;
  return { plain: cellsText(table, rangeRect(range), now), html: '', notionJson: null, notionText: null };
}

const report = (error: unknown) => console.error(`클립보드에 쓰지 못했습니다. ${error instanceof Error ? error.message : String(error)}`);

export function tableRangePlugin(): Plugin<CellRange | null> {
  return new Plugin<CellRange | null>({
    key: tableRangeKey,
    state: {
      init: () => null,
      apply(tr, value) {
        const meta = tr.getMeta(tableRangeKey) as Meta | undefined;
        if (meta && meta !== 'keep') return meta.range && checked(tr.doc, meta.range);
        if (!value) return null;
        if (meta === 'keep') {
          const mapped = tr.mapping.mapResult(value.pos, 1);
          return mapped.deleted ? null : checked(tr.doc, { ...value, pos: mapped.pos });
        }
        // Any other edit or caret move (typing, arrows, Tab, undo, a click) ends the range. (inference)
        return tr.docChanged || tr.selectionSet ? null : value;
      },
    },
    props: {
      // editor.css: no text highlight and no focused-cell box (D1-16) while a range shows (raw t_cellsel: only the range box).
      attributes: (state): Record<string, string> => (cellRangeOf(state) ? { 'data-cell-range': 'true' } : {}),
      // While the pointer is down the browser stretches its own selection over the cells; the caret stays where it is.
      createSelectionBetween: view => (cellRangeOf(view.state)?.dragging ? view.state.selection : null),
      handleKeyDown(view, event) {
        if (!view.editable || !cellRangeOf(view.state)) return false;
        if (event.key === 'Escape') {
          view.dispatch(setCellRange(view.state.tr, null));
          return true;
        }
        if (event.key === 'Backspace' || event.key === 'Delete') {
          const tr = clearRange(view.state);
          if (tr) view.dispatch(tr);
          return true; // empty cells: nothing to do, and the caret's own Backspace must not join cells
        }
        // In the app ⌘C writes the pasteboard here (WebKit fires no copy event for a caret); in a browser the copy event does.
        if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c' && isNative()) {
          const data = rangeClipboard(view.state);
          if (data) writeRichClipboard(data).catch(report);
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        // A caret has nothing to copy: cancelling beforecopy lets the browser fire the copy event anyway.
        beforecopy: (view: EditorView, event: Event) => {
          if (!cellRangeOf(view.state)) return false;
          event.preventDefault();
          return true;
        },
        copy: (view: EditorView, event: ClipboardEvent) => {
          const data = rangeClipboard(view.state);
          if (!data) return false;
          writeRichClipboard(data, event).catch(report);
          return true;
        },
      },
    },
  });
}
