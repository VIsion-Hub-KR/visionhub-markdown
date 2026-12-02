import { useEffect, useRef, useState } from 'react';
import { TextSelection, type EditorState } from '@milkdown/kit/prose/state';
import type { NotionBridge } from '../editor/bridge';
import { emojiGroups, emojiInfo, searchEmoji, searchEmojiGrouped, type Emoji, type EmojiGroup } from './emoji';
import { emojiQuery, type Point, type Viewport } from './inline';
import { keepFocus, toOverlay, viewport } from './inlineKit';
import { recentEmoji, rememberEmoji } from './prefs';
import { EMOJI_PICKER_EVENT, type EmojiPickerRequest } from './slash/execute';

// `:` emoji menu. REA 본문 §3-5, 부록6C C50 (raw s46): `:` alone does nothing; from the first letter a menu opens —
// 1–2 letters: 408×356 with category heads (사람, 동물과 자연 …), from 3 letters (`:smi`): 408×104 result grid, 12 per row.
// First cell highlighted; Enter inserts it (`:smile` → 😄) and removes the typed `:query`; Esc closes and keeps the text.
// Korean works (`:웃`). Placement is not measured: the `/` menu rule is reused (left = `:` − 6.5, top = caret bottom + 12; 추론).
// `/이모지` ([측정 2026-12-02 메인 세션 M9], raw s47): "/이모지" becomes ":" and the menu opens on that ":" at once —
// 408×356 with every emoji, 최근 사용한 항목 first, no filter box. Letters typed after it search as above (also right after
// a letter, where a typed `:` stays closed); Esc leaves the ":" and the letters. The session ends at a space, a caret
// move off the ":query" or leaving the editor (추론). Started by EMOJI_PICKER_EVENT from slash/execute.ts.

type Open = { from: number; to: number; query: string; compact: boolean; groups: EmojiGroup[]; list: Emoji[]; at: Point; pinned: boolean };
type Caret = { left: number; top: number; bottom: number };
/** The ":" put by `/이모지` and the caret box when the item ran. */
type Pin = { pos: number; caret: Caret };
const COLUMNS = 12;
const WIDTH = 408;

/**
 * `/이모지` card place, kept for the whole session: left = the caret at the end of "/이모지" when Enter was pressed, top =
 * its bottom + 4 [측정 2026-12-02 메인 세션 M10: card 507.7/537, caret 507.7/533]. Above the caret when there is no room
 * below (추론).
 */
export function emojiPickerPlacement(caret: Caret, vp: Viewport, height = 356): Point {
  let top = caret.bottom + 4;
  if (top + height > vp.height - 8 && caret.top - 4 - height >= 8) top = caret.top - 4 - height;
  return { left: Math.max((vp.left ?? 0) + 8, Math.min(caret.left, vp.width - WIDTH - 8)), top };
}

/** ":query" from the pinned ":" to the caret (any letter before it, empty query too), or null when the caret left it. */
function pinnedQuery(state: EditorState, pos: number): { from: number; to: number; query: string } | null {
  const { selection, doc } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  if (pos < $from.start() || pos >= $from.pos || doc.textBetween(pos, pos + 1, '', '\ufffc') !== ':') return null;
  const query = doc.textBetween(pos + 1, $from.pos, '', '\ufffc');
  return /^[^\s:\ufffc]{0,32}$/.test(query) ? { from: pos, to: $from.pos, query } : null; // same letters as emojiQuery
}

function compute(bridge: NotionBridge, dismissed: number | null, pin: Pin | null): Open | null {
  const view = bridge.view;
  if (!view || !view.editable || !view.hasFocus()) return null;
  const hit = (pin && pinnedQuery(view.state, pin.pos)) || emojiQuery(view.state);
  if (!hit || hit.from === dismissed) return null;
  const pinned = hit.from === pin?.pos;
  const compact = [...hit.query].length >= 3;
  let groups: EmojiGroup[];
  if (pinned && !hit.query) {
    const recent = recentEmoji().map(emojiInfo);
    groups = [...(recent.length ? [{ id: 'recent', label: '최근 사용한 항목', icon: '🕘', items: recent }] : []), ...emojiGroups()]; // s47 heads
  } else groups = compact ? [] : searchEmojiGrouped(hit.query);
  const list = compact ? searchEmoji(hit.query) : groups.flatMap(group => group.items);
  if (!list.length) return null;
  try {
    const height = compact ? 104 : 356, vp = viewport(bridge.overlay());
    if (pinned) return { ...hit, compact, groups, list, at: emojiPickerPlacement(pin!.caret, vp, height), pinned };
    const colon = view.coordsAtPos(hit.from, 1), caret = view.coordsAtPos(hit.to, -1);
    let top = caret.bottom + 12;
    if (top + height > vp.height - 8 && caret.top - 12 - height >= 8) top = caret.top - 12 - height;
    const left = Math.max((vp.left ?? 0) + 8, Math.min(colon.left - 6.5, vp.width - 408 - 8));
    return { ...hit, compact, groups, list, at: { left, top }, pinned };
  } catch { return null; }
}

export function EmojiMenu({ bridge }: { bridge: NotionBridge }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [active, setActive] = useState(0);
  const openRef = useRef(open);
  openRef.current = open;
  const activeRef = useRef(active);
  activeRef.current = active;
  const dismissed = useRef<number | null>(null);
  const pin = useRef<Pin | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const insert = (emoji: Emoji) => {
    const view = bridge.view, current = openRef.current;
    if (!view || !current) return;
    pin.current = null;
    view.dispatch(view.state.tr.insertText(emoji.char, current.from, current.to).scrollIntoView()); // the ":" + letters go
    rememberEmoji(emoji.char);
    setOpen(null);
    view.focus();
  };
  const insertRef = useRef(insert);
  insertRef.current = insert;

  useEffect(() => {
    const view = bridge.view, frame = bridge.frame();
    if (!view || !frame) return;
    const refresh = () => {
      if (pin.current && !pinnedQuery(view.state, pin.current.pos)) pin.current = null;
      const next = compute(bridge, dismissed.current, pin.current);
      if (!next && !emojiQuery(view.state)) dismissed.current = null; // a new `:` may open again
      const previous = openRef.current;
      setOpen(next);
      if (!next || previous?.query !== next.query) setActive(0); // 첫 칸 강조
    };
    const onPicker = (event: Event) => {
      const { pos, anchor } = (event as CustomEvent<EmojiPickerRequest>).detail;
      let caret = anchor;
      if (!caret) {
        try { caret = view.coordsAtPos(pos, 1); } catch { return; } // no layout: the ":" stays as typed text
      }
      event.preventDefault();
      pin.current = { pos, caret };
      dismissed.current = null;
      refresh();
    };
    const onKey = (event: KeyboardEvent) => {
      const current = openRef.current;
      if (!current || event.isComposing) return;
      const last = current.list.length - 1;
      const move = (next: number) => { event.preventDefault(); event.stopPropagation(); setActive(Math.max(0, Math.min(last, next))); };
      const index = activeRef.current;
      if (event.key === 'ArrowRight') move(index + 1);
      else if (event.key === 'ArrowLeft') move(index - 1);
      else if (event.key === 'ArrowDown') move(index + COLUMNS);
      else if (event.key === 'ArrowUp') move(index - COLUMNS);
      else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); insertRef.current(current.list[index]); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismissed.current = current.from; pin.current = null; setOpen(null); }
    };
    const unsubscribe = bridge.subscribe(event => { if (event === 'update') refresh(); });
    const onBlur = () => setTimeout(() => { if (!view.hasFocus()) { pin.current = null; setOpen(null); } }, 0);
    frame.addEventListener('keydown', onKey, true); // before ProseMirror's Enter / arrows
    view.dom.addEventListener('focusout', onBlur);
    view.dom.addEventListener(EMOJI_PICKER_EVENT, onPicker);
    return () => {
      unsubscribe();
      frame.removeEventListener('keydown', onKey, true);
      view.dom.removeEventListener('focusout', onBlur);
      view.dom.removeEventListener(EMOJI_PICKER_EVENT, onPicker);
    };
  }, [bridge]);

  useEffect(() => { body.current?.querySelector('[data-active]')?.scrollIntoView?.({ block: 'nearest' }); }, [active, open]);

  if (!open) return null;
  const cell = (emoji: Emoji, index: number) => <button
    key={emoji.char} type="button" className="nb-icon-picker-cell" aria-label={emoji.ko || emoji.en || emoji.char} data-active={index === active ? '' : undefined}
    onMouseDown={keepFocus} onMouseEnter={() => setActive(index)} onClick={() => insert(emoji)}
  >{emoji.char}</button>;
  let index = 0;
  return <div
    className={`nb-menu-card nb-emoji-menu${open.compact ? ' is-compact' : ''}`} role={open.pinned ? 'dialog' : 'listbox'} aria-label="이모지"
    style={toOverlay(bridge, open.at)} onMouseDown={keepFocus}
  >
    <div ref={body} className="nb-icon-picker-body">
      {open.compact
        ? <div className="nb-icon-picker-grid">{open.list.map((emoji, i) => cell(emoji, i))}</div>
        : open.groups.map(group => <div key={group.id}>
          <div className="nb-menu-label">{group.label}</div>
          <div className="nb-icon-picker-grid">{group.items.map(emoji => cell(emoji, index++))}</div>
        </div>)}
    </div>
  </div>;
}
