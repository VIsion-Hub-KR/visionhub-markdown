import { describe, expect, it } from 'vitest';
import { blockSelect, findBlock, md, press, run, selected, stateOf } from './_testkit';
import { indent, outdent } from './indent';

const tab = (markdown: string, open: string[] = []) => md(run(stateOf(markdown, { open }), indent));
const untab = (markdown: string, open: string[] = []) => md(run(stateOf(markdown, { open }), outdent));

describe('Tab (L-19~L-21, Q-10, C-10, C-11)', () => {
  it('K9 text → last child of the previous sibling; caret kept', () => {
    expect(tab('가\n\n나‸다')).toBe('<p>\n가\n\n나‸다\n</p>');
    expect(tab('- 가\n  - 손\n- ‸나')).toBe('- 가\n  - 손\n  - ‸나');
  });
  it('L-19 / OP23 after heading 1–3, code, divider, callout or equation: nothing (no tab character)', () => {
    for (const before of ['# 제목', '## 제목', '### 제목', '```js\nx\n```', '---', '<callout icon="💡">\n안\n</callout>', '$$\nx\n$$']) {
      const source = `${before}\n\n‸나`;
      const next = run(stateOf(source), indent);
      expect(next.handled).toBe(true);
      expect(md(next)).toBe(source);
    }
  });
  it('L-20 / OP23 after a closed toggle heading → its last child, and the toggle opens', () => {
    const next = run(stateOf('<toggle heading="h2">\n제목\n\n안\n</toggle>\n\n‸나'), indent);
    expect(md(next)).toBe('<toggle heading="h2">\n제목\n\n안\n\n‸나\n</toggle>');
    expect(findBlock(next.doc, '제목').node.firstChild!.attrs.open).toBe(true);
  });
  it('Q-10 / V2 #14 text right after a quote → the quote\'s last child', () => {
    expect(tab('> 인용\n\n‸나')).toBe('<quote>\n인용\n\n‸나\n</quote>');
  });
  it('OP23 a text block whose last child is a heading still takes the next block as its last child', () => {
    expect(tab('<p>\n가\n\n## 제목\n</p>\n\n‸나')).toBe('<p>\n가\n\n## 제목\n\n‸나\n</p>');
  });
  it('L-21 / KX15 headings nest too; a closed toggle heading brings its children and stays closed', () => {
    expect(tab('가\n\n## ‸제목')).toBe('<p>\n가\n\n## ‸제목\n</p>');
    const next = run(stateOf('- 가\n\n<toggle heading="h2">\n‸토글\n\n안\n</toggle>'), indent);
    expect(md(next)).toBe('- 가\n  <toggle heading="h2">\n  ‸토글\n\n  안\n  </toggle>');
    expect(findBlock(next.doc, '토글').node.firstChild!.attrs.open).toBe(false);
  });
  it('C-10 / KX59 callout first line Tab: nothing; a block-selected first line too', () => {
    const source = '가\n\n<callout icon="💡">\n‸첫\n\n둘\n</callout>';
    expect(tab(source)).toBe(source);
    expect(md(run(blockSelect(stateOf(source), '첫'), indent))).toBe(source.replace('‸', ''));
  });
  it('C-11 / KX66 later callout line → child of the previous line', () => {
    expect(tab('<callout icon="💡">\n첫\n\n‸둘\n</callout>')).toBe('<callout icon="💡">\n<p>\n첫\n\n‸둘\n</p>\n</callout>');
  });
  it('first block / no previous sibling: nothing', () => {
    expect(tab('‸가')).toBe('‸가');
  });
  it('KX80 (unmeasured) selected sibling blocks nest together and stay selected', () => {
    const next = run(blockSelect(stateOf('가\n\n나\n\n다'), '나', '다'), indent);
    expect(md(next)).toBe('<p>\n가\n\n나\n\n다\n</p>');
    expect(selected(next)).toEqual(['나', '다']);
  });
});

describe('Shift+Tab (L-22, OP21, Q-9, C-12, C-13)', () => {
  it('OP21 / L-22 middle child → right after the parent; later siblings become its last children (after its own)', () => {
    expect(untab('- A\n  - B1\n  - ‸B2\n    - X\n  - B3')).toBe('- A\n  - B1\n- ‸B2\n  - X\n  - B3');
  });
  it('KX49 / Q-9 quote child → right after the quote; later children follow it', () => {
    expect(untab('<quote>\n인용\n\n하나\n\n‸둘\n\n셋\n</quote>')).toBe('<quote>\n인용\n\n하나\n</quote>\n\n<p>\n‸둘\n\n셋\n</p>');
  });
  it('KX66 toggle children can leave the toggle', () => {
    expect(untab('<toggle>\n토글\n\n‸안\n</toggle>', ['토글'])).toBe('<toggle>\n토글\n</toggle>\n\n‸안');
  });
  it('C-12 / KX66 direct callout lines (first, middle, last, list) ignore Shift+Tab', () => {
    for (const source of ['<callout icon="💡">\n‸첫\n\n둘\n</callout>', '<callout icon="💡">\n첫\n\n‸둘\n\n셋\n</callout>', '<callout icon="💡">\n첫\n\n- ‸목록\n</callout>']) {
      const next = run(stateOf(source), outdent);
      expect(next.handled).toBe(true);
      expect(md(next)).toBe(source);
    }
  });
  it('C-13 / KX66 a deeper block in a callout goes only up to a direct line; then Shift+Tab is ignored', () => {
    const once = run(stateOf('<callout icon="💡">\n<p>\n첫\n\n‸가\n\n나\n</p>\n</callout>'), outdent);
    expect(md(once)).toBe('<callout icon="💡">\n첫\n\n<p>\n‸가\n\n나\n</p>\n</callout>');
    expect(md(run(once, outdent))).toBe(md(once));
  });
  it('top level: nothing', () => {
    expect(untab('‸가')).toBe('‸가');
  });
});

describe('Tab in code and tables (부록6D)', () => {
  it('D2-07 code: Tab adds a tab at the line start wherever the caret is; Shift+Tab removes one', () => {
    expect(tab('```js\nab‸c\n```')).toBe('```js\n\tab‸c\n```');
    expect(untab('```js\n\tab‸c\n```')).toBe('```js\nab‸c\n```');
    expect(tab('```js\n‸a\nb‸\n```')).toBe('```js\n\t‸a\n\tb‸\n```');
  });
  it('D1-06 table: Tab → next cell (row end → next row, caret at text end); last cell stays; Shift+Tab → cell start, then previous cell', () => {
    const table = (a: string, b: string, c: string, d: string) => `| ${a} | ${b} |\n| --- | --- |\n| ${c} | ${d} |`;
    expect(tab(table('가‸', '나', '다', '라'))).toBe(table('가', '나‸', '다', '라'));
    expect(tab(table('가', '나‸', '다', '라'))).toBe(table('가', '나', '다‸', '라'));
    expect(tab(table('가', '나', '다', '라‸'))).toBe(table('가', '나', '다', '라‸'));
    expect(untab(table('가', '나', '다', '라‸'))).toBe(table('가', '나', '다', '‸라'));
    expect(untab(table('가', '나', '다', '‸라'))).toBe(table('가', '나', '다‸', '라'));
  });
  it('keymap: Tab and Shift-Tab are bound', () => {
    expect(md(press(stateOf('가\n\n‸나'), 'Tab'))).toBe('<p>\n가\n\n‸나\n</p>');
    expect(md(press(stateOf('<p>\n가\n\n‸나\n</p>'), 'Shift-Tab'))).toBe('가\n\n‸나');
  });
});
