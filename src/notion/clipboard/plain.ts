// text/plain flavor: standard Markdown. Notion's paste parser reads standard Markdown
// and keeps its own tags literal, so only forms from REA 부록7 §1 that convert are used.
import { mentionLabel, mentionText, parseMention } from '../markdown/mention';
import { inlineText, isEmojiIcon, normalizeBlocks, toJsonNodes, type BlockItem, type ClipboardInput, type PMJSON, type PMMark } from './notionJson';

// `<u>` is the only tag Notion turns into a format (PT12); colors drop (PT10).
const MARKS: Record<string, [string, string]> = { bold: ['**', '**'], italic: ['*', '*'], strike: ['~~', '~~'], underline: ['<u>', '</u>'] };
const RANK = ['link', 'bold', 'italic', 'strike', 'underline']; // outer → inner; code is a span inside

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

const sameMark = (a: PMMark, b: PMMark) => a.type === b.type && (a.attrs?.href ?? null) === (b.attrs?.href ?? null);
const open = (mark: PMMark) => mark.type === 'link' ? '[' : MARKS[mark.type][0];
const close = (mark: PMMark) => mark.type === 'link' ? `](${destination(String(mark.attrs?.href ?? ''))})` : MARKS[mark.type][1];

// Marks stay open across nodes so `**a *b***` nests correctly; spaces move outside
// delimiters, which CommonMark requires (PT13 forms).
export function inlineMarkdown(nodes: readonly PMJSON[] = []): string {
  let out = '';
  const stack: PMMark[] = [];
  const closeTo = (depth: number) => {
    if (stack.length <= depth) return;
    const space = out.match(/\s*$/)![0];
    out = out.slice(0, out.length - space.length);
    while (stack.length > depth) out += close(stack.pop()!);
    out += space;
  };
  for (const node of nodes) {
    const isCode = node.marks?.some(mark => mark.type === 'code') ?? false;
    const text = node.type === 'hard_break' ? '\n' : node.type === 'equation_inline' ? `$${node.attrs?.tex ?? ''}$` // PT16
      : node.type === 'raw_inline' ? rawText(String(node.attrs?.source ?? '')) : node.text ?? '';
    if (!text) continue;
    if (!text.trim() && !isCode) { out += text; continue; }
    const marks = (node.marks ?? []).filter(mark => RANK.includes(mark.type) && (mark.type !== 'link' || mark.attrs?.href))
      .sort((a, b) => RANK.indexOf(a.type) - RANK.indexOf(b.type));
    let keep = 0;
    while (keep < stack.length && keep < marks.length && sameMark(stack[keep], marks[keep])) keep++;
    closeTo(keep);
    const body = isCode ? codeSpan(text) : text;
    const lead = keep < marks.length ? body.match(/^\s*/)![0] : '';
    out += lead;
    for (const mark of marks.slice(keep)) { out += open(mark); stack.push(mark); }
    out += body.slice(lead.length);
  }
  closeTo(0);
  return out;
}

/**
 * text/plain of a range inside one line, as Notion writes it: the text without Markdown markers, a mention "@" + its label
 * ("@어제", "@제목"). [측정 2026-12-02 메인 세션 M7], 부록6C §5-1 (plain `굵게 기울임 밑줄`). Links keep only their text; an
 * inline equation is `$TeX$` like Notion's plain copy [측정 2026-12-02 메인 세션 M12].
 */
export function inlinePlainText(nodes: readonly PMJSON[] = [], now: Date = new Date()): string {
  return nodes.map(node => {
    if (node.type === 'equation_inline') return `$${node.attrs?.tex ?? ''}$`;
    if (node.type !== 'raw_inline') return inlineText([node]);
    const source = String(node.attrs?.source ?? ''), mention = parseMention(source);
    return mention ? `@${mentionLabel(mention, now)}` : source;
  }).join('');
}

/** A mention as Notion's text/plain writes it: absolute date, page title (부록6C §6-1); other raw sources as written. */
function rawText(source: string): string {
  const mention = parseMention(source);
  return mention ? mentionText(mention) : source;
}

function destination(url: string): string {
  return /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
}

const indent = (text: string, prefix: string) => text.split('\n').map(line => line ? prefix + line : line).join('\n');
const LIST = new Set(['bulleted', 'numbered', 'todo', 'toggle']);

function listItem(marker: string, item: BlockItem): string {
  const text = inlineMarkdown(item.node.content).replace(/\n/g, `\n${' '.repeat(4)}`);
  const children = renderBlocks(item.children);
  // A nested list follows directly; other children need a blank line or they join the item text.
  const gap = LIST.has(item.children[0]?.node.type) ? '\n' : '\n\n';
  return `${marker}${text}${children ? `${gap}${indent(children, '    ')}` : ''}`; // 4-space nesting, PT18·PT19
}

function table(node: PMJSON): string {
  const rows = (node.content ?? []).map(row => (row.content ?? []).map(cell => inlineMarkdown(cell.content).replace(/\n/g, ' ').replace(/\|/g, '\\|')));
  const width = Math.max(1, ...rows.map(row => row.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  // GFM needs a header row; Notion turns a pipe table into a table (PT21).
  return rows.length ? [line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n') : '';
}

function renderBlock(item: BlockItem, number: number): string {
  const { node } = item;
  const attrs = node.attrs ?? {};
  const after = (head: string) => [head, renderBlocks(item.children)].filter(Boolean).join('\n\n');
  switch (node.type) {
    case 'heading': return after(`${'#'.repeat(Math.min(4, Math.max(1, Number(attrs.level) || 1)))} ${inlineMarkdown(node.content).replace(/\n/g, ' ')}`); // PT25
    case 'bulleted': return listItem('- ', item);
    case 'numbered': return listItem(`${number}. `, item);
    case 'todo': return listItem(attrs.checked ? '- [x] ' : '- [ ] ', item); // PT17
    case 'toggle': return listItem('- ', item); // Notion's own text/plain writes toggles as `- `. 부록7 §3-1
    case 'quote': {
      // `>`-only line: first paragraph = quote text, the rest = its children. 추가측정 §3-7 P-11, PT08
      const children = renderBlocks(item.children);
      return indent(`${inlineMarkdown(node.content)}${children ? `\n\n${children}` : ''}`, '> ').replace(/^$/gm, '>');
    }
    case 'callout': {
      // `<callout>`/`<aside>` paste as literal text (PT01·PT03), so the icon prefixes the first line.
      const [first, ...rest] = item.children;
      if (!isEmojiIcon(attrs.icon)) return renderBlocks(item.children);
      if (first?.node.type !== 'paragraph') return [attrs.icon, renderBlocks(item.children)].filter(Boolean).join('\n\n');
      const prefixed = { ...first, node: { ...first.node, content: [{ type: 'text', text: `${attrs.icon} ` }, ...(first.node.content ?? [])] } };
      return renderBlocks([prefixed, ...rest]);
    }
    case 'code_block': {
      const text = inlineText(node.content);
      const fence = '`'.repeat(Math.max(3, ...(text.match(/`{3,}/g) ?? []).map(run => run.length + 1)));
      return `${fence}${attrs.language ?? ''}\n${text}\n${fence}`; // PT20
    }
    case 'equation': return `$$\n${inlineText(node.content)}\n$$`; // PT16
    case 'divider': return '---'; // PT23
    case 'image': return attrs.src ? `![${String(attrs.caption ?? '').replace(/[[\]]/g, '\\$&')}](${destination(String(attrs.src))})` : '';
    case 'table': return table(node);
    case 'toc': return ''; // `<table-of-contents />` pastes as literal text (PT15)
    case 'raw': return String(attrs.source ?? '');
    default: return after(inlineMarkdown(node.content)); // paragraph, column_list, column, unknown
  }
}

function renderBlocks(items: readonly BlockItem[]): string {
  let out = '', previous = '', number = 0;
  for (const item of items) {
    const type = item.node.type;
    number = type === 'numbered' ? (previous === 'numbered' ? number + 1 : 1) : 0;
    const text = renderBlock(item, number);
    if (!text) { previous = ''; continue; }
    // List items of one list sit on consecutive lines; other blocks get a blank line.
    out += !out ? text : `${LIST.has(type) && LIST.has(previous) ? '\n' : '\n\n'}${text}`;
    previous = type;
  }
  return out;
}

export function toPlainMarkdown(input: ClipboardInput): string {
  return renderBlocks(normalizeBlocks(toJsonNodes(input)));
}
