import { undo } from '@milkdown/kit/prose/history';
import { TextSelection } from '@milkdown/kit/prose/state';
import { afterEach, describe, expect, it, vi } from 'vitest';

const bus = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: bus.invoke }));
import { cellTextStart, tableAt } from '../commands/table';
import { createNotionEditor, type NotionEditorInstance } from './createEditor';
import { cellRangeOf, cellsText, clearRange, rangeRect, setCellRange, type CellRange } from './tableRange';

// Cell range state, keys and copy in a real editor (jsdom). REA 부록6D D1-15. The pointer drag that makes a range is
// ui/TableControls.tsx (TableControls.test.tsx); here the range is set directly.

const editors: NotionEditorInstance[] = [];
afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy());
  document.body.replaceChildren();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.clearAllMocks();
});

const T = '| a | b | c |\n| --- | --- | --- |\n| d | e | f |\n| g | h | i |';

function setup(source = T) {
  const mount = document.body.appendChild(document.createElement('div'));
  const editor = createNotionEditor({ mount, source });
  editors.push(editor);
  const { view } = editor;
  const table = tableAt(view.state, 0)!;
  /** Range from `anchor` to `head` with the caret at the anchor cell start, as the drag leaves it. */
  const select = (anchor: [number, number], head: [number, number], dragging = false) => {
    const range: CellRange = { pos: table.pos, anchor: { row: anchor[0], col: anchor[1] }, head: { row: head[0], col: head[1] }, dragging };
    const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, cellTextStart(tableAt(view.state, 0)!, anchor[0], anchor[1])!));
    view.dispatch(setCellRange(tr, range));
  };
  const key = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    view.dom.dispatchEvent(event);
    return event;
  };
  return { editor, view, select, key, md: () => editor.getMarkdown().replace(/\n$/, '') };
}

/** Fake ClipboardEvent: a plain Event with a DataTransfer-like `clipboardData` (as clipboardPlugin.test.ts). */
function clip(target: Element, type: 'copy' | 'beforecopy') {
  const store: Record<string, string> = {};
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: (kind: string) => store[kind] ?? '', setData: (kind: string, value: string) => { store[kind] = value; } } });
  target.dispatchEvent(event);
  return { event, store };
}

describe('칸 범위 상태 (D1-15)', () => {
  it('anchor / head → one rectangle; the caret stays a caret in the anchor cell; the editor gets data-cell-range', () => {
    const { view, select } = setup();
    select([2, 1], [1, 0]);
    const range = cellRangeOf(view.state)!;
    expect(rangeRect(range)).toEqual({ top: 1, left: 0, bottom: 2, right: 1 });
    expect(view.state.selection.empty).toBe(true);
    expect(view.state.selection.$from.parent.textContent).toBe('h');
    expect(view.dom.getAttribute('data-cell-range')).toBe('true');
    view.dispatch(setCellRange(view.state.tr, null));
    expect(cellRangeOf(view.state)).toBeNull();
    expect(view.dom.hasAttribute('data-cell-range')).toBe(false);
  });
  it('a cell outside the table or a position that is not a table: no range', () => {
    const { view } = setup();
    view.dispatch(setCellRange(view.state.tr, { pos: 1, anchor: { row: 0, col: 0 }, head: { row: 3, col: 0 }, dragging: false }));
    expect(cellRangeOf(view.state)).toBeNull();
    view.dispatch(setCellRange(view.state.tr, { pos: 0, anchor: { row: 0, col: 0 }, head: { row: 0, col: 0 }, dragging: false }));
    expect(cellRangeOf(view.state)).toBeNull(); // 0 is the block container, not the table
  });
  it('typing, a caret move or another edit ends the range (inference)', () => {
    const { view, select } = setup();
    select([0, 0], [1, 1]);
    view.dispatch(view.state.tr.insertText('x'));
    expect(cellRangeOf(view.state)).toBeNull();
    select([0, 0], [1, 1]);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.selection.from + 1)));
    expect(cellRangeOf(view.state)).toBeNull();
    select([0, 0], [1, 1]);
    view.dispatch(view.state.tr.setMeta('focus', true)); // a transaction that changes neither keeps it
    expect(cellRangeOf(view.state)).not.toBeNull();
  });
  it('while dragging, the browser selection stretched over the cells keeps the caret (createSelectionBetween)', () => {
    const { view, select } = setup();
    select([0, 0], [1, 1], true);
    const caret = view.state.selection;
    const $a = view.state.doc.resolve(caret.from), $b = view.state.doc.resolve(caret.from + 12);
    expect(view.someProp('createSelectionBetween', f => f(view, $a, $b))).toBe(caret);
    select([0, 0], [1, 1], false);
    expect(view.someProp('createSelectionBetween', f => f(view, $a, $b))).toBeUndefined();
  });
});

describe('칸 범위 키 (D1-15, 추론)', () => {
  it('Backspace / Delete: the text of the range cells goes in one undo step; the range stays; ⌘Z brings the text back', () => {
    const { view, select, key, md } = setup();
    select([1, 0], [2, 1]);
    expect(key('Backspace').defaultPrevented).toBe(true);
    expect(md()).toBe('| a | b | c |\n| --- | --- | --- |\n|  |  | f |\n|  |  | i |');
    expect(cellRangeOf(view.state)).not.toBeNull();
    expect(view.state.selection.$from.parent).toBe(view.state.doc.firstChild!.firstChild!.child(1).child(0)); // caret kept in the anchor cell
    undo(view.state, view.dispatch);
    expect(md()).toBe(T);
    expect(cellRangeOf(view.state)).toBeNull(); // undo is another edit (inference)
    expect(undo(view.state, view.dispatch)).toBe(false); // one step only
    select([0, 1], [0, 2]);
    key('Delete');
    expect(md()).toBe('| a |  |  |\n| --- | --- | --- |\n| d | e | f |\n| g | h | i |');
  });
  it('Backspace on empty cells does nothing and is consumed (no cell join)', () => {
    const { view, select, key, md } = setup('|  |  |\n| --- | --- |\n| x |  |');
    select([0, 0], [0, 1]);
    expect(key('Backspace').defaultPrevented).toBe(true);
    expect(md()).toBe('|  |  |\n| --- | --- |\n| x |  |');
    expect(clearRange(view.state)).toBeNull();
  });
  it('Esc clears the range and keeps the caret (no block selection)', () => {
    const { view, select, key } = setup();
    select([0, 0], [2, 2]);
    const caret = view.state.selection.from;
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(cellRangeOf(view.state)).toBeNull();
    expect(view.state.selection).toBeInstanceOf(TextSelection);
    expect(view.state.selection.from).toBe(caret);
  });
  it('without a range the keys act as before: Backspace at a cell start does not clear other cells, Esc selects the block', () => {
    const { view, key, md } = setup();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellTextStart(tableAt(view.state, 0)!, 1, 1)!)));
    key('Backspace');
    expect(md()).toBe(T);
    key('Escape');
    expect(view.state.selection.constructor.name).toBe('BlockSelection');
  });
  it('a read-only editor ignores the keys', () => {
    const { editor, view, select, key, md } = setup();
    select([0, 0], [1, 1]);
    editor.setEditable(false);
    expect(key('Backspace').defaultPrevented).toBe(false);
    expect(md()).toBe(T);
  });
});

describe('칸 범위 복사 (D1-15, 추론)', () => {
  it('copy event: the cells as tab-separated rows (text/plain only); beforecopy is cancelled so a caret can copy', () => {
    const { view, select } = setup();
    select([2, 1], [1, 2]);
    expect(clip(view.dom, 'beforecopy').event.defaultPrevented).toBe(true);
    const { event, store } = clip(view.dom, 'copy');
    expect(event.defaultPrevented).toBe(true);
    expect(store).toEqual({ 'text/plain': 'e\tf\nh\ti' });
  });
  it('without a range a caret copies nothing and beforecopy is left alone', () => {
    const { view } = setup();
    expect(clip(view.dom, 'beforecopy').event.defaultPrevented).toBe(false);
    expect(clip(view.dom, 'copy').store).toEqual({});
  });
  it('cell text: mentions and equations as Notion\'s plain copy, a line break or tab in quotes', () => {
    const { view } = setup('| x<br />y | $a^2$ |\n| --- | --- |\n| "q" | z |');
    const table = tableAt(view.state, 0)!.node;
    expect(cellsText(table, { top: 0, left: 0, bottom: 1, right: 1 })).toBe('"x\ny"\t$a^2$\n"q"\tz');
  });
  it('in the app ⌘C writes the range natively (WebKit fires no copy event for a caret)', async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const { select, key } = setup();
    select([0, 0], [0, 1]);
    expect(key('c', { ctrlKey: true }).defaultPrevented).toBe(true);
    await Promise.resolve();
    expect(bus.invoke).toHaveBeenCalledWith('clipboard_write_rich', { plain: 'a\tb', html: '', notionJson: '', notionText: '' });
  });
});
