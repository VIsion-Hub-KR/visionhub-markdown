import { describe, expect, it } from 'vitest';
import type { EditorState } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { md, stateOf } from './_testkit';
import { cellArrow } from './table';

// ↓ / ↑ in a cell (부록6D D1-07). jsdom has no layout, so the view only answers endOfTextblock.
const viewAt = (edge: boolean) => ({ endOfTextblock: () => edge }) as unknown as EditorView;

function arrow(state: EditorState, dir: 1 | -1, edge = true) {
  let next = state;
  const handled = cellArrow(dir)(state, tr => { next = state.apply(tr); }, viewAt(edge));
  return { handled, md: md(next) };
}

const doc = (rows: string[]) => `before\n\n| A | B |\n| --- | --- |\n${rows.map(row => `| ${row} |`).join('\n')}\n\nafter`;

describe('cellArrow — ↓/↑ between table cells (부록6D D1-07)', () => {
  it('↓ goes to the cell below in the same column and keeps the character offset (D 나 1번째 → D 마 1번째)', () => {
    const result = arrow(stateOf(doc(['D 가 | D‸ 나', 'D 라 | D 마'])), 1);
    expect(result.handled).toBe(true);
    expect(result.md).toContain('| D 라 | D‸ 마 |');
    expect(result.md).not.toContain('D‸ 나');
  });

  it('↑ goes to the cell above in the same column', () => {
    expect(arrow(stateOf(doc(['D 가 | D 나', 'D‸ 라 | D 마'])), -1).md).toContain('| D‸ 가 | D 나 |');
  });

  it('↓ on the last row leaves the table to the next block; ↑ on the first row goes to the block before (inference)', () => {
    expect(arrow(stateOf(doc(['D 가 | D 나', 'D 라 | D‸ 마'])), 1).md).toContain('‸after');
    expect(arrow(stateOf(doc(['D 가 | D 나', 'D 라 | D 마']).replace('| A |', '| A‸ |')), -1).md).toContain('before‸');
  });

  it('keeps the offset only up to the target cell length', () => {
    expect(arrow(stateOf(doc(['D 가 | D 나‸', 'D 라 | x'])), 1).md).toContain('| D 라 | x‸ |');
  });

  it('leaves a multi-line cell to the default motion until the caret is on its edge line', () => {
    expect(arrow(stateOf(doc(['D 가 | D‸ 나', 'D 라 | D 마'])), 1, false).handled).toBe(false);
  });
});
