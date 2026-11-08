// Where a dragged node lands, computed from measured boxes. Pure: the drag hook reads the boxes
// from the DOM and draws the insertion line from the result.
//
// Slots are Places' own: the position in the folder as it is before the move, counted from the
// first child. `bookmarks/move` takes that slot and Places allows for the dragged nodes leaving
// first, so a drop below the node's own place needs no correction here.

import type { PlacesNode, PlacesNodeType } from '@shared/protocol';

import type { ViewLayout } from './types';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Point {
  x: number;
  y: number;
}

/** A shown node: its position in the displayed order and its box. */
export interface NodeBox {
  guid: string;
  index: number;
  kind: PlacesNodeType;
  box: Box;
}

/** An insertion line: vertical between tiles of a grid, horizontal elsewhere. */
export type DropLine =
  | { orientation: 'vertical'; x: number; top: number; bottom: number }
  | { orientation: 'horizontal'; y: number; left: number; right: number };

export type ContentDrop =
  | { kind: 'into'; guid: string }
  | { kind: 'slot'; slot: number; line: DropLine };

export const contains = (box: Box, point: Point): boolean =>
  point.x >= box.left && point.x < box.right && point.y >= box.top && point.y < box.bottom;

const distance = (box: Box, { x, y }: Point): number => {
  const dx = x < box.left ? box.left - x : x > box.right ? x - box.right : 0;
  const dy = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0;
  return dx * dx + dy * dy;
};

/** The box the pointer is over, else the nearest one (a drop in a gap or past the last row). */
function nearest(boxes: readonly NodeBox[], point: Point): NodeBox | null {
  let best: NodeBox | null = null;
  let bestDistance = Infinity;
  for (const entry of boxes) {
    const d = contains(entry.box, point) ? 0 : distance(entry.box, point);
    if (d < bestDistance) {
      best = entry;
      bestDistance = d;
    }
  }
  return best;
}

/** The middle of a folder, where a drop goes into it rather than beside it. */
const INTO_BAND = 0.25;

/**
 * What a drop at `point` does among the shown nodes: onto the middle of a folder it goes into it;
 * anywhere else it takes a slot before or after the nearest node (by its left or right half in a
 * grid, its top or bottom half in a list and for separators). Null when nothing is shown.
 */
export function contentDrop(
  boxes: readonly NodeBox[],
  point: Point,
  layout: ViewLayout,
): ContentDrop | null {
  const target = nearest(boxes, point);
  if (!target) return null;
  const { box } = target;
  const sideways = layout === 'grid' && target.kind !== 'separator';
  const start = sideways ? box.left : box.top;
  const size = sideways ? box.right - box.left : box.bottom - box.top;
  const along = (sideways ? point.x : point.y) - start;

  const inside = contains(box, point);
  if (target.kind === 'folder' && inside && along > size * INTO_BAND && along < size * (1 - INTO_BAND)) {
    return { kind: 'into', guid: target.guid };
  }
  const after = along > size / 2;
  const slot = target.index + (after ? 1 : 0);
  const line: DropLine = sideways
    ? { orientation: 'vertical', x: after ? box.right : box.left, top: box.top, bottom: box.bottom }
    : { orientation: 'horizontal', y: after ? box.bottom : box.top, left: box.left, right: box.right };
  return { kind: 'slot', slot, line };
}

/** The `index` of `bookmarks/move` and `bookmarks/saveTabs` for a slot: null appends. */
export const indexForSlot = (slot: number, total: number): number | null =>
  slot >= total ? null : slot;

/**
 * True when moving `moving` to `slot` of `siblings` (the folder's children before the move)
 * leaves the order as it is: the moved nodes are already together at that place, in that order.
 */
export function isMoveNoop(
  siblings: readonly Pick<PlacesNode, 'guid'>[],
  moving: readonly string[],
  slot: number,
): boolean {
  const order = siblings.map((node) => node.guid);
  if (!moving.every((guid) => order.includes(guid))) return false;
  const gone = new Set(moving);
  const rest = order.filter((guid) => !gone.has(guid));
  const at = order.slice(0, slot).filter((guid) => !gone.has(guid)).length;
  const result = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  return result.every((guid, i) => guid === order[i]);
}
