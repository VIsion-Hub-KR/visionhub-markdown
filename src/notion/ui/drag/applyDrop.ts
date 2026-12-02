import type { EditorState, Transaction } from '@milkdown/kit/prose/state';
import { copyBlock } from '../../commands/duplicate';
import { BlockSelection } from '../../commands/selection';
import {
  blockAt, commitScope, detach, endOf, indexIn, insertAfter, insertAt, mblockOf, newMBlock, openScope, parentBlock, setChildren, toMBlock,
  topMost, typeOf, type BlockRef, type MBlock,
} from '../../commands/structure';
import { canContainChild } from '../../schema';
import type { DropPlan } from './dropTarget';

// Apply a drop: move (or ⌥-copy) the dragged blocks to the planned place in one transaction. The moved blocks end
// up block-selected (검수3 D11). REA 본문 §9-2, 검수3 D10·D13 (raw t7d_drop).

const isType = (m: MBlock | null | undefined, type: string) => !!m && m.content.type.name === type;

/** Column list ancestors of `ref`, so the scope reaches every list a move may empty. */
function columnListsAround(doc: EditorState['doc'], ref: BlockRef): number[] {
  const out: number[] = [];
  for (let current = parentBlock(doc, ref); current; current = parentBlock(doc, current)) if (typeOf(current) === 'column_list') out.push(current.pos);
  return out;
}

function resetRatio(column: MBlock) {
  const { content } = column;
  if (content.attrs.ratio != null) column.content = content.type.create({ ...content.attrs, ratio: null }, content.content, content.marks);
}

/** A column left without blocks goes away; a list left with one column unwraps into plain blocks (inference). */
function tidyColumn(column: MBlock) {
  const list = column.parent;
  if (!isType(column, 'column') || column.children.length || !list || !isType(list, 'column_list') || !list.parent) return;
  detach(column);
  if (list.children.length === 1) {
    const index = indexIn(list), blocks = list.children[0].children;
    const host = list.parent;
    detach(list);
    insertAt(host, index, ...blocks);
  } else if (!list.children.length) detach(list);
  else list.children.forEach(resetRatio);
}

/**
 * The drop transaction, or null when nothing changes: next to itself, into its own subtree, or a place the schema
 * does not allow (설계 §3 자식 허용 규칙).
 */
export function dropBlocks(state: EditorState, positions: readonly number[], plan: DropPlan, options: { copy?: boolean } = {}): Transaction | null {
  const { doc, schema } = state;
  const refs = topMost(positions.map(pos => blockAt(doc, pos)).filter((ref): ref is BlockRef => !!ref));
  const target = blockAt(doc, plan.target);
  if (!refs.length || !target || refs.some(ref => typeOf(ref) === 'column') || ['column', 'column_list'].includes(typeOf(target)) && plan.mode === 'column') return null;
  const into = plan.mode === 'firstChild' || plan.mode === 'lastChild';
  for (const ref of refs) {
    if (target.pos < ref.pos || target.pos >= endOf(ref)) continue;
    if (target.pos !== ref.pos || into || !options.copy) return null; // own subtree, or a no-op move next to itself
  }
  // Schema: the new parent must take every block; a column never holds another column list (Notion has no nested columns).
  const parent = into ? target : plan.mode === 'column' ? null : parentBlock(doc, target);
  const columnHost = plan.mode === 'column' || (parent && typeOf(parent) === 'column');
  for (const ref of refs) {
    if (parent && !canContainChild(parent.node, ref.node)) return null;
    if (columnHost && typeOf(ref) === 'column_list') return null;
  }

  const tr = state.tr;
  const scope = openScope(doc, [target.pos, ...refs.map(ref => ref.pos), ...refs.flatMap(ref => columnListsAround(doc, ref)), ...columnListsAround(doc, target)]);
  const t = mblockOf(scope, target);
  const sources: MBlock[] = [];
  const moved = refs.map(ref => {
    if (options.copy) return toMBlock(copyBlock(ref.node), null); // ⌥ drag: the original stays (검수3 D13)
    const m = mblockOf(scope, ref);
    sources.push(m.parent!);
    detach(m);
    return m;
  });

  switch (plan.mode) {
    case 'before': insertAt(t.parent!, indexIn(t), ...moved); break;
    case 'after': insertAfter(t, ...moved); break;
    case 'firstChild': insertAt(t, 0, ...moved); break;
    case 'lastChild': insertAt(t, t.children.length, ...moved); break; // a closed toggle stays closed (검수3 D8)
    case 'column': {
      const column = newMBlock(schema.nodes.column.create(), moved);
      if (isType(t.parent, 'column') && isType(t.parent!.parent, 'column_list')) {
        // Beside a block inside a column: a new column right after it, equal widths (inference).
        insertAfter(t.parent!, column);
        t.parent!.parent!.children.forEach(resetRatio);
      } else {
        // <columns>: the target in column 1, the dragged blocks in column 2. 검수3 D10, raw t7d_drop afterColumn
        const list = newMBlock(schema.nodes.column_list.create());
        insertAfter(t, list);
        detach(t);
        setChildren(list, [newMBlock(schema.nodes.column.create(), [t]), column]);
      }
      break;
    }
  }
  for (const source of sources) tidyColumn(source);

  const written = commitScope(tr, scope);
  const selected = moved.map(m => written.get(m)).filter((pos): pos is number => pos !== undefined);
  if (selected.length) tr.setSelection(BlockSelection.create(tr.doc, selected)); // 검수3 D11
  return tr;
}
