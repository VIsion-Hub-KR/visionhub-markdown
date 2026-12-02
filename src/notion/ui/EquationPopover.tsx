import { useEffect, useRef, useState } from 'react';
import { CornerDownLeft } from 'lucide-react';
import { closeHistory, undo } from '@milkdown/kit/prose/history';
import type { Slice } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { NotionBridge } from '../editor/bridge';
import { leftBelow, setEquationTex } from './inline';
import { boxOf, keepFocus, toOverlay, useOutsidePress, viewport } from './inlineKit';

// Inline equation editor (√x, ⌘⇧E, click on an inline equation). 부록6C §2-8 (C14, C26)
// 400×41 card, left = equation left, top = equation bottom + 9; TeX all selected on open; typing updates the document
// at once; Enter or "완료 ↵" confirms; Esc restores the old TeX, or for an equation just made removes it and gives the
// original text back. The equation is tinted while edited.

export type EquationRequest = { kind: 'equation'; pos: number; created: boolean; startTex: string; original: Slice | null };

export function EquationPopover({ bridge, request, onClose }: { bridge: NotionBridge; request: EquationRequest; onClose: () => void }) {
  const view = bridge.view!;
  const { pos, startTex } = request;
  const [tex, setTex] = useState(startTex);
  const input = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const anchor = view.nodeDOM(pos) as HTMLElement | null;
  const [at] = useState(() => (anchor ? leftBelow(boxOf(anchor), 9, { width: 400, height: 41 }, viewport(bridge.overlay())) : null));

  useEffect(() => {
    anchor?.setAttribute('data-editing', '');
    input.current?.focus();
    input.current?.select();
    return () => anchor?.removeAttribute('data-editing');
  }, [anchor]);

  const setLive = (value: string) => {
    const tr = setEquationTex(view.state, pos, value);
    if (tr) view.dispatch(tr.setMeta('addToHistory', false));
  };
  const caretAfter = () => {
    const size = view.state.doc.content.size;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.min(pos + 1, size))));
    view.focus();
  };
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (keep) {
      if (tex !== startTex) { // one undo step from the old TeX to the new one
        setLive(startTex);
        const tr = setEquationTex(view.state, pos, tex);
        if (tr) view.dispatch(closeHistory(tr));
      }
      caretAfter();
    } else if (request.created) {
      if (!undo(view.state, view.dispatch)) { // no history plugin: put the original text back by hand
        const node = view.state.doc.nodeAt(pos);
        if (node && request.original) view.dispatch(view.state.tr.replace(pos, pos + node.nodeSize, request.original).setMeta('addToHistory', false));
      }
      view.focus();
    } else {
      setLive(startTex);
      caretAfter();
    }
    onClose();
  };
  useOutsidePress(card, () => finish(true)); // 추론: 바깥 클릭은 확정

  if (!at) return null;
  return <div ref={card} className="nb-menu-card nb-equation-popover" role="dialog" aria-label="수식 편집" style={toOverlay(bridge, at)}>
    <input
      ref={input} value={tex} placeholder="E = mc^2" aria-label="TeX" spellCheck={false}
      onChange={event => { setTex(event.target.value); setLive(event.target.value); }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); finish(false); }
        else if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); finish(true); }
      }}
    />
    <button type="button" className="nb-equation-done" onMouseDown={keepFocus} onClick={() => finish(true)}>완료 <CornerDownLeft size={12} /></button>
  </div>;
}
