import { beforeEach, describe, expect, it } from 'vitest';

import { captureForRestore, deletedToast, restoreAction, restoredTops } from './undo';
import { ROOTS, byTitle, sampleMirror } from './testData';
import type { BookmarksMirror } from './types';

let mirror: BookmarksMirror;
beforeEach(() => {
  mirror = sampleMirror();
});

describe('capturing what a delete takes', () => {
  it('copies a folder with everything below it, each parent before its children', () => {
    const bento = byTitle('Bento');
    const captured = captureForRestore(mirror, [bento.guid]);
    expect(captured.map((node) => node.title)).toEqual([
      'Bento',
      'Bento Browser',
      'Mux UI on GitHub',
      'Design',
      'Refero',
      'Paper',
      'Motion',
      'Firefox Source Docs',
    ]);
    const seen = new Set<string>();
    for (const node of captured) {
      if (node.guid !== bento.guid) expect(seen.has(node.parentGuid!)).toBe(true);
      seen.add(node.guid);
    }
  });

  it('keeps tags, keywords, dates and indexes, which is what restore puts back', () => {
    const [mdn] = captureForRestore(mirror, [byTitle('MDN Web Docs').guid]);
    expect(mdn).toMatchObject({ keyword: 'mdn', tags: ['docs'], index: 4, parentGuid: ROOTS.toolbar });
    expect(mdn!.dateAdded).toBeGreaterThan(0);
  });

  it('leaves a node to its folder when both are deleted, and skips unknown GUIDs', () => {
    const captured = captureForRestore(mirror, [
      byTitle('Design').guid,
      byTitle('Bento').guid,
      'unknown_____',
    ]);
    expect(captured.filter((node) => node.title === 'Design')).toHaveLength(1);
    expect(restoredTops(captured)).toEqual([byTitle('Bento').guid]);
  });

  it('refuses to restore nothing, or more than restore takes', () => {
    expect(restoreAction([])).toBeNull();
    const [mdn] = captureForRestore(mirror, [byTitle('MDN Web Docs').guid]);
    expect(restoreAction([mdn!])).toEqual({ type: 'bookmarks/restore', nodes: [mdn] });
    expect(restoreAction(Array.from({ length: 2001 }, () => mdn!))).toBeNull();
  });
});

describe('the toast', () => {
  it('counts the nodes deleted and names the first', () => {
    const one = captureForRestore(mirror, [byTitle('MDN Web Docs').guid]);
    expect(deletedToast(one)).toEqual({ title: 'Deleted 1', label: 'MDN Web Docs' });
    const two = captureForRestore(mirror, [byTitle('Hacker News').guid, byTitle('Bento').guid]);
    expect(deletedToast(two)).toMatchObject({ title: 'Deleted 2' });
    expect(deletedToast(two).label).toMatch(/ and 1 other$/);
  });
});
