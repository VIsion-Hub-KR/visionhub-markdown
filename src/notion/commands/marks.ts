import { toggleMark } from '@milkdown/kit/prose/commands';
import type { Command, EditorState } from '@milkdown/kit/prose/state';

// Inline formats for keys and the selection toolbar. REA §4-4, 부록6C §3 (⌘B ⌘I ⌘U ⌘⇧S ⌘⇧X ⌘E). Code blocks take no marks.

export type InlineMarkName = 'bold' | 'italic' | 'underline' | 'strike' | 'code';

/** Toggle a format on the selection; with a caret it applies to the next typed text. 부록6C §3 */
export function toggleInlineMark(name: InlineMarkName): Command {
  return (state, dispatch) => toggleMark(state.schema.marks[name])(state, dispatch);
}
export const toggleBold = toggleInlineMark('bold');
export const toggleItalic = toggleInlineMark('italic');
export const toggleUnderline = toggleInlineMark('underline');
export const toggleStrike = toggleInlineMark('strike');
export const toggleInlineCode = toggleInlineMark('code');

/** Text color or background ("red" / "red_bg"); null removes it. One color mark per text run. REA §6, 부록2 §4-3 */
export function setTextColor(value: string | null): Command {
  return (state, dispatch) => {
    const type = state.schema.marks.color;
    const { selection } = state;
    if (selection.$from.parent.type.spec.code && selection.$from.sameParent(selection.$to)) return false;
    const tr = state.tr;
    if (selection.empty) {
      if (value) tr.addStoredMark(type.create({ value }));
      else tr.removeStoredMark(type);
    } else {
      for (const { $from, $to } of selection.ranges) {
        if (value) tr.addMark($from.pos, $to.pos, type.create({ value }));
        else tr.removeMark($from.pos, $to.pos, type);
      }
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** The link run around the caret (same href, contiguous). */
export function linkRange(state: EditorState): { from: number; to: number; href: string } | null {
  const { $from } = state.selection;
  const parent = $from.parent, start = $from.start(), type = state.schema.marks.link;
  if (!parent.inlineContent) return null;
  const runs: Array<{ from: number; to: number; href: string | null }> = [];
  parent.forEach((node, offset) => {
    const href = type.isInSet(node.marks)?.attrs.href ?? null;
    const last = runs[runs.length - 1];
    if (last && last.href === href && href !== null) last.to = start + offset + node.nodeSize;
    else runs.push({ from: start + offset, to: start + offset + node.nodeSize, href });
  });
  const at = $from.pos;
  const hit = runs.find(run => run.href !== null && run.from <= at && at <= run.to && (run.from < at || at < run.to));
  return hit ? { from: hit.from, to: hit.to, href: hit.href! } : null;
}

/** Set (or with null/empty remove) a link on the selection; with a caret inside a link, edits that whole link. 부록6C 링크 */
export function setLink(href: string | null): Command {
  return (state, dispatch) => {
    const type = state.schema.marks.link;
    let { from, to } = state.selection;
    if (state.selection.empty) {
      const range = linkRange(state);
      if (!range) return false;
      ({ from, to } = range);
    }
    if (state.selection.$from.parent.type.spec.code && state.selection.$from.sameParent(state.selection.$to)) return false;
    const tr = state.tr.removeMark(from, to, type);
    if (href) tr.addMark(from, to, type.create({ href }));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}
