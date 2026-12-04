import type { EditorView } from '@milkdown/kit/prose/view';

/** Where a hook was triggered: the block container position and the element to anchor a popover to. */
export type HookContext = { view: EditorView; pos: number; anchor: HTMLElement };

/**
 * Callbacks into UI owned by later workers (Phase 3 menus, Phase 4 app). Every hook is optional;
 * a missing hook makes the control do nothing.
 */
export interface NotionHooks {
  /** Callout icon click. REA 추가측정 §3-8 H-10 */
  openIconPicker?(context: HookContext & { icon: string }): void;
  /** Code toolbar language button. REA 부록6D D2-02 */
  openCodeLanguage?(context: HookContext & { language: string }): void;
  /** Block menu: ⌘/ in keymap.ts (view only, K-8) and the code toolbar ⋯ (with the block). Same shape as NotionKeymapHooks. */
  openBlockMenu?(view: EditorView, at?: { pos: number; anchor: HTMLElement }): boolean | void;
  /** ⌘K link popover (keymap.ts). Return false to let the key through. */
  openLinkPopover?(view: EditorView): boolean | void;
  /** Inline equation click. REA 부록6D D6-06 */
  openEquationEditor?(context: HookContext & { tex: string; inline: boolean }): void;
  /** Date mention click (edit mode); `pos` = the mention node. REA 부록6C C49 */
  openDateEditor?(context: HookContext & { source: string }): void;
  /** Empty image placeholder click. */
  openImagePicker?(context: HookContext): void;
  /** Code toolbar copy button (`notice` = toast after copying, "코드 복사 완료"). REA 부록6D D2-03 */
  copyText?(text: string, notice?: string): void;
  /** Image src → displayable URL. Relative paths need the document folder (App: native resolveLocalImage). */
  resolveImage?(src: string): string | null | Promise<string | null>;
}
