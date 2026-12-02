import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetRecentFile, readRecentFiles, rememberRecentFile, RECENT_FILES_KEY } from './recent';

beforeEach(() => localStorage.clear());
describe('recent document persistence', () => {
  it('persists only the latest ten unique paths, newest first', () => {
    for (let i = 0; i < 12; i++) rememberRecentFile({ path: `/docs/${i}.md`, name: `${i}.md` });
    expect(readRecentFiles().map(file => file.path)).toEqual(['/docs/11.md','/docs/10.md','/docs/9.md','/docs/8.md','/docs/7.md','/docs/6.md','/docs/5.md','/docs/4.md','/docs/3.md','/docs/2.md']);
    rememberRecentFile({ path: '/docs/5.md', name: '5.md' });
    expect(readRecentFiles()[0].path).toBe('/docs/5.md');
    expect(readRecentFiles()).toHaveLength(10);
    expect(readRecentFiles().filter(file => file.path === '/docs/5.md')).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(RECENT_FILES_KEY)!)).toEqual(readRecentFiles());
  });
  it('ignores corrupt or invalid stored entries', () => {
    localStorage.setItem(RECENT_FILES_KEY, '{bad'); expect(readRecentFiles()).toEqual([]);
    localStorage.setItem(RECENT_FILES_KEY, JSON.stringify([null, { path: 'javascript:alert(1)', name:'bad' }, {path:'/ok.md',name:'ok.md'}, {path:'/ok.md',name:'duplicate'}]));
    expect(readRecentFiles()).toEqual([{path:'/ok.md',name:'ok.md'}]);
  });
  it('reads the latest stored list before another window adds a file', () => {
    rememberRecentFile({ path:'/first.md',name:'first.md' });
    rememberRecentFile({ path:'/second.md',name:'second.md' });
    rememberRecentFile({ path:'/third.md',name:'third.md' });
    expect(readRecentFiles().map(file => file.path)).toEqual(['/third.md','/second.md','/first.md']);
  });
  it('does not block opening a document if preferences cannot be saved', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    try { expect(() => rememberRecentFile({ path:'/first.md',name:'first.md' })).not.toThrow(); } finally { spy.mockRestore(); }
  });
  it('forgets one entry from the list and storage without touching the others', () => {
    rememberRecentFile({ path:'/first.md',name:'first.md' });
    rememberRecentFile({ path:'/second.md',name:'second.md' });
    rememberRecentFile({ path:'/third.md',name:'third.md' });
    expect(forgetRecentFile('/second.md').map(file => file.path)).toEqual(['/third.md','/first.md']);
    expect(readRecentFiles().map(file => file.path)).toEqual(['/third.md','/first.md']);
    expect(forgetRecentFile('/missing.md').map(file => file.path)).toEqual(['/third.md','/first.md']);
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    try { expect(forgetRecentFile('/first.md').map(file => file.path)).toEqual(['/third.md']); } finally { spy.mockRestore(); }
  });
});
