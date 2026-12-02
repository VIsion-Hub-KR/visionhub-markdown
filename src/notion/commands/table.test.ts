import { describe, expect, it } from 'vitest';
import { undo } from '@milkdown/kit/prose/history';
import type { EditorState, Transaction } from '@milkdown/kit/prose/state';
import { serializeNotionMarkdown } from '../markdown';
import MEASURED_TABLE from '../markdown/fixtures/notion-6d-table.md?raw';
import { BlockSelection } from './selection';
import { md, run, stateOf } from './_testkit';
import {
  cellRect, cellTextStart, clearCells, clearColumn, clearRow, columnCount, deleteColumn, deleteRow, duplicateColumn, duplicateRow, fitToWidth, insertColumn,
  insertRow, isColumnEmpty, isRowEmpty, moveColumn, moveRow, rowCount, setColumnColor, setColumnWidth, setHeaderColumn, setHeaderRow, setRowColor, tableAt,
} from './table';

// REA 부록6D D1-02~D1-23. "‸" = caret (_testkit). Styled tables are written with the helpers below:
//   cell 'c@green' = <td color="green">, '' = <td></td>; row color as the first argument of tr().

type TableCommand = (state: EditorState, tablePos: number, ...args: never[]) => Transaction | null;

const tablePos = (state: EditorState) => {
  let at = -1;
  state.doc.descendants((node, pos) => { if (at < 0 && node.type.name === 'table') at = pos; return at < 0; });
  return at;
};
/** Run a table command on the first table; the next state, or null when the command returned null. */
function apply<A extends unknown[]>(state: EditorState, command: (state: EditorState, pos: number, ...args: A) => Transaction | null, ...args: A): EditorState | null {
  const tr = command(state, tablePos(state), ...args);
  return tr && state.apply(tr);
}
const after = <A extends unknown[]>(state: EditorState, command: (state: EditorState, pos: number, ...args: A) => Transaction | null, ...args: A) => md(apply(state, command, ...args)!);

const td = (cell: string) => { const [text, color] = cell.split('@'); return `<td${color ? ` color="${color}"` : ''}>${text ? `\n${text}\n` : ''}</td>`; };
const tr = (color: string | null, ...cells: string[]) => `<tr${color ? ` color="${color}"` : ''}>\n${cells.map(td).join('\n')}\n</tr>`;
const table = (cols: string[] | null, ...rows: string[]) => `<table header-row="true">\n${cols ? `<colgroup>\n${cols.join('\n')}\n</colgroup>\n` : ''}${rows.join('\n')}\n</table>`;

const PIPE = '| a | b |\n| --- | --- |\n| c | d‸ |';

describe('표 찾기·세기 도움 함수', () => {
  it('tableAt: the table node, its block container or any position inside; else null', () => {
    const state = stateOf(`앞\n\n${PIPE}`);
    const pos = tablePos(state);
    expect(tableAt(state, pos)!.pos).toBe(pos);
    expect(tableAt(state, pos - 1)!.pos).toBe(pos); // block container
    expect(tableAt(state, state.selection.from)!.pos).toBe(pos); // caret in a cell
    expect(tableAt(state, 1)).toBeNull();
    expect(tableAt(state, -1)).toBeNull();
    expect(tableAt(state, 9999)).toBeNull();
  });
  it('rowCount / columnCount / isRowEmpty / isColumnEmpty (colors do not count)', () => {
    const { node } = tableAt(stateOf(table(null, tr(null, 'a', ''), tr('blue_bg', '@red', ''))), 0)!;
    expect([rowCount(node), columnCount(node)]).toEqual([2, 2]);
    expect([isRowEmpty(node, 0), isRowEmpty(node, 1), isRowEmpty(node, 5)]).toEqual([false, true, false]);
    expect([isColumnEmpty(node, 0), isColumnEmpty(node, 1), isColumnEmpty(node, -1)]).toEqual([false, true, false]);
  });
});

describe('행·열 삽입 (D1-02, D1-03, D1-12)', () => {
  it('insertRow: empty row at the index, caret stays; 0 = new header row; out of range → null', () => {
    const state = stateOf(PIPE);
    expect(after(state, insertRow, 1)).toBe('| a | b |\n| --- | --- |\n|  |  |\n| c | d‸ |');
    expect(after(state, insertRow, 2)).toBe('| a | b |\n| --- | --- |\n| c | d‸ |\n|  |  |');
    expect(after(state, insertRow, 0)).toBe('|  |  |\n| --- | --- |\n| a | b |\n| c | d‸ |');
    expect(insertRow(state, tablePos(state), 3)).toBeNull();
    expect(insertRow(state, tablePos(state), -1)).toBeNull();
    const text = stateOf(`앞‸\n\n${PIPE.replace('‸', '')}`);
    expect(insertRow(text, text.selection.from, 0)).toBeNull(); // a caret outside the table
  });
  it('insertColumn: empty column; no colgroup stays none, a colgroup gets a 120px entry', () => {
    expect(after(stateOf(PIPE), insertColumn, 1)).toBe('| a |  | b |\n| --- | --- | --- |\n| c |  | d‸ |');
    const styled = stateOf(table(['<col width="200" color="red" />', '<col />'], tr(null, 'a', 'b‸')));
    expect(after(styled, insertColumn, 2)).toBe(table(['<col width="200" color="red" />', '<col />', '<col width="120" />'], tr(null, 'a', 'b‸', '')));
    expect(after(styled, insertColumn, 0)).toBe(table(['<col width="120" />', '<col width="200" color="red" />', '<col />'], tr(null, '', 'a', 'b‸')));
    expect(insertColumn(styled, tablePos(styled), 3)).toBeNull();
  });
});

describe('행·열 삭제 (D1-12)', () => {
  it('deleteRow: row 0 gone → the next row is the header; the last row cannot go', () => {
    expect(after(stateOf(PIPE), deleteRow, 0)).toBe('| c | d‸ |\n| --- | --- |');
    const one = stateOf('| a‸ | b |\n| --- | --- |');
    expect(deleteRow(one, tablePos(one), 0)).toBeNull();
  });
  it('deleteRow with the caret in it: the caret goes to the end of the cell now at that place (inference)', () => {
    expect(after(stateOf('| a | b |\n| --- | --- |\n| c‸ | d |\n| ef | g |'), deleteRow, 1)).toBe('| a | b |\n| --- | --- |\n| ef‸ | g |');
    expect(after(stateOf('| a | b |\n| --- | --- |\n| c | d‸ |'), deleteRow, 1)).toBe('| a | b‸ |\n| --- | --- |');
  });
  it('deleteColumn: cells and the colgroup entry; a colgroup left with nothing set goes (inference); the last column cannot go', () => {
    expect(after(stateOf(PIPE), deleteColumn, 0)).toBe('| b |\n| --- |\n| d‸ |');
    const styled = stateOf(table(['<col width="200" />', '<col color="red" />', '<col />'], tr(null, 'a', 'b', 'c‸')));
    expect(after(styled, deleteColumn, 1)).toBe(table(['<col width="200" />', '<col />'], tr(null, 'a', 'c‸')));
    expect(after(styled, deleteColumn, 0)).toBe(table(['<col color="red" />', '<col />'], tr(null, 'b', 'c‸')));
    expect(after(stateOf(table(['<col width="200" />', '<col />'], tr(null, 'a', 'b‸'))), deleteColumn, 0)).toBe('| b‸ |\n| --- |');
    expect(after(stateOf(PIPE), deleteColumn, 1)).toBe('| a |\n| --- |\n| c‸ |'); // caret cell gone → end of the cell now there
    const one = stateOf('| a‸ |\n| --- |');
    expect(deleteColumn(one, tablePos(one), 0)).toBeNull();
  });
});

describe('복제·콘텐츠 삭제 (D1-12)', () => {
  it('duplicateRow: same text, cell colors and row color right below; the caret stays in the original', () => {
    const state = stateOf(table(null, tr(null, 'a', 'b'), tr('blue_bg', 'c‸@green', 'd')));
    expect(after(state, duplicateRow, 1)).toBe(table(null, tr(null, 'a', 'b'), tr('blue_bg', 'c‸@green', 'd'), tr('blue_bg', 'c@green', 'd')));
    expect(after(state, duplicateRow, 0)).toBe(table(null, tr(null, 'a', 'b'), tr(null, 'a', 'b'), tr('blue_bg', 'c‸@green', 'd')));
  });
  it('duplicateColumn: cells and the colgroup entry right after', () => {
    const state = stateOf(table(['<col width="215" color="red" />', '<col />'], tr(null, 'a‸@gray_bg', 'b')));
    expect(after(state, duplicateColumn, 0)).toBe(table(['<col width="215" color="red" />', '<col width="215" color="red" />', '<col />'], tr(null, 'a‸@gray_bg', 'a@gray_bg', 'b')));
    expect(after(stateOf(PIPE), duplicateColumn, 1)).toBe('| a | b | b |\n| --- | --- | --- |\n| c | d‸ | d |');
  });
  it('clearRow / clearColumn: the row/column stays, only the text goes; colors stay; an empty one → null', () => {
    const state = stateOf(table(['<col color="red" />', '<col />'], tr(null, 'a', 'b'), tr('blue_bg', 'c@green', 'de‸')));
    expect(after(state, clearRow, 1)).toBe(table(['<col color="red" />', '<col />'], tr(null, 'a', 'b'), tr('blue_bg', '@green', '‸')));
    expect(after(state, clearColumn, 0)).toBe(table(['<col color="red" />', '<col />'], tr(null, '', 'b'), tr('blue_bg', '@green', 'de‸')));
    const cleared = apply(state, clearRow, 1)!;
    expect(clearRow(cleared, tablePos(cleared), 1)).toBeNull();
  });
});

describe('행·열 옮기기 (D1-22, D1-23)', () => {
  const ROWS = '| 1 | a |\n| --- | --- |\n| 2‸ | b |\n| 3 | c |';
  it('moveRow: the row ends at index `to`, the caret goes with it; a new first row is the header', () => {
    expect(after(stateOf(ROWS), moveRow, 1, 2)).toBe('| 1 | a |\n| --- | --- |\n| 3 | c |\n| 2‸ | b |');
    expect(after(stateOf(ROWS), moveRow, 0, 2)).toBe('| 2‸ | b |\n| --- | --- |\n| 3 | c |\n| 1 | a |');
    expect(after(stateOf(ROWS), moveRow, 2, 0)).toBe('| 3 | c |\n| --- | --- |\n| 1 | a |\n| 2‸ | b |');
    const state = stateOf(ROWS);
    expect(moveRow(state, tablePos(state), 1, 1)).toBeNull();
    expect(moveRow(state, tablePos(state), 1, 3)).toBeNull();
  });
  it('moveColumn: cells, cell colors and the colgroup entry go together (inference); the caret follows its cell', () => {
    const state = stateOf(table(['<col width="215" />', '<col color="red" />', '<col />'], tr(null, 'a‸@gray_bg', 'b', 'c')));
    expect(after(state, moveColumn, 0, 2)).toBe(table(['<col color="red" />', '<col />', '<col width="215" />'], tr(null, 'b', 'c', 'a‸@gray_bg')));
    expect(after(state, moveColumn, 2, 0)).toBe(table(['<col />', '<col width="215" />', '<col color="red" />'], tr(null, 'c', 'a‸@gray_bg', 'b')));
    expect(after(stateOf(PIPE), moveColumn, 1, 0)).toBe('| b | a |\n| --- | --- |\n| d‸ | c |');
  });
});

describe('제목 행·열, 색, 너비 (D1-09, D1-13, D1-14, D1-17)', () => {
  it('setHeaderRow / setHeaderColumn; the same value → null', () => {
    const state = stateOf(PIPE);
    expect(after(state, setHeaderRow, false)).toBe(table(null, tr(null, 'a', 'b'), tr(null, 'c', 'd‸')).replace(' header-row="true"', ''));
    expect(after(state, setHeaderColumn, true)).toBe(table(null, tr(null, 'a', 'b'), tr(null, 'c', 'd‸')).replace('header-row="true"', 'header-row="true" header-column="true"'));
    expect(setHeaderRow(state, tablePos(state), true)).toBeNull();
    expect(setHeaderColumn(state, tablePos(state), false)).toBeNull();
  });
  it('setRowColor: text or background color, Notion API names folded; null = 기본 (back to a pipe table)', () => {
    const state = stateOf(PIPE);
    const blue = apply(state, setRowColor, 1, 'blue_background')!;
    expect(md(blue)).toBe(table(null, tr(null, 'a', 'b'), tr('blue_bg', 'c', 'd‸')));
    expect(after(state, setRowColor, 0, 'red')).toBe(table(null, tr('red', 'a', 'b'), tr(null, 'c', 'd‸')));
    expect(after(blue, setRowColor, 1, null)).toBe(PIPE);
    expect(setRowColor(state, tablePos(state), 1, null)).toBeNull();
  });
  it('setColumnColor: creates the colgroup; removing the last setting removes it (inference)', () => {
    const state = stateOf(PIPE);
    const red = apply(state, setColumnColor, 1, 'red')!;
    expect(md(red)).toBe(table(['<col />', '<col color="red" />'], tr(null, 'a', 'b'), tr(null, 'c', 'd‸')));
    expect(after(red, setColumnColor, 1, null)).toBe(PIPE);
    expect(after(stateOf(table(['<col width="215" />', '<col />'], tr(null, 'a‸', 'b'))), setColumnColor, 0, 'gray_bg'))
      .toBe(table(['<col width="215" color="gray_bg" />', '<col />'], tr(null, 'a‸', 'b')));
  });
  it('setColumnWidth: px, at least 35 (D1-09 `<col width="215" />`)', () => {
    const state = stateOf(PIPE);
    expect(after(state, setColumnWidth, 0, 215)).toBe(table(['<col width="215" />', '<col />'], tr(null, 'a', 'b'), tr(null, 'c', 'd‸')));
    expect(after(state, setColumnWidth, 1, 10)).toBe(table(['<col />', '<col width="35" />'], tr(null, 'a', 'b'), tr(null, 'c', 'd‸')));
    expect(setColumnWidth(state, tablePos(state), 2, 100)).toBeNull();
    expect(setColumnWidth(state, tablePos(state), 0, Number.NaN)).toBeNull();
  });
  it('fitToWidth: total / columns, colors kept, no fit-page-width: the measured save (D1-14, §3; 707 = 4 × 176.75)', () => {
    // The table before 너비에 맞추기, as mcp_samples.json table_colored_resized: 215 / red / - / -.
    const before = MEASURED_TABLE.replace(/<col width="176.75"/g, '<col').replace('<col />', '<col width="215" />');
    expect(before).toContain('<col width="215" />\n<col color="red" />\n<col />\n<col />');
    expect(serializeNotionMarkdown(apply(stateOf(before), fitToWidth, 707)!.doc)).toBe(MEASURED_TABLE);
    expect(tableAt(apply(stateOf(PIPE), fitToWidth, 708)!, 0)!.node.attrs.cols).toEqual([{ width: 354, color: null }, { width: 354, color: null }]);
    const tiny = apply(stateOf(PIPE), fitToWidth, 40)!;
    expect(tableAt(tiny, tablePos(tiny))!.node.attrs.cols).toEqual([{ width: 35, color: null }, { width: 35, color: null }]);
  });
});

describe('칸 범위 (D1-15)', () => {
  it('cellRect: the rectangle between two cells in any corner order', () => {
    expect(cellRect({ row: 1, col: 0 }, { row: 2, col: 1 })).toEqual({ top: 1, left: 0, bottom: 2, right: 1 });
    expect(cellRect({ row: 2, col: 3 }, { row: 0, col: 1 })).toEqual({ top: 0, left: 1, bottom: 2, right: 3 });
    expect(cellRect({ row: 1, col: 1 }, { row: 1, col: 1 })).toEqual({ top: 1, left: 1, bottom: 1, right: 1 });
  });
  it('cellTextStart: the caret position at offset 0 of a cell; null outside the table', () => {
    const state = stateOf('| ab | cd |\n| --- | --- |\n| ef | ‸ |');
    const ref = tableAt(state, tablePos(state))!;
    const text = (row: number, col: number) => { const pos = cellTextStart(ref, row, col)!; return state.doc.resolve(pos).parent.textContent; };
    expect([text(0, 0), text(0, 1), text(1, 0)]).toEqual(['ab', 'cd', 'ef']);
    expect(state.doc.resolve(cellTextStart(ref, 1, 0)!).parentOffset).toBe(0);
    expect(cellTextStart(ref, 1, 1)).toBe(state.selection.from); // the empty cell holding the caret
    expect([cellTextStart(ref, 2, 0), cellTextStart(ref, 0, 2), cellTextStart(ref, -1, 0)]).toEqual([null, null, null]);
  });
  it('clearCells: the text of the cells in the rectangle goes, colors and other cells stay, the caret stays (inference)', () => {
    const state = stateOf(table(['<col width="200" />', '<col />', '<col />'], tr(null, 'a', 'b', 'c'), tr('blue_bg', 'd@green', 'e‸', 'f'), tr(null, 'g', 'h', 'i')));
    expect(after(state, clearCells, { top: 1, left: 0, bottom: 2, right: 1 }))
      .toBe(table(['<col width="200" />', '<col />', '<col />'], tr(null, 'a', 'b', 'c'), tr('blue_bg', '@green', '‸', 'f'), tr(null, '', '', 'i')));
    expect(clearCells(stateOf(table(null, tr(null, '', ''), tr(null, 'x‸', ''))), 0, { top: 0, left: 0, bottom: 0, right: 1 })).toBeNull(); // already empty
  });
});

describe('한 번의 되돌리기, 커서·선택 유지', () => {
  const STYLED = table(['<col width="200" color="red" />', '<col />'], tr(null, 'a', 'b'), tr('blue_bg', 'c@green', 'd‸e'), tr(null, 'f', ''));
  const cases: [string, TableCommand, unknown[]][] = [
    ['insertRow', insertRow, [1]], ['insertColumn', insertColumn, [1]], ['deleteRow', deleteRow, [0]], ['deleteColumn', deleteColumn, [0]],
    ['duplicateRow', duplicateRow, [1]], ['duplicateColumn', duplicateColumn, [1]], ['clearRow', clearRow, [0]], ['clearColumn', clearColumn, [1]],
    ['moveRow', moveRow, [1, 2]], ['moveColumn', moveColumn, [1, 0]], ['setHeaderRow', setHeaderRow, [false]], ['setHeaderColumn', setHeaderColumn, [true]],
    ['setRowColor', setRowColor, [0, 'red']], ['setColumnColor', setColumnColor, [1, 'blue']], ['setColumnWidth', setColumnWidth, [1, 300]],
    ['fitToWidth', fitToWidth, [708]], ['clearCells', clearCells, [{ top: 0, left: 0, bottom: 1, right: 1 }]],
  ];
  for (const [name, command, args] of cases) {
    it(`${name}: one undo step restores the table and the caret`, () => {
      const state = stateOf(STYLED);
      const tr = (command as (...all: unknown[]) => Transaction | null)(state, tablePos(state), ...args);
      expect(tr).not.toBeNull();
      const next = state.apply(tr!);
      expect(md(next)).not.toBe(md(state));
      expect(next.selection.$from.parent.type.name).toBe('table_cell'); // the caret stays in a cell
      const back = run(next, undo);
      expect(md(back)).toBe(md(state));
      expect(back.selection.eq(state.selection)).toBe(true);
    });
  }
  it('attribute-only changes keep the very same caret position', () => {
    const state = stateOf(STYLED);
    for (const [command, ...args] of [[setColumnWidth, 0, 99], [setColumnColor, 0, 'gray'], [fitToWidth, 500], [setHeaderColumn, true]] as const) {
      const next = state.apply((command as (...all: unknown[]) => Transaction)(state, tablePos(state), ...args));
      expect(next.selection.eq(state.selection), String(command.name)).toBe(true);
    }
  });
  it('a text range inside the table keeps both ends in their cells', () => {
    const next = apply(stateOf('| a | b‸c |\n| --- | --- |\n| d‸e | f |'), moveRow, 1, 0)!;
    expect(md(next)).toBe('| d‸e | f |\n| --- | --- |\n| a | b‸c |');
  });
  it('a block selection of the table stays on the table block', () => {
    const state = stateOf(`앞\n\n${PIPE.replace('‸', '')}`);
    const selected = state.apply(state.tr.setSelection(BlockSelection.create(state.doc, [tablePos(state) - 1])));
    const next = apply(selected, insertRow, 0)!;
    expect(next.selection).toBeInstanceOf(BlockSelection);
    expect((next.selection as BlockSelection).positions).toEqual([tablePos(next) - 1]);
  });
});
