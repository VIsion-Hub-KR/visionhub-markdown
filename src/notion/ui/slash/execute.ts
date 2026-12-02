import { closeHistory } from '@milkdown/kit/prose/history';
import type { Node as PMNode, Schema } from '@milkdown/kit/prose/model';
import { EditorState, TextSelection, type Command, type Transaction } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { duplicateBlocks } from '../../commands/duplicate';
import { BlockSelection, deleteSelectedBlocks } from '../../commands/selection';
import { blockAround, commitScope, detach, insertAfter, mblockOf, newMBlock, openScope, setChildren, type BlockRef, type MBlock } from '../../commands/structure';
import { turnInto, turnIntoColumns } from '../../commands/turnInto';
import { CHILD_CAPABLE } from '../../schema';
import type { BlockSpec, SlashItem } from './items';
import { insertMentionTrigger } from '../mention/plugin';
import { calloutDefaults } from '../prefs';
import { rememberSlashItem } from './prefs';
import { openState, slashKey, type SlashMeta } from './state';

// Running a `/` menu item. REA 추가측정 §3-4 S-4~S-10, §3-1 C-17·C-18, §3-2 Q-12·Q-13, §3-3 T-14, 부록6C §7.

export type CalloutDefaults = { icon: string; color: string | null };

/** Run `command` on the document of `tr` and append its steps and selection to `tr` (same as editor/inputRules.ts). */
function runAfter(tr: Transaction, command: Command): boolean {
  const temp = EditorState.create({ doc: tr.doc, selection: tr.selection });
  let result: Transaction | null = null;
  if (!command(temp, next => { result = next; }) || !result) return false;
  const done: Transaction = result;
  for (const step of done.steps) tr.step(step);
  tr.setSelection(done.selection.getBookmark().resolve(tr.doc));
  return true;
}

/** Content node of a new block for a basic item. */
function contentFor(spec: BlockSpec, schema: Schema, callout: CalloutDefaults): PMNode {
  const n = schema.nodes;
  switch (spec.type) {
    case 'heading': return n.heading.create({ level: spec.level, toggle: !!spec.toggle, open: !!spec.toggle }); // toggle heading open (T-9)
    case 'toggle': return n.toggle.create({ open: true }); // like `> ` (L-18)
    case 'callout': return n.callout.create({ icon: callout.icon, color: callout.color }); // D-7, D-8, D-10
    case 'quote': return n.quote.create({ size: 'default' });
    case 'code_block': return n.code_block.create({ language: spec.language });
    case 'toc': return n.toc.create({ color: 'gray' }); // `/목차` → color="gray" (D-13)
    case 'table': {
      // Default size is not in the REA (unmeasured): 3 rows × 2 columns, header row on (schema default).
      const row = () => n.table_row.create(null, [n.table_cell.create(), n.table_cell.create()]);
      return n.table.create(null, [row(), row(), row()]);
    }
    case 'columns': return n.column_list.create();
    default: return n[spec.type].create();
  }
}

const keepsChildren = (content: PMNode) => CHILD_CAPABLE.has(content.type.name) || (content.type.name === 'heading' && !!content.attrs.toggle);

/**
 * A basic item. Empty text block (any depth, also a callout/quote child line): changed in place (S-4, C-18, Q-13).
 * Anything else — text, empty list/to-do/heading/quote/open toggle: a new block right after it in the same parent,
 * so a child item gets its parent's next child (S-5), a callout line stays inside (C-17) and a quote's own line puts
 * it after the quote and its children (Q-12). Caret at the new block start; a callout's inner text (S-9).
 */
function placeBlock(tr: Transaction, ref: BlockRef, spec: BlockSpec, callout: CalloutDefaults) {
  const { schema } = tr.doc.type;
  const original = ref.node.firstChild!;
  const inPlace = original.type.name === 'paragraph' && original.content.size === 0;
  const scope = openScope(tr.doc, [ref.pos]);
  const m = mblockOf(scope, ref);
  const paragraph = () => newMBlock(schema.nodes.paragraph.create());
  let made = contentFor(spec, schema, callout);
  if (inPlace && spec.type !== 'code_block' && original.attrs.color) made = made.type.create({ ...made.attrs, color: original.attrs.color }, made.content);
  let caret: MBlock | null = null, select: MBlock | null = null, table: MBlock | null = null;

  if (spec.type === 'callout') {
    if (inPlace) { // the empty line becomes the callout's first line (T-6 wrap)
      const box = newMBlock(made);
      insertAfter(m, box);
      detach(m);
      setChildren(box, [m]);
      caret = m;
    } else {
      caret = paragraph();
      insertAfter(m, newMBlock(made, [caret]));
    }
  } else if (spec.type === 'columns') { // column 1 holds the line, the other columns an empty text block each (T-12)
    const list = newMBlock(made);
    insertAfter(m, list);
    caret = inPlace ? m : paragraph();
    if (inPlace) detach(m);
    const columns = [newMBlock(schema.nodes.column.create(), [caret])];
    for (let i = 1; i < spec.count; i++) columns.push(newMBlock(schema.nodes.column.create(), [paragraph()]));
    setChildren(list, columns);
  } else {
    const target = inPlace ? m : newMBlock(made);
    if (inPlace) {
      m.content = made;
      if (m.children.length && !keepsChildren(made)) { const kids = m.children; setChildren(m, []); insertAfter(m, ...kids); } // T-3
    } else insertAfter(m, target);
    if (spec.type === 'divider' || spec.type === 'toc') insertAfter(target, caret = paragraph()); // like `---`: caret in a new text block below (M15)
    else if (spec.type === 'image') select = target; // no text to hold a caret; the empty image box opens the picker on click
    else if (spec.type === 'table') table = target;
    else caret = target;
  }

  const positions = commitScope(tr, scope);
  if (caret) tr.setSelection(TextSelection.create(tr.doc, positions.get(caret)! + 2));
  else if (table) tr.setSelection(TextSelection.create(tr.doc, positions.get(table)! + 4)); // first cell
  else if (select) tr.setSelection(BlockSelection.create(tr.doc, [positions.get(select)!]));
}

/** Transaction for running `item` from the open menu: the typed "/query" goes away first (S-8; a space before it stays). */
export function slashItemTransaction(state: EditorState, item: SlashItem, callout: CalloutDefaults = { icon: '💡', color: null }): Transaction | null {
  const s = openState(state);
  if (!s) return null;
  // Own undo step: ⌘Z gives the typed "/query" back instead of also eating the typing before it.
  const tr = closeHistory(state.tr.delete(s.from, s.to).setMeta(slashKey, { type: 'close' } satisfies SlashMeta));
  const at = s.from;
  tr.setSelection(TextSelection.create(tr.doc, at));
  const ref = blockAround(tr.doc.resolve(at));
  if (!ref) return tr;
  const { action } = item;
  switch (action.kind) {
    case 'block':
      placeBlock(tr, ref, action.spec, callout);
      break;
    case 'turn': { // "· 전환": the current block changes in place; caret rules T-14 ('caret')
      const { target } = action;
      if (target.type === 'columns') runAfter(tr, turnIntoColumns(target.count));
      else runAfter(tr, turnInto(target.type === 'callout' ? { type: 'callout', icon: callout.icon, color: callout.color } : target, { select: 'caret' }));
      break;
    }
    case 'inline-equation': // only the "/query" goes here; runSlashItem then inserts the equation (부록6C §2-8 C53)
    case 'date-mention': // … then "@" with the `@` menu (부록6C §6-1 M8)
      break;
    case 'emoji': // "/query" → ":" in this step; runSlashItem then opens the emoji menu on it ([측정 2026-12-02 M9])
      tr.insertText(':', at).setSelection(TextSelection.create(tr.doc, at + 1));
      break;
    case 'color': // `/빨간색` sets the whole block's color, text or background, replacing the old one (부록6C §7)
      tr.setNodeAttribute(ref.pos + 1, 'color', action.color);
      break;
    case 'duplicate': // like ⌘D: the copy ends up block-selected (K-7)
      runAfter(tr, duplicateBlocks);
      break;
    case 'delete':
      tr.setSelection(BlockSelection.create(tr.doc, [ref.pos]));
      runAfter(tr, deleteSelectedBlocks);
      break;
  }
  return tr.scrollIntoView();
}

/** Event on the editor DOM that asks the emoji UI (ui/EmojiMenu.tsx) for its picker; the UI calls preventDefault. */
export const EMOJI_PICKER_EVENT = 'nb-emoji-picker';
/** pos = the ":" that took the place of "/이모지"; anchor = the caret box when the item ran, or null. */
export type EmojiPickerRequest = { pos: number; anchor: { left: number; top: number; bottom: number } | null };

/** Run an item in the editor: one undo step, focus kept, 추천 updated. */
export function runSlashItem(view: EditorView, item: SlashItem): boolean {
  const anchor = item.action.kind === 'emoji' ? caretBox(view) : null; // before "/이모지" goes (s47 picker left)
  const tr = slashItemTransaction(view.state, item, calloutDefaults());
  if (!tr) return false;
  view.dispatch(tr);
  if (item.group !== 'turn') rememberSlashItem(item.id);
  view.focus();
  if (item.action.kind === 'inline-equation') insertInlineEquation(view);
  else if (item.action.kind === 'date-mention') view.dispatch(insertMentionTrigger(view.state)); // joins the undo step above
  else if (item.action.kind === 'emoji') {
    // Esc in the menu or no menu UI: the ":" stays as text (M9; the REA 부록6C row "nothing left" was wrong).
    const detail: EmojiPickerRequest = { pos: view.state.selection.from - 1, anchor };
    view.dom.dispatchEvent(new CustomEvent(EMOJI_PICKER_EVENT, { detail, cancelable: true }));
  }
  return true;
}

function caretBox(view: EditorView): EmojiPickerRequest['anchor'] {
  try {
    const { left, top, bottom } = view.coordsAtPos(view.state.selection.head, -1);
    return { left, top, bottom };
  } catch { return null; } // no layout
}

const isMac = typeof navigator !== 'undefined' && /Mac|iP(?:hone|[oa]d)/.test(navigator.platform);

/**
 * `/인라인 수학 공식`: an empty inline equation at the caret with its editor open; Enter keeps it, Esc removes it
 * (부록6C §2-8). The inline menus (ui/InlineMenus.tsx) own that flow behind ⌘⇧E, so the same key is sent to the editor.
 * Without them, a bare token is inserted (its click opens hooks.openEquationEditor).
 */
function insertInlineEquation(view: EditorView) {
  const event = new KeyboardEvent('keydown', { key: 'E', code: 'KeyE', shiftKey: true, metaKey: isMac, ctrlKey: !isMac, bubbles: true, cancelable: true });
  view.dom.dispatchEvent(event);
  if (event.defaultPrevented) return;
  const { state } = view, at = state.selection.from;
  const tr = state.tr.insert(at, state.schema.nodes.equation_inline.create({ tex: '' }));
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)));
}
