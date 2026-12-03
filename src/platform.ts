// Shortcut labels are written in Mac notation (⌘⇧S). On Windows they are shown the way Windows apps write them (Ctrl+Shift+S).

/** Windows WebView2 (navigator.platform "Win32"). A function, so tests can stub the platform. */
export function isWindows(): boolean {
  return typeof navigator !== 'undefined' && /^Win/.test(navigator.platform);
}

/** Absolute Windows path: drive (C:\ or C:/) or UNC share (\\server\share). */
export function isWindowsPath(path: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|\\\\)/.test(path);
}

const MODIFIERS: Record<string, string> = { '⌘': 'Ctrl', '⌃': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift' };
const KEYS: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace' };
const ORDER = ['Ctrl', 'Alt', 'Shift'];

/** Mac shortcut text as shown on this platform: unchanged off Windows; on Windows ⌘⇧S → Ctrl+Shift+S, ⌘⌥\ → Ctrl+Alt+\, ⌘↵ → Ctrl+Enter. */
export function shortcutText(text: string): string {
  if (!isWindows()) return text;
  return text.replace(/([⌘⌃⌥⇧]+)([A-Z][a-z]+|\S)?/gu, (_, modifiers: string, key = '') => {
    const names = new Set([...modifiers].map(symbol => MODIFIERS[symbol]));
    return [...ORDER.filter(name => names.has(name)), KEYS[key] ?? ([...key].length === 1 ? key.toUpperCase() : key)].filter(Boolean).join('+');
  }).replace(/[↵⌫]/g, key => KEYS[key]);
}

/** aria-keyshortcuts value: Meta+R on macOS, Control+R on Windows. */
export function ariaShortcut(keys: string): string {
  return isWindows() ? keys.replace(/\bMeta\b/g, 'Control') : keys;
}
