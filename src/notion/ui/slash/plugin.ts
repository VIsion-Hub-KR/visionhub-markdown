import { Plugin, TextSelection, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { BlockSelection } from '../../commands/selection';
import { blockAround, blockAt } from '../../commands/structure';
import { contentOf, createBlock } from '../../schema';
import { runSlashItem } from './execute';
import { shouldAutoClose, slashModel, stepIndex } from './items';
import { recentSlashItem } from './prefs';
import { closeSlashMenu, CLOSED, openState, setSlashActive, slashKey, slashMenuModel, type SlashMeta, type SlashOpen, type SlashState } from './state';

// `/` menu plugin: finds the typed "/", follows the query, draws the "/query" mark and owns the keys while open.
// REA 본문 §3-3·§7, 추가측정 §3-4 S-1~S-10, 검수3 S7~S18·K18 (raw audit_3 t2a~t2g, t6b), V3 B5·B12.

/** Shown after a lone "/" (t2a leafHTML "검색어를 입력하세요"). */
export const SLASH_HINT = '검색어를 입력하세요';
/** Guide text of the empty block while the `+` menu is open (notion_measurements placeholders.plus_inline). */
export const PLUS_PLACEHOLDER = '필터링 기준을 입력하세요.';
let sessions = 0;

/**
 * May a "/" typed right after `before` open the menu? Line start, spaces and Korean: yes. Latin letters: no (검수3 K18:
 * `abc/` stays closed, `…시험/` opens). Digits and "_" count as Latin (추론: a word-character test; unmeasured).
 */
export function slashAllowedAfter(before: string | undefined): boolean {
  return !before || !/[\p{Script=Latin}0-9_]/u.test(before);
}

/** Position of a "/" the user just typed (one keystroke, or a composition commit plus "/"), or null. Pastes never open. */
export function typedSlash(tr: Transaction, oldState: EditorState, newState: EditorState): number | null {
  const ui = tr.getMeta('uiEvent');
  if (tr.getMeta('paste') || ui === 'paste' || ui === 'drop') return null;
  const { selection } = newState;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const $head = selection.$head, parent = $head.parent;
  // Not in code or equation text (a "/" is plain text there) nor in table cells (unmeasured; block items do not fit).
  if (!parent.isTextblock || parent.type.spec.code || parent.type.name === 'table_cell') return null;
  const after = parent.textBetween(0, $head.parentOffset, '', '\ufffc');
  if (!after.endsWith('/')) return null;
  const $old = oldState.selection.$from;
  if (!$old.parent.isTextblock || tr.mapping.map($old.start(), -1) !== $head.start()) return null;
  const before = $old.parent.textBetween(0, $old.parentOffset, '', '\ufffc');
  const grown = after.length - before.length;
  if (grown < 1 || grown > 2 || !after.slice(0, -1).startsWith(before)) return null;
  return slashAllowedAfter(after.slice(0, -1).slice(-1) || undefined) ? selection.from - 1 : null;
}

/** Re-check an open menu against the new state: the "/" still there and the caret inside the query. */
function refresh(s: SlashOpen, state: EditorState, opening: boolean): SlashState {
  const { doc, selection } = state;
  const queryStart = s.mode === 'slash' ? s.from + 1 : s.from;
  if (s.from < 0 || s.to > doc.content.size || s.to < queryStart) return CLOSED;
  const $from = doc.resolve(s.from);
  if (!$from.parent.isTextblock || s.to > $from.end()) return CLOSED;
  if (s.mode === 'slash' && doc.textBetween(s.from, s.from + 1) !== '/') return CLOSED; // Backspace past "/" closes
  if (!(selection instanceof TextSelection) || selection.from < queryStart || selection.to > s.to || selection.$from.parent !== $from.parent) return CLOSED;
  const query = doc.textBetween(queryStart, s.to, '', '\ufffc');
  if (!opening && query !== s.query && shouldAutoClose(query)) return CLOSED; // typed text stays (t2d)
  const active = query === s.query && s.active >= 0 ? s.active : slashModel(query, recentSlashItem()).items.length ? 0 : -1; // first result highlighted
  return { ...s, query, active };
}

function decorations(state: EditorState): DecorationSet | null {
  const s = openState(state);
  if (!s) return null;
  if (s.mode === 'slash') {
    // Gray "/query" mark (bg + 5.5px outline) with the hint after a lone "/". 추가측정 §3-10, t2a slashSpans·leafHTML
    const attrs: Record<string, string> = { class: 'nb-slash-query' };
    if (!s.query) attrs['data-hint'] = SLASH_HINT;
    return DecorationSet.create(state.doc, [Decoration.inline(s.from, s.to, attrs)]);
  }
  if (s.query) return null;
  const $from = state.doc.resolve(s.from);
  return DecorationSet.create(state.doc, [Decoration.node($from.before(), $from.after(), { 'data-empty': 'true', 'data-placeholder': PLUS_PLACEHOLDER })]);
}

/**
 * Keys while the menu is open: ↑↓ move (wrapping), Enter runs the highlighted item, Esc closes and
 * keeps the typed text (검수3 S8, t2d afterEsc), Tab is swallowed (unmeasured; no indent while the menu is open).
 * Keys of a Korean IME composition pass through.
 */
export function handleSlashKey(view: EditorView, event: KeyboardEvent): boolean {
  const s = openState(view.state);
  if (!s || event.isComposing || event.keyCode === 229) return false;
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  const consume = () => { event.preventDefault(); return true; };
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp': {
      if (!plain) return false;
      const next = stepIndex(slashMenuModel(s).items.length, s.active, event.key === 'ArrowDown' ? 1 : -1);
      if (next >= 0) setSlashActive(view, next);
      return consume();
    }
    case 'Enter': {
      if (!plain) return false;
      const item = slashMenuModel(s).items[s.active];
      if (!item) { closeSlashMenu(view); return false; } // no result: Enter edits as usual
      runSlashItem(view, item);
      return consume();
    }
    case 'Escape':
      closeSlashMenu(view);
      return consume();
    case 'Tab':
      return consume();
  }
  return false;
}

export function slashMenuPlugin(): Plugin<SlashState> {
  return new Plugin<SlashState>({
    key: slashKey,
    state: {
      init: () => CLOSED,
      apply(tr, value, oldState, newState) {
        const meta = tr.getMeta(slashKey) as SlashMeta | undefined;
        if (meta?.type === 'close') return CLOSED;
        if (meta?.type === 'open') return refresh({ open: true, mode: meta.mode, from: meta.from, to: meta.to, query: '', active: -1, session: ++sessions }, newState, true);
        if (value.open) {
          let next = value;
          if (tr.docChanged) {
            const from = tr.mapping.mapResult(value.from, value.mode === 'slash' ? 1 : -1);
            if (from.deleted && value.mode === 'slash') return CLOSED;
            next = { ...next, from: from.pos, to: tr.mapping.map(value.to, 1) }; // typing at the end extends the query
          }
          if (meta?.type === 'active') next = { ...next, active: meta.index };
          return tr.docChanged || tr.selectionSet || meta ? refresh(next, newState, false) : next;
        }
        if (!tr.docChanged || meta) return value;
        const at = typedSlash(tr, oldState, newState);
        return at === null ? value : refresh({ open: true, mode: 'slash', from: at, to: at + 1, query: '', active: -1, session: ++sessions }, newState, true);
      },
    },
    props: {
      decorations,
      // A DOM keydown handler runs before every plugin's handleKeyDown, so the menu keys win over notionKeymap wherever
      // this plugin sits. Keep it after placeholderPlugin so the `+` guide text wins over the normal one.
      handleDOMEvents: { keydown: handleSlashKey },
    },
  });
}

/** Add the plugin to a running editor once (no-op when createEditor already lists it). Call before UI subscribes to the bridge. */
export function installSlashMenu(view: EditorView) {
  if (slashKey.get(view.state)) return;
  view.updateState(view.state.reconfigure({ plugins: [...view.state.plugins, slashMenuPlugin()] }));
}

/** Does the block at `pos` already own the caret (editor focused) or a block selection? V3 B12 */
export function plusOpensMenu(state: EditorState, pos: number, focused: boolean): boolean {
  const { selection } = state;
  if (selection instanceof BlockSelection) return selection.positions.includes(pos);
  return focused && blockAround(selection.$from)?.pos === pos;
}

/**
 * `+` handle click (W6): a new empty text block right below the block at `pos` (Option+click: above), caret in it.
 * The `/` menu opens only when that block already had the caret or a block selection (V3 B12: 7/7 open, 8/8 not).
 * Pass `focused` as captured at mousedown if the handle takes focus. Returns whether the menu opened.
 */
export function openSlashMenuAt(view: EditorView, pos: number, options: { above?: boolean; focused?: boolean } = {}): boolean {
  const { state } = view;
  const ref = blockAt(state.doc, pos);
  if (!ref || !view.editable || contentOf(ref.node).type.name === 'column') return false;
  const opens = plusOpensMenu(state, pos, options.focused ?? view.hasFocus());
  const at = options.above ? pos : pos + ref.node.nodeSize;
  const tr = state.tr.insert(at, createBlock(state.schema.nodes.paragraph.create()));
  const caret = at + 2;
  tr.setSelection(TextSelection.create(tr.doc, caret));
  if (opens) tr.setMeta(slashKey, { type: 'open', mode: 'plus', from: caret, to: caret } satisfies SlashMeta);
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return !!openState(view.state);
}
