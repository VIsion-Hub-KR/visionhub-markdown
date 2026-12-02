// Markdown that Notion Markdown v2 does not have, read only so that a save writes it back byte for byte:
// wiki links `[[문서]]`, footnotes `[^1]`, reference links `[글][이름]` + `[이름]: 주소`, link titles, `:::` blocks and
// indented code. Inline forms become raw_inline atoms or link attrs, block forms raw blocks (설계 §2 모르는 블록 = 원문 보존).
// No imports: schema.ts uses these helpers to draw the atoms.

/** Reference-link part of a link mark: `[글][label]` (full), `[label][]` (collapsed) or `[label]` (shortcut). */
export type LinkRef = { label: string; form: 'full' | 'collapsed' | 'shortcut' };
/** Link definitions of a document: label key → destination. */
export type LinkDefinitions = ReadonlyMap<string, string>;

/** Label match key: case-insensitive, inner whitespace collapsed. CommonMark 4.7 */
export function labelKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase().toUpperCase();
}
/** A usable link label: some text, no unescaped brackets, at most 999 characters. CommonMark 6.3 */
export function validLabel(label: string): boolean {
  return !!label.trim() && label.length <= 999 && !/(?:^|[^\\])(?:\\\\)*[[\]]/.test(label);
}

const TITLE = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)`;
/** Link title token at the start of a string. */
export const TITLE_AT = new RegExp(`^(?:${TITLE})`);
/** A line that is only a title (the title of the definition on the line before). */
export const TITLE_LINE = new RegExp(String.raw`^[ \t]*(?:${TITLE})[ \t]*$`);
/** `[label]: destination "title"` (label, destination, title with its leading space). */
export const LINK_DEF = new RegExp(String.raw`^ {0,3}\[(?!\^)((?:\\.|[^\\[\]]){1,999})\]:[ \t]*(<(?:\\.|[^\\<>\n])*>|[^\s<]\S*)((?:[ \t]+(?:${TITLE}))?)[ \t]*$`);
/** `[^label]: 내용` */
export const FOOTNOTE_DEF = /^ {0,3}\[\^[^[\]\s]+\]:/;
/** `:::` fence line: colons and the rest (info, empty on a closing line). */
export const COLON_FENCE = /^ {0,3}(:{3,})(.*)$/;

/** Visible text of a title token or of the Markdown text after a link destination (`  "제목"`). */
export function titleText(tail: string | null | undefined): string | null {
  const token = (tail ?? '').trim();
  return token.length >= 2 ? token.slice(1, -1).replace(/\\([!-/:-@[-`{-~])/g, '$1') : null;
}

const WIKI = /!?\[\[([^[\]\n|]+)(?:\|[^[\]\n]*)?\]\]/y;
/** End of `[[대상#제목|별칭]]` (or `![[…]]`) starting at `at`, or -1. */
export function wikiLinkEnd(src: string, at: number, to = src.length): number {
  WIKI.lastIndex = at;
  const m = WIKI.exec(src);
  return m && m[1].trim() && at + m[0].length <= to ? at + m[0].length : -1;
}

const FOOTNOTE_REF = /\[\^[^[\]\s]+\]/y;
/** End of a footnote reference `[^1]` starting at `at`, or -1 (labels have no spaces: GFM, markdown-it-footnote). */
export function footnoteRefEnd(src: string, at: number, to = src.length): number {
  FOOTNOTE_REF.lastIndex = at;
  const m = FOOTNOTE_REF.exec(src);
  return m && at + m[0].length <= to ? at + m[0].length : -1;
}
/** Label of a raw_inline footnote reference, or null. */
export function footnoteLabel(source: string): string | null {
  const m = /^\[\^([^[\]\s]+)\]$/.exec(source);
  return m ? m[1] : null;
}

export type WikiLink = { embed: boolean; target: string; heading: string; alias: string };
export function parseWikiLink(source: string): WikiLink | null {
  const m = /^(!?)\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]$/.exec(source);
  if (!m || !m[2].trim()) return null;
  const hash = m[2].indexOf('#');
  return {
    embed: m[1] === '!', target: (hash < 0 ? m[2] : m[2].slice(0, hash)).trim(),
    heading: hash < 0 ? '' : m[2].slice(hash + 1).trim(), alias: (m[3] ?? '').trim(),
  };
}
/** Visible text: the alias (not an embed size like `|300`), else `문서 > 제목` (Obsidian), else the target. */
export function wikiText(link: WikiLink): string {
  if (link.alias && !(link.embed && /^\d+(?:x\d+)?$/.test(link.alias))) return link.alias;
  if (!link.heading) return link.target;
  return link.target ? `${link.target} > ${link.heading}` : link.heading;
}
const ATTACHMENT = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|heic|tiff?|ico|pdf|mp3|wav|m4a|ogg|flac|mp4|webm|mov|mkv|canvas|excalidraw|base|csv|xlsx?|docx?|pptx?|zip|txt|json|html?)$/i;
/** Relative, percent-encoded `.md` href of a document target (`[[a/문서]]` → `a/%EB%AC%B8%EC%84%9C.md`); null for files. */
export function wikiHref(link: WikiLink): string | null {
  if (!link.target || ATTACHMENT.test(link.target)) return null;
  const path = /\.(?:md|markdown)$/i.test(link.target) ? link.target : `${link.target}.md`;
  return path.split('/').map(part => encodeURIComponent(part)).join('/');
}
