import type { Ref } from 'react';
import type { NotionBridge } from '../editor/bridge';
import { COLOR_NAMES, colorLabel, type ColorState, type Point } from './inline';
import { keepFocus, toOverlay, Tooltip, useHoverTip } from './inlineKit';
import { recentColors } from './prefs';

// Selection toolbar "A" menu: 최근 사용(최대 5) / 텍스트 색상(10) / 배경 색상(10). Card 190×277, cells 30×30 with a
// 26×26 swatch at x 12·46·80·114·148, current value = 2px ring. Opens on click, left = A button, top = A + 4. 부록6C §2-4

export const COLOR_MENU_SIZE = { width: 190, height: 277 };

type Pick = (kind: 'text' | 'background', value: string | null) => void;

function Cell({ value, kind, current, onPick, bind }: { value: string | null; kind: 'text' | 'background'; current: boolean; onPick: Pick; bind: ReturnType<typeof useHoverTip>['bind'] }) {
  const name = value ? value.replace(/_bg$/, '') : 'default';
  const label = colorLabel(value, kind);
  return <button
    type="button"
    className="nb-color-cell"
    aria-label={label}
    aria-pressed={current}
    onMouseDown={keepFocus}
    onClick={() => onPick(kind, value)}
    {...bind(label)}
  >
    <span className="nb-color-chip" data-kind={kind} data-color={name}>{kind === 'text' ? 'A' : null}</span>
  </button>;
}

/** Grid color menu of the selection toolbar. `position` is the card's viewport top-left. */
export function ColorMenu({ bridge, position, current, onPick, menuRef }: { bridge: NotionBridge; position: Point; current: ColorState; onPick: Pick; menuRef?: Ref<HTMLDivElement> }) {
  const { tip, bind } = useHoverTip(183); // 부록6C §2-4: 툴팁 약 183ms
  const recent = recentColors();
  const style = toOverlay(bridge, position);
  const textValues = COLOR_NAMES.map(entry => entry.name);
  const backgroundValues = COLOR_NAMES.map(entry => (entry.name ? `${entry.name}_bg` : null));
  return <>
    <div ref={menuRef} className="nb-menu-card nb-color-menu" role="menu" aria-label="색" style={style} onMouseDown={keepFocus}>
      {recent.length ? <div className="nb-color-group">
        <div className="nb-color-label">최근 사용</div>
        <div className="nb-color-grid">{recent.map(value => {
          const kind = value.endsWith('_bg') ? 'background' : 'text';
          return <Cell key={value} value={value} kind={kind} current={false} onPick={onPick} bind={bind} />;
        })}</div>
      </div> : null}
      <div className="nb-color-group">
        <div className="nb-color-label">텍스트 색상</div>
        <div className="nb-color-grid">{textValues.map(value => <Cell key={value ?? 'default'} value={value} kind="text" current={current.text === value} onPick={onPick} bind={bind} />)}</div>
      </div>
      <div className="nb-color-group">
        <div className="nb-color-label">배경 색상</div>
        <div className="nb-color-grid">{backgroundValues.map(value => <Cell key={value ?? 'default'} value={value} kind="background" current={current.background === value} onPick={onPick} bind={bind} />)}</div>
      </div>
    </div>
    {tip ? <Tooltip bridge={bridge} anchor={tip.anchor} title={tip.title} sub={tip.sub} /> : null}
  </>;
}
