import type { Node as PMNode } from '@milkdown/kit/prose/model';
import type { Command } from '@milkdown/kit/prose/state';
import { childBlocks, contentOf, createBlock } from '../schema';
import { BlockSelection, targetContainers } from './selection';
import { endOf, freshContent, topMost } from './structure';

// ⌘D and block menu "복제". REA §4-4, 추가측정 K-4~K-7 (BM06, V2 #4)

/** Deep copy with new block ids; color, marks, icon and the closed state come along. K-4 */
export function copyBlock(block: PMNode): PMNode {
  return createBlock(freshContent(contentOf(block)), childBlocks(block).map(copyBlock));
}

/**
 * Copies go right after the original (with its children); several blocks are copied as one group after the last one.
 * A caret on a callout line copies only that line (the line is the caret block). The copies end up block-selected. K-5~K-7
 */
export const duplicateBlocks: Command = (state, dispatch) => {
  const refs = topMost(targetContainers(state));
  if (!refs.length) return false;
  if (!dispatch) return true;
  const copies = refs.map(ref => copyBlock(ref.node));
  const at = endOf(refs[refs.length - 1]);
  const tr = state.tr.insert(at, copies);
  const positions: number[] = [];
  let pos = at;
  for (const copy of copies) { positions.push(pos); pos += copy.nodeSize; }
  tr.setSelection(BlockSelection.create(tr.doc, positions));
  dispatch(tr.scrollIntoView());
  return true;
};
