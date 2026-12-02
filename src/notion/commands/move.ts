import type { Node as PMNode } from '@milkdown/kit/prose/model';
import type { Command } from '@milkdown/kit/prose/state';
import { canContainChild, childBlocks, contentOf } from '../schema';
import { restoreAfterMove } from './indent';
import { selectedSiblingRun } from './selection';
import {
  childRefs, childrenHidden, commitScope, detach, indexIn, insertAfter, insertAt, isToggleLike, mblockOf, nextSibling, openScope,
  parentBlock, prevSibling, SelectionTracker, typeOf, type BlockRef,
} from './structure';

// ⌘⇧↑ / ⌘⇧↓: move the block(s) one slot in document order. Entering containers (quote, list items, callout, open
// toggles, columns, any block with visible children) and leaving them at their edge each count as one slot.
// 검수3 D14: ↓ 문단 → 인용 첫 자식 → 인용 둘째 → 인용 밖 → 목록1 자식 → 목록1 밖 → 목록2 첫 자식 → 하위 목록 자식. ↑ 역순 + 위 열 안.

const ENTERABLE = new Set(['bulleted', 'numbered', 'todo', 'quote', 'callout', 'column_list']);

function enterable(block: PMNode): boolean {
  if (childrenHidden(block)) return false; // closed toggles are hopped over (inference)
  if (childBlocks(block).length) return true;
  const content = contentOf(block);
  return ENTERABLE.has(content.type.name) || isToggleLike(content);
}

export function moveBlocks(dir: 1 | -1): Command {
  return (state, dispatch) => {
    const run = selectedSiblingRun(state);
    if (!run) return false;
    if (run.some(ref => typeOf(ref) === 'column')) return true;
    const { doc } = state;
    const neighbor = dir > 0 ? nextSibling(doc, run[run.length - 1]) : prevSibling(doc, run[0]);
    const parent = parentBlock(doc, run[0]);
    if (!neighbor && !parent) return true; // page start / end
    if (!dispatch) return true;
    let host: BlockRef | null = null;
    if (neighbor && enterable(neighbor.node)) {
      host = neighbor;
      if (typeOf(neighbor) === 'column_list') { const columns = childRefs(neighbor); host = columns[dir > 0 ? 0 : columns.length - 1] ?? null; }
      if (host && !run.every(ref => canContainChild(host!.node, ref.node))) host = null;
    }
    // Leaving a column goes to the next/previous column; leaving the last/first column leaves the column list.
    const parentIsColumn = !neighbor && typeOf(parent!) === 'column';
    const list = parentIsColumn ? parentBlock(doc, parent!) : null;
    const sideColumn = list ? (dir > 0 ? nextSibling(doc, parent!) : prevSibling(doc, parent!)) : null;
    const scopeAt = neighbor ? [neighbor.pos, ...run.map(ref => ref.pos)] : [(list ?? parent)!.pos];
    const tr = state.tr;
    const scope = openScope(doc, scopeAt);
    const tracker = new SelectionTracker(tr, scope);
    const moved = run.map(ref => mblockOf(scope, ref));
    moved.forEach(detach);
    if (neighbor) {
      const n = mblockOf(scope, neighbor);
      if (host) { const h = mblockOf(scope, host); insertAt(h, dir > 0 ? 0 : h.children.length, ...moved); }
      else if (dir > 0) insertAfter(n, ...moved);
      else insertAt(n.parent!, indexIn(n), ...moved);
    } else if (sideColumn) {
      const column = mblockOf(scope, sideColumn);
      insertAt(column, dir > 0 ? 0 : column.children.length, ...moved);
    } else {
      const outer = mblockOf(scope, (list ?? parent)!);
      if (dir > 0) insertAfter(outer, ...moved);
      else insertAt(outer.parent!, indexIn(outer), ...moved);
    }
    const positions = commitScope(tr, scope);
    restoreAfterMove(state, tr, moved, positions, tracker);
    dispatch(tr.scrollIntoView());
    return true;
  };
}

export const moveBlockUp = moveBlocks(-1);
export const moveBlockDown = moveBlocks(1);
