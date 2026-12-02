import { closeHistory } from '@milkdown/kit/prose/history';
import type { Mark, MarkType, Node as PMNode, Slice } from '@milkdown/kit/prose/model';
import { NodeSelection, TextSelection, type Command, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { linkRange, setTextColor } from '../commands/marks';
import { blockAround } from '../commands/structure';
import type { TurnTarget } from '../commands/turnInto';
import { NOTION_COLORS } from '../schema';

// Pure logic behind the selection toolbar, link popover, color menu, inline equation and `:` menu.
// REA 본문 §3-4·§3-5, 부록6C §2 (선택 도구 세부), 추가측정 §3-8·§3-11.

export type FormatName = 'bold' | 'italic' | 'underline' | 'strike' | 'code' | 'link';
const FORMATS: FormatName[] = ['bold', 'italic', 'underline', 'strike', 'code', 'link'];

/** Current color of the selected text: a value ("red" / "red_bg"), null = default, undefined = mixed. */
export type ColorState = { text: string | null | undefined; background: string | null | undefined };

export type ToolbarInfo = {
  from: number;
  to: number;
  /** The range crosses text blocks: link, equation and "…" are off, card sits right of the column. 부록6C §2-1·§2-2 */
  multiBlock: boolean;
  /** Container of the block where the selection starts. */
  blockPos: number;
  /** Text of the "전환" button (current block kind). */
  blockLabel: string;
  /** Current kind in the 전환 list (✓), or null. */
  turnId: string | null;
  /** On = every selected text run has the format; mixed shows nothing. 부록6C §2-2 */
  active: Record<FormatName, boolean>;
  color: ColorState;
};

export type TurnItem = { id: string; label: string; target: TurnTarget | { columns: number } };

/** 선택 도구 "일반 텍스트 ›" list: Notion's 23 items without 페이지 / 페이지 위치 (no pages in a file). 부록6C §2-3 */
export const TURN_ITEMS: TurnItem[] = [
  { id: 'paragraph', label: '텍스트', target: { type: 'paragraph' } },
  ...([1, 2, 3, 4] as const).map(level => ({ id: `heading${level}`, label: `제목${level}`, target: { type: 'heading', level } as TurnTarget })),
  { id: 'bulleted', label: '글머리 기호 목록', target: { type: 'bulleted' } },
  { id: 'numbered', label: '번호 매기기 목록', target: { type: 'numbered' } },
  { id: 'todo', label: '할 일 목록', target: { type: 'todo' } },
  { id: 'toggle', label: '토글 목록', target: { type: 'toggle' } },
  { id: 'code_block', label: '코드', target: { type: 'code_block' } },
  { id: 'quote', label: '인용', target: { type: 'quote' } },
  { id: 'callout', label: '콜아웃', target: { type: 'callout' } },
  { id: 'equation', label: '수학 공식 블록', target: { type: 'equation' } },
  ...([1, 2, 3, 4] as const).map(level => ({ id: `toggle_heading${level}`, label: `토글 제목${level}`, target: { type: 'heading', level, toggle: true } as TurnTarget })),
  ...[2, 3, 4, 5].map(columns => ({ id: `columns${columns}`, label: `${columns}개의 열`, target: { columns } })),
];

/** Id of the 전환 item that matches a content node. */
export function turnIdOf(content: PMNode): string | null {
  const name = content.type.name;
  if (name === 'heading') return `${content.attrs.toggle ? 'toggle_heading' : 'heading'}${content.attrs.level}`;
  return TURN_ITEMS.some(item => item.id === name) ? name : null;
}

/** Label of the toolbar's 전환 button. A text block reads "일반 텍스트" (부록6C s01); others use the list name. */
function blockLabelOf(content: PMNode): string {
  if (content.type.name === 'paragraph') return '일반 텍스트';
  if (content.type.name === 'table') return '표'; // 추론: tables have no 전환 (REA §3-2)
  const id = turnIdOf(content);
  return TURN_ITEMS.find(item => item.id === id)?.label ?? '일반 텍스트';
}

type Run = { node: PMNode; from: number; to: number };
/** Text runs inside the range that can carry formats (code and equation text cannot). */
function textRuns(state: EditorState, from: number, to: number): Run[] {
  const runs: Run[] = [];
  state.doc.nodesBetween(from, to, (node, pos, parent) => {
    if (node.isText && !parent?.type.spec.code) runs.push({ node, from: Math.max(from, pos), to: Math.min(to, pos + node.nodeSize) });
    return true;
  });
  return runs.filter(run => run.to > run.from);
}

const isBackground = (value: string) => value.endsWith('_bg');

function colorState(runs: Run[], type: MarkType): ColorState {
  const uniform = (pick: (mark: Mark | undefined) => string | null) => {
    const values = new Set(runs.map(run => pick(type.isInSet(run.node.marks))));
    return values.size === 1 ? [...values][0] : undefined;
  };
  return {
    text: uniform(mark => (mark && !isBackground(mark.attrs.value) ? mark.attrs.value : null)),
    background: uniform(mark => (mark && isBackground(mark.attrs.value) ? mark.attrs.value : null)),
  };
}

/** What the toolbar shows for the current selection, or null when it must not show (caret, blocks, code text). */
export function toolbarInfo(state: EditorState): ToolbarInfo | null {
  const { selection, schema } = state;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  const { $from, $to, from, to } = selection;
  if ($from.parent.type.spec.code && $from.sameParent($to)) return null; // code / equation text takes no formats
  const runs = textRuns(state, from, to);
  if (!runs.length) return null;
  const block = blockAround($from);
  const content = block ? block.node.firstChild! : $from.parent;
  const active = {} as Record<FormatName, boolean>;
  for (const name of FORMATS) active[name] = runs.every(run => !!schema.marks[name].isInSet(run.node.marks));
  return {
    from, to,
    multiBlock: !$from.sameParent($to),
    blockPos: block?.pos ?? 0,
    blockLabel: blockLabelOf(content),
    turnId: turnIdOf(content),
    active,
    color: colorState(runs, schema.marks.color),
  };
}

/** 형식 초기화(Tx, ⌘⌥\): drop bold, italic, underline, strike, code and color; links stay. 부록6C §2-5 (색은 추론: "default" 강조가 남음) */
export const clearFormatting: Command = (state, dispatch) => {
  const { selection, schema } = state;
  const names = ['bold', 'italic', 'underline', 'strike', 'code', 'color'];
  if (selection.empty) {
    if (!state.storedMarks?.length) return false;
    dispatch?.(state.tr.setStoredMarks(state.storedMarks.filter(mark => !names.includes(mark.type.name))));
    return true;
  }
  const tr = state.tr;
  for (const { $from, $to } of selection.ranges) for (const name of names) tr.removeMark($from.pos, $to.pos, schema.marks[name]);
  dispatch?.(tr);
  return true;
};

/** Text color or background from the color menu. value null = "기본 텍스트" / "기본 배경": removes only that kind. 부록6C §2-4 */
export function applyColor(kind: 'text' | 'background', value: string | null): Command {
  if (value) return setTextColor(value);
  return (state, dispatch) => {
    const { selection, schema } = state;
    const type = schema.marks.color;
    const ofKind = (mark: Mark | undefined | null): mark is Mark => !!mark && isBackground(mark.attrs.value) === (kind === 'background');
    const tr = state.tr;
    if (selection.empty) {
      const mark = type.isInSet(state.storedMarks ?? selection.$from.marks());
      if (ofKind(mark)) tr.removeStoredMark(type);
    } else {
      for (const run of textRuns(state, selection.from, selection.to)) {
        const mark = type.isInSet(run.node.marks);
        if (ofKind(mark)) tr.removeMark(run.from, run.to, mark);
      }
    }
    dispatch?.(tr);
    return true;
  };
}

/** Color choices of the color menu in Notion order: 기본, 회색 … 빨간색. 부록6C §2-4, REA §3-2 */
export const COLOR_NAMES: Array<{ name: string | null; label: string }> = [
  { name: null, label: '기본' },
  ...NOTION_COLORS.map((name, index) => ({ name, label: ['회색', '갈색', '주황색', '노란색', '초록색', '파란색', '보라색', '분홍색', '빨간색'][index] })),
];
/** "빨간색 텍스트", "노란색 배경", "기본 텍스트" … (cell tooltips, 부록6C s07b). */
export function colorLabel(value: string | null, kind: 'text' | 'background'): string {
  const name = value ? value.replace(/_bg$/, '') : null;
  const label = COLOR_NAMES.find(entry => entry.name === name)?.label ?? '기본';
  return `${label} ${kind === 'text' ? '텍스트' : '배경'}`;
}

// ── link ─────────────────────────────────────────────────────────

export type LinkTarget = { mode: 'insert' | 'edit'; from: number; to: number; href: string; text: string };

/**
 * What ⌘K / the link button edits: a range inside one link (or a caret in a link) → edit that link;
 * another range in one text block → add a link. Nothing for a bare caret or a multi-block range. 부록6C §2-6
 */
export function linkTarget(state: EditorState): LinkTarget | null {
  const { selection, doc } = state;
  if (!(selection instanceof TextSelection) || selection.$from.parent.type.spec.code) return null;
  if (!selection.$from.sameParent(selection.$to)) return null;
  const run = linkRange(state);
  const text = (from: number, to: number) => doc.textBetween(from, to, ' ', ' ');
  if (run && run.from <= selection.from && selection.to <= run.to) return { mode: 'edit', from: run.from, to: run.to, href: run.href, text: text(run.from, run.to) };
  if (selection.empty) return null; // Notion opens its page search here; a file editor has nothing to show
  return { mode: 'insert', from: selection.from, to: selection.to, href: '', text: text(selection.from, selection.to) };
}

/** Typed text → href. Only "www." gets a scheme; paths, anchors and other text stay as typed (Markdown links). */
export function normalizeHref(input: string): string {
  const value = input.trim();
  return /^www\./i.test(value) ? `https://${value}` : value;
}
/** Second line of the result item. 부록6C §2-6 "URL / 웹 페이지 링크" */
export function linkKind(href: string): string {
  return /^(?:https?:\/\/|www\.)/i.test(href.trim()) ? '웹 페이지 링크' : '링크';
}

/** Apply a link edit: new href and (in edit mode) new link text. Returns the transaction and the new link range. */
export function linkEditTr(state: EditorState, target: LinkTarget, href: string, text?: string): { tr: Transaction; from: number; to: number } {
  const type = state.schema.marks.link;
  const tr = state.tr;
  let { from, to } = target;
  if (text !== undefined && text !== target.text && text) {
    tr.insertText(text, from, to); // marks across the old range (link, formats) are kept
    to = from + text.length;
  }
  tr.removeMark(from, to, type);
  if (href) tr.addMark(from, to, type.create({ href }));
  tr.setSelection(TextSelection.create(tr.doc, from, to)); // 선택은 남습니다 (부록6C §2-6)
  return { tr, from, to };
}

// ── inline equation ──────────────────────────────────────────────

/**
 * √x / ⌘⇧E: the selected text (one text block) becomes the TeX of a new inline equation; with a caret an empty
 * equation is inserted. The new node is node-selected while its editor is open. 부록6C §2-8
 */
export function inlineEquationTr(state: EditorState): { tr: Transaction; pos: number; tex: string; original: Slice } | null {
  const { selection, schema } = state;
  if (!(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to)) return null;
  const parent = selection.$from.parent;
  if (!parent.inlineContent || parent.type.spec.code || !parent.type.contentMatch.matchType(schema.nodes.equation_inline)) return null;
  const { from, to } = selection;
  const tex = state.doc.textBetween(from, to, ' ', ' ');
  const tr = state.tr.replaceWith(from, to, schema.nodes.equation_inline.create({ tex }));
  tr.setSelection(NodeSelection.create(tr.doc, from));
  closeHistory(tr); // its own undo step, so Esc can take exactly this step back
  return { tr, pos: from, tex, original: state.doc.slice(from, to) };
}

/** Set the TeX of the inline equation at `pos` (live preview while typing). */
export function setEquationTex(state: EditorState, pos: number, tex: string): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'equation_inline') return null;
  return state.tr.setNodeMarkup(pos, null, { ...node.attrs, tex });
}

// ── `:` emoji query ──────────────────────────────────────────────

/** `:query` right before the caret (`:` at line start or after a space, query 1–32 chars without spaces). 부록6C C50 */
export function emojiQuery(state: EditorState): { from: number; to: number; query: string } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.inlineContent || $from.parent.type.spec.code) return null;
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 40), $from.parentOffset, undefined, '\ufffc');
  const match = /(?:^|\s):([^\s:\ufffc]{1,32})$/.exec(before);
  if (!match) return null;
  const query = match[1];
  return { from: $from.pos - query.length - 1, to: $from.pos, query };
}

// ── placement (viewport coordinates) ─────────────────────────────

export type Box = { left: number; top: number; right: number; bottom: number };
export type Size = { width: number; height: number };
/** Room for floating cards: the window, with x narrowed to the visible editor area (`left` … `width`). See `viewport()`. */
export type Viewport = Size & { left?: number };
export type Point = { left: number; top: number };
const MARGIN = 8;

/** Keep a card inside the viewport horizontally (`viewportLeft` = left edge of the visible editor area). */
export function clampX(left: number, width: number, viewportWidth: number, viewportLeft = 0): number {
  return Math.max(viewportLeft + MARGIN, Math.min(left, viewportWidth - width - MARGIN));
}

/**
 * Visible toolbar card. One block: left = selection end + 16, top = selection bottom + 16 (검수3 T3: the range end,
 * not the pointer). Several blocks: outer box at column right + 6 and first line top − 14, card +16 inside (부록6C §2-1).
 * No room below → above the selection (추론).
 */
export function toolbarPlacement(end: Box, selectionTop: number, multi: { columnRight: number; firstTop: number } | null, size: Size, viewport: Viewport): Point {
  if (multi) return { left: clampX(multi.columnRight + 6 + 16, size.width, viewport.width, viewport.left), top: multi.firstTop - 14 + 16 };
  let top = end.bottom + 16;
  if (top + size.height > viewport.height - MARGIN && selectionTop - 16 - size.height >= MARGIN) top = selectionTop - 16 - size.height;
  return { left: clampX(end.right + 16, size.width, viewport.width, viewport.left), top };
}

/** Card centered under a box: ⌘K link popover (+8), link edit (+8.5), icon picker (+4). 부록6C §2-6, H-10 */
export function centeredBelow(box: Box, gap: number, size: Size, viewport: Viewport): Point {
  return { left: clampX((box.left + box.right) / 2 - size.width / 2, size.width, viewport.width, viewport.left), top: box.bottom + gap };
}

/** Card left-aligned under a box: toolbar link button (+4.5), color menu (+4), equation editor (+9). 부록6C §2-4·§2-6·§2-8 */
export function leftBelow(box: Box, gap: number, size: Size, viewport: Viewport): Point {
  return { left: clampX(box.left, size.width, viewport.width, viewport.left), top: box.bottom + gap };
}
