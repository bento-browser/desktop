import { describe, expect, it } from 'vitest';

import { shouldRequestBookmarksSnapshot } from './useBookmarkManager';

describe('shouldRequestBookmarksSnapshot', () => {
  it('asks only once the bus has answered and while the manager is on', () => {
    expect(shouldRequestBookmarksSnapshot(true, false)).toBe(false);
    expect(shouldRequestBookmarksSnapshot(false, true)).toBe(false);
    expect(shouldRequestBookmarksSnapshot(true, true)).toBe(true);
  });

  it('asks when the manager is turned on in a ready document', () => {
    const asks = [false, true].map((on) => shouldRequestBookmarksSnapshot(true, on));
    expect(asks).toEqual([false, true]);
  });
});
