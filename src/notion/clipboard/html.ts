// text/html flavor: simple semantic HTML for other apps. Forms follow REA 부록7 §2
// (what Notion keeps from HTML) and Notion's own copied HTML (6A r63_copy_content.json).
import { mentionLabel, mentionText, parseMention } from '../markdown/mention';
import { inlineText, isEmojiIcon, normalizeBlocks, toJsonNodes, type BlockItem, type ClipboardInput, type PMJSON } from './notionJson';

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);
}

// Inner → outer. Colors are dropped like Notion's own HTML (PH05·PH10 drop them anyway).
const TAGS: [string, string][] = [['code', 'code'], ['underline', 'u'], ['strike', 's'], ['italic', 'em'], ['bold', 'strong']];

/**
 * `partial` = a range inside one line, as Notion's own partial copy writes it: an inline equation is its TeX in a span and a
 * date mention "@" + its relative label ("@어제") [측정 2026-12-02 메인 세션 M7·M12]. Whole blocks (default): `$TeX$` and the
 * absolute date, like Notion's block copy.
 */
export function inlineHtml(nodes: readonly PMJSON[] = [], options: { partial?: boolean; now?: Date } = {}): string {
  return nodes.map(node => {
    // Mentions as Notion's HTML: a date is its absolute text, a page `<a href>제목</a>` (부록6C §6-1; a database like a page, inference).
    const mention = node.type === 'raw_inline' ? parseMention(String(node.attrs?.source ?? '')) : null;
    const page = mention && (mention.kind === 'page' || mention.kind === 'database') ? mention : null;
    const tex = String(node.attrs?.tex ?? '');
    let html = node.type === 'hard_break' ? '<br>' : page ? `<a href="${escapeHtml(page.url)}">${escapeHtml(mentionText(page))}</a>`
      : node.type === 'equation_inline' && options.partial ? `<span>${escapeHtml(tex)}</span>`
      : escapeHtml(node.type === 'equation_inline' ? `$${tex}$`
        : mention ? (options.partial && mention.kind === 'date' ? `@${mentionLabel(mention, options.now)}` : mentionText(mention))
        : node.type === 'raw_inline' ? String(node.attrs?.source ?? '') : node.text ?? '');
    const marks = node.marks ?? [];
    for (const [type, tag] of TAGS) if (marks.some(mark => mark.type === type)) html = `<${tag}>${html}</${tag}>`;
    const link = page ? null : marks.find(mark => mark.type === 'link' && mark.attrs?.href);
    return link ? `<a href="${escapeHtml(String(link.attrs!.href))}">${html}</a>` : html;
  }).join('');
}

function table(node: PMJSON): string {
  const attrs = node.attrs ?? {};
  const rows = (node.content ?? []).map((row, r) => `<tr>${(row.content ?? []).map((cell, c) => {
    const tag = (attrs.headerRow && r === 0) || (attrs.headerColumn && c === 0) ? 'th' : 'td';
    return `<${tag}>${inlineHtml(cell.content)}</${tag}>`;
  }).join('')}</tr>`);
  if (!rows.length) return '';
  const body = `<tbody>${rows.slice(attrs.headerRow ? 1 : 0).join('')}</tbody>`;
  return `<table>${attrs.headerRow ? `<thead>${rows[0]}</thead>` : ''}${body}</table>`; // PH08
}

function listItem(item: BlockItem): string {
  const { node } = item;
  // A checkbox inside a list item pastes into Notion as a to-do (PH06).
  const box = node.type === 'todo' ? `<input type="checkbox"${node.attrs?.checked ? ' checked' : ''}> ` : '';
  return `<li>${box}${inlineHtml(node.content)}${renderBlocks(item.children)}</li>`;
}

function renderBlock(item: BlockItem): string {
  const { node } = item;
  const attrs = node.attrs ?? {};
  const children = () => renderBlocks(item.children);
  switch (node.type) {
    case 'paragraph': return `${node.content?.length ? `<p>${inlineHtml(node.content)}</p>` : ''}${children()}`;
    case 'heading': {
      const level = Math.min(4, Math.max(1, Number(attrs.level) || 1)); // PH09: <h4> stays heading 4
      return `<h${level}>${inlineHtml(node.content)}</h${level}>${children()}`;
    }
    case 'toggle': return `<details><summary>${inlineHtml(node.content)}</summary>${children()}</details>`; // PH03
    case 'quote': return `<blockquote><p>${inlineHtml(node.content)}</p>${children()}</blockquote>`;
    case 'callout': {
      const [first, ...rest] = item.children;
      if (!isEmojiIcon(attrs.icon)) return `<aside>${children()}</aside>`;
      if (first?.node.type !== 'paragraph') return `<aside><p>${escapeHtml(attrs.icon)}</p>${children()}</aside>`;
      const prefixed = { ...first, node: { ...first.node, content: [{ type: 'text', text: `${attrs.icon} ` }, ...(first.node.content ?? [])] } };
      return `<aside>${renderBlocks([prefixed, ...rest])}</aside>`; // PH01
    }
    case 'code_block': {
      const language = String(attrs.language ?? '').trim();
      return `<pre><code${language ? ` class="language-${escapeHtml(language)}"` : ''}>${escapeHtml(inlineText(node.content))}</code></pre>`;
    }
    case 'equation': return `<p>$$<br>${escapeHtml(inlineText(node.content)).replace(/\n/g, '<br>')}<br>$$</p>`; // as Notion's HTML
    case 'divider': return '<hr>';
    case 'image': {
      if (!attrs.src) return '';
      const caption = String(attrs.caption ?? '');
      return `<figure><img src="${escapeHtml(String(attrs.src))}" alt="${escapeHtml(caption)}">${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''}</figure>`;
    }
    case 'table': return table(node);
    case 'toc': return '';
    case 'raw': return `<p>${escapeHtml(String(attrs.source ?? ''))}</p>`;
    default: return `${node.content?.length ? `<p>${inlineHtml(node.content)}</p>` : ''}${children()}`; // column_list, column, unknown
  }
}

const LISTS: Record<string, string> = { bulleted: 'ul', todo: 'ul', numbered: 'ol' };
const OL_TYPES: Record<string, string> = { a: ' type="a"', i: ' type="i"' };

function renderBlocks(items: readonly BlockItem[]): string {
  let out = '';
  for (let i = 0; i < items.length;) {
    const type = items[i].node.type, tag = LISTS[type];
    if (!tag) { out += renderBlock(items[i++]); continue; }
    const start = i;
    while (i < items.length && items[i].node.type === type) i++;
    const kind = tag === 'ol' ? OL_TYPES[items[start].node.attrs?.format] ?? '' : '';
    out += `<${tag}${kind}>${items.slice(start, i).map(listItem).join('')}</${tag}>`;
  }
  return out;
}

export function toClipboardHtml(input: ClipboardInput): string {
  return renderBlocks(normalizeBlocks(toJsonNodes(input)));
}
