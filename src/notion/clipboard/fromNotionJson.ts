// Notion's private copy format (text/_notion-blocks-v3-production) → block containers. Inverse of notionJson.ts.
// REA 부록7 §3-2 (record shape), §3-3 CPDST1~3 (Notion keeps callouts, colors, toggles, quotes from it).
import type { Mark, Node as PMNode, Schema } from '@milkdown/kit/prose/model';
import { dateFromNotion, dateSource, pageMentionSource, pageUuid } from '../markdown/mention';
import { bulletFormat, canHaveChildren, createBlock, normalizeColor, notionSchema, type TableCol } from '../schema';
import { HEADING_COLORS, notionLanguage } from './notionJson';

type Value = { id?: string; type?: string; alive?: boolean; properties?: Record<string, unknown>; format?: Record<string, unknown>; content?: unknown };
type BlockMap = Record<string, { value?: Value } | undefined>;

const HEADINGS: Record<string, number> = { header: 1, sub_header: 2, sub_sub_header: 3, header_4: 4 };
const LIST_FORMATS: Record<string, string> = { numbers: '1', letters: 'a', roman: 'i' };
// Notion's Markdown writes `py`, `ts`, `txt` (부록2 §2 코드); other languages keep the lower-case name (`javascript`).
const SHORT_LANGUAGES: Record<string, string> = { Python: 'py', TypeScript: 'ts', 'Plain Text': 'txt', 'Visual Basic': 'vb', 'VB.Net': 'vb.net' };

/** Code-menu display name ("Python") → the short Markdown name Notion saves ("py"). Inference except py/ts/txt. */
export function shortLanguage(display: string): string {
  return SHORT_LANGUAGES[display] ?? display.toLowerCase();
}
/** A fence language as Notion stores it after a paste (```python → py, PT20). Unknown names stay as written. */
export function pastedLanguage(language: string): string {
  const name = language.trim();
  if (!name) return name;
  const display = notionLanguage(name);
  return display === 'Plain Text' && !/^(?:txt|text|plain ?text|plaintext)$/i.test(name) ? name : shortLanguage(display);
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const first = (value: unknown) => (Array.isArray(value) && Array.isArray(value[0]) ? text(value[0][0]) : '');

/** Page id (any form) → title of that page, when the clipboard tells it. */
export type PageTitles = (id: string) => string | null;

/**
 * Titles of mentioned pages from the copy's text/html: Notion writes a page mention as `<a href="…<id>">제목</a>`
 * (부록6C §6-1). The JSON has only the id. text/plain is not used: it has the title but nothing that ties it to an id.
 */
export function titlesFromHtml(html: string | null | undefined): PageTitles {
  let titles: Map<string, string> | null = null; // read on the first page mention only
  return id => {
    if (!titles) {
      titles = new Map();
      const links = html && typeof DOMParser !== 'undefined' ? new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]') : [];
      for (const a of Array.from(links)) {
        const page = pageUuid(a.getAttribute('href') ?? ''), title = (a.textContent ?? '').trim();
        if (page && title && !titles.has(page)) titles.set(page, title);
      }
    }
    return titles.get(pageUuid(id) ?? id) ?? null;
  };
}

/** Rich text [["글"], ["빨강", [["h","red"]]], ["⁍", [["e","x^2"]]], ["‣", [["d", {…}]]]] → inline nodes. 부록7 §3-2 */
export function inlineFromRichText(title: unknown, schema: Schema = notionSchema, titles: PageTitles = () => null): PMNode[] {
  const out: PMNode[] = [];
  if (!Array.isArray(title)) return out;
  for (const run of title) {
    if (!Array.isArray(run)) continue;
    let body = text(run[0]);
    const marks: Mark[] = [];
    let tex: string | null = null, mention: string | null = null;
    for (const deco of Array.isArray(run[1]) ? run[1] : []) {
      if (!Array.isArray(deco)) continue;
      const [kind, arg] = deco;
      if (kind === 'b') marks.push(schema.marks.bold.create());
      else if (kind === 'i') marks.push(schema.marks.italic.create());
      else if (kind === '_') marks.push(schema.marks.underline.create());
      else if (kind === 's') marks.push(schema.marks.strike.create());
      else if (kind === 'c') marks.push(schema.marks.code.create());
      else if (kind === 'a' && text(arg)) marks.push(schema.marks.link.create({ href: text(arg) }));
      else if (kind === 'h') { const value = normalizeColor(text(arg)); if (value) marks.push(schema.marks.color.create({ value })); }
      else if (kind === 'e') tex = text(arg);
      // Mentions are "‣" tokens → the v2 sources Notion saves: `<date start="…" />` (range `end`, times `start-time`…),
      // `<mention url="https://app.notion.com/p/<32hex>">제목</mention>`. 부록6C §6-1, §10. Title from text/html, else
      // the self-closing `<mention url="…" />` (inference). An unreadable date keeps its start text.
      else if (kind === 'd') {
        const date = dateFromNotion(arg);
        if (date) mention = dateSource(date);
        else if (arg && typeof arg === 'object') body = text((arg as Record<string, unknown>).start_date) || body;
      } else if (kind === 'p' && text(arg)) mention = pageMentionSource(text(arg), titles(text(arg)) ?? '');
    }
    const set = marks.reduce<readonly Mark[]>((all, mark) => mark.addToSet(all), []);
    if (tex !== null) { out.push(schema.nodes.equation_inline.create({ tex }, null, set.filter(mark => mark.type.name !== 'code'))); continue; }
    if (mention !== null) { out.push(schema.nodes.raw_inline.create({ source: mention }, null, set.filter(mark => mark.type.name !== 'code' && mark.type.name !== 'link'))); continue; }
    body.split('\n').forEach((part, index) => {
      if (index) out.push(schema.nodes.hard_break.create(null, null, set.filter(mark => mark.type.name !== 'code')));
      if (part) out.push(schema.text(part, set));
    });
  }
  return out;
}

/** Plain text of a rich text title (code, equation, image caption). */
function plainText(title: unknown): string {
  return Array.isArray(title) ? title.map(run => (Array.isArray(run) ? text(run[0]) : '')).join('') : '';
}

class Reader {
  constructor(readonly map: BlockMap, readonly schema: Schema, readonly titles: PageTitles = () => null) {}

  value(id: unknown): Value | null {
    const value = typeof id === 'string' ? this.map[id]?.value : undefined;
    return value && value.alive !== false ? value : null;
  }

  childIds(value: Value): string[] {
    return Array.isArray(value.content) ? value.content.filter((id): id is string => typeof id === 'string') : [];
  }

  /** Container + children; children of blocks that cannot own them follow as siblings (same rule as parse.ts make()). */
  make(type: string, attrs: Record<string, unknown>, content: PMNode[] | string, children: PMNode[]): PMNode[] {
    const { schema } = this;
    const inner = typeof content === 'string' ? (content ? [schema.text(content)] : []) : content;
    const node = schema.nodes[type].create(attrs, inner);
    if (!children.length) return [createBlock(node)];
    return canHaveChildren(node) ? [createBlock(node, children)] : [createBlock(node), ...children];
  }

  blocks(ids: string[], seen: Set<string>): PMNode[] {
    return ids.flatMap(id => this.block(id, seen));
  }

  block(id: string, seen: Set<string>): PMNode[] {
    const value = this.value(id);
    if (!value || seen.has(id)) return []; // a cycle in a hand-written record would loop forever
    seen.add(id);
    const { schema } = this;
    const properties = value.properties ?? {}, format = value.format ?? {};
    const color = normalizeColor(text(format.block_color));
    const title = () => inlineFromRichText(properties.title, schema, this.titles);
    const kids = () => this.blocks(this.childIds(value), seen);
    const type = text(value.type);
    if (type in HEADINGS) {
      const toggle = format.toggleable === true, level = HEADINGS[type];
      // The app's own heading color (HEADING_COLORS) is an uncolored heading: the file keeps no color.
      const own = color === normalizeColor(HEADING_COLORS[level] ?? '') ? null : color;
      return this.make('heading', { color: own, level, toggle, open: false }, title(), kids());
    }
    switch (type) {
      case 'text': return this.make('paragraph', { color }, title(), kids());
      case 'bulleted_list': return this.make('bulleted', { color, format: bulletFormat(format.bullet_list_format) }, title(), kids()); // M2
      case 'numbered_list': return this.make('numbered', { color, format: LIST_FORMATS[text(format.list_format)] ?? null }, title(), kids());
      case 'to_do': return this.make('todo', { color, checked: /^yes$/i.test(first(properties.checked)) }, title(), kids());
      case 'toggle': return this.make('toggle', { color, open: false }, title(), kids()); // closed like a file load (설계 §8)
      case 'quote': return this.make('quote', { color, size: format.quote_size === 'large' ? 'large' : 'default' }, title(), kids()); // 추가측정 D-11
      case 'callout': {
        // Callout lines are children (callout_version 2). An older callout keeps its text in the title → first line.
        const lines = title();
        const children = [...(lines.length ? this.make('paragraph', { color: null }, lines, []) : []), ...kids()];
        return this.make('callout', { color, icon: text(format.page_icon) }, [], children);
      }
      case 'code': return this.make('code_block', { color, language: shortLanguage(first(properties.language) || 'Plain Text') }, plainText(properties.title), kids());
      case 'equation': return this.make('equation', { color }, plainText(properties.title), kids());
      case 'divider': return this.make('divider', { color }, [], kids());
      case 'table_of_contents': return this.make('toc', { color }, [], kids());
      case 'column_list': {
        const columns = this.blocks(this.childIds(value), seen).filter(block => block.firstChild!.type.name === 'column');
        return columns.length ? this.make('column_list', { color }, [], columns) : [];
      }
      case 'column': {
        const ratio = Number(format.column_ratio);
        return this.make('column', { color, ratio: format.column_ratio != null && ratio > 0 ? ratio : null }, [], kids());
      }
      case 'image': {
        const src = first(properties.source) || text(format.display_source);
        const width = Number(format.block_width) || null;
        return src ? this.make('image', { color, src, caption: plainText(properties.caption), width }, [], kids()) : kids();
      }
      case 'table': return this.table(value, color);
      default: {
        // Page, bookmark, embed…: not editable here. Keep any title (or link) as text; else only the children. (inference)
        const link = first(properties.link);
        const inline = title();
        if (!inline.length && link) inline.push(schema.text(link, [schema.marks.link.create({ href: link })]));
        return inline.length ? this.make('paragraph', { color }, inline, kids()) : kids();
      }
    }
  }

  table(value: Value, color: string | null): PMNode[] {
    // Simple-table record: column ids in format.table_block_column_order, rows are table_row children. (inference, notionJson.ts)
    const { schema } = this;
    const format = value.format ?? {};
    const rows = this.childIds(value).map(id => this.value(id)).filter((row): row is Value => !!row && row.type === 'table_row');
    if (!rows.length) return [];
    let columns = Array.isArray(format.table_block_column_order) ? format.table_block_column_order.filter((id): id is string => typeof id === 'string') : [];
    if (!columns.length) columns = [...new Set(rows.flatMap(row => Object.keys(row.properties ?? {})))];
    if (!columns.length) columns = [''];
    const rowNodes = rows.map(row => schema.nodes.table_row.create({ color: normalizeColor(text(row.format?.block_color)) }, columns.map(column =>
      schema.nodes.table_cell.create(null, inlineFromRichText(row.properties?.[column], schema, this.titles)))));
    const attrs = { color, headerRow: format.table_block_column_header === true, headerColumn: format.table_block_row_header === true, cols: this.tableCols(format, columns) };
    return [createBlock(schema.nodes.table.create(attrs, rowNodes))];
  }

  /** format.table_block_column_format { [columnId]: { width, color } } → cols; null when no column has either. (inference, notionJson.ts) */
  tableCols(format: Record<string, unknown>, columns: string[]): TableCol[] | null {
    const byId = format.table_block_column_format;
    if (!byId || typeof byId !== 'object') return null;
    const cols = columns.map(column => {
      const entry = (byId as Record<string, { width?: unknown; color?: unknown } | undefined>)[column];
      const width = Number(entry?.width);
      return { width: entry?.width != null && width > 0 ? width : null, color: normalizeColor(text(entry?.color)) };
    });
    return cols.some(col => col.width != null || col.color != null) ? cols : null;
  }
}

/**
 * Parse Notion's copy JSON into block containers (new ids). Returns null when the text is not that format,
 * so the caller falls back to text/html or text/plain (부록7 §5-3: the format may change without notice).
 * `html` = the same copy's text/html, read for the titles of page mentions.
 */
export function fromNotionBlocksJson(json: string | null | undefined, schema: Schema = notionSchema, html: string | null = null): PMNode[] | null {
  if (!json) return null;
  let data: unknown;
  try { data = JSON.parse(json); } catch { return null; }
  const entries = (data as { blocks?: unknown })?.blocks;
  if (!Array.isArray(entries)) return null;
  const out: PMNode[] = [];
  const titles = titlesFromHtml(html);
  for (const entry of entries) {
    const blockId = (entry as { blockId?: unknown })?.blockId;
    const map = (entry as { blockSubtree?: { block?: BlockMap } })?.blockSubtree?.block;
    if (typeof blockId !== 'string' || !map || typeof map !== 'object') continue;
    out.push(...new Reader(map, schema, titles).block(blockId, new Set()));
  }
  return out.length ? out : null;
}

/**
 * Notion's text JSON (text/_notion-text-production, a range copied inside one line) → the inline nodes of the range:
 * `editing` (the whole line's segments) cut to `selection` (indices into the joined segment text, end exclusive). A text
 * segment is split at the edges; a "‣"/"⁍" token is one character. Null when the text is not that format or the range is
 * empty, so the caller falls back to text/html or text/plain. [측정 2026-12-02 메인 세션 M7] (m17.json, m18.json)
 */
export function fromNotionTextJson(json: string | null | undefined, schema: Schema = notionSchema, html: string | null = null): PMNode[] | null {
  if (!json) return null;
  let data: unknown;
  try { data = JSON.parse(json); } catch { return null; }
  const { editing, selection } = (data ?? {}) as { editing?: unknown; selection?: { startIndex?: unknown; endIndex?: unknown } };
  if (!Array.isArray(editing) || !selection || typeof selection.startIndex !== 'number' || typeof selection.endIndex !== 'number') return null;
  const { startIndex: start, endIndex: end } = selection;
  const slice: unknown[] = [];
  let at = 0;
  for (const run of editing) {
    if (!Array.isArray(run)) continue;
    const body = text(run[0]), from = Math.max(start, at), to = Math.min(end, at + body.length);
    if (from < to) slice.push([body.slice(from - at, to - at), ...run.slice(1)]);
    at += body.length;
  }
  const nodes = inlineFromRichText(slice, schema, titlesFromHtml(html));
  return nodes.length ? nodes : null;
}
