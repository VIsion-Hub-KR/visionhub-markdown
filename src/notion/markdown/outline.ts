import type { Node as PMNode } from '@milkdown/kit/prose/model';

// Compact, id-free text view of a block tree for tests and debugging.
//   heading level=2 color=blue "제목 {b:굵게}"
//     paragraph "자식"
// Inline: {b,i:text} marks, {link(url):text}, {red_bg:text}, ⏎ hard break, {$:tex}, {raw:source}.

const MARK_NAMES: Record<string, string> = { bold: 'b', italic: 'i', underline: 'u', strike: 's', code: 'code' };

export function inlineOutline(content: PMNode): string {
  let out = '';
  content.forEach(node => {
    const marks = node.marks.map(mark => mark.type.name === 'link' ? `link(${mark.attrs.href})` : mark.type.name === 'color' ? mark.attrs.value : MARK_NAMES[mark.type.name] ?? mark.type.name);
    let body: string;
    if (node.isText) body = node.text!;
    else if (node.type.name === 'hard_break') body = '⏎';
    else if (node.type.name === 'equation_inline') body = `{$:${node.attrs.tex}}`;
    else if (node.type.name === 'raw_inline') body = `{raw:${node.attrs.source}}`;
    else body = `{${node.type.name}}`;
    out += marks.length ? `{${marks.join(',')}:${body}}` : body;
  });
  return out;
}

function attrsOutline(node: PMNode): string {
  const parts: string[] = [];
  for (const [key, spec] of Object.entries(node.type.spec.attrs ?? {})) {
    const value = node.attrs[key];
    if (key === 'colspan' || key === 'rowspan' || key === 'colwidth') continue;
    if (key !== 'level' && value === (spec as { default?: unknown }).default) continue;
    if (key === 'source') continue;
    parts.push(`${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`);
  }
  return parts.length ? ' ' + parts.join(' ') : '';
}

export function blockOutline(block: PMNode, depth = 0): string[] {
  const content = block.firstChild!;
  const pad = '  '.repeat(depth);
  const type = content.type.name;
  let line = pad + type + attrsOutline(content);
  if (type === 'code_block' || type === 'equation') line += ' ' + JSON.stringify(content.textContent);
  else if (type === 'raw') line += ' ' + JSON.stringify(content.attrs.source);
  else if (content.inlineContent) line += ' ' + JSON.stringify(inlineOutline(content));
  const lines = [line];
  if (type === 'table') content.forEach(row => {
    const cells: string[] = [];
    row.forEach(cell => cells.push(inlineOutline(cell) + (cell.attrs.color ? `@${cell.attrs.color}` : '')));
    lines.push(`${pad}  | ${cells.join(' | ')} |${row.attrs.color ? ` row@${row.attrs.color}` : ''}`);
  });
  if (block.childCount > 1) block.child(1).forEach(child => lines.push(...blockOutline(child, depth + 1)));
  return lines;
}

/** Outline of a whole doc (or any node whose children are block containers). */
export function outline(doc: PMNode): string {
  const lines: string[] = [];
  doc.forEach(block => lines.push(...blockOutline(block)));
  return lines.join('\n');
}

/** Document JSON without session block ids, for structural equality. */
export function withoutIds(node: PMNode): unknown {
  return JSON.parse(JSON.stringify(node.toJSON(), (key, value) => key === 'id' ? undefined : value));
}
