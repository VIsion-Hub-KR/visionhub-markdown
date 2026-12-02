import { Plugin, PluginKey, type EditorState } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { inlineHtml } from '../clipboard/html';
import { clipboardFlavors, readRichClipboard, writeRichClipboard, type RichClipboardData } from '../clipboard/native';
import { NOTION_BLOCKS_TYPE, NOTION_TEXT_TYPE, toJsonNodes, toNotionTextJson } from '../clipboard/notionJson';
import { inlinePlainText } from '../clipboard/plain';
import { BlockSelection, backspace, selectedContainers } from '../commands';
import { topMost } from '../commands/structure';
import { isNative } from '../../native';
import { pasteTransaction, type ClipboardFlavors } from '../paste';

// Copy, cut and paste for the Notion-style editor. REA 부록7, 추가측정 §3-7, 본문 §18.
// Copy writes Notion's block JSON + standard Markdown + HTML (A 방식, 2026-12-01 결정), a range inside one line Notion's
// text JSON + plain text + HTML [측정 2026-12-02 메인 세션 M7]; paste follows paste.ts.

export interface NotionClipboardOptions {
  /** Read/write the macOS pasteboard through Tauri (default: when running in the app). */
  native?: boolean;
  /** Called when the native pasteboard cannot be read or written. */
  onError?: (message: string) => void;
}

/**
 * What a copy writes. Whole blocks (block selection, or a range across blocks): standard Markdown, HTML and the blocks JSON
 * made of whole blocks with the range's text. A range inside one line: Notion's text JSON, plain text without Markdown
 * markers and inline HTML, as Notion copies it ([측정 2026-12-02 메인 세션 M7]). Code: the text. `now` = today of the
 * relative date labels in the plain text.
 */
export function copyFlavors(state: EditorState, now: Date = new Date()): RichClipboardData | null {
  const refs = topMost(selectedContainers(state));
  if (refs.length) return clipboardFlavors(refs.map(ref => ref.node));
  const { selection } = state;
  if (selection.empty) return null;
  const { $from, $to } = selection;
  if ($from.sameParent($to) && $from.parent.isTextblock) {
    const parent = $from.parent, from = $from.parentOffset, to = $to.parentOffset;
    if (parent.type.spec.code) return { plain: parent.textBetween(from, to), html: '', notionJson: null, notionText: null };
    const nodes = toJsonNodes(parent.content.cut(from, to));
    return { plain: inlinePlainText(nodes, now), html: inlineHtml(nodes, { partial: true, now }), notionJson: null, notionText: toNotionTextJson(parent, from, to) };
  }
  return clipboardFlavors(selection.content().content);
}

/** Flavors of a paste event (browser: the event itself; Chrome also exposes Notion's custom types). */
export function eventFlavors(event: ClipboardEvent): ClipboardFlavors {
  const transfer = event.clipboardData;
  return {
    plain: transfer?.getData('text/plain') ?? '', html: transfer?.getData('text/html') ?? '',
    notionJson: transfer?.getData(NOTION_BLOCKS_TYPE) || null, notionText: transfer?.getData(NOTION_TEXT_TYPE) || null,
  };
}

export function applyPaste(view: EditorView, data: ClipboardFlavors): boolean {
  if (view.isDestroyed || !view.editable) return false;
  const tr = pasteTransaction(view.state, data);
  if (!tr) return false;
  view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste'));
  return true;
}

export function notionClipboardPlugin(options: NotionClipboardOptions = {}): Plugin {
  const native = () => options.native ?? isNative();
  const report = (what: string, error: unknown) => {
    const message = `${what} ${error instanceof Error ? error.message : String(error)}`;
    if (options.onError) options.onError(message); else console.error(message);
  };

  const write = (view: EditorView, event: ClipboardEvent | null, cut: boolean): boolean => {
    const data = copyFlavors(view.state);
    if (!data) return false;
    // The event data is set synchronously inside writeRichClipboard; the app's native write follows.
    writeRichClipboard(data, event ?? undefined).catch(error => report('클립보드에 쓰지 못했습니다.', error));
    if (cut && view.editable) backspace(view.state, tr => view.dispatch(tr.setMeta('uiEvent', 'cut')));
    return true;
  };

  return new Plugin({
    key: new PluginKey('notionClipboard'),
    props: {
      handleDOMEvents: {
        copy: (view, event) => write(view, event, false),
        cut: (view, event) => view.editable && write(view, event, true),
        paste: (view, event) => {
          if (!view.editable) return false;
          event.preventDefault();
          const fromEvent = eventFlavors(event); // the event's data is gone once the handler returns
          if (!native()) { applyPaste(view, fromEvent); return true; }
          // WKWebView hides Notion's custom data: read the macOS pasteboard. 부록7 §4-3
          readRichClipboard(event).then(data => applyPaste(view, data), error => {
            report('클립보드를 읽지 못해 일반 글로 붙여 넣었습니다.', error);
            applyPaste(view, fromEvent);
          });
          return true;
        },
      },
      // In the app ⌘C/⌘X write natively and stop the browser copy. A block selection may fire no copy event at all; for a
      // text selection WebKit writes the copy event's data to the pasteboard after the handler and raced the native write,
      // dropping Notion's custom data (QA app 2026-12-02: only com.apple.WebKit.custom-pasteboard-data arrived).
      handleKeyDown: (view, event) => {
        if (!native() || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return false;
        const key = event.key.toLowerCase();
        if (key !== 'c' && key !== 'x') return false;
        if (!(view.state.selection instanceof BlockSelection) && !copyFlavors(view.state)) return false;
        return write(view, null, key === 'x');
      },
    },
  });
}
