import { useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import type { NotionBridge } from '../editor/bridge';
import { keepFocus, toOverlay, viewport } from './inlineKit';
import { closeMentionMenu, mentionMenuItems, openMention, runMentionItem } from './mention/plugin';

// `@` menu card (state and keys: mention/plugin.ts). 부록6C §6 C47·C48: 330 wide, radius 10, scale 0.96→1 in ~170–200ms,
// items 28 high, group "날짜". Shown only while there are items. Placement is not measured: the `/` menu rule is reused
// (left = "@" left − 6.5, top = caret bottom + 12, above when there is no room; inference).

const WIDTH = 330;
const GAP = 12;
/** Card height estimate for the above/below choice: group padding 8 + label 29 + items 29 (inference). */
const heightFor = (count: number) => 8 + 29 + 29 * count;

/** Changes only when the open menu changes, so editor updates with the menu closed render nothing. */
const signature = (bridge: NotionBridge) => {
  const s = bridge.view ? openMention(bridge.view.state) : null;
  return s ? `${s.session}:${s.from}:${s.to}:${s.query}:${s.active}` : '';
};

export function MentionMenu({ bridge }: { bridge: NotionBridge }) {
  const [, setSignature] = useState(() => signature(bridge));
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => bridge.subscribe(event => { if (event === 'update') setSignature(signature(bridge)); }), [bridge]);

  const view = bridge.view;
  const s = view ? openMention(view.state) : null;
  const session = s?.session ?? 0;

  useEffect(() => {
    if (!session || !view) return;
    // A press outside the card and the text closes the menu; a press in the text moves the caret (the plugin closes then).
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && !card.current?.contains(target) && !view.dom.contains(target)) closeMentionMenu(view);
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [session, view]);

  if (!view || !s || !view.editable) return null;
  const items = mentionMenuItems(s);
  if (!items.length) return null;
  let at: { left: number; top: number };
  try {
    const sign = view.coordsAtPos(s.from, 1), caret = view.coordsAtPos(s.to, -1), vp = viewport(bridge.overlay());
    const height = heightFor(items.length);
    const top = vp.height - caret.bottom >= height + GAP ? caret.bottom + GAP : caret.top - GAP - height;
    at = { left: Math.max((vp.left ?? 0) + 8, Math.min(sign.left - 7.6, vp.width - WIDTH - 8)), top }; // "@" − 7.6, caret bottom + 12 [측정 2026-12-02 메인 세션 M10]
  } catch { return null; } // no layout (hidden editor)

  return <div key={session} ref={card} className="nb-menu-card nb-mention-menu" role="dialog" aria-label="멘션 메뉴" style={toOverlay(bridge, at)} onMouseDown={keepFocus}>
    <div className="nb-menu-scroll" role="listbox">
      <div className="nb-menu-group" role="group" aria-label="날짜">
        <div className="nb-menu-label">날짜</div>
        {items.map((item, index) => <div
          key={item.day} className="nb-menu-item" role="option" aria-selected={index === s.active} data-active={index === s.active ? '' : undefined}
          onClick={() => runMentionItem(view, item)}
        >
          <span className="nb-menu-icon"><CalendarDays size={20} strokeWidth={1.5} aria-hidden="true" /></span>
          <span className="nb-menu-text">{item.label}</span>
        </div>)}
      </div>
    </div>
  </div>;
}
