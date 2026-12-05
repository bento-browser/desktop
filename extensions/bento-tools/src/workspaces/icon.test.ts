import { describe, expect, it } from 'vitest';
import { emojiIcon } from './icon';

describe('emojiIcon', () => {
  it('keeps one emoji, as the picker writes it', () => {
    for (const icon of [
      '\u{1F600}', // grinning face
      '\u{1F44D}\u{1F3FD}', // thumbs up, skin tone
      '☝\u{1F3FD}', // text-default index finger with a skin tone
      '\u{1F469}‍\u{1F4BB}', // ZWJ sequence
      '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}', // family
      '\u{1F1E6}\u{1F1FA}', // flag
      '\u{1F1E6}', // lone regional indicator, which the picker lists
      '1️⃣', // keycap
      '❤️', // text-default heart with U+FE0F
      '©️', // copyright sign with U+FE0F
      '™️', // trade mark sign with U+FE0F
      '\u{1F610}️', // emoji-presentation face with a redundant U+FE0F
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}', // tag flag
    ]) {
      expect(emojiIcon(icon)).toBe(icon);
    }
    expect(emojiIcon(' \u{1F680} ')).toBe('\u{1F680}');
  });

  it('drops anything else', () => {
    for (const icon of [
      'chrome://browser/skin/zen-icons/selectable/airplane.svg',
      'R',
      'R️',
      '1️', // digit and U+FE0F without the keycap
      '©', // bare text-default symbols
      '™',
      '❤',
      'Work \u{1F680} stuff',
      '\u{1F680}\u{1F680}',
      '\u{1F680}'.repeat(200),
      '\u{1F600}́', // emoji and a combining mark
      '',
      '   ',
      undefined,
      42,
    ]) {
      expect(emojiIcon(icon)).toBeUndefined();
    }
  });
});
