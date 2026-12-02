// Where the `/` menu card goes. REA §7 "/ 메뉴 위치 규칙" (검수3 S9~S11, 24회), raw audit_3 t2a·t2b·t2c·t2f·t2g.

export const SLASH_WIDTH = 324;
/** Card gap from the caret line, below and above. */
export const SLASH_GAP = 12;
/**
 * Card left = x right after the "/" − 11 (t2a: 375.56 → 364.56, t2c: 463.69 → 452.67; block start = block left + 1.56).
 * With the 4.56px "/" this is REA §7 "/ 글자 왼쪽 − 6.5" (W12: −6.44). SlashMenu measures again when the frame resizes.
 */
export const SLASH_LEFT_FROM_CARET = 11;

/** Visible card height: 40% of the window, at most 448 (t2g 868 → 347.19, t2a 1560 → 448). Same as editor.css. */
export const slashMaxHeight = (viewportHeight: number) => Math.min(viewportHeight * 0.4, 448);

export type CaretBox = { left: number; top: number; bottom: number };
export type SlashPlacement = { placement: 'bottom' | 'top'; left: number; /** card top (bottom) or card bottom (top), viewport px */ y: number };

/**
 * `anchorLeft` = card left in viewport px (slash mode: caret after "/" − 11; `+` mode: the new block's left, t2f).
 * Below: card top = caret bottom + 12. Above when the room under the caret is less than the card height + 12
 * (t2b: below at 461.8 px room, above at 456.8 for a 448 card; t2g: below at 395, above at 345 for 347.2):
 * card bottom = caret top − 12. Kept inside the window horizontally (unmeasured).
 */
export function slashPlacement(caret: CaretBox, anchorLeft: number, viewport: { width: number; height: number; left?: number }): SlashPlacement {
  const height = slashMaxHeight(viewport.height);
  const left = Math.max(viewport.left ?? 0, Math.min(anchorLeft, viewport.width - SLASH_WIDTH));
  return viewport.height - caret.bottom >= height + SLASH_GAP
    ? { placement: 'bottom', left, y: caret.bottom + SLASH_GAP }
    : { placement: 'top', left, y: caret.top - SLASH_GAP };
}
