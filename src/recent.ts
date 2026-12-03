import { isWindowsPath } from './platform';

export type RecentFile = { path: string; name: string };
export const RECENT_FILES_KEY = 'markdown:recent-files';

export function readRecentFiles(): RecentFile[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT_FILES_KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];
    const seen = new Set<string>();
    return stored.filter((file): file is RecentFile => {
      if (!file || typeof file.path !== 'string' || !(file.path.startsWith('/') || isWindowsPath(file.path)) || !/\.(md|markdown)$/i.test(file.path) || typeof file.name !== 'string' || !file.name.trim() || seen.has(file.path)) return false;
      seen.add(file.path); return true;
    }).slice(0, 10).map(({ path, name }) => ({ path, name }));
  } catch { return []; }
}

export function rememberRecentFile(file: RecentFile): RecentFile[] {
  const files = [file, ...readRecentFiles().filter(item => item.path !== file.path)].slice(0, 10);
  try { localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(files)); } catch { /* Optional history must never prevent document access. */ }
  return files;
}

// Removes the entry from history only; the file itself is untouched.
export function forgetRecentFile(path: string): RecentFile[] {
  const files = readRecentFiles().filter(item => item.path !== path);
  try { localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(files)); } catch { /* Optional history must never prevent document access. */ }
  return files;
}

// Windows paths keep their own separator in labels: \ (or / when written C:/…); a bare drive shows as C:\.
const windowsSeparator = (path: string) => path.startsWith('\\\\') ? '\\' : path[2];
const windowsRoot = (folder: string, path: string) => /^[A-Za-z]:$/.test(folder) ? folder + windowsSeparator(path) : folder;

/** Parent folder, e.g. /Users/me/a.md → /Users/me, C:\Users\me\a.md → C:\Users\me, C:\a.md → C:\. */
export function parentFolder(path: string): string {
  if (!isWindowsPath(path)) return path.slice(0, path.lastIndexOf('/')) || '/';
  return windowsRoot(path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))), path);
}

/** Last two parent folders, e.g. /Users/me/Documents/영상/a.md → Documents/영상, C:\Users\me\Documents\영상\a.md → Documents\영상. */
export function folderLabel(path: string): string {
  if (!isWindowsPath(path)) return path.split('/').slice(0, -1).filter(Boolean).slice(-2).join('/') || '/';
  return windowsRoot(path.split(/[\\/]/).slice(0, -1).filter(Boolean).slice(-2).join(windowsSeparator(path)), path);
}
