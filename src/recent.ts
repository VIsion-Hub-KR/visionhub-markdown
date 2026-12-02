export type RecentFile = { path: string; name: string };
export const RECENT_FILES_KEY = 'markdown:recent-files';

export function readRecentFiles(): RecentFile[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT_FILES_KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];
    const seen = new Set<string>();
    return stored.filter((file): file is RecentFile => {
      if (!file || typeof file.path !== 'string' || !file.path.startsWith('/') || !/\.(md|markdown)$/i.test(file.path) || typeof file.name !== 'string' || !file.name.trim() || seen.has(file.path)) return false;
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
