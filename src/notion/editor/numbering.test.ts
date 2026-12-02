import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { afterEach, describe, expect, it } from 'vitest';
import { parseNotionMarkdown, serializeNotionMarkdown } from '../markdown';
import { notionSchema } from '../schema';
import { createNotionEditor } from './createEditor';
import { bulletFormats, numberLabel, numberLabels, toLetters, toRoman } from './numbering';

const labelsOf = (doc: PMNode) => [...numberLabels(doc)].map(([pos, label]) => `${doc.nodeAt(pos)!.textContent}=${label}`);
const labels = (markdown: string) => labelsOf(parseNotionMarkdown(markdown));
const bulletsOf = (doc: PMNode) => [...bulletFormats(doc)].map(([pos, format]) => `${doc.nodeAt(pos)!.textContent}=${format}`);

// Block trees with 목록 형식 (Markdown v2 cannot store bullet formats). kids = children blocks.
const { block, children, paragraph } = notionSchema.nodes;
const item = (type: 'bulleted' | 'numbered', text: string, format: string | null = null, ...kids: PMNode[]) =>
  block.create(null, [notionSchema.nodes[type].create({ format }, notionSchema.text(text)), ...(kids.length ? [children.create(null, kids)] : [])]);
const docOf = (...blocks: PMNode[]) => notionSchema.nodes.doc.create(null, blocks);
const text = (value: string) => block.create(null, paragraph.create(null, notionSchema.text(value)));

afterEach(() => { document.body.replaceChildren(); });

describe('numbered list labels (설계 §3, REA 본문 §5-3, 부록6D D11)', () => {
  it('formats: 1. / a. / iii.', () => {
    expect(numberLabel(1, '1')).toBe('1.');
    expect(numberLabel(2, 'a')).toBe('b.');
    expect(numberLabel(3, 'i')).toBe('iii.');
    expect([toLetters(26), toLetters(27), toLetters(52)]).toEqual(['z', 'aa', 'az']);
    expect([toRoman(4), toRoman(9), toRoman(14), toRoman(1994)]).toEqual(['iv', 'ix', 'xiv', 'mcmxciv']);
  });
  it('counts consecutive numbered siblings and restarts after any other sibling', () => {
    expect(labels('1. 가\n2. 나\n\n문단\n\n1. 다\n2. 라')).toEqual(['가=1.', '나=2.', '다=1.', '라=2.']);
    expect(labels('1. 가\n- 글머리\n1. 나')).toEqual(['가=1.', '나=1.']);
  });
  it('nesting level picks 1 → a → i → 1 when the item has no format', () => {
    expect(labels('1. 가\n   1. 나\n      1. 다\n         1. 라\n   2. 마')).toEqual(['가=1.', '나=a.', '다=i.', '라=1.', '마=b.']);
  });
  it('numbered inside another kind starts again at level 1 (same rule as bullets in editor.css)', () => {
    expect(labels('<toggle>\n토글\n\n1. 안\n</toggle>')).toEqual(['안=1.']);
    expect(labels('- 글머리\n  1. 안')).toEqual(['안=1.']);
  });
  it('a format change inside a run keeps counting (<ol type="i" start="3">); format is per item', () => {
    expect(labels('1. 가\n2. 나\n<ol type="i" start="3">\n<li>\n다\n</li>\n</ol>')).toEqual(['가=1.', '나=2.', '다=iii.']);
    expect(labels('<ol type="a">\n<li>\n첫\n</li>\n</ol>\n2. 둘')).toEqual(['첫=a.', '둘=b.']); // 둘 has no format of its own (M3)
  });
  it('the editor puts the label on .nb-content[data-number] and renumbers after edits', () => {
    const mount = document.createElement('div');
    document.body.append(mount);
    const editor = createNotionEditor({ mount, source: '1. 가\n2. 나\n3. 다' });
    const shown = () => [...mount.querySelectorAll('.nb-content[data-number]')].map(node => node.getAttribute('data-number'));
    expect(shown()).toEqual(['1.', '2.', '3.']);
    const { view } = editor;
    const second = view.state.doc.child(0).nodeSize;
    view.dispatch(view.state.tr.delete(second, second + view.state.doc.child(1).nodeSize));
    expect(shown()).toEqual(['1.', '2.']);
    editor.destroy();
  });
});

// [측정 2026-12-02 메인 세션 M3] Notion web, UI-typed lists: the format is stored on the first item only; the run shows it.
describe('목록 형식 of the run (M3)', () => {
  it('numbered items without their own format show the first item format: a. b. c. / i. ii. iii.', () => {
    expect(labels('<ol type="a">\n<li>\n하나\n</li>\n</ol>\n2. 둘\n3. 셋')).toEqual(['하나=a.', '둘=b.', '셋=c.']);
    expect(labels('<ol type="i">\n<li>\nA\n</li>\n</ol>\n2. B\n3. C')).toEqual(['A=i.', 'B=ii.', 'C=iii.']);
  });
  it('v2 Markdown keeps the format on the first item only and round-trips byte-identically (M3 rule 8)', () => {
    const source = '<ol type="i">\n<li>\nA\n</li>\n</ol>\n2. B\n3. C\n';
    const doc = parseNotionMarkdown(source);
    expect([0, 1, 2].map(i => doc.child(i).firstChild!.attrs.format)).toEqual(['i', null, null]);
    expect(serializeNotionMarkdown(doc)).toBe(source);
  });
  it('an item with its own format keeps it: first 글자, the rest 숫자 → a. 2. 3. (부록6D D11 API lists)', () => {
    expect(labels('<ol type="a">\n<li>\n하나\n</li>\n</ol>\n<ol type="1" start="2">\n<li>\n둘\n</li>\n</ol>\n<ol type="1" start="3">\n<li>\n셋\n</li>\n</ol>'))
      .toEqual(['하나=a.', '둘=2.', '셋=3.']);
    expect(labelsOf(docOf(item('numbered', '하나', 'a'), item('numbered', '둘', '1'), item('numbered', '셋')))).toEqual(['하나=a.', '둘=2.', '셋=c.']);
  });
  it('a new run after any other sibling starts again without the format', () => {
    expect(labels('<ol type="a">\n<li>\n하나\n</li>\n</ol>\n2. 둘\n\n문단\n\n1. 셋\n2. 넷')).toEqual(['하나=a.', '둘=b.', '셋=1.', '넷=2.']);
    expect(labels('<ol type="i">\n<li>\n하나\n</li>\n</ol>\n- 글머리\n1. 둘')).toEqual(['하나=i.', '둘=1.']);
  });
  it('children do not inherit: numbered children keep the 1 → a → i cycle', () => {
    const doc = docOf(item('numbered', '하나', 'i', item('numbered', '자식1'), item('numbered', '자식2')), item('numbered', '둘'));
    expect(labelsOf(doc)).toEqual(['하나=i.', '자식1=a.', '자식2=b.', '둘=ii.']);
  });
  it('bullets: the run shows the first item format; own format wins; children and the next run keep 기본', () => {
    const doc = docOf(
      item('bulleted', '하나', 'square', item('bulleted', '자식')),
      item('bulleted', '둘'),
      item('bulleted', '셋', 'circle'),
      text('문단'),
      item('bulleted', '다른 목록'),
    );
    expect(bulletsOf(doc)).toEqual(['하나=square', '둘=square', '셋=circle']);
    const nested = docOf(item('bulleted', '부모', null, item('bulleted', '자식1', 'disc'), item('bulleted', '자식2')), item('bulleted', '둘'));
    expect(bulletsOf(nested)).toEqual(['자식1=disc', '자식2=disc']);
  });
  it('the editor puts the glyph on .nb-content[data-bullet] and follows format changes', () => {
    const mount = document.createElement('div');
    document.body.append(mount);
    const editor = createNotionEditor({ mount, source: '- 하나\n  - 자식\n- 둘\n- 셋' });
    const { view } = editor;
    const shown = () => [...mount.querySelectorAll('.nb-bulleted')].map(node => `${node.textContent}=${node.getAttribute('data-bullet')}`);
    expect(shown()).toEqual(['하나=null', '자식=null', '둘=null', '셋=null']);
    view.dispatch(view.state.tr.setNodeAttribute(1, 'format', 'square'));
    expect(shown()).toEqual(['하나=square', '자식=null', '둘=square', '셋=square']);
    expect([...mount.querySelectorAll('.nb-bulleted')].map(node => node.getAttribute('data-format'))).toEqual(['square', null, null, null]);
    view.dispatch(view.state.tr.setNodeAttribute(1, 'format', null));
    expect(shown()).toEqual(['하나=null', '자식=null', '둘=null', '셋=null']);
    editor.destroy();
  });
});
