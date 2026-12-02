import { describe, expect, it } from 'vitest';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { parseNotionMarkdown, serializeNotionMarkdown } from '.';
import { outline } from './outline';

// 설계 §2 "모르는 블록": anything the editor does not model is kept as the exact source text.
function raws(doc: PMNode): string[] {
  const out: string[] = [];
  doc.descendants(node => { if (node.type.name === 'raw') out.push(node.attrs.source); if (node.type.name === 'raw_inline') out.push(node.attrs.source); });
  return out;
}
function preserved(source: string, expectedRaw: string[] = [source]) {
  const doc = parseNotionMarkdown(source);
  doc.check();
  expect(raws(doc)).toEqual(expectedRaw);
  const text = serializeNotionMarkdown(doc);
  for (const raw of expectedRaw) expect(text).toContain(raw);
  expect(serializeNotionMarkdown(parseNotionMarkdown(text))).toBe(text);
  return text;
}

describe('raw 블록 — 원문 그대로', () => {
  it('문서 첫머리 frontmatter', () => {
    const source = '---\ntitle: "문서: 제목"\ndate: 2026-12-02\ntags:\n  - a\n---\n\n# 본문\n';
    expect(preserved(source, ['---\ntitle: "문서: 제목"\ndate: 2026-12-02\ntags:\n  - a\n---'])).toBe(source);
    expect(outline(parseNotionMarkdown('---\n\n문단\n\n---'))).toBe('divider\nparagraph "문단"\ndivider'); // not frontmatter
  });

  it('HTML 주석(한 줄·여러 줄)', () => {
    preserved('<!-- 한 줄 -->');
    preserved('<!--\n여러 줄\n\n주석\n-->');
    expect(preserved('앞\n\n<!-- a -->\n\n뒤', ['<!-- a -->'])).toBe('앞\n\n<!-- a -->\n\n뒤\n');
  });

  it('Notion 전용 블록: 원문·빈 줄·중첩 태그까지 그대로', () => {
    const blocks = [
      '<page url="https://app.notion.com/p/x" color="blue">하위 페이지</page>',
      '<database url="https://app.notion.com/p/x" data-source-url="collection://x" inline="true" icon="📚" wiki="false"></database>',
      '<synced-block url="https://app.notion.com/p/x#y">\n원본 <b>굵게</b>\n\n- 목록\n\n<callout icon="💡">\n안\n</callout>\n</synced-block>',
      '<unknown url="https://app.notion.com/p/x#y" alt="button"/>',
      '<tabs>\n<tab icon="📄">\n탭 1\n\n<tabs>\n<tab>\n안쪽\n</tab>\n</tabs>\n</tab>\n</tabs>',
      '<bookmark source="https://example.com">\n북마크 캡션\n</bookmark>',
      '<embed source="https://example.com" />',
      '<video source="https://example.com/v.mp4" />',
      '<file source="https://example.com/f.txt" url="https://app.notion.com/p/f">파일</file>',
      '<pdf source="https://example.com/d.pdf">문서</pdf>',
      '<audio source="https://example.com/a.ogg">소리</audio>',
      '<div class="note">\n<b>HTML</b> 블록\n</div>',
    ];
    for (const block of blocks) expect(preserved(block)).toBe(block + '\n');
    const doc = blocks.join('\n\n') + '\n';
    expect(preserved(doc, blocks)).toBe(doc);
  });

  it('표현할 수 없는 속성·구조는 통째로 raw (표의 모르는 속성·요소, 모르는 속성)', () => {
    // colgroup, <tr color> and fit-page-width are table attributes since W1 (markdown/table.test.ts); other table parts stay raw.
    for (const source of [
      '<table header-row="true" layout="fixed">\n<tr>\n<td>\na\n</td>\n</tr>\n</table>',
      '<table fit-page-width="yes">\n<tr>\n<td>\na\n</td>\n</tr>\n</table>',
      '<table header-row="true">\n<colgroup>\n<col width="215px" />\n</colgroup>\n<tr>\n<td>\na\n</td>\n</tr>\n</table>',
      '<table header-row="true">\n<colgroup>\n<col span="2" />\n</colgroup>\n<tr>\n<td>\na\n</td>\n</tr>\n</table>',
      '<table header-row="true">\n<colgroup>\n<col />\n<col />\n</colgroup>\n<tr>\n<td>\na\n</td>\n</tr>\n</table>',
      '<table header-row="true">\n<tr>\n<td>\na\n</td>\n</tr>\n<colgroup>\n<col />\n</colgroup>\n</table>',
      '<table header-row="true">\n<tr height="40">\n<td>\na\n</td>\n</tr>\n</table>',
      '<callout icon="💡" weird="1">\n글\n</callout>',
      '<p color="red" icon="x">\n글\n</p>',
      '<ul>\n<li>\na\n</li>\n일반 줄\n</ul>',
      '<columns>\n<p>\n열 아님\n</p>\n</columns>',
      '<toggle heading="h9">\nT\n</toggle>',
    ]) expect(preserved(source)).toBe(source + '\n');
  });

  it('닫히지 않은 태그·짝 없는 닫는 태그는 그 줄만 raw, 뒤는 정상 해석', () => {
    expect(outline(parseNotionMarkdown('<callout icon="💡">\n안쪽 글\n\n# 제목'))).toBe('raw label=<callout> "<callout icon=\\"💡\\">"\nparagraph "안쪽 글"\nheading level=1 "제목"');
    expect(outline(parseNotionMarkdown('</div>\n\n글'))).toBe('raw label=<div> "</div>"\nparagraph "글"');
  });

  it('목록 자식(들여쓴) 안 raw도 원문 그대로', () => {
    const source = '- 부모\n  <page url="https://app.notion.com/p/x">\n  하위\n  </page>\n\n  <synced-block url="u">\n  가\n\n  나\n  </synced-block>\n';
    const doc = parseNotionMarkdown(source);
    expect(raws(doc)).toEqual(['<page url="https://app.notion.com/p/x">\n하위\n</page>', '<synced-block url="u">\n가\n\n나\n</synced-block>']); // stored without the list indent
    expect(serializeNotionMarkdown(doc)).toBe(source);
  });

  it('코드 안의 태그는 닫는 태그로 세지 않는다', () => {
    const source = '<callout icon="💡">\n```html\n</callout>\n<toggle>\n```\n\n<code></callout></code> 글\n</callout>';
    const doc = parseNotionMarkdown(source);
    expect(outline(doc)).toBe('callout icon=💡\n  code_block language=html "</callout>\\n<toggle>"\n  paragraph "{code:</callout>} 글"');
    expect(serializeNotionMarkdown(doc)).toBe(source + '\n');
  });

  it('인라인 raw: 멘션·날짜·링크 미리보기·댓글 표시·모르는 태그', () => {
    const inline = [
      '<mention url="https://app.notion.com/p/x">페이지</mention>',
      '<mention url="user://00000000" />',
      '<date start="2026-12-01" end="2026-12-02" start-time="09:00" time-zone="Asia/Seoul" />',
      '<link-preview url="https://github.com/a/b" source="github" />',
      '<span discussion-urls="discussion://a/b/c">댓글 단 글</span>',
      '<mention-page url="https://app.notion.com/p/x">v1 멘션</mention-page>',
      '<kbd>⌘</kbd>',
    ];
    const source = `글 ${inline.join(' 와 ')} 끝`;
    expect(preserved(source, inline)).toBe(source + '\n');
  });
});
