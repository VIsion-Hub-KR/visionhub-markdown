import { Fragment, Slice, type Mark, type Node as PMNode, type Schema } from '@milkdown/kit/prose/model';
import type { Command, EditorState, Transaction } from '@milkdown/kit/prose/state';
import { fromNotionBlocksJson, fromNotionTextJson, pastedLanguage } from './clipboard/fromNotionJson';
import { BlockSelection, selectedContainers } from './commands/selection';
import {
  blockAround, commitScope, detach, indexIn, insertAfter, insertAt, mblockOf, newMBlock, openScope, setChildren, toMBlock, topMost, type MBlock,
} from './commands/structure';
import { parseInline, parseNotionMarkdown } from './markdown';
import { blockTypeOf, canHaveChildren, childBlocks, contentOf, createBlock, normalizeColor, notionSchema } from './schema';

// Paste rules. REA 부록7 §1 (text/plain), §2 (text/html), §3 (Notion JSON); 추가측정 §3-7 P-1~P-12; 본문 §18.
// Flavor order: Notion blocks JSON > Notion text JSON (in the app both read from the native pasteboard) > meaningful HTML > plain text.

/** Clipboard flavors (same shape as clipboard/native.ts RichClipboardData). `notionText` = Notion's text JSON of a range in one line. */
export type ClipboardFlavors = { plain: string; html: string; notionJson: string | null; notionText?: string | null };
/** Parsed clipboard: whole blocks, or inline content that joins the caret's line. */
export type PasteContent = { kind: 'blocks'; blocks: PMNode[] } | { kind: 'inline'; nodes: PMNode[] };

// ── text/plain ──────────────────────────────────────────────────────────────

const FENCE = /^(`{3,}|~{3,})(.*)$/;
// Text is read the way Notion reads it: standard Markdown only. Notion Markdown v2 tags (`<callout>`, `<toggle>`, `<quote>`,
// `<columns>`, `<table-of-contents />`, `color=` attributes, `<p />`…) stay typed text, even when the text came from a .md
// file (PT01·PT02·PT04·PT06·PT09·PT10·PT11·PT14·PT15·PT22·PT24). In-app copy keeps every block through the Notion JSON
// flavor (clipboardToContent). 부록7 §1; 2026-12-02 W14 removed the W8 exception that parsed such text as v2 (W10 PT01).

/** Apply `prose` to each line outside fenced code and `$$` blocks (their text is never touched). */
function proseLines(text: string, prose: (line: string) => string): string {
  const lines = text.split('\n');
  let fence: string | null = null, mathUntil = -1;
  return lines.map((line, i) => {
    const t = line.trim();
    if (fence !== null) {
      if (t.startsWith(fence[0].repeat(fence.length)) && new RegExp(`^\\${fence[0]}+$`).test(t)) fence = null;
      return line;
    }
    if (i <= mathUntil) return line;
    const f = FENCE.exec(line.trimStart());
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) { fence = f[1]; return line; }
    if (/^\$\$.+\$\$$/.test(t)) return line;
    if (t === '$$') {
      const close = lines.findIndex((other, j) => j > i && other.trim() === '$$');
      if (close > 0) { mathUntil = close; return line; }
    }
    return prose(line);
  }).join('\n');
}

const runAt = (line: string, p: number, ch: string) => { let n = 0; while (line[p + n] === ch) n++; return n; };
function closingRun(line: string, from: number, n: number): number {
  for (let q = line.indexOf('`', from); q >= 0; q = line.indexOf('`', q + 1)) {
    const len = runAt(line, q, '`');
    if (len === n) return q;
    q += len - 1;
  }
  return -1;
}
/** End of an inline `$tex$` starting at p (same rule as markdown/inline.ts), or -1. */
function mathEnd(line: string, p: number): number {
  if (line[p + 1] === '`') { const q = line.indexOf('`$', p + 2); return q > p + 2 ? q + 2 : -1; }
  const next = line[p + 1];
  if (next === undefined || next === '$' || /\s/.test(next)) return -1;
  for (let q = p + 1; q < line.length; q++) {
    if (line[q] === '\\') { q++; continue; }
    if (line[q] === '$') return /\s/.test(line[q - 1]) ? -1 : q + 1;
  }
  return -1;
}

/** Escape every `<` (and v1 `{color=`) so the v2 parser reads tags as typed text. Code spans, inline math, `<u>` and autolinks stay. */
function escapeTags(line: string): string {
  let out = '';
  for (let p = 0; p < line.length;) {
    const c = line[p];
    if (c === '\\') { out += line.slice(p, p + 2); p += 2; continue; }
    if (c === '`') {
      const n = runAt(line, p, '`'), q = closingRun(line, p + n, n);
      const end = q >= 0 ? q + n : p + n;
      out += line.slice(p, end); p = end; continue;
    }
    if (c === '$') { const end = mathEnd(line, p); const stop = end > 0 ? end : p + 1; out += line.slice(p, stop); p = stop; continue; }
    if (c === '<') {
      // `<u>` is the only tag Notion turns into a format (PT12); `<https://…>` is a standard autolink (inference).
      const keep = /^<\/?u>/i.exec(line.slice(p)) ?? /^<[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*>/.exec(line.slice(p));
      if (keep) { out += keep[0]; p += keep[0].length; continue; }
      out += '\\<'; p++; continue;
    }
    if (c === ']' && line.startsWith('](<', p)) { const q = line.indexOf('>', p + 3); if (q > 0) { out += line.slice(p, q + 1); p = q + 1; continue; } }
    if (c === '{' && line.startsWith('{color=', p)) { out += '\\{'; p++; continue; }
    out += c; p++;
  }
  return out;
}

/** Standard Markdown → blocks the way Notion reads pasted text: its own tags stay text (PT01~PT26). */
export function standardMarkdownBlocks(text: string, schema: Schema = notionSchema): PMNode[] {
  // The leading newline stops the file parser from reading a first `---` line as front matter.
  const doc = parseNotionMarkdown('\n' + proseLines(text, escapeTags), schema);
  const blocks: PMNode[] = [];
  doc.forEach(block => blocks.push(withPastedLanguages(block)));
  return blocks;
}

/** ```python is saved as `py` (PT20). */
function withPastedLanguages(block: PMNode): PMNode {
  const content = contentOf(block), kids = childBlocks(block);
  const language = content.type.name === 'code_block' ? pastedLanguage(String(content.attrs.language ?? '')) : null;
  if (language === null && !kids.length) return block;
  const next = language !== null && language !== content.attrs.language ? content.type.create({ ...content.attrs, language }, content.content, content.marks) : content;
  return createBlock(next, kids.length ? kids.map(withPastedLanguages) : null, block.attrs.id);
}

/** text/plain → paste content. REA 부록7 §1, 검수3 P08 (A3P13~A3P17), 추가측정 BL08 P-8~P-11 */
export function plainToContent(text: string, schema: Schema = notionSchema): PasteContent | null {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const filled = source.split('\n').filter(line => line.trim());
  if (!filled.length) return null;
  if (filled.length === 1) {
    // One line never becomes block Markdown (`# `, `> `, `- ` stay text, a trailing newline is a line break);
    // inline formats still apply (PT12·PT13). 부록7 §1 한 줄 붙여넣기 예외
    const nodes = parseInline(proseLines(source, escapeTags), schema);
    return nodes.length ? { kind: 'inline', nodes } : null;
  }
  return { kind: 'blocks', blocks: standardMarkdownBlocks(source, schema) };
}

// ── text/html ───────────────────────────────────────────────────────────────

const SKIP = new Set(['head', 'style', 'script', 'title', 'meta', 'link', 'template', 'noscript', 'svg', 'math', 'button', 'select', 'textarea', 'iframe', 'object', 'canvas', 'video', 'audio', 'input', 'colgroup', 'col']);
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'caption', 'center', 'dd', 'details', 'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption',
  'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'html', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section',
  'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);
// HTML worth reading over the plain text. Code editors (VS Code) copy div/span-only HTML; their plain text is Markdown (inference).
const MEANINGFUL_HTML = /<(?:p|h[1-6]|ul|ol|li|table|tr|td|th|blockquote|pre|code|hr|details|summary|b|strong|i|em|u|s|del|strike|ins|a|img|input|aside|figure|mark)[\s>/]/i;

const isBlockElement = (el: Element) => BLOCK_TAGS.has(el.tagName.toLowerCase());
const hasBlockInside = (el: Element) => Array.from(el.querySelectorAll('*')).some(isBlockElement);

class HtmlReader {
  constructor(readonly schema: Schema) {}

  make(type: string, attrs: Record<string, unknown> | null, content: PMNode[] = [], children: PMNode[] = []): PMNode[] {
    const node = this.schema.nodes[type].create(attrs, content);
    if (!children.length) return [createBlock(node)];
    return canHaveChildren(node) ? [createBlock(node, children)] : [createBlock(node), ...children];
  }

  /** Marks an element adds. Colors are dropped (PH05·PH10) except Notion export classes (PH02, inference). */
  marksOf(el: Element, marks: readonly Mark[]): readonly Mark[] {
    const { schema } = this;
    const tag = el.tagName.toLowerCase();
    const style = (el.getAttribute('style') ?? '').toLowerCase();
    const prop = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(style)?.[1].trim() ?? '';
    let set = marks;
    const add = (name: string, attrs?: Record<string, unknown>) => { set = schema.marks[name].create(attrs).addToSet(set); };
    const drop = (name: string) => { set = set.filter(mark => mark.type.name !== name); };
    const weight = prop('font-weight'), italic = prop('font-style'), decoration = `${prop('text-decoration')} ${prop('text-decoration-line')}`;
    if (/^(?:normal|lighter|[1-5]00)$/.test(weight)) drop('bold'); // Google Docs wraps everything in <b style="font-weight:normal">
    else if (tag === 'b' || tag === 'strong' || /^(?:bold|bolder|[6-9]00)$/.test(weight)) add('bold');
    if (italic === 'normal') drop('italic');
    else if (tag === 'i' || tag === 'em' || italic === 'italic') add('italic');
    if (tag === 'u' || tag === 'ins' || decoration.includes('underline')) add('underline');
    if (tag === 's' || tag === 'strike' || tag === 'del' || decoration.includes('line-through')) add('strike');
    if (tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt') add('code');
    if (tag === 'a') { const href = el.getAttribute('href') ?? ''; if (href && !/^\s*javascript:/i.test(href)) add('link', { href }); }
    const notionClass = /(?:^|\s)(?:highlight|block-color)-([a-z_]+)/.exec(el.getAttribute('class') ?? '');
    if (notionClass) { const value = normalizeColor(notionClass[1]); if (value) add('color', { value }); }
    return set;
  }

  text(data: string, marks: readonly Mark[]): PMNode[] {
    const value = data.replace(/[ \t\n\r\f]+/g, ' ');
    return value ? [this.schema.text(value, marks)] : [];
  }

  br(marks: readonly Mark[]): PMNode {
    return this.schema.nodes.hard_break.create(null, null, marks.filter(mark => mark.type.name !== 'code'));
  }

  /** Inline content of an element; block boundaries inside become line breaks (headings, table cells, summaries). */
  flatten(parent: Node, marks: readonly Mark[], out: PMNode[] = []): PMNode[] {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === 3) { out.push(...this.text((child as Text).data, marks)); continue; }
      if (child.nodeType !== 1) continue;
      const el = child as Element, tag = el.tagName.toLowerCase();
      if (SKIP.has(tag)) continue;
      if (tag === 'br') { out.push(this.br(marks)); continue; }
      if (tag === 'img') { out.push(...this.text(el.getAttribute('alt') ?? '', marks)); continue; }
      const block = isBlockElement(el);
      const breakLine = () => { if (block && out.length && out[out.length - 1].type.name !== 'hard_break') out.push(this.br(marks)); };
      breakLine();
      this.flatten(el, this.marksOf(el, marks), out);
      breakLine();
    }
    return out;
  }

  image(el: Element): PMNode[] | null {
    // Only web images: a data: or relative image cannot be saved as a link in the Markdown file (inference).
    const src = el.getAttribute('src') ?? '';
    return /^https?:\/\//i.test(src) ? this.make('image', { src, caption: el.getAttribute('alt') ?? '' }) : null;
  }

  /** Blocks of an element's children; loose inline content becomes paragraphs. */
  blocks(parent: Node, marks: readonly Mark[], skip: Element | null = null): PMNode[] {
    const out: PMNode[] = [];
    let inline: PMNode[] = [];
    const flush = () => {
      const meaningful = inline.some(node => !node.isText || node.text!.trim());
      const content = tidy(inline);
      inline = [];
      if (meaningful) out.push(...this.make('paragraph', null, content));
    };
    for (const child of Array.from(parent.childNodes)) {
      if (child === skip) continue;
      if (child.nodeType === 3) { inline.push(...this.text((child as Text).data, marks)); continue; }
      if (child.nodeType !== 1) continue;
      const el = child as Element, tag = el.tagName.toLowerCase();
      if (SKIP.has(tag)) continue;
      if (tag === 'br') { inline.push(this.br(marks)); continue; }
      if (tag === 'img') {
        const image = this.image(el);
        if (image) { flush(); out.push(...image); } else inline.push(...this.text(el.getAttribute('alt') ?? '', marks));
        continue;
      }
      if (isBlockElement(el) || hasBlockInside(el)) { flush(); out.push(...this.element(el, tag, marks)); continue; }
      this.flatten(el, this.marksOf(el, marks), inline);
    }
    flush();
    return out;
  }

  element(el: Element, tag: string, outer: readonly Mark[]): PMNode[] {
    const marks = this.marksOf(el, outer);
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      const content = tidy(this.flatten(el, marks));
      return content.length ? this.make('heading', { level: Math.min(Number(heading[1]), 4) }, content) : []; // PH09 <h4> → 제목4
    }
    switch (tag) {
      case 'ul': case 'ol': return this.list(el, tag, marks);
      case 'li': return this.item(el, 'bulleted', null, marks);
      case 'table': return this.table(el, marks);
      case 'details': return this.details(el, marks);
      case 'hr': return this.make('divider', null); // PH09
      case 'pre': return this.pre(el, marks);
      default: return this.blocks(el, marks); // p, div, blockquote (PH04 → 문단), aside (PH01 → 문단), figure (PH02) …
    }
  }

  /** <ul>/<ol>; a checkbox in the item makes a to-do (PH06, P-7). A list nested directly in a list joins the item above. */
  list(el: Element, tag: string, marks: readonly Mark[]): PMNode[] {
    const kind = tag === 'ol' ? 'numbered' : 'bulleted';
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    const format = tag === 'ol' && (type === 'a' || type === 'i') ? type : null;
    const items: PMNode[] = [];
    for (const child of Array.from(el.children)) {
      const name = child.tagName.toLowerCase();
      if (name === 'li') { items.push(...this.item(child, kind, format, marks)); continue; }
      if (name === 'ul' || name === 'ol') {
        const nested = this.list(child, name, marks), last = items[items.length - 1];
        if (last && canHaveChildren(last)) items[items.length - 1] = createBlock(contentOf(last), [...childBlocks(last), ...nested], last.attrs.id);
        else items.push(...nested);
        continue;
      }
      items.push(...this.blocks(child, marks));
    }
    return items;
  }

  item(li: Element, kind: string, format: string | null, marks: readonly Mark[]): PMNode[] {
    const box = Array.from(li.querySelectorAll('input')).find(input => input.getAttribute('type')?.toLowerCase() === 'checkbox' && input.closest('li') === li);
    const blocks = this.blocks(li, marks);
    let title: PMNode[] = [], children = blocks;
    const head = blocks[0];
    if (head && contentOf(head).type.name === 'paragraph' && !childBlocks(head).length && !contentOf(head).attrs.color) {
      title = nodesOf(contentOf(head));
      children = blocks.slice(1);
    }
    if (box) return this.make('todo', { checked: box.hasAttribute('checked') }, title, children);
    return this.make(kind, kind === 'numbered' ? { format } : null, title, children);
  }

  /** PH08. Header row: <thead> or a first row of <th>. Colors dropped. */
  table(el: Element, marks: readonly Mark[]): PMNode[] {
    const { schema } = this;
    const rows = Array.from(el.querySelectorAll('tr')).filter(tr => tr.closest('table') === el)
      .map(tr => Array.from(tr.children).filter(cell => /^t[dh]$/i.test(cell.tagName)));
    const width = Math.max(0, ...rows.map(row => row.length));
    if (!width) return this.blocks(el, marks);
    const filled = rows.filter(row => row.length);
    const isHeader = (cell: Element | undefined) => cell?.tagName.toLowerCase() === 'th';
    const headerRow = Array.from(el.children).some(child => child.tagName.toLowerCase() === 'thead') || filled[0].every(isHeader);
    const body = filled.slice(headerRow ? 1 : 0);
    const headerColumn = body.length > 0 && body.every(row => isHeader(row[0]));
    const rowNodes = filled.map(row => schema.nodes.table_row.create(null, Array.from({ length: width }, (_, i) =>
      schema.nodes.table_cell.create(null, row[i] ? tidy(this.flatten(row[i], marks)) : []))));
    return [createBlock(schema.nodes.table.create({ headerRow, headerColumn }, rowNodes))];
  }

  /** <details><summary> → toggle with children (PH03). */
  details(el: Element, marks: readonly Mark[]): PMNode[] {
    const summary = Array.from(el.children).find(child => child.tagName.toLowerCase() === 'summary') ?? null;
    const title = summary ? tidy(this.flatten(summary, marks)) : [];
    return this.make('toggle', { open: false }, title, this.blocks(el, marks, summary));
  }

  /** <pre><code> is not a code block in Notion: two empty lines, then the text as inline code (PH07, 검수1 A33). */
  pre(el: Element, marks: readonly Mark[]): PMNode[] {
    const text = (el.textContent ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
    if (!text.trim()) return [];
    const code = this.schema.marks.code.create().addToSet(marks);
    const inline: PMNode[] = [];
    text.split('\n').forEach((part, index) => {
      if (index) inline.push(this.br(marks));
      if (part) inline.push(this.schema.text(part, code));
    });
    return [...this.make('paragraph', null), ...this.make('paragraph', null), ...this.make('paragraph', null, inline)];
  }
}

function nodesOf(content: PMNode): PMNode[] {
  const out: PMNode[] = [];
  content.forEach(node => out.push(node));
  return out;
}

/** Collapse spaces across nodes, trim the edges and around line breaks, drop a closing line break. */
function tidy(nodes: PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  for (const node of nodes) {
    const prev = out[out.length - 1];
    if (node.isText) {
      let text = node.text!;
      if (!prev || prev.type.name === 'hard_break' || (prev.isText && prev.text!.endsWith(' '))) text = text.replace(/^ /, '');
      if (text) out.push(node.type.schema.text(text, node.marks));
      continue;
    }
    if (node.type.name === 'hard_break' && prev?.isText) {
      const trimmed = prev.text!.replace(/ $/, '');
      out.pop();
      if (trimmed) out.push(prev.type.schema.text(trimmed, prev.marks));
    }
    out.push(node);
  }
  const last = out[out.length - 1];
  if (last?.isText && last.text!.endsWith(' ')) { out.pop(); const trimmed = last.text!.replace(/ $/, ''); if (trimmed) out.push(last.type.schema.text(trimmed, last.marks)); }
  if (out[out.length - 1]?.type.name === 'hard_break') out.pop();
  return out;
}

/** text/html → blocks. REA 부록7 §2 PH01~PH10, 추가측정 P-7. */
export function htmlToBlocks(html: string, schema: Schema = notionSchema): PMNode[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return new HtmlReader(schema).blocks(doc.body, []);
}

// ── choosing the flavor ─────────────────────────────────────────────────────

function single(blocks: PMNode[]): PMNode[] | null {
  if (blocks.length !== 1 || childBlocks(blocks[0]).length) return null;
  const content = contentOf(blocks[0]);
  return content.type.name === 'paragraph' && !content.attrs.color ? nodesOf(content) : null;
}

/** Notion blocks JSON first (CPDST1~3), then Notion text JSON, then HTML that carries structure or formats, then text/plain. */
export function clipboardToContent(data: ClipboardFlavors, schema: Schema = notionSchema): PasteContent | null {
  const fromJson = fromNotionBlocksJson(data.notionJson, schema, data.html); // the HTML names the mentioned pages
  if (fromJson) return { kind: 'blocks', blocks: fromJson };
  // A range copied inside one line joins the caret line with its formats and mentions. [측정 2026-12-02 메인 세션 M7] (m18.json)
  const fromText = fromNotionTextJson(data.notionText, schema, data.html);
  if (fromText) return { kind: 'inline', nodes: fromText };
  const plain = data.plain ?? '', html = data.html ?? '';
  if (html.trim() && (MEANINGFUL_HTML.test(html) || !plain.trim())) {
    const blocks = htmlToBlocks(html, schema);
    const inline = single(blocks); // one paragraph of HTML joins the line like one line of text (inference)
    if (inline) return inline.length ? { kind: 'inline', nodes: inline } : null;
    if (blocks.length) return { kind: 'blocks', blocks };
  }
  return plainToContent(plain, schema);
}

/** Text for code blocks and equations: pasted literally. */
function literalText(data: ClipboardFlavors): string {
  let text = data.plain ?? '';
  if (!text && data.html) text = new DOMParser().parseFromString(data.html, 'text/html').body.textContent ?? '';
  return text.replace(/\r\n?/g, '\n');
}

// ── inserting ───────────────────────────────────────────────────────────────

/** Columns only live in a column list: a bare column gives its blocks. */
function pastable(blocks: PMNode[]): PMNode[] {
  return blocks.flatMap(block => (blockTypeOf(block) === 'column' ? childBlocks(block) : [block]));
}

/** Blocks as inline text for a table cell: lines joined by line breaks. */
function blocksToInline(blocks: PMNode[], schema: Schema): PMNode[] {
  const out: PMNode[] = [];
  const walk = (block: PMNode) => {
    const content = contentOf(block);
    if (content.isTextblock && content.content.size) {
      if (out.length) out.push(schema.nodes.hard_break.create());
      if (content.type.spec.code) out.push(schema.text(content.textContent)); else out.push(...nodesOf(content));
    }
    childBlocks(block).forEach(walk);
  };
  blocks.forEach(walk);
  return out;
}

/** Text after the caret when blocks are pasted mid-line: the same kind of block (a to-do unchecked). Inference. */
function tailContent(content: PMNode, offset: number): PMNode {
  const attrs = content.type.name === 'todo' ? { ...content.attrs, checked: false } : content.attrs;
  return content.type.create(attrs, content.content.cut(offset));
}

/** Whole blocks at the caret. 추가측정 P-1~P-6 */
function insertBlocks(tr: Transaction, blocks: PMNode[]) {
  const { $from } = tr.selection;
  const ref = blockAround($from)!;
  const content = $from.parent;
  const offset = $from.parentOffset, size = content.content.size;
  const scope = openScope(tr.doc, [ref.pos]);
  const m = mblockOf(scope, ref);
  const pasted: MBlock[] = blocks.map(block => toMBlock(block, null));
  if (content.type.name === 'paragraph' && size === 0 && !m.children.length) {
    insertAfter(m, ...pasted); // an empty line becomes the first pasted block. P-1, BL08 (최상위 빈 문단)
    detach(m);
  } else if (content.type.name === 'quote' && size > 0 && offset === size) {
    insertAt(m, 0, ...pasted); // end of a quote line: its first children, before existing ones. P-3
  } else if (offset === size) {
    insertAfter(m, ...pasted); // callout line end (P-2, P-4), open toggle title end → after the toggle (P-5)
  } else if (offset === 0) {
    insertAt(m.parent!, indexIn(m), ...pasted); // line start: above (inference, like Enter L-3)
  } else {
    // Mid-line: split; the text after the caret follows the pasted blocks and keeps the children (inference, like L-2).
    const tail = newMBlock(tailContent(content, offset), m.children);
    m.content = content.cut(0, offset);
    setChildren(m, []);
    insertAfter(m, ...pasted, tail);
  }
  const positions = commitScope(tr, scope);
  // No caret afterwards: the pasted blocks are block-selected. P-6
  tr.setSelection(BlockSelection.create(tr.doc, pasted.map(item => positions.get(item)!)));
}

/** With blocks selected: paste below the last one (inference — keeps the selection's blocks, nothing is lost). */
function insertBelowSelection(tr: Transaction, state: EditorState, blocks: PMNode[]) {
  const refs = topMost(selectedContainers(state));
  const scope = openScope(tr.doc, [refs[refs.length - 1].pos]);
  const last = mblockOf(scope, refs[refs.length - 1]);
  const pasted = blocks.map(block => toMBlock(block, null));
  insertAfter(last, ...pasted);
  const positions = commitScope(tr, scope);
  tr.setSelection(BlockSelection.create(tr.doc, pasted.map(item => positions.get(item)!)));
}

/** The paste as one transaction, or null when nothing would change. */
export function pasteTransaction(state: EditorState, data: ClipboardFlavors): Transaction | null {
  const { schema } = state;
  const tr = state.tr;
  if (selectedContainers(state).length) {
    const content = clipboardToContent(data, schema);
    if (!content) return null;
    const blocks = content.kind === 'blocks' ? pastable(content.blocks) : [createBlock(schema.nodes.paragraph.create(null, content.nodes))];
    if (!blocks.length) return null;
    insertBelowSelection(tr, state, blocks);
    return tr.scrollIntoView();
  }
  const target = state.selection.$from.parent;
  if (target.isTextblock && target.type.spec.code && state.selection.$to.parent === target) {
    const text = literalText(data); // code and equations take the text as it is
    return text ? tr.insertText(text).scrollIntoView() : null;
  }
  const content = clipboardToContent(data, schema);
  if (!content) return null;
  if (!state.selection.empty) tr.deleteSelection(); // as Backspace on a range (commands/join.ts)
  const parent = tr.selection.$from.parent;
  if (!parent.isTextblock) return null;
  if (parent.type.spec.code) {
    const text = literalText(data);
    return text ? tr.insertText(text).scrollIntoView() : tr;
  }
  if (content.kind === 'inline' || parent.type.name === 'table_cell') {
    const nodes = content.kind === 'inline' ? content.nodes : blocksToInline(content.blocks, schema);
    if (!nodes.length) return tr.docChanged ? tr : null;
    tr.replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0));
    return tr.scrollIntoView();
  }
  const blocks = pastable(content.blocks);
  if (!blocks.length) return tr.docChanged ? tr : null;
  insertBlocks(tr, blocks);
  return tr.scrollIntoView();
}

/** Command form: paste the given clipboard flavors at the selection. */
export function pasteCommand(data: ClipboardFlavors): Command {
  return (state, dispatch) => {
    const tr = pasteTransaction(state, data);
    if (!tr) return false;
    dispatch?.(tr.setMeta('paste', true).setMeta('uiEvent', 'paste'));
    return true;
  };
}
