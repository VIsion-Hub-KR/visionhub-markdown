import type { Attrs, Node as PMNode, Schema } from '@milkdown/kit/prose/model';
import { canHaveChildren, newBlockId, normalizeColor, notionSchema, type TableCol } from '../schema';
import { COLON_FENCE, FOOTNOTE_DEF, labelKey, LINK_DEF, TITLE_LINE, validLabel } from './extended';
import { decodeEntities, isInlineTag, matchTag, parseInline, type TagMatch } from './inline';

// Notion Markdown v2 → block tree. REA 부록2 §2–§5 (v2 is canonical), with read-only compatibility for
// v1 (`{color}`, tab children), CommonMark/GFM, Notion export (`<aside>`) and the old app's `<br />` empty blocks.
// Anything not understood becomes a `raw` block holding the exact source text.

const isBlank = (line: string) => /^[ \t]*$/.test(line);
const V1_COLOR = /[ \t]*(?<!\\)\{color="([A-Za-z_]+)"\}[ \t]*$/;
const BR_ONLY = /^<br[ \t]*\/?>$/i;
const FENCE = /^(`{3,}|~{3,})(.*)$/;
const DIVIDER = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ATX = /^(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const BULLET = /^([-*+])(?:[ \t]+(.*))?$/;
const NUMBERED = /^(\d{1,9})([.)])(?:[ \t]+(.*))?$/;
const TODO = /^\[([ xX])\](?:[ \t]+(.*))?$/;
// Group 3 = the text after the destination; kept when it holds a title (Notion has none).
const IMAGE_LINE = /^!\[((?:\\.|[^\]\\])*)\]\(\s*(<(?:\\.|[^>\\\n])*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*)((?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?\s*)\)$/;
const TABLE_DELIM = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;
const EMOJI_ICON = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍(?:\p{Extended_Pictographic})|[\u{1F3FB}-\u{1F3FF}]|\p{Regional_Indicator})*️?)(?:[ \t]+|$)/u;

const RAW_LABELS: Record<string, string> = {
  page: '페이지', database: '데이터베이스', 'synced-block': '동기화 블록', 'synced-block-reference': '동기화 블록',
  tabs: '탭', tab: '탭', bookmark: '북마크', embed: '임베드', video: '동영상', file: '파일', pdf: 'PDF', audio: '오디오',
  'meeting-notes': '회의록', mail: '메일', folder: '폴더', 'custom-block': '사용자 지정 블록', external_object_instance: '연결된 콘텐츠',
  table: '표', columns: '열', ul: '글머리 기호 목록', ol: '번호 매기기 목록', details: '토글',
};
const UNKNOWN_LABELS: Record<string, string> = {
  button: '버튼', breadcrumb: '이동 경로', alias: '페이지 링크', template: '템플릿 버튼', link_preview: '링크 미리보기',
};

export function rawLabel(name: string, attrs: Record<string, string> = {}): string {
  if (name === 'unknown') return UNKNOWN_LABELS[attrs.alt] ?? '지원하지 않는 블록';
  return RAW_LABELS[name] ?? `<${name}>`;
}

/** Leading whitespace width (tab = advance to next multiple of 4). */
function indentOf(line: string): number {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') width++;
    else if (ch === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}
/** Remove `width` columns of indentation; a tab always removes a whole level. */
function dedent(line: string, width: number): string {
  let col = 0, k = 0;
  while (col < width && k < line.length) {
    if (line[k] === ' ') { col++; k++; }
    else if (line[k] === '\t') { col = width; k++; }
    else break;
  }
  return line.slice(k);
}

type ListMarker = { kind: 'bulleted' | 'numbered' | 'todo'; indent: number; offset: number; text: string; checked: boolean };
function listMarker(line: string): ListMarker | null {
  const indent = indentOf(line);
  const t = line.trimStart();
  const b = BULLET.exec(t);
  if (b && !DIVIDER.test(t)) {
    const rest = b[2] ?? '';
    const todo = TODO.exec(rest);
    if (todo) return { kind: 'todo', indent, offset: 2, text: todo[2] ?? '', checked: todo[1] !== ' ' };
    return { kind: 'bulleted', indent, offset: 2, text: rest, checked: false };
  }
  const n = NUMBERED.exec(t);
  if (n) return { kind: 'numbered', indent, offset: n[1].length + 2, text: n[3] ?? '', checked: false };
  return null;
}

/** Leading block tag (not an inline tag like <b> or <mention>), or an HTML comment. */
function blockTagAt(t: string): TagMatch | null {
  if (t[0] !== '<') return null;
  const tag = matchTag(t, 0);
  return tag && !isInlineTag(tag.name) ? tag : null;
}

/**
 * Whether a (left-trimmed) line starts a block other than a paragraph.
 * `paragraph` applies CommonMark interruption rules (only "1." and non-empty bullets interrupt a paragraph).
 */
export function startsBlock(line: string, paragraph = false): boolean {
  const t = line.trim();
  if (!t) return false;
  if (ATX.test(t) || t[0] === '>' || DIVIDER.test(t) || t.startsWith('$$') || t.startsWith('<!--') || IMAGE_LINE.test(t)) return true;
  const fence = FENCE.exec(t);
  if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) return true;
  if (blockTagAt(t)) return true;
  // A footnote definition and a `::: 이름` line interrupt a paragraph (markdown-it-footnote, -container); a link
  // definition cannot (CommonMark 4.7), but text that reads as one must not be written as a paragraph.
  if (FOOTNOTE_DEF.test(t) || COLON_FENCE.exec(t)?.[2].trim() || (!paragraph && LINK_DEF.test(t))) return true;
  const list = listMarker(t);
  if (!list) return false;
  if (!paragraph) return true;
  if (list.kind === 'numbered') return /^1[.)]/.test(t) && list.text !== '';
  return list.text !== '' || list.kind === 'todo';
}

/** A bare `:::` with text on the next line opens a container (alone it cannot be told from a closing line). */
function opensColon(lines: string[], j: number): boolean {
  return /^ {0,3}:{3,}[ \t]*$/.test(lines[j]) && j + 1 < lines.length && !isBlank(lines[j + 1]);
}
/**
 * Whether lines[j] ends the text before it: a block start, a pipe table (GFM: a table interrupts a paragraph, so
 * a list item's table child is not title text) or a bare `:::` that opens a container.
 */
function interrupts(lines: string[], j: number, paragraph = false): boolean {
  return startsBlock(lines[j].trimStart(), paragraph) || isTableStart(lines, j) || opensColon(lines, j);
}

function takeV1Color(text: string): { text: string; color: string | null } {
  const m = V1_COLOR.exec(text);
  return m ? { text: text.slice(0, m.index), color: normalizeColor(m[1]) } : { text, color: null };
}

function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '\\' && i + 1 < t.length) { cell += ch + t[i + 1]; i++; continue; }
    if (ch === '|') { cells.push(cell); cell = ''; continue; }
    cell += ch;
  }
  if (cell.trim() || !t.endsWith('|')) cells.push(cell);
  // GFM: "\|" is a pipe inside the cell, also inside code spans. REA 부록2 §5-2
  return cells.map(c => c.trim().replace(/\\\|/g, '|'));
}

function isTableStart(lines: string[], i: number): boolean {
  const head = lines[i], delim = lines[i + 1];
  if (delim === undefined || !head.includes('|') || !TABLE_DELIM.test(delim.trim()) || !delim.includes('-')) return false;
  if (!delim.includes('|') && !head.trim().startsWith('|')) return false;
  // The header row is paragraph text: "- a | b" opens a list item, not a table. GFM 4.10
  if (startsBlock(head)) return false;
  return splitRow(head).length === splitRow(delim).length;
}

type Step = { nodes: PMNode[]; next: number };
type TableCellSource = { color: string | null; text: string };
type TableRowSource = { color: string | null; cells: TableCellSource[] };
type Extent = { tag: TagMatch; content: string | null; source: string; next: number };

class BlockParser {
  /**
   * `links`: the document's link definitions (label key → destination). With `collect` the parser only gathers them
   * (first definition wins) and skips inline parsing: reference links may come before their definition. CommonMark 4.7
   */
  constructor(readonly schema: Schema, readonly links: Map<string, string> | null = null, readonly collect = false) {}

  inline(text: string): PMNode[] {
    return this.collect ? [] : parseInline(text, this.schema, this.links);
  }

  define(def: RegExpExecArray) {
    const key = labelKey(def[1]);
    if (this.collect && validLabel(def[1]) && !this.links!.has(key)) this.links!.set(key, unescapeDest(def[2]));
  }

  /** Container + optional children; children of blocks that cannot own them become following siblings. 부록2 §3 */
  make(type: string, attrs: Attrs | null, content: PMNode[] | string | null = null, children: PMNode[] = []): PMNode[] {
    const { schema } = this;
    const nodeType = schema.nodes[type];
    const inner = typeof content === 'string' ? (content ? [schema.text(content)] : []) : content ?? [];
    const node = nodeType.create(attrs, inner);
    const block = (kids: PMNode[]) => schema.nodes.block.create({ id: newBlockId() }, kids.length ? [node, schema.nodes.children.create(null, kids)] : [node]);
    if (!children.length) return [block([])];
    return canHaveChildren(node) ? [block(children)] : [block([]), ...children];
  }

  raw(source: string, label: string): PMNode[] {
    return this.make('raw', { source, label });
  }

  emptyParagraph(): PMNode {
    return this.make('paragraph', null)[0];
  }

  /** `list`: list item (or v1 tab) children, where deeper indentation is item content, never indented code. */
  parseRegion(text: string, top = false, list = false): PMNode[] {
    const lines = text.split('\n');
    const out: PMNode[] = [];
    let i = 0;
    if (top) {
      const fm = this.frontmatter(lines);
      if (fm) { out.push(...fm.nodes); i = fm.next; }
    }
    while (i < lines.length) {
      if (isBlank(lines[i])) { i++; continue; }
      const step = this.blockAt(lines, i, !list && (i === 0 || isBlank(lines[i - 1])));
      out.push(...step.nodes);
      i = step.next;
    }
    return out;
  }

  frontmatter(lines: string[]): Step | null {
    if (lines[0]?.trimEnd() !== '---' || lines.length < 3 || isBlank(lines[1])) return null;
    for (let j = 1; j < lines.length; j++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[j])) {
        const body = lines.slice(1, j);
        if (!body.some(line => /^[\w-]+[ \t]*:/.test(line))) return null;
        return { nodes: this.raw(lines.slice(0, j + 1).join('\n'), '문서 속성'), next: j + 1 };
      }
    }
    return null;
  }

  /** `code`: a 4-space line here is indented code (region start or after a blank line, outside lists). */
  blockAt(lines: string[], i: number, code = false): Step {
    const line = lines[i];
    if (code && /^ {4}/.test(line)) return this.indentedCode(lines, i);
    const t = line.trimStart();
    const fence = FENCE.exec(t);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) return this.fence(lines, i, fence[1], fence[2].trim());
    if (t.startsWith('$$')) { const step = this.mathBlock(lines, i); if (step) return step; }
    if (t.startsWith('<!--')) return this.comment(lines, i);
    if (t[0] === '<') { const step = this.tagBlock(lines, i); if (step) return step; }
    if (t[0] === ':') { const step = this.colonBlock(lines, i); if (step) return step; }
    if (t[0] === '[') { const step = this.definitions(lines, i); if (step) return step; }
    if (DIVIDER.test(t)) return { nodes: this.make('divider', null), next: i + 1 };
    const atx = ATX.exec(t);
    if (atx) return this.heading(lines, i, atx);
    if (isTableStart(lines, i)) return this.pipeTable(lines, i);
    const image = IMAGE_LINE.exec(t.trimEnd());
    if (image) return { nodes: this.make('image', { src: unescapeDest(image[2]), caption: unescapePlain(image[1]), title: /\S/.test(image[3]) ? image[3] : null }), next: i + 1 };
    if (t[0] === '>') return this.quote(lines, i);
    const list = listMarker(line);
    if (list) return this.listItem(lines, i, list);
    return this.paragraph(lines, i);
  }

  // ── fenced code, math, comments ─────────────────────────────────────────

  fence(lines: string[], i: number, marker: string, info: string): Step {
    const indent = indentOf(lines[i]);
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const t = lines[j].trimStart();
      if (t.startsWith(marker[0].repeat(marker.length)) && new RegExp(`^\\${marker[0]}+[ \\t]*$`).test(t)) break;
      body.push(dedent(lines[j], indent));
    }
    // Notion writes the language as a short name (py, ts, txt); kept exactly as written. 부록2 §2 코드
    return { nodes: this.make('code_block', { language: info }, body.join('\n')), next: Math.min(j + 1, lines.length) };
  }

  mathBlock(lines: string[], i: number): Step | null {
    const t = lines[i].trim();
    const single = /^\$\$(.+)\$\$$/.exec(t);
    if (single) return { nodes: this.make('equation', null, single[1].trim()), next: i + 1 };
    if (t !== '$$') return null;
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === '$$') return { nodes: this.make('equation', null, lines.slice(i + 1, j).join('\n')), next: j + 1 };
    }
    return null;
  }

  comment(lines: string[], i: number): Step {
    const first = lines[i].trimStart();
    for (let j = i; j < lines.length; j++) {
      const from = j === i ? 4 : 0;
      if ((j === i ? first : lines[j]).indexOf('-->', from) >= 0) return { nodes: this.raw([first, ...lines.slice(i + 1, j + 1)].join('\n'), '주석'), next: j + 1 };
    }
    return { nodes: this.raw([first, ...lines.slice(i + 1)].join('\n'), '주석'), next: lines.length };
  }

  // ── extended Markdown kept as written (extended.ts) ─────────────────────

  /** Indented code: its lines up to a line indented less than 4. Notion v2 has none. */
  indentedCode(lines: string[], i: number): Step {
    let end = i + 1;
    for (let j = i + 1; j < lines.length; j++) {
      if (isBlank(lines[j])) continue;
      if (indentOf(lines[j]) < 4) break;
      end = j + 1;
    }
    return { nodes: this.raw(lines.slice(i, end).join('\n'), '들여쓴 코드'), next: end };
  }

  /**
   * `::: 이름` … `:::` container (markdown-it-container, Pandoc div): kept whole, nested `::: 이름` lines counted and
   * fenced code skipped. Without a closing line it keeps its lines up to a blank line; a lone bare `:::` is a paragraph.
   */
  colonBlock(lines: string[], i: number): Step | null {
    const open = COLON_FENCE.exec(lines[i]);
    if (!open || (!open[2].trim() && !opensColon(lines, i))) return null;
    let depth = 1, fence: string | null = null, j = i + 1;
    for (; j < lines.length && depth > 0; j++) {
      const t = lines[j].trimStart();
      if (fence) { if (new RegExp(`^\\${fence[0]}{${fence.length},}[ \\t]*$`).test(t)) fence = null; continue; }
      const f = FENCE.exec(t);
      if (f && !(f[1][0] === '`' && f[2].includes('`'))) { fence = f[1]; continue; }
      const m = COLON_FENCE.exec(lines[j]);
      if (m) depth += m[2].trim() ? 1 : -1;
    }
    if (depth > 0) for (j = i + 1; j < lines.length && !isBlank(lines[j]);) j++;
    return { nodes: this.raw(lines.slice(i, j).join('\n'), '확장 블록'), next: j };
  }

  /**
   * Consecutive link definitions `[이름]: 주소 "제목"` (title also on the next line) and footnote definitions
   * `[^1]: 내용` with their continuation (lazy lines, and indented paragraphs after blank lines), kept as written.
   */
  definitions(lines: string[], i: number): Step | null {
    let j = i, note = false;
    while (j < lines.length) {
      const line = lines[j];
      if (FOOTNOTE_DEF.test(line)) { note = true; j++; continue; }
      const def = LINK_DEF.exec(line);
      if (def && validLabel(def[1])) {
        this.define(def);
        note = false; j++;
        if (!def[3] && j < lines.length && TITLE_LINE.test(lines[j])) j++;
        continue;
      }
      if (!note) break;
      if (isBlank(line)) {
        let k = j;
        while (k < lines.length && isBlank(lines[k])) k++;
        if (k < lines.length && indentOf(lines[k]) >= 4) { j = k; continue; }
        break;
      }
      if (indentOf(line) >= 4 || !interrupts(lines, j, true)) { j++; continue; }
      break;
    }
    if (j === i) return null;
    return { nodes: this.raw(lines.slice(i, j).join('\n'), FOOTNOTE_DEF.test(lines[i]) ? '각주 정의' : '링크 정의'), next: j };
  }

  // ── tag containers ──────────────────────────────────────────────────────

  /**
   * Find the element that starts at lines[i] (after indentation) and its closing tag, counting nested
   * same-name tags and skipping fenced code, code spans and escapes. A remainder after the closing tag on the
   * same line is put back as a new line.
   */
  extent(lines: string[], i: number): Extent | null {
    const first = lines[i].trimStart();
    const tag = matchTag(first, 0);
    if (!tag || tag.closing) return null;
    if (tag.selfClosing) return this.finish(lines, i, first, tag, null, i, tag.length, first);
    let depth = 1, fence: string | null = null;
    const parts: string[] = [];
    for (let j = i; j < lines.length; j++) {
      const line = j === i ? first : lines[j];
      let p = j === i ? tag.length : 0;
      if (j > i) {
        const t = line.trimStart();
        if (fence) {
          if (new RegExp(`^\\${fence[0]}{${fence.length},}[ \\t]*$`).test(t)) fence = null;
          parts.push(line); continue;
        }
        const f = FENCE.exec(t);
        if (f && !(f[1][0] === '`' && f[2].includes('`'))) { fence = f[1]; parts.push(line); continue; }
      }
      const start = p;
      while (p < line.length) {
        const ch = line[p];
        if (ch === '\\') { p += 2; continue; }
        if (ch === '`') {
          let n = 0; while (line[p + n] === '`') n++;
          const close = line.indexOf('`'.repeat(n), p + n);
          p = close >= 0 ? close + n : p + n; continue;
        }
        if (ch !== '<') { p++; continue; }
        if (line.startsWith('<code>', p)) { const close = line.indexOf('</code>', p + 6); if (close >= 0) { p = close + 7; continue; } }
        const inner = matchTag(line, p);
        if (inner && inner.name === tag.name) {
          if (inner.closing) {
            if (--depth === 0) {
              parts.push(line.slice(start, p));
              const content = parts.join('\n');
              const source = (j === i ? '' : [first, ...lines.slice(i + 1, j)].join('\n') + '\n') + line.slice(0, p + inner.length);
              return this.finish(lines, i, first, tag, content, j, p + inner.length, line, source);
            }
          } else if (!inner.selfClosing) depth++;
        }
        p += inner ? inner.length : 1;
      }
      parts.push(line.slice(start));
    }
    return null;
  }

  finish(lines: string[], i: number, first: string, tag: TagMatch, content: string | null, j: number, end: number, line: string, source = first.slice(0, end)): Extent {
    const tail = line.slice(end);
    let next = j + 1;
    if (!isBlank(tail)) { lines[j] = tail; next = j; }
    return { tag, content, source: content === null ? first.slice(0, tag.length) : source, next };
  }

  tagBlock(lines: string[], i: number): Step | null {
    const t = lines[i].trimStart();
    const head = matchTag(t, 0);
    if (!head || isInlineTag(head.name)) return null;
    if (head.closing) return { nodes: this.raw(t, rawLabel(head.name)), next: i + 1 };
    const ext = this.extent(lines, i);
    if (!ext) return { nodes: this.raw(t, rawLabel(head.name, head.attrs)), next: i + 1 };
    const nodes = this.element(ext.tag, ext.content);
    return { nodes: nodes ?? this.raw(ext.source, rawLabel(ext.tag.name, ext.tag.attrs)), next: ext.next };
  }

  /** Split container content into title (text right after the opening tag) and children (after a blank line). 부록2 §3 */
  titled(content: string | null): { title: string; children: PMNode[] } {
    if (content === null) return { title: '', children: [] };
    let lines = content.split('\n');
    if (lines.length > 1 && lines[0] === '') lines = lines.slice(1);
    if (lines.length > 1 && isBlank(lines[lines.length - 1])) lines = lines.slice(0, -1);
    if (!lines.length || isBlank(lines[0])) return { title: '', children: this.parseRegion(lines.join('\n')) };
    if (/^<p[ \t]*\/>$|^<empty-block[ \t]*\/>$/.test(lines[0].trim())) return { title: '', children: this.parseRegion(lines.slice(1).join('\n')) };
    let k = 1;
    while (k < lines.length && !isBlank(lines[k]) && !interrupts(lines, k)) k++;
    return { title: lines.slice(0, k).join('\n'), children: this.parseRegion(lines.slice(k).join('\n')) };
  }

  /** Children-only content (callout, column, aside), trimmed of the newline after/before the tags. */
  body(content: string | null): PMNode[] {
    return content === null ? [] : this.parseRegion(content);
  }

  /** Items of a structural wrapper (<ul>, <ol>, <columns>, <table>, <tr>): only `name` elements, else null → raw. */
  items(content: string | null, names: string[]): { tag: TagMatch; content: string | null }[] | null {
    if (content === null) return [];
    const lines = content.split('\n');
    const out: { tag: TagMatch; content: string | null }[] = [];
    for (let i = 0; i < lines.length;) {
      if (isBlank(lines[i])) { i++; continue; }
      const t = lines[i].trimStart();
      const tag = matchTag(t, 0);
      if (!tag || tag.closing || !names.includes(tag.name)) return null;
      const ext = this.extent(lines, i);
      if (!ext) return null;
      out.push({ tag: ext.tag, content: ext.content });
      i = ext.next;
    }
    return out;
  }

  element(tag: TagMatch, content: string | null): PMNode[] | null {
    const { name, attrs } = tag;
    const only = (...allowed: string[]) => Object.keys(attrs).every(key => allowed.includes(key));
    const color = normalizeColor(attrs.color);
    switch (name) {
      case 'p': {
        if (!only('color')) return null;
        const { title, children } = this.titled(content);
        return this.make('paragraph', { color }, this.inline(title), children);
      }
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
        if (!only('color')) return null;
        const { title, children } = this.titled(content);
        // Plain <h1>-<h4> have no children: nested blocks become siblings. 부록2 §3
        return this.make('heading', { color, level: Math.min(Number(name[1]), 4) }, this.inline(title), children);
      }
      case 'toggle': {
        if (!only('color', 'heading')) return null;
        const { title, children } = this.titled(content);
        if (attrs.heading !== undefined) {
          const level = /^h([1-6])$/i.exec(attrs.heading);
          if (!level) return null;
          return this.make('heading', { color, level: Math.min(Number(level[1]), 4), toggle: true, open: false }, this.inline(title), children);
        }
        return this.make('toggle', { color, open: false }, this.inline(title), children); // 설계 §8: opens closed
      }
      case 'quote': {
        if (!only('color')) return null;
        const { title, children } = this.titled(content);
        return this.make('quote', { color }, this.inline(title), children);
      }
      case 'todo': {
        if (!only('color', 'checked')) return null;
        const { title, children } = this.titled(content);
        return this.make('todo', { color, checked: attrs.checked === 'true' }, this.inline(title), children);
      }
      case 'callout': {
        // Every line is a child; `<callout icon="💡"></callout>` has none. icon absent = no icon. 추가측정 §3-11 D-4, D-14
        if (!only('color', 'icon')) return null;
        return this.make('callout', { color, icon: attrs.icon ?? '' }, null, this.body(content));
      }
      case 'equation': {
        if (!only('color')) return null;
        const tex = (content ?? '').replace(/^\n/, '').replace(/\n$/, '');
        return this.make('equation', { color }, tex);
      }
      case 'image': {
        if (!only('color', 'source')) return null;
        const caption = unescapePlain(decodeEntities((content ?? '').replace(/^\n/, '').replace(/\n$/, '')));
        return this.make('image', { color, src: attrs.source ?? '', caption });
      }
      case 'table-of-contents':
        if (!only('color') || (content !== null && !isBlank(content))) return null;
        return this.make('toc', { color });
      case 'empty-block':
        return content === null || isBlank(content) ? this.make('paragraph', null) : null; // v1 empty block
      case 'ul': case 'ol': {
        if (name === 'ul' ? !only() : !only('type', 'start')) return null;
        const items = this.items(content, ['li']);
        if (!items) return null;
        const type = (attrs.type ?? '').toLowerCase();
        const format = type === '1' || type === 'a' || type === 'i' ? type : null;
        const out: PMNode[] = [];
        for (const item of items) {
          if (!Object.keys(item.tag.attrs).every(key => key === 'color')) return null;
          const { title, children } = this.titled(item.content);
          const itemColor = normalizeColor(item.tag.attrs.color);
          out.push(...(name === 'ul'
            ? this.make('bulleted', { color: itemColor }, this.inline(title), children)
            : this.make('numbered', { color: itemColor, format }, this.inline(title), children)));
        }
        return out;
      }
      case 'columns': {
        if (!only()) return null;
        const items = this.items(content, ['column']);
        if (!items || !items.length) return null;
        const columns: PMNode[] = [];
        for (const item of items) {
          if (!Object.keys(item.tag.attrs).every(key => key === 'ratio')) return null;
          const ratio = item.tag.attrs.ratio === undefined ? null : Number(item.tag.attrs.ratio);
          if (ratio !== null && !Number.isFinite(ratio)) return null;
          columns.push(...this.make('column', { ratio }, null, this.body(item.content)));
        }
        return this.make('column_list', null, null, columns);
      }
      case 'table': return this.styledTable(tag, content);
      case 'details': {
        // v1/HTML <details><summary> → toggle. 부록2 §6-1
        if (!only('open')) return null;
        let rest = (content ?? '').replace(/^[ \t\n]*/, '');
        let title = '';
        if (/^<summary[\s>]/i.test(rest)) {
          const close = rest.search(/<\/summary>/i);
          if (close < 0) return null;
          const open = matchTag(rest, 0)!;
          title = rest.slice(open.length, close).trim();
          rest = rest.slice(close + '</summary>'.length);
        }
        return this.make('toggle', { open: false }, this.inline(title), this.parseRegion(rest));
      }
      case 'aside': {
        // Notion "Export" writes callouts as <aside> with the emoji on the first line. 본문 §17-3
        const lines = (content ?? '').split('\n');
        let k = 0;
        while (k < lines.length && isBlank(lines[k])) k++;
        let icon = '';
        if (k < lines.length) {
          const m = EMOJI_ICON.exec(lines[k].trimStart());
          if (m) { icon = m[1]; lines[k] = lines[k].trimStart().slice(m[0].length); }
        }
        return this.make('callout', { icon }, null, this.parseRegion(lines.join('\n')));
      }
      default:
        return null;
    }
  }

  styledTable(tag: TagMatch, content: string | null): PMNode[] | null {
    // <table fit-page-width header-row header-column>, an optional first <colgroup> of <col width color />, <tr color>,
    // <td|th color>. Any other attribute or element keeps the whole table raw. 부록2 §3 표, 부록6D §3
    if (!Object.keys(tag.attrs).every(key => key === 'header-row' || key === 'header-column' || key === 'fit-page-width')) return null;
    const fit = tag.attrs['fit-page-width'];
    if (fit !== undefined && fit !== 'true' && fit !== 'false') return null;
    const items = this.items(content, ['colgroup', 'tr']);
    if (!items) return null;
    let cols: TableCol[] | null = null;
    if (items[0]?.tag.name === 'colgroup') {
      cols = this.colgroup(items.shift()!);
      if (!cols) return null;
    }
    if (!items.length) return null;
    const rows: TableRowSource[] = [];
    for (const row of items) {
      if (row.tag.name !== 'tr' || !Object.keys(row.tag.attrs).every(key => key === 'color')) return null; // a second <colgroup> too
      const cells = this.items(row.content, ['td', 'th']);
      if (!cells || !cells.length) return null;
      const out: TableCellSource[] = [];
      for (const cell of cells) {
        if (!Object.keys(cell.tag.attrs).every(key => key === 'color')) return null;
        out.push({ color: normalizeColor(cell.tag.attrs.color), text: (cell.content ?? '').replace(/^\n/, '').replace(/\n$/, '') });
      }
      rows.push({ color: normalizeColor(row.tag.attrs.color), cells: out });
    }
    // More <col> than columns has no column to belong to: kept raw.
    if (cols && cols.length > Math.max(...rows.map(row => row.cells.length))) return null;
    return this.table(rows, {
      headerRow: tag.attrs['header-row'] === 'true', headerColumn: tag.attrs['header-column'] === 'true',
      cols, fitPageWidth: fit === undefined ? null : fit === 'true',
    });
  }

  /** `<colgroup>` of `<col />` with only width (a plain number, Notion writes 176.75 / 215) and color; else null → raw. */
  colgroup(group: { tag: TagMatch; content: string | null }): TableCol[] | null {
    if (Object.keys(group.tag.attrs).length) return null;
    const cols = this.items(group.content, ['col']);
    if (!cols) return null;
    const out: TableCol[] = [];
    for (const col of cols) {
      const { width, color } = col.tag.attrs;
      if (!Object.keys(col.tag.attrs).every(key => key === 'width' || key === 'color')) return null;
      if (col.content !== null && !isBlank(col.content)) return null;
      if (width !== undefined && !/^\d+(?:\.\d+)?$/.test(width)) return null;
      out.push({ width: width === undefined ? null : Number(width), color: normalizeColor(color) });
    }
    return out;
  }

  /** Rows are padded to the widest row, cols to the column count. */
  table(rows: TableRowSource[], attrs: { headerRow: boolean; headerColumn: boolean; cols?: TableCol[] | null; fitPageWidth?: boolean | null }): PMNode[] {
    const { schema } = this;
    const width = Math.max(...rows.map(row => row.cells.length));
    const rowNodes = rows.map(row => {
      const cells = [...row.cells];
      while (cells.length < width) cells.push({ color: null, text: '' });
      return schema.nodes.table_row.create({ color: row.color }, cells.map(cell => schema.nodes.table_cell.create({ color: cell.color }, this.inline(cell.text))));
    });
    const cols = attrs.cols ? [...attrs.cols] : null;
    while (cols && cols.length < width) cols.push({ width: null, color: null });
    return this.make('table', { ...attrs, cols, fitPageWidth: attrs.fitPageWidth ?? null }, rowNodes);
  }

  pipeTable(lines: string[], i: number): Step {
    const rows = [splitRow(lines[i])];
    let j = i + 2;
    while (j < lines.length && !isBlank(lines[j]) && lines[j].includes('|')) rows.push(splitRow(lines[j++]));
    return { nodes: this.table(rows.map(row => ({ color: null, cells: row.map(text => ({ color: null, text })) })), { headerRow: true, headerColumn: false }), next: j };
  }

  // ── Markdown blocks ─────────────────────────────────────────────────────

  /** v1 children: following tab-indented lines. 부록2 §5-1 (v1 탭 1개) */
  tabChildren(lines: string[], j: number): { children: PMNode[]; next: number } {
    const body: string[] = [];
    let k = j;
    while (k < lines.length) {
      if (lines[k].startsWith('\t')) { body.push(lines[k].slice(1)); k++; continue; }
      if (isBlank(lines[k])) {
        let m = k;
        while (m < lines.length && isBlank(lines[m])) m++;
        if (m < lines.length && lines[m].startsWith('\t') && body.length) { while (k < m) body.push(lines[k++].replace(/^\t/, '')); continue; }
      }
      break;
    }
    return body.length ? { children: this.parseRegion(body.join('\n'), false, true), next: k } : { children: [], next: j };
  }

  heading(lines: string[], i: number, m: RegExpExecArray): Step {
    const { text, color } = takeV1Color(m[2] ?? '');
    const kids = this.tabChildren(lines, i + 1);
    // Heading 5·6 become heading 4 (v1 rule). 부록2 §6-10
    return { nodes: this.make('heading', { color, level: Math.min(m[1].length, 4) }, this.inline(text), kids.children), next: kids.next };
  }

  paragraph(lines: string[], i: number): Step {
    const collected = [lines[i].trim()];
    let j = i + 1;
    for (; j < lines.length && !isBlank(lines[j]); j++) {
      const line = lines[j];
      const t = line.trim();
      if (indentOf(line) < 4 && /^=+$/.test(t)) return this.setext(collected, 1, j + 1);
      if (indentOf(line) < 4 && /^-+$/.test(t)) return this.setext(collected, 2, j + 1);
      if (line.startsWith('\t') || interrupts(lines, j, true)) break;
      collected.push(t);
    }
    // A single newline stays in the same block as a line break (v2: blocks are separated by blank lines). 부록2 §5-1
    const joined = collected.join('\n');
    const { text, color } = takeV1Color(joined);
    const kids = this.tabChildren(lines, j);
    const inline = BR_ONLY.test(text.trim()) ? [] : this.inline(text); // old app wrote empty blocks as <br />
    return { nodes: this.make('paragraph', { color }, inline, kids.children), next: kids.next };
  }

  setext(collected: string[], level: number, next: number): Step {
    const { text, color } = takeV1Color(collected.join('\n'));
    return { nodes: this.make('heading', { color, level }, this.inline(text)), next };
  }

  quote(lines: string[], i: number): Step {
    const quoted = (line: string) => {
      const t = line.trimStart();
      if (indentOf(line) > 3 || t[0] !== '>') return null;
      return t.slice(1).replace(/^[ \t]/, '');
    };
    const content: string[] = [];
    let j = i, paragraphOpen = false;
    while (j < lines.length) {
      const q = quoted(lines[j]);
      if (q !== null) {
        content.push(q);
        paragraphOpen = !isBlank(q) && !FENCE.test(q.trimStart());
        j++; continue;
      }
      // Lazy continuation: a following line without ">" joins the open paragraph. 추가측정 BL08 (4), P-9
      if (paragraphOpen && !isBlank(lines[j]) && !lines[j].startsWith('\t') && !interrupts(lines, j, true)) {
        content.push(lines[j].trim()); j++; continue;
      }
      break;
    }
    // Title = first paragraph; the rest (after a ">" empty line) are children. 추가측정 BL08 (1)(3), P-8, P-11
    let k = 0;
    const title: string[] = [];
    if (content.length && !isBlank(content[0]) && !interrupts(content, 0)) {
      while (k < content.length && !isBlank(content[k]) && (k === 0 || !interrupts(content, k, true))) title.push(content[k++].trim());
    }
    const { text, color } = takeV1Color(title.join('\n'));
    const children = this.parseRegion(content.slice(k).join('\n'));
    return { nodes: this.make('quote', { color }, this.inline(text), children), next: j };
  }

  listItem(lines: string[], i: number, marker: ListMarker): Step {
    const title = [marker.text.trim()];
    let j = i + 1;
    // Title continuation (indented or lazy) until a blank line or a block start.
    while (j < lines.length && !isBlank(lines[j]) && !interrupts(lines, j)) title.push(lines[j++].trim());
    // `- [이름]: 주소` is a definition inside the item (CommonMark); it stays item text but defines the label.
    const def = this.collect ? LINK_DEF.exec(marker.text) : null;
    if (def) this.define(def);
    // Children: lines indented at least 2 past the marker (or by a tab). `-` children use 2 spaces, `1.` 3. 부록2 §5-1
    const isChild = (line: string) => indentOf(line) >= marker.indent + 2;
    const body: string[] = [];
    let width = -1;
    while (j < lines.length) {
      if (isBlank(lines[j])) {
        let k = j;
        while (k < lines.length && isBlank(lines[k])) k++;
        if (k < lines.length && isChild(lines[k])) { while (j < k) body.push(lines[j++]); continue; }
        break;
      }
      if (!isChild(lines[j])) break;
      if (width < 0) width = lines[j].startsWith('\t') ? marker.indent + marker.offset : marker.indent + Math.min(indentOf(lines[j]) - marker.indent, marker.offset);
      body.push(lines[j++]);
    }
    const children = body.length ? this.parseRegion(body.map(line => dedent(line, width < 0 ? 0 : width)).join('\n'), false, true) : [];
    const { text, color } = takeV1Color(title.join('\n'));
    const inline = BR_ONLY.test(text.trim()) ? [] : this.inline(text);
    const attrs = marker.kind === 'todo' ? { color, checked: marker.checked } : marker.kind === 'numbered' ? { color, format: null } : { color };
    return { nodes: this.make(marker.kind, attrs, inline, children), next: j };
  }
}

function unescapePlain(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}
function unescapeDest(dest: string): string {
  return unescapePlain(dest.startsWith('<') && dest.endsWith('>') ? dest.slice(1, -1) : dest);
}

/** Parse Notion Markdown (v2, with v1/CommonMark compatibility) into a `doc` of block containers. */
export function parseNotionMarkdown(source: string, schema: Schema = notionSchema): PMNode {
  const text = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  // Reference links need every link definition first, also those after the link.
  let links: Map<string, string> | null = null;
  if (/^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?\[(?!\^)[^\]\n]+\]:/m.test(text)) {
    const pass = new BlockParser(schema, new Map(), true);
    pass.parseRegion(text, true);
    links = pass.links;
  }
  const parser = new BlockParser(schema, links);
  const blocks = parser.parseRegion(text, true);
  return schema.nodes.doc.create(null, blocks.length ? blocks : [parser.emptyParagraph()]);
}
