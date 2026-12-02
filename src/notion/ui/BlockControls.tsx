import { useCallback, useEffect, useMemo, useState } from 'react';
import { BlockSelection, selectedContainers } from '../commands/selection';
import type { NotionBridge } from '../editor/bridge';
import type { NotionHooks } from '../editor/hooks';
import { blockPosFromDOM } from '../editor/nodeViews';
import { contentOf } from '../schema';
import { BlockHandle } from './BlockHandle';
import { BlockMenu, menuTargets, registerBlockMenu, type BlockMenuRequest, type MenuAnchor, type MenuEnv } from './BlockMenu';
import { BlockSelectionLayer } from './BlockSelectionLayer';
import { TableControls } from './TableControls';
import { startBlockDrag } from './drag/controller';
import { toBox, type Box } from './drag/geometry';
import { openSlashMenuAt } from './slash/plugin';

export { openBlockMenu } from './BlockMenu'; // NotionHooks.openBlockMenu (⌘/ via keymap.ts, code toolbar ⋯)

// Block-level UI in `.nb-overlay`: selection covers, the + / ⋮⋮ handle, the table controls (pills, + bars, row/column
// menu and drag, TableControls.tsx), the block menu and drag & drop.
// Mounted once by NotionEditor; ⌘/ and the code toolbar ⋯ reach the menu through `openBlockMenu` (BlockMenu.tsx).

/** Right click opens the block menu only on these (검수4 우클릭: other places get the browser menu). */
const CONTEXT_TYPES = new Set(['divider', 'equation', 'toc']);

export function BlockControls({ bridge, onEditIcon }: {
  bridge: NotionBridge | null;
  /** Icon picker for the block menu's 아이콘 편집 (W7: an anchor outside the icon button opens the 2-tab picker, H-12). */
  onEditIcon?: NotionHooks['openIconPicker'];
}) {
  const [menu, setMenu] = useState<BlockMenuRequest | null>(null);
  const [dragging, setDragging] = useState(false);
  const view = bridge?.view ?? null;

  const open = useCallback((targets: number[], anchor: MenuAnchor, select: boolean): boolean => {
    const current = bridge?.view;
    if (!current || !current.editable || !targets.length) return false;
    if (select) {
      // The block gets the blue cover while the menu is open and keeps it after (본문 §3-2 6·8).
      const selected = selectedContainers(current.state).map(ref => ref.pos);
      if (selected.length !== targets.length || selected.some((pos, i) => pos !== targets[i])) {
        current.dispatch(current.state.tr.setSelection(BlockSelection.create(current.state.doc, targets)));
      }
    }
    const final = select ? selectedContainers(current.state).map(ref => ref.pos) : targets;
    setMenu({ targets: final, anchor, doc: current.state.doc });
    return true;
  }, [bridge]);

  const close = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) bridge?.view?.focus();
  }, [bridge]);

  // ⌘/ (K-8: below the block, caret kept) and the code toolbar ⋯ (to the right of the button, 부록6D D2-06).
  useEffect(() => {
    if (!view) return;
    return registerBlockMenu(view, at => (at
      ? open([at.pos], { kind: 'button', rect: toBox(at.anchor.getBoundingClientRect()) }, true)
      : open(menuTargets(view), { kind: 'block' }, false)));
  }, [view, open]);

  // Right click on a divider, block equation, table of contents or callout icon: menu at the pointer (검수4).
  useEffect(() => {
    if (!view) return;
    const onContext = (event: MouseEvent) => {
      const target = event.target as Element;
      const block = target.closest?.('.nb-block');
      if (!block || !view.dom.contains(block) || !view.editable) return;
      const icon = target.closest('.nb-callout-icon');
      if (!icon && !(CONTEXT_TYPES.has(block.getAttribute('data-type') ?? '') && target.closest('.nb-content'))) return;
      const pos = blockPosFromDOM(block);
      if (pos == null) return;
      event.preventDefault();
      open([pos], { kind: 'point', x: event.clientX, y: event.clientY }, true);
    };
    view.dom.addEventListener('contextmenu', onContext);
    return () => view.dom.removeEventListener('contextmenu', onContext);
  }, [view, open]);

  /** ⋮⋮ on a block inside the block selection acts on the whole selection (multi-block menu and drag). */
  const targetsFor = (pos: number): number[] => {
    const selection = bridge?.view?.state.selection;
    return selection instanceof BlockSelection && selection.positions.includes(pos) ? [...selection.positions] : [pos];
  };
  const onMenu = (pos: number, handle: Box) => { open(targetsFor(pos), { kind: 'handle', rect: handle }, true); };
  const onDragStart = (pos: number, grab: { x: number; y: number }) => {
    if (!bridge) return;
    setMenu(null);
    if (startBlockDrag(bridge, targetsFor(pos), grab, () => setDragging(false))) setDragging(true);
  };
  // + : new text block below (⌥ above); the `/` menu opens only when the block had the caret or was selected (V3 B12).
  const onPlus = (pos: number, above: boolean, focused: boolean) => { if (view) openSlashMenuAt(view, pos, { above, focused }); };

  // 아이콘 편집 (H-12): the picker below the callout's icon column, also when the callout has no icon.
  const env = useMemo<MenuEnv>(() => ({
    editIcon: pos => {
      const hit = bridge?.blockAt(pos), current = bridge?.view;
      const anchor = hit?.dom.querySelector<HTMLElement>(':scope > .nb-content');
      if (hit && current && anchor) onEditIcon?.({ view: current, pos, anchor, icon: String(contentOf(hit.node).attrs.icon ?? '') });
    },
  }), [bridge, onEditIcon]);

  if (!bridge || !view) return null;
  return <>
    <BlockSelectionLayer bridge={bridge} />
    <BlockHandle bridge={bridge} frozen={!!menu || dragging} onMenu={onMenu} onDragStart={onDragStart} onPlus={onPlus} />
    <TableControls bridge={bridge} frozen={!!menu || dragging} />
    {menu && <BlockMenu bridge={bridge} request={menu} onClose={close} env={env} />}
  </>;
}
