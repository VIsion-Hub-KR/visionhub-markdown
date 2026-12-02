import { describe, expect, it } from 'vitest';
import { blockSelect, idOf, md, press, run, selected, stateOf } from './_testkit';
import { outline } from '../markdown/outline';
import { bulletFormats, numberLabels } from '../editor/numbering';
import { softBreak, splitBlock } from './split';

const enter = (markdown: string, open: string[] = []) => md(run(stateOf(markdown, { open }), splitBlock));
const shiftEnter = (markdown: string) => md(run(stateOf(markdown), softBreak));

describe('Enter — text, headings, lists (추가측정 §3-6)', () => {
  it('KX01 text end: new text block below, caret there', () => {
    expect(enter('가나‸\n\n다음')).toBe('가나\n\n‸\n\n다음');
  });
  it('L-1 / KX01 block end with children: the new block takes all children', () => {
    expect(enter('<p>\n부모‸\n\n자식1\n\n자식2\n</p>')).toBe('부모\n\n<p>\n‸\n\n자식1\n\n자식2\n</p>');
    expect(enter('- 글머리‸\n  - 자식')).toBe('- 글머리\n- ‸\n  - 자식');
  });
  it('L-2 / V2 #8 middle with children: the children follow the second half', () => {
    expect(enter('<p>\n앞‸뒤\n\n자식\n</p>')).toBe('앞\n\n<p>\n‸뒤\n\n자식\n</p>');
  });
  it('L-3 / KX01 offset 0: empty text above, children and caret stay', () => {
    expect(enter('<p>\n‸글\n\n자식\n</p>')).toBe('<p />\n\n<p>\n‸글\n\n자식\n</p>');
  });
  it('KX10 / L-4 heading middle → second half is text; end → text; start → text above', () => {
    expect(enter('## 제목‸둘째')).toBe('## 제목\n\n‸둘째');
    expect(enter('# 제목‸')).toBe('# 제목\n\n‸');
    expect(enter('# ‸제목')).toBe('<p />\n\n# ‸제목');
  });
  it('KX10 / L-3 quote start: empty text above the quote, quote unchanged', () => {
    expect(enter('> ‸인용')).toBe('<p />\n\n> ‸인용');
  });
  it('KX18 / L-5 list middle keeps the kind; a checked to-do gives an unchecked second half', () => {
    expect(enter('- [x] 할‸일')).toBe('- [x] 할\n- [ ] ‸일');
    expect(enter('1. 하나‸둘\n2. 셋')).toBe('1. 하나\n2. ‸둘\n3. 셋');
    expect(enter('- 가‸나')).toBe('- 가\n- ‸나');
  });
  it('K14 to-do end: new unchecked to-do', () => {
    expect(enter('- [x] 할 일‸')).toBe('- [x] 할 일\n- [ ] ‸');
  });
  it('L-1 colored list middle keeps the block color on the second half; the end gives an uncolored block (inference)', () => {
    expect(enter('<ul>\n<li color="red">\n가‸나\n</li>\n</ul>')).toBe('<ul>\n<li color="red">\n가\n</li>\n</ul>\n<ul>\n<li color="red">\n‸나\n</li>\n</ul>');
    expect(enter('<p color="blue_bg">\n가‸\n</p>')).toBe('<p color="blue_bg">\n가\n</p>\n\n‸');
  });
});

// Enter at offset 0 of a non-empty list item: an empty item of the same type above; the caret stays at offset 0 of the
// original, which keeps its children. [측정 2026-12-02 메인 세션 M1, Notion 웹]
describe('L-3 list (Notion 2026-12-02 M1)', () => {
  const caret = (state: ReturnType<typeof stateOf>) => [state.selection.$from.parent.type.name, state.selection.$from.parent.textContent, state.selection.$from.parentOffset];
  it('bulleted: empty bulleted item above, caret at offset 0 of the original', () => {
    const next = press(stateOf('- ‸글머리\n- 다음'), 'Enter');
    expect(outline(next.doc)).toBe('bulleted ""\nbulleted "글머리"\nbulleted "다음"');
    expect(caret(next)).toEqual(['bulleted', '글머리', 0]);
  });
  it('numbered: empty numbered item above, caret at offset 0 of the original', () => {
    const next = press(stateOf('1. ‸하나\n2. 둘'), 'Enter');
    expect(outline(next.doc)).toBe('numbered ""\nnumbered "하나"\nnumbered "둘"');
    expect(caret(next)).toEqual(['numbered', '하나', 0]);
  });
  it('to-do: empty to-do item above, caret at offset 0 of the original', () => {
    const next = press(stateOf('- [ ] ‸할 일'), 'Enter');
    expect(outline(next.doc)).toBe('todo ""\ntodo "할 일"');
    expect(caret(next)).toEqual(['todo', '할 일', 0]);
  });
  it('bulleted with a child: the original keeps its child', () => {
    const next = press(stateOf('- ‸부모\n  - 자식'), 'Enter');
    expect(outline(next.doc)).toBe('bulleted ""\nbulleted "부모"\n  bulleted "자식"');
    expect(caret(next)).toEqual(['bulleted', '부모', 0]);
  });
});

// Enter at the end of the formatted first item: the new item has no format key and shows the run's format; later items
// renumber. [측정 2026-12-02 메인 세션 M3 rule 5]
describe('Enter after a formatted first item (Notion 2026-12-02 M3)', () => {
  const formats = (state: ReturnType<typeof stateOf>) => { const out: unknown[] = []; state.doc.forEach(block => out.push(block.firstChild!.attrs.format)); return out; };
  it('numbered: new item format null, labels a. b. c.', () => {
    const next = run(stateOf('<ol type="a">\n<li>\n하나‸\n</li>\n</ol>\n2. 둘'), splitBlock);
    expect(formats(next)).toEqual(['a', null, null]);
    expect([...numberLabels(next.doc).values()]).toEqual(['a.', 'b.', 'c.']);
    expect(md(next)).toBe('<ol type="a">\n<li>\n하나\n</li>\n</ol>\n2. ‸\n3. 둘');
  });
  it('bulleted: new item format null, the run still shows ▪', () => {
    const start = stateOf('- 하나‸\n- 둘');
    const next = run(start.apply(start.tr.setNodeAttribute(1, 'format', 'square')), splitBlock);
    expect(formats(next)).toEqual(['square', null, null]);
    expect([...bulletFormats(next.doc).values()]).toEqual(['square', 'square', 'square']);
  });
  it('a middle split gives a second half without a format key too', () => {
    expect(formats(run(stateOf('<ol type="i">\n<li>\n하‸나\n</li>\n</ol>'), splitBlock))).toEqual(['i', null]);
  });
  // Offset 0 (M1): the empty item above takes the format too; the original keeps its own. [측정 2026-12-02 메인 세션 M5]
  it('offset 0 (M1): numbered → i. ii. iii. (both keep the format)', () => {
    const next = press(stateOf('<ol type="i">\n<li>\n‸하나\n</li>\n</ol>\n2. 둘'), 'Enter');
    expect(formats(next)).toEqual(['i', 'i', null]);
    expect([...numberLabels(next.doc).values()]).toEqual(['i.', 'ii.', 'iii.']);
  });
  it('offset 0 (M1): bulleted → the empty item above is ▪ too', () => {
    const start = stateOf('- ‸하나\n- 둘');
    const next = press(start.apply(start.tr.setNodeAttribute(1, 'format', 'square')), 'Enter');
    expect(formats(next)).toEqual(['square', 'square', null]);
    expect([...bulletFormats(next.doc).values()]).toEqual(['square', 'square', 'square']);
  });
});

describe('Enter — empty list items (KX21, L-9)', () => {
  it('KX21 top level → text in place', () => {
    expect(enter('- 가\n- ‸')).toBe('- 가\n\n‸');
  });
  it('KX21 last child → one level out, same kind, right after the parent', () => {
    const state = stateOf('- 가\n  - 나\n  - ‸\n- 다');
    const next = run(state, splitBlock);
    expect(md(next)).toBe('- 가\n  - 나\n- ‸\n- 다');
  });
  it('KX21 followed by siblings → text at that depth', () => {
    expect(enter('- 가\n  - ‸\n  - 나')).toBe('- 가\n  <p>\n  ‸\n  </p>\n\n  - 나');
  });
  it('KX21 numbered and to-do behave the same', () => {
    expect(enter('1. 가\n   1. ‸')).toBe('1. 가\n2. ‸');
    expect(enter('- [ ] 가\n  - [ ] ‸')).toBe('- [ ] 가\n- [ ] ‸');
  });
  it('KX21 depth 2: four Enters from a filled item (d2 → d1 → d0 → text)', () => {
    let state = stateOf('- 가\n  - 나\n    - 다‸');
    const steps: string[] = [];
    for (let i = 0; i < 4; i++) { state = run(state, splitBlock); steps.push(md(state)); }
    expect(steps).toEqual([
      '- 가\n  - 나\n    - 다\n    - ‸',
      '- 가\n  - 나\n    - 다\n  - ‸',
      '- 가\n  - 나\n    - 다\n- ‸',
      '- 가\n  - 나\n    - 다\n\n‸',
    ]);
  });
});

describe('Enter — toggles (KX34, KX37, L-16~L-18)', () => {
  it('KX34 open toggle end → first child text, before existing children', () => {
    expect(enter('<toggle>\n토글‸\n\n안\n</toggle>', ['토글'])).toBe('<toggle>\n토글\n\n‸\n\n안\n</toggle>');
  });
  it('KX34 open empty toggle → first child too', () => {
    expect(enter('<toggle>\n‸\n</toggle>', [''])).toBe('<toggle>\n<p />\n\n‸\n</toggle>');
  });
  it('KX34 closed toggle end → closed toggle sibling, hidden children skipped', () => {
    const next = run(stateOf('<toggle>\n토글‸\n\n안\n</toggle>'), splitBlock);
    expect(md(next)).toBe('<toggle>\n토글\n\n안\n</toggle>\n\n<toggle>\n‸\n</toggle>');
    expect(next.selection.$from.parent.attrs.open).toBe(false);
  });
  it('KX37 toggle heading: open → first child text; closed → text sibling', () => {
    expect(enter('<toggle heading="h2">\n제목‸\n\n안\n</toggle>', ['제목'])).toBe('<toggle heading="h2">\n제목\n\n‸\n\n안\n</toggle>');
    expect(enter('<toggle heading="h2">\n제목‸\n\n안\n</toggle>')).toBe('<toggle heading="h2">\n제목\n\n안\n</toggle>\n\n‸');
  });
});

describe('Enter — quote (추가측정 §3-2)', () => {
  it('Q-1 / KX40 middle: second half = text sibling taking all children; block color stays on the quote', () => {
    expect(enter('<quote color="red_bg">\n앞‸뒤\n\n자식\n\n- 손\n</quote>')).toBe('<quote color="red_bg">\n앞\n</quote>\n\n<p>\n‸뒤\n\n자식\n\n- 손\n</p>');
  });
  it('Q-2 / KX50 end with children: empty text sibling takes the children', () => {
    expect(enter('<quote>\n인용‸\n\n자식\n</quote>')).toBe('> 인용\n\n<p>\n‸\n\n자식\n</p>');
  });
  it('Q-3 / KX41 start: text above, quote and children unchanged', () => {
    expect(enter('<quote>\n‸인용\n\n자식\n</quote>')).toBe('<p />\n\n<quote>\n‸인용\n\n자식\n</quote>');
  });
  it('K2 empty quote → text', () => {
    expect(enter('> ‸')).toBe('‸');
  });
});

describe('Enter — callout (추가측정 §3-1)', () => {
  it('C-1 / KX52 first line middle: second half right below, inside; the line children follow', () => {
    expect(enter('<callout icon="💡">\n<p>\n첫‸줄\n\n손자\n</p>\n\n둘째\n</callout>')).toBe('<callout icon="💡">\n첫\n\n<p>\n‸줄\n\n손자\n</p>\n\n둘째\n</callout>');
  });
  it('C-2 / KX53 first line start: empty text at the top inside the callout, caret stays', () => {
    expect(enter('<callout icon="💡">\n‸첫 줄\n\n둘째\n</callout>')).toBe('<callout icon="💡">\n<p />\n\n‸첫 줄\n\n둘째\n</callout>');
  });
  it('C-3 / KX61 line end (even the last line): new line inside', () => {
    expect(enter('<callout icon="💡">\n첫\n\n둘째‸\n</callout>')).toBe('<callout icon="💡">\n첫\n\n둘째\n\n‸\n</callout>');
  });
  it('C-4 / KX54 empty last direct line leaves the callout as the same block (id, kind)', () => {
    const state = stateOf('<callout icon="💡">\n첫\n\n- ‸\n</callout>');
    const id = state.selection.$from.node(state.selection.$from.depth - 1).attrs.id;
    const next = run(state, splitBlock);
    expect(md(next)).toBe('<callout icon="💡">\n첫\n</callout>\n\n- ‸');
    expect(next.selection.$from.node(next.selection.$from.depth - 1).attrs.id).toBe(id);
    expect(enter('<callout icon="💡">\n첫\n\n‸\n</callout>')).toBe('<callout icon="💡">\n첫\n</callout>\n\n‸');
  });
  it('C-5 only line: callout keeps zero children', () => {
    expect(enter('<callout icon="💡">\n‸\n</callout>')).toBe('<callout icon="💡"></callout>\n\n‸');
  });
  it('C-6 empty line with a later sibling, or at depth 2: stays inside, one more empty line', () => {
    expect(enter('<callout icon="💡">\n첫\n\n‸\n\n셋째\n</callout>')).toBe('<callout icon="💡">\n첫\n\n<p />\n\n‸\n\n셋째\n</callout>');
    expect(enter('<callout icon="💡">\n<p>\n첫\n\n‸\n</p>\n</callout>')).toBe('<callout icon="💡">\n<p>\n첫\n\n<p />\n\n‸\n</p>\n</callout>');
  });
});

describe('Enter / Shift+Enter — code, equation, table, block selection', () => {
  it('L-23 / KX72 code Enter = newline that keeps the indentation', () => {
    expect(enter('```js\n\tif (a) {‸\n```')).toBe('```js\n\tif (a) {\n\t‸\n```');
  });
  it('L-24 / KX72 Shift+Enter at the code end → empty text below', () => {
    expect(shiftEnter('```js\nconst a‸\n```')).toBe('```js\nconst a\n```\n\n‸');
  });
  it('L-24 / V2 #13 Shift+Enter in the code middle → code split, rest = text block (newlines → <br />)', () => {
    expect(shiftEnter('```js\na‸b\nc\n```')).toBe('```js\na\n```\n\n‸b<br />c');
  });
  it('§4-3 Shift+Enter in text = line break in the same block', () => {
    expect(shiftEnter('가‸나')).toBe('가<br />‸나');
    expect(shiftEnter('> 인용‸')).toBe('> 인용<br />‸');
  });
  it('부록6D D6-03 Enter in a block equation finishes editing: the equation is block-selected', () => {
    const next = run(stateOf('$$\nx^2‸\n$$'), splitBlock);
    expect(selected(next)).toEqual(['x^2']);
  });
  it('부록6D D1-08 Enter in a table cell → the cell below (caret at its end); last row adds nothing', () => {
    expect(enter('| 가‸ | 나 |\n| --- | --- |\n| 다 | 라 |')).toBe('| 가 | 나 |\n| --- | --- |\n| 다‸ | 라 |');
    expect(enter('| 가 | 나 |\n| --- | --- |\n| 다‸ | 라 |')).toBe('| 가 | 나 |\n| --- | --- |\n| 다‸ | 라 |');
  });
  it('부록1 §3.3 Enter on a selected block → caret at the end of its text', () => {
    const state = blockSelect(stateOf('가\n\n나'), '가');
    expect(md(run(state, splitBlock))).toBe('가‸\n\n나');
  });
  it('keymap: Enter and Shift-Enter are bound', () => {
    expect(md(press(stateOf('가‸나'), 'Enter'))).toBe('가\n\n‸나');
    expect(md(press(stateOf('가‸나'), 'Shift-Enter'))).toBe('가<br />‸나');
  });
  it('ids: the original block keeps its id, the new block gets a new one', () => {
    const state = stateOf('가‸나');
    const id = idOf(state, '가나');
    const next = run(state, splitBlock);
    expect(idOf(next, '가')).toBe(id);
    expect(idOf(next, '나')).not.toBe(id);
  });
});
