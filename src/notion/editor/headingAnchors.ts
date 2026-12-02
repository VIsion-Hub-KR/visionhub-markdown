import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { isBlock } from '../schema';

// Heading anchors for the app outline and `#제목` links (설계 §2 읽기 화면 = 같은 편집기, 7단계 4).
// Each heading block gets a DOM id with the slug rule of the old reader (markdown/render.ts, removed 2026-12-02; backup in 200 Work/QA/CL_legacy_editor_backup_20261202), so links written for
// the old reader keep working. Ids are view-only decorations; nothing is saved to Markdown.

/** One outline entry (same shape as the old reader's `Heading`). */
export type DocumentHeading = { id: string; text: string; level: number };
type Anchor = DocumentHeading & { from: number; to: number };

/** Slug of the old reader: lower case, letters/digits/space/_/- only, spaces → "-". */
export function headingSlug(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s+/g, '-') || 'section';
}

/**
 * Headings in document order — also toggle headings and headings inside callouts, toggles and columns — with
 * unique ids (`제목`, `제목-2`, …). Empty headings are skipped like Notion's table of contents (부록6D D7).
 */
export function headingAnchors(doc: PMNode): Anchor[] {
  const anchors: Anchor[] = [];
  const used = new Map<string, number>();
  doc.descendants((node, pos) => {
    if (!isBlock(node)) return true;
    const content = node.firstChild!;
    const text = content.type.name === 'heading' ? content.textContent.trim() : '';
    if (text) {
      const base = headingSlug(text), count = used.get(base) ?? 0;
      used.set(base, count + 1);
      anchors.push({ id: count ? `${base}-${count + 1}` : base, text, level: Number(content.attrs.level) || 1, from: pos, to: pos + node.nodeSize });
    }
    return true;
  });
  return anchors;
}

/** Puts `id` on every heading `.nb-block` and reports the heading list whenever it changes. */
export function headingAnchorsPlugin(onHeadings?: (headings: DocumentHeading[]) => void): Plugin {
  let cache: { doc: PMNode; anchors: Anchor[]; set: DecorationSet } | null = null;
  const read = (doc: PMNode) => {
    if (cache?.doc !== doc) {
      const anchors = headingAnchors(doc);
      cache = { doc, anchors, set: DecorationSet.create(doc, anchors.map(anchor => Decoration.node(anchor.from, anchor.to, { id: anchor.id }))) };
    }
    return cache;
  };
  let reported: string | null = null;
  const report = (doc: PMNode) => {
    if (!onHeadings) return;
    const headings = read(doc).anchors.map(({ id, text, level }) => ({ id, text, level }));
    const signature = JSON.stringify(headings);
    if (signature === reported) return;
    reported = signature;
    onHeadings(headings);
  };
  return new Plugin({
    key: new PluginKey('notionHeadingAnchors'),
    props: { decorations: state => read(state.doc).set },
    view: view => {
      report(view.state.doc);
      return { update: (next, previous) => { if (next.state.doc !== previous.doc) report(next.state.doc); } };
    },
  });
}
