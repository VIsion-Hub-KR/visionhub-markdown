import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { bulletFormat, contentOf, isBlock, type BulletFormat } from '../schema';

// List markers as node decorations: numbered labels `.nb-content[data-number]`, bullet glyphs `.nb-content[data-bullet]` (editor.css).
// - Count runs over consecutive numbered siblings and restarts after any other sibling.
// - A format change inside a run keeps counting (Notion writes <ol type="i" start="3">). REA 본문 §4-3 마지막 행
// - 목록 형식 is stored only on the item whose menu set it (the run's first item). An item without its own format shows the
//   format of the first item of its run (consecutive same-type siblings at the same depth): a. b. c. / i. ii. iii. / ▪ ▪ ▪.
//   An item's own format wins (first "글자", the rest "숫자" by API: a. 2. 3., 부록6D D11). [측정 2026-12-02 메인 세션 M3]
// - Children do not inherit it: they keep the depth default (numbered 1 → a → i → 1, bullets •◦▪ in editor.css). M3, 설계 §3, REA 본문 §5-3

export type NumberFormat = '1' | 'a' | 'i';
const CYCLE: NumberFormat[] = ['1', 'a', 'i'];

export function toLetters(n: number): string {
  let out = '';
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) out = String.fromCharCode(97 + ((k - 1) % 26)) + out;
  return out;
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
export function toRoman(n: number): string {
  let out = '', rest = n;
  for (const [value, glyph] of ROMAN) while (rest >= value) { out += glyph; rest -= value; }
  return out;
}

export function numberLabel(n: number, format: NumberFormat): string {
  return `${format === 'a' ? toLetters(n) : format === 'i' ? toRoman(n) : n}.`;
}

type Item = { pos: number; size: number; label?: string; bullet?: BulletFormat };

function listItems(doc: PMNode): Item[] {
  const items: Item[] = [];
  const visit = (parent: PMNode, start: number, level: number) => {
    let count = 0, prevType = '', runFormat: string | null = null;
    parent.forEach((block, offset) => {
      if (!isBlock(block)) return;
      const pos = start + offset, content = contentOf(block), type = content.type.name;
      const own = (content.attrs.format as string | null | undefined) ?? null;
      if (type !== prevType) runFormat = own; // first item of the run. M3
      prevType = type;
      const numbered = type === 'numbered';
      count = numbered ? count + 1 : 0;
      if (numbered) items.push({ pos: pos + 1, size: content.nodeSize, label: numberLabel(count, (own ?? runFormat ?? CYCLE[level % 3]) as NumberFormat) });
      const bullet = type === 'bulleted' ? bulletFormat(own ?? runFormat) : null;
      if (bullet) items.push({ pos: pos + 1, size: content.nodeSize, bullet });
      if (block.childCount > 1) visit(block.child(1), pos + 1 + content.nodeSize + 1, numbered ? level + 1 : 0);
    });
  };
  visit(doc, 0, 0);
  return items;
}

/** Label of every numbered item, keyed by the position of its content node. */
export function numberLabels(doc: PMNode): Map<number, string> {
  return new Map(listItems(doc).filter(item => item.label).map(item => [item.pos, item.label!]));
}

/** Shown 목록 형식 of every bulleted item that has one (own or the run's first item); 기본 items are left out. */
export function bulletFormats(doc: PMNode): Map<number, BulletFormat> {
  return new Map(listItems(doc).filter(item => item.bullet).map(item => [item.pos, item.bullet!]));
}

function decorate(doc: PMNode, previous: DecorationSet | null = null): DecorationSet {
  const items = listItems(doc);
  // Typing rarely changes a marker: keep the mapped set so the view does not re-check every list item.
  if (previous) {
    const kept = new Map(previous.find().map(deco => [deco.from, deco]));
    const same = (item: Item) => { const deco = kept.get(item.pos); return !!deco && deco.spec.label === item.label && deco.spec.bullet === item.bullet && deco.to === item.pos + item.size; };
    if (kept.size === items.length && items.every(same)) return previous;
  }
  return DecorationSet.create(doc, items.map(item => Decoration.node(item.pos, item.pos + item.size,
    item.label ? { 'data-number': item.label } : { 'data-bullet': item.bullet! }, { label: item.label, bullet: item.bullet })));
}

export const numberingKey = new PluginKey<DecorationSet>('notionNumbering');

export function numberingPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: numberingKey,
    state: {
      init: (_config, state) => decorate(state.doc),
      apply: (tr, value) => (tr.docChanged ? decorate(tr.doc, value.map(tr.mapping, tr.doc)) : value),
    },
    props: { decorations: state => numberingKey.getState(state) },
  });
}
