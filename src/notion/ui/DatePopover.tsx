import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { NotionBridge } from '../editor/bridge';
import {
  addDays, dateSource, inputDay, makeDay, parseDateInput, parseMention, parseTime, timeLabel, todayOf, weekdayOf, type DateValue,
} from '../markdown/mention';
import { clampX, type Box } from './inline';
import { keepFocus, toOverlay, useOutsidePress, viewport } from './inlineKit';

// Date mention editor (click on a date mention while editing). 부록6C C49, §6: 248 wide, radius 10, left = mention left,
// top = mention bottom, scale 0.96→1 ~200ms. Date input "2026. 12. 1." focused and selected; "2026년 12월" with 오늘 ‹ ›;
// 7×6 calendar (cells 32×32, selected day blue); 종료일 and 시간 포함 switches; 삭제.
// Left out on purpose: 날짜 형식 (Markdown v2 has no field for it) and 리마인더 (needs the Notion server). Every change is
// written to the mention at once as v2 source (markdown/mention.ts dateSource).

export type DateRequest = { kind: 'date'; pos: number; anchor: Box; source: string };

const WIDTH = 248;
/** Card height without the omitted rows (estimate for the above/below choice; inference). */
const HEIGHT = 430;
const WEEK_HEAD = ['일', '월', '화', '수', '목', '금', '토'];
/** Time used when 시간 포함 is switched on (inference: not measured). */
const DEFAULT_TIME = '09:00';
const localZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };

type Field = 'start' | 'end' | 'startTime' | 'endTime';
type Texts = Record<Field, string>;
const textsOf = (value: DateValue): Texts => ({
  start: inputDay(value.start), end: value.end ? inputDay(value.end) : '',
  startTime: value.startTime ? timeLabel(value.startTime) : '', endTime: value.endTime ? timeLabel(value.endTime) : '',
});
/** "YYYY-MM" ± n months. */
function shiftMonth(month: string, n: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return makeDay(Math.floor(index / 12), (index % 12) + 1, 1)!.slice(0, 7);
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: () => void }) {
  return <div className="nb-menu-item nb-date-row" onMouseDown={keepFocus} onClick={onChange}>
    <span className="nb-menu-text">{label}</span>
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="nb-switch" tabIndex={-1} />
  </div>;
}

export function DatePopover({ bridge, request, onClose }: { bridge: NotionBridge; request: DateRequest; onClose: () => void }) {
  const view = bridge.view!;
  const { pos } = request;
  const [initial] = useState(() => parseMention(request.source));
  const keep = initial?.kind === 'date' ? initial.attrs : {};
  // A time read without a zone (ISO start) is written with this computer's zone once edited (inference).
  const [value, setValue] = useState<DateValue | null>(() => initial?.kind !== 'date' ? null
    : initial.date.startTime && !initial.date.timeZone ? { ...initial.date, timeZone: localZone() } : initial.date);
  const [texts, setTexts] = useState<Texts | null>(() => (value ? textsOf(value) : null));
  const [month, setMonth] = useState(() => value?.start.slice(0, 7) ?? '');
  const [field, setField] = useState<'start' | 'end'>('start');
  const card = useRef<HTMLDivElement>(null);
  const startInput = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [at] = useState(() => {
    const vp = viewport(bridge.overlay()), box = request.anchor;
    const top = box.bottom + HEIGHT > vp.height - 8 && box.top - HEIGHT >= 8 ? box.top - HEIGHT : box.bottom; // above: inference
    return { left: clampX(box.left, WIDTH, vp.width, vp.left), top };
  });

  useEffect(() => { startInput.current?.focus(); startInput.current?.select(); }, []);
  useEffect(() => { if (!value) onClose(); }, [value, onClose]);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    const node = view.state.doc.nodeAt(pos);
    if (node?.type.name === 'raw_inline') view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1))); // caret after the mention
    view.focus();
    onClose();
  };
  useOutsidePress(card, finish);
  if (!value || !texts) return null;

  /** Write a new value into the mention (one undo step per change). */
  const write = (next: DateValue) => {
    setValue(next);
    setTexts(textsOf(next));
    const node = view.state.doc.nodeAt(pos);
    if (node?.type.name !== 'raw_inline') return;
    const source = dateSource(next, keep);
    if (source !== node.attrs.source) view.dispatch(view.state.tr.setNodeAttribute(pos, 'source', source));
  };
  /** A day from the calendar or 오늘: the start, or the end while 종료일 is on and the end field is active. Order kept (inference). */
  const pick = (day: string) => {
    setMonth(day.slice(0, 7));
    if (!value.end) { write({ ...value, start: day }); return; }
    if (field === 'end') { write(day < value.start ? { ...value, start: day, end: value.start } : { ...value, end: day }); return; }
    write({ ...value, start: day, end: day > value.end ? day : value.end });
    setField('end');
  };
  const commit = (key: Field, close: boolean) => {
    if (done.current) return;
    const text = texts[key];
    let next: DateValue | null = null;
    if (key === 'start' || key === 'end') {
      const hit = parseDateInput(text, new Date());
      if (hit) next = key === 'start' ? { ...value, start: hit.day, end: value.end && value.end < hit.day ? hit.day : value.end } : { ...value, end: hit.day < value.start ? value.start : hit.day };
    } else {
      const time = parseTime(text);
      if (time) next = { ...value, [key]: time };
    }
    if (next) { write(next); setMonth(next[key === 'end' ? 'end' : 'start']!.slice(0, 7)); } else setTexts(textsOf(value)); // unreadable text: shown back
    if (close) finish();
  };
  const remove = () => {
    done.current = true;
    const node = view.state.doc.nodeAt(pos);
    if (node?.type.name === 'raw_inline') {
      const tr = view.state.tr.delete(pos, pos + node.nodeSize);
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos)));
    }
    view.focus();
    onClose();
  };
  const toggleEnd = () => {
    if (value.end) { write({ ...value, end: null, endTime: null }); setField('start'); return; }
    write({ ...value, end: value.start, endTime: value.startTime }); // inference: the end starts on the start day
    setField('end');
  };
  const toggleTime = () => {
    if (value.startTime) write({ ...value, startTime: null, endTime: null, timeZone: null });
    else write({ ...value, startTime: DEFAULT_TIME, endTime: value.end ? DEFAULT_TIME : null, timeZone: value.timeZone ?? localZone() });
  };

  const input = (key: Field, label: string, ref?: typeof startInput) => <input
    ref={ref} className={key.endsWith('Time') ? 'nb-date-time' : 'nb-date-input'} aria-label={label} value={texts[key]} spellCheck={false}
    onFocus={() => { if (key === 'start' || key === 'end') setField(key); }}
    onChange={event => setTexts({ ...texts, [key]: event.target.value })}
    onBlur={() => commit(key, false)}
    onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); commit(key, true); } }}
  />;
  const onKey = (event: ReactKeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(); } };

  const today = todayOf(new Date());
  const first = `${month}-01`;
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i - weekdayOf(first)));

  return <div ref={card} className="nb-menu-card nb-date-popover" role="dialog" aria-label="날짜 편집" style={toOverlay(bridge, at)} onKeyDown={onKey}>
    <div className="nb-date-fields">
      <div className="nb-date-field" data-active={value.end && field === 'start' ? '' : undefined}>{input('start', '시작일', startInput)}{value.startTime ? input('startTime', '시작 시간') : null}</div>
      {value.end ? <div className="nb-date-field" data-active={field === 'end' ? '' : undefined}>{input('end', '종료일')}{value.startTime ? input('endTime', '종료 시간') : null}</div> : null}
    </div>
    <div className="nb-date-head">
      <span className="nb-date-month">{`${Number(month.slice(0, 4))}년 ${Number(month.slice(5, 7))}월`}</span>
      {/* "시간 포함"이 켜지면 "지금" [측정 2026-12-02 메인 세션 M10]; 누르면 오늘 + 지금 시각(추론) */}
      <button type="button" className="nb-date-today" onMouseDown={keepFocus} onClick={() => {
        if (!value.startTime) { pick(today); return; }
        const now = new Date(), time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        setMonth(today.slice(0, 7));
        write(field === 'end' && value.end ? { ...value, end: today < value.start ? value.start : today, endTime: time } : { ...value, start: today, end: value.end && value.end < today ? today : value.end, startTime: time });
      }}>{value.startTime ? '지금' : '오늘'}</button>
      <button type="button" className="nb-date-nav" aria-label="이전 달" onMouseDown={keepFocus} onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={16} /></button>
      <button type="button" className="nb-date-nav" aria-label="다음 달" onMouseDown={keepFocus} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={16} /></button>
    </div>
    <div className="nb-date-grid" role="grid" aria-label="달력">
      {WEEK_HEAD.map(name => <div key={name} className="nb-date-weekday" role="columnheader">{name}</div>)}
      {days.map(day => <button
        key={day} type="button" role="gridcell" className="nb-date-day" aria-label={day}
        aria-selected={day === value.start || day === value.end}
        data-selected={day === value.start ? '' : undefined}
        data-range-end={value.end && day === value.end && day !== value.start ? '' : undefined}
        data-editing={value.end && day === value.end && field === 'end' ? '' : undefined}
        data-outside={day.slice(0, 7) !== month ? '' : undefined}
        data-today={day === today ? '' : undefined}
        onMouseDown={keepFocus} onClick={() => pick(day)}
      >{Number(day.slice(8))}</button>)}
    </div>
    <div className="nb-menu-sep" role="separator" />
    <div className="nb-menu-group">
      <Switch label="종료일" on={!!value.end} onChange={toggleEnd} />
      <Switch label="시간 포함" on={!!value.startTime} onChange={toggleTime} />
    </div>
    <div className="nb-menu-sep" role="separator" />
    <div className="nb-menu-group">
      <div className="nb-menu-item nb-date-delete" role="button" onMouseDown={keepFocus} onClick={remove}><span className="nb-menu-text">삭제</span></div>
    </div>
  </div>;
}
