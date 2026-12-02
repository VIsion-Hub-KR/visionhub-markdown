import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import { describe, expect, it } from 'vitest';
import { blockSelect, md, run, selected, stateOf } from './commands/_testkit';
import { BlockSelection } from './commands';
import { parseNotionMarkdown, serializeNotionMarkdown } from './markdown';
import { outline } from './markdown/outline';
import { toNotionBlocksJson } from './clipboard/notionJson';
import { clipboardToContent, htmlToBlocks, pasteCommand, plainToContent, type ClipboardFlavors } from './paste';
import { notionSchema } from './schema';

// Paste rules: REA 부록7 §1 (PT), §2 (PH), 추가측정 §3-7 (P-1~P-12, BL08, OP30), 검수3 P08 (A3P13~A3P17).
// Expected Markdown is what Notion's MCP printed for the same paste where the REA kept it (A3P01, A3P11, A3P15, A3P16…).

const doc = (blocks: PMNode[]) => serializeNotionMarkdown(notionSchema.nodes.doc.create(null, blocks)).replace(/\n$/, '');
const plain = (text: string): ClipboardFlavors => ({ plain: text, html: '', notionJson: null });
const html = (markup: string, text = ''): ClipboardFlavors => ({ plain: text, html: markup, notionJson: null });
/** Paste into a state built from Markdown with a "‸" caret; returns the result Markdown. */
function paste(markdown: string, data: ClipboardFlavors, open: string[] = []) {
  const state = run(stateOf(markdown, { open }), pasteCommand(data));
  return { state, markdown: md(state), selected: selected(state) };
}
/** Paste text/plain into an empty page. */
const pasted = (text: string) => paste('‸', plain(text)).markdown;

// Exact text/plain inputs of the REA paste run (rea_notion/paste_cases.json → 부록7 §1 PT01~PT26).
const PT = {
  PT01: '<callout icon="💡" color="gray_bg">\n콜아웃 본문\n</callout>',
  PT02: '<callout icon="📌" color="blue_bg">\n콜아웃 첫 줄\n\n- 콜아웃 안 목록\n</callout>',
  PT03: '<aside>\n💡\n\n애사이드 본문\n\n</aside>',
  PT04: '<toggle>\n토글 제목\n\n토글 자식\n</toggle>',
  PT05: '<details>\n<summary>디테일 제목</summary>\n\n디테일 자식\n</details>',
  PT06: '<toggle heading="h2">\n토글 제목2\n\n토글 제목 자식\n</toggle>',
  PT07: '> [!NOTE]\n> 노트 내용',
  PT08: '> 인용 첫줄\n> 인용 둘째줄',
  PT09: '<quote color="red">\n빨간 인용\n</quote>',
  PT10: '<span color="red">빨강</span> 그리고 <span color="yellow_bg">노랑배경</span>',
  PT11: '<p color="yellow_bg">\n노란 블록 문단\n</p>',
  PT12: '<b>굵게</b> <i>기울임</i> <s>취소</s> <u>밑줄</u> <code>코드</code>',
  PT13: '**굵게** *기울임* ~~취소~~ `코드` [링크](https://example.com)',
  PT14: '<columns>\n<column>\n왼쪽 열\n</column>\n<column>\n오른쪽 열\n</column>\n</columns>',
  PT15: '<table-of-contents />',
  PT16: '$$\nx^2+y^2\n$$\n\n인라인 $a+b$ 수식',
  PT17: '- [ ] 할 일\n- [x] 완료한 일',
  PT18: '- 상위\n  - 2칸 하위\n    - 4칸 하위\n- 상위2\n\t- 탭 하위',
  PT19: '1. 번호 하나\n2. 번호 둘\n   1. 번호 하위',
  PT20: '```python\nprint("hi")\n```',
  PT21: '| 머리1 | 머리2 |\n| --- | --- |\n| 값1 | 값2 |',
  PT22: '<table header-row="true">\n<tr>\n<td>\n스타일 머리\n</td>\n<td>\n둘\n</td>\n</tr>\n<tr color="blue_bg">\n<td>\n파란 행\n</td>\n<td>\n값\n</td>\n</tr>\n</table>',
  PT23: '위 문단\n\n---\n\n아래 문단',
  PT24: '첫 문단\n\n<p />\n\n줄바꿈 첫 줄<br />줄바꿈 둘째 줄',
  PT25: '#### 제목4\n\n### 제목3',
  PT26: '날짜 <date start="2026-12-01" /> 끝',
};
/** Block tree after pasting text/plain into an empty page (types, attributes, inline marks, ⏎ = line break). */
const shape = (text: string) => outline(paste('‸', plain(text)).state.doc);

describe('text/plain exactly like Notion: v2 tags stay typed text, only standard Markdown converts (부록7 §1 PT01~PT26)', () => {
  it('PT01 <callout>: typed text, one block with line breaks (= A3P01 MCP)', () => {
    expect(shape(PT.PT01)).toBe('paragraph "<callout icon=\\"💡\\" color=\\"gray_bg\\">⏎콜아웃 본문⏎</callout>"');
    expect(pasted('<callout icon="💡" color="gray_bg">\nA3P01 콜아웃 글\n</callout>')).toBe('\\<callout icon="💡" color="gray\\_bg"><br />A3P01 콜아웃 글<br />\\</callout>');
  });
  it('PT02 <callout> holding a list: tags typed, only the list becomes a list', () => {
    expect(shape(PT.PT02)).toBe('paragraph "<callout icon=\\"📌\\" color=\\"blue_bg\\">⏎콜아웃 첫 줄"\nbulleted "콜아웃 안 목록⏎</callout>"');
    expect(pasted(PT.PT02)).toBe('\\<callout icon="📌" color="blue\\_bg"><br />콜아웃 첫 줄\n\n- 콜아웃 안 목록<br />\\</callout>');
  });
  it('PT03 <aside>, PT05 <details><summary>: typed text', () => {
    expect(shape(PT.PT03)).toBe('paragraph "<aside>⏎💡"\nparagraph "애사이드 본문"\nparagraph "</aside>"');
    expect(shape(PT.PT05)).toBe('paragraph "<details>⏎<summary>디테일 제목</summary>"\nparagraph "디테일 자식⏎</details>"');
  });
  it('PT04 <toggle>, PT06 <toggle heading="h2">: typed text, no toggle', () => {
    expect(shape(PT.PT04)).toBe('paragraph "<toggle>⏎토글 제목"\nparagraph "토글 자식⏎</toggle>"');
    expect(shape(PT.PT06)).toBe('paragraph "<toggle heading=\\"h2\\">⏎토글 제목2"\nparagraph "토글 제목 자식⏎</toggle>"');
  });
  it('PT07: one quote, [!NOTE] kept, line break inside (= A3P11 MCP)', () => {
    expect(shape(PT.PT07)).toBe('quote "[!NOTE]⏎노트 내용"');
    expect(pasted('> [!NOTE]\n> A3P11 노트 내용')).toBe('> \\[!NOTE\\]<br />A3P11 노트 내용');
  });
  it('PT08 / P-8: consecutive ">" lines are one quote (= A3P16 MCP); P-12 no size attribute', () => {
    const { markdown, state } = paste('‸', plain(PT.PT08));
    expect(markdown).toBe('> 인용 첫줄<br />인용 둘째줄');
    expect(state.doc.firstChild!.firstChild!.attrs.size).toBe('default');
  });
  it('PT09 <quote color>, PT11 <p color>: typed text, no quote and no block color', () => {
    expect(shape(PT.PT09)).toBe('paragraph "<quote color=\\"red\\">⏎빨간 인용⏎</quote>"');
    expect(shape(PT.PT11)).toBe('paragraph "<p color=\\"yellow_bg\\">⏎노란 블록 문단⏎</p>"');
  });
  it('PT10 <span color> (one line): typed text at the caret, no color', () => {
    expect(pasted(PT.PT10)).toBe('\\<span color="red">빨강\\</span> 그리고 \\<span color="yellow\\_bg">노랑배경\\</span>‸');
    expect(shape(PT.PT10)).toBe('paragraph "<span color=\\"red\\">빨강</span> 그리고 <span color=\\"yellow_bg\\">노랑배경</span>"');
  });
  it('PT12: only <u> becomes a format (one line)', () => {
    expect(pasted(PT.PT12)).toBe('\\<b>굵게\\</b> \\<i>기울임\\</i> \\<s>취소\\</s> <u>밑줄</u> \\<code>코드\\</code>‸');
  });
  it('PT13: Markdown inline formats apply (one line)', () => {
    expect(shape(PT.PT13)).toBe('paragraph "{b:굵게} {i:기울임} {s:취소} {code:코드} {link(https://example.com):링크}"');
  });
  it('PT14 <columns>, PT15 <table-of-contents />: typed text, no columns and no table of contents', () => {
    expect(shape(PT.PT14)).toBe('paragraph "<columns>⏎<column>⏎왼쪽 열⏎</column>⏎<column>⏎오른쪽 열⏎</column>⏎</columns>"');
    expect(pasted(PT.PT15)).toBe('\\<table-of-contents />‸');
  });
  it('PT16: block and inline equations', () => {
    expect(shape(PT.PT16)).toBe('equation "x^2+y^2"\nparagraph "인라인 {$:a+b} 수식"');
    expect(pasted('$$\nx^2<y^2\n$$\n\n인라인 $a+b$ 수식')).toBe('$$\nx^2<y^2\n$$\n\n인라인 $a+b$ 수식');
  });
  it('PT17 to-dos (= A3P05), PT18 nested lists (2·4 spaces, tab), PT19 numbered + child', () => {
    expect(shape(PT.PT17)).toBe('todo "할 일"\ntodo checked=true "완료한 일"');
    expect(pasted(PT.PT18)).toBe('- 상위\n  - 2칸 하위\n    - 4칸 하위\n- 상위2\n  - 탭 하위');
    expect(shape(PT.PT19)).toBe('numbered "번호 하나"\nnumbered "번호 둘"\n  numbered "번호 하위"');
  });
  it('PT20: ```python becomes a code block saved as py (= A3P06); fence text untouched', () => {
    expect(pasted(PT.PT20)).toBe('```py\nprint("hi")\n```');
    expect(pasted('```python\nprint("<b>")\n```')).toBe('```py\nprint("<b>")\n```');
    expect(pasted('```javascript\nx\n```')).toBe('```javascript\nx\n```');
  });
  it('PT21 pipe table → table; PT22 <table header-row>: typed text, no table', () => {
    expect(pasted(PT.PT21)).toBe('| 머리1 | 머리2 |\n| --- | --- |\n| 값1 | 값2 |');
    expect(shape(PT.PT22)).toBe('paragraph "<table header-row=\\"true\\">⏎<tr>⏎<td>⏎스타일 머리⏎</td>⏎<td>⏎둘⏎</td>⏎</tr>⏎<tr color=\\"blue_bg\\">⏎<td>⏎파란 행⏎</td>⏎<td>⏎값⏎</td>⏎</tr>⏎</table>"');
  });
  it('PT23 divider, PT25 heading 4 and 3', () => {
    expect(shape(PT.PT23)).toBe('paragraph "위 문단"\ndivider\nparagraph "아래 문단"');
    expect(shape(PT.PT25)).toBe('heading level=4 "제목4"\nheading level=3 "제목3"');
  });
  it('PT24 <p />, <br />; PT26 <date>: typed text', () => {
    expect(shape(PT.PT24)).toBe('paragraph "첫 문단"\nparagraph "<p />"\nparagraph "줄바꿈 첫 줄<br />줄바꿈 둘째 줄"');
    expect(pasted(PT.PT26)).toBe('날짜 \\<date start="2026-12-01" /> 끝‸');
  });
  it('no PT row yields a Notion-only block (callout, toggle, columns, table of contents) or any color', () => {
    for (const [id, text] of Object.entries(PT)) {
      paste('‸', plain(text)).state.doc.descendants(node => {
        expect(['callout', 'toggle', 'column_list', 'column', 'toc', 'raw'], id).not.toContain(node.type.name);
        expect(!!node.attrs.toggle, id).toBe(false);
        expect(node.attrs.color ?? null, id).toBeNull();
        expect(node.marks.filter(mark => mark.type.name === 'color'), id).toEqual([]);
        return true;
      });
    }
  });
  it('code spans, inline math and link destinations keep "<" as written', () => {
    expect(pasted('`<b>` 와 $a<b$ 와 [x](<https://e.com/a b>)')).toBe('<code><b></code> 와 $a<b$ 와 [x](<https://e.com/a b>)‸');
  });
  it('a first "---" line is a divider, not front matter', () => {
    expect(pasted('---\n\n글')).toBe('---\n\n글');
  });
});

describe('text/plain: one line never becomes block Markdown (검수3 P08)', () => {
  it('A3P13 "# …", A3P14 "- …", A3P08 "> …" stay text at the caret', () => {
    expect(pasted('# A3P13 제목 한 줄')).toBe('\\# A3P13 제목 한 줄‸');
    expect(pasted('- A3P14 목록 한 줄')).toBe('\\- A3P14 목록 한 줄‸');
    expect(pasted('> A3P08 인용 한 줄')).toBe('\\> A3P08 인용 한 줄‸');
  });
  it('A3P15: a trailing newline is a line break in the same block', () => {
    expect(pasted('> A3P15 인용\n')).toBe('\\> A3P15 인용<br />‸');
  });
  it('A3P17: two lines turn into blocks', () => {
    expect(pasted('> A3P17 인용\n\nA3P17 다음 문단')).toBe('> A3P17 인용\n\nA3P17 다음 문단');
  });
  it('one line joins the text at the caret with its formats', () => {
    expect(paste('앞‸뒤', plain('**굵게**')).markdown).toBe('앞<b>굵게</b>‸뒤');
    expect(paste('제목 ‸', plain('- 목록')).markdown).toBe('제목 - 목록‸');
  });
});

describe('BL08: consecutive quotes (추가측정 P-8~P-11)', () => {
  it('(1)(4) one quote with a line break; lazy line joins', () => {
    expect(pasted('> 하나\n> 둘')).toBe('> 하나<br />둘');
    expect(pasted('> 하나\n둘')).toBe('> 하나<br />둘');
  });
  it('(2) blank line: two quotes; (3) ">" line: title + child paragraph', () => {
    expect(pasted('> 하나\n\n> 둘')).toBe('> 하나\n\n> 둘');
    expect(pasted('> 하나\n>\n> 둘')).toBe('<quote>\n하나\n\n둘\n</quote>');
  });
  it('in an empty callout line the quote stays inside the callout (depth 1)', () => {
    expect(paste('<callout icon="💡">\n첫 줄\n\n‸\n</callout>', plain('> 하나\n> 둘')).markdown).toBe('<callout icon="💡">\n첫 줄\n\n> 하나<br />둘\n</callout>');
  });
});

describe('text/plain from a .md file: no v2 exception (W14 2026-12-02, W10 PT01); in-app copy keeps blocks through Notion JSON', () => {
  const FILE = '<callout icon="💡" color="gray_bg">\n콜아웃 본문\n\n- 안쪽 목록\n</callout>\n\n<toggle>\n토글\n\n자식\n</toggle>\n\n<p color="yellow_bg">\n노란 문단\n</p>\n\n<columns>\n<column>\n왼쪽\n</column>\n<column>\n오른쪽\n</column>\n</columns>';
  it('the app file format pasted as text stays typed text like in Notion', () => {
    expect(shape(FILE)).toBe([
      'paragraph "<callout icon=\\"💡\\" color=\\"gray_bg\\">⏎콜아웃 본문"', 'bulleted "안쪽 목록⏎</callout>"',
      'paragraph "<toggle>⏎토글"', 'paragraph "자식⏎</toggle>"', 'paragraph "<p color=\\"yellow_bg\\">⏎노란 문단⏎</p>"',
      'paragraph "<columns>⏎<column>⏎왼쪽⏎</column>⏎<column>⏎오른쪽⏎</column>⏎</columns>"',
    ].join('\n'));
    expect(pasted('<table-of-contents color="gray" />')).toBe('\\<table-of-contents color="gray" />‸');
  });
  it('the same blocks copied in the app (Notion JSON flavor + standard text) come back whole', () => {
    const blocks: PMNode[] = [];
    parseNotionMarkdown(FILE).forEach(block => blocks.push(block));
    expect(paste('‸', { plain: FILE, html: '', notionJson: toNotionBlocksJson(blocks) }).markdown).toBe(FILE);
  });
});

describe('text/html (부록7 §2)', () => {
  it('PH01 <aside> and PH04 <blockquote>: a plain paragraph (one paragraph joins the line)', () => {
    expect(paste('‸', html('<aside>💡 A3P10 애사이드</aside>', '💡 A3P10 애사이드')).markdown).toBe('💡 A3P10 애사이드‸');
    expect(paste('‸', html('<blockquote><p>A3P03 HTML 인용</p></blockquote>', 'A3P03 HTML 인용')).markdown).toBe('A3P03 HTML 인용‸');
  });
  it('PH02: Notion export callout → paragraphs with the gray background on the text', () => {
    const blocks = htmlToBlocks('<figure class="block-color-gray_background callout" style="white-space:pre-wrap;display:flex"><div style="font-size:1.5em"><span class="icon">💡</span></div><div style="width:100%">노션 내보내기형 콜아웃</div></figure>');
    expect(doc(blocks)).toBe('<span color="gray_bg">💡</span>\n\n<span color="gray_bg">노션 내보내기형 콜아웃</span>');
  });
  it('PH03: <details><summary> → toggle with its child (= A3P02)', () => {
    expect(paste('‸', html('<details><summary>A3P02 토글 제목</summary><p>A3P02 토글 자식</p></details>', 'A3P02 토글 제목\nA3P02 토글 자식')).markdown)
      .toBe('<toggle>\nA3P02 토글 제목\n\nA3P02 토글 자식\n</toggle>');
  });
  it('PH05·PH10: colors dropped, underline and strike kept (= A3P12)', () => {
    expect(paste('‸', html('<p>A3P12 <span style="color:rgb(172,51,41)">빨강</span> <span style="background-color:rgba(255,203,0,0.16)">노랑배경</span> <mark>마크</mark> <u>밑줄</u> <s>취소</s></p>')).markdown)
      .toBe('A3P12 빨강 노랑배경 마크 <u>밑줄</u> <s>취소</s>‸');
    expect(doc(htmlToBlocks('<p style="background-color:rgb(255,247,214)">배경 문단</p><p>둘</p>'))).toBe('배경 문단\n\n둘');
  });
  it('PH06: checkbox list → to-dos; P-7: <ul><li> → bulleted, nested list → children', () => {
    expect(doc(htmlToBlocks('<ul><li><input type="checkbox" checked> 체크 완료</li><li><input type="checkbox"> 체크 미완료</li></ul>'))).toBe('- [x] 체크 완료\n- [ ] 체크 미완료');
    expect(doc(htmlToBlocks('<ul><li>하나<ul><li>안쪽</li></ul></li><li>둘</li></ul><ol type="a"><li>가</li></ol>'))).toBe('- 하나\n  - 안쪽\n- 둘\n\n<ol type="a">\n<li>\n가\n</li>\n</ol>');
  });
  it('PH07: <pre><code> → two empty lines and inline code, not a code block', () => {
    expect(doc(htmlToBlocks('<pre><code class="language-python">print("html")\nx = 1\n</code></pre>'))).toBe('<p />\n\n<p />\n\n<code>print("html")</code><br /><code>x = 1</code>');
  });
  it('PH08: table with a header row', () => {
    expect(doc(htmlToBlocks('<table><tr><th>H머리1</th><th>H머리2</th></tr><tr><td>H값1</td><td>H값2</td></tr></table>'))).toBe('| H머리1 | H머리2 |\n| --- | --- |\n| H값1 | H값2 |');
    expect(doc(htmlToBlocks('<table><tbody><tr><td>a</td></tr><tr><td>b</td></tr></tbody></table>'))).toBe('<table>\n<tr>\n<td>\na\n</td>\n</tr>\n<tr>\n<td>\nb\n</td>\n</tr>\n</table>');
  });
  it('PH09: <h4> heading 4, <hr> divider, paragraph', () => {
    expect(paste('‸', html('<h4>HTML 제목4</h4><hr><p>HTML 문단</p>', 'HTML 제목4\nHTML 문단')).markdown).toBe('#### HTML 제목4\n\n---\n\nHTML 문단');
  });
  it('bold, italic, code and links survive; Google Docs normal-weight wrapper is not bold', () => {
    expect(doc(htmlToBlocks('<b style="font-weight:normal" id="docs-internal-guid-1"><p><span style="font-weight:700">굵게</span> <em>기울임</em> <code>코드</code> <a href="https://e.com">링크</a></p></b>')))
      .toBe('<b>굵게</b> <i>기울임</i> <code>코드</code> [링크](https://e.com)');
  });
  it('whitespace is collapsed and line breaks kept', () => {
    expect(doc(htmlToBlocks('<p>  첫   줄 <br>\n  둘째 줄  </p>\n\n<div>셋</div>'))).toBe('첫 줄<br />둘째 줄\n\n셋');
  });
  it('code-editor HTML (div/span only) loses to the Markdown text', () => {
    const content = clipboardToContent(html('<meta charset="utf-8"><div><div><span># 제목</span></div><div><span>- 목록</span></div></div>', '# 제목\n- 목록'));
    expect(content?.kind).toBe('blocks');
    expect(doc(content!.kind === 'blocks' ? content!.blocks : [])).toBe('# 제목\n\n- 목록');
  });
});

describe('Notion JSON is used first (부록7 §3-3)', () => {
  it('A3P07: hand-made JSON → colored callout and red quote, text/plain ignored', () => {
    const json = JSON.stringify({ blocks: [
      { blockId: 'c', blockSubtree: { __version__: 3, block: {
        c: { value: { id: 'c', type: 'callout', version: 1, alive: true, format: { page_icon: '🧪', block_color: 'orange_background', callout_version: 2 }, content: ['c1'] } },
        c1: { value: { id: 'c1', type: 'text', version: 1, alive: true, properties: { title: [['A3P07 콜아웃 본문']] } } },
      } } },
      { blockId: 'q', blockSubtree: { __version__: 3, block: { q: { value: { id: 'q', type: 'quote', version: 1, alive: true, properties: { title: [['A3P07 빨간 인용']] }, format: { block_color: 'red' } } } } } },
    ], action: 'copy', wasContiguousSelection: true });
    const result = paste('‸', { plain: '<aside>\n🧪\n\nA3P07 콜아웃 본문\n</aside>\n\n> A3P07 빨간 인용', html: '', notionJson: json });
    expect(result.markdown).toBe('<callout icon="🧪" color="orange_bg">\nA3P07 콜아웃 본문\n</callout>\n\n<quote color="red">\nA3P07 빨간 인용\n</quote>');
    expect(result.selected).toEqual(['callout', 'A3P07 빨간 인용']);
  });
  it('broken JSON falls back to the other flavors', () => {
    expect(paste('‸', { plain: '- 하나\n- 둘', html: '', notionJson: '{"blocks":' }).markdown).toBe('- 하나\n- 둘');
  });
  it('text JSON (a range in one line) comes after the blocks JSON, before HTML and text/plain [측정 2026-12-02 메인 세션 M7]', () => {
    const text = JSON.stringify({ blockType: 'text', editing: [['앞 '], ['굵게', [['b']]], [' 뒤']], selection: { startIndex: 2, endIndex: 4 }, action: 'copy' });
    expect(paste('가‸나', { plain: '**다른 글**', html: '<p><i>다른 글</i></p>', notionJson: null, notionText: text }).markdown).toBe('가<b>굵게</b>‸나');
    const blocks = toNotionBlocksJson(notionSchema.nodes.block.create(null, notionSchema.nodes.quote.create(null, notionSchema.text('인용'))));
    expect(paste('‸', { plain: '', html: '', notionJson: blocks, notionText: text }).markdown).toBe('> 인용');
    expect(paste('가‸나', { plain: '다른 글', html: '', notionJson: '{"blocks":', notionText: '{"editing":' }).markdown).toBe('가다른 글‸나');
  });
});

const OP30 = '첫째 문단\n\n- 목록 하나\n- 목록 둘\n\n> 인용 한 줄\n\n둘째 문단';
const OP30_BLOCKS = '첫째 문단\n\n- 목록 하나\n- 목록 둘\n\n> 인용 한 줄\n\n둘째 문단';
const OP30_SELECTED = ['첫째 문단', '목록 하나', '목록 둘', '인용 한 줄', '둘째 문단'];

describe('pasting into containers (추가측정 P-1~P-6, OP30, V1 #12)', () => {
  it('P-1 (a) empty callout line: all blocks become callout children, the empty line is replaced; P-6 block-selected', () => {
    const result = paste('<callout icon="💡">\n첫 줄\n\n‸\n</callout>\n\n끝', plain(OP30));
    expect(result.markdown).toBe(`<callout icon="💡">\n첫 줄\n\n${OP30_BLOCKS}\n</callout>\n\n끝`);
    expect(result.selected).toEqual(OP30_SELECTED);
    expect(result.state.selection).toBeInstanceOf(BlockSelection); // no text caret
  });
  it('P-2 (b) end of the callout first line: not merged, next children', () => {
    expect(paste('<callout icon="💡">\n첫 줄‸\n</callout>', plain(OP30)).markdown).toBe(`<callout icon="💡">\n첫 줄\n\n${OP30_BLOCKS}\n</callout>`);
  });
  it('P-1 (c) empty quote child line and (d) empty child line of an open toggle', () => {
    expect(paste('<quote>\n인용\n\n‸\n</quote>', plain(OP30)).markdown).toBe(`<quote>\n인용\n\n${OP30_BLOCKS}\n</quote>`);
    expect(paste('<toggle>\n토글\n\n‸\n</toggle>', plain(OP30), ['토글']).markdown).toBe(`<toggle>\n토글\n\n${OP30_BLOCKS}\n</toggle>`);
  });
  it('P-3 (e) end of a quote line: quote children; (g) before existing children', () => {
    expect(paste('> 인용‸', plain(OP30)).markdown).toBe(`<quote>\n인용\n\n${OP30_BLOCKS}\n</quote>`);
    expect(paste('<quote>\n인용‸\n\n기존 자식\n</quote>', plain(OP30)).markdown).toBe(`<quote>\n인용\n\n${OP30_BLOCKS}\n\n기존 자식\n</quote>`);
  });
  it('P-4 (f) end of the second callout child: right after it, inside the callout', () => {
    expect(paste('<callout icon="💡">\n첫 줄\n\n둘째 줄‸\n\n셋째 줄\n</callout>', plain(OP30)).markdown)
      .toBe(`<callout icon="💡">\n첫 줄\n\n둘째 줄\n\n${OP30_BLOCKS}\n\n셋째 줄\n</callout>`);
  });
  it('P-5 (h) end of an open toggle title: after the toggle, same depth', () => {
    const result = paste('<toggle>\n토글‸\n\n자식\n</toggle>\n\n끝', plain(OP30), ['토글']);
    expect(result.markdown).toBe(`<toggle>\n토글\n\n자식\n</toggle>\n\n${OP30_BLOCKS}\n\n끝`);
    expect(result.selected).toEqual(OP30_SELECTED);
  });
  it('OP30 html: <p>, <ul><li>, <p> into an empty callout line', () => {
    expect(paste('<callout icon="💡">\n첫 줄\n\n‸\n</callout>', html('<p>첫째</p><ul><li>목록</li></ul><p>둘째</p>', '첫째\n목록\n둘째')).markdown)
      .toBe('<callout icon="💡">\n첫 줄\n\n첫째\n\n- 목록\n\n둘째\n</callout>');
  });
  it('a top-level empty paragraph is replaced (BL08 setup)', () => {
    expect(paste('위\n\n‸\n\n아래', plain('- 하나\n- 둘')).markdown).toBe('위\n\n- 하나\n- 둘\n\n아래');
  });
});

describe('other targets (inference where the REA has no measurement)', () => {
  it('mid-line: the line splits around the pasted blocks; the tail keeps the children', () => {
    expect(paste('- 앞‸뒤\n  - 자식', plain('하나\n\n둘')).markdown).toBe('- 앞\n\n하나\n\n둘\n\n- 뒤\n  - 자식');
  });
  it('line start: above the line; empty list item: after it', () => {
    expect(paste('‸글', plain('하나\n\n둘')).markdown).toBe('하나\n\n둘\n\n글');
    expect(paste('- ‸', plain('하나\n\n둘')).markdown).toBe('<ul>\n<li></li>\n</ul>\n\n하나\n\n둘');
  });
  it('a text range is replaced', () => {
    expect(paste('가‸나다‸라', plain('X')).markdown).toBe('가X‸라');
  });
  it('blocks selected: pasted below the last selected block and selected', () => {
    const state = run(blockSelect(stateOf('하나\n\n둘\n\n셋'), '하나', '둘'), pasteCommand(plain('새1\n\n새2')));
    expect(md(state)).toBe('하나\n\n둘\n\n새1\n\n새2\n\n셋');
    expect(selected(state)).toEqual(['새1', '새2']);
  });
  it('code block and equation take the text literally', () => {
    expect(paste('```js\na‸b\n```', plain('# x\n<y>\n')).markdown).toBe('```js\na# x\n<y>\n‸b\n```');
    expect(paste('$$\nx‸\n$$', html('<b>+1</b>', '+1')).markdown).toBe('$$\nx+1‸\n$$');
  });
  it('table cell: blocks flatten to one line with breaks', () => {
    const state = stateOf('| 가 | 나 |\n| --- | --- |\n| 다 | 라 |');
    let pos = 0;
    state.doc.descendants((node, at) => { if (node.type.name === 'table_cell' && node.textContent === '라') pos = at + 2; return true; });
    const next = run(state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos))), pasteCommand(plain('- 하나\n- 둘')));
    expect(md(next)).toBe('| 가 | 나 |\n| --- | --- |\n| 다 | 라하나<br />둘‸ |');
  });
  it('nothing to paste: no change', () => {
    const state = stateOf('글‸');
    expect(run(state, pasteCommand(plain('  \n'))).handled).toBe(false);
    expect(plainToContent('')).toBeNull();
  });
});
