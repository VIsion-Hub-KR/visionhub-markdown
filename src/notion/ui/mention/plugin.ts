import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { dateSource, mentionItems, mentionQueryDead, type MentionItem } from '../../markdown/mention';
import { slashAllowedAfter } from '../slash/plugin';
import { openState as openSlash } from '../slash/state';

// `@` menu: follows the typed "@query", draws its gray mark and owns the keys while it shows items.
// REA 부록6C §6 (C47·C48), §6-1 [측정 2026-12-02 메인 세션 M6]. Only the group "날짜": people, pages and reminders are
// Notion server features (W16 brief). Rules taken from the `/` menu are marked as inference.

export type MentionOpen = { open: true; /** the "@" */ from: number; /** end of the query */ to: number; query: string; active: number; session: number };
export type MentionState = MentionOpen | { open: false };
/** `open`: the menu on the "@" at `at`, also where a typed "@" would stay text (`/날짜`, M8). */
type Meta = { type: 'close' } | { type: 'active'; index: number } | { type: 'open'; at: number };

export const mentionKey = new PluginKey<MentionState>('notionMentionMenu');
const CLOSED: MentionState = { open: false };
let sessions = 0;

export const openMention = (state: EditorState): MentionOpen | null => { const s = mentionKey.getState(state); return s?.open ? s : null; };
/** Items for an open menu ("오늘", or the typed date). */
export const mentionMenuItems = (s: MentionOpen): MentionItem[] => mentionItems(s.query, new Date());

/** Position of an "@" just typed (one keystroke, or a composition commit plus "@"); pastes never open. Same test as the `/` menu. */
export function typedAt(tr: Transaction, oldState: EditorState, newState: EditorState): number | null {
  const ui = tr.getMeta('uiEvent');
  if (tr.getMeta('paste') || ui === 'paste' || ui === 'drop') return null;
  const { selection } = newState;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const $head = selection.$head, parent = $head.parent;
  if (!parent.isTextblock || parent.type.spec.code) return null; // "@" is text in code and equations
  const after = parent.textBetween(0, $head.parentOffset, '', '￼');
  if (!after.endsWith('@')) return null;
  const $old = oldState.selection.$from;
  if (!$old.parent.isTextblock || tr.mapping.map($old.start(), -1) !== $head.start()) return null;
  const before = $old.parent.textBetween(0, $old.parentOffset, '', '￼');
  const grown = after.length - before.length;
  if (grown < 1 || grown > 2 || !after.slice(0, -1).startsWith(before)) return null;
  // Line start, spaces and Korean open it; after a Latin letter or digit (an e-mail address) it stays closed (inference, `/` rule K18).
  return slashAllowedAfter(after.slice(0, -1).slice(-1) || undefined) ? selection.from - 1 : null;
}

function refresh(s: MentionOpen, state: EditorState): MentionState {
  const { doc, selection } = state;
  if (s.from < 0 || s.to > doc.content.size || s.to <= s.from) return CLOSED;
  const $from = doc.resolve(s.from);
  if (!$from.parent.isTextblock || s.to > $from.end() || doc.textBetween(s.from, s.from + 1, '', '￼') !== '@') return CLOSED;
  if (!(selection instanceof TextSelection) || selection.from < s.from + 1 || selection.to > s.to || selection.$from.parent !== $from.parent) return CLOSED;
  const query = doc.textBetween(s.from + 1, s.to, '', '￼');
  if (query !== s.query && mentionQueryDead(query)) return CLOSED; // typed text stays
  const count = mentionItems(query).length;
  return { ...s, query, active: query === s.query && s.active >= 0 && s.active < count ? s.active : count ? 0 : -1 };
}

export function closeMentionMenu(view: EditorView) {
  if (openMention(view.state)) view.dispatch(view.state.tr.setMeta(mentionKey, { type: 'close' } satisfies Meta));
}

/**
 * Replace "@query" with `<date start="…" />` and one space (Notion adds a space after a mention, 부록6C §6), caret after it.
 * The mention takes the marks of the "@" except link and code (inference).
 */
export function insertDateMention(state: EditorState, s: Pick<MentionOpen, 'from' | 'to'>, day: string): Transaction {
  const { schema } = state;
  const marks = state.doc.resolve(s.from + 1).marks().filter(mark => mark.type.name !== 'link' && mark.type.name !== 'code');
  const source = dateSource({ start: day, end: null, startTime: null, endTime: null, timeZone: null });
  const tr = state.tr.replaceWith(s.from, s.to, [schema.nodes.raw_inline.create({ source }, null, marks), schema.text(' ', marks)]);
  return tr.setSelection(TextSelection.create(tr.doc, s.from + 2)).setMeta(mentionKey, { type: 'close' } satisfies Meta).scrollIntoView();
}

/**
 * `/날짜` (날짜 또는 리마인더): "@" at the caret and the `@` menu open on it (부록6C §6-1 [측정 2026-12-02 M8]). Esc then
 * leaves the "@" as text, like a typed one. The "@" takes the caret's marks, as typing would.
 */
export function insertMentionTrigger(state: EditorState): Transaction {
  const at = state.selection.from;
  const tr = state.tr.insertText('@', at, state.selection.to);
  return tr.setSelection(TextSelection.create(tr.doc, at + 1)).setMeta(mentionKey, { type: 'open', at } satisfies Meta).scrollIntoView();
}

export function runMentionItem(view: EditorView, item: MentionItem) {
  const s = openMention(view.state);
  if (!s) return;
  view.dispatch(insertDateMention(view.state, s, item.day));
  view.focus();
}

/** ↑↓ move (wrapping), Enter/Tab insert, Esc closes and keeps the text (as `:` and `/`, 부록6C C50). No items: Enter/Tab edit as usual. */
export function handleMentionKey(view: EditorView, event: KeyboardEvent): boolean {
  const s = openMention(view.state);
  if (!s || event.isComposing || event.keyCode === 229) return false;
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  const items = mentionMenuItems(s);
  const consume = () => { event.preventDefault(); return true; };
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp': {
      if (!plain || !items.length) return false;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      view.dispatch(view.state.tr.setMeta(mentionKey, { type: 'active', index: (((s.active + step) % items.length) + items.length) % items.length } satisfies Meta));
      return consume();
    }
    case 'Enter':
    case 'Tab':
      if (!plain) return false;
      if (!items.length) { closeMentionMenu(view); return false; }
      runMentionItem(view, items[Math.max(0, s.active)]);
      return consume();
    case 'Escape':
      closeMentionMenu(view);
      return consume();
  }
  return false;
}

export function mentionMenuPlugin(): Plugin<MentionState> {
  return new Plugin<MentionState>({
    key: mentionKey,
    state: {
      init: () => CLOSED,
      apply(tr, value, oldState, newState) {
        const meta = tr.getMeta(mentionKey) as Meta | undefined;
        if (meta?.type === 'close') return CLOSED;
        if (meta?.type === 'open') return refresh({ open: true, from: meta.at, to: meta.at + 1, query: '', active: -1, session: ++sessions }, newState);
        if (value.open) {
          let next = value;
          if (tr.docChanged) {
            const from = tr.mapping.mapResult(value.from, 1);
            if (from.deleted) return CLOSED;
            next = { ...next, from: from.pos, to: tr.mapping.map(value.to, 1) }; // typing at the end extends the query
          }
          if (meta?.type === 'active') next = { ...next, active: meta.index };
          return tr.docChanged || tr.selectionSet || meta ? refresh(next, newState) : next;
        }
        if (!tr.docChanged || openSlash(oldState)) return value; // an "@" typed into a `/` query stays text
        const at = typedAt(tr, oldState, newState);
        return at === null ? value : refresh({ open: true, from: at, to: at + 1, query: '', active: -1, session: ++sessions }, newState);
      },
    },
    props: {
      // Gray "@query" mark, same look as the `/` mark: background + 5.5px outline (부록6C §6 `@` 입력 표시).
      decorations(state) {
        const s = openMention(state);
        return s ? DecorationSet.create(state.doc, [Decoration.inline(s.from, s.to, { class: 'nb-mention-query' })]) : null;
      },
      handleDOMEvents: { keydown: handleMentionKey },
    },
  });
}
