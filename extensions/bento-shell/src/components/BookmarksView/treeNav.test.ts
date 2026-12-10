import { describe, expect, it } from 'vitest';

import { navKey, type NavRow } from './treeNav';

const rows: NavRow[] = [
  { id: 'toolbar', kind: 'folder', guid: 'toolbar', depth: 0, expandable: true, expanded: true },
  { id: 'bento', kind: 'folder', guid: 'bento', depth: 1, expandable: true, expanded: false },
  { id: 'climb', kind: 'folder', guid: 'climb', depth: 1, expandable: false, expanded: false },
  { id: 'tag:a', kind: 'tag', name: 'a', depth: 0 },
];

describe('keys in the folder tree and tag list', () => {
  it('move the focus with up, down, Home and End, stopping at the ends', () => {
    expect(navKey(rows, 1, 'ArrowDown')).toEqual({ type: 'focus', index: 2 });
    expect(navKey(rows, 1, 'ArrowUp')).toEqual({ type: 'focus', index: 0 });
    expect(navKey(rows, 0, 'ArrowUp')).toBeNull();
    expect(navKey(rows, 3, 'ArrowDown')).toBeNull();
    expect(navKey(rows, 2, 'Home')).toEqual({ type: 'focus', index: 0 });
    expect(navKey(rows, 0, 'End')).toEqual({ type: 'focus', index: 3 });
  });

  it('open a closed folder with Right, enter an open one, and close with Left', () => {
    expect(navKey(rows, 1, 'ArrowRight')).toEqual({ type: 'toggle', guid: 'bento', open: true });
    expect(navKey(rows, 0, 'ArrowRight')).toEqual({ type: 'focus', index: 1 });
    expect(navKey(rows, 0, 'ArrowLeft')).toEqual({ type: 'toggle', guid: 'toolbar', open: false });
  });

  it('go to the parent folder with Left on a closed one, and do nothing on a leaf or tag', () => {
    expect(navKey(rows, 1, 'ArrowLeft')).toEqual({ type: 'focus', index: 0 });
    expect(navKey(rows, 2, 'ArrowRight')).toBeNull();
    expect(navKey(rows, 3, 'ArrowLeft')).toBeNull();
    expect(navKey(rows, 0, 'x')).toBeNull();
  });

  it('choose the row with Enter or Space', () => {
    expect(navKey(rows, 3, 'Enter')).toEqual({ type: 'activate', index: 3 });
    expect(navKey(rows, 2, ' ')).toEqual({ type: 'activate', index: 2 });
  });
});
