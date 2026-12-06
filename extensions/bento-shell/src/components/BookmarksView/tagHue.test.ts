import { describe, expect, it } from 'vitest';

import { TAG_HUES, tagHue } from './tagHue';

describe('tagHue', () => {
  it('maps a name to a fixed hue, ignoring case', () => {
    // Pinned so a change to the hash or the hue list shows up as a recolouring of every tag.
    expect(tagHue('design')).toBe('teal');
    expect(tagHue('Design')).toBe('teal');
    expect(tagHue('docs')).toBe('sky');
    expect(tagHue('recipes')).toBe('rose');
  });

  it('only picks the hue families, never neutral, brand or a status colour', () => {
    expect(TAG_HUES).toHaveLength(17);
    for (const name of ['', 'a', 'reading', 'climbing', 'ünïcode', '😀 emoji', 'x'.repeat(100)]) {
      expect(TAG_HUES).toContain(tagHue(name));
    }
  });
});
