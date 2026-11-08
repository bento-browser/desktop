import { describe, expect, it } from 'vitest';

import {
  NO_SELECTION,
  cursorAfter,
  gridColumns,
  isNavKey,
  move,
  press,
  prune,
  selectAll,
  selectGuids,
  selectOnly,
  selectedInOrder,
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

describe('the arrow keys', () => {
  it('count the first row of a grid from the tops of its tiles', () => {
    expect(gridColumns([0, 0, 0, 90, 90])).toBe(3);
    expect(gridColumns([0, 0])).toBe(2);
    expect(gridColumns([])).toBe(1);
  });

  it('move a grid by row with up and down and by tile with left and right', () => {
    expect(cursorAfter(order, 'b', 'ArrowRight', 'grid', 3)).toBe('c');
    expect(cursorAfter(order, 'b', 'ArrowDown', 'grid', 3)).toBe('e');
    expect(cursorAfter(order, 'e', 'ArrowUp', 'grid', 3)).toBe('b');
    expect(cursorAfter(order, 'g', 'ArrowDown', 'grid', 3)).toBe('g');
    expect(cursorAfter(order, 'a', 'ArrowLeft', 'grid', 3)).toBe('a');
  });

  it('move a list one row, and ignore left and right', () => {
    expect(cursorAfter(order, 'b', 'ArrowDown', 'list', 3)).toBe('c');
    expect(cursorAfter(order, 'b', 'ArrowRight', 'list', 3)).toBeNull();
  });

  it('start from the first (down) or last (up) node when the cursor is nowhere', () => {
    expect(cursorAfter(order, null, 'ArrowDown', 'list', 1)).toBe('a');
    expect(cursorAfter(order, null, 'ArrowUp', 'list', 1)).toBe('g');
    expect(cursorAfter(order, 'c', 'Home', 'grid', 3)).toBe('a');
    expect(cursorAfter(order, 'c', 'End', 'grid', 3)).toBe('g');
    expect(cursorAfter([], null, 'Home', 'grid', 3)).toBeNull();
  });

  it('select the node moved to, or extend the range with Shift', () => {
    const from = selectOnly('b');
    expect(list(move(from, order, 'ArrowRight', 'grid', 3, false).selected)).toEqual(['c']);
    const extended = move(from, order, 'ArrowDown', 'grid', 3, true);
    expect(list(extended.selected)).toEqual(['b', 'c', 'd', 'e']);
    expect(extended.anchor).toBe('b');
    expect(move(from, order, 'ArrowRight', 'list', 1, false)).toBe(from);
  });

  it('are told apart from other keys', () => {
    expect(isNavKey('ArrowUp')).toBe(true);
    expect(isNavKey('Enter')).toBe(false);
  });
});
