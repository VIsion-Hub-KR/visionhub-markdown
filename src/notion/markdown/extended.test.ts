import { describe, expect, it } from 'vitest';
import { DOMParser, DOMSerializer, type Node as PMNode } from '@milkdown/kit/prose/model';
import { EditorState } from '@milkdown/kit/prose/state';
import { notionSchema as schema } from '../schema';
import { parseInline, parseNotionMarkdown, serializeInline, serializeNotionMarkdown } from '.';
import { parseWikiLink, wikiHref, wikiText } from './extended';
import { outline } from './outline';

// Wiki links, footnotes, reference links, link/image titles, `:::` blocks and indented code: Notion v2 has none of
// them, so they are kept as written (extended.ts). Every document below is in the editor's canonical form plus
// those constructs, so a read → write gives the same bytes.

const roundTrip = (source: string) => serializeNotionMarkdown(parseNotionMarkdown(source));
function raws(doc: PMNode): string[] {
  const out: string[] = [];
  doc.descendants(node => { if (node.type.name === 'raw') out.push(`${node.attrs.label}: ${node.attrs.source}`); });
  return out;
}

const DOCUMENT = [
  '---', 'title: 지식 문서', '---', '',
  '# 위키와 각주', '',
  '[[다른 문서]]와 [[폴더/문서#제목|별칭]], ![[그림.png]] 그리고 각주[^1]와 [^note].', '',
  '수정할 문장', '',
  '- 목록 안 [[위키]]와 각주[^1]',
  '  - 하위 [참조 링크][ref]와 [ref][] 그리고 [ref], [대소문자][REF] ![참조 그림][img]',
  '- [제목 링크](https://example.com "링크 제목")와 [작은따옴표](https://e.com \'single\') [괄호](https://e.com (paren))', '',
  '> 인용 안 [[위키 링크]]와 [글][ref]', '',
  '<callout icon="💡">', '콜아웃 안 [[위키]]와 각주[^2]', '', '::: note 제목', '콜아웃 안 확장 블록', ':::', '', '[^2]: 콜아웃 안 각주 정의', '</callout>', '',
  '<toggle>', '토글 [[위키]]', '', '    토글 안 들여쓴 코드', '</toggle>', '',
  '![그림](a.png \'그림 제목\')', '',
  '::: warning', '경고 내용', '', '- 목록', ':::', '',
  '::::outer', ':::inner', '안쪽', ':::', '::::', '',
  '본문 뒤 들여쓴 코드:', '',
  '    function f() {', '        return 1;', '', '    }', '',
  '| 표 | [[위키\\|별칭]] |', '| --- | --- |', '| [^1] | [ref] |', '',
  '[ref]: https://example.com/ref "참조 제목"', '[img]: 그림.png', '[other]: <https://example.com/a b>', '',
  '[^1]: 첫 각주 정의', '    둘째 문단(들여쓴 이어짐)', '[^note]: 이름 있는 각주', '',
].join('\n');

describe('확장 문법 왕복 — 원문 그대로', () => {
  it('여섯 형식이 섞인 문서(목록·인용·콜아웃·토글·표 안 포함)를 읽고 쓰면 바이트 단위로 같다', () => {
    const doc = parseNotionMarkdown(DOCUMENT);
    doc.check();
    expect(serializeNotionMarkdown(doc)).toBe(DOCUMENT);
    expect(raws(doc)).toEqual([
      '문서 속성: ---\ntitle: 지식 문서\n---',
      '확장 블록: ::: note 제목\n콜아웃 안 확장 블록\n:::',
      '각주 정의: [^2]: 콜아웃 안 각주 정의',
      '들여쓴 코드:     토글 안 들여쓴 코드',
      '확장 블록: ::: warning\n경고 내용\n\n- 목록\n:::',
      '확장 블록: ::::outer\n:::inner\n안쪽\n:::\n::::',
      '들여쓴 코드:     function f() {\n        return 1;\n\n    }',
      '링크 정의: [ref]: https://example.com/ref "참조 제목"\n[img]: 그림.png\n[other]: <https://example.com/a b>',
      '각주 정의: [^1]: 첫 각주 정의\n    둘째 문단(들여쓴 이어짐)\n[^note]: 이름 있는 각주',
    ]);
  });

  it('인라인: 위키 링크·각주 참조·참조형 그림은 원문을 가진 원자, 참조형·제목 링크는 링크 서식', () => {
    const text = outline(parseNotionMarkdown(DOCUMENT));
    expect(text).toContain('paragraph "{raw:[[다른 문서]]}와 {raw:[[폴더/문서#제목|별칭]]}, {raw:![[그림.png]]} 그리고 각주{raw:[^1]}와 {raw:[^note]}."');
    expect(text).toContain('bulleted "하위 {link(https://example.com/ref):참조 링크}와 {link(https://example.com/ref):ref} 그리고 {link(https://example.com/ref):ref}, {link(https://example.com/ref):대소문자} {raw:![참조 그림][img]}"');
    expect(text).toContain('table\n  | 표 | {raw:[[위키|별칭]]} |\n  | {raw:[^1]} | {link(https://example.com/ref):ref} |');
    const marks: unknown[] = [];
    parseNotionMarkdown(DOCUMENT).descendants(node => { for (const mark of node.marks) if (mark.type.name === 'link') marks.push({ text: node.text, ...mark.attrs }); });
    expect(marks).toEqual(expect.arrayContaining([
      { text: '참조 링크', href: 'https://example.com/ref', title: null, ref: { label: 'ref', form: 'full' } },
      { text: 'ref', href: 'https://example.com/ref', title: null, ref: { label: 'ref', form: 'collapsed' } },
      { text: 'ref', href: 'https://example.com/ref', title: null, ref: { label: 'ref', form: 'shortcut' } },
      { text: '대소문자', href: 'https://example.com/ref', title: null, ref: { label: 'REF', form: 'full' } },
      { text: '제목 링크', href: 'https://example.com', title: ' "링크 제목"', ref: null },
      { text: '작은따옴표', href: 'https://e.com', title: " 'single'", ref: null },
      { text: '괄호', href: 'https://e.com', title: ' (paren)', ref: null },
    ]));
    let image: PMNode | null = null;
    parseNotionMarkdown(DOCUMENT).descendants(node => { if (node.type.name === 'image') image = node; });
    expect(image!.attrs).toMatchObject({ src: 'a.png', caption: '그림', title: " '그림 제목'" });
  });

  it('형식마다 따로: 목록·인용·콜아웃 안에서도 그대로', () => {
    for (const source of [
      '[[문서]]\n', '![[문서]]\n', '[[문서|별칭]] 뒤 글\n', '각주[^1]\n\n[^1]: 설명\n', '[^a]: 정의만\n',
      '- 항목 [[위키]]\n  - 하위 각주[^1]\n\n[^1]: 설명\n', '1. 번호 [글][a]\n2. 둘째 [a]\n\n[a]: https://a.example\n',
      '> 인용 [[위키]] [글](https://e.com "제목")\n', '<callout icon="💡">\n[[위키]] 각주[^1]\n</callout>\n\n[^1]: 설명\n',
      '- 부모\n  ::: tip\n  목록 안 확장 블록\n  :::\n', '- 부모\n  [^1]: 목록 안 각주 정의\n\n각주[^1]\n',
      '- 부모\n  [a]: https://a.example\n\n[글][a]\n', '<callout icon="💡">\n    콜아웃 안 들여쓴 코드\n</callout>\n',
      '# [[제목 위키]] [글][a]\n\n[a]: https://a.example\n', '[링크](https://e.com "제목") ![그림](b.png "그림 제목") 끝\n',
      '[^1]: 첫 줄\n이어지는 게으른 줄\n\n    들여쓴 둘째 문단\n\n뒤 문단\n', '[a]: https://a.example\n  "다음 줄 제목"\n\n[a]\n',
      ':::\n바로 아래 글\n:::\n', '::: 닫히지 않음\n아래 글\n\n뒤 문단\n', ':::tip\n\n```md\n:::\n```\n\n:::\n',
      '문단\n\n    코드 1\n\n\n    코드 2\n\n다음 문단\n', '    문서 첫 줄 코드\n',
    ]) expect(roundTrip(source), source).toBe(source);
  });

  it('여러 줄 문단 안 각주 정의·::: 는 문단을 끊는다 (markdown-it-footnote·container), 글은 모두 남는다', () => {
    expect(roundTrip('문단\n[^1]: 정의\n')).toBe('문단\n\n[^1]: 정의\n');
    expect(roundTrip('문단\n::: note\n내용\n:::\n')).toBe('문단\n\n::: note\n내용\n:::\n');
    expect(roundTrip('문단\n:::\n내용\n:::\n')).toBe('문단\n\n:::\n내용\n:::\n');
    expect(roundTrip('- 항목\n:::\n내용\n:::\n')).toBe('- 항목\n\n:::\n내용\n:::\n');
    expect(roundTrip('> 인용\n> :::\n> 내용\n> :::\n')).toBe('<quote>\n인용\n\n:::\n내용\n:::\n</quote>\n');
  });
});

describe('확장 문법이 아닌 글은 예전처럼 이스케이프', () => {
  it('정의 없는 [글], [글][이름], 공백 있는 [^각 주], 짝 없는 대괄호, 혼자 있는 :::', () => {
    expect(roundTrip('[글] 과 [글][없음] 과 [^각 주] 과 [ 와 ]\n')).toBe('\\[글\\] 과 \\[글\\]\\[없음\\] 과 \\[^각 주\\] 과 \\[ 와 \\]\n');
    expect(roundTrip('\\[\\[이미 글\\]\\] \\[^1\\] \\[ref\\]: 주소\n')).toBe('\\[\\[이미 글\\]\\] \\[^1\\] \\[ref\\]: 주소\n');
    expect(roundTrip(':::\n\n뒤 문단\n')).toBe(':::\n\n뒤 문단\n');
    expect(roundTrip('`[[코드]] [^1]`\n')).toBe('<code>[[코드]] [^1]</code>\n');
    expect(outline(parseNotionMarkdown('[[a[b]]]'))).toBe('paragraph "[[a[b]]]"'); // brackets inside: not a wiki link
  });

  it('목록 안 4칸 들여쓰기는 항목 내용(코드 아님), 문단 바로 뒤 들여쓴 줄은 이어지는 글', () => {
    expect(outline(parseNotionMarkdown('- 부모\n\n    - 자식\n\n        둘째 문단'))).toBe('bulleted "부모"\n  bulleted "자식"\n    paragraph "둘째 문단"');
    expect(outline(parseNotionMarkdown('문단\n    이어짐'))).toBe('paragraph "문단⏎이어짐"');
  });

  it('[[x]](주소)·[^1](주소)는 예전처럼 보통 링크', () => {
    expect(outline(parseNotionMarkdown('[[x]](https://e.com) [^1](https://e.com)'))).toBe('paragraph "{link(https://e.com):[x]} {link(https://e.com):^1}"');
  });

  it('편집기에서 만든 글이 확장 문법으로 다시 읽히지 않는다', () => {
    const p = (text: string) => schema.nodes.doc.create(null, [schema.nodes.block.create(null, schema.nodes.paragraph.create(null, schema.text(text)))]);
    for (const text of ['::: note', '[^1]: 정의', '[a]: https://a.example', '[[위키]]', '    네 칸']) {
      const written = serializeNotionMarkdown(p(text));
      expect(outline(parseNotionMarkdown(written)), written).toBe(`paragraph ${JSON.stringify(text)}`); // edge spaces: <p> form
    }
  });
});

describe('편집 후 저장 — 관계없는 문단을 고쳐도 여섯 형식은 그대로', () => {
  function editParagraph(source: string, find: string, insert: string, offset = find.length): string {
    const state = EditorState.create({ doc: parseNotionMarkdown(source) });
    let at = -1;
    state.doc.descendants((node, pos) => { if (node.isText && node.text === find) at = pos + offset; });
    expect(at).toBeGreaterThan(0);
    return serializeNotionMarkdown(state.tr.insertText(insert, at).doc);
  }
  it('문단 하나를 고치면 그 줄만 바뀐다', () => {
    expect(editParagraph(DOCUMENT, '수정할 문장', ' (고침)')).toBe(DOCUMENT.replace('수정할 문장', '수정할 문장 (고침)'));
  });
  it('링크 글을 고쳐도 제목은 남고, 참조형 링크는 [글][이름]으로 바뀌어 같은 주소를 가리킨다', () => {
    const source = '[제목 링크](https://e.com "제목") [ref][] [ref] [글][ref]\n\n[ref]: https://r.example\n';
    expect(editParagraph(source, '제목 링크', '!', 2)).toBe(source.replace('제목 링크', '제목! 링크')); // inside the link (not inclusive at its end)
    const doc = parseNotionMarkdown(source);
    const texts: { text: string; pos: number }[] = [];
    doc.descendants((node, pos) => { if (node.isText && node.text === 'ref') texts.push({ text: node.text, pos }); });
    let tr = EditorState.create({ doc }).tr;
    for (const { pos } of texts.reverse()) tr = tr.insertText('X', pos + 1);
    const saved = serializeNotionMarkdown(tr.doc);
    expect(saved).toBe('[제목 링크](https://e.com "제목") [rXef][ref] [rXef][ref] [글][ref]\n\n[ref]: https://r.example\n');
    expect(outline(parseNotionMarkdown(saved))).toContain('{link(https://r.example):rXef} {link(https://r.example):rXef}');
  });
  it('[이름] 바로 뒤에 ( 나 [ 가 오면 [이름][이름]으로 써서 다른 링크로 읽히지 않는다', () => {
    const link = schema.marks.link.create({ href: 'https://r.example', ref: { label: 'ref', form: 'shortcut' } });
    expect(serializeInline([schema.text('ref', [link]), schema.text('(괄호)')])).toBe('[ref][ref](괄호)');
    expect(serializeInline([schema.text('ref', [link]), schema.text(' (괄호)')])).toBe('[ref] (괄호)');
    expect(serializeInline([schema.text('ref', [link]), schema.text('[')])).toBe('[ref]\\[');
  });
  it('위키 링크·각주 원자를 지워도 나머지는 그대로', () => {
    const source = '앞 [[위키]] 가운데 [^1] 뒤\n\n[^1]: 설명\n';
    const doc = parseNotionMarkdown(source);
    let from = -1;
    doc.descendants((node, pos) => { if (node.type.name === 'raw_inline' && node.attrs.source === '[[위키]]') from = pos; });
    expect(serializeNotionMarkdown(EditorState.create({ doc }).tr.delete(from, from + 1).doc)).toBe('앞  가운데 [^1] 뒤\n\n[^1]: 설명\n');
  });
});

describe('화면 표시 — 위키 링크는 링크, 각주는 위첨자', () => {
  const render = (source: string) => {
    const host = document.createElement('div');
    host.append(DOMSerializer.fromSchema(schema).serializeFragment(parseNotionMarkdown(source).content));
    return host;
  };
  it('원자 DOM과 다시 읽기', () => {
    const host = render('[[다른 문서]] [[폴더/문서#제목|별칭]] ![[그림.png]] [[#제목만]] 각주[^1] <kbd>⌘</kbd> [글](https://e.com "링크 제목") ![그림](a.png "그림 제목")\n\n![블록 그림](b.png "블록 제목")');
    const wiki = Array.from(host.querySelectorAll('a.nb-wiki-link')).map(a => [a.textContent, a.getAttribute('href'), a.getAttribute('data-source')]);
    expect(wiki).toEqual([
      ['다른 문서', '%EB%8B%A4%EB%A5%B8%20%EB%AC%B8%EC%84%9C.md', '[[다른 문서]]'],
      ['별칭', '%ED%8F%B4%EB%8D%94/%EB%AC%B8%EC%84%9C.md', '[[폴더/문서#제목|별칭]]'],
      ['그림.png', null, '![[그림.png]]'],
      ['제목만', null, '[[#제목만]]'],
    ]);
    expect(host.querySelector('sup.nb-footnote-ref')?.textContent).toBe('1');
    expect(host.querySelector('.nb-raw-inline')?.textContent).toBe('<kbd>⌘</kbd>');
    expect(host.querySelector('a.nb-link')?.getAttribute('title')).toBe('링크 제목');
    expect(host.querySelector('.nb-image img')?.getAttribute('title')).toBe('블록 제목');
    // The editor's own DOM reads back to the same atoms (not to a link mark).
    const sources: string[] = [];
    DOMParser.fromSchema(schema).parseSlice(host).content.descendants(node => { if (node.type.name === 'raw_inline') sources.push(node.attrs.source); });
    expect(sources).toEqual(['[[다른 문서]]', '[[폴더/문서#제목|별칭]]', '![[그림.png]]', '[[#제목만]]', '[^1]', '<kbd>⌘</kbd>', '![그림](a.png "그림 제목")']);
  });
  it('위키 링크 주소: 문서는 .md, 첨부 파일은 주소 없음', () => {
    const href = (source: string) => wikiHref(parseWikiLink(source)!);
    expect(href('[[메모]]')).toBe('%EB%A9%94%EB%AA%A8.md');
    expect(href('[[a/b.md]]')).toBe('a/b.md');
    expect(href('[[../위로|별칭]]')).toBe('../%EC%9C%84%EB%A1%9C.md');
    expect(href('[[2026.12.02 회의]]')).toBe('2026.12.02%20%ED%9A%8C%EC%9D%98.md');
    expect(href('[[문서.pdf]]')).toBeNull();
    expect(wikiText(parseWikiLink('[[문서#제목]]')!)).toBe('문서 > 제목');
    expect([wikiText(parseWikiLink('![[그림.png|300]]')!), wikiText(parseWikiLink('![[문서|별칭]]')!)]).toEqual(['그림.png', '별칭']);
    expect(parseWikiLink('[[ ]]')).toBeNull();
  });
  it('붙여넣기·클립보드 경로: 정의 없는 parseInline도 위키 링크·각주는 원자', () => {
    expect(parseInline('[[a]] [^1] [b][c]').map(node => node.type.name)).toEqual(['raw_inline', 'text', 'raw_inline', 'text']);
  });
});
