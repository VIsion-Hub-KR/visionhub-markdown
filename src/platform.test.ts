import { afterEach, describe, expect, it, vi } from 'vitest';
import { ariaShortcut, isWindows, isWindowsPath, shortcutText } from './platform';

const platform = (value: string) => vi.spyOn(navigator, 'platform', 'get').mockReturnValue(value);
afterEach(() => { vi.restoreAllMocks(); });

describe('shortcut labels', () => {
  it('keep Mac notation off Windows (macOS, Linux, jsdom)', () => {
    for (const value of ['MacIntel', 'Linux x86_64', '']) {
      platform(value);
      expect(isWindows()).toBe(false);
      for (const text of ['⌘⇧S', '⇧⌘S', '찾기 (⌘F)', '⌘⌥\\', '문서 편집 (⌘↵)', '⌘+ 확대 · ⌘− 축소 · ⌘0 원래 크기', '↵']) expect(shortcutText(text)).toBe(text);
      expect(ariaShortcut('Meta+R')).toBe('Meta+R');
    }
  });
  it('are written Ctrl, Alt, Shift then the key on Windows', () => {
    platform('Win32');
    expect(isWindows()).toBe(true);
    const cases: [string, string][] = [
      ['⌘⇧S', 'Ctrl+Shift+S'], ['⇧⌘S', 'Ctrl+Shift+S'], ['⌘⌥\\', 'Ctrl+Alt+\\'], ['⇧⌥⌘X', 'Ctrl+Alt+Shift+X'],
      ['찾기 (⌘F)', '찾기 (Ctrl+F)'], ['사이드바 (⌘\\)', '사이드바 (Ctrl+\\)'], ['⌘/', 'Ctrl+/'], ['⌘D', 'Ctrl+D'], ['⌘d', 'Ctrl+D'],
      ['⌘⇧X or ⌘⇧S', 'Ctrl+Shift+X or Ctrl+Shift+S'], ['문서 편집 (⌘↵)', '문서 편집 (Ctrl+Enter)'], ['이전 결과 (⇧Enter)', '이전 결과 (Shift+Enter)'],
      ['⌘+ 확대 · ⌘− 축소 · ⌘0 원래 크기', 'Ctrl++ 확대 · Ctrl+− 축소 · Ctrl+0 원래 크기'],
      ['⌘⌃L', 'Ctrl+L'], ['⌥⌫', 'Alt+Backspace'], ['↵', 'Enter'], ['Del', 'Del'], ['esc', 'esc'], ['복제', '복제'],
    ];
    for (const [mac, windows] of cases) expect(shortcutText(mac), mac).toBe(windows);
    expect(ariaShortcut('Meta+R')).toBe('Control+R');
    expect(ariaShortcut('Meta+Enter')).toBe('Control+Enter');
  });
});

describe('Windows paths', () => {
  it('recognizes drive and UNC paths, not POSIX, relative or URL paths', () => {
    for (const path of ['C:\\Users\\a.md', 'd:/notes/a.md', '\\\\server\\share\\a.md']) expect(isWindowsPath(path), path).toBe(true);
    for (const path of ['/Users/a.md', 'C:a.md', 'docs\\a.md', 'javascript:alert(1)', 'https://example.com/a.md', '']) expect(isWindowsPath(path), path).toBe(false);
  });
});
