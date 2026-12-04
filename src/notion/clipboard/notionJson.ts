// Notion's private copy format (text/_notion-blocks-v3-production). REA 부록7 §3-2.
// Converters in this folder read ProseMirror JSON (design §3 schema), so they accept
// editor nodes, slices, fragments or plain JSON alike.
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { mentionText, notionDate, pageUuid, parseMention } from '../markdown/mention';
import { bulletFormat } from '../schema';

export interface PMMark { type: string; attrs?: Record<string, any> }
export interface PMJSON { type: string; attrs?: Record<string, any>; content?: PMJSON[]; marks?: PMMark[]; text?: string }
export type ClipboardInput = readonly (PMNode | PMJSON)[] | { content?: readonly PMJSON[] | null } | { toJSON(): unknown } | null | undefined;
export interface BlockItem { node: PMJSON; children: BlockItem[] }

export const NOTION_BLOCKS_TYPE = 'text/_notion-blocks-v3-production';
/** Notion's copy of a range inside one line. [측정 2026-12-02 메인 세션 M7] */
export const NOTION_TEXT_TYPE = 'text/_notion-text-production';
const INLINE = new Set(['text', 'hard_break', 'equation_inline', 'raw_inline']);

export function toJsonNodes(input: ClipboardInput): PMJSON[] {
  if (!input) return [];
  if (Array.isArray(input)) return input.map(node => ('toJSON' in node ? (node as PMNode).toJSON() : node) as PMJSON);
  if ('toJSON' in input && typeof input.toJSON === 'function') return toJsonNodes(input.toJSON() as ClipboardInput);
  const value = input as PMJSON | { content?: PMJSON[] };
  if ('type' in value && value.type !== 'doc') return [value as PMJSON];
  return [...(value.content ?? [])];
}

// Block containers become items. A slice cut inside a container may instead hold a
// bare content node followed by its `children` node, loose table rows or inline nodes.
export function normalizeBlocks(nodes: readonly PMJSON[]): BlockItem[] {
  const items: BlockItem[] = [];
  let inline: PMJSON[] = [], rows: PMJSON[] = [], cells: PMJSON[] = [], bare: BlockItem | null = null;
  const closeRow = () => { if (cells.length) rows.push({ type: 'table_row', content: cells }); cells = []; };
  const flush = () => {
    closeRow();
    if (rows.length) items.push({ node: { type: 'table', attrs: { headerRow: false, headerColumn: false }, content: rows }, children: [] });
    if (inline.length) items.push({ node: { type: 'paragraph', attrs: { color: null }, content: inline }, children: [] });
    inline = []; rows = [];
  };
  for (const node of nodes) {
    const previous = bare;
    bare = null;
    if (INLINE.has(node.type)) { if (rows.length || cells.length) flush(); inline.push(node); continue; }
    if (inline.length) flush();
    if (node.type === 'table_cell') { cells.push(node); continue; }
    if (node.type === 'table_row') { closeRow(); rows.push(node); continue; }
    flush();
    if (node.type === 'doc') items.push(...normalizeBlocks(node.content ?? []));
    else if (node.type === 'children') {
      const children = normalizeBlocks(node.content ?? []);
      if (previous) previous.children = children;
      else items.push(...children);
    } else if (node.type === 'block') {
      const [content, children] = node.content ?? [];
      if (content?.type === 'children') items.push(...normalizeBlocks(content.content ?? []));
      else if (content) items.push({ node: content, children: normalizeBlocks(children?.content ?? []) });
    } else items.push(bare = { node, children: [] });
  }
  flush();
  return items;
}

export function inlineText(nodes: readonly PMJSON[] = []): string {
  return nodes.map(node => node.type === 'hard_break' ? '\n' : node.type === 'equation_inline' ? String(node.attrs?.tex ?? '')
    : node.type === 'raw_inline' ? String(node.attrs?.source ?? '') : node.text ?? '').join('');
}

// Markdown `red_bg` = Notion `red_background`. 부록2 §4 색, 부록7 §3-2
export function notionColor(value: string): string {
  return value.endsWith('_bg') ? `${value.slice(0, -3)}_background` : value;
}

export function isEmojiIcon(icon: unknown): icon is string {
  // Notion icons (`/icons/…svg`) and uploads (`attachment:…`) are not text. 추가측정 §3-11 D-5·D-6
  return typeof icon === 'string' && icon !== '' && !icon.startsWith('/') && !/^[a-z][\w+.-]*:/i.test(icon);
}

type Decoration = [string] | [string, string] | [string, Record<string, string>];
type RichText = ([string] | [string, Decoration[]])[];

function decorations(marks: readonly PMMark[] = []): Decoration[] {
  const out: Decoration[] = [];
  for (const mark of marks) {
    if (mark.type === 'bold') out.push(['b']);
    else if (mark.type === 'italic') out.push(['i']);
    else if (mark.type === 'underline') out.push(['_']);
    else if (mark.type === 'strike') out.push(['s']);
    else if (mark.type === 'code') out.push(['c']);
    else if (mark.type === 'link' && mark.attrs?.href) out.push(['a', String(mark.attrs.href)]);
    else if (mark.type === 'color' && mark.attrs?.value) out.push(['h', notionColor(String(mark.attrs.value))]);
  }
  return out;
}

// properties.title: [["글"], ["빨강", [["h","red"]]], ["굵게", [["b"]]]]. 부록7 §3-2
export function richText(nodes: readonly PMJSON[] = []): RichText {
  const out: RichText = [];
  const push = (text: string, decos: Decoration[]) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last[0] !== '⁍' && last[0] !== '‣' && JSON.stringify(last[1] ?? []) === JSON.stringify(decos)) last[0] += text;
    else out.push(decos.length ? [text, decos] : [text]);
  };
  for (const node of nodes) {
    const decos = decorations(node.marks);
    if (node.type === 'text') push(node.text ?? '', decos);
    else if (node.type === 'hard_break') push('\n', decos);
    // Inline equation token (inference: Notion record format, not in the REA raw data).
    else if (node.type === 'equation_inline') out.push(['⁍', [['e', String(node.attrs?.tex ?? '')], ...decos]]);
    else if (node.type === 'raw_inline') {
      const source = String(node.attrs?.source ?? ''), mention = parseMention(source);
      const page = mention && (mention.kind === 'page' || mention.kind === 'database') ? pageUuid(mention.url) : null;
      // Mention tokens: date `["‣",[["d",{…}]]]`, page `["‣",[["p","<uuid>"]]]` (Notion's workspace id left out). 부록6C §6-1
      // People, data sources, agents, groups: their text (inference: no ids of this workspace to point at).
      if (mention?.kind === 'date') out.push(['‣', [['d', notionDate(mention.date)], ...decos]]);
      else if (page) out.push(['‣', [['p', page], ...decos]]);
      else push(mention ? mentionText(mention) : source, decos);
    }
  }
  return out;
}

// Heading 4 = header_4 (Notion DOM class notion-header_4-block). 검수3 M1~M4, CL_REA_notion_parts.json
const HEADINGS = ['header', 'sub_header', 'sub_sub_header', 'header_4'];
/** App rule: an uncolored heading 2·3·4 is painted yellow, blue, gray (editor.css; 직접제작 요구사항 "제목 배경 필수 규칙",
 * 2026-10-19). The file keeps no color, so a copy writes it for Notion and a paste reads it back as no color. */
export const HEADING_COLORS: Record<number, string> = { 2: 'yellow_background', 3: 'blue_background', 4: 'gray_background' };
const BLOCK_TYPES: Record<string, string> = {
  bulleted: 'bulleted_list', numbered: 'numbered_list', todo: 'to_do', toggle: 'toggle', quote: 'quote', callout: 'callout', code_block: 'code',
  equation: 'equation', // inference: TeX in properties.title
  divider: 'divider', toc: 'table_of_contents',
  column_list: 'column_list', column: 'column', // inference: columns are content children
  table: 'table', // inference: simple-table record layout (public notion-types), not measured in the REA
};

/** Notion block `type` of a content node. Paragraphs, local images, table cells and unknown blocks are `text`. */
export function notionBlockType(node: PMJSON): string {
  const attrs = node.attrs ?? {};
  if (node.type === 'heading') return HEADINGS[Number(attrs.level) - 1] ?? 'header';
  // Only web images resolve inside Notion; a local path is kept as text. (inference: Notion image record fields)
  if (node.type === 'image') return /^https?:\/\//i.test(String(attrs.src ?? '')) ? 'image' : 'text';
  return BLOCK_TYPES[node.type] ?? 'text';
}

const LIST_FORMATS: Record<string, string> = { 1: 'numbers', a: 'letters', i: 'roman' };
// Inference: Notion stores the code-menu display name. Short Markdown names map here. 부록2 §2 코드
const LANGUAGES = ['ABAP', 'Agda', 'Arduino', 'ASCII Art', 'Assembly', 'Bash', 'BASIC', 'BNF', 'C', 'C#', 'C++', 'Clojure', 'CoffeeScript', 'Coq', 'CSS', 'Dart', 'Dhall', 'Diff', 'Docker', 'EBNF', 'Elixir', 'Elm', 'Erlang', 'F#', 'Flow', 'Fortran', 'Gherkin', 'GLSL', 'Go', 'GraphQL', 'Groovy', 'Haskell', 'HCL', 'HTML', 'Idris', 'Java', 'JavaScript', 'JSON', 'Julia', 'Kotlin', 'LaTeX', 'Less', 'Lisp', 'LiveScript', 'LLVM IR', 'Lua', 'Makefile', 'Markdown', 'Markup', 'MATLAB', 'Mathematica', 'Mermaid', 'Nix', 'Notion Formula', 'Objective-C', 'OCaml', 'Pascal', 'Perl', 'PHP', 'Plain Text', 'PowerShell', 'Prolog', 'Protobuf', 'PureScript', 'Python', 'R', 'Racket', 'Reason', 'Ruby', 'Rust', 'Sass', 'Scala', 'Scheme', 'SCSS', 'Shell', 'Smalltalk', 'Solidity', 'SQL', 'Swift', 'TOML', 'TypeScript', 'VB.Net', 'Verilog', 'VHDL', 'Visual Basic', 'WebAssembly', 'XML', 'YAML'];
const LANGUAGE_ALIASES: Record<string, string> = { py: 'Python', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', sh: 'Shell', zsh: 'Shell', shell: 'Shell', txt: 'Plain Text', text: 'Plain Text', plaintext: 'Plain Text', md: 'Markdown', yml: 'YAML', rb: 'Ruby', rs: 'Rust', cs: 'C#', csharp: 'C#', cpp: 'C++', kt: 'Kotlin', ps1: 'PowerShell', dockerfile: 'Docker', tex: 'LaTeX', objc: 'Objective-C', golang: 'Go', hs: 'Haskell', ex: 'Elixir', fs: 'F#', vb: 'Visual Basic', proto: 'Protobuf', wasm: 'WebAssembly', gql: 'GraphQL', make: 'Makefile', clj: 'Clojure', erl: 'Erlang', jl: 'Julia', ml: 'OCaml', pl: 'Perl' };

export function notionLanguage(language: unknown): string {
  const key = String(language ?? '').trim().toLowerCase();
  return LANGUAGE_ALIASES[key] ?? LANGUAGES.find(name => name.toLowerCase() === key) ?? 'Plain Text';
}

interface NotionValue { id: string; type: string; version: 1; alive: true; properties?: Record<string, unknown>; format?: Record<string, unknown>; content?: string[] }
type BlockMap = Record<string, { value: NotionValue }>;

function addBlock(item: BlockItem, map: BlockMap, newId: () => string): string {
  const { node, children } = item;
  const attrs = node.attrs ?? {};
  // `version`/`alive` as in the synthesized JSON Notion accepted. 검수3 P07 (t8_paste.json)
  const value: NotionValue = { id: newId(), type: notionBlockType(node), version: 1, alive: true };
  const properties: Record<string, unknown> = {}, format: Record<string, unknown> = {};
  map[value.id] = { value };
  let title: RichText = richText(node.content);
  let content: string[] = [];
  switch (node.type) {
    case 'heading': if (attrs.toggle) format.toggleable = true; break; // inference: toggle heading flag
    case 'bulleted':
      // 목록 형식: "circle" measured [측정 2026-12-02 메인 세션 M2]; "disc" / "square" measured M3. Only the item's own
      // format is written: the run's other items carry no key (M3).
      if (bulletFormat(attrs.format)) format.bullet_list_format = attrs.format;
      break;
    case 'numbered': if (LIST_FORMATS[attrs.format]) format.list_format = LIST_FORMATS[attrs.format]; break; // inference: API list_format, 부록1
    case 'todo': if (attrs.checked) properties.checked = [['Yes']]; break;
    case 'quote': if (attrs.size === 'large') format.quote_size = 'large'; break; // 추가측정 §3-11 D-11 (c11_format.json)
    case 'callout':
      // Lines are children. Color "none" is Notion's default_background. 부록7 §3-2, 추가측정 §3-11 D-9
      if (attrs.icon) format.page_icon = String(attrs.icon); // emoji, /icons/… or attachment:… as stored
      format.block_color = attrs.color ? notionColor(String(attrs.color)) : 'default_background';
      format.callout_version = 2;
      break;
    case 'code_block': properties.language = [[notionLanguage(attrs.language)]]; break;
    case 'column': {
      const ratio = Number(attrs.ratio);
      if (attrs.ratio != null && ratio > 0) format.column_ratio = ratio > 1 ? ratio / 100 : ratio; // v2 ratio="50" = 50 %
      break;
    }
    case 'image': {
      const src = String(attrs.src ?? '');
      if (value.type === 'image') {
        properties.source = [[src]]; format.display_source = src;
        if (attrs.caption) properties.caption = [[String(attrs.caption)]];
        if (attrs.width) format.block_width = Number(attrs.width);
        title = [];
      } else title = src ? [[src]] : [];
      break;
    }
    case 'table': {
      const rows = node.content ?? [];
      const columns = Array.from({ length: Math.max(0, ...rows.map(row => row.content?.length ?? 0)) }, newId);
      format.table_block_column_order = columns;
      format.table_block_column_header = !!attrs.headerRow;
      format.table_block_row_header = !!attrs.headerColumn;
      // Column widths/colors → table_block_column_format { [columnId]: { width, color } }, row color → the row's
      // block_color. Inference: public notion-types layout, not measured in the REA (부록6D D1-09, D1-17 are Markdown).
      const columnFormat: Record<string, { width?: number; color?: string }> = {};
      (Array.isArray(attrs.cols) ? attrs.cols : []).forEach((col: { width?: number | null; color?: string | null } | null, index: number) => {
        if (!columns[index]) return;
        const entry: { width?: number; color?: string } = {};
        if (col?.width != null) entry.width = Number(col.width);
        if (col?.color) entry.color = notionColor(String(col.color));
        if (Object.keys(entry).length) columnFormat[columns[index]] = entry;
      });
      if (Object.keys(columnFormat).length) format.table_block_column_format = columnFormat;
      content = rows.map(row => {
        const id = newId(), cells: Record<string, RichText> = {};
        (row.content ?? []).forEach((cell, index) => { const text = richText(cell.content); if (text.length) cells[columns[index]] = text; });
        const rowValue: NotionValue = { id, type: 'table_row', version: 1, alive: true, properties: cells };
        if (row.attrs?.color) rowValue.format = { block_color: notionColor(String(row.attrs.color)) };
        map[id] = { value: rowValue };
        return id;
      });
      title = [];
      break;
    }
    case 'raw': title = attrs.source ? [[String(attrs.source)]] : []; break;
    default: break; // the type alone (toggle, equation, divider, toc, column_list); paragraph and unknown blocks → text
  }
  if (attrs.color && node.type !== 'callout') format.block_color = notionColor(String(attrs.color));
  else if (node.type === 'heading' && HEADING_COLORS[Number(attrs.level)]) format.block_color = HEADING_COLORS[Number(attrs.level)];
  if (title.length) properties.title = title;
  if (Object.keys(properties).length) value.properties = properties;
  if (Object.keys(format).length) value.format = format;
  content = content.concat(children.map(child => addBlock(child, map, newId)));
  if (content.length) value.content = content;
  return value.id;
}

const uuid = () => globalThis.crypto.randomUUID();

// One entry per top-level block, each with its whole subtree. New UUIDs only, no
// workspace/space/user fields: Notion accepts this form. 부록7 §3-2, §3-3 CPDST2·CPDST3
export function toNotionBlocksJson(input: ClipboardInput, options: { newId?: () => string } = {}): string {
  const newId = options.newId ?? uuid;
  const blocks = normalizeBlocks(toJsonNodes(input)).map(item => {
    const block: BlockMap = {};
    const blockId = addBlock(item, block, newId);
    return { blockId, blockSubtree: { __version__: 3, block } };
  });
  return JSON.stringify({ blocks, action: 'copy', wasContiguousSelection: true });
}

/**
 * Notion's text JSON of a range inside one line: `editing` = the whole line's title segments, `selection` = the range as
 * indices into their joined text ("‣"/"⁍" count 1; JS string indices, end exclusive). The page-source entry is left out:
 * Notion accepts the paste without it. [측정 2026-12-02 메인 세션 M7] (m17.json, m18.json)
 */
export function toNotionTextJson(block: PMNode, from: number, to: number): string {
  // Measured on the segments themselves, so an atom that becomes several characters (a person "@이름") stays aligned.
  const length = (part: ClipboardInput) => richText(toJsonNodes(part)).reduce((sum, run) => sum + run[0].length, 0);
  const startIndex = length(block.content.cut(0, from));
  return JSON.stringify({
    blockType: notionBlockType({ type: block.type.name, attrs: block.attrs }),
    editing: richText(toJsonNodes(block.content)),
    selection: { startIndex, endIndex: startIndex + length(block.content.cut(from, to)) },
    action: 'copy',
  });
}
