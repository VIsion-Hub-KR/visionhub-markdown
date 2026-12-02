import { describe, expect, it } from 'vitest';
import { parseNotionMarkdown, serializeNotionMarkdown } from '.';
import { outline } from './outline';

// One case per row of REA 부록2 §2 (마스터 매핑표) that the schema supports:
// parse → expected block tree → serialize → canonical v2 text.
function check(input: string, expected: string, canonical = input) {
  const doc = parseNotionMarkdown(input);
  doc.check();
  expect(outline(doc)).toBe(expected);
  expect(serializeNotionMarkdown(doc)).toBe(canonical + '\n');
}

describe('부록2 §2 블록 매핑', () => {
  it('텍스트(문단): plain, color, empty <p />, children', () => {
    check('Text', 'paragraph "Text"');
    check('<p color="gray_bg">\nText\n</p>', 'paragraph color=gray_bg "Text"');
    check('<p />\n\nX', 'paragraph ""\nparagraph "X"');
    // A document that is only one empty paragraph is an empty file (both "" and "<p />" read as that).
    expect(outline(parseNotionMarkdown('<p />'))).toBe('paragraph ""');
    expect(serializeNotionMarkdown(parseNotionMarkdown('<p />'))).toBe('');
    expect(serializeNotionMarkdown(parseNotionMarkdown(''))).toBe('');
    check('<p>\nParent\n\nChild\n</p>', 'paragraph "Parent"\n  paragraph "Child"');
    check('A\n\n<p />\n\nB', 'paragraph "A"\nparagraph ""\nparagraph "B"');
  });

  it('제목 1~4, 색 제목, 제목 5·6은 4', () => {
    check('# H1\n\n## H2\n\n### H3\n\n#### H4', 'heading level=1 "H1"\nheading level=2 "H2"\nheading level=3 "H3"\nheading level=4 "H4"');
    check('<h2 color="yellow_bg">\nHeading\n</h2>', 'heading color=yellow_bg level=2 "Heading"');
    check('<h1 color="blue">\nHeading\n</h1>', 'heading color=blue level=1 "Heading"');
    check('##### H5\n\n###### H6', 'heading level=4 "H5"\nheading level=4 "H6"', '#### H5\n\n#### H6');
  });

  it('일반 제목의 자식은 형제가 된다 (S1 "Plain <h1>-<h4> have no children")', () => {
    check('<h1>\nTitle\n\nNested\n</h1>', 'heading level=1 "Title"\nparagraph "Nested"', '# Title\n\nNested');
  });

  it('토글 제목 h1~h4', () => {
    check('<toggle heading="h2">\nTitle\n\nChildren\n</toggle>', 'heading level=2 toggle=true "Title"\n  paragraph "Children"');
    check('<toggle heading="h4" color="red_bg">\nT\n</toggle>', 'heading color=red_bg level=4 toggle=true "T"');
    check('<toggle heading="h1"></toggle>', 'heading level=1 toggle=true ""');
  });

  it('글머리 기호 목록: "-", 색 <ul><li>, 2칸 자식', () => {
    check('- item', 'bulleted "item"');
    check('<ul>\n<li color="blue">\nItem\n</li>\n</ul>', 'bulleted color=blue "Item"');
    check('- a\n  - b\n    - c\n- d', 'bulleted "a"\n  bulleted "b"\n    bulleted "c"\nbulleted "d"');
  });

  it('번호 목록: "1.", 3칸 자식, <ol type="1|a|i">', () => {
    check('1. a\n2. b\n   1. c', 'numbered "a"\nnumbered "b"\n  numbered "c"');
    check('<ol type="a">\n<li>\nItem\n</li>\n</ol>', 'numbered format=a "Item"');
    check('<ol type="i">\n<li color="red">\nItem\n</li>\n</ol>', 'numbered color=red format=i "Item"');
    check('3. three\n7. seven', 'numbered "three"\nnumbered "seven"', '1. three\n2. seven'); // numbers are positional
  });

  it('할 일: "- [ ]"/"- [x]", 색 <todo>', () => {
    check('- [ ] a\n- [x] b', 'todo "a"\ntodo checked=true "b"');
    check('<todo checked="false" color="green">\nTask\n</todo>', 'todo color=green "Task"');
    check('<todo checked="true" color="green">\nTask\n\nChild\n</todo>', 'todo color=green checked=true "Task"\n  paragraph "Child"');
  });

  it('토글: <toggle>, 색, 빈 토글', () => {
    check('<toggle>\nTitle\n\nChildren\n</toggle>', 'toggle "Title"\n  paragraph "Children"');
    check('<toggle color="blue_bg">\nT\n</toggle>', 'toggle color=blue_bg "T"');
    check('<toggle></toggle>', 'toggle ""');
  });

  it('인용: "> ", 색·자식 <quote>, 빈 인용 ">"', () => {
    check('> Text', 'quote "Text"');
    check('<quote color="purple_bg">\nText\n\nChildren\n</quote>', 'quote color=purple_bg "Text"\n  paragraph "Children"');
    check('>', 'quote ""');
    check('> 하나<br />둘', 'quote "하나⏎둘"');
  });

  it('인용 줄 규칙 (추가측정 BL08, §3-7 P-8~P-11)', () => {
    check('> 하나\n> 둘', 'quote "하나⏎둘"', '> 하나<br />둘');
    check('> 하나\n\n> 둘', 'quote "하나"\nquote "둘"');
    check('> 하나\n>\n> 둘', 'quote "하나"\n  paragraph "둘"', '<quote>\n하나\n\n둘\n</quote>');
    check('> 하나\n둘', 'quote "하나⏎둘"', '> 하나<br />둘');
  });

  it('콜아웃: icon·color, 모든 줄이 자식, 아이콘 없음, 자식 0개 (추가측정 §3-11 D-4, D-14)', () => {
    check('<callout icon="💡" color="yellow_bg">\nText\n\nChildren\n</callout>', 'callout color=yellow_bg icon=💡\n  paragraph "Text"\n  paragraph "Children"');
    check('<callout>\nNo icon\n</callout>', 'callout\n  paragraph "No icon"');
    check('<callout icon="💡"></callout>', 'callout icon=💡');
    check('<callout icon="/icons/robot_gray.svg">\n<p />\n</callout>', 'callout icon=/icons/robot_gray.svg\n  paragraph ""');
    check('<callout icon="🔥">\n- a\n- b\n</callout>', 'callout icon=🔥\n  bulleted "a"\n  bulleted "b"');
  });

  it('코드: 언어, 바깥 펜스는 안쪽 백틱보다 길게 (§5-2)', () => {
    check('```py\nprint(1)\n```', 'code_block language=py "print(1)"');
    check('````md\n```\nx\n```\n````', 'code_block language=md "```\\nx\\n```"');
    check('```txt\n\n```', 'code_block language=txt ""');
    check('```\nno lang\n```', 'code_block "no lang"');
  });

  it('블록 수식: $$ 블록, 색 <equation>', () => {
    check('$$\nx + y = z\n$$', 'equation "x + y = z"');
    check('<equation color="red">x + y = z</equation>', 'equation color=red "x + y = z"');
    check('$$x$$', 'equation "x"', '$$\nx\n$$');
  });

  it('구분선', () => {
    check('A\n\n---\n\nB', 'paragraph "A"\ndivider\nparagraph "B"');
  });

  it('표: pipe 표, 셀 안 | 이스케이프, 스타일 표 <table>', () => {
    check('| a | b |\n| --- | --- |\n| 1 | x\\|y |', 'table\n  | a | b |\n  | 1 | x|y |');
    check('<table header-column="true">\n<tr>\n<td>\nName\n</td>\n<td color="red_bg">\nValue\n</td>\n</tr>\n</table>',
      'table headerRow=false headerColumn=true\n  | Name | Value@red_bg |');
    // Empty cell = `<td></td>` (부록6D §3 MCP); the older `<td>`↵`</td>` reads the same.
    check('<table header-row="true">\n<tr>\n<td>\n줄1<br />줄2\n</td>\n<td color="blue"></td>\n</tr>\n</table>',
      'table\n  | 줄1⏎줄2 | @blue |');
    check('<table header-row="true">\n<tr>\n<td color="red">\n</td>\n</tr>\n</table>', 'table\n  | @red |', '<table header-row="true">\n<tr>\n<td color="red"></td>\n</tr>\n</table>');
  });

  it('다단(열): <columns><column ratio>', () => {
    check('<columns>\n<column ratio="50">\nLeft\n</column>\n<column ratio="50">\nRight\n\nMore\n</column>\n</columns>',
      'column_list\n  column ratio=50\n    paragraph "Left"\n  column ratio=50\n    paragraph "Right"\n    paragraph "More"');
    check('<columns>\n<column>\nA\n</column>\n<column>\n<p />\n</column>\n</columns>', 'column_list\n  column\n    paragraph "A"\n  column\n    paragraph ""');
  });

  it('이미지: ![caption](url), <image source color>', () => {
    check('![caption](https://example.com/a.png)', 'image src=https://example.com/a.png caption=caption');
    check('<image source="https://example.com/a.png" color="blue_bg">캡션</image>', 'image color=blue_bg src=https://example.com/a.png caption=캡션');
    check('![](<./그림 예제.png>)', 'image src=./그림 예제.png');
  });

  it('목차: <table-of-contents color />', () => {
    check('<table-of-contents />', 'toc');
    check('<table-of-contents color="gray" />', 'toc color=gray');
  });

  it('보존만 하는 블록(동영상·오디오·파일·PDF·북마크·임베드·하위 페이지·DB·동기화·탭·회의록·미지원 등)은 raw', () => {
    const rows: [string, string][] = [
      ['<video source="https://example.com/v.mp4">캡션</video>', '동영상'],
      ['<audio source="https://example.com/a.ogg" />', '오디오'],
      ['<file source="https://example.com/f.txt">파일</file>', '파일'],
      ['<pdf source="https://example.com/d.pdf" />', 'PDF'],
      ['<bookmark source="https://example.com" />', '북마크'],
      ['<embed source="https://example.com" />', '임베드'],
      ['<external_object_instance integration="github">Repo</external_object_instance>', '연결된 콘텐츠'],
      ['<unknown url="https://app.notion.com/p/x#y" alt="link_preview" />', '링크 미리보기'],
      ['<page url="https://app.notion.com/p/x">하위 페이지</page>', '페이지'],
      ['<database url="https://app.notion.com/p/x" data-source-url="collection://x" inline="true">DB</database>', '데이터베이스'],
      ['<folder url="https://app.notion.com/p/x">폴더</folder>', '폴더'],
      ['<synced-block url="https://app.notion.com/p/x#y">\n원본\n\n- 목록\n</synced-block>', '동기화 블록'],
      ['<synced-block-reference url="https://app.notion.com/p/x#y" notice="n">\n사본\n</synced-block-reference>', '동기화 블록'],
      ['<unknown url="https://app.notion.com/p/x#y" alt="breadcrumb" />', '이동 경로'],
      ['<unknown url="https://app.notion.com/p/x#y" alt="template" />', '템플릿 버튼'],
      ['<unknown url="https://app.notion.com/p/x#y" alt="form" />', '지원하지 않는 블록'],
      ['<meeting-notes attendees="user://1">회의<meeting-notes-section-notes>메모</meeting-notes-section-notes></meeting-notes>', '회의록'],
      ['<mail to="a@example.com" subject="s">\n본문\n</mail>', '메일'],
      ['<custom-block definition-id="00000000-0000-0000-0000-000000000000" url="https://app.notion.com/p/x" />', '사용자 지정 블록'],
      ['<tabs>\n<tab icon="📄">\n탭\n\n내용\n</tab>\n</tabs>', '탭'],
    ];
    for (const [row, label] of rows) check(row, `raw label=${label} ${JSON.stringify(row)}`);
  });

  it('S1 컨테이너 예시 (부록2 §3)', () => {
    check('<quote color="purple_bg">\nTitle text\n\n- child bullet\n\n<callout icon="💡" color="yellow_bg">\nCallout body child\n</callout>\n</quote>',
      'quote color=purple_bg "Title text"\n  bulleted "child bullet"\n  callout color=yellow_bg icon=💡\n    paragraph "Callout body child"');
  });

  it('색 이름 18개 (부록2 §4-3) — 블록 color와 <span color>', () => {
    const names = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
    for (const name of [...names, ...names.map(n => `${n}_bg`)]) {
      check(`<p color="${name}">\nT <span color="${name}">x</span>\n</p>`, `paragraph color=${name} "T {${name}:x}"`);
    }
    check('<p color="blue_background">\nT\n</p>', 'paragraph color=blue_bg "T"', '<p color="blue_bg">\nT\n</p>'); // API name folded
  });
});
