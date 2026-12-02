import { history } from '@milkdown/kit/prose/history';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { EditorState, TextSelection, type Command, type Transaction } from '@milkdown/kit/prose/state';
import { notionKeymap, type NotionKeymapHooks } from '../keymap';
import { parseNotionMarkdown, serializeNotionMarkdown } from '../markdown';
import { contentOf, isBlock } from '../schema';
import { BlockSelection } from './selection';
import { blockAt, type BlockRef } from './structure';

// Test helpers for the editing commands (used by *.test.ts only). A "‸" in Markdown marks the caret;
// two "‸" mark a text range.

export const CARET = '‸';

/** Build an editor state from Notion Markdown. `open` lists toggle titles to open (Markdown cannot store it). */
export function stateOf(markdown: string, options: { open?: string[]; hooks?: NotionKeymapHooks } = {}): EditorState {
  const doc = parseNotionMarkdown(markdown);
  const marks: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isText) for (let i = node.text!.indexOf(CARET); i >= 0; i = node.text!.indexOf(CARET, i + 1)) marks.push(pos + i);
    return true;
  });
  let state = EditorState.create({ doc, plugins: [history(), notionKeymap(undefined, options.hooks)] });
  const tr = state.tr.setMeta('addToHistory', false);
  for (const pos of [...marks].reverse()) tr.delete(pos, pos + 1);
  const open = new Set(options.open ?? []);
  tr.doc.descendants((node, pos) => {
    if (open.has(node.textContent) && (node.type.name === 'toggle' || (node.type.name === 'heading' && node.attrs.toggle))) tr.setNodeMarkup(pos, null, { ...node.attrs, open: true });
    return true;
  });
  if (marks.length) tr.setSelection(TextSelection.create(tr.doc, marks[0], marks.length > 1 ? marks[1] - 1 : marks[0]));
  state = state.apply(tr);
  return state;
}

/** Serialize with "‸" at the caret (or around a text range). */
export function md(state: EditorState): string {
  const { selection, schema } = state;
  let doc = state.doc;
  if (selection instanceof TextSelection) {
    const tr = state.tr;
    if (!selection.empty) tr.insert(selection.to, schema.text(CARET));
    tr.insert(selection.from, schema.text(CARET));
    doc = tr.doc;
  }
  return serializeNotionMarkdown(doc).replace(/\n$/, '');
}

/** Run a command; returns the next state and whether the command reported it handled the key. */
export function run(state: EditorState, command: Command): EditorState & { handled?: boolean } {
  let next = state;
  const handled = command(state, (tr: Transaction) => { next = next.apply(tr); });
  return Object.assign(next, { handled });
}

/** Press keys through the real keymap plugin, e.g. press(state, 'Enter', 'Mod-Alt-1'). "Mod" = Ctrl here (jsdom is not a Mac). */
export function press(state: EditorState, ...keys: string[]): EditorState & { handled?: boolean } {
  let current = state;
  let handled = false;
  for (const key of keys) {
    const parts = key.split('-');
    let name = parts.pop()!;
    if (name === '' ) name = '-';
    const mods = new Set(parts);
    const event = new KeyboardEvent('keydown', {
      key: name, ctrlKey: mods.has('Mod') || mods.has('Ctrl'), altKey: mods.has('Alt'), shiftKey: mods.has('Shift'), metaKey: mods.has('Meta'),
      cancelable: true,
    });
    const view = { state: current, dispatch(tr: Transaction) { view.state = view.state.apply(tr); } };
    handled = !!current.plugins.some(plugin => plugin.props.handleKeyDown?.call(plugin, view as never, event));
    current = view.state;
  }
  return Object.assign(current, { handled });
}

export function findBlock(doc: PMNode, text: string): BlockRef {
  let found: BlockRef | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (isBlock(node) && contentOf(node).textContent === text) { found = blockAt(doc, pos); return false; }
    return true;
  });
  if (!found) throw new Error(`no block with text "${text}"`);
  return found;
}

/** Block-select the blocks whose own text is given. */
export function blockSelect(state: EditorState, ...texts: string[]): EditorState {
  const positions = texts.map(text => findBlock(state.doc, text).pos);
  return state.apply(state.tr.setSelection(BlockSelection.create(state.doc, positions)));
}

/** Block-select the first top-level block (for blocks without text: callout, divider…). */
export function selectFirst(state: EditorState): EditorState {
  return state.apply(state.tr.setSelection(BlockSelection.create(state.doc, [0])));
}

/** Own text (or type name for text-less blocks) of each block-selected container. */
export function selected(state: EditorState): string[] {
  const { selection } = state;
  if (!(selection instanceof BlockSelection)) return [];
  return selection.positions.map(pos => {
    const content = contentOf(state.doc.nodeAt(pos)!);
    return content.isTextblock ? content.textContent : content.type.name;
  });
}

export const idOf = (state: EditorState, text: string) => findBlock(state.doc, text).node.attrs.id as string;
