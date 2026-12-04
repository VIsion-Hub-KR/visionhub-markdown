import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const bus = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: bus.invoke }));
import { clipboardFlavors, copyRichClipboard, readRichClipboard, writePlainClipboard, writeRichClipboard } from './native';
import { NOTION_BLOCKS_TYPE, NOTION_TEXT_TYPE } from './notionJson';

// Fake copy/paste event: no real system clipboard is touched.
function clipboardEvent(initial: Record<string, string> = {}) {
  const data = { ...initial };
  const event = { preventDefault: vi.fn(), clipboardData: { setData: vi.fn((type: string, value: string) => { data[type] = value; }), getData: (type: string) => data[type] ?? '' } };
  return { event: event as unknown as ClipboardEvent, data, preventDefault: event.preventDefault };
}

const flavors = { plain: '- 글', html: '<ul><li>글</li></ul>', notionJson: '{"blocks":[]}', notionText: null };
const TEXT = '{"blockType":"text","editing":[["앞 뒤"]],"selection":{"startIndex":0,"endIndex":1},"action":"copy"}';

beforeEach(() => { vi.clearAllMocks(); bus.invoke.mockResolvedValue(undefined); });
afterEach(() => { delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; });

describe('browser fallback', () => {
  it('writes text/plain, text/html and the Notion type into the copy event', async () => {
    const { event, data, preventDefault } = clipboardEvent();
    await writeRichClipboard(flavors, event);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(data).toEqual({ 'text/plain': '- 글', 'text/html': '<ul><li>글</li></ul>', [NOTION_BLOCKS_TYPE]: '{"blocks":[]}' });
    expect(bus.invoke).not.toHaveBeenCalled();
  });
  it('a range inside one line also writes the text JSON type [측정 2026-12-02 메인 세션 M7]', async () => {
    const { event, data } = clipboardEvent();
    await writeRichClipboard({ plain: '앞', html: '앞', notionJson: null, notionText: TEXT }, event);
    expect(data).toEqual({ 'text/plain': '앞', 'text/html': '앞', [NOTION_TEXT_TYPE]: TEXT });
  });
  it('needs a copy event outside the app', async () => {
    await expect(writeRichClipboard(flavors)).rejects.toThrow('복사 이벤트');
  });
  it('reads the paste event, including Notion data from Chrome', async () => {
    const { event } = clipboardEvent({ 'text/plain': 'a', [NOTION_BLOCKS_TYPE]: '{"blocks":[]}', [NOTION_TEXT_TYPE]: TEXT });
    expect(await readRichClipboard(event)).toEqual({ plain: 'a', html: '', notionJson: '{"blocks":[]}', notionText: TEXT });
    expect(await readRichClipboard()).toEqual({ plain: '', html: '', notionJson: null, notionText: null });
  });
});

describe('app (Tauri)', () => {
  beforeEach(() => { Object.assign(window, { __TAURI_INTERNALS__: {} }); });
  it('writes all flavors natively after filling the event', async () => {
    const { event, data } = clipboardEvent();
    await writeRichClipboard({ ...flavors, notionJson: null }, event);
    expect(data['text/plain']).toBe('- 글');
    expect(bus.invoke).toHaveBeenCalledExactlyOnceWith('clipboard_write_rich', { plain: '- 글', html: '<ul><li>글</li></ul>', notionJson: '', notionText: '' });
    await writeRichClipboard(flavors);
    expect(bus.invoke).toHaveBeenLastCalledWith('clipboard_write_rich', { ...flavors, notionText: '' });
    await writeRichClipboard({ ...flavors, notionJson: null, notionText: TEXT });
    expect(bus.invoke).toHaveBeenLastCalledWith('clipboard_write_rich', { ...flavors, notionJson: '', notionText: TEXT });
  });
  it('reads the native pasteboard', async () => {
    bus.invoke.mockResolvedValue({ plain: 'x', html: null, notionJson: null, notionText: null });
    expect(await readRichClipboard(clipboardEvent({ 'text/plain': 'event' }).event)).toEqual({ plain: 'x', html: '', notionJson: null, notionText: null });
    expect(bus.invoke).toHaveBeenCalledExactlyOnceWith('clipboard_read_rich');
    bus.invoke.mockResolvedValue({ plain: '앞', html: null, notionJson: '', notionText: TEXT });
    expect(await readRichClipboard()).toEqual({ plain: '앞', html: '', notionJson: null, notionText: TEXT });
  });
});

it('builds all three flavors from one selection', () => {
  const block = { type: 'block', attrs: { id: 'a' }, content: [{ type: 'paragraph', attrs: { color: null }, content: [{ type: 'text', text: '글' }] }] };
  const result = clipboardFlavors([block]);
  expect(result.plain).toBe('글');
  expect(result.html).toBe('<p>글</p>');
  expect(result.notionText).toBeNull();
  expect(JSON.parse(result.notionJson!).blocks[0].blockSubtree.block[JSON.parse(result.notionJson!).blocks[0].blockId].value.properties).toEqual({ title: [['글']] });
});

describe('writePlainClipboard — code toolbar copy (부록6D D2-03)', () => {
  it('in the app writes plain text only through the native pasteboard', async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    await writePlainClipboard('const a = 1\nconst b = 2');
    expect(bus.invoke).toHaveBeenCalledExactlyOnceWith('clipboard_write_rich', { plain: 'const a = 1\nconst b = 2', html: '', notionJson: '', notionText: '' });
  });
  it('in a browser uses navigator.clipboard (a button click is a user gesture)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await writePlainClipboard('abc');
    expect(writeText).toHaveBeenCalledExactlyOnceWith('abc');
    expect(bus.invoke).not.toHaveBeenCalled();
  });
});

describe('copyRichClipboard — toolbar "페이지 전체 복사"', () => {
  // A browser copy command fires a fake copy event here: no real system clipboard is touched.
  const execCommand = (data: Record<string, string>, allowed = true) => vi.fn((command: string) => {
    if (!allowed || command !== 'copy') return false;
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { setData: (type: string, value: string) => { data[type] = value; } } });
    document.body.dispatchEvent(event);
    return true;
  });
  afterEach(() => { delete (document as { execCommand?: unknown }).execCommand; });

  it('in the app writes every flavor natively', async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    await copyRichClipboard(flavors);
    expect(bus.invoke).toHaveBeenCalledExactlyOnceWith('clipboard_write_rich', { ...flavors, notionText: '' });
  });
  it('in a browser runs a copy command whose event carries every flavor; no other copy handler runs', async () => {
    const data: Record<string, string> = {}, other = vi.fn(), command = execCommand(data);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: command });
    document.body.addEventListener('copy', other);
    await copyRichClipboard(flavors);
    document.body.removeEventListener('copy', other);
    expect(command).toHaveBeenCalledExactlyOnceWith('copy');
    expect(data).toEqual({ 'text/plain': '- 글', 'text/html': '<ul><li>글</li></ul>', [NOTION_BLOCKS_TYPE]: '{"blocks":[]}' });
    expect(other).not.toHaveBeenCalled();
    expect(bus.invoke).not.toHaveBeenCalled();
  });
  it('a refused copy command rejects', async () => {
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand({}, false) });
    await expect(copyRichClipboard(flavors)).rejects.toThrow('복사');
  });
});
