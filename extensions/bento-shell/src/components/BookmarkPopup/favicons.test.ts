import { describe, expect, it } from 'vitest';

import { faviconBatches } from './favicons';

const urls = (count: number) => Array.from({ length: count }, (_, i) => `https://s${i}.test/`);

describe('favicon requests', () => {
  it('asks for each page once, in batches of at most 64', () => {
    const batches = faviconBatches([...urls(130), ...urls(10)], () => false);
    expect(batches.map((batch) => batch.length)).toEqual([64, 64, 2]);
    expect(batches.flat()).toEqual(urls(130));
  });

  it('leaves out the pages already known or asked for, and place: queries', () => {
    const known = new Set(['https://s1.test/']);
    expect(
      faviconBatches(
        ['https://s0.test/', 'https://s1.test/', 'place:sort=12', 'https://s2.test/'],
        (url) => known.has(url),
      ),
    ).toEqual([['https://s0.test/', 'https://s2.test/']]);
  });

  it('sends nothing when there is nothing to ask', () => {
    expect(faviconBatches([], () => false)).toEqual([]);
    expect(faviconBatches(urls(3), () => true)).toEqual([]);
  });
});
