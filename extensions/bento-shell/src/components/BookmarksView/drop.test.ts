import { describe, expect, it } from 'vitest';

import { contentDrop, indexForSlot, isMoveNoop, type Box, type NodeBox } from './drop';

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

/** Three tiles in a row: bookmark, folder, bookmark. */
const row: NodeBox[] = [
  { guid: 'a', index: 0, kind: 'bookmark', box: box(0, 0, 100, 80) },
  { guid: 'b', index: 1, kind: 'folder', box: box(100, 0, 100, 80) },
  { guid: 'c', index: 2, kind: 'bookmark', box: box(200, 0, 100, 80) },
];

describe('a drop among the tiles of a grid', () => {
  it('takes the slot before or after a tile by its left or right half', () => {
    expect(contentDrop(row, { x: 20, y: 40 }, 'grid')).toMatchObject({ kind: 'slot', slot: 0 });
    expect(contentDrop(row, { x: 80, y: 40 }, 'grid')).toMatchObject({ kind: 'slot', slot: 1 });
    expect(contentDrop(row, { x: 280, y: 40 }, 'grid')).toMatchObject({ kind: 'slot', slot: 3 });
  });

  it('draws a vertical line on the tile edge it lands at', () => {
    expect(contentDrop(row, { x: 80, y: 40 }, 'grid')).toMatchObject({
      line: { orientation: 'vertical', x: 100, top: 0, bottom: 80 },
    });
  });

  it('goes into a folder when dropped on its middle, beside it on its edges', () => {
    expect(contentDrop(row, { x: 150, y: 40 }, 'grid')).toEqual({ kind: 'into', guid: 'b' });
    expect(contentDrop(row, { x: 110, y: 40 }, 'grid')).toMatchObject({ kind: 'slot', slot: 1 });
    expect(contentDrop(row, { x: 190, y: 40 }, 'grid')).toMatchObject({ kind: 'slot', slot: 2 });
  });

  it('uses the nearest tile for a drop in a gap or past the end', () => {
    expect(contentDrop(row, { x: 340, y: 300 }, 'grid')).toMatchObject({ kind: 'slot', slot: 3 });
    expect(contentDrop([], { x: 10, y: 10 }, 'grid')).toBeNull();
  });
});

describe('a drop among the rows of a list', () => {
  const list: NodeBox[] = [
    { guid: 'a', index: 0, kind: 'bookmark', box: box(0, 0, 400, 28) },
    { guid: 'f', index: 1, kind: 'folder', box: box(0, 28, 400, 28) },
    { guid: 's', index: 2, kind: 'separator', box: box(0, 56, 400, 12) },
  ];

  it('takes the slot by the top or bottom half and draws a horizontal line', () => {
    expect(contentDrop(list, { x: 50, y: 5 }, 'list')).toMatchObject({
      kind: 'slot',
      slot: 0,
      line: { orientation: 'horizontal', y: 0 },
    });
    expect(contentDrop(list, { x: 50, y: 25 }, 'list')).toMatchObject({ kind: 'slot', slot: 1 });
  });

  it('goes into a folder row only on its middle band', () => {
    expect(contentDrop(list, { x: 50, y: 42 }, 'list')).toEqual({ kind: 'into', guid: 'f' });
    expect(contentDrop(list, { x: 50, y: 30 }, 'list')).toMatchObject({ kind: 'slot', slot: 1 });
  });

  it('orders a separator by rows even in a grid', () => {
    const sep: NodeBox[] = [{ guid: 's', index: 0, kind: 'separator', box: box(0, 0, 400, 12) }];
    expect(contentDrop(sep, { x: 300, y: 10 }, 'grid')).toMatchObject({
      slot: 1,
      line: { orientation: 'horizontal' },
    });
  });
});

describe('the index of a slot', () => {
  it('appends (null) from the slot after the last node', () => {
    expect(indexForSlot(0, 3)).toBe(0);
    expect(indexForSlot(2, 3)).toBe(2);
    expect(indexForSlot(3, 3)).toBeNull();
  });
});

describe('a move that changes nothing', () => {
  const siblings = ['a', 'b', 'c', 'd'].map((guid) => ({ guid }));

  it('is a drop beside the node itself', () => {
    expect(isMoveNoop(siblings, ['b'], 1)).toBe(true);
    expect(isMoveNoop(siblings, ['b'], 2)).toBe(true);
    expect(isMoveNoop(siblings, ['d'], 4)).toBe(true);
  });

  it('is a drop of nodes already together, in their order, at their own place', () => {
    expect(isMoveNoop(siblings, ['b', 'c'], 1)).toBe(true);
    expect(isMoveNoop(siblings, ['b', 'c'], 3)).toBe(true);
    expect(isMoveNoop(siblings, ['c', 'b'], 1)).toBe(false);
  });

  it('is a change anywhere else, and for a node from another folder', () => {
    expect(isMoveNoop(siblings, ['b'], 0)).toBe(false);
    expect(isMoveNoop(siblings, ['b'], 4)).toBe(false);
    expect(isMoveNoop(siblings, ['z'], 1)).toBe(false);
  });
});
