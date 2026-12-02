import { BlockSelection } from '../../commands/selection';
import { blockAt, childRefs, parentBlock, topMost, typeOf, type BlockRef } from '../../commands/structure';
import type { BlockHit, NotionBridge } from '../../editor/bridge';
import { canHaveChildren, contentOf } from '../../schema';
import { dropBlocks } from './applyDrop';
import { createAutoScroller } from './autoScroll';
import { computeDrop, edgeDrop, type Drop, type LayoutBlock } from './dropTarget';
import { box, toBox } from './geometry';

// One ⋮⋮ drag: ghost copy, 4px drop line / blue cover, auto-scroll, Esc cancel, ⌥ copy, drop. REA 본문 §9-2, 검수3 D2~D13.

const isToggleLike = (ref: BlockRef) => {
  const content = contentOf(ref.node);
  return content.type.name === 'toggle' || (content.type.name === 'heading' && !!content.attrs.toggle);
};

/** Measure one block for computeDrop. */
export function layoutOf(bridge: NotionBridge, pos: number): LayoutBlock | null {
  const view = bridge.view;
  const hit = bridge.blockAt(pos);
  const ref = view ? blockAt(view.state.doc, pos) : null;
  if (!hit || !ref) return null;
  const rect = toBox(hit.dom.getBoundingClientRect());
  const content = hit.dom.firstElementChild as HTMLElement | null;
  const children = hit.dom.querySelector<HTMLElement>(':scope > .nb-children');
  const firstChild = children?.querySelector<HTMLElement>(':scope > .nb-block') ?? null;
  const childRect = firstChild && children!.getClientRects().length ? firstChild.getBoundingClientRect() : null;
  const style = getComputedStyle(hit.dom);
  const text = content?.querySelector<HTMLElement>(':scope > .nb-text') ?? content;
  const textLeft = text ? text.getBoundingClientRect().left + (text === content ? parseFloat(getComputedStyle(text).paddingLeft) || 0 : 0) : rect.left;
  const rowBottom = childRect ? childRect.top : rect.bottom;
  return {
    pos,
    type: typeOf(ref),
    rect,
    row: box(rect.left, rect.top, rect.width, Math.max(0, rowBottom - rect.top)),
    textLeft,
    childLeft: childRect ? childRect.left : rect.left + (parseFloat(style.paddingLeft) || 0) + 24, // `.nb-children` indent 24 (editor.css)
    childRight: childRect ? childRect.right : rect.right - (parseFloat(style.paddingRight) || 0),
    childrenTop: childRect ? childRect.top : null,
    toggleLike: isToggleLike(ref),
    canHaveChildren: canHaveChildren(ref.node),
  };
}

export type DragHandle = { cancel(): void };

/**
 * Start dragging the blocks at `positions` (already past the 7px threshold). `grab` = pointer at press time.
 * Events go to `window`; the caller keeps pointer capture on the handle so moves outside the window still arrive.
 */
export function startBlockDrag(bridge: NotionBridge, positions: number[], grab: { x: number; y: number }, onEnd: () => void): DragHandle | null {
  const view = bridge.view, overlay = bridge.overlay(), frame = bridge.frame();
  if (!view || !overlay || !frame) return null;
  const refs = topMost(positions.map(pos => blockAt(view.state.doc, pos)).filter((ref): ref is BlockRef => !!ref));
  const doms = refs.map(ref => bridge.blockAt(ref.pos)?.dom).filter((dom): dom is HTMLElement => !!dom);
  if (!refs.length || !doms.length) return null;
  const dragged = refs.map(ref => ref.pos);
  const origin = () => overlay.getBoundingClientRect();

  // Ghost: same-size copy, opacity 0.4, no shadow, keeps the grab offset (검수3 D3). The original stays as is (D4).
  const first = doms[0].getBoundingClientRect();
  const ghost = document.createElement('div');
  ghost.className = 'nb-drag-ghost';
  const page = document.createElement('div');
  page.className = 'nb-doc';
  page.setAttribute('aria-hidden', 'true');
  Object.assign(page.style, { margin: '0', padding: '0', maxWidth: 'none', width: `${first.width}px`, fontFamily: 'var(--nb-font)', fontSize: 'var(--nb-fs)', lineHeight: 'var(--nb-lh)', color: 'var(--nb-text)' });
  for (const dom of doms) {
    const clone = dom.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
    clone.style.width = `${dom.getBoundingClientRect().width}px`;
    page.append(clone);
  }
  ghost.append(page);
  const offset = { x: first.left - grab.x, y: first.top - grab.y };
  const line = document.createElement('div');
  line.className = 'nb-drop-line';
  line.style.opacity = '0'; // shown and hidden with the 0.2s opacity fade (검수3 D5), never display:none
  const cover = document.createElement('div');
  cover.className = 'nb-drop-target';
  cover.style.display = 'none';
  overlay.append(cover, line, ghost);
  void line.offsetWidth; // start from opacity 0 so the first line fades in

  let pointer = { x: grab.x, y: grab.y };
  let drop: Drop | null = null;
  const root = document.documentElement;
  const cursor = root.style.cursor;
  root.style.cursor = 'grabbing'; // 검수3 D2

  const draggedAncestor = (pos: number): number | null => {
    for (let ref: BlockRef | null = blockAt(view.state.doc, pos); ref; ref = parentBlock(view.state.doc, ref)) if (dragged.includes(ref.pos)) return ref.pos;
    return null;
  };

  const locate = (): Drop | null => {
    const doc = view.state.doc;
    const hit: BlockHit | null = bridge.blockAtPoint(pointer.x, pointer.y);
    if (!hit) {
      // Above the first / below the last page block (document padding).
      let lastPos = 0;
      doc.forEach((_, at) => { lastPos = at; });
      const a = layoutOf(bridge, 0), b = layoutOf(bridge, lastPos);
      return a && b ? edgeDrop(a, b, pointer.y) : null;
    }
    let pos = hit.pos;
    // Inside a column but below its blocks: after the column's last block.
    if (contentOf(hit.node).type.name === 'column') {
      const column = blockAt(doc, pos);
      const kids = column ? childRefs(column) : [];
      if (!kids.length) return null;
      pos = kids[kids.length - 1].pos;
    }
    const hitDragged = draggedAncestor(pos);
    if (hitDragged !== null) pos = hitDragged;
    const layout = layoutOf(bridge, pos);
    if (!layout) return null;
    if (layout.type === 'column_list') {
      // On the column list's own padding: before or after the whole list (computeDrop's "itself" rule = halves only).
      return computeDrop({ x: pointer.x, y: pointer.y, hit: { ...layout, row: layout.rect, childrenTop: null, toggleLike: false }, parent: null, columnAllowed: false, hitDragged: true });
    }
    const ref = blockAt(doc, pos)!;
    const parentRef = parentBlock(doc, ref);
    const parent = parentRef ? layoutOf(bridge, parentRef.pos) : null;
    const columnAllowed = !parentRef || typeOf(parentRef) === 'column';
    return computeDrop({ x: pointer.x, y: pointer.y, hit: layout, parent, columnAllowed, hitDragged: hitDragged !== null });
  };

  const paint = () => {
    const o = origin();
    ghost.style.left = `${pointer.x + offset.x - o.left}px`;
    ghost.style.top = `${pointer.y + offset.y - o.top}px`;
    drop = locate();
    const visual = drop?.visual;
    if (visual?.line) {
      const { left, top, length, vertical } = visual.line;
      if (vertical) line.setAttribute('data-orientation', 'vertical'); else line.removeAttribute('data-orientation');
      Object.assign(line.style, { opacity: '1', left: `${left - o.left}px`, top: `${top - o.top}px`, width: vertical ? '4px' : `${length}px`, height: vertical ? `${length}px` : '4px' });
    } else line.style.opacity = '0'; // fades out where it was
    if (visual?.cover) {
      const { rect, weak } = visual.cover;
      cover.toggleAttribute('data-weak', weak);
      Object.assign(cover.style, { display: '', left: `${rect.left - o.left}px`, top: `${rect.top - o.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    } else cover.style.display = 'none';
  };

  const scroller = createAutoScroller(frame, paint);
  let done = false;
  const finish = (apply: boolean, copy: boolean) => {
    if (done) return;
    done = true;
    scroller.stop();
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('keydown', onKey, true);
    ghost.remove(); line.remove(); cover.remove();
    root.style.cursor = cursor;
    if (apply && drop && view.editable) {
      const tr = dropBlocks(view.state, dragged, drop.plan, { copy });
      if (tr) view.dispatch(tr);
      else view.dispatch(view.state.tr.setSelection(BlockSelection.create(view.state.doc, dragged))); // dropped in place: stays selected (D11)
    }
    view.focus();
    onEnd();
  };
  const onMove = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY }; paint(); scroller.move(pointer.x, pointer.y); };
  const onUp = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY }; paint(); finish(true, event.altKey); }; // ⌥ = copy (D13)
  const onCancel = () => finish(false, false);
  // Esc cancels: back to the original place, and no block menu after release (D12).
  const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false, false); } };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  window.addEventListener('keydown', onKey, true);
  paint();
  return { cancel: onCancel };
}
