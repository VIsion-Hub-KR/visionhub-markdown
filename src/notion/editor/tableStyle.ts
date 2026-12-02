import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { MIN_COLUMN_WIDTH } from '../commands/table';
import type { TableCol } from '../schema';

// Column widths and row/column colors as node decorations on every table cell (editor.css draws them).
// - A set column width fixes its cells: width = min-width = max-width, at least 35px. 부록6D D1-09
// - data-cell-color = the one color the cell shows, text ("red") or background ("blue_bg"). Precedence cell > column >
//   row > header background. D1-17 measured: column beats row and the header-row background (a column *text* color
//   too), row beats the header-column background. Cell first: inference (Notion had no path to color one cell, D1-18).
// - A separate attribute, not data-color: the DOM of a cell must not read back as the cell's own color (schema parseDOM).

export type CellStyle = { pos: number; size: number; width: number | null; color: string | null };

/** Width and shown color of every table cell that has either, keyed by the cell node's position. */
export function cellStyles(doc: PMNode): CellStyle[] {
  const out: CellStyle[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return !node.isTextblock;
    const cols = node.attrs.cols as TableCol[] | null;
    let rowPos = pos + 1;
    node.forEach(row => {
      let cellPos = rowPos + 1;
      row.forEach((cell, _offset, index) => {
        const width = cols?.[index]?.width ?? null;
        const color = (cell.attrs.color ?? cols?.[index]?.color ?? row.attrs.color ?? null) as string | null;
        if (width != null || color) out.push({ pos: cellPos, size: cell.nodeSize, width: width == null ? null : Math.max(MIN_COLUMN_WIDTH, width), color });
        cellPos += cell.nodeSize;
      });
      rowPos += row.nodeSize;
    });
    return false;
  });
  return out;
}

function decorate(doc: PMNode, previous: DecorationSet | null = null): DecorationSet {
  const styles = cellStyles(doc);
  // Typing in a cell changes no style: keep the mapped set so the view does not re-check every cell.
  if (previous) {
    const kept = new Map(previous.find().map(deco => [deco.from, deco]));
    const same = kept.size === styles.length && styles.every(style => {
      const deco = kept.get(style.pos);
      return !!deco && deco.to === style.pos + style.size && deco.spec.width === style.width && deco.spec.color === style.color;
    });
    if (same) return previous;
  }
  return DecorationSet.create(doc, styles.map(style => {
    const attrs: Record<string, string> = {};
    if (style.width != null) attrs.style = `width:${style.width}px;min-width:${style.width}px;max-width:${style.width}px`;
    if (style.color) attrs['data-cell-color'] = style.color;
    return Decoration.node(style.pos, style.pos + style.size, attrs, { width: style.width, color: style.color });
  }));
}

export const tableStyleKey = new PluginKey<DecorationSet>('notionTableStyle');

export function tableStylePlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: tableStyleKey,
    state: {
      init: (_config, state) => decorate(state.doc),
      apply: (tr, value) => (tr.docChanged ? decorate(tr.doc, value.map(tr.mapping, tr.doc)) : value),
    },
    props: { decorations: state => tableStyleKey.getState(state) },
  });
}
