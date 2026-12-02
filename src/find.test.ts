import { describe, expect, it } from 'vitest';
import { findDocumentRanges, findTextOffsets } from './find';

describe('document text search', () => {
  it('keeps visible line breaks and separate div blocks apart', () => {
    const root = document.createElement('article'); root.innerHTML = '<p>앞<br>뒤</p><div>윗줄</div><div>아랫줄</div>';
    expect(findDocumentRanges(root, '앞뒤')).toHaveLength(0);
    expect(findDocumentRanges(root, '윗줄아랫줄')).toHaveLength(0);
  });

  it('finds literal special characters and Unicode without regex interpretation', () => {
    expect(findTextOffsets('한글 a.b A.B axb', 'a.b')).toEqual([{ start: 3, end: 6 }, { start: 7, end: 10 }]);
    expect(findTextOffsets('한글 한글', '한글')).toEqual([{ start: 0, end: 2 }, { start: 3, end: 5 }]);
    expect(findTextOffsets('abc', '')).toEqual([]);
    expect(findTextOffsets('abc', '없음')).toEqual([]);
  });
  it('finds across inline formatting while leaving the DOM untouched', () => {
    const root = document.createElement('article'); root.innerHTML = '<p>같은 <strong>문장</strong> 안의 링크 <a href="#">검색</a>입니다.</p>';
    const before = root.innerHTML;
    const matches = findDocumentRanges(root, '같은 문장');
    expect(matches).toHaveLength(1); expect(matches[0].toString()).toBe('같은 문장');
    expect(findDocumentRanges(root, '링크 검색')[0].toString()).toBe('링크 검색');
    expect(root.innerHTML).toBe(before);
  });
  it('does not join separate blocks or search hidden content and editor controls', () => {
    const root = document.createElement('article');
    root.innerHTML = '<h2>위</h2><p>아래</p><button>제외</button><p hidden>제외</p><p aria-hidden="true">제외</p><details><summary>토글</summary><p>제외</p></details><pre><code>검색할 코드</code></pre>';
    expect(findDocumentRanges(root, '위아래')).toHaveLength(0);
    expect(findDocumentRanges(root, '제외')).toHaveLength(0);
    expect(findDocumentRanges(root, '토글')[0].toString()).toBe('토글');
    expect(findDocumentRanges(root, '검색할 코드')[0].toString()).toBe('검색할 코드');
  });
  it('skips the children of a closed Notion toggle but keeps its title and open toggles', () => {
    const root = document.createElement('div');
    const toggle = (type: string, open: boolean, title: string, child: string) => `<div class="nb-block" data-type="${type}" data-open="${open}"><div class="nb-content nb-${type}" data-open="${open}"><span class="nb-marker" contenteditable="false"></span><span class="nb-text">${title}</span></div><div class="nb-children"><div class="nb-block" data-type="paragraph"><div class="nb-content nb-paragraph">${child}</div></div></div></div>`;
    root.innerHTML = toggle('toggle', false, '닫힌 토글', '숨은 자식') + toggle('heading', false, '닫힌 제목', '숨은 제목 자식') + toggle('toggle', true, '열린 토글', '보이는 자식');
    expect(findDocumentRanges(root, '숨은')).toHaveLength(0);
    expect(findDocumentRanges(root, '닫힌')).toHaveLength(2);
    expect(findDocumentRanges(root, '보이는 자식')[0].toString()).toBe('보이는 자식');
  });
});
