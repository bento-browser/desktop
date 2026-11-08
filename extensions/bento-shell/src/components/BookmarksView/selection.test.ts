import { describe, expect, it } from 'vitest';

import {
  NO_SELECTION,
  cursorAfter,
  isNavKey,
  move,
  press,
  prune,
  selectAll,
  selectGuids,
  selectOnly,
  selectedInOrder,
  type GridPosition,
  type GridPositions,
} from './selection';

const order = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
const none = { shift: false, toggle: false };
const list = (selected: ReadonlySet<string>) => [...selected].sort();

describe('selecting with the pointer', () => {
  it('a plain press selects one node', () => {
    const next = press(selectOnly('a'), order, 'c', none);
    expect(list(next.selected)).toEqual(['c']);
    expect(next).toMatchObject({ anchor: 'c', cursor: 'c' });
  });

  it('Cmd toggles a node in and out', () => {
    const added = press(selectOnly('a'), order, 'c', { shift: false, toggle: true });
    expect(list(added.selected)).toEqual(['a', 'c']);
    const removed = press(added, order, 'a', { shift: false, toggle: true });
    expect(list(removed.selected)).toEqual(['c']);
  });

  it('Shift selects the range from the anchor, whichever way it runs', () => {
    const down = press(selectOnly('b'), order, 'e', { shift: true, toggle: false });
    expect(list(down.selected)).toEqual(['b', 'c', 'd', 'e']);
    expect(down.anchor).toBe('b');
    const up = press(down, order, 'a', { shift: true, toggle: false });
    expect(list(up.selected)).toEqual(['a', 'b']);
  });

  it('Shift with nothing selected starts at the pressed node', () => {
    const next = press(NO_SELECTION, order, 'd', { shift: true, toggle: false });
    expect(list(next.selected)).toEqual(['d']);
  });
});

describe('what stays selected', () => {
  it('drops the nodes that are gone and keeps the object when none are', () => {
    const current = selectGuids(['a', 'b', 'x']);
    expect(list(prune(current, order).selected)).toEqual(['a', 'b']);
    const same = selectGuids(['a', 'b']);
    expect(prune(same, order)).toBe(same);
  });

  it('lists the selected nodes in shown order, and selects all', () => {
    expect(selectedInOrder(selectGuids(['d', 'b']), order)).toEqual(['b', 'd']);
    expect(list(selectAll(order).selected)).toEqual([...order].sort());
  });
});

/** Tile positions for a grid laid out row by row: each row lists its GUIDs, a separator spans
 * the row alone. Tiles are 100 px wide and rows 90 px apart; a separator row is 20 px tall. */
function gridOf(rows: readonly (readonly string[])[]): GridPositions {
  const grid = new Map<string, GridPosition>();
  let top = 0;
  for (const row of rows) {
    row.forEach((guid, column) => grid.set(guid, { left: column * 100, top }));
    top += row[0]!.startsWith('sep') ? 20 : 90;
  }
  return grid;
}

describe('the arrow keys', () => {
  // a b c
  // d e f
  // g
  const grid = gridOf([['a', 'b', 'c'], ['d', 'e', 'f'], ['g']]);

  it('move a grid by row with up and down and by tile with left and right', () => {
    expect(cursorAfter(order, 'b', 'ArrowRight', grid)).toBe('c');
    expect(cursorAfter(order, 'b', 'ArrowDown', grid)).toBe('e');
    expect(cursorAfter(order, 'e', 'ArrowUp', grid)).toBe('b');
    expect(cursorAfter(order, 'f', 'ArrowDown', grid)).toBe('g');
    expect(cursorAfter(order, 'g', 'ArrowDown', grid)).toBe('g');
    expect(cursorAfter(order, 'a', 'ArrowUp', grid)).toBe('a');
    expect(cursorAfter(order, 'a', 'ArrowLeft', grid)).toBe('a');
  });

  it('go down and up through a leading separator by position', () => {
    // sep0 (the whole row)
    // a b c
    // d e
    const shown = ['sep0', 'a', 'b', 'c', 'd', 'e'];
    const tiles = gridOf([['sep0'], ['a', 'b', 'c'], ['d', 'e']]);
    expect(cursorAfter(shown, 'b', 'ArrowDown', tiles)).toBe('e');
    expect(cursorAfter(shown, 'c', 'ArrowDown', tiles)).toBe('e');
    expect(cursorAfter(shown, 'e', 'ArrowUp', tiles)).toBe('b');
    expect(cursorAfter(shown, 'c', 'ArrowUp', tiles)).toBe('sep0');
    expect(cursorAfter(shown, 'sep0', 'ArrowDown', tiles)).toBe('a');
  });

  it('cross a separator in the middle of a grid by position', () => {
    // a b c
    // d
    // sep4 (the whole row)
    // e f g
    const shown = ['a', 'b', 'c', 'd', 'sep4', 'e', 'f', 'g'];
    const tiles = gridOf([['a', 'b', 'c'], ['d'], ['sep4'], ['e', 'f', 'g']]);
    expect(cursorAfter(shown, 'c', 'ArrowDown', tiles)).toBe('d');
    expect(cursorAfter(shown, 'd', 'ArrowDown', tiles)).toBe('sep4');
    expect(cursorAfter(shown, 'sep4', 'ArrowDown', tiles)).toBe('e');
    expect(cursorAfter(shown, 'g', 'ArrowUp', tiles)).toBe('sep4');
    expect(cursorAfter(shown, 'sep4', 'ArrowUp', tiles)).toBe('d');
    expect(cursorAfter(shown, 'd', 'ArrowUp', tiles)).toBe('a');
    expect(cursorAfter(shown, 'd', 'ArrowRight', tiles)).toBe('sep4');
  });

  it('move a list one row, and ignore left and right', () => {
    expect(cursorAfter(order, 'b', 'ArrowDown', null)).toBe('c');
    expect(cursorAfter(order, 'b', 'ArrowRight', null)).toBeNull();
  });

  it('start from the first (down) or last (up) node when the cursor is nowhere', () => {
    expect(cursorAfter(order, null, 'ArrowDown', null)).toBe('a');
    expect(cursorAfter(order, null, 'ArrowUp', null)).toBe('g');
    expect(cursorAfter(order, null, 'ArrowDown', grid)).toBe('a');
    expect(cursorAfter(order, 'c', 'Home', grid)).toBe('a');
    expect(cursorAfter(order, 'c', 'End', grid)).toBe('g');
    expect(cursorAfter([], null, 'Home', grid)).toBeNull();
  });

  it('select the node moved to, or extend the range with Shift', () => {
    const from = selectOnly('b');
    expect(list(move(from, order, 'ArrowRight', grid, false).selected)).toEqual(['c']);
    const extended = move(from, order, 'ArrowDown', grid, true);
    expect(list(extended.selected)).toEqual(['b', 'c', 'd', 'e']);
    expect(extended.anchor).toBe('b');
    expect(move(from, order, 'ArrowRight', null, false)).toBe(from);
  });

  it('are told apart from other keys', () => {
    expect(isNavKey('ArrowUp')).toBe(true);
    expect(isNavKey('Enter')).toBe(false);
  });
});
