import { Plugin, PluginKey, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { isBlock, newBlockId } from '../schema';
import { editorFocused } from './placeholder';

// View-only attributes that schema toDOM does not set (설계 §4): `data-focused` on the equation / table cell
// holding the caret (`data-depth` is set by the block node view). Plus session block ids: every container gets a
// unique non-empty `id` (not saved to Markdown, 설계 §3).

/** Equation content or table cell that holds the selection of the focused editor, as [from, to] of that node. */
export function focusedNode(state: EditorState): [number, number] | null {
  if (!editorFocused(state)) return null; // the start caret of an unfocused editor is not editing
  const { $from, $to } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d), name = node.type.name;
    if (name !== 'equation' && name !== 'table_cell') continue;
    if ($to.pos > $from.end(d)) return null;
    return [$from.before(d), $from.after(d)];
  }
  return null;
}

export function blockAttrsPlugin(): Plugin {
  let cache: { state: EditorState; set: DecorationSet } | null = null;
  return new Plugin({
    key: new PluginKey('notionBlockAttrs'),
    props: {
      decorations(state) {
        const focus = focusedNode(state);
        if (!focus) return null;
        if (cache?.state.doc !== state.doc || cache.state.selection !== state.selection) cache = { state, set: DecorationSet.create(state.doc, [Decoration.node(focus[0], focus[1], { 'data-focused': 'true' }, { focused: true })]) };
        return cache.set;
      },
    },
  });
}

/** Set a fresh id on containers whose id is empty or repeats an earlier one (first occurrence keeps it). */
export function assignBlockIds(tr: Transaction): Transaction {
  const seen = new Set<string>();
  tr.doc.descendants((node, pos) => {
    if (!isBlock(node)) return true;
    const id = node.attrs.id as string;
    if (!id || seen.has(id)) {
      const fresh = newBlockId();
      tr.setNodeAttribute(pos, 'id', fresh);
      seen.add(fresh);
    } else seen.add(id);
    return true;
  });
  return tr;
}

export function blockIdPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('notionBlockIds'),
    appendTransaction(transactions, _old, state) {
      if (!transactions.some(tr => tr.docChanged)) return null;
      const tr = assignBlockIds(state.tr);
      return tr.docChanged ? tr : null; // grouped into the same undo step as the change
    },
  });
}
