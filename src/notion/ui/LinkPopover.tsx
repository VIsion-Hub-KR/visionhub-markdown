import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Copy, Globe, Trash } from 'lucide-react';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import type { NotionBridge } from '../editor/bridge';
import { centeredBelow, leftBelow, linkEditTr, linkKind, normalizeHref, type Box, type LinkTarget } from './inline';
import { boxOf, keepFocus, toOverlay, useOutsidePress, viewport } from './inlineKit';

// Link popover (링크 창) for the toolbar link button and ⌘K, plus the hover preview card. 부록6C §2-6 (C09~C11, C25)
// - add: 330 wide, input "링크 붙여넣기 또는 페이지 검색", typed text → one item "<URL> / 웹 페이지 링크", Enter applies.
//   Notion's "최근 페이지" list is left out: a Markdown file has no pages to search.
// - edit (⌘K on a link, preview "편집"): "페이지 또는 URL" + "링크 제목" (focused) + "링크 제거". 330×189.
// - placement: toolbar button → under the button +4.5; ⌘K → centered under the selection +8; edit → centered under the link +8.5.

export type LinkRequest = { kind: 'link'; target: LinkTarget; anchor: Box; gap: number; align: 'left' | 'center' };

const PENDING = 'nb-link-pending';
type HighlightRegistry = { set(name: string, highlight: unknown): void; delete(name: string): void };
const highlights = (): HighlightRegistry | null => (typeof CSS !== 'undefined' && 'highlights' in CSS ? (CSS as unknown as { highlights: HighlightRegistry }).highlights : null);

/** Gray mark on the text being linked while the popover has focus (부록6C §2-6 "편집 중 선택 글자: 회색 배경"). */
function usePendingHighlight(view: EditorView, from: number, to: number) {
  useEffect(() => {
    const registry = highlights();
    const Highlight = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    if (!registry || !Highlight || to <= from) return;
    try {
      const start = view.domAtPos(from), end = view.domAtPos(to);
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      registry.set(PENDING, new Highlight(range));
    } catch { return; }
    return () => registry.delete(PENDING);
  }, [view, from, to]);
}

/** Bring the editor back with the link text selected (선택은 남고 도구가 다시 나옵니다). */
function restore(view: EditorView, from: number, to: number) {
  const size = view.state.doc.content.size;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.min(from, size), Math.min(to, size))));
  view.focus();
}

export function LinkPopover({ bridge, request, onClose }: { bridge: NotionBridge; request: LinkRequest; onClose: () => void }) {
  const view = bridge.view!;
  const { target } = request;
  const editing = target.mode === 'edit';
  const [href, setHref] = useState(editing ? target.href : '');
  const [savedHref, setSavedHref] = useState(target.href);
  const [title, setTitle] = useState(target.text);
  const [range, setRange] = useState({ from: target.from, to: target.to });
  const card = useRef<HTMLDivElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const size = { width: 330, height: editing ? 189 : 103 };
  const [at] = useState(() => (request.align === 'center' ? centeredBelow : leftBelow)(request.anchor, request.gap, size, viewport(bridge.overlay())));
  const searching = !editing || href !== savedHref; // edit mode: typing a new URL swaps the title field for the result item
  usePendingHighlight(view, range.from, range.to);

  useEffect(() => { (editing ? titleInput : urlInput).current?.focus(); }, [editing]);

  const linkedText = () => view.state.doc.textBetween(range.from, range.to, ' ', ' ');
  const apply = (nextHref: string, text?: string) => {
    const result = linkEditTr(view.state, { mode: target.mode, ...range, href: savedHref, text: linkedText() }, nextHref, text);
    view.dispatch(result.tr);
    setRange({ from: result.from, to: result.to });
    return result;
  };
  const close = (from = range.from, to = range.to) => { onClose(); restore(view, from, to); };
  const commitTitle = () => (editing && title && title !== linkedText() ? apply(savedHref, title) : range);

  useOutsidePress(card, () => { const result = commitTitle(); close(result.from, result.to); }); // 추론: 바깥 클릭은 제목 변경을 적용하고 닫음

  const submitUrl = () => {
    const value = normalizeHref(href);
    if (!value) { if (!editing) close(); return; }
    const result = apply(value);
    if (!editing) { close(result.from, result.to); return; } // 링크 적용 → 창이 닫힘
    setSavedHref(value); // edit mode stays open with the new URL (부록6C §2-6)
    setHref(value);
  };
  const onKey = (submit: () => void) => (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  const submitTitle = () => { const result = commitTitle(); close(result.from, result.to); };
  const remove = () => { const result = apply(''); close(result.from, result.to); };

  const urlField = <div className="nb-menu-search-box">
    <input
      ref={urlInput} value={href} aria-label="링크"
      placeholder={editing ? '링크 수정 또는 페이지 검색' : '링크 붙여넣기 또는 페이지 검색'}
      onChange={event => setHref(event.target.value)} onKeyDown={onKey(submitUrl)}
    />
  </div>;
  const result = searching && href.trim() ? <div className="nb-menu-scroll"><div className="nb-menu-group">
    <div className="nb-menu-item is-two-line" role="option" aria-selected="true" onMouseDown={keepFocus} onClick={submitUrl}>
      <span className="nb-menu-icon"><Globe /></span>
      <span className="nb-menu-text">{normalizeHref(href)}<span className="nb-menu-subtext">{linkKind(href)}</span></span>
    </div>
  </div></div> : null;

  return <div ref={card} className={`nb-link-popover${editing ? ' is-edit' : ''}`} role="dialog" aria-label={editing ? '링크 편집' : '링크 추가'} style={toOverlay(bridge, at)}>
    {editing ? <div className="nb-link-field"><span className="nb-link-field-label">페이지 또는 URL</span>{urlField}</div> : <div className="nb-menu-search">{urlField}</div>}
    {result}
    {editing && !searching ? <>
      <div className="nb-link-field">
        <span className="nb-link-field-label">링크 제목</span>
        <div className="nb-menu-search-box"><input ref={titleInput} value={title} aria-label="링크 제목" onChange={event => setTitle(event.target.value)} onKeyDown={onKey(submitTitle)} /></div>
      </div>
      <div className="nb-menu-sep" />
      <div className="nb-menu-item" role="button" onMouseDown={keepFocus} onClick={remove}><span className="nb-menu-icon"><Trash /></span><span className="nb-menu-text">링크 제거</span></div>
    </> : null}
  </div>;
}

/** Hover preview under a link: 410ms delay, link left / link bottom + 6, URL · 링크 복사 · 편집. 부록6C §2-6 미리보기 카드(C10) */
export function useLinkPreview(bridge: NotionBridge | null) {
  const [preview, setPreview] = useState<{ href: string; box: Box; element: HTMLAnchorElement } | null>(null);
  const timers = useRef<{ show?: ReturnType<typeof setTimeout>; hide?: ReturnType<typeof setTimeout> }>({});
  useEffect(() => {
    const view = bridge?.view;
    if (!view) return;
    const onOver = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a.nb-link') as HTMLAnchorElement | null;
      if (!link || !view.editable) return;
      clearTimeout(timers.current.hide);
      clearTimeout(timers.current.show);
      timers.current.show = setTimeout(() => setPreview({ href: link.getAttribute('href') ?? '', box: boxOf(link), element: link }), 410);
    };
    const onOut = (event: MouseEvent) => {
      if (!(event.target as Element | null)?.closest?.('a.nb-link')) return;
      clearTimeout(timers.current.show);
      timers.current.hide = setTimeout(() => setPreview(null), 100); // 마우스가 떠난 뒤 100ms 안에 사라짐
    };
    const onDown = () => { clearTimeout(timers.current.show); setPreview(null); };
    view.dom.addEventListener('mouseover', onOver);
    view.dom.addEventListener('mouseout', onOut);
    view.dom.addEventListener('mousedown', onDown);
    return () => {
      clearTimeout(timers.current.show);
      clearTimeout(timers.current.hide);
      view.dom.removeEventListener('mouseover', onOver);
      view.dom.removeEventListener('mouseout', onOut);
      view.dom.removeEventListener('mousedown', onDown);
    };
  }, [bridge]);
  const hold = useCallback(() => clearTimeout(timers.current.hide), []);
  const release = useCallback(() => { timers.current.hide = setTimeout(() => setPreview(null), 100); }, []);
  const close = useCallback(() => { clearTimeout(timers.current.show); setPreview(null); }, []);
  return { preview, hold, release, close };
}

export function LinkPreview({ bridge, href, box, onEdit, onCopy, onEnter, onLeave }: {
  bridge: NotionBridge; href: string; box: Box; onEdit: () => void; onCopy?: () => void; onEnter: () => void; onLeave: () => void;
}) {
  return <div className="nb-link-preview" role="dialog" aria-label="링크 미리보기" style={toOverlay(bridge, { left: box.left, top: box.bottom + 6 })} onMouseEnter={onEnter} onMouseLeave={onLeave} onMouseDown={keepFocus}>
    <Globe />
    <span className="nb-link-preview-url">{href}</span>
    {onCopy ? <button type="button" aria-label="링크 복사" onClick={onCopy}><Copy /></button> : null}
    <button type="button" onClick={onEdit}>편집</button>
  </div>;
}
