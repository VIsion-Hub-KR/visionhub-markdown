import { describe, expect, it } from 'vitest';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { EXAMPLE_MARKDOWN, SIMPLE_EXAMPLE_MARKDOWN } from '../../fixtures/example';
import { parseNotionMarkdown, serializeNotionMarkdown } from '.';
import { outline, withoutIds } from './outline';
import export6a from './fixtures/notion-6a-export.md?raw';

// Read-only compatibility: Notion Markdown v1, CommonMark/GFM, Notion "Export", and the old Milkdown app.
const read = (source: string) => { const doc = parseNotionMarkdown(source); doc.check(); return outline(doc); };
function rawCount(doc: PMNode) {
  let count = 0;
  doc.descendants(node => { if (node.type.name === 'raw' || node.type.name === 'raw_inline') count++; });
  return count;
}

describe('v1 (enhanced markdown) 호환 — 부록2 §5, §6', () => {
  it('{color="..."} 접미어 → 블록 색, _background → _bg', () => {
    expect(read('## 제목 {color="blue"}\n\n문단 {color="red_background"}\n\n- 항목 {color="green"}\n\n- [ ] 할 일 {color="gray_bg"}\n\n> 인용 {color="purple"}'))
      .toBe('heading color=blue level=2 "제목"\nparagraph color=red_bg "문단"\nbulleted color=green "항목"\ntodo color=gray_bg "할 일"\nquote color=purple "인용"');
    expect(serializeNotionMarkdown(parseNotionMarkdown('## 제목 {color="blue"}'))).toBe('<h2 color="blue">\n제목\n</h2>\n');
  });

  it('탭 1개 들여쓰기 = 자식 (제목은 자식 불가 → 형제)', () => {
    expect(read('부모 문단\n\t자식\n\t\t손자\n\t둘째 자식\n\n다음')).toBe('paragraph "부모 문단"\n  paragraph "자식"\n    paragraph "손자"\n  paragraph "둘째 자식"\nparagraph "다음"');
    expect(read('# 제목\n\t자식')).toBe('heading level=1 "제목"\nparagraph "자식"');
    expect(read('- a\n\t- b\n\t\t- c\n- d')).toBe('bulleted "a"\n  bulleted "b"\n    bulleted "c"\nbulleted "d"');
  });

  it('<details><summary> → 토글, <empty-block/> → 빈 문단, <span underline>, $`x`$', () => {
    expect(read('<details>\n<summary>제목 <b>굵게</b></summary>\n\n내용\n\n- 목록\n</details>')).toBe('toggle "제목 {b:굵게}"\n  paragraph "내용"\n  bulleted "목록"');
    expect(read('<details open><summary>한 줄</summary>내용</details>')).toBe('toggle "한 줄"\n  paragraph "내용"');
    expect(read('<empty-block/>')).toBe('paragraph ""');
    expect(read('<span underline="true">밑줄</span> $`x^2`$')).toBe('paragraph "{u:밑줄} {$:x^2}"');
  });
});

describe('CommonMark·GFM 호환', () => {
  it('setext 제목, *·+ 글머리, 1) 번호, ~~~ 펜스, *** 구분선', () => {
    expect(read('제목 하나\n===\n\n제목 둘\n---\n\n* 별\n+ 더하기\n\n1) 하나\n2) 둘\n\n~~~js\nx\n~~~\n\n***'))
      .toBe('heading level=1 "제목 하나"\nheading level=2 "제목 둘"\nbulleted "별"\nbulleted "더하기"\nnumbered "하나"\nnumbered "둘"\ncode_block language=js "x"\ndivider');
  });

  it('4칸 들여쓴 하위 목록, 느슨한 목록, 목록 항목 이어지는 줄', () => {
    expect(read('- 상위\n    - 하위\n        - 손자\n\n1. 번호\n    1. 하위 번호')).toBe('bulleted "상위"\n  bulleted "하위"\n    bulleted "손자"\nnumbered "번호"\n  numbered "하위 번호"');
    expect(read('- a\n\n  둘째 문단\n- b')).toBe('bulleted "a"\n  paragraph "둘째 문단"\nbulleted "b"');
    expect(read('- 첫 줄\n  이어지는 줄\n게으른 줄')).toBe('bulleted "첫 줄⏎이어지는 줄⏎게으른 줄"');
  });

  it('문단 끊기: 빈 줄 없이 이어지는 제목·인용·펜스·목록', () => {
    expect(read('문단\n# 제목\n문단2\n> 인용\n문단3\n```\nc\n```\n문단4\n- 목록\n문단5\n2. 번호 아님\n1. 번호'))
      .toBe('paragraph "문단"\nheading level=1 "제목"\nparagraph "문단2"\nquote "인용⏎문단3"\ncode_block "c"\nparagraph "문단4"\nbulleted "목록⏎문단5"\nnumbered "번호 아님"\nnumbered "번호"'); // any list marker starts a new item
  });

  it('pipe 표: 정렬 표시·바깥 파이프 없음·짧은 행 채움', () => {
    expect(read('a | b\n:-- | --:\n1 | 2\n3 |')).toBe('table\n  | a | b |\n  | 1 | 2 |\n  | 3 |  |');
  });

  it('줄 끝 두 칸·백슬래시 줄바꿈, BOM·CRLF', () => {
    expect(read('﻿첫 줄  \r\n둘째 줄\\\r\n셋째 줄\r\n')).toBe('paragraph "첫 줄⏎둘째 줄⏎셋째 줄"');
  });

  it('[[위키 링크]], 각주 표시, 4칸 들여쓴 코드는 원문 그대로 보존한다 (Notion v2에 없음, extended.test.ts)', () => {
    expect(read('[[위키 링크]] 와 각주[^1]\n\n    const x = 1;')).toBe('paragraph "{raw:[[위키 링크]]} 와 각주{raw:[^1]}"\nraw label=들여쓴 코드 "    const x = 1;"');
    expect(serializeNotionMarkdown(parseNotionMarkdown('[[위키 링크]]'))).toBe('[[위키 링크]]\n');
  });
});

describe('Notion "내보내기" Markdown (본문 §17-3)', () => {
  it('<aside> + 이모지 줄 → 콜아웃, 토글은 목록, 4칸 하위 목록, "- [ ]  " 두 칸', () => {
    expect(read(export6a)).toBe([
      'heading level=1 "REA-A 페이지 틀"',
      'paragraph "REA-A 측정용 하위 페이지입니다. 페이지 틀과 페이지 메뉴 기능을 측정합니다."',
      'heading level=2 "A 기준 제목"',
      'paragraph "A 기준 문단입니다. 이 문단은 글꼴과 너비 옵션의 치수를 재기 위한 문장입니다."',
      'bulleted "A 목록"',
      'quote "A 인용"',
      'callout icon=💡',
      '  paragraph "A 콜아웃"',
      'heading level=1 "A 제목1"',
      'heading level=3 "A 제목3"',
      'heading level=4 "A 제목4"',
      'paragraph "A 서식 문단: {b:굵게} {i:기울임} {s:취소선} {u:밑줄} {code:인라인 코드} {link(https://example.com):링크} 빨강 글자 노랑 배경 {$:E=mc^2} 2026년 12월 1일"',
      'numbered "A 번호 목록 하나"',
      'numbered "A 번호 목록 둘"',
      '  numbered "A 번호 하위"',
      'bulleted "A 글머리 상위"',
      '  bulleted "A 글머리 하위"',
      'todo "A 할 일"',
      'todo checked=true "A 완료 할 일"',
      'bulleted "A 토글"',
      '  paragraph "A 토글 자식"',
      'code_block language=python "print(\\"A 코드\\")"',
      'divider',
      'equation "a^2+b^2=c^2"',
      'table',
      '  | A 머리1 | A 머리2 |',
      '  | A 칸1 | A 칸2 |',
      'paragraph "A 왼쪽 열"',
      'paragraph "A 오른쪽 열"',
      'paragraph "A 파란 문단"',
      'heading level=2 "A 토글 제목2"',
      'paragraph "A 토글 제목 자식"',
      'callout icon=✅',
      '  paragraph "A 파란 콜아웃 첫 줄"',
      '  bulleted "A 콜아웃 안 목록"',
      'paragraph "A 줄바꿈 문단 첫 줄⏎A 줄바꿈 둘째 줄"',
      'heading level=2 "A 마지막 제목"',
      'paragraph "A 마지막 문단입니다."',
    ].join('\n'));
    expect(read('<aside>\n💡 한 줄 콜아웃\n</aside>')).toBe('callout icon=💡\n  paragraph "한 줄 콜아웃"');
    expect(read('<aside>\n아이콘 없음\n</aside>')).toBe('callout\n  paragraph "아이콘 없음"');
  });
});

describe('이전 앱(Milkdown) 파일', () => {
  it('<br />만 있는 문단·목록 항목은 빈 블록 (src/markdown/document.ts 주석)', () => {
    expect(read('<br />\n\n- <br />\n\n* [ ] <br />\n\n* 부모\n\n  * <br />')).toBe('paragraph ""\nbulleted ""\ntodo ""\nbulleted "부모"\n  bulleted ""');
    expect(read('앞<br />뒤')).toBe('paragraph "앞⏎뒤"');
  });

  it('공백만 있는 문단은 빈 문단이 된다 (알려진 한계: 보존할 표기 없음)', () => {
    expect(read('<p>\n   \n</p>')).toBe('paragraph ""');
  });
});

describe('src/fixtures/example.ts', () => {
  it('raw 없이 모두 편집 블록으로 읽고, 다시 써도 안정', () => {
    for (const source of [EXAMPLE_MARKDOWN, SIMPLE_EXAMPLE_MARKDOWN]) {
      const doc = parseNotionMarkdown(source);
      doc.check();
      expect(rawCount(doc)).toBe(0);
      const once = serializeNotionMarkdown(doc);
      expect(serializeNotionMarkdown(parseNotionMarkdown(once))).toBe(once);
      expect(withoutIds(parseNotionMarkdown(once))).toEqual(withoutIds(doc));
    }
    expect(read(EXAMPLE_MARKDOWN)).toContain('heading color=blue level=2 "Notion에서 가져온 블록"\ncallout color=yellow_bg icon=💡\n  paragraph "Notion의 콜아웃도 읽을 수 있습니다.');
    expect(read(EXAMPLE_MARKDOWN)).toContain('toggle "접어 둔 메모 펼치기"\n  paragraph "접힌 내용 안에도 문장과 {b:서식}을 담을 수 있습니다."\n  bulleted "한 번 더 읽어 볼 생각"');
    expect(serializeNotionMarkdown(parseNotionMarkdown(SIMPLE_EXAMPLE_MARKDOWN))).toBe(SIMPLE_EXAMPLE_MARKDOWN);
  });
});
