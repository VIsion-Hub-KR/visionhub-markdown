export type TextMatch = { start: number; end: number };

export function findTextOffsets(text: string, query: string): TextMatch[] {
  if (!query.trim()) return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Array.from(text.matchAll(new RegExp(literal, 'giu')), match => ({ start: match.index, end: match.index + match[0].length }));
}

/** Find rendered document text without rewriting contenteditable nodes. */
export function findDocumentRanges(root: HTMLElement, query: string): Range[] {
  if (!query.trim()) return [];
  const segments: { node: Text; start: number; end: number }[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let text = '', previousBlock: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.ELEMENT_NODE) { if ((node as Element).tagName === 'BR') text += '\n'; continue; }
    const parent = node.parentElement;
    if (!parent || !node.textContent || parent.closest('script, style, button, input, textarea, [hidden], [aria-hidden="true"], .cm-gutters, .cm-tooltip')) continue;
    const closed = parent.closest('details:not([open])');
    if (closed && !closed.querySelector('summary')?.contains(node)) continue;
    // A closed Notion toggle (or toggle heading) hides its children; its own title line stays searchable.
    if (parent.closest('.nb-content[data-open="false"] ~ .nb-children')) continue;
    const block = parent.closest('p, h1, h2, h3, h4, h5, h6, li, pre, td, th, summary, blockquote, div') ?? root;
    if (previousBlock && block !== previousBlock) text += '\n';
    previousBlock = block;
    const start = text.length; text += node.textContent;
    segments.push({ node: node as Text, start, end: text.length });
  }
  const ranges: Range[] = [];
  let startIndex = 0, endIndex = 0;
  for (const match of findTextOffsets(text, query)) {
    while (startIndex < segments.length && segments[startIndex].end <= match.start) startIndex++;
    endIndex = Math.max(endIndex, startIndex);
    while (endIndex < segments.length && segments[endIndex].end < match.end) endIndex++;
    const first = segments[startIndex], last = segments[endIndex];
    if (!first || !last || first.start > match.start || last.start >= match.end) continue;
    const range = root.ownerDocument.createRange();
    range.setStart(first.node, match.start - first.start); range.setEnd(last.node, match.end - last.start);
    ranges.push(range);
  }
  return ranges;
}
