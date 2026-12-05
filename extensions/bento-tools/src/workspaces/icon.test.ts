import { describe, expect, it } from 'vitest';
import { emojiIcon } from './icon';

describe('emojiIcon', () => {
  it('keeps what the picker writes', () => {
    for (const icon of ['😀', '👍🏽', '👩‍💻', '👨‍👩‍👧‍👦', '🇦🇺', '1️⃣', '❤️', '🏴󠁧󠁢󠁥󠁮󠁧󠁿']) {
      expect(emojiIcon(icon)).toBe(icon);
    }
    expect(emojiIcon(' 🚀 ')).toBe('🚀');
  });

  it('drops anything else', () => {
    for (const icon of [
      'chrome://browser/skin/zen-icons/selectable/airplane.svg',
      'R',
      '',
      '   ',
      undefined,
      42,
    ]) {
      expect(emojiIcon(icon)).toBeUndefined();
    }
  });
});
