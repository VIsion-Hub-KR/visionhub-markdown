// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { parseNotionMarkdown, serializeNotionMarkdown } from '.';
import { outline } from './outline';

// Real-document robustness check, READ-ONLY. Skipped unless NB_CORPUS names a folder (CI stays fast):
//   NB_CORPUS=<folder> npx vitest run src/notion/markdown/corpus.test.ts
// Every .md/.markdown file (not under node_modules, target, dist, .git) must survive two saves:
//   (a) unstable        serialize(parse(serialize(parse(src)))) === serialize(parse(src))
//   (b) text-loss       parse(src) and parse(s1) have the same visible text (text, line breaks, raw sources)
//   (c) structure-loss  … the same block outline (type, depth, attrs, table shape; ids ignored)
//   (d) exception       parse/serialize throw, or a parsed doc breaks the schema
//   (e) format-loss     … the same marks and links (outline.ts), when (b)–(c) pass
// Cloud-only files (macOS SF_DATALESS) are skipped without reading, files that cannot be read in 2 s too.
// Output: counts, relative paths and failure kinds only — never file contents (documents may be private).

const ROOT = process.env.NB_CORPUS;
const SKIP_DIRS = new Set(['node_modules', 'target', 'dist', '.git']);
const SF_DATALESS = 0x40000000;
type Kind = 'unstable' | 'text-loss' | 'structure-loss' | 'exception' | 'format-loss';

function markdownFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) markdownFiles(path, out); }
    else if (entry.isFile() && /\.(?:md|markdown)$/i.test(entry.name)) out.push(path);
  }
  return out;
}

/** Files not to read: data not on this Mac (reading would start a download), or flags unknown. macOS only. */
function notLocal(files: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const flagsOf = (chunk: string[]) => {
    const result = spawnSync('/usr/bin/stat', ['-f', '%Xf', ...chunk], { encoding: 'utf8', timeout: 10_000 });
    const flags = result.status === 0 ? result.stdout.trim().split('\n') : [];
    return flags.length === chunk.length ? flags.map(flag => Number.parseInt(flag, 16)) : null;
  };
  if (process.platform !== 'darwin') return out;
  for (let i = 0; i < files.length; i += 200) {
    const chunk = files.slice(i, i + 200);
    const flags = flagsOf(chunk) ?? chunk.map(file => flagsOf([file])?.[0] ?? NaN); // one bad name fails the batch
    chunk.forEach((file, k) => {
      if (Number.isNaN(flags[k])) out.set(file, 'no-stat');
      else if (flags[k] & SF_DATALESS) out.set(file, 'cloud-only');
    });
  }
  return out;
}

function read(file: string): string | 'unreadable' | 'not-utf8' {
  const result = spawnSync('/bin/cat', [file], { timeout: 2000, maxBuffer: 256 << 20 });
  if (result.error || result.status !== 0) return 'unreadable';
  try { return new TextDecoder('utf-8', { fatal: true }).decode(result.stdout); } catch { return 'not-utf8'; }
}

function visibleText(doc: PMNode): string {
  let out = '';
  doc.descendants(node => {
    if (node.isText) out += node.text;
    else if (node.type.name === 'hard_break') out += '\n';
    else if (node.type.name === 'raw' || node.type.name === 'raw_inline') out += node.attrs.source;
    else if (node.type.name === 'equation_inline') out += node.attrs.tex;
    else if (node.type.name === 'image') out += node.attrs.caption + node.attrs.src;
  });
  return out;
}

function structure(doc: PMNode): string {
  const lines: string[] = [];
  const walk = (parent: PMNode, depth: number) => parent.forEach(block => {
    const content = block.firstChild!;
    const attrs = { ...content.attrs };
    delete attrs.source;
    let line = `${depth} ${content.type.name} ${JSON.stringify(attrs)}`;
    if (content.type.name === 'table') content.forEach(row => {
      const cells: string[] = [];
      row.forEach(cell => cells.push(cell.attrs.color ?? '-'));
      line += ` [${cells.join(',')}]`;
    });
    lines.push(line);
    if (block.childCount > 1) walk(block.child(1), depth + 1);
  });
  walk(doc, 0);
  return lines.join('\n');
}

function checkRoundTrip(src: string): Kind[] {
  let d0: PMNode, d1: PMNode, s1: string, s2: string;
  try {
    d0 = parseNotionMarkdown(src); d0.check();
    s1 = serializeNotionMarkdown(d0);
    d1 = parseNotionMarkdown(s1); d1.check();
    s2 = serializeNotionMarkdown(d1);
  } catch { return ['exception']; }
  const kinds: Kind[] = [];
  if (s1 !== s2) kinds.push('unstable');
  if (visibleText(d0) !== visibleText(d1)) kinds.push('text-loss');
  if (structure(d0) !== structure(d1)) kinds.push('structure-loss');
  if (!kinds.length && outline(d0) !== outline(d1)) kinds.push('format-loss');
  return kinds;
}

describe.skipIf(!ROOT)('실제 문서 모음 왕복 (NB_CORPUS, 읽기 전용)', () => {
  it('모든 .md 파일을 두 번 저장해도 같고, 글·구조·서식을 잃지 않는다', () => {
    const root = ROOT!;
    const files = markdownFiles(root).sort();
    const remote = notLocal(files);
    const skipped = new Map<string, Map<string, number>>(), failures: string[] = []; // reason → folder → files
    const skip = (rel: string, reason: string) => {
      const folders = skipped.get(reason) ?? new Map<string, number>();
      folders.set(dirname(rel), (folders.get(dirname(rel)) ?? 0) + 1);
      skipped.set(reason, folders);
    };
    const failed: Record<Kind, number> = { unstable: 0, 'text-loss': 0, 'structure-loss': 0, exception: 0, 'format-loss': 0 };
    let checked = 0, slowest = { ms: 0, file: '' };
    const started = Date.now();
    for (const file of files) {
      const rel = relative(root, file);
      if (remote.has(file)) { skip(rel, remote.get(file)!); continue; }
      const src = read(file);
      if (src === 'unreadable' || src === 'not-utf8') { skip(rel, src); continue; }
      const t = Date.now();
      const kinds = checkRoundTrip(src);
      if (Date.now() - t > slowest.ms) slowest = { ms: Date.now() - t, file: rel };
      checked++;
      for (const kind of kinds) failed[kind]++;
      if (kinds.length) failures.push(`${rel}: ${kinds.join(', ')}`);
    }
    const pass = (kind: Kind) => `${checked - failed[kind]}/${checked}`;
    const skipLines = [...skipped].flatMap(([reason, folders]) => [
      `skipped ${reason}: ${[...folders.values()].reduce((a, b) => a + b, 0)} files in ${folders.size} folders`,
      ...[...folders].map(([folder, count]) => `  ${folder}/ (${count})`),
    ]);
    console.log([
      `files ${files.length}, checked ${checked}, skipped ${files.length - checked}, passing all ${checked - failures.length}`,
      `(a) stable ${pass('unstable')}  (b) text ${pass('text-loss')}  (c) structure ${pass('structure-loss')}  (d) no exception ${pass('exception')}  (e) format ${pass('format-loss')}`,
      `time ${Date.now() - started} ms, slowest ${slowest.ms} ms (${slowest.file})`,
      ...skipLines,
      ...(failures.length ? ['failures:', ...failures.map(line => '  ' + line)] : []),
    ].join('\n'));
    expect(failures).toEqual([]);
  }, 1_800_000);
});
