import type { Node as PMNode, Schema } from '@milkdown/kit/prose/model';
import { TextSelection, type Command, type EditorState } from '@milkdown/kit/prose/state';
import { BlockSelection, NoCaretSelection, targetContainers } from './selection';
import {
  blockAround, blocksInRange, commitScope, detach, hasText, indexIn, inlineToText, insertAfter, insertAt, mblockOf, newMBlock,
  openScope, removeAndHoist, SelectionTracker, setChildren, textToInline, topMost, typeOf, type BlockRef, type MBlock,
} from './structure';

// Turn into (block menu "전환", `/` "· 전환", ⌘⌥0~8). REA 추가측정 §3-3 T-1~T-14 and the child matrix, §3-5 K-1~K-2, 본문 §3-2

export type TurnTarget =
  | { type: 'paragraph' }
  | { type: 'heading'; level: 1 | 2 | 3 | 4; toggle?: boolean }
  | { type: 'bulleted' }
  | { type: 'numbered' }
  | { type: 'todo' }
  | { type: 'toggle' }
  | { type: 'quote'; size?: 'default' | 'large' }
  | { type: 'callout'; icon?: string; color?: string | null }
  | { type: 'code_block'; language?: string }
  | { type: 'equation' };

/**
 * Where the selection goes afterwards. 'block' = block menu (result block-selected, T-13); 'caret' = `/` "· 전환"
 * (caret kept in text blocks, callout → inner block selected, T-14); 'keep' = ⌘⌥ digits (caret/range/block selection kept, K-2).
 * A block equation gets no caret and no selection on both menu paths (T-10, T-14): NoCaretSelection after the result.
 */
export type TurnSelect = 'block' | 'caret' | 'keep';

/** Targets that keep children; the rest (heading, code, equation) push them out as following siblings. T-3, T-4, T-5 */
const keepsChildren = (target: TurnTarget) => !(target.type === 'code_block' || target.type === 'equation' || (target.type === 'heading' && !target.toggle));

/** New content node for `target`, or null when the block already is that kind. Text, marks and block color stay (T-2). */
function convertContent(src: PMNode, target: TurnTarget, schema: Schema): PMNode | null {
  const s = src.type.name, a = src.attrs;
  const plainTarget = target.type === 'code_block' || target.type === 'equation';
  const plainText = src.type.spec.code ? src.textContent : inlineToText(src);
  const inline = plainTarget ? (plainText ? [schema.text(plainText)] : []) : src.type.spec.code ? textToInline(schema, src.textContent) : src.content;
  const color = a.color ?? null;
  let attrs: Record<string, unknown>;
  switch (target.type) {
    case 'heading': {
      const toggle = !!target.toggle;
      if (s === 'heading' && a.level === target.level && !!a.toggle === toggle) return null;
      attrs = { color, level: target.level, toggle, open: toggle }; // toggle heading starts open. T-9
      break;
    }
    case 'numbered': attrs = { color, format: s === 'numbered' ? a.format : null }; break;
    case 'todo': attrs = { color, checked: s === 'todo' ? a.checked : false }; break; // T-4a
    case 'toggle': attrs = { color, open: true }; break; // T-4, TI08
    case 'quote': attrs = { color, size: target.size ?? (s === 'quote' ? a.size : 'default') }; break;
    case 'code_block': attrs = { color: null, language: target.language ?? (s === 'code_block' ? a.language : 'txt') }; break; // T-5
    default: attrs = { color };
  }
  if (s === target.type && target.type !== 'heading') return null;
  return schema.nodes[target.type].create(attrs, inline);
}

/** Absorption happens only when the source is a plain heading 1–3 (text, bullet, heading 4 never absorb). T-9, V2 #7-ii */
const absorbsSiblings = (src: PMNode) => src.type.name === 'heading' && !src.attrs.toggle && src.attrs.level >= 1 && src.attrs.level <= 3;

/** Toggle heading N takes the following siblings until a heading of level ≤ N or a divider. T-9, 검수3 M16 */
function absorb(m: MBlock, level: number) {
  const siblings = m.parent!.children;
  const taken: MBlock[] = [];
  for (let i = indexIn(m) + 1; i < siblings.length; i++) {
    const content = siblings[i].content;
    if (content.type.name === 'divider') break; // M16: stopped at a divider
    if (content.type.name === 'heading' && content.attrs.level <= level) break;
    taken.push(siblings[i]);
  }
  taken.forEach(detach);
  insertAt(m, m.children.length, ...taken);
}

type Converted = { results: MBlock[]; inner?: MBlock };

function convertBlock(m: MBlock, target: TurnTarget, schema: Schema, allowAbsorb: boolean): Converted {
  const src = m.content;
  if (src.type.name === 'callout') {
    if (target.type === 'callout') return { results: [m] };
    // Callout → X: the callout goes away, every direct line becomes X (icon and callout color dropped). T-7, T-8
    const lines = [...m.children];
    if (!lines.length) {
      const empty = newMBlock(convertContent(schema.nodes.paragraph.create(), target, schema) ?? schema.nodes.paragraph.create());
      insertAfter(m, empty);
      detach(m);
      return { results: [empty] };
    }
    removeAndHoist(m);
    const results: MBlock[] = [];
    for (const line of lines) {
      if (line.content.type.name === 'callout' || !line.content.isTextblock) { results.push(line); continue; }
      results.push(...convertBlock(line, target, schema, false).results);
    }
    return { results };
  }
  if (!src.isTextblock) return { results: [m] };
  if (target.type === 'callout') {
    // X → callout: a new callout wraps the whole original block (id, color, children, closed state kept). T-6, TI11
    const callout = newMBlock(schema.nodes.callout.create({ icon: target.icon ?? '💡', color: target.color ?? null }));
    insertAfter(m, callout);
    detach(m);
    setChildren(callout, [m]);
    return { results: [callout], inner: m };
  }
  const next = convertContent(src, target, schema);
  if (next) m.content = next;
  if (!keepsChildren(target) && m.children.length) {
    const kids = m.children;
    setChildren(m, []);
    insertAfter(m, ...kids); // T-3, T-5: children become the next siblings (grandchildren stay under them)
  }
  if (allowAbsorb && target.type === 'heading' && target.toggle && absorbsSiblings(src)) absorb(m, target.level);
  return { results: [m] };
}

function turnTargets(state: EditorState, target: TurnTarget): BlockRef[] {
  const { selection, doc } = state;
  if (selection instanceof BlockSelection || !(selection instanceof TextSelection)) return targetContainers(state);
  if (selection.empty) { const ref = blockAround(selection.$from); return ref ? [ref] : []; }
  const touched = blocksInRange(doc, selection.from, selection.to).filter(ref => hasText(ref.node));
  return target.type === 'callout' ? topMost(touched) : touched;
}

/** Turn the current/selected blocks into `target`. */
export function turnInto(target: TurnTarget, options: { select?: TurnSelect } = {}): Command {
  const select = options.select ?? 'block';
  return (state, dispatch) => {
    const refs = turnTargets(state, target).filter(ref => hasText(ref.node) || typeOf(ref) === 'callout');
    if (!refs.length) return false;
    if (!dispatch) return true;
    const { doc, schema } = state;
    const tr = state.tr;
    const absorbing = target.type === 'heading' && !!target.toggle;
    const positions = refs.map(ref => ref.pos);
    if (absorbing) {
      // Absorption reaches into later siblings: open the scope up to the last sibling.
      for (const ref of refs) {
        const $pos = doc.resolve(ref.pos);
        positions.push($pos.posAtIndex($pos.parent.childCount - 1));
      }
    }
    const scope = openScope(doc, positions);
    const tracker = new SelectionTracker(tr, scope);
    const results: MBlock[] = [];
    const inner: MBlock[] = [];
    for (const ref of refs) {
      const converted = convertBlock(mblockOf(scope, ref), target, schema, absorbing);
      results.push(...converted.results);
      if (converted.inner) inner.push(converted.inner);
    }
    const written = commitScope(tr, scope);
    const blockSelect = (ms: MBlock[]) => tr.setSelection(BlockSelection.create(tr.doc, ms.map(m => written.get(m)!)));
    const wasBlocks = !(state.selection instanceof TextSelection);
    if (target.type === 'equation' && select !== 'keep') {
      const last = written.get(results[results.length - 1])!;
      tr.setSelection(new NoCaretSelection(tr.doc.resolve(last + tr.doc.nodeAt(last)!.nodeSize))); // T-10, T-14
    } else if (select === 'block' || (select === 'keep' && wasBlocks)) blockSelect(results);
    else if (target.type === 'callout' && select === 'caret') blockSelect(inner); // T-14: inner text block selected
    else if (!tracker.restore(tr, written)) blockSelect(results);
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** ⌘⌥0~8: 0 text, 1–3 heading, 4 to-do, 5 bullet, 6 number, 7 toggle (open), 8 code (txt). Never creates a block. K-1, K-2, KB16 */
const SHORTCUT_TARGETS: Record<number, TurnTarget> = {
  0: { type: 'paragraph' }, 1: { type: 'heading', level: 1 }, 2: { type: 'heading', level: 2 }, 3: { type: 'heading', level: 3 },
  4: { type: 'todo' }, 5: { type: 'bulleted' }, 6: { type: 'numbered' }, 7: { type: 'toggle' }, 8: { type: 'code_block', language: 'txt' },
};
export function turnIntoForShortcut(digit: number): Command {
  const target = SHORTCUT_TARGETS[digit];
  return target ? turnInto(target, { select: 'keep' }) : () => false;
}

/** Turn into N columns: the block goes to column 1, every other column gets an empty text block; caret at column 1. T-12, T-14 */
export function turnIntoColumns(count: number): Command {
  return (state, dispatch) => {
    const ref = targetContainers(state)[0];
    if (!ref || count < 2 || count > 5 || typeOf(ref) === 'column' || typeOf(ref) === 'column_list') return false;
    if (!dispatch) return true;
    const { schema } = state;
    const tr = state.tr;
    const scope = openScope(state.doc, [ref.pos]);
    const m = mblockOf(scope, ref);
    const list = newMBlock(schema.nodes.column_list.create());
    insertAfter(m, list);
    detach(m);
    const columns = [newMBlock(schema.nodes.column.create(), [m])];
    for (let i = 1; i < count; i++) columns.push(newMBlock(schema.nodes.column.create(), [newMBlock(schema.nodes.paragraph.create())]));
    setChildren(list, columns);
    const written = commitScope(tr, scope);
    if (m.content.isTextblock) tr.setSelection(TextSelection.create(tr.doc, written.get(m)! + 2));
    else tr.setSelection(BlockSelection.create(tr.doc, [written.get(list)!]));
    dispatch(tr.scrollIntoView());
    return true;
  };
}

