import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, type EditorState } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { isBlock } from '../schema';

// Empty-block guide text. editor.css draws `[data-empty][data-placeholder]::before`.
// Texts and visibility: REA 추가측정 §3-9 (HV14·HV15), 본문 §10.

export const PLACEHOLDERS = {
  text: '/를 눌러 블록을 삽입하세요',
  todo: '@를 입력하여 담당자를 지정하거나 마감일을 추가하세요',
  list: '리스트',
  toggle: '토글',
  quote: '비어 있는 인용',
  headings: ['제목1', '제목2', '제목3', '제목 4'], // "제목 4" has a space in Notion. HV15
} as const;

export type PlaceholderContext = {
  /** The caret is in this block and the editor has focus. Mouse hover does not count. HV15 */
  focused: boolean;
  hasChildren: boolean;
  /** The document is this one empty paragraph (empty page). */
  soleBlock: boolean;
};

/** Guide text for an empty content node, or null when none is drawn. */
export function placeholderFor(content: PMNode, context: PlaceholderContext): string | null {
  if (content.content.size > 0) return null;
  switch (content.type.name) {
    // Text, callout lines and quote child lines: focus only. Empty page first block: Notion shows the same text
    // under the page title (REA 부록6A §2-2); kept visible without focus so an empty file is not blank (추론).
    case 'paragraph': return context.focused || context.soleBlock ? PLACEHOLDERS.text : null;
    case 'todo': return context.focused ? PLACEHOLDERS.todo : null;
    case 'heading': return PLACEHOLDERS.headings[Math.min(Math.max(Number(content.attrs.level) || 1, 1), 4) - 1];
    case 'bulleted': case 'numbered': return PLACEHOLDERS.list;
    case 'toggle': return PLACEHOLDERS.toggle;
    case 'quote': return context.hasChildren ? null : PLACEHOLDERS.quote; // Q-5: title line not drawn
    default: return null; // code: none
  }
}

type FocusState = { focused: boolean };
export const placeholderKey = new PluginKey<FocusState>('notionPlaceholder');
/** Whether the editor DOM has focus, as tracked by this plugin (focus/blur → meta transaction). */
export const editorFocused = (state: EditorState) => !!placeholderKey.getState(state)?.focused;

function decorations(state: EditorState, focused: boolean, editable: boolean): DecorationSet {
  const { doc, selection } = state;
  const decos: Decoration[] = [];
  const caretParent = selection.empty ? selection.$from.parent : null;
  const sole = doc.childCount === 1 && doc.firstChild!.childCount === 1;
  doc.descendants((node, pos) => {
    if (!isBlock(node)) return true;
    const content = node.firstChild!, from = pos + 1, to = from + content.nodeSize;
    if (content.isTextblock && content.content.size === 0) {
      const inside = caretParent === content && selection.from === from + 1;
      const hasChildren = node.childCount > 1;
      const text = editable ? placeholderFor(content, { focused: focused && inside, hasChildren, soleBlock: sole }) : null;
      if (text) decos.push(Decoration.node(from, to, { 'data-empty': 'true', 'data-placeholder': text }));
      // Empty quote title with children: the title line is not drawn (Q-5). Kept while the focused caret is in it.
      else if (content.type.name === 'quote' && hasChildren && !(focused && inside)) decos.push(Decoration.node(from, to, { 'data-empty': 'true', style: 'display:none' }));
      else decos.push(Decoration.node(from, to, { 'data-empty': 'true' }));
    }
    return true;
  });
  return DecorationSet.create(doc, decos);
}

/** `editable` is read on every update; read-only views show no guide text (Q-5 hiding still applies). */
export function placeholderPlugin(editable: () => boolean = () => true): Plugin<FocusState> {
  let cache: { state: EditorState; focused: boolean; editable: boolean; set: DecorationSet } | null = null;
  return new Plugin<FocusState>({
    key: placeholderKey,
    state: {
      init: () => ({ focused: false }),
      apply: (tr, value) => {
        const meta = tr.getMeta(placeholderKey) as FocusState | undefined;
        return meta && meta.focused !== value.focused ? meta : value;
      },
    },
    props: {
      decorations(state) {
        const { focused } = placeholderKey.getState(state)!, canEdit = editable();
        if (cache?.state.doc !== state.doc || cache.state.selection !== state.selection || cache.focused !== focused || cache.editable !== canEdit) cache = { state, focused, editable: canEdit, set: decorations(state, focused, canEdit) };
        return cache.set;
      },
      handleDOMEvents: {
        focus: view => { setFocus(view, true); return false; },
        blur: view => { setFocus(view, false); return false; },
      },
    },
  });
}

function setFocus(view: EditorView, focused: boolean) {
  // Defer: the focus event fires inside ProseMirror's own selection handling.
  queueMicrotask(() => {
    if (view.isDestroyed || placeholderKey.getState(view.state)?.focused === focused) return;
    view.dispatch(view.state.tr.setMeta(placeholderKey, { focused }).setMeta('addToHistory', false));
  });
}
