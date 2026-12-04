import { marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { createBlock, notionSchema } from '../schema';
import { toClipboardHtml } from './html';
import { normalizeBlocks, notionLanguage, toNotionBlocksJson, type PMJSON, type PMMark } from './notionJson';
import { inlineMarkdown, toPlainMarkdown } from './plain';

// PM JSON in the design §3 shape: block = content node + optional children.
const t = (text: string, ...marks: PMMark[]): PMJSON => (marks.length ? { type: 'text', text, marks } : { type: 'text', text });
const n = (type: string, attrs: Record<string, unknown>, ...content: PMJSON[]): PMJSON => ({ type, attrs: { color: null, ...attrs }, ...(content.length ? { content } : {}) });
const b = (node: PMJSON, ...children: PMJSON[]): PMJSON => ({ type: 'block', attrs: { id: 'x' }, content: children.length ? [node, { type: 'children', content: children }] : [node] });
const p = (...content: PMJSON[]) => b(n('paragraph', {}, ...content));
const bold = { type: 'bold' }, italic = { type: 'italic' }, underline = { type: 'underline' }, strike = { type: 'strike' }, code = { type: 'code' };
const link = (href: string) => ({ type: 'link', attrs: { href } });
const color = (value: string) => ({ type: 'color', attrs: { value } });
const br: PMJSON = { type: 'hard_break' };
const eq = (tex: string): PMJSON => ({ type: 'equation_inline', attrs: { tex } });

function counter() { let i = 0; return () => `id-${++i}`; }
function parse(input: PMJSON[]) { return JSON.parse(toNotionBlocksJson(input, { newId: counter() })); }
function values(json: ReturnType<typeof parse>, index = 0) {
  return Object.values(json.blocks[index].blockSubtree.block).map(entry => (entry as { value: Record<string, unknown> }).value);
}

describe('Notion blocks-v3 JSON', () => {
  it('builds the 부록7 §3-2 envelope with one subtree per top-level block', () => {
    const json = parse([
      b(n('callout', { icon: '📌', color: 'blue_bg' }), p(t('본문')), b(n('bulleted', {}, t('안쪽 목록')))),
      b(n('quote', { size: 'default', color: 'red' }, t('빨간 인용'))),
    ]);
    expect(json).toEqual({
      action: 'copy', wasContiguousSelection: true,
      blocks: [
        { blockId: 'id-1', blockSubtree: { __version__: 3, block: {
          'id-1': { value: { id: 'id-1', type: 'callout', version: 1, alive: true, format: { page_icon: '📌', block_color: 'blue_background', callout_version: 2 }, content: ['id-2', 'id-3'] } },
          'id-2': { value: { id: 'id-2', type: 'text', version: 1, alive: true, properties: { title: [['본문']] } } },
          'id-3': { value: { id: 'id-3', type: 'bulleted_list', version: 1, alive: true, properties: { title: [['안쪽 목록']] } } },
        } } },
        { blockId: 'id-4', blockSubtree: { __version__: 3, block: {
          'id-4': { value: { id: 'id-4', type: 'quote', version: 1, alive: true, properties: { title: [['빨간 인용']] }, format: { block_color: 'red' } } },
        } } },
      ],
    });
  });

  it('encodes rich text annotations, merges equal runs and keeps the inline equation token', () => {
    const [value] = values(parse([p(
      t('글 '), t('빨강', color('red')), t('배경', color('yellow_bg')), t('굵', bold), t('게', bold), br, t('둘째', italic, underline, strike),
      t('코드', code), t('링크', link('https://example.com')), eq('E=mc^2'), t(' 끝'),
    )]));
    expect(value.properties).toEqual({ title: [
      ['글 '], ['빨강', [['h', 'red']]], ['배경', [['h', 'yellow_background']]], ['굵게', [['b']]], ['\n'], ['둘째', [['i'], ['_'], ['s']]],
      ['코드', [['c']]], ['링크', [['a', 'https://example.com']]], ['⁍', [['e', 'E=mc^2']]], [' 끝'],
    ] });
  });

  it('maps every block type and its format fields', () => {
    const json = parse([
      b(n('heading', { level: 1, toggle: false, open: false }, t('h1'))),
      b(n('heading', { level: 2, toggle: false, open: false, color: 'yellow_bg' }, t('h2'))),
      b(n('heading', { level: 3, toggle: false, open: false }, t('h3'))),
      b(n('heading', { level: 4, toggle: true, open: true }, t('h4')), p(t('자식'))),
      b(n('numbered', { format: 'a' }, t('하나'))),
      b(n('todo', { checked: true }, t('완료'))),
      b(n('todo', { checked: false }, t('할 일'))),
      b(n('toggle', { open: false }, t('토글')), p(t('토글 자식'))),
      b(n('quote', { size: 'large' }, t('큰 인용'))),
      b(n('code_block', { language: 'py' }, t('print("x")\nx = 1'))),
      b(n('equation', {}, t('a^2+b^2=c^2'))),
      b(n('divider', {})),
      b(n('toc', { color: 'gray' })),
      b(n('image', { src: 'https://example.com/a.png', caption: '설명', width: 320 })),
      b(n('raw', { source: '<page url="https://app.notion.com/p/1">하위</page>', label: '하위 페이지' })),
    ]);
    const top = json.blocks.map((entry: { blockId: string; blockSubtree: { block: Record<string, { value: Record<string, unknown> }> } }) => {
      const { id: _id, version: _v, alive: _a, content: _c, ...rest } = entry.blockSubtree.block[entry.blockId].value;
      return rest;
    });
    expect(top).toEqual([
      { type: 'header', properties: { title: [['h1']] } },
      { type: 'sub_header', properties: { title: [['h2']] }, format: { block_color: 'yellow_background' } },
      { type: 'sub_sub_header', properties: { title: [['h3']] }, format: { block_color: 'blue_background' } },
      { type: 'header_4', properties: { title: [['h4']] }, format: { toggleable: true, block_color: 'gray_background' } },
      { type: 'numbered_list', properties: { title: [['하나']] }, format: { list_format: 'letters' } },
      { type: 'to_do', properties: { checked: [['Yes']], title: [['완료']] } },
      { type: 'to_do', properties: { title: [['할 일']] } },
      { type: 'toggle', properties: { title: [['토글']] } },
      { type: 'quote', properties: { title: [['큰 인용']] }, format: { quote_size: 'large' } },
      { type: 'code', properties: { language: [['Python']], title: [['print("x")\nx = 1']] } },
      { type: 'equation', properties: { title: [['a^2+b^2=c^2']] } },
      { type: 'divider' },
      { type: 'table_of_contents', format: { block_color: 'gray' } },
      { type: 'image', properties: { source: [['https://example.com/a.png']], caption: [['설명']] }, format: { display_source: 'https://example.com/a.png', block_width: 320 } },
      { type: 'text', properties: { title: [['<page url="https://app.notion.com/p/1">하위</page>']] } },
    ]);
    expect(values(json, 3).map(value => value.type)).toEqual(['header_4', 'text']);
    expect(values(json, 7).map(value => value.type)).toEqual(['toggle', 'text']);
  });

  it('an uncolored heading 2·3·4 carries the app heading color (yellow·blue·gray); heading 1 and a chosen color stay as they are', () => {
    // 직접제작 요구사항 "제목 배경 필수 규칙" (2026-10-19): the app paints these headings, the file keeps no color.
    const json = parse([
      b(n('heading', { level: 1, toggle: false, open: false }, t('h1'))),
      b(n('heading', { level: 2, toggle: false, open: false }, t('h2'))),
      b(n('heading', { level: 3, toggle: false, open: false }, t('h3'))),
      b(n('heading', { level: 4, toggle: false, open: false }, t('h4'))),
      b(n('heading', { level: 2, toggle: true, open: true }, t('토글 h2'))),
      b(n('heading', { level: 3, toggle: false, open: false, color: 'red' }, t('빨간 h3'))),
    ]);
    expect(json.blocks.map((_: unknown, index: number) => values(json, index)[0].format)).toEqual([
      undefined, { block_color: 'yellow_background' }, { block_color: 'blue_background' }, { block_color: 'gray_background' },
      { toggleable: true, block_color: 'yellow_background' }, { block_color: 'red' },
    ]);
  });

  it('builds columns and simple tables', () => {
    const json = parse([
      b(n('column_list', {}), b(n('column', { ratio: 50 }), p(t('왼쪽'))), b(n('column', { ratio: null }), p(t('오른쪽')))),
      b(n('table', { headerRow: true, headerColumn: false },
        n('table_row', {}, n('table_cell', {}, t('머리1')), n('table_cell', {}, t('머리2'))),
        n('table_row', {}, n('table_cell', {}, t('칸', bold)), n('table_cell', {})))),
    ]);
    expect(values(json, 0).map(({ type, format, content }) => ({ type, format, content }))).toEqual([
      { type: 'column_list', format: undefined, content: ['id-2', 'id-4'] },
      { type: 'column', format: { column_ratio: 0.5 }, content: ['id-3'] },
      { type: 'text', format: undefined, content: undefined },
      { type: 'column', format: undefined, content: ['id-5'] },
      { type: 'text', format: undefined, content: undefined },
    ]);
    const [table, ...rows] = values(json, 1);
    expect(table).toMatchObject({ type: 'table', content: ['id-9', 'id-10'], format: { table_block_column_order: ['id-7', 'id-8'], table_block_column_header: true, table_block_row_header: false } });
    expect(rows).toEqual([
      { id: 'id-9', type: 'table_row', version: 1, alive: true, properties: { 'id-7': [['머리1']], 'id-8': [['머리2']] } },
      { id: 'id-10', type: 'table_row', version: 1, alive: true, properties: { 'id-7': [['칸', [['b']]]] } },
    ]);
  });

  it('uses Notion defaults for a plain callout and keeps local images as text', () => {
    const json = parse([b(n('callout', { icon: '' }), p()), b(n('image', { src: './a.png', caption: '', width: null }))]);
    expect(values(json, 0)[0].format).toEqual({ block_color: 'default_background', callout_version: 2 });
    expect(values(json, 0)[1]).toEqual({ id: 'id-2', type: 'text', version: 1, alive: true });
    expect(values(json, 1)[0]).toMatchObject({ type: 'text', properties: { title: [['./a.png']] } });
  });

  it('uses fresh UUIDv4s and no workspace, author or page fields', () => {
    const text = toNotionBlocksJson([b(n('toggle', { open: true }, t('a')), p(t('b'))), p(t('c'))]);
    const ids = [...text.matchAll(/"id":"([^"]+)"/g)].map(match => match[1]);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    ids.forEach(id => expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
    expect(text).not.toMatch(/space_id|spaceId|created_by|last_edited|parent_id|parent_table|attribution|notion_user/);
  });

  it('maps code languages to Notion names', () => {
    expect(['py', 'ts', 'JavaScript', 'sh', 'txt', '', 'json', 'c++', 'nope'].map(notionLanguage))
      .toEqual(['Python', 'TypeScript', 'JavaScript', 'Shell', 'Plain Text', 'Plain Text', 'JSON', 'C++', 'Plain Text']);
  });
});

describe('slice normalization', () => {
  it('reads docs, slices, bare content + children, loose rows and inline runs', () => {
    expect(normalizeBlocks([{ type: 'doc', content: [p(t('a'))] }]).map(item => item.node.type)).toEqual(['paragraph']);
    const cut = normalizeBlocks([n('bulleted', {}, t('끝')), { type: 'children', content: [p(t('자식'))] }, p(t('다음'))]);
    expect(cut.map(item => [item.node.type, item.children.length])).toEqual([['bulleted', 1], ['paragraph', 0]]);
    const rows = normalizeBlocks([n('table_row', {}, n('table_cell', {}, t('x'))), t('글'), br, t('끝', bold)]);
    expect(rows.map(item => item.node.type)).toEqual(['table', 'paragraph']);
    expect(rows[1].node.content).toHaveLength(3);
    expect(JSON.parse(toNotionBlocksJson({ content: [t('일부 '), t('글', bold)] }, { newId: counter() })).blocks[0].blockSubtree.block['id-1'].value)
      .toMatchObject({ type: 'text', properties: { title: [['일부 '], ['글', [['b']]]] } });
    expect(toPlainMarkdown({ toJSON: () => ({ content: [p(t('조각'))], openStart: 1 }) })).toBe('조각');
    expect(toPlainMarkdown(null)).toBe('');
  });
});

describe('text/plain Markdown', () => {
  it('serializes inline marks as nested standard Markdown', () => {
    expect(inlineMarkdown([t('a', bold), t('b', bold, italic), t(' c')])).toBe('**a*b*** c');
    expect(inlineMarkdown([t('굵게 ', bold), t('보통')])).toBe('**굵게** 보통');
    expect(inlineMarkdown([t(' 앞', italic)])).toBe(' *앞*');
    expect(inlineMarkdown([t('링', link('https://a.b/c'), bold), t('크', link('https://a.b/c'))])).toBe('[**링**크](https://a.b/c)');
    expect(inlineMarkdown([t('a`b', code), t('밑줄', underline), t('취소', strike), t('색', color('red_bg')), eq('x^2')]))
      .toBe('``a`b``<u>밑줄</u>~~취소~~색$x^2$');
    expect(inlineMarkdown([t('공백 링크', link('https://a.b/x y'))])).toBe('[공백 링크](<https://a.b/x y>)');
  });

  it('writes the forms Notion converts from plain text (부록7 §1)', () => {
    const md = toPlainMarkdown([
      b(n('heading', { level: 2, toggle: true, open: true }, t('토글 제목')), p(t('제목 자식'))),
      p(t('줄 하나'), br, t('줄 둘')),
      b(n('numbered', {}, t('하나'))),
      b(n('numbered', {}, t('둘')), b(n('numbered', {}, t('하위')))),
      b(n('bulleted', {}, t('글머리')), b(n('bulleted', {}, t('하위 글머리')))),
      b(n('todo', { checked: false }, t('할 일'))),
      b(n('todo', { checked: true }, t('완료'))),
      b(n('toggle', { open: false }, t('토글')), p(t('토글 자식'))),
      b(n('quote', { size: 'large' }, t('인용 첫 줄'), br, t('인용 둘째 줄')), p(t('인용 자식'))),
      b(n('callout', { icon: '💡', color: 'gray_bg' }), p(t('콜아웃 ', bold), t('글')), b(n('bulleted', {}, t('콜아웃 목록')))),
      b(n('code_block', { language: 'python' }, t('print("```")'))),
      b(n('equation', {}, t('a^2+b^2=c^2'))),
      b(n('divider', {})),
      b(n('toc', {})),
      b(n('table', { headerRow: true, headerColumn: false },
        n('table_row', {}, n('table_cell', {}, t('머리|1')), n('table_cell', {}, t('머리2'))),
        n('table_row', {}, n('table_cell', {}, t('칸'), br, t('줄'))))),
      b(n('image', { src: 'https://example.com/a b.png', caption: '그림 [1]', width: null })),
      b(n('column_list', {}), b(n('column', { ratio: null }), p(t('왼쪽 열'))), b(n('column', { ratio: null }), p(t('오른쪽 열')))),
      b(n('raw', { source: '<unknown url="https://x" alt="form"/>', label: '양식' })),
      p(),
    ]);
    expect(md).toBe([
      '## 토글 제목', '', '제목 자식', '',
      '줄 하나\n줄 둘', '',
      '1. 하나\n2. 둘\n    1. 하위\n- 글머리\n    - 하위 글머리\n- [ ] 할 일\n- [x] 완료\n- 토글\n\n    토글 자식', '',
      '> 인용 첫 줄\n> 인용 둘째 줄\n>\n> 인용 자식', '',
      '💡 **콜아웃** 글', '', '- 콜아웃 목록', '',
      '````python\nprint("```")\n````', '',
      '$$\na^2+b^2=c^2\n$$', '',
      '---', '',
      '| 머리\\|1 | 머리2 |\n| --- | --- |\n| 칸 줄 |  |', '',
      '![그림 \\[1\\]](<https://example.com/a b.png>)', '',
      '왼쪽 열', '', '오른쪽 열', '',
      '<unknown url="https://x" alt="form"/>',
    ].join('\n'));
  });

  it('is read back with the intended structure by a GFM parser', () => {
    const html = marked.parse(toPlainMarkdown([
      p(t('a', bold), t('b', bold, italic), t(' c')),
      b(n('numbered', {}, t('하나')), b(n('bulleted', {}, t('하위')))),
      b(n('toggle', { open: true }, t('토글')), p(t('토글 자식'))),
      b(n('quote', { size: 'default' }, t('인용')), p(t('인용 자식'))),
      b(n('table', { headerRow: true, headerColumn: false }, n('table_row', {}, n('table_cell', {}, t('a|b'))))),
    ]), { async: false }).replace(/\n/g, '');
    expect(html).toBe('<p><strong>a<em>b</em></strong> c</p><ol><li>하나<ul><li>하위</li></ul></li></ol><ul><li><p>토글</p><p>  토글 자식</p></li></ul>'
      + '<blockquote><p>인용</p><p>인용 자식</p></blockquote><table><thead><tr><th>a|b</th></tr></thead></table>');
  });

  it('drops a non-emoji callout icon', () => {
    expect(toPlainMarkdown([b(n('callout', { icon: '/icons/heart_blue.svg' }), p(t('글')))])).toBe('글');
    expect(toPlainMarkdown([b(n('callout', { icon: '🔥' }), b(n('todo', { checked: false }, t('일'))))])).toBe('🔥\n\n- [ ] 일');
  });
});

describe('text/html', () => {
  it('writes semantic HTML following 부록7 §2', () => {
    const html = toClipboardHtml([
      b(n('heading', { level: 4, toggle: false, open: false }, t('제목4'))),
      p(t('<a&b>'), br, t('굵게', bold, italic), t('링크', link('https://a.b/?x="1"')), t('색', color('red')), eq('x')),
      b(n('bulleted', {}, t('하나')), b(n('numbered', { format: 'i' }, t('하위')))),
      b(n('bulleted', {}, t('둘'))),
      b(n('todo', { checked: true }, t('완료'))),
      b(n('toggle', { open: false }, t('토글')), p(t('자식'))),
      b(n('quote', { size: 'default' }, t('인용'))),
      b(n('callout', { icon: '💡' }), p(t('콜아웃'))),
      b(n('code_block', { language: 'ts' }, t('a < b'))),
      b(n('equation', {}, t('a\nb'))),
      b(n('divider', {})),
      b(n('table', { headerRow: true, headerColumn: true },
        n('table_row', {}, n('table_cell', {}, t('A')), n('table_cell', {}, t('B'))),
        n('table_row', {}, n('table_cell', {}, t('1')), n('table_cell', {}, t('2'))))),
      b(n('image', { src: 'https://e.com/a.png', caption: '그림', width: null })),
      b(n('toc', {})),
    ]);
    expect(html).toBe([
      '<h4>제목4</h4>',
      '<p>&lt;a&amp;b&gt;<br><strong><em>굵게</em></strong><a href="https://a.b/?x=&quot;1&quot;">링크</a>색$x$</p>',
      '<ul><li>하나<ol type="i"><li>하위</li></ol></li><li>둘</li></ul>',
      '<ul><li><input type="checkbox" checked> 완료</li></ul>',
      '<details><summary>토글</summary><p>자식</p></details>',
      '<blockquote><p>인용</p></blockquote>',
      '<aside><p>💡 콜아웃</p></aside>',
      '<pre><code class="language-ts">a &lt; b</code></pre>',
      '<p>$$<br>a<br>b<br>$$</p>',
      '<hr>',
      '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><th>1</th><td>2</td></tr></tbody></table>',
      '<figure><img src="https://e.com/a.png" alt="그림"><figcaption>그림</figcaption></figure>',
    ].join(''));
  });
});

describe('editor nodes (src/notion/schema.ts)', () => {
  const s = notionSchema;
  const text = (value: string, ...marks: string[]) => s.text(value, marks.map(name => s.marks[name].create()));
  const doc = s.nodes.doc.create(null, [
    createBlock(s.nodes.callout.create({ icon: '💡', color: 'yellow_bg' }), [createBlock(s.nodes.paragraph.create(null, [text('굵게', 'bold'), text(' 글')]))], 'c'),
    createBlock(s.nodes.bulleted.create(null, text('목록')), [createBlock(s.nodes.todo.create({ checked: true }, text('완료')))], 'l'),
    createBlock(s.nodes.code_block.create({ language: 'ts' }, s.text('let a = 1;')), null, 'k'),
  ]);

  it('reads block containers, the doc and fragments the same as JSON', () => {
    const nodes: PMJSON[] = [];
    doc.forEach(node => { nodes.push(node.toJSON()); });
    const fromJson = toNotionBlocksJson(nodes, { newId: counter() });
    const blocks: import('@milkdown/kit/prose/model').Node[] = [];
    doc.forEach(node => { blocks.push(node); });
    expect(toNotionBlocksJson(blocks, { newId: counter() })).toBe(fromJson);
    expect(toNotionBlocksJson(doc.content, { newId: counter() })).toBe(fromJson);
    expect(toNotionBlocksJson([doc], { newId: counter() })).toBe(fromJson);
    expect(values(JSON.parse(fromJson), 0).map(value => value.type)).toEqual(['callout', 'text']);
    expect(values(JSON.parse(fromJson), 2)).toEqual([{ id: 'id-5', type: 'code', version: 1, alive: true, properties: { language: [['TypeScript']], title: [['let a = 1;']] } }]);
    expect(toPlainMarkdown(blocks)).toBe('💡 **굵게** 글\n\n- 목록\n    - [x] 완료\n\n```ts\nlet a = 1;\n```');
    expect(toClipboardHtml(blocks)).toBe('<aside><p>💡 <strong>굵게</strong> 글</p></aside><ul><li>목록<ul><li><input type="checkbox" checked> 완료</li></ul></li></ul>'
      + '<pre><code class="language-ts">let a = 1;</code></pre>');
  });

  it('reads slices cut inside a block and across a parent and its child', () => {
    const start = doc.resolve(0).posAtIndex(1) + 2; // inside the bulleted text "목록"
    const inline = doc.slice(start + 1, start + 2); // "록"
    expect(toPlainMarkdown(inline)).toBe('록');
    expect(values(JSON.parse(toNotionBlocksJson(inline, { newId: counter() })), 0)).toEqual([{ id: 'id-1', type: 'text', version: 1, alive: true, properties: { title: [['록']] } }]);
    const todoText = start + 2 + 1 + 1 + 1 + 1; // after "목록", </bulleted>, <children>, <block>, <todo>
    const across = doc.slice(start + 1, todoText + 1); // "록" → "완" in the child to-do
    const json = JSON.parse(toNotionBlocksJson(across, { newId: counter() }));
    expect(json.blocks).toHaveLength(1);
    expect(values(json, 0).map(value => [value.type, value.properties])).toEqual([['bulleted_list', { title: [['록']] }], ['to_do', { checked: [['Yes']], title: [['완']] }]]);
  });
});
