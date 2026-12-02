import { describe, expect, it } from 'vitest';
import { DOMParser, DOMSerializer } from '@milkdown/kit/prose/model';
import { NodeSelection, Selection, TextSelection, type EditorState } from '@milkdown/kit/prose/state';
import { md, stateOf } from './commands/_testkit';
import {
  BLOCK_TYPES, CHILD_CAPABLE, blockTypeOf, canContainChild, canHaveChildren, childBlocks, childrenOf, contentOf, createBlock,
  isBlock, isBlockContent, isChildren, newBlockId, normalizeColor, notionSchema as schema,
} from './schema';
import { parseNotionMarkdown } from './markdown';
import { withoutIds } from './markdown/outline';
import page6a from './markdown/fixtures/notion-6a-page.md?raw';

describe('설계 §3 스키마 계약', () => {
  it('노드·속성·서식 이름', () => {
    expect(Object.keys(schema.nodes)).toEqual(expect.arrayContaining(['doc', 'block', 'children', ...BLOCK_TYPES, 'table_row', 'table_cell', 'text', 'hard_break', 'equation_inline', 'raw_inline']));
    expect(Object.keys(schema.marks)).toEqual(['link', 'color', 'bold', 'italic', 'underline', 'strike', 'code']);
    const attrs = (name: string) => Object.keys(schema.nodes[name].spec.attrs ?? {});
    expect(attrs('block')).toEqual(['id']);
    expect(attrs('heading')).toEqual(['color', 'level', 'toggle', 'open']);
    expect(attrs('numbered')).toEqual(['color', 'format']);
    expect(attrs('bulleted')).toEqual(['color', 'format']); // 목록 형식 [측정 2026-12-02 메인 세션 M2]
    expect(attrs('todo')).toEqual(['color', 'checked']);
    expect(attrs('toggle')).toEqual(['color', 'open']);
    expect(attrs('quote')).toEqual(['color', 'size']);
    expect(attrs('callout')).toEqual(['color', 'icon']);
    expect(attrs('code_block')).toEqual(['color', 'language']);
    expect(attrs('image')).toEqual(['color', 'src', 'caption', 'width', 'title']); // title: Markdown title kept as written
    expect(Object.keys(schema.marks.link.spec.attrs ?? {})).toEqual(['href', 'title', 'ref']); // title/ref: link title and reference-link label
    expect(attrs('table')).toEqual(['color', 'headerRow', 'headerColumn', 'cols', 'fitPageWidth']); // colgroup, fit-page-width (부록6D §3)
    expect(attrs('table_row')).toEqual(['color']); // <tr color> (부록6D D1-17)
    expect(attrs('column')).toEqual(['color', 'ratio']);
    expect(attrs('raw')).toEqual(['color', 'source', 'label']);
    for (const type of BLOCK_TYPES) expect(schema.nodes[type].isInGroup('blockContent'), type).toBe(true);
    expect(schema.nodes.code_block.spec.marks).toBe('');
    expect(schema.nodes.callout.isLeaf && schema.nodes.column_list.isLeaf && schema.nodes.column.isLeaf).toBe(true);
    expect(schema.nodes.block.createAndFill()!.firstChild!.type.name).toBe('paragraph');
  });

  it('자식 허용 규칙 (부록2 §5-1, 추가측정 §3-6 L-19)', () => {
    expect([...CHILD_CAPABLE].sort()).toEqual(['bulleted', 'callout', 'column', 'column_list', 'numbered', 'paragraph', 'quote', 'todo', 'toggle']);
    const block = (type: string, attrs: Record<string, unknown> | null = null) => createBlock(schema.nodes[type].create(attrs));
    expect(canHaveChildren(block('heading', { level: 2 }))).toBe(false);
    expect(canHaveChildren(block('heading', { level: 2, toggle: true }))).toBe(true);
    for (const type of ['code_block', 'equation', 'divider', 'image', 'toc', 'raw']) expect(canHaveChildren(block(type)), type).toBe(false);
    expect(canContainChild(block('column_list'), block('column'))).toBe(true);
    expect(canContainChild(block('column_list'), block('paragraph'))).toBe(false);
    expect(canContainChild(block('callout'), block('column'))).toBe(false);
    expect(canContainChild(block('callout'), block('bulleted'))).toBe(true);
  });

  it('도움 함수', () => {
    const child = createBlock(schema.nodes.paragraph.create(null, schema.text('자식')));
    const parent = createBlock(schema.nodes.callout.create({ icon: '💡' }), [child], 'fixed');
    expect(parent.attrs.id).toBe('fixed');
    expect(isBlock(parent) && isBlockContent(contentOf(parent)) && isChildren(childrenOf(parent))).toBe(true);
    expect(blockTypeOf(parent)).toBe('callout');
    expect(blockTypeOf(contentOf(parent))).toBe('callout');
    expect(childBlocks(parent)).toEqual([child]);
    expect(childrenOf(child)).toBeNull();
    expect(childBlocks(child)).toEqual([]);
    const ids = new Set(Array.from({ length: 500 }, newBlockId));
    expect(ids.size).toBe(500);
    expect([normalizeColor('Blue_Background'), normalizeColor('default'), normalizeColor(''), normalizeColor('red')]).toEqual(['blue_bg', null, null, 'red']);
  });
});

describe('설계 §4 DOM 계약 (toDOM)', () => {
  const render = (source: string) => {
    const host = document.createElement('div');
    host.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(parseNotionMarkdown(source).content));
    return host;
  };

  it('div.nb-block[data-type] > div.nb-content.nb-<type> + div.nb-children', () => {
    const host = render('<p color="red_bg">\n부모\n\n자식\n</p>');
    const block = host.querySelector(':scope > .nb-block')!;
    expect(block.getAttribute('data-type')).toBe('paragraph');
    expect(block.getAttribute('data-color')).toBe('red_bg');
    expect(block.getAttribute('data-id')).toMatch(/^\w+$/);
    expect(block.children[0].className).toBe('nb-content nb-paragraph');
    expect(block.children[0].textContent).toBe('부모');
    expect(block.children[1].className).toBe('nb-children');
    expect(block.children[1].querySelector('.nb-block[data-type="paragraph"] > .nb-content')!.textContent).toBe('자식');
  });

  it('표식(nb-marker, contenteditable=false)과 글 영역(nb-text)', () => {
    const host = render('- [x] 할 일\n\n- 글머리\n\n1. 번호\n\n<toggle>\n토글\n</toggle>\n\n<toggle heading="h2">\n토글 제목\n</toggle>\n\n## 제목');
    const todo = host.querySelector('.nb-block[data-type="todo"] > .nb-content.nb-todo')!;
    expect(todo.getAttribute('data-checked')).toBe('true');
    expect(todo.children[0].className).toBe('nb-marker');
    expect(todo.children[0].getAttribute('contenteditable')).toBe('false');
    expect((todo.querySelector('.nb-marker > input[type="checkbox"]') as HTMLInputElement).hasAttribute('checked')).toBe(true);
    expect(todo.querySelector('.nb-text')!.textContent).toBe('할 일');
    for (const type of ['bulleted', 'numbered', 'toggle']) {
      const content = host.querySelector(`.nb-block[data-type="${type}"] > .nb-content.nb-${type}`)!;
      expect(content.querySelector(':scope > .nb-marker[contenteditable="false"]'), type).not.toBeNull();
      expect(content.querySelector(':scope > .nb-text')!.textContent!.length, type).toBeGreaterThan(0);
    }
    expect(host.querySelector('.nb-toggle')!.getAttribute('data-open')).toBe('false');
    const headings = host.querySelectorAll('.nb-block[data-type="heading"] > .nb-content.nb-heading');
    expect(headings[0].getAttribute('data-toggle')).toBe('true');
    expect(headings[0].querySelector(':scope > .nb-marker')).not.toBeNull();
    expect(headings[1].getAttribute('data-level')).toBe('2');
    expect(headings[1].querySelector('.nb-marker')).toBeNull();
  });

  it('콜아웃 아이콘 칸, 아이콘 없으면 칸 없음 (추가측정 D-1)', () => {
    const host = render('<callout icon="💡" color="gray_bg">\n첫 줄\n</callout>\n\n<callout>\n없음\n</callout>');
    const [withIcon, without] = Array.from(host.querySelectorAll('.nb-block[data-type="callout"]'));
    expect(withIcon.getAttribute('data-color')).toBe('gray_bg');
    expect(withIcon.querySelector(':scope > .nb-content.nb-callout > .nb-callout-icon[contenteditable="false"]')!.textContent).toBe('💡');
    expect(withIcon.querySelector(':scope > .nb-children .nb-paragraph')!.textContent).toBe('첫 줄');
    expect(without.querySelector('.nb-callout-icon')).toBeNull();
  });

  it('코드는 .nb-code_block > pre > code, 열은 --nb-ratio, raw는 이름표', () => {
    const host = render('```js\nx\n```\n\n<columns>\n<column ratio="30">\nA\n</column>\n<column>\nB\n</column>\n</columns>\n\n<page url="u">하위</page>');
    expect(host.querySelector('.nb-block[data-type="code_block"] > .nb-content.nb-code_block[data-language="js"] > pre > code')!.textContent).toBe('x');
    const columns = host.querySelectorAll('.nb-block[data-type="column"]');
    expect((columns[0] as HTMLElement).style.getPropertyValue('--nb-ratio').trim()).toBe('30');
    expect(columns[1].hasAttribute('style')).toBe(false);
    expect(host.querySelector('.nb-block[data-type="column_list"] > .nb-children > .nb-block[data-type="column"] > .nb-children .nb-paragraph')!.textContent).toBe('A');
    const raw = host.querySelector('.nb-block[data-type="raw"] > .nb-content.nb-raw')!;
    expect(raw.getAttribute('data-label')).toBe('페이지');
    expect(raw.getAttribute('data-source')).toBe('<page url="u">하위</page>');
  });

  it('DOM → parseDOM → 같은 문서 (앱 안 복사·붙여넣기 기본 경로)', () => {
    const source = `${page6a}\n> 인용\n\n<callout>\n아이콘 없음\n</callout>\n\n![캡션](a.png)\n\n<table header-column="true">\n<tr>\n<td color="red">\n칸\n</td>\n</tr>\n</table>\n\n<page url="u">하위</page>\n\n<ol type="i">\n<li>\n로마\n</li>\n</ol>\n`;
    const doc = parseNotionMarkdown(source);
    const host = document.createElement('div');
    host.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(doc.content));
    const back = DOMParser.fromSchema(schema).parse(host);
    back.check();
    expect(withoutIds(back)).toEqual(withoutIds(doc));
  });
});

describe('표 열·행 속성 DOM (부록6D §3, D1-17)', () => {
  it('cols → data-cols JSON, fitPageWidth → data-fit-page-width, row color → tr[data-row-color], and back', () => {
    const source = '<table fit-page-width="true" header-row="true">\n<colgroup>\n<col width="176.75" color="red" />\n<col />\n</colgroup>\n<tr color="blue_bg">\n<td>\n가\n</td>\n<td color="green"></td>\n</tr>\n</table>\n';
    const doc = parseNotionMarkdown(source);
    const host = document.createElement('div');
    host.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(doc.content));
    const content = host.querySelector('.nb-table')!;
    expect(JSON.parse(content.getAttribute('data-cols')!)).toEqual([{ width: 176.75, color: 'red' }, { width: null, color: null }]);
    expect(content.getAttribute('data-fit-page-width')).toBe('true');
    expect(host.querySelector('tr')!.getAttribute('data-row-color')).toBe('blue_bg');
    expect(host.querySelector('tr')!.hasAttribute('data-color')).toBe(false); // a tr data-color would color the cells' text
    const back = DOMParser.fromSchema(schema).parse(host);
    back.check();
    expect(withoutIds(back)).toEqual(withoutIds(doc));
    // A plain table writes none of them; broken JSON reads as no colgroup.
    const plain = document.createElement('div');
    plain.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(parseNotionMarkdown('| a |\n| --- |').content));
    expect(['data-cols', 'data-fit-page-width'].map(name => plain.querySelector('.nb-table')!.hasAttribute(name))).toEqual([false, false]);
    plain.querySelector('.nb-table')!.setAttribute('data-cols', '{oops');
    expect(DOMParser.fromSchema(schema).parse(plain).child(0).firstChild!.attrs.cols).toBeNull();
  });
});

describe('글머리 목록 형식 DOM ([측정 2026-12-02 메인 세션 M2])', () => {
  it('format → data-format on .nb-bulleted and back; 기본 has no attribute; unknown values read as 기본', () => {
    const item = (format: string | null) => createBlock(schema.nodes.bulleted.create({ format }, schema.text('글')));
    const host = document.createElement('div');
    host.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(schema.nodes.doc.create(null, [item('square'), item(null)]).content));
    const contents = host.querySelectorAll('.nb-bulleted');
    expect([contents[0].getAttribute('data-format'), contents[1].hasAttribute('data-format')]).toEqual(['square', false]);
    contents[1].setAttribute('data-format', 'star');
    const back = DOMParser.fromSchema(schema).parse(host);
    expect([back.child(0).firstChild!.attrs.format, back.child(1).firstChild!.attrs.format]).toEqual(['square', null]);
  });
});

describe('C-14: 화살표·클릭이 콜아웃 아이콘과 열 노드에 멈추지 않음 (추가측정 §3-1 C-14, KX60)', () => {
  // prosemirror-view at a textblock edge: ↑↓←→ jump to Selection.findFrom(beside the block, dir) only when that is a
  // NodeSelection (selectVertically / selectHorizontally), else the browser moves the caret by pixel x. A click selects
  // a leaf only when NodeSelection.isSelectable (selectClickedLeaf). Before W12 both stopped on the callout content node.
  const beside = (state: EditorState, dir: 1 | -1) => {
    const { $head } = state.selection;
    return Selection.findFrom(state.doc.resolve(dir > 0 ? $head.after() : $head.before()), dir);
  };
  const moved = (markdown: string, dir: 1 | -1) => {
    const state = stateOf(markdown);
    const next = beside(state, dir);
    expect(next).toBeInstanceOf(TextSelection);
    return md(state.apply(state.tr.setSelection(next!)));
  };

  it('글 없는 잎 내용 노드(콜아웃·열 목록·열)는 노드 선택이 안 된다. 원자 블록(구분선·이미지·목차·raw)은 그대로', () => {
    const leaves = BLOCK_TYPES.filter(type => schema.nodes[type].isLeaf);
    expect(leaves.filter(type => !NodeSelection.isSelectable(schema.nodes[type].create())).sort()).toEqual(['callout', 'column', 'column_list']);
    for (const type of leaves) if (!schema.nodes[type].spec.atom) expect(NodeSelection.isSelectable(schema.nodes[type].create()), type).toBe(false);
  });
  it('위 문단 끝 ↓·→ 는 콜아웃 첫 줄로, 첫 줄 맨 앞 ↑·← 는 위 문단으로 바로 간다', () => {
    const callout = (first: string) => `<callout icon="💡">\n${first}\n\n둘째 줄\n</callout>`;
    expect(moved(`앞 문단‸\n\n${callout('첫 줄')}`, 1)).toBe(`앞 문단\n\n${callout('‸첫 줄')}`);
    expect(moved(`앞 문단\n\n${callout('‸첫 줄')}`, -1)).toBe(`앞 문단‸\n\n${callout('첫 줄')}`);
    expect(moved(`${callout('첫 줄‸')}\n\n뒤`, 1)).toBe(`${callout('첫 줄')}`.replace('둘째 줄', '‸둘째 줄') + '\n\n뒤');
  });
  it('맨 위 콜아웃 첫 줄에서 ↑: 멈출 노드가 없어 브라우저에 맡긴다 (W10: 이전에는 NodeSelection@1)', () => {
    expect(beside(stateOf('<callout icon="💡">\n‸첫 줄\n</callout>\n\n뒤'), -1)).toBeNull();
  });
  it('열도 같다: 위 문단 ↓ → 1열 첫 줄, 1열 첫 줄 ↑ → 위 문단', () => {
    const columns = (left: string) => `<columns>\n<column>\n${left}\n</column>\n<column>\n오른쪽\n</column>\n</columns>`;
    expect(moved(`앞‸\n\n${columns('왼쪽')}`, 1)).toBe(`앞\n\n${columns('‸왼쪽')}`);
    expect(moved(`앞\n\n${columns('‸왼쪽')}`, -1)).toBe(`앞‸\n\n${columns('왼쪽')}`);
  });
});
