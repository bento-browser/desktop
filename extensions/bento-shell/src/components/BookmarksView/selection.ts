// Selection in the content area: click, Shift range, Cmd toggle and the arrow keys. Pure: it
// works on the shown order (a list of GUIDs), so it is the same for tiles and rows; Up and Down
// in a grid also read where each tile sits.

export interface Selection {
  selected: ReadonlySet<string>;
  /** Where a Shift range starts. */
  anchor: string | null;
  /** The node the keyboard is on (the container's active descendant). */
  cursor: string | null;
}

export const NO_SELECTION: Selection = { selected: new Set(), anchor: null, cursor: null };

export const selectOnly = (guid: string): Selection => ({
  selected: new Set([guid]),
  anchor: guid,
  cursor: guid,
});

/** The nodes between two GUIDs of `order`, both included. */
function range(order: readonly string[], from: string | null, to: string): Set<string> {
  const end = order.indexOf(to);
  const start = from === null ? end : order.indexOf(from);
  if (end === -1) return new Set();
  const [low, high] = start === -1 ? [end, end] : [Math.min(start, end), Math.max(start, end)];
  return new Set(order.slice(low, high + 1));
}

export interface PressModifiers {
  shift: boolean;
  /** Cmd on macOS, Ctrl elsewhere. */
  toggle: boolean;
}

/** The selection after a press on `guid`. */
export function press(
  current: Selection,
  order: readonly string[],
  guid: string,
  { shift, toggle }: PressModifiers,
): Selection {
  if (shift) {
    return { selected: range(order, current.anchor ?? current.cursor, guid), anchor: current.anchor ?? guid, cursor: guid };
  }
  if (toggle) {
    const selected = new Set(current.selected);
    if (!selected.delete(guid)) selected.add(guid);
    return { selected, anchor: guid, cursor: guid };
  }
  return selectOnly(guid);
}

/** These GUIDs selected, the cursor on the last. */
export const selectGuids = (guids: readonly string[]): Selection =>
  guids.length === 0
    ? NO_SELECTION
    : { selected: new Set(guids), anchor: guids[0]!, cursor: guids[guids.length - 1]! };

export const selectAll = (order: readonly string[]): Selection => ({
  selected: new Set(order),
  anchor: order[0] ?? null,
  cursor: order[order.length - 1] ?? null,
});

/** The selection without the nodes that are gone. Same object when nothing changed. */
export function prune(current: Selection, order: readonly string[]): Selection {
  const present = new Set(order);
  const selected = [...current.selected].filter((guid) => present.has(guid));
  const cursor = current.cursor !== null && present.has(current.cursor) ? current.cursor : null;
  if (selected.length === current.selected.size && cursor === current.cursor) return current;
  const anchor = current.anchor !== null && present.has(current.anchor) ? current.anchor : cursor;
  return { selected: new Set(selected), anchor, cursor };
}

/** The shown nodes that are selected, in shown order. */
export const selectedInOrder = (current: Selection, order: readonly string[]): string[] =>
  order.filter((guid) => current.selected.has(guid));

export type NavKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End';

const NAV_KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
]);

export const isNavKey = (key: string): key is NavKey => NAV_KEYS.has(key);

/** Where a tile sits in the grid: its offsetLeft and offsetTop. */
export interface GridPosition {
  left: number;
  top: number;
}

/** The position of each shown node of a grid, by GUID. */
export type GridPositions = ReadonlyMap<string, GridPosition>;

/** The node in the nearest row below (1) or above (-1) `from`, nearest to it across; null when
 * there is no such row. A tie goes to the first in shown order. */
function rowNeighbour(
  order: readonly string[],
  grid: GridPositions,
  from: GridPosition,
  direction: 1 | -1,
): string | null {
  let best: { guid: string; gap: number; across: number } | null = null;
  for (const guid of order) {
    const at = grid.get(guid);
    if (!at) continue;
    const gap = (at.top - from.top) * direction;
    if (gap <= 0) continue;
    const across = Math.abs(at.left - from.left);
    if (!best || gap < best.gap || (gap === best.gap && across < best.across)) {
      best = { guid, gap, across };
    }
  }
  return best?.guid ?? null;
}

/** Where an arrow key takes the cursor. In a grid (`grid` holds the tiles' positions) Up and Down
 * go to the nearest row by position, not by a column count, because a separator takes a whole row
 * and leaves the rows around it short; Left and Right step through the shown order. A list (`grid`
 * null) steps with Up and Down and ignores Left and Right. Null when the key does nothing here. */
export function cursorAfter(
  order: readonly string[],
  cursor: string | null,
  key: NavKey,
  grid: GridPositions | null,
): string | null {
  if (order.length === 0) return null;
  const from = cursor === null ? undefined : grid?.get(cursor);
  if (grid && from && (key === 'ArrowDown' || key === 'ArrowUp')) {
    return rowNeighbour(order, grid, from, key === 'ArrowDown' ? 1 : -1) ?? cursor;
  }
  const last = order.length - 1;
  const at = cursor === null ? -1 : order.indexOf(cursor);
  let next: number;
  switch (key) {
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = last;
      break;
    case 'ArrowDown':
      next = at === -1 ? 0 : at + 1;
      break;
    case 'ArrowUp':
      next = at === -1 ? last : at - 1;
      break;
    case 'ArrowRight':
      if (!grid) return null;
      next = at === -1 ? 0 : at + 1;
      break;
    case 'ArrowLeft':
      if (!grid) return null;
      next = at === -1 ? last : at - 1;
      break;
  }
  return order[Math.min(Math.max(next, 0), last)] ?? null;
}

/** The selection after an arrow key: Shift extends the range from the anchor, otherwise the
 * cursor's node alone is selected. */
export function move(
  current: Selection,
  order: readonly string[],
  key: NavKey,
  grid: GridPositions | null,
  shift: boolean,
): Selection {
  const target = cursorAfter(order, current.cursor, key, grid);
  if (target === null) return current;
  if (!shift) return selectOnly(target);
  const anchor = current.anchor ?? target;
  return { selected: range(order, anchor, target), anchor, cursor: target };
}
