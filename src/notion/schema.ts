import { Fragment, Schema, type DOMOutputSpec, type MarkSpec, type Node as PMNode, type NodeSpec } from '@milkdown/kit/prose/model';
import { footnoteLabel, parseWikiLink, titleText, wikiHref, wikiText, type LinkRef } from './markdown/extended';
import { mentionLabel, parseMention, type Mention } from './markdown/mention';

// Notion block-tree schema. Node and attribute names are the shared contract of
// 100 Docs/Plans/CL_Notion편집기_구현설계.md §3; DOM classes follow §4.

export const NOTION_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;

/** Notion Markdown color value: "red" or "red_bg". API "_background" is folded to "_bg". REA 부록2 §4-3 */
export function normalizeColor(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim().toLowerCase().replace(/_background$/, '_bg');
  return !value || value === 'default' || value === 'default_bg' ? null : value;
}

export type BlockType =
  | 'paragraph' | 'heading' | 'bulleted' | 'numbered' | 'todo' | 'toggle' | 'quote' | 'callout' | 'code_block'
  | 'equation' | 'divider' | 'image' | 'table' | 'toc' | 'column_list' | 'column' | 'raw';

export const BLOCK_TYPES: readonly BlockType[] = [
  'paragraph', 'heading', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout', 'code_block',
  'equation', 'divider', 'image', 'table', 'toc', 'column_list', 'column', 'raw',
];

/** Types that always accept children. heading accepts them only when toggle=true (use canHaveChildren). REA 부록2 §5-1, 추가측정 §3-6 L-19 */
export const CHILD_CAPABLE: Set<string> = new Set(['paragraph', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout', 'column_list', 'column']);

export const LIST_TYPES: Set<string> = new Set(['bulleted', 'numbered', 'todo']);

/** Bulleted 목록 형식: 속이 찬 원, 속이 빈 원, 정사각형 (null = 기본). [측정 2026-12-02 메인 세션 M2] */
export const BULLET_FORMATS = ['disc', 'circle', 'square'] as const;
export type BulletFormat = typeof BULLET_FORMATS[number];
export function bulletFormat(value: unknown): BulletFormat | null {
  return BULLET_FORMATS.includes(value as BulletFormat) ? value as BulletFormat : null;
}

let idCounter = 0;
export function newBlockId(): string {
  const random = globalThis.crypto?.randomUUID?.();
  return random ? random.replace(/-/g, '').slice(0, 16) : `b${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const color = { color: { default: null as string | null } };

/** One `<col>` of a table's `<colgroup>`: width in px and color, null when the attribute is absent. 부록6D §3, D1-09, D1-17 */
export type TableCol = { width: number | null; color: string | null };

/** `data-cols` JSON of a table → cols (null when absent or not a list of {width, color}). */
function parseCols(text: string | null): TableCol[] | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value)) return null;
    return value.map((col: Partial<TableCol> | null) => {
      const width = Number(col?.width); // JSON has no Infinity; NaN fails "> 0"
      return { width: col?.width != null && width > 0 ? width : null, color: normalizeColor(col?.color) };
    });
  } catch { return null; }
}

function contentAttrs(node: PMNode, extra: Record<string, string | null | undefined> = {}): Record<string, string> {
  const attrs: Record<string, string> = { class: `nb-content nb-${node.type.name}` };
  for (const [key, value] of Object.entries(extra)) if (value != null) attrs[key] = value;
  return attrs;
}

/** Marker + editable text hole (bullets, numbers, checkboxes, toggle triangles). 설계 §4 */
function markerDOM(node: PMNode, extra: Record<string, string | null | undefined>, marker: DOMOutputSpec | null = null): DOMOutputSpec {
  const markerSpec: DOMOutputSpec = marker ? ['span', { class: 'nb-marker', contenteditable: 'false' }, marker] : ['span', { class: 'nb-marker', contenteditable: 'false' }];
  return ['div', contentAttrs(node, extra), markerSpec, ['span', { class: 'nb-text' }, 0]];
}

const parentColor = (dom: HTMLElement) => dom.parentElement?.getAttribute('data-color') ?? null;
const bool = (value: string | null) => value === 'true';

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  block: {
    content: 'blockContent children?',
    attrs: { id: { default: '' } },
    parseDOM: [{ tag: 'div.nb-block', getAttrs: () => ({ id: newBlockId() }) }],
    toDOM: node => {
      const content = node.firstChild;
      const attrs: Record<string, string> = { class: 'nb-block', 'data-type': content ? content.type.name : 'paragraph' };
      if (node.attrs.id) attrs['data-id'] = node.attrs.id;
      if (content?.attrs.color) attrs['data-color'] = content.attrs.color;
      if (content?.type.name === 'column' && content.attrs.ratio != null) attrs.style = `--nb-ratio:${content.attrs.ratio}`; // editor.css: flex-grow
      return ['div', attrs, 0];
    },
  },
  children: {
    content: 'block+',
    parseDOM: [{ tag: 'div.nb-children' }],
    toDOM: () => ['div', { class: 'nb-children' }, 0],
  },

  paragraph: {
    group: 'blockContent', content: 'inline*', attrs: { ...color },
    parseDOM: [{ tag: 'div.nb-paragraph', getAttrs: dom => ({ color: parentColor(dom) }) }, { tag: 'p', priority: 40 }],
    toDOM: node => ['div', contentAttrs(node), 0],
  },
  heading: {
    group: 'blockContent', content: 'inline*',
    attrs: { ...color, level: { default: 1 }, toggle: { default: false }, open: { default: false } },
    parseDOM: [
      { tag: 'div.nb-heading', contentElement: dom => dom.querySelector(':scope > .nb-text') ?? dom, getAttrs: dom => ({ color: parentColor(dom), level: Number(dom.getAttribute('data-level')) || 1, toggle: bool(dom.getAttribute('data-toggle')), open: bool(dom.getAttribute('data-open')) }) },
      ...[1, 2, 3, 4, 5, 6].map(level => ({ tag: `h${level}`, priority: 40, attrs: { level: Math.min(level, 4) } })),
    ],
    toDOM: node => {
      const extra = { 'data-level': String(node.attrs.level), 'data-toggle': node.attrs.toggle ? 'true' : null, 'data-open': node.attrs.toggle ? String(node.attrs.open) : null };
      return node.attrs.toggle ? markerDOM(node, extra) : ['div', contentAttrs(node, extra), 0];
    },
  },
  bulleted: {
    // format: 목록 형식 null = 기본 (•◦▪ by depth), else one glyph. Notion JSON bullet_list_format; Markdown v2 cannot store it.
    // [측정 2026-12-02 메인 세션 M2], 부록6D D11
    group: 'blockContent', content: 'inline*', attrs: { ...color, format: { default: null as BulletFormat | null } },
    parseDOM: [{ tag: 'div.nb-bulleted', contentElement: 'span.nb-text', getAttrs: dom => ({ color: parentColor(dom), format: bulletFormat(dom.getAttribute('data-format')) }) }],
    toDOM: node => markerDOM(node, { 'data-format': node.attrs.format }),
  },
  numbered: {
    group: 'blockContent', content: 'inline*', attrs: { ...color, format: { default: null as string | null } },
    parseDOM: [{ tag: 'div.nb-numbered', contentElement: 'span.nb-text', getAttrs: dom => ({ color: parentColor(dom), format: dom.getAttribute('data-format') }) }],
    toDOM: node => markerDOM(node, { 'data-format': node.attrs.format }),
  },
  todo: {
    group: 'blockContent', content: 'inline*', attrs: { ...color, checked: { default: false } },
    parseDOM: [{ tag: 'div.nb-todo', contentElement: 'span.nb-text', getAttrs: dom => ({ color: parentColor(dom), checked: bool(dom.getAttribute('data-checked')) }) }],
    toDOM: node => markerDOM(node, { 'data-checked': String(node.attrs.checked) }, ['input', node.attrs.checked ? { type: 'checkbox', checked: '' } : { type: 'checkbox' }]),
  },
  toggle: {
    group: 'blockContent', content: 'inline*', attrs: { ...color, open: { default: false } },
    parseDOM: [{ tag: 'div.nb-toggle', contentElement: 'span.nb-text', getAttrs: dom => ({ color: parentColor(dom), open: bool(dom.getAttribute('data-open')) }) }],
    toDOM: node => markerDOM(node, { 'data-open': String(node.attrs.open) }),
  },
  quote: {
    group: 'blockContent', content: 'inline*', attrs: { ...color, size: { default: 'default' } },
    parseDOM: [{ tag: 'div.nb-quote', getAttrs: dom => ({ color: parentColor(dom), size: dom.getAttribute('data-size') === 'large' ? 'large' : 'default' }) }, { tag: 'blockquote', priority: 40 }],
    toDOM: node => ['div', contentAttrs(node, { 'data-size': node.attrs.size }), 0],
  },
  callout: {
    // Callout has no text of its own; every line is a child block. REA 추가측정 §3-1 전제
    // Not selectable: arrows and clicks pass the icon to the next text line, never a node selection. 추가측정 §3-1 C-14 (KX60)
    group: 'blockContent', content: '', selectable: false, attrs: { ...color, icon: { default: '' } },
    parseDOM: [{ tag: 'div.nb-callout', getAttrs: dom => ({ color: parentColor(dom), icon: dom.getAttribute('data-icon') ?? '' }) }],
    toDOM: node => node.attrs.icon
      ? ['div', contentAttrs(node, { 'data-icon': node.attrs.icon }), ['span', { class: 'nb-callout-icon', contenteditable: 'false' }, node.attrs.icon]]
      : ['div', contentAttrs(node, { 'data-icon': '' })], // REA 추가측정 §3-11 D-1: no icon slot
  },
  code_block: {
    // Named code_block: a node and a mark cannot share the name "code". 설계 §3 (2026-12-02 정정)
    group: 'blockContent', content: 'text*', marks: '', code: true, defining: true, attrs: { ...color, language: { default: '' } },
    parseDOM: [
      { tag: 'div.nb-code_block', contentElement: 'code', preserveWhitespace: 'full', getAttrs: dom => ({ language: dom.getAttribute('data-language') ?? '' }) },
      { tag: 'pre', priority: 40, preserveWhitespace: 'full' },
    ],
    toDOM: node => ['div', contentAttrs(node, { 'data-language': node.attrs.language }), ['pre', { spellcheck: 'false' }, ['code', 0]]],
  },
  equation: {
    group: 'blockContent', content: 'text*', marks: '', code: true, attrs: { ...color },
    parseDOM: [{
      tag: 'div.nb-equation', preserveWhitespace: 'full', getAttrs: dom => ({ color: parentColor(dom) }),
      getContent: (dom, schema) => {
        const tex = (dom as HTMLElement).getAttribute('data-tex') ?? dom.textContent ?? '';
        return tex ? Fragment.from(schema.text(tex)) : Fragment.empty;
      },
    }],
    toDOM: node => ['div', contentAttrs(node, { 'data-tex': node.textContent }), 0],
  },
  divider: {
    group: 'blockContent', content: '', atom: true, attrs: { ...color },
    parseDOM: [{ tag: 'div.nb-divider' }, { tag: 'hr', priority: 40 }],
    toDOM: node => ['div', contentAttrs(node), ['hr']],
  },
  image: {
    group: 'blockContent', content: '', atom: true,
    // title: the Markdown text after the destination (` "제목"`), kept as written; Notion has none. extended.ts
    attrs: { ...color, src: { default: '' }, caption: { default: '' }, width: { default: null as number | null }, title: { default: null as string | null } },
    parseDOM: [
      { tag: 'div.nb-image', getAttrs: dom => ({ color: parentColor(dom), src: dom.getAttribute('data-src') ?? dom.querySelector('img')?.getAttribute('src') ?? '', caption: dom.getAttribute('data-caption') ?? '', width: Number(dom.getAttribute('data-width')) || null, title: dom.getAttribute('data-title') }) },
      { tag: 'img[src]', priority: 40, getAttrs: dom => ({ src: dom.getAttribute('src') ?? '', caption: dom.getAttribute('alt') ?? '' }) },
    ],
    toDOM: node => {
      const { src, caption, width, title } = node.attrs;
      const img: DOMOutputSpec = ['img', { src, alt: caption, width: width ? String(width) : null, title: titleText(title) }];
      const attrs = contentAttrs(node, { 'data-src': src, 'data-caption': caption, 'data-width': width ? String(width) : null, 'data-title': title });
      return caption ? ['div', attrs, img, ['div', { class: 'nb-image-caption' }, caption]] : ['div', attrs, img];
    },
  },
  table: {
    // cols: the `<colgroup>` (null = none written); fitPageWidth: `fit-page-width` (null = attribute absent). 부록6D §3, D1-09, D1-17
    group: 'blockContent', content: 'table_row+', tableRole: 'table', isolating: true,
    attrs: { ...color, headerRow: { default: true }, headerColumn: { default: false }, cols: { default: null as TableCol[] | null }, fitPageWidth: { default: null as boolean | null } },
    parseDOM: [{
      tag: 'div.nb-table', contentElement: dom => dom.querySelector('tbody') ?? dom.querySelector('table') ?? dom,
      getAttrs: dom => {
        const fit = dom.getAttribute('data-fit-page-width');
        return {
          headerRow: dom.getAttribute('data-header-row') !== 'false', headerColumn: bool(dom.getAttribute('data-header-column')),
          cols: parseCols(dom.getAttribute('data-cols')), fitPageWidth: fit === 'true' ? true : fit === 'false' ? false : null,
        };
      },
    }],
    toDOM: node => {
      const { headerRow, headerColumn, cols, fitPageWidth } = node.attrs;
      return ['div', contentAttrs(node, {
        'data-header-row': String(headerRow), 'data-header-column': String(headerColumn),
        'data-cols': cols ? JSON.stringify(cols) : null, 'data-fit-page-width': fitPageWidth == null ? null : String(fitPageWidth),
      }), ['table', ['tbody', 0]]];
    },
  },
  toc: {
    group: 'blockContent', content: '', atom: true, attrs: { ...color },
    parseDOM: [{ tag: 'div.nb-toc', getAttrs: dom => ({ color: parentColor(dom) }) }],
    toDOM: node => ['div', contentAttrs(node)],
  },
  column_list: {
    // Columns are column blocks in the container's children. 설계 §3. Not selectable, like callout (C-14).
    group: 'blockContent', content: '', selectable: false, attrs: { ...color },
    parseDOM: [{ tag: 'div.nb-column_list' }],
    toDOM: node => ['div', contentAttrs(node)],
  },
  column: {
    group: 'blockContent', content: '', selectable: false, attrs: { ...color, ratio: { default: null as number | null } },
    parseDOM: [{ tag: 'div.nb-column', getAttrs: dom => ({ ratio: dom.hasAttribute('data-ratio') ? Number(dom.getAttribute('data-ratio')) : null }) }],
    toDOM: node => ['div', contentAttrs(node, { 'data-ratio': node.attrs.ratio == null ? null : String(node.attrs.ratio) })],
  },
  raw: {
    // Unknown Notion/HTML block kept byte-for-byte. 설계 §2 "모르는 블록"
    group: 'blockContent', content: '', atom: true, attrs: { ...color, source: { default: '' }, label: { default: '' } },
    parseDOM: [{ tag: 'div.nb-raw', getAttrs: dom => ({ source: dom.getAttribute('data-source') ?? '', label: dom.getAttribute('data-label') ?? '' }) }],
    toDOM: node => ['div', contentAttrs(node, { 'data-label': node.attrs.label, 'data-source': node.attrs.source }), ['span', { class: 'nb-raw-label' }, node.attrs.label || '보존된 블록']],
  },

  table_row: {
    // Row color `<tr color>`. 부록6D D1-17. DOM name data-row-color: a data-color here would color the cells' text by
    // inheritance, but column color beats row color (editor/tableStyle.ts shows the winner on each cell).
    content: 'table_cell+', tableRole: 'row', attrs: { ...color },
    parseDOM: [{ tag: 'tr', getAttrs: dom => ({ color: normalizeColor(dom.getAttribute('data-row-color')) }) }],
    toDOM: node => ['tr', node.attrs.color ? { 'data-row-color': node.attrs.color } : {}, 0],
  },
  table_cell: {
    // colspan/rowspan/colwidth are extra defaults so prosemirror-tables helpers work; Notion tables never merge cells.
    content: 'inline*', tableRole: 'cell', isolating: true,
    attrs: { color: { default: null as string | null }, colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null as number[] | null } },
    parseDOM: [{ tag: 'td', getAttrs: dom => ({ color: dom.getAttribute('data-color') }) }, { tag: 'th', getAttrs: dom => ({ color: dom.getAttribute('data-color') }) }],
    toDOM: node => ['td', node.attrs.color ? { 'data-color': node.attrs.color } : {}, 0],
  },

  text: { group: 'inline' },
  hard_break: {
    inline: true, group: 'inline', selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM: () => ['br'],
  },
  equation_inline: {
    inline: true, group: 'inline', atom: true, attrs: { tex: { default: '' } },
    parseDOM: [{ tag: 'span.nb-equation-inline', getAttrs: dom => ({ tex: dom.getAttribute('data-tex') ?? '' }) }],
    toDOM: node => ['span', { class: 'nb-equation-inline', 'data-tex': node.attrs.tex }, node.attrs.tex],
  },
  raw_inline: {
    // Inline source kept byte-for-byte. Wiki links read as links (to `문서.md`), footnote references as superscripts,
    // Notion mentions as mention tokens (markdown/mention.ts).
    inline: true, group: 'inline', atom: true, attrs: { source: { default: '' } },
    parseDOM: [
      { tag: 'span.nb-raw-inline', getAttrs: dom => ({ source: dom.getAttribute('data-source') ?? '' }) },
      { tag: 'a.nb-wiki-link[data-source], sup.nb-footnote-ref[data-source], .nb-mention[data-source]', priority: 60, getAttrs: dom => ({ source: dom.getAttribute('data-source') ?? '' }) },
    ],
    toDOM: node => rawInlineDOM(node.attrs.source),
  },
};

const SVG = 'http://www.w3.org/2000/svg';
// Own simple artwork (page outline, small diagonal arrow), not Notion's. Sizes and colors: editor.css `.nb-mention-*`.
const PAGE_ICON: DOMOutputSpec = [`${SVG} svg`, { class: 'nb-mention-page-icon', viewBox: '0 0 20 20', 'aria-hidden': 'true' },
  [`${SVG} path`, { 'fill-rule': 'evenodd', d: 'M6 2.5h5.4l4.1 4.1V16a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 16V4A1.5 1.5 0 0 1 6 2.5Zm-.25 1.75V16c0 .14.11.25.25.25h8a.25.25 0 0 0 .25-.25V7.15l-3.4-3.4H6a.25.25 0 0 0-.25.25ZM7.5 9.9h5v1.2h-5Zm0 2.8h5v1.2h-5Z' }]];
const ARROW_ICON: DOMOutputSpec = [`${SVG} svg`, { class: 'nb-mention-arrow', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
  [`${SVG} path`, { d: 'M6 4.75h5.25V10h-1.5V7.31l-4.47 4.47-1.06-1.06L8.69 6.25H6Z' }]];

/**
 * Mention token (atom). Date and other kinds: "@" (60 % alpha) + label in the secondary text color. Page: icon box with the
 * small arrow + underlined title, a link (`href`) the app opens like other links. 부록6C §6-1 [측정 2026-12-02 메인 세션 M6]
 */
function mentionDOM(source: string, mention: Mention): DOMOutputSpec {
  const label = mentionLabel(mention);
  if (mention.kind === 'page') {
    return ['a', { class: 'nb-mention nb-mention-page', contenteditable: 'false', 'data-source': source, href: mention.url, title: mention.url },
      ['span', { class: 'nb-mention-icon' }, PAGE_ICON, ARROW_ICON], ['span', { class: 'nb-mention-title' }, label]];
  }
  return ['span', { class: `nb-mention nb-mention-${mention.kind}`, contenteditable: 'false', 'data-source': source },
    ['span', { class: 'nb-mention-at' }, '@'], ['span', { class: 'nb-mention-label' }, label]];
}

/** DOM of a raw_inline atom (schema toDOM and the editor's node view). */
export function rawInlineDOM(source: string): DOMOutputSpec {
  const mention = parseMention(source);
  if (mention) return mentionDOM(source, mention);
  const wiki = parseWikiLink(source);
  // contenteditable="false" as ProseMirror sets on atoms: NotionEditor stops the browser following it while editing.
  if (wiki) return ['a', { class: 'nb-wiki-link', contenteditable: 'false', 'data-source': source, href: wikiHref(wiki) }, wikiText(wiki)];
  const note = footnoteLabel(source);
  if (note !== null) return ['sup', { class: 'nb-footnote-ref', 'data-source': source }, note];
  return ['span', { class: 'nb-raw-inline', 'data-source': source }, source];
}

// Order = nesting order when serializing (outermost first): link, color, then formats, code innermost.
const marks: Record<string, MarkSpec> = {
  link: {
    // title: the Markdown text after the destination (` "제목"`); ref: reference-link label. Kept so a save writes
    // them back (Notion has neither). extended.ts
    attrs: { href: { default: '' }, title: { default: null as string | null }, ref: { default: null as LinkRef | null } }, inclusive: false,
    parseDOM: [{ tag: 'a[href]', getAttrs: dom => ({ href: dom.getAttribute('href') ?? '' }) }],
    toDOM: mark => ['a', { href: mark.attrs.href, class: 'nb-link', title: titleText(mark.attrs.title) }, 0],
  },
  color: {
    attrs: { value: { default: 'gray' } },
    parseDOM: [{ tag: 'span[data-color]', getAttrs: dom => { const value = normalizeColor(dom.getAttribute('data-color')); return value ? { value } : false; } }],
    toDOM: mark => ['span', { class: 'nb-color', 'data-color': mark.attrs.value }, 0],
  },
  bold: {
    parseDOM: [{ tag: 'strong' }, { tag: 'b', getAttrs: dom => dom.style.fontWeight !== 'normal' && null }, { style: 'font-weight', getAttrs: value => /^(?:bold(?:er)?|[5-9]\d{2})$/.test(value) && null }],
    toDOM: () => ['strong', 0],
  },
  italic: {
    parseDOM: [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }],
    toDOM: () => ['em', 0],
  },
  underline: {
    parseDOM: [{ tag: 'u' }, { style: 'text-decoration', getAttrs: value => value.includes('underline') && null }],
    toDOM: () => ['u', 0],
  },
  strike: {
    parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }, { style: 'text-decoration', getAttrs: value => value.includes('line-through') && null }],
    toDOM: () => ['s', 0],
  },
  code: {
    code: true,
    parseDOM: [{ tag: 'code' }],
    toDOM: () => ['code', { class: 'nb-inline-code' }, 0],
  },
};

export const notionSchema = new Schema({ nodes, marks });

export function isBlock(node: PMNode | null | undefined): node is PMNode {
  return !!node && node.type.name === 'block';
}
export function isChildren(node: PMNode | null | undefined): node is PMNode {
  return !!node && node.type.name === 'children';
}
export function isBlockContent(node: PMNode | null | undefined): node is PMNode {
  return !!node && node.type.isInGroup('blockContent');
}

/** Content node of a block container (or the node itself when it already is content). */
export function contentOf(node: PMNode): PMNode {
  return isBlock(node) ? node.firstChild! : node;
}
/** Type name of a block container's content node, e.g. "callout". */
export function blockTypeOf(node: PMNode): BlockType {
  return contentOf(node).type.name as BlockType;
}
/** The `children` node of a block container, or null. */
export function childrenOf(block: PMNode): PMNode | null {
  return block.childCount > 1 && isChildren(block.child(1)) ? block.child(1) : null;
}
/** Child block containers of a block container (empty array when none). */
export function childBlocks(block: PMNode): PMNode[] {
  const children = childrenOf(block);
  const out: PMNode[] = [];
  children?.forEach(child => out.push(child));
  return out;
}

/** Whether a block may own children. heading only when toggle. 설계 §3 자식 허용 규칙 */
export function canHaveChildren(node: PMNode): boolean {
  const content = contentOf(node);
  if (content.type.name === 'heading') return !!content.attrs.toggle;
  return CHILD_CAPABLE.has(content.type.name);
}
/** Whether `child` (block or content) may sit in `parent`'s children: column_list ⇄ column only. */
export function canContainChild(parent: PMNode, child: PMNode): boolean {
  if (!canHaveChildren(parent)) return false;
  const parentType = blockTypeOf(parent), childType = blockTypeOf(child);
  if (parentType === 'column_list') return childType === 'column';
  return childType !== 'column';
}

/** Build a block container around a content node. */
export function createBlock(content: PMNode, children: readonly PMNode[] | null = null, id: string = newBlockId()): PMNode {
  const schema = content.type.schema;
  const parts = children && children.length ? [content, schema.nodes.children.create(null, children)] : [content];
  return schema.nodes.block.create({ id }, parts);
}
