// Copy/paste bridge. In the app, Rust writes one pasteboard item with plain, HTML and
// the Chromium custom-data entry Notion reads (WKWebView cannot). 부록7 §4-3
import { invoke } from '@tauri-apps/api/core';
import { isNative } from '../../native';
import { toClipboardHtml } from './html';
import { NOTION_BLOCKS_TYPE, NOTION_TEXT_TYPE, toNotionBlocksJson, type ClipboardInput } from './notionJson';
import { toPlainMarkdown } from './plain';

/** `notionJson` = Notion's blocks JSON (whole blocks), `notionText` = its text JSON (a range inside one line). */
export interface RichClipboardData { plain: string; html: string; notionJson: string | null; notionText: string | null }

export function clipboardFlavors(input: ClipboardInput): RichClipboardData {
  return { plain: toPlainMarkdown(input), html: toClipboardHtml(input), notionJson: toNotionBlocksJson(input), notionText: null };
}

// Call from a copy/cut handler. The event data is set synchronously (browser fallback and
// safety net); the native write then replaces the pasteboard with all flavors.
export async function writeRichClipboard(data: RichClipboardData, event?: ClipboardEvent): Promise<void> {
  const transfer = event?.clipboardData;
  if (transfer) {
    event!.preventDefault();
    transfer.setData('text/plain', data.plain);
    if (data.html) transfer.setData('text/html', data.html);
    // Chrome turns a custom type into the same Notion entry (dev server in a browser).
    if (data.notionJson) transfer.setData(NOTION_BLOCKS_TYPE, data.notionJson);
    if (data.notionText) transfer.setData(NOTION_TEXT_TYPE, data.notionText); // [측정 2026-12-02 메인 세션 M7]
  }
  // After a copy event WebKit commits the event data to the pasteboard once the handler returns; write natively after that
  // so the native item (with Notion's custom data) is the one that stays (menu Copy path; ⌘C/⌘X never get here with an event).
  if (isNative() && transfer) await new Promise(resolve => setTimeout(resolve, 60));
  if (isNative()) await invoke('clipboard_write_rich', { plain: data.plain, html: data.html, notionJson: data.notionJson ?? '', notionText: data.notionText ?? '' });
  else if (!transfer) throw new Error('복사는 복사 이벤트 안에서만 할 수 있습니다.');
}

// In the app the native pasteboard is read, because WKWebView paste events do not expose
// Chrome/Notion custom data. Call preventDefault on the paste event before awaiting this.
export async function readRichClipboard(event?: ClipboardEvent): Promise<RichClipboardData> {
  if (isNative()) {
    const result = await invoke<{ plain: string | null; html: string | null; notionJson: string | null; notionText?: string | null }>('clipboard_read_rich');
    return { plain: result.plain ?? '', html: result.html ?? '', notionJson: result.notionJson || null, notionText: result.notionText || null };
  }
  const transfer = event?.clipboardData;
  return {
    plain: transfer?.getData('text/plain') ?? '', html: transfer?.getData('text/html') ?? '',
    notionJson: transfer?.getData(NOTION_BLOCKS_TYPE) || null, notionText: transfer?.getData(NOTION_TEXT_TYPE) || null,
  };
}
