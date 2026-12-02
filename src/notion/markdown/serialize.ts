import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { canHaveChildren, childBlocks, contentOf, LIST_TYPES, type TableCol } from '../schema';
import { FOOTNOTE_DEF } from './extended';
import { escapeAttr, serializeInline } from './inline';
import { startsBlock } from './parse';

// Block tree → canonical Notion Markdown v2. REA 부록2 §2–§5, with the exact shapes Notion's MCP printed
// (CL_REA_추가측정_raw/*/mcp*.md): one blank line between blocks, one newline between items of the same list,
// list children indented (2 under "-", marker width under "1."), container children unindented inside tags.

type Entry = { content: PMNode; children: PMNode[] };

/** Blocks that cannot own children write them as following siblings (plain <h1>-<h4>). 부록2 §3 */
function entries(blocks: readonly PMNode[]): Entry[] {
  const out: Entry[] = [];
  for (const block of blocks) {
    const content = contentOf(block), children = childBlocks(block);
    if (content.type.name === 'column') { out.push(...entries(children)); continue; } // column outside column_list
    if (children.length && !canHaveChildren(block)) { out.push({ content, children: [] }, ...entries(children)); continue; }
    out.push({ content, children });
  }
  return out;
}

const indent = (text: string, width: number) => text.split('\n').map(line => line ? ' '.repeat(width) + line : line).join('\n');
const colorAttr = (content: PMNode) => content.attrs.color ? ` color="${escapeAttr(content.attrs.color)}"` : '';

function edgeWhitespace(content: PMNode): boolean {
  const first = content.firstChild, last = content.lastChild;
  return !!(first?.isText && /^[ \t]/.test(first.text!)) || !!(last?.isText && /[ \t]$/.test(last.text!));
}
function onlyBreaks(content: PMNode): boolean {
  let only = content.childCount > 0;
  content.forEach(node => { if (node.type.name !== 'hard_break') only = false; });
  return only;
}

/** `<name attrs>`↵title↵↵children↵`</name>`; `<p />` stands for an empty title. 부록2 §3 */
function tagForm(name: string, attrs: string, title: string, children: PMNode[]): string {
  let out = `<${name}${attrs}>\n${title === '' ? '<p />' : title}`;
  if (children.length) out += '\n\n' + serializeBlocks(children);
  return out + `\n</${name}>`;
}

function serializeBlocks(blocks: readonly PMNode[], listChild = false): string {
  let out = '', prev = '', number = 0, prevText = '';
  for (const entry of entries(blocks)) {
    const type = entry.content.type.name;
    number = type === 'numbered' && prev === 'numbered' ? number + 1 : 1;
    const text = serializeEntry(entry, listChild, number, prevText);
    if (out) out += LIST_TYPES.has(type) && type === prev ? '\n' : '\n\n';
    out += text;
    prev = type;
    prevText = text;
  }
  return out;
}

/** Fence longer than any backtick run inside. 부록2 §5-2 */
function fenced(code: string, info: string): string {
  let longest = 0;
  for (const run of code.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${info}\n${code}\n${fence}`;
}

// Raw labels from parse.ts whose source reads back only in some places.
const FRONTMATTER = '문서 속성', INDENTED_CODE = '들여쓴 코드';
const LIST_LINE = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const isFrontmatter = (content: PMNode) => content.type.name === 'raw' && content.attrs.label === FRONTMATTER;

/**
 * A raw block is its source, except where the editor moved it to a place that source reads back as something else
 * (설계 §2 원문 보존): frontmatter below the top (the first one is hoisted by serializeNotionMarkdown), indented code
 * in a list item, right after one or after a footnote (both take indented lines). Those keep their text as fenced code.
 */
function rawSource(raw: PMNode, listChild: boolean, after: string): string {
  const source = String(raw.attrs.source);
  if (raw.attrs.label === FRONTMATTER) return fenced(source, 'yaml');
  if (raw.attrs.label === INDENTED_CODE && (listChild || LIST_LINE.test(after) || FOOTNOTE_DEF.test(after))) {
    return fenced(source.split('\n').map(line => line.replace(/^(?: {4}| {0,3}\t| +$)/, '')).join('\n'), '');
  }
  return source;
}

function listChildren(children: PMNode[], width: number): string {
  return children.length ? '\n' + indent(serializeBlocks(children, true), width) : '';
}

/** `after`: the text of the block written just before (same region), '' for the first. */
function serializeEntry({ content, children }: Entry, listChild: boolean, number: number, after: string): string {
  const type = content.type.name;
  const hasText = ['paragraph', 'heading', 'bulleted', 'numbered', 'todo', 'toggle', 'quote'].includes(type);
  const text = hasText ? serializeInline(content.content) : ''; // at a line start (paragraph, "> ", tag title)
  // After "# ", "- ", "1. " nothing is escaped as a line start: Notion writes "### 1. 제목". 추가측정 MD18
  let marked = hasText ? serializeInline(content.content, 'inline') : '';
  if (/^-[- \t]*$/.test(marked) && /-.*-/.test(marked)) marked = '\\' + marked; // "- --" would read as a divider
  const color = colorAttr(content);
  const awkward = edgeWhitespace(content) || onlyBreaks(content); // must keep exact text → tag form (Notion: trailing space → <p>)
  switch (type) {
    case 'paragraph': {
      if (text === '' && !color && !children.length) return '<p />';
      // Paragraph children of a "-"/"1." item are always written as <p>. 추가측정 KX21g, KX25e
      if (color || children.length || awkward || listChild || startsBlock(text)) return tagForm('p', color, text, children);
      return text;
    }
    case 'heading': {
      const level = Math.min(Math.max(Number(content.attrs.level) || 1, 1), 4);
      if (content.attrs.toggle) {
        const attrs = ` heading="h${level}"${color}`;
        return text === '' && !children.length ? `<toggle${attrs}></toggle>` : tagForm('toggle', attrs, text, children);
      }
      if (color || awkward) return tagForm(`h${level}`, color, text, []);
      return `${'#'.repeat(level)} ${marked}`; // empty heading = "# " (추가측정 KB16, HV15)
    }
    case 'bulleted': {
      // 목록 형식 (format) has no v2 notation and is not written: Notion's MCP fetch still shows `- item`.
      // [측정 2026-12-02 메인 세션 M2], 부록6D §3 "글머리 정사각형"
      if (!color && text !== '' && !awkward) return `- ${marked}${listChildren(children, 2)}`;
      return `<ul>\n${text === '' && !children.length ? `<li${color}></li>` : tagForm('li', color, text, children)}\n</ul>`;
    }
    case 'numbered': {
      const format = content.attrs.format;
      if (!color && !format && text !== '' && !awkward) return `${number}. ${marked}${listChildren(children, String(number).length + 2)}`;
      // A tag-form item inside a running list keeps its number with start (Notion: <ol type="i" start="3">). 본문 §4-3
      const attrs = `${format ? ` type="${escapeAttr(format)}"` : ''}${number > 1 ? ` start="${number}"` : ''}`;
      return `<ol${attrs}>\n${text === '' && !children.length ? `<li${color}></li>` : tagForm('li', color, text, children)}\n</ol>`;
    }
    case 'todo': {
      const box = content.attrs.checked ? '[x]' : '[ ]';
      if (!color && !awkward) return `- ${box} ${marked}${listChildren(children, 2)}`; // empty: "- [ ] " (추가측정 V3 B03)
      return tagForm('todo', ` checked="${content.attrs.checked ? 'true' : 'false'}"${color}`, text, children);
    }
    case 'toggle':
      return text === '' && !children.length ? `<toggle${color}></toggle>` : tagForm('toggle', color, text, children);
    case 'quote': {
      // Quote size ("크게") has no v2 notation and is not written. 설계 §8, 추가측정 D-12
      if (!color && !children.length && !awkward && !startsBlock(text)) return text === '' ? '>' : `> ${text}`;
      return tagForm('quote', color, text, children);
    }
    case 'callout': {
      const attrs = `${content.attrs.icon ? ` icon="${escapeAttr(content.attrs.icon)}"` : ''}${color}`; // no icon → no attribute (D-4)
      return children.length ? `<callout${attrs}>\n${serializeBlocks(children)}\n</callout>` : `<callout${attrs}></callout>`; // D-14
    }
    case 'code_block': return fenced(content.textContent, String(content.attrs.language ?? '').replace(/[`\n]/g, ''));
    case 'equation': {
      const tex = content.textContent;
      if (color || /^\$\$[ \t]*$/m.test(tex)) return tex.includes('\n') ? `<equation${color}>\n${tex}\n</equation>` : `<equation${color}>${tex}</equation>`;
      return `$$\n${tex}\n$$`;
    }
    case 'divider': return '---';
    case 'image': {
      const { src, caption } = content.attrs as { src: string; caption: string };
      if (color) {
        const body = String(caption).replace(/&(?=#?[a-zA-Z0-9]+;)/g, '&amp;').replace(/</g, '&lt;');
        return body ? `<image source="${escapeAttr(src)}"${color}>${body}</image>` : `<image source="${escapeAttr(src)}"${color} />`;
      }
      const dest = /[\s()<>]/.test(src) ? `<${src.replace(/[<>\\]/g, '\\$&')}>` : src;
      // "<" too: a caption "</toggle>" would close the container around it. 부록2 §5-2 (v2 escapes <)
      return `![${String(caption).replace(/[\\[\]<]/g, '\\$&')}](${dest}${content.attrs.title ?? ''})`; // title as written (extended.ts)
    }
    case 'toc': return `<table-of-contents${color} />`;
    case 'table': return serializeTable(content);
    case 'column_list': {
      const columns = children.map(child => {
        const column = contentOf(child);
        const own = column.type.name === 'column' ? childBlocks(child) : [child];
        const ratio = column.type.name === 'column' && column.attrs.ratio != null ? ` ratio="${column.attrs.ratio}"` : '';
        return `<column${ratio}>\n${own.length ? serializeBlocks(own) : '<p />'}\n</column>`;
      });
      return `<columns>\n${columns.join('\n')}\n</columns>`;
    }
    case 'raw': return rawSource(content, listChild, after);
    default: return text;
  }
}

function serializeTable(table: PMNode): string {
  const rows: PMNode[] = [];
  table.forEach(row => rows.push(row));
  const cellsOf = (row: PMNode) => { const cells: PMNode[] = []; row.forEach(cell => cells.push(cell)); return cells; };
  const { headerRow, headerColumn, cols, fitPageWidth } = table.attrs as { headerRow: boolean; headerColumn: boolean; cols: TableCol[] | null; fitPageWidth: boolean | null };
  const styled = !headerRow || headerColumn || cols != null || fitPageWidth != null
    || rows.some(row => row.attrs.color || cellsOf(row).some(cell => cell.attrs.color));
  if (!styled) {
    // Plain tables use GFM pipes; "|" in cells is escaped. 부록2 §3 표
    const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
    const out = rows.map(row => line(cellsOf(row).map(cell => serializeInline(cell.content, 'cell'))));
    out.splice(1, 0, line(cellsOf(rows[0]).map(() => '---')));
    return out.join('\n');
  }
  // Attribute order fit-page-width, header-row, header-column: inference from the order of Notion's Markdown spec
  // (Notion's own saves never wrote fit-page-width, 부록6D §3 너비에 맞추기).
  const fit = fitPageWidth == null ? '' : ` fit-page-width="${fitPageWidth}"`;
  const attrs = `${fit}${headerRow ? ' header-row="true"' : ''}${headerColumn ? ' header-column="true"' : ''}`;
  // <col width="176.75" color="red" />: only the attributes that are set, `<col />` for neither; numbers as String(n).
  // 부록6D §3 (CL_REA_6D/mcp_samples.json table_colored_resized, table_header_column_fit_width)
  const group = cols ? `<colgroup>\n${cols.map(col => `<col${col.width != null ? ` width="${col.width}"` : ''}${col.color ? ` color="${escapeAttr(col.color)}"` : ''} />`).join('\n')}\n</colgroup>\n` : '';
  const body = rows.map(row => `<tr${colorAttr(row)}>\n${cellsOf(row).map(cell => {
    const text = serializeInline(cell.content, 'cell').replace(/\\\|/g, '|');
    return text ? `<td${colorAttr(cell)}>\n${text}\n</td>` : `<td${colorAttr(cell)}></td>`; // empty cell `<td></td>`: 부록6D §3 MCP
  }).join('\n')}\n</tr>`);
  return `<table${attrs}>\n${group}${body.join('\n')}\n</table>`;
}

/** Serialize a `doc` to canonical Notion Markdown v2 (ends with one newline; an empty document is ""). */
export function serializeNotionMarkdown(doc: PMNode): string {
  const blocks: PMNode[] = [];
  doc.forEach(block => blocks.push(block));
  if (blocks.length === 1 && !childBlocks(blocks[0]).length) {
    const only = contentOf(blocks[0]);
    if (only.type.name === 'paragraph' && only.childCount === 0 && !only.attrs.color) return '';
  }
  // Frontmatter is read only at the top of the file: one moved down (a block put above it) goes back there.
  const front = blocks.findIndex(block => isFrontmatter(contentOf(block)));
  const head = front < 0 ? '' : String(contentOf(blocks[front]).attrs.source);
  if (front >= 0) blocks.splice(front, 1, ...childBlocks(blocks[front]));
  const body = serializeBlocks(blocks);
  const text = head && body ? `${head}\n\n${body}` : head || body;
  return text ? text + '\n' : '';
}
