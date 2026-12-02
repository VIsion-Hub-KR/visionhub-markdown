import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Shuffle } from 'lucide-react';
import type { NotionBridge } from '../editor/bridge';
import { CALLOUT_EMOJI, emojiGroups, emojiInfo, isEmoji, randomEmoji, searchEmoji, type Emoji } from './emoji';
import { centeredBelow, type Box } from './inline';
import { toOverlay, useOutsidePress, viewport } from './inlineKit';
import { recentEmoji, rememberCalloutIcon, rememberEmoji } from './prefs';

// Callout icon picker. 추가측정 §3-8 H-10~H-12, §3-11 D-7, 본문 §8-3, raw G3 x03·x04.
// 408×390 from the callout icon (centered under it, top = icon bottom + 4), 408×356 from the block menu "아이콘 편집".
// "필터" is focused; 이모지 고르기·제거 close the picker, 랜덤 keeps it open; Esc closes only (no block selection).
// Sections: 최근 사용한 항목 → 콜아웃 (Notion's 24) → 사람 …; cells 32×32, 12 per row; category bar at the bottom.
// Every choice (emoji, 랜덤, 제거 → "") also becomes the next new callout's icon (nb-callout-icon, D-7).
// Left out: the 아이콘 tab (Notion icon images need notion.so), 업로드 and 피부색 — the app keeps such icons as they are.

export type IconRequest = { kind: 'icon'; pos: number; anchor: Box; tabs: 2 | 3 };

const SIZE = { 3: { width: 408, height: 390 }, 2: { width: 408, height: 356 } } as const;

function Cell({ emoji, onPick, active }: { emoji: Emoji; onPick: (char: string) => void; active?: boolean }) {
  return <button type="button" className="nb-icon-picker-cell" aria-label={emoji.ko || emoji.en || emoji.char} data-active={active ? '' : undefined} onClick={() => onPick(emoji.char)}>{emoji.char}</button>;
}

export function IconPicker({ bridge, request, onClose }: { bridge: NotionBridge; request: IconRequest; onClose: () => void }) {
  const view = bridge.view!;
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState(recentEmoji);
  const card = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [at] = useState(() => centeredBelow(request.anchor, 4, SIZE[request.tabs], viewport(bridge.overlay())));
  useEffect(() => { input.current?.focus(); }, []);
  useOutsidePress(card, onClose);

  const setIcon = (icon: string) => {
    const block = view.state.doc.nodeAt(request.pos);
    const content = block?.firstChild;
    if (content?.type.name !== 'callout') return;
    view.dispatch(view.state.tr.setNodeMarkup(request.pos + 1, null, { ...content.attrs, icon }));
    rememberCalloutIcon(icon); // D-7: the choice becomes the default for new callouts
    if (icon) setRecent(rememberEmoji(icon));
  };
  const pick = (char: string) => { setIcon(char); onClose(); };

  const results = useMemo(() => {
    if (!query.trim()) return null;
    const found = searchEmoji(query);
    return isEmoji(query) && !found.some(emoji => emoji.char === query.trim()) ? [emojiInfo(query.trim()), ...found] : found; // 직접 입력 (설계 §8)
  }, [query]);
  const sections = useMemo(() => [
    ...(recent.length ? [{ id: 'recent', label: '최근 사용한 항목', icon: '🕘', items: recent.map(emojiInfo) }] : []),
    { id: 'callout', label: '콜아웃', icon: '💡', items: CALLOUT_EMOJI.map(emojiInfo) },
    ...emojiGroups(),
  ], [recent]);
  const jump = (id: string) => {
    const section = body.current?.querySelector<HTMLElement>(`[data-section="${id}"]`);
    if (section && body.current) body.current.scrollTop = section.offsetTop;
  };

  return <div
    ref={card} className="nb-icon-picker" data-tabs={request.tabs} role="dialog" aria-label="아이콘 선택" style={toOverlay(bridge, at)}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}
  >
    <div className="nb-icon-picker-tabs" role="tablist">
      <button type="button" className="nb-icon-picker-tab" role="tab" aria-selected="true">이모지</button>
      <button type="button" className="nb-icon-picker-tab is-end" onClick={() => pick('')}>제거</button>
    </div>
    <div className="nb-icon-picker-search">
      <div className="nb-menu-search-box">
        <Search />
        <input
          ref={input} value={query} placeholder="필터" aria-label="필터" role="combobox" aria-expanded="true"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && results?.length) { event.preventDefault(); pick(results[0].char); } }}
        />
      </div>
      <button type="button" className="nb-icon-picker-btn" aria-label="랜덤" onClick={() => setIcon(randomEmoji())}><Shuffle /></button>
    </div>
    <div ref={body} className="nb-icon-picker-body" style={{ position: 'relative' }}>
      {results
        ? results.length
          ? <div className="nb-icon-picker-grid" role="grid">{results.map((emoji, index) => <Cell key={emoji.char} emoji={emoji} onPick={pick} active={index === 0} />)}</div>
          : <div className="nb-icon-picker-empty">결과 없음</div>
        : sections.map(section => <div key={section.id} data-section={section.id}>
          <div className="nb-menu-label">{section.label}</div>
          <div className="nb-icon-picker-grid" role="grid">{section.items.map(emoji => <Cell key={emoji.char} emoji={emoji} onPick={pick} />)}</div>
        </div>)}
    </div>
    <div className="nb-icon-picker-cats">
      {sections.filter(section => section.id !== 'callout').map(section => <button key={section.id} type="button" aria-label={`카테고리로 이동: ${section.label}`} onClick={() => { setQuery(''); requestAnimationFrame(() => jump(section.id)); }}>{section.icon}</button>)}
    </div>
  </div>;
}
