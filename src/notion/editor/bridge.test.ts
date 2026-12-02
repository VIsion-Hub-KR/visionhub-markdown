import { TextSelection } from '@milkdown/kit/prose/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNotionEditor } from './createEditor';

afterEach(() => { document.body.replaceChildren(); });

function setup(source: string) {
  const frame = document.createElement('div');
  frame.className = 'nb-editor';
  const mount = document.createElement('div');
  const overlay = document.createElement('div');
  overlay.className = 'nb-overlay';
  frame.append(mount, overlay);
  document.body.append(frame);
  const editor = createNotionEditor({ mount, source });
  return { frame, mount, overlay, editor, bridge: editor.bridge, view: editor.view };
}

/** Fake layout: jsdom has none. */
function place(element: Element, left: number, top: number, width: number, height: number) {
  element.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
}

describe('bridge (Phase-3 UI API)', () => {
  it('view, frame, overlay, blockAt with nesting level', () => {
    const { bridge, view, frame, overlay } = setup('부모\n\n- 목록\n  - 자식');
    expect(bridge.view).toBe(view);
    expect(bridge.frame()).toBe(frame);
    expect(bridge.overlay()).toBe(overlay);
    const second = view.state.doc.child(0).nodeSize;
    const hit = bridge.blockAt(second)!;
    expect(hit.node.firstChild!.textContent).toBe('목록');
    expect(hit.depth).toBe(0);
    expect(hit.dom.dataset.type).toBe('bulleted');
    const child = bridge.blockAt(second + 1 + hit.node.firstChild!.nodeSize + 1)!;
    expect(child.node.firstChild!.textContent).toBe('자식');
    expect(child.depth).toBe(1);
    expect(bridge.blockAt(1)).toBeNull(); // not a container position
  });
  it('subscribe: update events after dispatch; unsubscribe stops them', () => {
    const { bridge, view } = setup('글');
    const listener = vi.fn();
    const stop = bridge.subscribe(listener);
    view.dispatch(view.state.tr.insertText('!', 3));
    expect(listener).toHaveBeenCalledWith('update', bridge);
    stop();
    view.dispatch(view.state.tr.insertText('?', 3));
    expect(listener).toHaveBeenCalledTimes(1);
  });
  it('blockAtPoint: deepest block by height, pointer in the left gutter still counts; columns by x', () => {
    const { bridge, mount } = setup('위\n\n<p>\n부모\n\n자식\n</p>\n\n<columns>\n<column>\n왼쪽\n</column>\n<column>\n오른쪽\n</column>\n</columns>');
    const blocks = [...mount.querySelectorAll<HTMLElement>('.nb-block')];
    const byText = (text: string) => blocks.find(block => block.querySelector(':scope > .nb-content')?.textContent === text)!;
    place(byText('위'), 100, 0, 700, 36);
    place(byText('부모'), 100, 36, 700, 72);
    place(byText('자식'), 130, 72, 670, 36);
    const [list, left, right] = blocks.filter(block => block.dataset.type?.startsWith('column'));
    place(list, 100, 108, 700, 60);
    place(left, 100, 120, 330, 36);
    place(right, 470, 120, 330, 36);
    place(byText('왼쪽'), 100, 120, 330, 36);
    place(byText('오른쪽'), 470, 120, 330, 36);
    const textAt = (x: number, y: number) => bridge.blockAtPoint(x, y)?.node.firstChild!.textContent ?? bridge.blockAtPoint(x, y)?.node.firstChild!.type.name ?? null;
    expect(textAt(400, 10)).toBe('위');
    expect(textAt(400, 50)).toBe('부모');
    expect(textAt(400, 90)).toBe('자식');
    expect(textAt(40, 90)).toBe('자식'); // handle gutter
    expect(textAt(200, 130)).toBe('왼쪽');
    expect(textAt(600, 130)).toBe('오른쪽');
    expect(textAt(400, 500)).toBeNull();
  });
  it('hovered follows mousemove on the frame and clears on leave', () => {
    const { bridge, frame, mount } = setup('하나\n\n둘');
    const [one, two] = mount.querySelectorAll('.nb-block');
    place(one, 100, 0, 700, 36);
    place(two, 100, 36, 700, 36);
    const listener = vi.fn();
    bridge.subscribe(listener);
    frame.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 40 }));
    expect(bridge.hovered()?.node.firstChild!.textContent).toBe('둘');
    expect(listener).toHaveBeenCalledWith('hover', bridge);
    frame.dispatchEvent(new MouseEvent('mouseleave'));
    expect(bridge.hovered()).toBeNull();
  });
  it('run and dispatch change the document; selectionRect never throws without layout', () => {
    const { bridge, view, editor } = setup('글');
    expect(bridge.run((state, dispatch) => { dispatch?.(state.tr.insertText('머리 ', 2)); return true; })).toBe(true);
    bridge.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2, 4)));
    expect(editor.getMarkdown()).toBe('머리 글\n');
    expect(() => bridge.selectionRect()).not.toThrow();
  });
});
