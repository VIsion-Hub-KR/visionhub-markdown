import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findBlock, md, selected, stateOf } from '../../commands/_testkit';
import { createNotionEditor } from '../../editor/createEditor';
import { dropBlocks } from './applyDrop';
import { startBlockDrag } from './controller';
import { computeDrop, edgeDrop, type LayoutBlock } from './dropTarget';
import {
  atPoint, autoScrollSpeed, belowBlock, besideHandle, box, handleOrigin, handleTop, inHandleZone, passedDragThreshold, rightOf, submenuBeside,
} from './geometry';

// Numbers come from Notion measurements (1461×1560 window, page column x 363, width 720).

describe('handle geometry (REA §3-1, 추가측정 §3-8)', () => {
  it('H-1: the handle zone ends at block left + 70% of the block width (V1 #5: 720 → 504, 673 → 471)', () => {
    expect(inHandleZone(363 + 504, { left: 363, width: 720 }, 363)).toBe(true);
    expect(inHandleZone(363 + 507, { left: 363, width: 720 }, 363)).toBe(false);
    expect(inHandleZone(382 + 471, { left: 382, width: 673 }, 363)).toBe(true);
    expect(inHandleZone(382 + 474, { left: 382, width: 673 }, 363)).toBe(false);
  });
  it('the zone reaches left to the page handle (+ at −52) and not into the far margin (검수4 b08: x 120 hidden)', () => {
    expect(inHandleZone(311, { left: 363, width: 720 }, 363)).toBe(true);
    expect(inHandleZone(120, { left: 363, width: 720 }, 363)).toBe(false);
    expect(inHandleZone(320, { left: 408, width: 654 }, 363)).toBe(true); // nested child: by row, from the page handle
  });
  it('H-4/H-5: ⋮⋮ at block −28 (+ at −52), quote children −47; paragraph line top = block + 8', () => {
    expect(handleOrigin(363, 402, false)).toEqual({ left: 311, top: 402 });
    expect(handleOrigin(388, 0, true).left + 24).toBe(341); // V1 #6: ⋮⋮ 341 for a quote child at 388
    expect(handleTop({ kind: 'line', lineTop: 394 + 8, lineHeight: 24 })).toBe(402); // 검수3 H3
  });
  it('heading line centred (부록6D D10: H2 text box + 5.5), callout box top (H-6), divider centred (D9: block −5)', () => {
    expect(handleTop({ kind: 'line', lineTop: 100 + 2, lineHeight: 31.2 })).toBeCloseTo(105.6, 1);
    expect(handleTop({ kind: 'top', top: 456 })).toBe(456);
    expect(handleTop({ kind: 'center', blockTop: 500, blockHeight: 13 })).toBe(494.5);
  });
});

describe('menu placement (REA §3-2·§7, 검수3 B5·B9, V2 #5)', () => {
  const viewport = { width: 1461, height: 1560 };
  it('⋮⋮ click: card right = handle left − 5, centred on the handle (raw t3_blockmenu: card 65, 215)', () => {
    const placed = besideHandle(box(335, 455.1875, 18, 24), { width: 265, height: 504.4 }, viewport);
    expect(placed.left).toBe(65);
    expect(placed.top).toBeCloseTo(215, 0);
    expect(placed.placement).toBe('left');
  });
  it('⋮⋮ click: the left edge is the visible editor area — right of the handle when the sidebar leaves no room (2026-12-02 재현)', () => {
    const room = { width: 1100, height: 800, left: 248 };
    const placed = besideHandle(box(467, 344, 18, 24), { width: 265, height: 504.4 }, room);
    expect(placed.placement).toBe('right');
    expect(placed.left).toBe(467 + 18 + 5);
    expect(belowBlock(box(250, 100, 400, 30), { width: 265, height: 300 }, room).left).toBe(260);
    expect(atPoint(250, 100, { width: 265, height: 300 }, room).left).toBe(260);
    expect(rightOf(box(300, 100, 700, 28), { width: 265, height: 300 }, room).left).toBe(260);
    expect(submenuBeside(box(300, 100, 600, 400), box(300, 200, 600, 28), { width: 265, height: 200 }, room).left).toBe(260);
  });
  it('⋮⋮ click: kept 12px inside the window; right of the handle when the left side has no room (inference)', () => {
    expect(besideHandle(box(335, 20, 18, 24), { width: 265, height: 504.4 }, viewport).top).toBe(12);
    const narrow = besideHandle(box(100, 300, 18, 24), { width: 265, height: 300 }, { width: 800, height: 800 });
    expect(narrow).toMatchObject({ left: 123, placement: 'right' });
  });
  it('⌘/: card at the block bottom-left; above the block when the room below is short (V2 #5)', () => {
    expect(belowBlock(box(357, 394, 720, 40), { width: 265, height: 486.4 }, viewport)).toEqual({ left: 357, top: 434, placement: 'bottom-start' });
    const up = belowBlock(box(357, 1374, 720, 40), { width: 265, height: 486.4 }, viewport);
    expect(up.placement).toBe('top-start');
    expect(up.top + 486.4).toBeCloseTo(1374, 5); // card bottom = block top
  });
  it('submenu: card right − 4, centred on the row and clamped to the window top (raw t3: x 326, y 11.9)', () => {
    const card = box(65, 215, 265, 504.4);
    expect(submenuBeside(card, box(69, 297.4, 257, 28), { width: 220, height: 703 }, viewport)).toEqual({ left: 326, top: 12, placement: 'right' });
    const mid = submenuBeside(card, box(69, 600, 257, 28), { width: 220, height: 100 }, viewport);
    expect(mid.top).toBe(564); // 614 − 50
  });
  it('right click: top-left corner at the point, moves up near the bottom; ⋯ button: to its right', () => {
    expect(atPoint(400, 300, { width: 265, height: 317.4 }, viewport)).toEqual({ left: 400, top: 300, placement: 'point' });
    expect(atPoint(400, 1400, { width: 265, height: 317.4 }, viewport).placement).toBe('point-top');
    expect(rightOf(box(900, 300, 24, 24), { width: 265, height: 200 }, viewport)).toEqual({ left: 928, top: 300, placement: 'right' });
  });
});

describe('drag thresholds and auto-scroll (REA §9-2, 검수3 D1)', () => {
  it('starts at 7px, not at 3~6px', () => {
    expect(passedDragThreshold(6, 0)).toBe(false);
    expect(passedDragThreshold(0, -6)).toBe(false);
    expect(passedDragThreshold(7, 0)).toBe(true);
    expect(passedDragThreshold(0, 7)).toBe(true);
  });
  it('faster near the edge: 60px ≈ 55px per 0.2s, 10px ≈ 300~400px per 0.2s', () => {
    expect(autoScrollSpeed(60) * 0.2).toBeGreaterThan(50);
    expect(autoScrollSpeed(60) * 0.2).toBeLessThan(65);
    expect(autoScrollSpeed(10) * 0.2).toBeGreaterThanOrEqual(300);
    expect(autoScrollSpeed(10) * 0.2).toBeLessThanOrEqual(400);
    expect(autoScrollSpeed(80)).toBe(0);
  });
});

// Layout fixtures shaped like the Notion page in raw t7b/t7c (column x 363, width 720).
const paragraph = (pos: number, top: number): LayoutBlock => ({
  pos, type: 'paragraph', rect: box(363, top, 720, 40), row: box(363, top, 720, 40), textLeft: 371, childLeft: 393, childRight: 1077, childrenTop: null, toggleLike: false, canHaveChildren: true,
});
const listItem = (pos: number, top: number): LayoutBlock => ({ ...paragraph(pos, top), type: 'bulleted', rect: box(363, top, 720, 30), row: box(363, top, 720, 30), textLeft: 401, childLeft: 395, childRight: 1077 });
const base = { parent: null, columnAllowed: true, hitDragged: false };

describe('drop target (검수3 D6~D10)', () => {
  it('lower half → line at the block bottom, upper half → at its top; x0 width 720 (raw t7b D3: y 414 / 374)', () => {
    const d3 = paragraph(10, 374);
    expect(computeDrop({ ...base, x: 351, y: 404, hit: d3 })).toEqual({ plan: { mode: 'after', target: 10 }, visual: { line: { left: 363, top: 414, length: 720, vertical: false }, cover: null } });
    expect(computeDrop({ ...base, x: 351, y: 384, hit: d3 }).visual.line).toEqual({ left: 363, top: 374, length: 720, vertical: false });
  });
  it('a paragraph never nests, wherever the pointer is (16/16)', () => {
    for (const x of [351, 381, 431, 671]) expect(computeDrop({ ...base, x, y: 404, hit: paragraph(10, 374) }).plan.mode).toBe('after');
  });
  it('a list item nests when the pointer is over or right of its text, one level only (raw t7c: textL 401)', () => {
    const item = listItem(20, 700);
    expect(computeDrop({ ...base, x: 381, y: 722, hit: item }).plan.mode).toBe('after');
    for (const x of [411, 461, 701]) {
      const drop = computeDrop({ ...base, x, y: 722, hit: item });
      expect(drop.plan).toEqual({ mode: 'firstChild', target: 20 });
      expect(drop.visual.line).toEqual({ left: 395, top: 730, length: 682, vertical: false }); // x32 / 682 in Notion
    }
  });
  it('a toggle title gets the blue cover over the whole toggle and takes the block inside (D8)', () => {
    const toggle = { ...paragraph(30, 414), type: 'toggle', toggleLike: true };
    expect(computeDrop({ ...base, x: 450, y: 434, hit: toggle })).toEqual({ plan: { mode: 'lastChild', target: 30 }, visual: { line: null, cover: { rect: box(363, 414, 720, 40), weak: false } } });
    expect(computeDrop({ ...base, x: 450, y: 416, hit: toggle }).plan.mode).toBe('before');
  });
  it('inside a callout: line at the inner width plus a weak 0.07 cover over the callout, 2px inside (D9)', () => {
    const line = { ...paragraph(42, 477), rect: box(408, 477, 654, 40), row: box(408, 477, 654, 40), textLeft: 416 };
    const callout = { ...paragraph(40, 454), type: 'callout', rect: box(363, 454, 720, 82) };
    const drop = computeDrop({ ...base, x: 456, y: 507, hit: line, parent: callout, columnAllowed: false });
    expect(drop.visual).toEqual({ line: { left: 408, top: 517, length: 654, vertical: false }, cover: { rect: box(365, 456, 716, 78), weak: true } });
  });
  it('right of the block by 1px → vertical line 4×height at right + 4 (D10: −40…+0.5 horizontal, +1… vertical x 1087)', () => {
    const d4 = paragraph(50, 536);
    for (const k of [-40, -2, 0, 0.5]) expect(computeDrop({ ...base, x: 1083 + k, y: 556, hit: d4 }).visual.line?.vertical).toBe(false);
    for (const k of [1, 2, 10, 80]) {
      expect(computeDrop({ ...base, x: 1083 + k, y: 556, hit: d4 })).toEqual({ plan: { mode: 'column', target: 50 }, visual: { line: { left: 1087, top: 536, length: 40, vertical: true }, cover: null } });
    }
    expect(computeDrop({ ...base, x: 1090, y: 556, hit: d4, columnAllowed: false }).plan.mode).toBe('after');
  });
  it('a block with visible children: lower half of its row drops before its first child', () => {
    const parent = { ...listItem(60, 100), rect: box(363, 100, 720, 60), row: box(363, 100, 720, 30), childrenTop: 130 };
    expect(computeDrop({ ...base, x: 380, y: 120, hit: parent })).toEqual({ plan: { mode: 'firstChild', target: 60 }, visual: { line: { left: 395, top: 130, length: 682, vertical: false }, cover: null } });
  });
  it('the dragged block itself: only before/after; above the first / below the last page block', () => {
    expect(computeDrop({ ...base, x: 1200, y: 404, hit: paragraph(10, 374), hitDragged: true }).plan.mode).toBe('after');
    expect(edgeDrop(paragraph(0, 100), paragraph(90, 900), 50).plan).toEqual({ mode: 'before', target: 0 });
    expect(edgeDrop(paragraph(0, 100), paragraph(90, 900), 1000).plan).toEqual({ mode: 'after', target: 90 });
  });
});

describe('dropBlocks (REA §9-2)', () => {
  const pos = (state: ReturnType<typeof stateOf>, text: string) => findBlock(state.doc, text).pos;
  const apply = (markdown: string, drag: string[], mode: Parameters<typeof dropBlocks>[2]['mode'], target: string, copy = false) => {
    const state = stateOf(markdown);
    const tr = dropBlocks(state, drag.map(text => pos(state, text)), { mode, target: pos(state, target) }, { copy });
    return tr ? state.apply(tr) : null;
  };
  it('moves after / before a block; the moved block ends up block-selected (D11)', () => {
    const after = apply('가\n\n나\n\n다', ['가'], 'after', '다')!;
    expect(md(after)).toBe('나\n\n다\n\n가');
    expect(selected(after)).toEqual(['가']);
    expect(md(apply('가\n\n나\n\n다', ['다'], 'before', '가')!)).toBe('다\n\n가\n\n나');
  });
  it('nests as the first child of a list item, and into a toggle as its last child (closed stays closed)', () => {
    expect(md(apply('- 하나\n- 둘\n\n문단', ['문단'], 'firstChild', '하나')!)).toBe('- 하나\n  <p>\n  문단\n  </p>\n- 둘');
    const toggle = apply('<toggle>\n토글\n\n안\n</toggle>\n\n문단', ['문단'], 'lastChild', '토글')!;
    expect(md(toggle)).toBe('<toggle>\n토글\n\n안\n\n문단\n</toggle>');
    expect(toggle.doc.firstChild!.firstChild!.attrs.open).toBe(false);
  });
  it('moves into a callout between its lines', () => {
    expect(md(apply('<callout icon="💡">\n첫 줄\n</callout>\n\n문단', ['문단'], 'after', '첫 줄')!)).toBe('<callout icon="💡">\n첫 줄\n\n문단\n</callout>');
  });
  it('column drop: target in column 1, dragged block in column 2 (raw t7d_drop afterColumn)', () => {
    const state = apply('끌기\n\n대상\n\n끝', ['끌기'], 'column', '대상')!;
    expect(md(state)).toBe('<columns>\n<column>\n대상\n</column>\n<column>\n끌기\n</column>\n</columns>\n\n끝');
    expect(selected(state)).toEqual(['끌기']);
  });
  it('beside a block inside a column adds a column; emptied columns go away and a single column unwraps (inference)', () => {
    const columns = '<columns>\n<column>\n왼\n</column>\n<column>\n오\n</column>\n</columns>';
    expect(md(apply(`${columns}\n\n새`, ['새'], 'column', '오')!)).toBe('<columns>\n<column>\n왼\n</column>\n<column>\n오\n</column>\n<column>\n새\n</column>\n</columns>');
    expect(md(apply(`${columns}\n\n끝`, ['오'], 'after', '끝')!)).toBe('왼\n\n끝\n\n오');
  });
  it('⌥ drag copies: the original stays and the copy is selected (D13)', () => {
    const state = apply('가\n\n나', ['가'], 'after', '나', true)!;
    expect(md(state)).toBe('가\n\n나\n\n가');
    expect(selected(state)).toEqual(['가']);
    expect(state.selection.from).toBeGreaterThan(pos(state, '나'));
  });
  it('several selected blocks move together in document order', () => {
    expect(md(apply('가\n\n나\n\n다\n\n라', ['나', '가'], 'after', '라')!)).toBe('다\n\n라\n\n가\n\n나');
  });
  it('no change: next to itself, into its own subtree, or a child the target cannot hold', () => {
    expect(apply('가\n\n나', ['가'], 'after', '가')).toBeNull();
    expect(apply('- 부모\n  - 자식', ['부모'], 'after', '자식')).toBeNull();
    expect(apply('# 제목\n\n문단', ['문단'], 'firstChild', '제목')).toBeNull();
  });
});

describe('drop line fade (REA §9-1·§9-2 D5, 검수3 raw t7b "tr": "opacity 0.2s")', () => {
  it('editor.css: opacity 0.2s transition (fades in and out), no one-way animation', () => {
    const css = readFileSync('src/notion/styles/editor.css', 'utf8'); // vitest empties CSS imports; runs from the app root
    const rule = /\.nb-drop-line \{([^}]*)\}/.exec(css)![1];
    expect(rule).toMatch(/transition: opacity 0\.2s;/);
    expect(rule).not.toMatch(/animation/);
  });
  it('the drag shows and hides the line with opacity 1/0, never display:none', () => {
    const frame = document.createElement('div');
    frame.className = 'nb-editor';
    const mount = document.createElement('div'), overlay = document.createElement('div');
    overlay.className = 'nb-overlay';
    frame.append(mount, overlay);
    document.body.append(frame);
    const editor = createNotionEditor({ mount, source: '가\n\n나\n\n<toggle>\n토글\n</toggle>' });
    // jsdom has no layout: three 40px rows at x 363, width 720.
    [...mount.querySelectorAll<HTMLElement>(':scope > .nb-block')].forEach((dom, i) => {
      dom.getBoundingClientRect = () => ({ left: 363, top: 100 + 40 * i, right: 1083, bottom: 140 + 40 * i, width: 720, height: 40, x: 363, y: 100 + 40 * i, toJSON() {} }) as DOMRect;
    });
    const move = (y: number) => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 400, clientY: y }));
    const drag = startBlockDrag(editor.bridge, [0], { x: 340, y: 110 }, () => {})!;
    const line = overlay.querySelector<HTMLElement>('.nb-drop-line')!;
    expect(line.style.display).toBe('');
    expect(line.style.opacity).toBe('1'); // over itself: line before/after it
    move(175); // lower half of 나
    expect([line.style.opacity, line.style.top]).toEqual(['1', '180px']);
    move(200); // toggle title: blue cover, no line (D8)
    expect([line.style.opacity, line.style.display, line.style.top]).toEqual(['0', '', '180px']); // fades out where it was
    drag.cancel();
    expect(overlay.querySelector('.nb-drop-line')).toBeNull();
    editor.destroy();
    frame.remove();
  });
});
