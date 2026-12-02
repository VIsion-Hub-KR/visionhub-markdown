import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { setColumnWidth, setRowColor } from '../commands/table';
import { parseNotionMarkdown } from '../markdown';
import MEASURED_TABLE from '../markdown/fixtures/notion-6d-table.md?raw';
import { NOTION_COLORS } from '../schema';
import { createNotionEditor } from './createEditor';
import { cellStyles } from './tableStyle';

// 부록6D D1-09 (column width, min 35), D1-17 (row/column colors; column > row > header background).

afterEach(() => { document.body.replaceChildren(); });

/** Shown [width, color] per cell, row by row ('-' = none). */
function grid(markdown: string): string[][] {
  const doc = parseNotionMarkdown(markdown);
  const styles = new Map(cellStyles(doc).map(style => [style.pos, style]));
  const out: string[][] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'table_row') out.push([]);
    if (node.type.name === 'table_cell') { const style = styles.get(pos); out[out.length - 1].push(`${style?.width ?? '-'} ${style?.color ?? '-'}`); }
    return true;
  });
  return out;
}

describe('표 칸 너비·색 (cellStyles)', () => {
  it('measured table: every column 176.75; the red column beats the blue row (D1-17)', () => {
    expect(grid(MEASURED_TABLE)).toEqual([
      ['176.75 -', '176.75 red', '176.75 -', '176.75 -'],
      ['176.75 -', '176.75 red', '176.75 -', '176.75 -'],
      ['176.75 blue_bg', '176.75 red', '176.75 blue_bg', '176.75 blue_bg'],
      ['176.75 -', '176.75 red', '176.75 -', '176.75 -'],
    ]);
  });
  it('a cell color beats its column and row (inference); widths below 35 show as 35; no colgroup → no width', () => {
    const source = '<table header-row="true">\n<colgroup>\n<col width="10" color="red_bg" />\n<col />\n</colgroup>\n<tr color="gray">\n<td color="green">\na\n</td>\n<td>\nb\n</td>\n</tr>\n</table>';
    expect(grid(source)).toEqual([['35 green', '- gray']]);
    expect(grid('| a | b |\n| --- | --- |')).toEqual([['- -', '- -']]);
  });
});

describe('편집기 DOM (tableStylePlugin)', () => {
  it('cells get width/min-width/max-width and data-cell-color; a cell keeps no data-color it does not own', () => {
    const mount = document.createElement('div');
    document.body.append(mount);
    const editor = createNotionEditor({ mount, source: MEASURED_TABLE });
    const cell = (row: number, column: number) => mount.querySelectorAll('tr')[row].querySelectorAll('td')[column] as HTMLElement;
    expect(cell(0, 0).style.width).toBe('176.75px');
    expect([cell(0, 0).style.minWidth, cell(0, 0).style.maxWidth]).toEqual(['176.75px', '176.75px']);
    expect(cell(0, 1).getAttribute('data-cell-color')).toBe('red'); // header row: column color wins over the header background
    expect(cell(2, 0).getAttribute('data-cell-color')).toBe('blue_bg');
    expect(cell(2, 1).getAttribute('data-cell-color')).toBe('red');
    expect(cell(0, 0).hasAttribute('data-cell-color')).toBe(false);
    expect(cell(0, 1).hasAttribute('data-color')).toBe(false); // the DOM must not read back as the cell's own color
    expect(mount.querySelectorAll('tr')[2].getAttribute('data-row-color')).toBe('blue_bg');

    // Commands update the cells.
    const { view } = editor;
    view.dispatch(setColumnWidth(view.state, 1, 0, 215)!);
    expect(cell(1, 0).style.width).toBe('215px');
    view.dispatch(setRowColor(view.state, 1, 2, null)!);
    expect(cell(2, 0).hasAttribute('data-cell-color')).toBe(false);
    expect(cell(2, 1).getAttribute('data-cell-color')).toBe('red');
    editor.destroy();
  });
});

describe('editor.css 칸 색 규칙 (D1-17)', () => {
  const css = readFileSync('src/notion/styles/editor.css', 'utf8'); // vitest empties CSS imports; runs from the app root
  it('the header background applies only to cells without a color (cell, column or row color wins)', () => {
    const rule = /([^{}]+)\{\s*background: var\(--nb-table-header-bg\);\s*\}/.exec(css);
    expect(rule).not.toBeNull();
    const selectors = rule![1].split(',\n').map(selector => selector.trim()).filter(Boolean);
    expect(selectors).toHaveLength(3);
    for (const selector of selectors) expect(selector.endsWith(':not([data-color], [data-cell-color])'), selector).toBe(true);
  });
  it('9 text colors and 9 backgrounds for data-color and data-cell-color on cells', () => {
    for (const color of NOTION_COLORS) {
      expect(css).toContain(`:is(td, th):is([data-color='${color}'], [data-cell-color='${color}']) { color: var(--nb-${color}); }`);
      expect(css).toContain(`:is(td, th):is([data-color='${color}_bg'], [data-cell-color='${color}_bg']) { background: var(--nb-${color}-block-bg); }`);
    }
  });
});
