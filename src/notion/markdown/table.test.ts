import { describe, expect, it } from 'vitest';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { notionSchema as schema, type TableCol } from '../schema';
import { parseInline, parseNotionMarkdown, serializeNotionMarkdown } from '.';
import { outline } from './outline';
import MEASURED_TABLE from './fixtures/notion-6d-table.md?raw';

// Table save format: <colgroup>/<col width color>, <tr color>, fit-page-width. REA 부록6D §3, D1-09, D1-14, D1-17.
// MEASURED_TABLE: the caller-supplied Notion MCP fetch of the test table "D 조작" after the D1 measurements (column
// color, 너비에 맞추기, blue row, empty column and row, Shift+Enter line break).

const tableOf = (doc: PMNode) => doc.child(0).firstChild!;
const row = (color: string | null, ...cells: string[]) => schema.nodes.table_row.create({ color }, cells.map(text => schema.nodes.table_cell.create(null, parseInline(text))));
const docOf = (attrs: Record<string, unknown>, ...rows: PMNode[]) => schema.nodes.doc.create(null, [schema.nodes.block.create(null, [schema.nodes.table.create(attrs, rows)])]);
const col = (width: number | null, color: string | null = null): TableCol => ({ width, color });

describe('표 저장 표기 (부록6D §3)', () => {
  it('측정한 표: 읽고 다시 쓰면 바이트 단위로 같다', () => {
    const doc = parseNotionMarkdown(MEASURED_TABLE);
    doc.check();
    expect(serializeNotionMarkdown(doc)).toBe(MEASURED_TABLE);
  });

  it('colgroup·행 색이 있는 표도 편집 가능한 표로 읽는다 (raw가 아니다)', () => {
    const doc = parseNotionMarkdown(MEASURED_TABLE);
    const table = tableOf(doc);
    expect(table.type.name).toBe('table');
    expect(table.attrs.cols).toEqual([col(176.75), col(176.75, 'red'), col(176.75), col(176.75)]);
    expect(table.attrs.fitPageWidth).toBeNull();
    expect(outline(doc).split('\n').slice(1)).toEqual([
      '  | D 조작 1 | D 조작 2 | D 조작 3 |  |', '  | D 가 | D 나 | D 다 |  |', '  | D 라 | D 마 | D 바 |  | row@blue_bg', '  |  | 줄1⏎줄2 |  |  |',
    ]);
  });

  it('fit-page-width·header-column·칸 색 / <col> 한쪽 속성만 / 색 이름 정규화 / th', () => {
    const source = '<table fit-page-width="false" header-column="true">\n<colgroup>\n<col color="red_background" />\n<col width="215" />\n</colgroup>\n<tr>\n<th color="default">\na\n</th>\n<td color="green">\nb\n</td>\n</tr>\n</table>';
    const doc = parseNotionMarkdown(source);
    expect(tableOf(doc).attrs).toMatchObject({ headerRow: false, headerColumn: true, fitPageWidth: false, cols: [col(null, 'red_bg'), col(215)] });
    expect(serializeNotionMarkdown(doc)).toBe('<table fit-page-width="false" header-column="true">\n<colgroup>\n<col color="red_bg" />\n<col width="215" />\n</colgroup>\n<tr>\n<td>\na\n</td>\n<td color="green">\nb\n</td>\n</tr>\n</table>\n');
    const fit = '<table fit-page-width="true" header-row="true">\n<tr>\n<td>\na\n</td>\n</tr>\n</table>\n';
    expect(tableOf(parseNotionMarkdown(fit)).attrs.fitPageWidth).toBe(true);
    expect(serializeNotionMarkdown(parseNotionMarkdown(fit))).toBe(fit);
  });

  it('col이 열 수보다 적으면 빈 <col />로 채운다 (빈 col 표기: mcp_samples.json table_colored_resized)', () => {
    const doc = parseNotionMarkdown('<table header-row="true">\n<colgroup>\n<col width="215" />\n</colgroup>\n<tr>\n<td>\na\n</td>\n<td>\nb\n</td>\n</tr>\n</table>');
    expect(tableOf(doc).attrs.cols).toEqual([col(215), col(null)]);
    expect(serializeNotionMarkdown(doc)).toBe('<table header-row="true">\n<colgroup>\n<col width="215" />\n<col />\n</colgroup>\n<tr>\n<td>\na\n</td>\n<td>\nb\n</td>\n</tr>\n</table>\n');
  });

  it('쓰기: 기본값만 있는 표는 파이프 표, 새 속성 하나라도 있으면 <table> 형식', () => {
    expect(serializeNotionMarkdown(docOf({}, row(null, 'a', 'b'), row(null, 'c', '')))).toBe('| a | b |\n| --- | --- |\n| c |  |\n');
    const tag = (attrs: Record<string, unknown>, rowColor: string | null = null) => serializeNotionMarkdown(docOf(attrs, row(null, 'a'), row(rowColor, 'b')));
    const body = (second = '<tr>') => `<tr>\n<td>\na\n</td>\n</tr>\n${second}\n<td>\nb\n</td>\n</tr>\n</table>\n`;
    expect(tag({}, 'blue_bg')).toBe(`<table header-row="true">\n${body('<tr color="blue_bg">')}`);
    expect(tag({ cols: [col(176.75)] })).toBe(`<table header-row="true">\n<colgroup>\n<col width="176.75" />\n</colgroup>\n${body()}`);
    expect(tag({ cols: [col(120, 'gray_bg')] })).toBe(`<table header-row="true">\n<colgroup>\n<col width="120" color="gray_bg" />\n</colgroup>\n${body()}`);
    expect(tag({ cols: [col(null)] })).toBe(`<table header-row="true">\n<colgroup>\n<col />\n</colgroup>\n${body()}`);
    expect(tag({ fitPageWidth: true, headerColumn: true })).toBe(`<table fit-page-width="true" header-row="true" header-column="true">\n${body()}`);
    expect(tag({ headerRow: false })).toBe(`<table>\n${body()}`);
  });

  it('너비 수: 정수·소수 그대로, 소수 끝 0은 줄인다', () => {
    const doc = parseNotionMarkdown('<table header-row="true">\n<colgroup>\n<col width="176.750" />\n</colgroup>\n<tr>\n<td>\na\n</td>\n</tr>\n</table>');
    expect(serializeNotionMarkdown(doc)).toContain('<col width="176.75" />');
  });
});
