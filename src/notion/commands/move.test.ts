import { describe, expect, it } from 'vitest';
import { blockSelect, md, press, run, selected, stateOf } from './_testkit';
import { moveBlockDown, moveBlockUp } from './move';

// 검수3 D14 (REA §9-2 키보드로 옮기기): one slot per press in document order; enters quotes, lists and columns.
const QUOTE = '<quote>\n인용\n\n자식\n</quote>';
const DOWN_STEPS = [
  `${QUOTE}\n\n- 목록1\n- 목록2\n  - 하위`.replace('<quote>\n인용\n\n자식', '<quote>\n인용\n\n문‸단\n\n자식'),
  `${QUOTE}\n\n- 목록1\n- 목록2\n  - 하위`.replace('자식\n</quote>', '자식\n\n문‸단\n</quote>'),
  `${QUOTE}\n\n문‸단\n\n- 목록1\n- 목록2\n  - 하위`,
  `${QUOTE}\n\n- 목록1\n  <p>\n  문‸단\n  </p>\n- 목록2\n  - 하위`,
  `${QUOTE}\n\n- 목록1\n\n문‸단\n\n- 목록2\n  - 하위`,
  `${QUOTE}\n\n- 목록1\n- 목록2\n  <p>\n  문‸단\n  </p>\n\n  - 하위`,
  `${QUOTE}\n\n- 목록1\n- 목록2\n  - 하위\n    <p>\n    문‸단\n    </p>`,
];

describe('⌘⇧↑ / ⌘⇧↓ move (D14)', () => {
  it('D14 ↓: text → quote first child → quote second → out of the quote → list 1 child → out of list 1 → list 2 first child → sub-item child', () => {
    let state = stateOf(`문‸단\n\n${QUOTE}\n\n- 목록1\n- 목록2\n  - 하위`);
    const steps: string[] = [];
    for (let i = 0; i < DOWN_STEPS.length; i++) { state = run(state, moveBlockDown); steps.push(md(state)); }
    expect(steps).toEqual(DOWN_STEPS);
  });
  it('D14 ↑: the exact reverse; the caret stays in the moved block', () => {
    let state = stateOf(DOWN_STEPS[DOWN_STEPS.length - 1]);
    const steps: string[] = [];
    for (let i = 0; i < DOWN_STEPS.length; i++) { state = run(state, moveBlockUp); steps.push(md(state)); }
    expect(steps).toEqual([...DOWN_STEPS.slice(0, -1).reverse(), `문‸단\n\n${QUOTE}\n\n- 목록1\n- 목록2\n  - 하위`]);
  });
  it('D14 ↑ enters a column above (last column, at its end); leaving a column goes to the neighbour column', () => {
    const columns = '<columns>\n<column>\n왼\n</column>\n<column>\n오\n</column>\n</columns>';
    const up = run(stateOf(`${columns}\n\n문‸단`), moveBlockUp);
    expect(md(up)).toBe('<columns>\n<column>\n왼\n</column>\n<column>\n오\n\n문‸단\n</column>\n</columns>');
    const leftward = run(stateOf('<columns>\n<column>\n왼\n</column>\n<column>\n문‸단\n\n오\n</column>\n</columns>'), moveBlockUp);
    expect(md(leftward)).toBe('<columns>\n<column>\n왼\n\n문‸단\n</column>\n<column>\n오\n</column>\n</columns>');
  });
  it('closed toggles are hopped over (inference); open ones are entered', () => {
    expect(md(run(stateOf('문‸단\n\n<toggle>\n토글\n\n안\n</toggle>'), moveBlockDown))).toBe('<toggle>\n토글\n\n안\n</toggle>\n\n문‸단');
    expect(md(run(stateOf('문‸단\n\n<toggle>\n토글\n\n안\n</toggle>', { open: ['토글'] }), moveBlockDown))).toBe('<toggle>\n토글\n\n문‸단\n\n안\n</toggle>');
  });
  it('page edges: nothing moves', () => {
    expect(md(run(stateOf('문‸단\n\n다음'), moveBlockUp))).toBe('문‸단\n\n다음');
    expect(md(run(stateOf('앞\n\n문‸단'), moveBlockDown))).toBe('앞\n\n문‸단');
  });
  it('§9-2 several selected blocks move together and stay selected; a plain block is swapped', () => {
    const next = run(blockSelect(stateOf('가\n\n나\n\n---\n\n다'), '가', '나'), moveBlockDown);
    expect(md(next)).toBe('---\n\n가\n\n나\n\n다');
    expect(selected(next)).toEqual(['가', '나']);
  });
  it('keymap: Mod-Shift-ArrowUp / ArrowDown are bound', () => {
    expect(md(press(stateOf('가\n\n---\n\n나‸'), 'Mod-Shift-ArrowUp'))).toBe('가\n\n나‸\n\n---');
    expect(md(press(stateOf('‸가\n\n---'), 'Mod-Shift-ArrowDown'))).toBe('---\n\n‸가');
  });
});
