import { TextSelection } from '@milkdown/kit/prose/state';
import { afterEach, describe, expect, it } from 'vitest';
import { notionSchema } from '../schema';
import { createNotionEditor } from './createEditor';
import { placeholderFor, placeholderKey, PLACEHOLDERS } from './placeholder';

const n = notionSchema.nodes;
const free = { focused: false, hasChildren: false, soleBlock: false };
const focused = { ...free, focused: true };

afterEach(() => { document.body.replaceChildren(); });

describe('placeholder text and visibility (REA 추가측정 §3-9, 본문 §10)', () => {
  it('HV15 text block: only while focused', () => {
    expect(placeholderFor(n.paragraph.create(), free)).toBeNull();
    expect(placeholderFor(n.paragraph.create(), focused)).toBe('/를 눌러 블록을 삽입하세요');
  });
  it('HV15 headings: always, "제목1"…"제목 4"', () => {
    expect([1, 2, 3, 4].map(level => placeholderFor(n.heading.create({ level }), free))).toEqual(['제목1', '제목2', '제목3', '제목 4']);
    expect(placeholderFor(n.heading.create({ level: 2, toggle: true }), free)).toBe('제목2');
  });
  it('HV14 lists "리스트" and toggle "토글": always', () => {
    expect(placeholderFor(n.bulleted.create(), free)).toBe('리스트');
    expect(placeholderFor(n.numbered.create(), free)).toBe('리스트');
    expect(placeholderFor(n.toggle.create(), free)).toBe('토글');
  });
  it('HV14 to-do: only while focused', () => {
    expect(placeholderFor(n.todo.create(), free)).toBeNull();
    expect(placeholderFor(n.todo.create(), focused)).toBe('@를 입력하여 담당자를 지정하거나 마감일을 추가하세요');
  });
  it('HV14 empty quote "비어 있는 인용" only without children (Q-5)', () => {
    expect(placeholderFor(n.quote.create(), free)).toBe('비어 있는 인용');
    expect(placeholderFor(n.quote.create(), { ...free, hasChildren: true })).toBeNull();
  });
  it('HV14 code: none; blocks with text: none', () => {
    expect(placeholderFor(n.code_block.create(), focused)).toBeNull();
    expect(placeholderFor(n.paragraph.create(null, notionSchema.text('글')), focused)).toBeNull();
  });
  it('empty page: the single empty text block shows the text guide without focus (추론, 부록6A §2-2)', () => {
    expect(placeholderFor(n.paragraph.create(), { ...free, soleBlock: true })).toBe(PLACEHOLDERS.text);
  });
});

describe('placeholder decorations in the editor', () => {
  function editorWith(source: string, editable = true) {
    const mount = document.createElement('div');
    document.body.append(mount);
    return { mount, editor: createNotionEditor({ mount, source, editable }) };
  }
  const shown = (mount: HTMLElement) => [...mount.querySelectorAll('[data-placeholder]')].map(node => `${node.className}=${node.getAttribute('data-placeholder')}`);

  it('always-on texts appear without focus; text and to-do appear when the caret is there and the editor has focus', () => {
    const { mount, editor } = editorWith('글\n\n<p />\n\n# \n\n- \n\n- [ ] \n\n<toggle></toggle>\n\n>');
    expect(shown(mount)).toEqual(['nb-content nb-heading=제목1', 'nb-content nb-bulleted=리스트', 'nb-content nb-toggle=토글', 'nb-content nb-quote=비어 있는 인용']);
    const { view } = editor;
    const emptyText = view.state.doc.child(0).nodeSize + 2;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, emptyText)));
    expect(shown(mount)).not.toContain('nb-content nb-paragraph=/를 눌러 블록을 삽입하세요'); // hover/caret without focus: nothing
    view.dispatch(view.state.tr.setMeta(placeholderKey, { focused: true }));
    expect(shown(mount)).toContain('nb-content nb-paragraph=/를 눌러 블록을 삽입하세요');
    let todo = 0;
    view.state.doc.forEach((block, offset) => { if (block.firstChild!.type.name === 'todo') todo = offset + 2; });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, todo)));
    expect(shown(mount)).toContain('nb-content nb-todo=@를 입력하여 담당자를 지정하거나 마감일을 추가하세요');
    expect(shown(mount)).not.toContain('nb-content nb-paragraph=/를 눌러 블록을 삽입하세요');
    editor.destroy();
  });
  it('callout empty line and quote empty child line: text guide only while focused there', () => {
    const { mount, editor } = editorWith('<callout icon="💡">\n<p />\n</callout>');
    expect(shown(mount)).toEqual([]);
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 5)).setMeta(placeholderKey, { focused: true }));
    expect(shown(mount)).toEqual(['nb-content nb-paragraph=/를 눌러 블록을 삽입하세요']);
    editor.destroy();
  });
  it('Q-5 an empty quote title with children is not drawn', () => {
    const { mount, editor } = editorWith('<quote>\n<p />\n\n자식\n</quote>');
    const title = mount.querySelector<HTMLElement>('.nb-quote')!;
    expect(title.style.display).toBe('none');
    expect(title.hasAttribute('data-placeholder')).toBe(false);
    editor.destroy();
  });
  it('empty document: the guide shows without focus; read-only views show no guide text', () => {
    const { mount, editor } = editorWith('');
    expect(shown(mount)).toEqual(['nb-content nb-paragraph=/를 눌러 블록을 삽입하세요']);
    editor.setEditable(false);
    expect(shown(mount)).toEqual([]);
    editor.destroy();
  });
});
