import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { describe, expect, it } from 'vitest';
import { parseNotionMarkdown, serializeNotionMarkdown } from '../markdown';
import MEASURED_TABLE from '../markdown/fixtures/notion-6d-table.md?raw';
import { notionSchema } from '../schema';
import { fromNotionBlocksJson, fromNotionTextJson, inlineFromRichText, pastedLanguage, shortLanguage } from './fromNotionJson';
import { toNotionBlocksJson } from './notionJson';

// Inverse of notionJson.ts. REA 부록7 §3-2 (record shape), §3-3 (Notion keeps callouts, colors, toggles, quotes).

const blocksOf = (markdown: string) => { const out: PMNode[] = []; parseNotionMarkdown(markdown).forEach(block => out.push(block)); return out; };
const toMarkdown = (blocks: PMNode[] | null) => serializeNotionMarkdown(notionSchema.nodes.doc.create(null, blocks ?? []));
const envelope = (...subtrees: [string, Record<string, unknown>][]) => JSON.stringify({
  blocks: subtrees.map(([blockId, values]) => ({ blockId, blockSubtree: { __version__: 3, block: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { value: { id, version: 1, alive: true, ...(value as object) } }])) } })),
  action: 'copy', wasContiguousSelection: true,
});

const ALL = `# 제목 1

## 제목 2

### 제목 3

<h4 color="yellow_bg">
노란 제목 4
</h4>

본문 <b>굵게</b> <i>기울임</i> <u>밑줄</u> <s>취소</s> <code>코드</code> [링크](https://example.com) <span color="red">빨강</span> <span color="yellow_bg">노랑</span> $x^2$ 줄<br />바꿈

- 글머리
  - 하위

1. 번호
2. 번호 둘

- [ ] 할 일
- [x] 완료

<ol type="a">
<li>
가
</li>
</ol>

<toggle>
토글

자식
</toggle>

<toggle heading="h2">
토글 제목

토글 제목 자식
</toggle>

> 인용

<quote color="red">
빨간 인용

자식 문단
</quote>

<callout icon="💡" color="gray_bg">
콜아웃 첫 줄

- 콜아웃 목록
</callout>

<callout>
아이콘 없음
</callout>

---

\`\`\`py
print("x")
\`\`\`

\`\`\`javascript
let a = 1;
\`\`\`

$$
E = mc^2
$$

| 가 | 나 |
| --- | --- |
| 다 | 라 |

<table-of-contents color="gray" />

![캡션](https://example.com/a.png)

<columns>
<column>
왼쪽
</column>
<column>
오른쪽
</column>
</columns>

<p color="blue_bg">
파란 문단
</p>
`;

describe('fromNotionBlocksJson', () => {
  it('reads back everything notionJson.ts writes (app → app copy keeps every block, color and format)', () => {
    const source = toMarkdown(blocksOf(ALL));
    expect(source).toBe(ALL);
    expect(toMarkdown(fromNotionBlocksJson(toNotionBlocksJson(blocksOf(ALL))))).toBe(ALL);
  });

  it('CPDST2 shape: callout with icon, color and children; red quote; yellow heading 2; toggle with child', () => {
    const json = envelope(
      ['c', { c: { type: 'callout', format: { page_icon: '📌', block_color: 'blue_background', callout_version: 2 }, content: ['p', 'l'] },
        p: { type: 'text', properties: { title: [['본문 '], ['빨강', [['h', 'red']]], ['노랑', [['h', 'yellow_background']]], ['굵게', [['b']]]] } },
        l: { type: 'bulleted_list', properties: { title: [['안쪽 목록']] } } }],
      ['q', { q: { type: 'quote', properties: { title: [['빨간 인용']] }, format: { block_color: 'red' } } }],
      ['t', { t: { type: 'toggle', properties: { title: [['토글']] }, content: ['k'] }, k: { type: 'text', properties: { title: [['토글 자식']] } } }],
      ['h', { h: { type: 'sub_header', properties: { title: [['노란 제목']] }, format: { block_color: 'yellow_background' } } }],
    );
    expect(toMarkdown(fromNotionBlocksJson(json))).toBe(
      '<callout icon="📌" color="blue_bg">\n본문 <span color="red">빨강</span><span color="yellow_bg">노랑</span><b>굵게</b>\n\n- 안쪽 목록\n</callout>\n\n'
      + '<quote color="red">\n빨간 인용\n</quote>\n\n<toggle>\n토글\n\n토글 자식\n</toggle>\n\n## 노란 제목\n'); // the app's own H2 color
  });

  it('a heading in its app color (H2 yellow, H3 blue, H4 gray) reads back uncolored: copy → paste in the app writes no color', () => {
    const markdown = '## 노랑\n\n### 파랑\n\n#### 회색\n\n<h3 color="yellow_bg">\n노란 제목 3\n</h3>\n';
    const json = toNotionBlocksJson(blocksOf(markdown));
    expect(json.match(/"block_color":"\w+"/g)).toEqual(['"block_color":"yellow_background"', '"block_color":"blue_background"', '"block_color":"gray_background"', '"block_color":"yellow_background"']);
    expect(toMarkdown(fromNotionBlocksJson(json))).toBe(markdown);
  });

  it('Notion record details: checked "Yes", list format, toggleable heading, code language name, old callout title, table columns', () => {
    const json = envelope(
      ['a', { a: { type: 'to_do', properties: { title: [['완료']], checked: [['Yes']] } } }],
      ['b', { b: { type: 'numbered_list', properties: { title: [['로마']] }, format: { list_format: 'roman' } } }],
      ['c', { c: { type: 'header_4', properties: { title: [['열리는 제목']] }, format: { toggleable: true }, content: ['c1'] }, c1: { type: 'text', properties: { title: [['안']] } } }],
      ['d', { d: { type: 'code', properties: { title: [['x = 1\ny = 2']], language: [['Python']] } } }],
      ['e', { e: { type: 'callout', properties: { title: [['옛 콜아웃']] }, format: { page_icon: '🔥' } } }],
      ['f', { f: { type: 'table', format: { table_block_column_order: ['k1', 'k2'], table_block_column_header: true }, content: ['r1', 'r2'] },
        r1: { type: 'table_row', properties: { k1: [['머리']], k2: [['둘']] } }, r2: { type: 'table_row', properties: { k2: [['값']] } } }],
    );
    expect(toMarkdown(fromNotionBlocksJson(json))).toBe(
      '- [x] 완료\n\n<ol type="i">\n<li>\n로마\n</li>\n</ol>\n\n<toggle heading="h4">\n열리는 제목\n\n안\n</toggle>\n\n```py\nx = 1\ny = 2\n```\n\n'
      + '<callout icon="🔥">\n옛 콜아웃\n</callout>\n\n| 머리 | 둘 |\n| --- | --- |\n|  | 값 |\n');
  });

  it('표 열 너비·색 ↔ format.table_block_column_format, 행 색 ↔ 행 format.block_color (inference: notion-types layout)', () => {
    let next = 0;
    const json = JSON.parse(toNotionBlocksJson(blocksOf(MEASURED_TABLE), { newId: () => `id-${next++}` }));
    const map = json.blocks[0].blockSubtree.block;
    const table = map[json.blocks[0].blockId].value;
    const [c0, c1, c2, c3] = table.format.table_block_column_order;
    expect(table.format.table_block_column_format).toEqual({ [c0]: { width: 176.75 }, [c1]: { width: 176.75, color: 'red' }, [c2]: { width: 176.75 }, [c3]: { width: 176.75 } });
    expect(table.content.map((id: string) => map[id].value.format)).toEqual([undefined, undefined, { block_color: 'blue_background' }, undefined]);
    // App → app copy keeps them (the measured save comes back byte for byte).
    expect(toMarkdown(fromNotionBlocksJson(JSON.stringify(json)))).toBe(MEASURED_TABLE);
    // A plain table writes no column format; an all-empty one reads as no colgroup.
    const plain = JSON.parse(toNotionBlocksJson(blocksOf('| a | b |\n| --- | --- |\n')));
    expect(plain.blocks[0].blockSubtree.block[plain.blocks[0].blockId].value.format.table_block_column_format).toBeUndefined();
    const odd = envelope(['t', { t: { type: 'table', format: { table_block_column_order: ['k1', 'k2'], table_block_column_header: true, table_block_column_format: { k1: { width: 'wide' }, k2: { color: 'default' } } }, content: ['r'] },
      r: { type: 'table_row', format: { block_color: 'yellow_background' }, properties: { k1: [['가']] } } }]);
    expect(toMarkdown(fromNotionBlocksJson(odd))).toBe('<table header-row="true">\n<tr color="yellow_bg">\n<td>\n가\n</td>\n<td></td>\n</tr>\n</table>\n');
    const gray = envelope(['t', { t: { type: 'table', format: { table_block_column_order: ['k1', 'k2'], table_block_column_header: true, table_block_column_format: { k2: { width: 215, color: 'gray_background' } } }, content: ['r'] },
      r: { type: 'table_row', properties: { k1: [['가']] } } }]);
    expect(fromNotionBlocksJson(gray)![0].firstChild!.attrs.cols).toEqual([{ width: null, color: null }, { width: 215, color: 'gray_bg' }]);
  });

  it('글머리 목록 형식 ↔ format.bullet_list_format (disc / circle / square measured; [측정 2026-12-02 메인 세션 M2, M3])', () => {
    const { block, bulleted, paragraph } = notionSchema.nodes;
    const item = (text: string, format: string | null) => block.create({ id: text }, bulleted.create({ format }, notionSchema.text(text)));
    const json = JSON.parse(toNotionBlocksJson([item('원', 'circle'), item('찬', 'disc'), item('네모', 'square'), item('기본', null), block.create({ id: 'p' }, paragraph.create())]));
    const formatOf = (index: number) => json.blocks[index].blockSubtree.block[json.blocks[index].blockId].value.format;
    expect([0, 1, 2, 3].map(formatOf)).toEqual([{ bullet_list_format: 'circle' }, { bullet_list_format: 'disc' }, { bullet_list_format: 'square' }, undefined]);
    const back = fromNotionBlocksJson(JSON.stringify(json))!;
    expect(back.slice(0, 4).map(node => node.firstChild!.attrs.format)).toEqual(['circle', 'disc', 'square', null]);
    const odd = envelope(['b', { b: { type: 'bulleted_list', properties: { title: [['이상한 값']] }, format: { bullet_list_format: 'star' } } }]);
    expect(fromNotionBlocksJson(odd)![0].firstChild!.attrs.format).toBeNull();
    expect(toMarkdown(back.slice(0, 3))).toBe('- 원\n- 찬\n- 네모\n'); // Markdown v2 does not store it (M2)
  });

  it('a plain heading keeps no children: they follow it; dead blocks and unknown ids are skipped', () => {
    const json = envelope(['h', { h: { type: 'header', properties: { title: [['제목']] }, content: ['x', 'gone', 'missing'] }, x: { type: 'text', properties: { title: [['다음']] } }, gone: { type: 'text', alive: false, properties: { title: [['지움']] } } }]);
    expect(toMarkdown(fromNotionBlocksJson(json))).toBe('# 제목\n\n다음\n');
  });

  it('unknown kinds keep their title (or link) as text; a column ratio is kept', () => {
    const json = envelope(
      ['p', { p: { type: 'page', properties: { title: [['하위 페이지']] } } }],
      ['b', { b: { type: 'bookmark', properties: { link: [['https://e.com']] } } }],
      ['l', { l: { type: 'column_list', content: ['c1', 'c2'] }, c1: { type: 'column', format: { column_ratio: 0.25 }, content: ['x'] }, c2: { type: 'column', content: ['y'] },
        x: { type: 'text', properties: { title: [['좌']] } }, y: { type: 'text', properties: { title: [['우']] } } }],
    );
    expect(toMarkdown(fromNotionBlocksJson(json))).toBe('하위 페이지\n\n[https://e.com](https://e.com)\n\n<columns>\n<column ratio="0.25">\n좌\n</column>\n<column>\n우\n</column>\n</columns>\n');
  });

  it('not the Notion format → null', () => {
    expect(fromNotionBlocksJson(null)).toBeNull();
    expect(fromNotionBlocksJson('not json')).toBeNull();
    expect(fromNotionBlocksJson('{"blocks":[]}')).toBeNull();
    expect(fromNotionBlocksJson('{"other":1}')).toBeNull();
  });
});

describe('rich text and languages', () => {
  it('decorations → marks; equation token; line breaks; date and page mentions', () => {
    const nodes = inlineFromRichText([['a\nb', [['i'], ['_']]], ['⁍', [['e', 'x^2']]], ['코드', [['c'], ['a', 'https://e.com']]],
      ['‣', [['d', { type: 'date', start_date: '2026-12-01' }]]], ['‣', [['p', 'abc-def']]]]);
    const doc = notionSchema.nodes.doc.create(null, [notionSchema.nodes.block.create(null, notionSchema.nodes.paragraph.create(null, nodes))]);
    // W16: mention tokens become the v2 mention sources (was: date text, page link). No HTML → self-closing mention.
    expect(serializeNotionMarkdown(doc)).toBe('<i><u>a<br />b</u></i>$x^2$[<code>코드</code>](https://e.com)<date start="2026-12-01" /><mention url="https://app.notion.com/p/abcdef" />\n');
  });
  it('display name → Notion short name; pasted fences normalized like PT20', () => {
    expect(shortLanguage('Python')).toBe('py');
    expect(shortLanguage('JavaScript')).toBe('javascript');
    expect(shortLanguage('Plain Text')).toBe('txt');
    expect(pastedLanguage('python')).toBe('py');
    expect(pastedLanguage('js')).toBe('javascript');
    expect(pastedLanguage('text')).toBe('txt');
    expect(pastedLanguage('my-dsl')).toBe('my-dsl');
    expect(pastedLanguage('')).toBe('');
  });
});

// A range copied inside one line. [측정 2026-12-02 메인 세션 M7] (scratchpad g_main/m17.json, m18.json)
describe('fromNotionTextJson (text/_notion-text-production)', () => {
  const ID = '0123456789abcdef0123456789abcdef', UUID = '01234567-89ab-cdef-0123-456789abcdef';
  const DATE = ['‣', [['d', { type: 'date', start_date: '2026-11-13', date_format: 'relative' }]]];
  const json = (editing: unknown, startIndex: unknown, endIndex: unknown) => JSON.stringify({ blockType: 'text', editing, selection: { startIndex, endIndex }, action: 'copy' });
  const line = (nodes: PMNode[] | null) => nodes && toMarkdown([notionSchema.nodes.block.create(null, notionSchema.nodes.paragraph.create(null, nodes))]).replace(/\n$/, '');
  const slice = (editing: unknown, start: unknown, end: unknown, html: string | null = null) => line(fromNotionTextJson(json(editing, start, end), notionSchema, html));

  it('cuts text segments at both edges and keeps their decorations', () => {
    expect(slice([['가나다', [['b']]], ['라마', [['h', 'red']]]], 1, 4)).toBe('<b>나다</b><span color="red">라</span>');
    expect(slice([['가나다', [['b']]], ['라마', [['h', 'red']]]], 0, 5)).toBe('<b>가나다</b><span color="red">라마</span>');
    expect(slice([['가\n나']], 0, 3)).toBe('가<br />나');
  });
  it('a "‣"/"⁍" token is one character: inside the range it arrives whole as a mention or an equation', () => {
    expect(slice([['앞'], DATE, ['뒤']], 1, 2)).toBe('<date start="2026-11-13" />');
    expect(slice([['앞'], DATE, ['뒤']], 0, 1)).toBe('앞');
    expect(slice([['앞'], DATE, ['뒤']], 1, 3)).toBe('<date start="2026-11-13" />뒤');
    expect(slice([['식'], ['⁍', [['e', 'x^2']]]], 1, 2)).toBe('$x^2$');
    // Page token with Notion's workspace id; the title comes from the copy's HTML (as for the blocks JSON).
    expect(slice([['쪽'], ['‣', [['p', UUID, 'space']]]], 0, 2, `쪽<a href="https://app.notion.com/p/Slug-${ID}?pvs=24">제목</a>`))
      .toBe(`쪽<mention url="https://app.notion.com/p/${ID}">제목</mention>`);
  });
  it('indices beyond the text are clamped', () => {
    expect(slice([['가나']], -5, 99)).toBe('가나');
  });
  it('not the format, or nothing selected → null (the caller falls back to HTML / text)', () => {
    expect(fromNotionTextJson(null)).toBeNull();
    expect(fromNotionTextJson('{"editing":')).toBeNull();
    expect(fromNotionTextJson('{"blocks":[]}')).toBeNull();
    expect(fromNotionTextJson(JSON.stringify({ editing: [['가']] }))).toBeNull();
    expect(fromNotionTextJson(json('가', 0, 1))).toBeNull();
    expect(fromNotionTextJson(json([['가']], '0', 1))).toBeNull();
    expect(fromNotionTextJson(json([['가나']], 1, 1))).toBeNull();
    expect(fromNotionTextJson(json([['가나']], 5, 9))).toBeNull();
  });
});
