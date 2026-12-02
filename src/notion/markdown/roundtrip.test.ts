import { describe, expect, it } from 'vitest';
import type { Attrs, Node as PMNode } from '@milkdown/kit/prose/model';
import { notionSchema as schema } from '../schema';
import { parseInline, parseNotionMarkdown, serializeNotionMarkdown } from '.';
import { outline, withoutIds } from './outline';
import page6a from './fixtures/notion-6a-page.md?raw';
import calloutQuote from './fixtures/notion-callout-quote.md?raw';
import listsKeys from './fixtures/notion-lists-keys.md?raw';
import blocks6d from './fixtures/notion-6d-blocks.md?raw';
import media6b from './fixtures/notion-6b-media.md?raw';
import emptyBlocks from './fixtures/notion-empty-blocks.md?raw';

// Fixtures are verbatim Notion MCP `notion-fetch` outputs from the REA raw data (200 Work/QA):
//   notion-6a-page      CL_REA_6A/r00_mcp_nfm.md (whole page)
//   notion-callout-quote CL_REA_추가측정_raw g1/mcp_fetch_1·2, g2/mcp_0*, g3/mcp_0*, v1/mcp_excerpts, v3/mcp_final_v3 (regions)
//   notion-lists-keys   g5/mcp_fetch1·2·4, g4/mcp_ti_x·mcp_d_m_k_r·mcp_sl74, v2/mcp_fetch2 (regions)
//   notion-6d-blocks    CL_REA_6D/mcp_samples.json (complete samples only)
//   notion-6b-media     CL_REA_6B/mcp_fetch_final.md ("Sxx:" labels removed, Notion ids zeroed)
//   notion-empty-blocks 추가측정 §3-11 D-14, V1 #15, G5 HV15 empty-block notations
const fixtures: Record<string, string> = { page6a, calloutQuote, listsKeys, blocks6d, media6b, emptyBlocks };

describe('실제 Notion 출력 왕복', () => {
  for (const [name, source] of Object.entries(fixtures)) {
    it(`${name}: 읽고 다시 쓰면 바이트 단위로 같다`, () => {
      const doc = parseNotionMarkdown(source);
      doc.check();
      expect(serializeNotionMarkdown(doc)).toBe(source);
    });
  }

  it('6A 페이지 구조', () => {
    expect(outline(parseNotionMarkdown(page6a))).toBe([
      'paragraph "REA-A 측정용 하위 페이지입니다. 페이지 틀과 페이지 메뉴 기능을 측정합니다."',
      'heading level=2 "A 기준 제목"',
      'paragraph "A 기준 문단입니다. 이 문단은 글꼴과 너비 옵션의 치수를 재기 위한 문장입니다."',
      'bulleted "A 목록"',
      'quote "A 인용"',
      'callout color=gray_bg icon=💡',
      '  paragraph "A 콜아웃"',
      'heading level=1 "A 제목1"',
      'heading level=3 "A 제목3"',
      'heading level=4 "A 제목4"',
      'paragraph "A 서식 문단: {b:굵게} {i:기울임} {s:취소선} {u:밑줄} {code:인라인 코드} {link(https://example.com):링크} {red:빨강 글자} {yellow_bg:노랑 배경} {$:E=mc^2} {raw:<date start=\\"2026-12-01\\" />}"',
      'numbered "A 번호 목록 하나"',
      'numbered "A 번호 목록 둘"',
      '  numbered "A 번호 하위"',
      'bulleted "A 글머리 상위"',
      '  bulleted "A 글머리 하위"',
      'todo "A 할 일"',
      'todo checked=true "A 완료 할 일"',
      'toggle "A 토글"',
      '  paragraph "A 토글 자식"',
      'code_block language=py "print(\\"A 코드\\")"',
      'divider',
      'equation "a^2+b^2=c^2"',
      'table',
      '  | A 머리1 | A 머리2 |',
      '  | A 칸1 | A 칸2 |',
      'column_list',
      '  column',
      '    paragraph "A 왼쪽 열"',
      '  column',
      '    paragraph "A 오른쪽 열"',
      'toc',
      'paragraph color=blue "A 파란 문단"',
      'heading level=2 toggle=true "A 토글 제목2"',
      '  paragraph "A 토글 제목 자식"',
      'callout color=blue_bg icon=✅',
      '  paragraph "A 파란 콜아웃 첫 줄"',
      '  bulleted "A 콜아웃 안 목록"',
      'paragraph ""',
      'paragraph "A 줄바꿈 문단 첫 줄⏎A 줄바꿈 둘째 줄"',
      'heading level=2 "A 마지막 제목"',
      'paragraph "A 마지막 문단입니다."',
    ].join('\n'));
  });

  it('콜아웃·인용 구조 (추가측정 §3-1·§3-2 저장 표기)', () => {
    const text = outline(parseNotionMarkdown(calloutQuote));
    for (const expected of [
      'callout icon=💡\n  paragraph "G1-S3 첫 줄⏎G1-S3 다음 줄"',
      'callout icon=💡\n  paragraph "G1 KX52-3a C FRONT"\n  paragraph "BACK"\n    paragraph "G1 KX52-3a G 손자"\n  paragraph "G1 KX52-3a K1 자식1"',
      'callout icon=💡\n  paragraph ""\n  paragraph "G1 KX53-2a C 첫줄"',
      'paragraph "G1 KX54-1a P 앞 문단"\ncallout icon=💡\nparagraph ""',
      'paragraph "G1 KX59-s1 P 부모 문단"\n  callout icon=💡\n    paragraph "G1 KX59-s1 C 첫줄"',
      'quote "G2-KX41c 인용맨앞"\n  paragraph "G2-KX41c 자식1"',
      'quote ""\n  paragraph "G2-KX45e 자식2"',
      'quote "G2-KX50a 인용끝"\nparagraph ""\n  paragraph "G2-KX50a 자식1"',
      'callout icon=/icons/heart_blue.svg\n  paragraph color=red "G2-TI11a 빨간문단"',
      'quote ""\n  bulleted "G2-MD18c 인용"',
      'toggle "G2-MD18i 토글"\n  toggle "G2-MD18i 토글자식"',
      'heading level=3 "1. G2-MD18m 제목"',
      'callout icon=🔥\n  paragraph "G3-BL04-s1 슬래시 전환 대상 "',
      'callout\n  paragraph "G3-BL02m1 아이콘 속성 없는 MCP 콜아웃"',
      'callout icon=💡\n  paragraph "G3-BL05a 콜아웃 첫 줄"\n  heading level=2 "G3-BL05a 콜아웃 안 제목2"',
      'quote "하나"\n  paragraph "둘"',
      'callout icon=🔥\n  quote "V3-C05a 인용 전환 대상"',
      'quote color=blue_bg "V1-07k1 색인용앞부분"',
    ]) expect(text).toContain(expected);
  });

  it('목록 구조 (추가측정 §3-6, 2칸·3칸 자식, 목록 안 <p>)', () => {
    const text = outline(parseNotionMarkdown(listsKeys));
    for (const expected of [
      'bulleted "G5-OP21e-A"\n  bulleted "G5-OP21e-B1"\nbulleted "G5-OP21e-B2"\n  bulleted "G5-OP21e-B2c 기존자식"\n  bulleted "G5-OP21e-B3"',
      'numbered "G5-KX18c-N0 첫항목"\nnumbered "G5-KX18c-N 앞부분"\nnumbered "뒤부분"\nnumbered "G5-KX18c-N9 끝항목"',
      'todo checked=true "G5-KX18e-T 앞부분"\ntodo "뒤부분"',
      'bulleted "G5-KX21e-A 1단"\n  bulleted "G5-KX21e-B 2단"\n    bulleted "G5-KX21e-C 3단"',
      'bulleted "G5-KX21g-A 부모"\n  bulleted "G5-KX21g-B1 자식1"\n  paragraph "G5-KX21g-mk"\n  bulleted "G5-KX21g-B2 자식2"',
      'code_block language=javascript "G5-KX72i-L1\\nG5-KX72i-L2\\n\\n\\n"',
      'bulleted "G5-KX25e-A 부모"\n  paragraph "G5-KX25e-B1 자식1"\n  bulleted "G5-KX25e-B2 자식2"',
      'paragraph "- G5-KX24n22-mk"\nparagraph "[] G5-KX24n24-mk"\nheading level=1 ""\nheading level=2 ""\nbulleted ""',
      'bulleted "G4-RpDa 부모 항목"\n  bulleted ""\n  paragraph ""',
      'numbered "NA"\n  numbered "NB"',
      'todo "TA"\n  todo "TB"',
      'heading color=blue_bg level=1 "G4-TI01a 블록메뉴 전환 {b:굵게} {red:빨강} 문단"',
      'numbered color=blue_bg "G4-TI06a 블록메뉴 전환 {b:굵게} {red:빨강} 문단"',
      'todo color=blue_bg "G4-TI07a',
      'bulleted color=blue_bg "G4-XPba 부모 {b:굵게} {red:빨강} 문단"\n  paragraph "G4-XPba 자식1"\n  paragraph "G4-XPba 자식2"',
      'column_list\n  column\n    paragraph "G4-T19a 전환 {b:굵게} {red:빨강} 문단"\n  column\n    paragraph ""',
    ]) expect(text).toContain(expected);
  });

  it('6D: 표 빈 칸, 탭 들여쓴 코드, <ol type="a"> 뒤 "2." 이어짐, 열 비율', () => {
    const text = outline(parseNotionMarkdown(blocks6d));
    expect(text).toContain('table\n  | D 조작 1 | D 조작 2 | D 조작 3 |  |\n  | D 가 | D 나 | D 다 |  |\n  | D 라 | D 마 | D 바 |  |\n  |  |  |  |  |');
    expect(text).toContain('code_block language=javascript "const color = 1;\\n\\ta\\n\\t\\tb\\n\\tc{\\n\\t"');
    expect(text).toContain('numbered format=a "D 번호 1"\nnumbered "D 번호 2"\nnumbered "D 번호 3"');
    expect(text).toContain('column_list\n  column ratio=56.25\n    paragraph "D 왼쪽"\n  column ratio=50\n    paragraph "D 오른쪽"');
    expect(text).toContain('toc color=blue_bg');
    expect(text).toContain('raw label=탭 "<tabs>');
  });

  it('빈 블록 표기 (추가측정 §3-11 D-14)', () => {
    expect(outline(parseNotionMarkdown(emptyBlocks))).toBe([
      'todo ""', 'bulleted ""', 'numbered ""', 'quote ""', 'toggle ""', 'code_block language=txt ""', 'paragraph ""',
      'callout icon=💡', '  paragraph ""', 'quote "G2-HV14 인용제목"', '  paragraph ""', 'heading level=1 ""', 'heading level=2 ""', 'callout icon=💡',
    ].join('\n'));
  });
});

// Every block type, colors, nesting three deep, callout with list children, quote with children, toggle heading
// with children, columns, inline mark combinations, escapes and Korean — written in many non-canonical forms.
const CORPUS = `---
title: 시험 문서
tags: [a, b]
---

# 제목 {color="blue"}

본문 **굵게**와 *기울임*, ~~취소~~, \`코드\`, [링크](https://example.com), <span color="red_bg">배경</span>, $x^2$.
둘째 줄은 같은 문단입니다.

Setext 제목
===

* 별 목록
+ 더하기 목록
  1) 번호 자식
     - 손자
       - 증손자

- [ ] 할 일
\t- [x] 탭 자식

> 인용 첫 줄
> 둘째 줄
>
> 인용 자식 문단

<callout icon="💡" color="yellow_bg">
콜아웃 첫 줄

- 콜아웃 목록 하나
- 콜아웃 목록 둘
  - 깊이 둘
    - 깊이 셋
</callout>

<toggle heading="h3" color="green">
토글 제목3

<quote>
안쪽 인용

<toggle>
안쪽 토글

<p color="pink_bg">
3단 깊이 문단

- 4단 목록
</p>
</toggle>
</quote>
</toggle>

<details>
<summary>접은 내용</summary>

안쪽 **서식**
</details>

<aside>
🚀 내보내기 콜아웃
</aside>

~~~python
def f():
    return "\`\`\`"
~~~

$$
\\int_0^1 x\\,dx
$$

| 이름 | 값 |
|:---|---:|
| 파이프 \\| 문자 | \`코드\\|안\` |
| 짧은 행 |

<columns>
<column ratio="30">
왼쪽 <b>굵게</b>
</column>
<column ratio="70">
- 오른쪽 목록

![그림](https://example.com/a.png)
</column>
</columns>

<table-of-contents color="gray" />

<!-- 주석 -->

<page url="https://app.notion.com/p/x">하위</page>

***

이스케이프: \\# \\> \\- 1\\. \\[\\] \\* \\_ \\\` \\$ \\< \\\\ 와 &lt;태그&gt;

<b><i>굵은 기울임</i></b> <span color="purple"><u><s>보라 밑줄 취소</s></u></span> [<code>코드 링크</code>](https://e.com/a_b) 한글 끝 <mention url="https://app.notion.com/p/y">멘션</mention>
`;

describe('왕복 안정성 — 코퍼스', () => {
  it('serialize(parse(serialize(x))) === serialize(x), 구조 손실 없음', () => {
    const first = parseNotionMarkdown(CORPUS);
    first.check();
    const once = serializeNotionMarkdown(first);
    const second = parseNotionMarkdown(once);
    expect(serializeNotionMarkdown(second)).toBe(once);
    expect(withoutIds(second)).toEqual(withoutIds(first));
  });

  it('코퍼스 구조', () => {
    const text = outline(parseNotionMarkdown(CORPUS));
    for (const expected of [
      'raw label=문서 속성 "---\\ntitle: 시험 문서\\ntags: [a, b]\\n---"',
      'heading color=blue level=1 "제목"',
      'paragraph "본문 {b:굵게}와 {i:기울임}, {s:취소}, {code:코드}, {link(https://example.com):링크}, {red_bg:배경}, {$:x^2}.⏎둘째 줄은 같은 문단입니다."',
      'heading level=1 "Setext 제목"',
      'bulleted "별 목록"\nbulleted "더하기 목록"\n  numbered "번호 자식"\n    bulleted "손자"\n      bulleted "증손자"',
      'todo "할 일"\n  todo checked=true "탭 자식"',
      'quote "인용 첫 줄⏎둘째 줄"\n  paragraph "인용 자식 문단"',
      'callout color=yellow_bg icon=💡\n  paragraph "콜아웃 첫 줄"\n  bulleted "콜아웃 목록 하나"\n  bulleted "콜아웃 목록 둘"\n    bulleted "깊이 둘"\n      bulleted "깊이 셋"',
      'heading color=green level=3 toggle=true "토글 제목3"\n  quote "안쪽 인용"\n    toggle "안쪽 토글"\n      paragraph color=pink_bg "3단 깊이 문단"\n        bulleted "4단 목록"',
      'toggle "접은 내용"\n  paragraph "안쪽 {b:서식}"',
      'callout icon=🚀\n  paragraph "내보내기 콜아웃"',
      'code_block language=python "def f():\\n    return \\"```\\""',
      'equation "\\\\int_0^1 x\\\\,dx"',
      'table\n  | 이름 | 값 |\n  | 파이프 | 문자 | {code:코드|안} |\n  | 짧은 행 |  |',
      'column_list\n  column ratio=30\n    paragraph "왼쪽 {b:굵게}"\n  column ratio=70\n    bulleted "오른쪽 목록"\n    image src=https://example.com/a.png caption=그림',
      'toc color=gray',
      'raw label=주석 "<!-- 주석 -->"',
      'raw label=페이지 "<page url=\\"https://app.notion.com/p/x\\">하위</page>"',
      'divider',
      'paragraph "이스케이프: # > - 1. [] * _ ` $ < \\\\ 와 <태그>"',
      'paragraph "{b,i:굵은 기울임} {purple,u,s:보라 밑줄 취소} {link(https://e.com/a_b),code:코드 링크} 한글 끝 {raw:<mention url=\\"https://app.notion.com/p/y\\">멘션</mention>}"',
    ]) expect(text).toContain(expected);
  });
});

// Model → text → model identity for trees built directly (what the editor produces).
type Spec = [type: string, attrs?: Attrs | null, text?: string, children?: Spec[]];
function build(specs: Spec[]): PMNode {
  const make = ([type, attrs = null, text = '', children = []]: Spec): PMNode => {
    const nodeType = schema.nodes[type];
    const content = type === 'code_block' || type === 'equation' ? (text ? [schema.text(text)] : []) : nodeType.inlineContent ? parseInline(text) : [];
    const node = nodeType.create(attrs, content);
    return schema.nodes.block.create(null, children.length ? [node, schema.nodes.children.create(null, children.map(make))] : [node]);
  };
  return schema.nodes.doc.create(null, specs.map(make));
}
function identity(specs: Spec[]) {
  const doc = build(specs);
  doc.check();
  const text = serializeNotionMarkdown(doc);
  const back = parseNotionMarkdown(text);
  expect(withoutIds(back), text).toEqual(withoutIds(doc));
  expect(serializeNotionMarkdown(back)).toBe(text);
  return text;
}

describe('왕복 안정성 — 편집기가 만드는 모델', () => {
  const containers = ['paragraph', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout'];
  it('7종 컨테이너 × 3단 중첩, 모든 조합', () => {
    for (const a of containers) for (const b of containers) for (const c of containers) {
      identity([[a, null, `${a} 1`, [[b, null, `${b} 2`, [[c, null, `${c} 3`, [['paragraph', null, '4단']]], ['paragraph', null, '형제']]]]], ['paragraph', null, '뒤']]);
    }
  });

  it('색이 있는 모든 블록과 빈 블록', () => {
    const colors = ['red', 'blue_bg'];
    for (const color of colors) {
      identity([
        ['paragraph', { color }, '문단'], ['heading', { color, level: 2 }, '제목'], ['heading', { color, level: 3, toggle: true }, '토글 제목', [['paragraph', null, '자식']]],
        ['bulleted', { color }, '글머리'], ['numbered', { color, format: 'i' }, '번호'], ['todo', { color, checked: true }, '할 일'], ['toggle', { color }, '토글'],
        ['quote', { color }, '인용'], ['callout', { color, icon: '💡' }, '', [['paragraph', null, '안']]], ['equation', { color }, 'x^2'],
        ['image', { color, src: 'a b.png', caption: '캡 [션] <b>' }], ['toc', { color }],
      ]);
    }
    identity([
      ['paragraph'], ['heading', { level: 1 }], ['bulleted'], ['numbered'], ['todo'], ['todo', { checked: true }], ['toggle'], ['quote'], ['callout'],
      ['callout', { icon: '🔥' }], ['code_block', { language: 'txt' }], ['equation'], ['divider'], ['heading', { level: 2, toggle: true }],
      ['paragraph', { color: 'red' }], ['bulleted', { color: 'red' }], ['quote', { color: 'red' }], ['paragraph'],
    ]);
  });

  it('번호 목록: 위치 번호, 형식, 중간의 태그형 항목은 start', () => {
    const text = identity([['numbered', null, 'a'], ['numbered', { color: 'red' }, 'b'], ['numbered', { format: 'a' }, 'c'], ['numbered', null, 'd', [['numbered', null, 'e']]], ['paragraph', null, 'x'], ['numbered', null, 'f']]);
    expect(text).toBe('1. a\n<ol start="2">\n<li color="red">\nb\n</li>\n</ol>\n<ol type="a" start="3">\n<li>\nc\n</li>\n</ol>\n4. d\n   1. e\n\nx\n\n1. f\n');
  });

  it('앞뒤 공백·줄바꿈만 있는 글은 태그형으로 정확히 보존 (Notion: 끝 공백 → <p>)', () => {
    const doc = schema.nodes.doc.create(null, ['paragraph', 'bulleted', 'numbered', 'todo', 'quote', 'heading', 'toggle'].map(type =>
      schema.nodes.block.create(null, [schema.nodes[type].create(null, [schema.text(' 앞뒤 공백 ')])])));
    const text = serializeNotionMarkdown(doc);
    expect(text.startsWith('<p>\n 앞뒤 공백 \n</p>\n\n<ul>\n<li>\n 앞뒤 공백 \n</li>\n</ul>')).toBe(true);
    expect(withoutIds(parseNotionMarkdown(text))).toEqual(withoutIds(doc));
    const breaks = schema.nodes.doc.create(null, [schema.nodes.block.create(null, [schema.nodes.paragraph.create(null, [schema.nodes.hard_break.create()])])]);
    expect(serializeNotionMarkdown(breaks)).toBe('<p>\n<br />\n</p>\n');
    expect(withoutIds(parseNotionMarkdown(serializeNotionMarkdown(breaks)))).toEqual(withoutIds(breaks));
  });

  it('블록 기호처럼 보이는 글은 이스케이프되어 글로 남는다', () => {
    const texts = ['# 제목 아님', '> 인용 아님', '- 목록 아님', '+ 목록 아님', '1. 번호 아님', '2) 번호 아님', '---', '***', '- - -', '--', '```', '~~~', '$$', '<p />', '<callout>', '![a](b)', '| a |', '[ ] 할 일 아님', '{color="red"}', '\\', '<br />'];
    for (const text of texts) {
      for (const type of ['paragraph', 'quote', 'bulleted', 'numbered', 'todo', 'heading', 'toggle']) {
        const doc = schema.nodes.doc.create(null, [schema.nodes.block.create(null, [schema.nodes[type].create(type === 'heading' ? { level: 2 } : null, schema.text(text))])]);
        const out = serializeNotionMarkdown(doc);
        expect(withoutIds(parseNotionMarkdown(out)), `${type}: ${out}`).toEqual(withoutIds(doc));
      }
    }
  });

  it('제목·코드·구분선 등 자식 불가 블록의 자식은 뒤 형제로 쓴다', () => {
    const doc = build([['heading', { level: 2 }, '제목', [['paragraph', null, '자식']]], ['code_block', { language: 'js' }, 'x', [['paragraph', null, '코드 자식']]]]);
    expect(serializeNotionMarkdown(doc)).toBe('## 제목\n\n자식\n\n```js\nx\n```\n\n코드 자식\n');
  });

  it('표: pipe ↔ 스타일 선택과 셀 이스케이프', () => {
    const row = (...cells: string[]) => schema.nodes.table_row.create(null, cells.map(text => schema.nodes.table_cell.create(null, parseInline(text))));
    const table = (attrs: Attrs | null, rows: PMNode[]) => schema.nodes.doc.create(null, [schema.nodes.block.create(null, [schema.nodes.table.create(attrs, rows)])]);
    for (const doc of [
      table(null, [row('a', 'b|c'), row('<code>x|y</code>', '**굵게**<br />줄')]),
      table({ headerRow: false }, [row('a', 'b'), row('c', '')]),
      table({ headerColumn: true }, [row('a', 'b|c'), row('', 'd')]),
    ]) {
      const text = serializeNotionMarkdown(doc);
      expect(withoutIds(parseNotionMarkdown(text)), text).toEqual(withoutIds(doc));
    }
    expect(serializeNotionMarkdown(table(null, [row('a', 'b|c'), row('<code>x|y</code>', 'd')]))).toBe('| a | b\\|c |\n| --- | --- |\n| <code>x\\|y</code> | d |\n');
  });

  it('다단: 열 비율, 빈 열은 <p />', () => {
    const doc = build([['column_list', null, '', [['column', { ratio: 40 }, '', [['paragraph', null, '왼쪽'], ['bulleted', null, '목록']]], ['column', { ratio: 60 }, '', [['paragraph']]]]]]);
    expect(identity([['column_list', null, '', [['column', { ratio: 40 }, '', [['paragraph', null, '왼쪽'], ['bulleted', null, '목록']]], ['column', { ratio: 60 }, '', [['paragraph']]]]]]))
      .toBe('<columns>\n<column ratio="40">\n왼쪽\n\n- 목록\n</column>\n<column ratio="60">\n<p />\n</column>\n</columns>\n');
    expect(doc.childCount).toBe(1);
  });
});

describe('왕복 안정성 — 무작위 블록 나무 (300건)', () => {
  it('모든 종류·색·4단 중첩이 model → text → model 로 같다', () => {
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
    const texts = ['글', '<b>굵게</b> 끝', ' 앞공백', '끝공백 ', '', '- 대시', '1. 번호', '<br />', '`코드`', '$x$', '\\\\', '# 샵', '> 꺾쇠', '[] 괄호', '<mention url="u">m</mention>'];
    const leaves: [string, Attrs][] = [['code_block', { language: 'js' }], ['equation', {}], ['divider', {}], ['image', { src: 'a.png', caption: 'c' }], ['toc', {}], ['raw', { source: '<page url="u">p</page>', label: '페이지' }], ['heading', { level: 2 }], ['heading', { level: 3, toggle: true }]];
    const make = (depth: number): PMNode => {
      const color = pick([null, null, 'red', 'blue_bg']);
      let node: PMNode, kids: PMNode[] = [];
      if (depth > 3 || random() < 0.3) {
        const [type, attrs] = pick(leaves);
        const colorable = !['code_block', 'divider', 'raw'].includes(type);
        node = schema.nodes[type].create({ ...attrs, color: colorable ? color : null }, type === 'code_block' ? [schema.text('x\n```\ny')] : type === 'equation' ? [schema.text('a^2')] : type === 'heading' ? parseInline(pick(texts)) : []);
        if (node.attrs.toggle && random() < 0.5) kids = [make(depth + 1)];
      } else {
        const type = pick(['paragraph', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout']);
        const attrs: Attrs = { color, ...(type === 'todo' ? { checked: random() < 0.5 } : {}), ...(type === 'numbered' ? { format: pick([null, null, 'a', 'i']) } : {}), ...(type === 'callout' ? { icon: pick(['', '💡', '/icons/robot_gray.svg']) } : {}) };
        node = schema.nodes[type].create(attrs, type === 'callout' ? [] : parseInline(pick(texts)));
        kids = Array.from({ length: Math.floor(random() * 3) }, () => make(depth + 1));
      }
      return schema.nodes.block.create(null, kids.length ? [node, schema.nodes.children.create(null, kids)] : [node]);
    };
    for (let n = 0; n < 300; n++) {
      const doc = schema.nodes.doc.create(null, Array.from({ length: 1 + Math.floor(random() * 4) }, () => make(0)));
      const text = serializeNotionMarkdown(doc);
      if (text === '') continue; // a lone empty paragraph is an empty file
      const back = parseNotionMarkdown(text);
      expect(withoutIds(back), text).toEqual(withoutIds(doc));
      expect(serializeNotionMarkdown(back)).toBe(text);
    }
  });

  it('코드·구분선·raw의 블록 색은 v2 표기가 없어 쓰지 않는다 (알려진 손실)', () => {
    const doc = build([['code_block', { color: 'red', language: 'js' }, 'x'], ['divider', { color: 'red' }]]);
    expect(serializeNotionMarkdown(doc)).toBe('```js\nx\n```\n\n---\n');
  });
});

// Saves that changed a document (W11 실문서 점검, W13 corpus.test.ts·체계 점검): table children of list items, and raw
// blocks the editor moved where their source reads back as something else.
describe('저장 안정성 — 목록 자식 표, 옮긴 raw 블록 (회귀)', () => {
  const read = (source: string) => { const doc = parseNotionMarkdown(source); doc.check(); return outline(doc); };
  const twice = (source: string) => {
    const once = serializeNotionMarkdown(parseNotionMarkdown(source));
    expect(serializeNotionMarkdown(parseNotionMarkdown(once))).toBe(once);
    return once;
  };
  const blk = (node: PMNode, kids: PMNode[] = []) => schema.nodes.block.create(null, kids.length ? [node, schema.nodes.children.create(null, kids)] : [node]);
  const textBlock = (type: string, attrs: Attrs | null, text: string, kids: PMNode[] = []) => blk(schema.nodes[type].create(attrs, parseInline(text)), kids);
  const row = (...cells: string[]) => schema.nodes.table_row.create(null, cells.map(text => schema.nodes.table_cell.create(null, parseInline(text))));
  const raw = (source: string, label: string) => blk(schema.nodes.raw.create({ source, label }));

  it('목록 항목의 자식 pipe 표는 두 번 저장해도 항목 제목에 흡수되지 않는다 (부록2 §5-1 목록 자식 2칸·3칸)', () => {
    // As written by hand (no blank line after the table) and as saved (blocks of different types: one blank line).
    const handWritten = '- 키 대응:\n  | 키 | 바뀌는 블록 |\n  | --- | --- |\n  | 0 | 텍스트 |\n  - 현재 블록을 바꿉니다.\n- 다음 항목\n\n1. 번호\n   | a | b |\n   | --- | --- |\n\n- [ ] 할 일\n  | c | d |\n  | --- | --- |\n';
    const source = handWritten.replace('텍스트 |\n', '텍스트 |\n\n');
    expect(read(handWritten)).toBe(read(source));
    expect(read(source)).toBe([
      'bulleted "키 대응:"', '  table', '    | 키 | 바뀌는 블록 |', '    | 0 | 텍스트 |', '  bulleted "현재 블록을 바꿉니다."', 'bulleted "다음 항목"',
      'numbered "번호"', '  table', '    | a | b |', 'todo "할 일"', '  table', '    | c | d |',
    ].join('\n'));
    expect(twice(source)).toBe(source);
  });

  it('GFM: 표는 목록·인용 제목의 이어지는 줄을 끊고, 목록 기호로 시작하는 줄은 표 머리가 아니다', () => {
    expect(read('- 설명 첫 줄\n  둘째 줄\n  | a | b |\n  | --- | --- |')).toBe('bulleted "설명 첫 줄⏎둘째 줄"\n  table\n    | a | b |');
    expect(read('> 인용\n> | a | b |\n> | --- | --- |')).toBe('quote "인용"\n  table\n    | a | b |');
    expect(read('- a | b | c\n- | --- | --- |')).toBe('bulleted "a | b | c"\nbulleted "| --- | --- |"');
    expect(read('문단\n| a | b |\n| --- | --- |')).toBe('paragraph "문단"\ntable\n  | a | b |');
  });

  it('자식을 갖는 모든 블록 × 모든 블록 종류(표·코드·수식·그림·목차·raw·열 포함)를 자식으로: model → text → model', () => {
    const leaves: (() => PMNode)[] = [
      () => textBlock('paragraph', null, '문단'), () => textBlock('paragraph', null, ''), () => textBlock('heading', { level: 1 }, '제목'),
      () => textBlock('heading', { level: 2, toggle: true }, '토글 제목', [textBlock('paragraph', null, '안')]),
      () => textBlock('bulleted', null, '글머리'), () => textBlock('numbered', null, '번호'), () => textBlock('todo', { checked: true }, '할 일'),
      () => textBlock('toggle', null, '토글'), () => textBlock('quote', null, '인용'),
      () => blk(schema.nodes.callout.create({ icon: '💡' }), [textBlock('paragraph', null, '콜아웃')]),
      () => blk(schema.nodes.code_block.create({ language: 'js' }, schema.text('x = 1'))), () => blk(schema.nodes.equation.create(null, schema.text('a^2'))),
      () => blk(schema.nodes.divider.create()), () => blk(schema.nodes.image.create({ src: 'a.png', caption: '그림' })), () => blk(schema.nodes.toc.create()),
      () => blk(schema.nodes.table.create(null, [row('키', '값'), row('0', '텍스트')])),
      () => blk(schema.nodes.table.create({ headerColumn: true }, [row('키', '값'), row('0', '')])),
      () => blk(schema.nodes.table.create({ headerRow: false }, [row('a', 'b')])),
      () => raw('<page url="u">p</page>', '페이지'), () => raw('<!-- 주석 -->', '주석'), () => raw('[a]: https://x.com', '링크 정의'),
      () => raw('[^1]: 각주', '각주 정의'), () => raw('::: note\n안\n:::', '확장 블록'),
      () => blk(schema.nodes.column_list.create(), [0, 1].map(k => blk(schema.nodes.column.create({ ratio: 50 }), [textBlock('paragraph', null, `열${k}`)]))),
    ];
    const parents: ((kids: PMNode[]) => PMNode)[] = [
      kids => textBlock('bulleted', null, '부모', kids), kids => textBlock('bulleted', null, '', kids), kids => textBlock('bulleted', { color: 'red' }, '부모', kids),
      kids => textBlock('numbered', null, '부모', kids), kids => textBlock('todo', null, '부모', kids), kids => textBlock('todo', null, '', kids),
      kids => textBlock('paragraph', null, '부모', kids), kids => textBlock('toggle', null, '부모', kids), kids => textBlock('quote', null, '부모', kids),
      kids => textBlock('quote', null, '', kids), kids => blk(schema.nodes.callout.create({ icon: '💡' }), kids),
      kids => textBlock('heading', { level: 3, toggle: true }, '부모', kids),
    ];
    for (const parent of parents) for (const leaf of leaves) {
      for (const kids of [[leaf()], [leaf(), textBlock('paragraph', null, '뒤')], [textBlock('bulleted', null, '앞'), leaf()], [leaf(), leaf()]]) {
        const doc = schema.nodes.doc.create(null, [parent(kids), textBlock('bulleted', null, '다음'), textBlock('paragraph', null, '끝')]);
        doc.check();
        const text = serializeNotionMarkdown(doc);
        const back = parseNotionMarkdown(text);
        expect(withoutIds(back), text).toEqual(withoutIds(doc));
        expect(serializeNotionMarkdown(back)).toBe(text);
      }
    }
  });

  it('그림 설명의 < 는 \\< 로 써서 감싼 토글을 닫지 않는다', () => {
    const doc = schema.nodes.doc.create(null, [textBlock('toggle', null, '토글', [blk(schema.nodes.image.create({ src: 'a.png', caption: '</toggle> <b>' }))])]);
    const text = serializeNotionMarkdown(doc);
    expect(text).toBe('<toggle>\n토글\n\n![\\</toggle> \\<b>](a.png)\n</toggle>\n');
    expect(withoutIds(parseNotionMarkdown(text))).toEqual(withoutIds(doc));
  });

  it('옮긴 들여쓴 코드: 목록 안·목록 바로 뒤·각주 뒤면 펜스 코드로 써서 글을 지키고, 제자리면 원문 그대로', () => {
    const code = () => raw('    a\n\n\t  b', '들여쓴 코드');
    const save = (blocks: PMNode[]) => serializeNotionMarkdown(schema.nodes.doc.create(null, blocks));
    expect(save([textBlock('bulleted', null, '항목', [code()])])).toBe('- 항목\n  ```\n  a\n\n    b\n  ```\n');
    expect(save([textBlock('bulleted', null, '항목'), code()])).toBe('- 항목\n\n```\na\n\n  b\n```\n');
    expect(save([raw('[^1]: 각주', '각주 정의'), code()])).toBe('[^1]: 각주\n\n```\na\n\n  b\n```\n');
    for (const text of ['- 항목\n  ```\n  a\n\n    b\n  ```\n', '- 항목\n\n```\na\n\n  b\n```\n']) {
      expect(read(text)).toContain('code_block "a\\n\\n  b"');
      expect(twice(text)).toBe(text);
    }
    expect(save([textBlock('paragraph', null, '문단'), code()])).toBe('문단\n\n    a\n\n\t  b\n');
    expect(save([textBlock('toggle', null, '토글', [code()])])).toBe('<toggle>\n토글\n\n    a\n\n\t  b\n</toggle>\n');
  });

  it('무작위 나무 3000건: 표·raw·열과 블록 기호처럼 보이는 입력 글자 (옮긴 raw는 한 번 바뀐 뒤 고정)', () => {
    let seed = 11;
    const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
    const texts = ['글', '| a | b |', '| --- | --- |', 'a | b', '::: note', ':::', '[^1]: x', '[a]: https://b', '    들여쓰기', '<!-- c -->', '---', '***', '$$', '```',
      '~~~', '> q', '1) x', '* x', '[[위키]]', '[^1]', '<p />', '</toggle>', '\\', '`', '$x$', '<br />', '[ ] x', '# a', '- [ ] z', '&lt;', '{color="red"}', ' 앞', '끝 ', '![a](b)', '**별**', 'a\\'];
    const typed = (type: string, attrs: Attrs | null, kids: PMNode[] = []) => { const t = pick(texts); return blk(schema.nodes[type].create(attrs, t ? schema.text(t) : []), kids); };
    const cells = () => schema.nodes.table_row.create(null, [0, 1].map(() => schema.nodes.table_cell.create(null, schema.text(pick(texts).trim())))); // GFM trims cells
    const leaves: (() => PMNode)[] = [
      () => blk(schema.nodes.table.create(null, [cells(), cells()])), () => blk(schema.nodes.table.create({ headerRow: random() < 0.5, headerColumn: random() < 0.5 }, [cells(), cells()])),
      () => blk(schema.nodes.code_block.create({ language: pick(['', 'js']) }, schema.text(pick(['x\n```\ny', '    a\n\tb', '</toggle>'])))),
      () => blk(schema.nodes.equation.create(null, schema.text(pick(['a^2', 'x\n$$\ny'])))), () => blk(schema.nodes.divider.create()), () => blk(schema.nodes.toc.create()),
      () => blk(schema.nodes.image.create({ src: pick(['a.png', 'a b.png', 'x(1).png']), caption: pick(texts) })), () => typed('heading', { level: pick([1, 2, 4]) }),
      () => pick([raw('<page url="u">p</page>', '페이지'), raw('<!-- 주석\n둘 -->', '주석'), raw('[a]: https://x.com', '링크 정의'), raw('[^1]: 각주', '각주 정의'),
        raw('::: note\n안\n:::', '확장 블록'), raw('    a\n\n\tb', '들여쓴 코드'), raw('---\ntitle: x\n---', '문서 속성')]),
    ];
    const make = (depth: number): PMNode => {
      if (depth > 3 || random() < 0.35) return pick(leaves)();
      const kids = Array.from({ length: Math.floor(random() * 3) }, () => make(depth + 1));
      const type = pick(['paragraph', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout', 'heading', 'columns']);
      if (type === 'columns') return blk(schema.nodes.column_list.create(), [kids.length ? kids : [make(depth + 1)], [make(depth + 1)]].map(own => blk(schema.nodes.column.create({ ratio: 50 }), own)));
      if (type === 'callout') return blk(schema.nodes.callout.create({ icon: pick(['', '💡']) }), kids);
      return typed(type, { color: pick([null, null, 'red']), ...(type === 'heading' ? { level: 2, toggle: true } : {}), ...(type === 'todo' ? { checked: random() < 0.5 } : {}) }, kids);
    };
    for (let n = 0; n < 3000; n++) {
      const doc = schema.nodes.doc.create(null, Array.from({ length: 1 + Math.floor(random() * 4) }, () => make(0)));
      doc.check();
      const text = serializeNotionMarkdown(doc);
      if (text === '') continue;
      const back = parseNotionMarkdown(text);
      expect(serializeNotionMarkdown(back), text).toBe(text);
      let moved = false; // a moved raw (indented code, frontmatter) may be written once as code or at the top
      doc.descendants(node => { if (node.type.name === 'raw' && ['들여쓴 코드', '문서 속성'].includes(node.attrs.label)) moved = true; });
      expect(withoutIds(back), text).toEqual(withoutIds(moved ? parseNotionMarkdown(serializeNotionMarkdown(back)) : doc));
    }
  });

  it('문서 속성(frontmatter)은 파일 맨 위에서만 읽히므로 아래로 밀려도 맨 위에 쓰고, 컨테이너 안이면 yaml 코드로 쓴다', () => {
    const front = () => raw('---\ntitle: 시험\n---', '문서 속성');
    const text = serializeNotionMarkdown(schema.nodes.doc.create(null, [textBlock('paragraph', null, '위에 넣은 문단'), front(), textBlock('paragraph', null, '본문')]));
    expect(text).toBe('---\ntitle: 시험\n---\n\n위에 넣은 문단\n\n본문\n');
    expect(read(text)).toBe('raw label=문서 속성 "---\\ntitle: 시험\\n---"\nparagraph "위에 넣은 문단"\nparagraph "본문"');
    const nested = serializeNotionMarkdown(schema.nodes.doc.create(null, [front(), textBlock('toggle', null, '토글', [front()])]));
    expect(nested).toBe('---\ntitle: 시험\n---\n\n<toggle>\n토글\n\n```yaml\n---\ntitle: 시험\n---\n```\n</toggle>\n');
    expect(twice(nested)).toBe(nested);
  });
});
