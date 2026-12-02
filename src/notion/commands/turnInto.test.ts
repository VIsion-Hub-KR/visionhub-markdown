import { TextSelection, type EditorState } from '@milkdown/kit/prose/state';
import { describe, expect, it } from 'vitest';
import { blockSelect, findBlock, idOf, md, press, run, selected, selectFirst, stateOf } from './_testkit';
import { BlockSelection, NoCaretSelection } from './selection';
import { childRefs, nextSibling, parentBlock } from './structure';
import { turnInto, turnIntoColumns, turnIntoForShortcut, type TurnSelect, type TurnTarget } from './turnInto';

const turn = (markdown: string, target: TurnTarget, select: TurnSelect = 'caret', open: string[] = []) => md(run(stateOf(markdown, { open }), turnInto(target, { select })));

describe('Turn into — text, format, children (추가측정 §3-3)', () => {
  it('T-2 / TI02 → heading keeps text, bold, text color and block color', () => {
    expect(turn('<p color="blue_bg">\n**굵게** <span color="red">빨강</span>‸\n</p>', { type: 'heading', level: 2 }))
      .toBe('<h2 color="blue_bg">\n<b>굵게</b> <span color="red">빨강</span>‸\n</h2>');
  });
  it('T-3 / KB16 → heading: children become the next siblings (grandchildren stay under them)', () => {
    expect(turn('- 부모‸\n  - 자식\n    - 손자\n- 다음', { type: 'heading', level: 1 })).toBe('# 부모‸\n\n- 자식\n  - 손자\n- 다음');
  });
  it('T-4 text / bullet / toggle / quote keep children; a toggle is made open', () => {
    expect(turn('<p>\n부모‸\n\n자식\n</p>', { type: 'bulleted' })).toBe('- 부모‸\n  <p>\n  자식\n  </p>');
    const toggled = run(stateOf('- 부모‸\n  - 자식'), turnInto({ type: 'toggle' }, { select: 'caret' }));
    expect(md(toggled)).toBe('<toggle>\n부모‸\n\n- 자식\n</toggle>');
    expect(toggled.selection.$from.parent.attrs.open).toBe(true);
    expect(turn('<toggle>\n부모‸\n\n자식\n</toggle>', { type: 'quote' })).toBe('<quote>\n부모‸\n\n자식\n</quote>');
    expect(turn('<quote>\n부모‸\n\n자식\n</quote>', { type: 'paragraph' })).toBe('<p>\n부모‸\n\n자식\n</p>');
  });
  it('T-4a / TI06 / TI07 → numbered, to-do (unchecked)', () => {
    expect(turn('가‸', { type: 'numbered' })).toBe('1. 가‸');
    expect(turn('- 가‸', { type: 'todo' })).toBe('- [ ] 가‸');
    expect(turn('- [x] 가‸', { type: 'todo' })).toBe('- [x] 가‸');
  });
  it('T-5 → code: children promoted, plain text (bold, colors dropped), language txt', () => {
    expect(turn('<p color="red">\n**굵**게‸\n\n자식\n</p>', { type: 'code_block' })).toBe('```txt\n굵게‸\n```\n\n자식');
  });
  it('T-5 code → text: newlines become line breaks', () => {
    expect(turn('```js\na‸\nb\n```', { type: 'paragraph' })).toBe('a‸<br />b');
  });
  it('T-10 → equation: the text becomes TeX, formatting dropped', () => {
    expect(turn('**x**^2‸', { type: 'equation' }, 'block')).toBe('$$\nx^2\n$$');
  });
});

describe('Turn into — child matrix (추가측정 §3-3 "자식 있는 블록 전환 행렬", TI17, V2 #6)', () => {
  type Shape = 'keep' | 'keep-open' | 'promote' | 'wrap' | 'wrap-closed';
  const shapeOf = (state: EditorState): Shape => {
    const original = findBlock(state.doc, '원본');
    const parent = parentBlock(state.doc, original);
    const kids = childRefs(original).map(ref => ref.node.firstChild!.textContent);
    const content = original.node.firstChild!;
    if (parent && parent.node.firstChild!.type.name === 'callout') return content.attrs.open === false ? 'wrap-closed' : 'wrap';
    if (kids.includes('자식')) return content.type.name === 'toggle' ? (content.attrs.open ? 'keep-open' : 'keep') : 'keep';
    const next = nextSibling(state.doc, original);
    expect(next?.node.firstChild!.textContent).toBe('자식');
    return 'promote';
  };
  const sources: Record<string, string> = {
    paragraph: '<p>\n원본‸\n\n자식\n</p>',
    bulleted: '- 원본‸\n  - 자식',
    toggle: '<toggle>\n원본‸\n\n자식\n</toggle>',
    quote: '<quote>\n원본‸\n\n자식\n</quote>',
  };
  const targets: Record<string, TurnTarget> = {
    paragraph: { type: 'paragraph' }, heading: { type: 'heading', level: 2 }, bulleted: { type: 'bulleted' }, toggle: { type: 'toggle' },
    quote: { type: 'quote' }, callout: { type: 'callout' }, code: { type: 'code_block' },
  };
  // Rows = source, columns = target, exactly as the REA table (— = same kind, skipped).
  const matrix: Record<string, Partial<Record<string, Shape>>> = {
    paragraph: { heading: 'promote', bulleted: 'keep', toggle: 'keep-open', quote: 'keep', callout: 'wrap', code: 'promote' },
    bulleted: { paragraph: 'keep', heading: 'promote', toggle: 'keep-open', quote: 'keep', callout: 'wrap', code: 'promote' },
    toggle: { paragraph: 'keep', heading: 'promote', bulleted: 'keep', quote: 'keep', callout: 'wrap-closed', code: 'promote' },
    quote: { paragraph: 'keep', heading: 'promote', bulleted: 'keep', toggle: 'keep-open', callout: 'wrap', code: 'promote' },
  };
  for (const [source, row] of Object.entries(matrix)) {
    for (const [target, shape] of Object.entries(row)) {
      it(`TI17 ${source} → ${target}: ${shape}`, () => {
        expect(shapeOf(run(stateOf(sources[source]), turnInto(targets[target])))).toBe(shape);
      });
    }
  }
  const CALLOUT = '<callout icon="💡" color="gray_bg">\n<p>\n원본\n\n자식\n</p>\n\n둘째\n</callout>';
  const unwrapped: Record<string, [string, Shape]> = {
    paragraph: ['paragraph', 'keep'], heading: ['heading', 'promote'], bulleted: ['bulleted', 'keep'], toggle: ['toggle', 'keep-open'],
    quote: ['quote', 'keep'], code: ['code_block', 'promote'],
  };
  for (const [target, [type, shape]] of Object.entries(unwrapped)) {
    it(`TI17 callout → ${target}: unwrapped, every line becomes ${type} (line children: ${shape})`, () => {
      const next = run(selectFirst(stateOf(CALLOUT)), turnInto(targets[target]));
      const kinds: string[] = [];
      next.doc.forEach(block => kinds.push(block.firstChild!.type.name));
      const lines = type === 'code_block' || type === 'heading' ? [type, 'paragraph', type] : [type, type];
      expect(kinds).toEqual(lines);
      expect(shapeOf(next)).toBe(shape);
      expect(selected(next).length).toBe(2);
    });
  }
});

describe('Turn into — callout (T-6~T-8)', () => {
  it('T-6 / TI11 → callout wraps the whole block (same id, block color, children); callout gets the default icon', () => {
    const state = stateOf('<p color="red_bg">\n글‸\n\n자식\n</p>');
    const id = idOf(state, '글');
    const next = run(state, turnInto({ type: 'callout', icon: '💡' }));
    expect(md(next)).toBe('<callout icon="💡">\n<p color="red_bg">\n글\n\n자식\n</p>\n</callout>');
    expect(idOf(next, '글')).toBe(id);
    expect(selected(next)).toEqual(['callout']); // T-13
  });
  it('V2 #6 quote → callout: the quote goes inside, closed toggle stays closed', () => {
    expect(turn('<quote>\n인용‸\n\n자식\n</quote>', { type: 'callout', icon: '🔥' }, 'block')).toBe('<callout icon="🔥">\n<quote>\n인용\n\n자식\n</quote>\n</callout>');
    const next = run(stateOf('<toggle>\n토글‸\n\n안\n</toggle>'), turnInto({ type: 'callout' }));
    expect(findBlock(next.doc, '토글').node.firstChild!.attrs.open).toBe(false);
  });
  it('T-7 / TI17 callout → bullets: every direct line converts; line children keep their kind; icon and color dropped', () => {
    const next = run(selectFirst(stateOf('<callout icon="💡" color="gray_bg">\n첫\n\n<p>\n둘\n\n손\n</p>\n</callout>')), turnInto({ type: 'bulleted' }));
    expect(md(next)).toBe('- 첫\n- 둘\n  <p>\n  손\n  </p>');
    expect(selected(next)).toEqual(['첫', '둘']); // T-13: every resulting block
  });
  it('T-7 callout → heading 2: every line becomes a heading, line children are promoted', () => {
    const next = run(selectFirst(stateOf('<callout icon="💡">\n첫\n\n<p>\n둘\n\n손\n</p>\n</callout>')), turnInto({ type: 'heading', level: 2 }));
    expect(md(next)).toBe('## 첫\n\n## 둘\n\n손');
  });
  it('T-8 / TI16 callout → quote: list lines become quotes too', () => {
    const next = run(selectFirst(stateOf('<callout icon="💡">\n첫\n\n- 목록\n</callout>')), turnInto({ type: 'quote' }));
    expect(md(next)).toBe('> 첫\n\n> 목록');
  });
});

describe('Turn into — toggle heading absorption (T-9, V2 #7-ii)', () => {
  it('T-9 heading 1 → toggle heading 2 absorbs later siblings until a heading of level ≤ 2', () => {
    const next = run(stateOf('# 제목‸\n\n가\n\n### 작은 제목\n\n나\n\n## 소제목\n\n다'), turnInto({ type: 'heading', level: 2, toggle: true }, { select: 'caret' }));
    expect(md(next)).toBe('<toggle heading="h2">\n제목‸\n\n가\n\n### 작은 제목\n\n나\n</toggle>\n\n## 소제목\n\n다');
    expect(next.selection.$from.parent.attrs.open).toBe(true);
  });
  it('T-9 heading 2 → toggle heading 1 stops at the next heading 1', () => {
    expect(turn('## 제목‸\n\n가\n\n## 같은\n\n# 큰 제목', { type: 'heading', level: 1, toggle: true }))
      .toBe('<toggle heading="h1">\n제목‸\n\n가\n\n## 같은\n</toggle>\n\n# 큰 제목');
  });
  it('M16 absorption stops at a divider (검수3 M16: two text blocks absorbed, divider and later blocks stay)', () => {
    expect(turn('# 제목‸\n\n흡수1\n\n흡수2\n\n---\n\n## 끝', { type: 'heading', level: 1, toggle: true }))
      .toBe('<toggle heading="h1">\n제목‸\n\n흡수1\n\n흡수2\n</toggle>\n\n---\n\n## 끝');
  });
  it('T-9 only a heading 1–3 source absorbs: a heading 4 source does not', () => {
    expect(turn('#### 제목‸\n\n가', { type: 'heading', level: 4, toggle: true })).toBe('<toggle heading="h4">\n제목‸\n</toggle>\n\n가');
    expect(turn('#### 제목‸\n\n가', { type: 'heading', level: 2, toggle: true })).toBe('<toggle heading="h2">\n제목‸\n</toggle>\n\n가');
    expect(turn('### 제목‸\n\n가', { type: 'heading', level: 3, toggle: true })).toBe('<toggle heading="h3">\n제목‸\n\n가\n</toggle>');
  });
  it('V2 #7-ii a text or bullet source never absorbs', () => {
    expect(turn('글‸\n\n가', { type: 'heading', level: 2, toggle: true })).toBe('<toggle heading="h2">\n글‸\n</toggle>\n\n가');
    expect(turn('- 글‸\n\n가', { type: 'heading', level: 2, toggle: true })).toBe('<toggle heading="h2">\n글‸\n</toggle>\n\n가');
  });
});

describe('Turn into — selection after (T-13, T-14) and columns (T-12)', () => {
  it('T-13 block menu path: no caret, the result is block-selected', () => {
    const next = run(stateOf('가‸나'), turnInto({ type: 'heading', level: 1 }));
    expect(next.selection).toBeInstanceOf(BlockSelection);
    expect(selected(next)).toEqual(['가나']);
  });
  it('T-10 / T-14 → equation: no caret and no selection on both menu paths (hidden NoCaretSelection after the equation)', () => {
    for (const select of ['block', 'caret'] as const) {
      const next = run(stateOf('앞\n\n**x**^2‸\n\n뒤'), turnInto({ type: 'equation' }, { select }));
      expect(next.selection, select).toBeInstanceOf(NoCaretSelection);
      expect(next.selection.visible).toBe(false);
      expect(selected(next)).toEqual([]);
      const equation = findBlock(next.doc, 'x^2');
      expect(next.selection.head).toBe(equation.pos + equation.node.nodeSize);
    }
    const blocks = run(blockSelect(stateOf('가\n\n나'), '가', '나'), turnInto({ type: 'equation' }));
    expect(blocks.selection.head).toBe(blocks.doc.content.size); // after the last result
  });
  it('T-10 no caret: typing and editing keys do nothing, arrows go to ProseMirror, ⌘Z undoes the turn, ⌘A selects all', () => {
    const state = run(stateOf('앞\n\n가‸\n\n뒤'), turnInto({ type: 'equation' }, { select: 'block' }));
    for (const key of ['Enter', 'Backspace', 'Delete', 'Tab', 'Shift-Tab', 'Escape', 'x', 'Mod-d', 'Mod-Enter']) {
      const after = press(state, key);
      expect(after.handled, key).toBe(key.startsWith('Mod-') ? false : true);
      expect(after.doc.eq(state.doc) && after.selection.eq(state.selection), key).toBe(true);
    }
    const view = { state } as never;
    expect(state.plugins.some(plugin => plugin.props.handleTextInput?.call(plugin, view, 1, 1, 'x', () => state.tr))).toBe(true);
    for (const key of ['ArrowDown', 'ArrowLeft', 'Shift']) expect(press(state, key).handled, key).toBe(false);
    expect(md(press(state, 'Mod-z'))).toBe('앞\n\n가‸\n\n뒤');
    expect(md(press(state, 'Mod-z', 'Mod-Shift-z'))).toBe('앞\n\n$$\n가\n$$\n\n뒤');
    expect(press(state, 'Mod-z', 'Mod-Shift-z').selection).toBeInstanceOf(NoCaretSelection); // redo: still no caret
    expect(selected(press(state, 'Mod-a'))).toEqual(['앞', '가', '뒤']);
  });
  it('T-14 "/ · 전환" path: caret stays in text blocks; callout → inner block selected', () => {
    expect(turn('가나‸', { type: 'quote' }, 'caret')).toBe('> 가나‸');
    const next = run(stateOf('가나‸'), turnInto({ type: 'callout' }, { select: 'caret' }));
    expect(selected(next)).toEqual(['가나']);
  });
  it('T-12 / T-14 → 3 columns: block in column 1, an empty text block in every other column, caret at column 1 start', () => {
    const next = run(stateOf('가나‸'), turnIntoColumns(3));
    expect(md(next)).toBe('<columns>\n<column>\n‸가나\n</column>\n<column>\n<p />\n</column>\n<column>\n<p />\n</column>\n</columns>');
  });
  it('atoms (divider) are not converted', () => {
    const next = run(selectFirst(stateOf('---')), turnInto({ type: 'paragraph' }));
    expect(next.handled).toBe(false);
  });
});

describe('⌘⌥0~8 (K-1~K-3, KB16)', () => {
  it('K-1 digits map to text, heading 1–3, to-do, bullet, number, toggle (open), code (txt); the same block every time', () => {
    let state = stateOf('가‸나');
    const id = idOf(state, '가나');
    const seen: string[] = [];
    for (const digit of [1, 2, 3, 4, 5, 6, 7, 8, 0]) {
      state = press(state, `Mod-Alt-${digit}`);
      seen.push(md(state));
      expect(idOf(state, '가나')).toBe(id);
    }
    expect(seen).toEqual(['# 가‸나', '## 가‸나', '### 가‸나', '- [ ] 가‸나', '- 가‸나', '1. 가‸나', '<toggle>\n가‸나\n</toggle>', '```txt\n가‸나\n```', '가‸나']);
  });
  it('K-1 toggle from ⌘⌥7 is open', () => {
    expect(press(stateOf('가‸'), 'Mod-Alt-7').selection.$from.parent.attrs.open).toBe(true);
  });
  it('K-2 keeps a range selection, a block selection and the depth', () => {
    const range = press(stateOf('- 가\n  - 나‸다‸라'), 'Mod-Alt-6');
    expect(md(range)).toBe('- 가\n  1. 나‸다‸라');
    const blocks = press(blockSelect(stateOf('가\n\n나'), '가', '나'), 'Mod-Alt-1');
    expect(md(blocks)).toBe('# 가\n\n# 나');
    expect(selected(blocks)).toEqual(['가', '나']);
  });
  it('K-2 a bullet with children → heading 1 sends the children to the next siblings', () => {
    expect(md(press(stateOf('- 부모‸\n  - 자식'), 'Mod-Alt-1'))).toBe('# 부모‸\n\n- 자식');
  });
  it('K-3 ⌘⌥9 is not mapped', () => {
    const state = stateOf('가‸');
    expect(press(state, 'Mod-Alt-9').handled).toBe(false);
    expect(turnIntoForShortcut(9)(state)).toBe(false);
  });
  it('K-2 empty block: ⌘⌥2 converts it, no new block', () => {
    const next = press(stateOf('‸'), 'Mod-Alt-2');
    expect(md(next)).toBe('## ‸');
    expect(next.selection).toBeInstanceOf(TextSelection);
    expect(next.doc.childCount).toBe(1);
  });
});
