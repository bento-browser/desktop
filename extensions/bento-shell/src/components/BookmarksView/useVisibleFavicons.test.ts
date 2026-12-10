import { describe, expect, it } from 'vitest';

import { FAVICON_BATCH, batchesOf } from './useVisibleFavicons';

describe('favicon requests', () => {
  it('go out in batches of at most 50, in order', () => {
    const urls = Array.from({ length: 120 }, (_, i) => `https://e${i}.test/`);
    const batches = batchesOf(urls);
    expect(FAVICON_BATCH).toBe(50);
    expect(batches.map((batch) => batch.length)).toEqual([50, 50, 20]);
    expect(batches.flat()).toEqual(urls);
    expect(batchesOf([])).toEqual([]);
  });
});
