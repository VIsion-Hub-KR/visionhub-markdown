import { PluginKey, type EditorState } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { slashModel, type SlashModel } from './items';
import { recentSlashItem } from './prefs';

// Shared `/` menu state (plugin.ts owns it, execute.ts and SlashMenu.tsx read it).

export type SlashMode = 'slash' | 'plus';
/** from = the "/" (slash mode) or the query start (`+` mode); to = end of the typed query. */
export type SlashOpen = { open: true; mode: SlashMode; from: number; to: number; query: string; active: number; session: number };
export type SlashState = SlashOpen | { open: false };
export type SlashMeta = { type: 'open'; mode: SlashMode; from: number; to: number } | { type: 'close' } | { type: 'active'; index: number };

export const slashKey = new PluginKey<SlashState>('notionSlashMenu');
export const CLOSED: SlashState = { open: false };

export const slashState = (state: EditorState): SlashState => slashKey.getState(state) ?? CLOSED;
export const openState = (state: EditorState): SlashOpen | null => { const s = slashState(state); return s.open ? s : null; };
/** Menu content for the current query (the same list the UI renders and the keys walk). */
export const slashMenuModel = (s: SlashOpen): SlashModel => slashModel(s.query, recentSlashItem());

export function closeSlashMenu(view: EditorView) {
  if (openState(view.state)) view.dispatch(view.state.tr.setMeta(slashKey, { type: 'close' } satisfies SlashMeta));
}
export function setSlashActive(view: EditorView, index: number) {
  const s = openState(view.state);
  if (s && s.active !== index) view.dispatch(view.state.tr.setMeta(slashKey, { type: 'active', index } satisfies SlashMeta));
}
