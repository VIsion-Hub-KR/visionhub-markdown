import { describe, expect, it } from 'vitest';
import { EditorState, NodeSelection } from '@milkdown/kit/prose/state';
import { serializeNotionMarkdown } from '../markdown';
import { run, stateOf } from '../commands/_testkit';
import { viewport } from './inlineKit';
import {
  applyColor, centeredBelow, clearFormatting, colorLabel, emojiQuery, inlineEquationTr, leftBelow, linkEditTr, linkTarget, normalizeHref,
  setEquationTex, toolbarInfo, toolbarPlacement, turnIdOf, TURN_ITEMS,
} from './inline';

const plain = (state: EditorState) => serializeNotionMarkdown(state.doc).trimEnd();

describe('toolbarInfo — when the toolbar shows and what it shows (REA §3-4, 부록6C §2-2)', () => {
  it('no toolbar for a caret, a block selection or text inside code', () => {
    expect(toolbarInfo(stateOf('가‸나'))).toBeNull();
    expect(toolbarInfo(stateOf('```js\n‸ab‸\n```'))).toBeNull();
    const blocks = stateOf('가나');
    expect(toolbarInfo(blocks.apply(blocks.tr.setSelection(NodeSelection.create(blocks.doc, 1))))).toBeNull();
  });
  it('pressed = every selected run has the format; mixed shows nothing', () => {
    const all = toolbarInfo(stateOf('가‸**나다**‸라'))!;
    expect(all.active).toEqual({ bold: true, italic: false, underline: false, strike: false, code: false, link: false });
    expect(toolbarInfo(stateOf('‸가**나다**‸라'))!.active.bold).toBe(false);
    expect(toolbarInfo(stateOf('[‸링크‸](https://a.example)'))!.active.link).toBe(true);
  });
  it('one block: 전환 label is the block kind, link/equation/… stay on', () => {
    const info = toolbarInfo(stateOf('‸가나‸'))!;
    expect(info).toMatchObject({ multiBlock: false, blockLabel: '일반 텍스트', turnId: 'paragraph' });
    expect(toolbarInfo(stateOf('## ‸제목‸'))).toMatchObject({ blockLabel: '제목2', turnId: 'heading2' });
    expect(toolbarInfo(stateOf('- [ ] ‸할 일‸'))).toMatchObject({ blockLabel: '할 일 목록', turnId: 'todo' });
  });
  it('several blocks: multiBlock (link, √x, … off; card right of the column)', () => {
    expect(toolbarInfo(stateOf('가‸나\n\n다‸라'))!.multiBlock).toBe(true);
  });
  it('color state: uniform text color / background, null = default, undefined = mixed', () => {
    expect(toolbarInfo(stateOf('<span color="red">‸빨강‸</span>'))!.color).toEqual({ text: 'red', background: null });
    expect(toolbarInfo(stateOf('<span color="blue_bg">‸파랑‸</span>'))!.color).toEqual({ text: null, background: 'blue_bg' });
    expect(toolbarInfo(stateOf('‸가<span color="red">나</span>‸'))!.color).toEqual({ text: undefined, background: null });
  });
  it('전환 list: 23 Notion items without 페이지 / 페이지 위치 (부록6C §2-3)', () => {
    expect(TURN_ITEMS.map(item => item.label)).toEqual([
      '텍스트', '제목1', '제목2', '제목3', '제목4', '글머리 기호 목록', '번호 매기기 목록', '할 일 목록', '토글 목록', '코드', '인용', '콜아웃',
      '수학 공식 블록', '토글 제목1', '토글 제목2', '토글 제목3', '토글 제목4', '2개의 열', '3개의 열', '4개의 열', '5개의 열',
    ]);
    const state = stateOf('<toggle heading="h3">\n제목\n</toggle>');
    expect(turnIdOf(state.doc.firstChild!.firstChild!)).toBe('toggle_heading3');
  });
});

describe('format commands (부록6C §2-4·§2-5)', () => {
  it('형식 초기화 removes bold, italic, underline, strike, code and color, keeps links', () => {
    const next = run(stateOf('‸**굵**<span color="red">*빨*</span>~~취~~`코`[링](https://a.example)‸'), clearFormatting);
    expect(plain(next)).toBe('굵빨취코[링](https://a.example)');
  });
  it('color menu: a value sets the color mark; 기본 텍스트 / 기본 배경 remove only that kind', () => {
    const red = run(stateOf('가‸나다‸라'), applyColor('text', 'red'));
    expect(plain(red)).toBe('가<span color="red">나다</span>라');
    expect(plain(run(red, applyColor('background', 'yellow_bg')))).toBe('가<span color="yellow_bg">나다</span>라'); // one color per run
    expect(plain(run(red, applyColor('background', null)))).toBe('가<span color="red">나다</span>라');
    expect(plain(run(red, applyColor('text', null)))).toBe('가나다라');
    const bg = stateOf('<span color="blue_bg">‸파랑‸</span>');
    expect(plain(run(bg, applyColor('text', null)))).toBe('<span color="blue_bg">파랑</span>');
    expect(plain(run(bg, applyColor('background', null)))).toBe('파랑');
  });
  it('color cell names follow Notion (raw s07b)', () => {
    expect(colorLabel('red', 'text')).toBe('빨간색 텍스트');
    expect(colorLabel('blue_bg', 'background')).toBe('파란색 배경');
    expect(colorLabel(null, 'background')).toBe('기본 배경');
  });
});

describe('link popover logic (부록6C §2-6)', () => {
  it('range → add; range or caret inside a link → edit that link; bare caret / several blocks → nothing', () => {
    expect(linkTarget(stateOf('가‸나다‸라'))).toEqual({ mode: 'insert', from: 3, to: 5, href: '', text: '나다' });
    expect(linkTarget(stateOf('가[나‸다](https://a.example)라'))).toMatchObject({ mode: 'edit', href: 'https://a.example', text: '나다' });
    expect(linkTarget(stateOf('가[‸나다‸](https://a.example)라'))).toMatchObject({ mode: 'edit', from: 3, to: 5 });
    expect(linkTarget(stateOf('가‸나'))).toBeNull();
    expect(linkTarget(stateOf('가‸나\n\n다‸라'))).toBeNull();
  });
  it('apply: new link on the range; edit changes URL and link text; empty URL removes; the link text stays selected', () => {
    const state = stateOf('가‸나다‸라');
    const added = linkEditTr(state, linkTarget(state)!, 'https://a.example');
    const next = state.apply(added.tr);
    expect(plain(next)).toBe('가[나다](https://a.example)라');
    expect([next.selection.from, next.selection.to]).toEqual([3, 5]);
    const edited = next.apply(linkEditTr(next, linkTarget(next)!, 'https://b.example', '새 제목').tr);
    expect(plain(edited)).toBe('가[새 제목](https://b.example)라');
    expect(plain(edited.apply(linkEditTr(edited, linkTarget(edited)!, '').tr))).toBe('가새 제목라');
  });
  it('only "www." gets a scheme; paths and anchors stay', () => {
    expect(normalizeHref(' www.example.com ')).toBe('https://www.example.com');
    expect(normalizeHref('notes.md')).toBe('notes.md');
    expect(normalizeHref('#제목')).toBe('#제목');
  });
});

describe('inline equation (부록6C §2-8)', () => {
  it('√x / ⌘⇧E: selected text becomes the TeX; a caret inserts an empty equation; code text cannot', () => {
    const state = stateOf('면적 ‸x^2‸ 입니다');
    const made = inlineEquationTr(state)!;
    expect(made.tex).toBe('x^2');
    const next = state.apply(made.tr);
    expect(plain(next)).toBe('면적 $x^2$ 입니다');
    expect(next.selection).toBeInstanceOf(NodeSelection);
    expect(plain(next.apply(setEquationTex(next, made.pos, 'x^3')!))).toBe('면적 $x^3$ 입니다');
    expect(inlineEquationTr(stateOf('가‸'))!.tex).toBe('');
    expect(inlineEquationTr(stateOf('```js\n‸ab‸\n```'))).toBeNull();
    expect(inlineEquationTr(stateOf('가‸나\n\n다‸라'))).toBeNull();
  });
});

describe('`:` emoji query (부록6C C50)', () => {
  it('opens from the first letter after ":" at line start or after a space; not inside words or times', () => {
    expect(emojiQuery(stateOf(':‸'))).toBeNull();
    expect(emojiQuery(stateOf(':s‸'))).toEqual({ from: 2, to: 4, query: 's' });
    expect(emojiQuery(stateOf('시험: :smile‸'))?.query).toBe('smile');
    expect(emojiQuery(stateOf('글 :웃‸'))?.query).toBe('웃');
    expect(emojiQuery(stateOf('10:30‸'))).toBeNull();
    expect(emojiQuery(stateOf('https://a‸'))).toBeNull();
    expect(emojiQuery(stateOf(':smile ‸'))).toBeNull();
  });
});

describe('placement math (viewport px)', () => {
  const vp = { width: 1440, height: 900 };
  const size = { width: 192, height: 113 };
  it('one block: card = selection end + 16, selection bottom + 16 (검수3 T3)', () => {
    expect(toolbarPlacement({ left: 628.36, right: 628.36, top: 498.19, bottom: 516.19 }, 498.19, null, size, vp)).toEqual({ left: 644.36, top: 532.19 });
  });
  it('several blocks: card = column right + 22, first line top + 2 (outer box +6 / −14, card +16; 부록6C §2-1)', () => {
    expect(toolbarPlacement({ left: 400, right: 400, top: 340, bottom: 360 }, 321, { columnRight: 1073, firstTop: 317 }, size, { width: 1441, height: 868 })).toEqual({ left: 1095, top: 319 });
  });
  it('no room below → above the selection; never past the right edge', () => {
    expect(toolbarPlacement({ left: 100, right: 100, top: 840, bottom: 860 }, 840, null, size, vp)).toEqual({ left: 116, top: 711 });
    expect(toolbarPlacement({ left: 1400, right: 1400, top: 100, bottom: 120 }, 100, null, size, vp).left).toBe(1440 - 192 - 8);
  });
  it('link edit window centered under the link +8.5; icon picker centered under the icon +4 (raw s11, G3 x03)', () => {
    expect(centeredBelow({ left: 383.9, right: 411.6, top: 254.5, bottom: 273.5 }, 8.5, { width: 330, height: 189 }, vp)).toEqual({ left: 232.75, top: 282 });
    expect(centeredBelow({ left: 384, right: 408, top: 401.5, bottom: 425.5 }, 4, { width: 408, height: 390 }, vp)).toEqual({ left: 192, top: 429.5 });
    expect(leftBelow({ left: 50, right: 82, top: 10, bottom: 38 }, 4, { width: 190, height: 277 }, vp)).toEqual({ left: 50, top: 42 });
  });
  it('left edge = the visible editor area (`left`), not the window: the recent-file sidebar covers x < 248 (2026-12-02 캡처)', () => {
    const room = { width: 1100, height: 800, left: 248 };
    expect(centeredBelow({ left: 365, right: 389, top: 259, bottom: 283 }, 4, { width: 408, height: 390 }, room)).toEqual({ left: 256, top: 287 });
    expect(leftBelow({ left: 250, right: 282, top: 10, bottom: 38 }, 4, { width: 190, height: 277 }, room).left).toBe(256);
  });
});

describe('viewport — room for floating cards', () => {
  it('narrows x to the scroll area that clips `.nb-overlay` (sidebar on the left, outline on the right)', () => {
    const scroll = document.createElement('div');
    scroll.style.overflowX = 'auto';
    scroll.innerHTML = '<div class="nb-editor"><div class="nb-overlay"></div></div>';
    document.body.append(scroll);
    Object.defineProperty(scroll, 'clientWidth', { configurable: true, value: 600 });
    scroll.getBoundingClientRect = () => ({ left: 248, top: 68, right: 848, bottom: 768, width: 600, height: 700 }) as DOMRect;
    expect(viewport(scroll.querySelector('.nb-overlay'))).toEqual({ width: 848, height: window.innerHeight, left: 248 });
    scroll.remove();
  });
  it('is the window without an element, without a clipping parent, or without layout (jsdom)', () => {
    const window_ = { width: window.innerWidth, height: window.innerHeight };
    expect(viewport()).toEqual(window_);
    const plain = document.createElement('div');
    plain.innerHTML = '<div class="nb-editor"><div class="nb-overlay"></div></div>';
    document.body.append(plain);
    expect(viewport(plain.querySelector('.nb-overlay'))).toEqual(window_);
    plain.style.overflowX = 'auto'; // clips, but clientWidth 0 = no layout
    expect(viewport(plain.querySelector('.nb-overlay'))).toEqual(window_);
    plain.remove();
  });
});
