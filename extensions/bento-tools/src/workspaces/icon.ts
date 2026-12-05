// A workspace icon is one emoji, the only thing the icon picker writes. Every way into the store
// (stored workspaces, a profile import's Zen spaces, create and update) passes through
// `emojiIcon`, so any other value, such as a Zen icon path, is dropped and the workspace shows
// its initial instead.

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// How the grapheme starts: an emoji-presentation character (which covers flags and the lone
// regional indicators the picker lists), a text-default pictograph made an emoji by U+FE0F or a
// skin tone, or a keycap. A bare text-default symbol such as U+00A9 or U+2122 is not an emoji.
const EMOJI_START =
  /^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}[\u{FE0F}\p{Emoji_Modifier}]|[#*0-9]\u{FE0F}?\u{20E3})/u;
// What the rest may hold: emoji, skin tones, U+FE0F, the zero-width joiner, keycap and tag
// characters. A letter or a combining mark is not part of an emoji.
const EMOJI_PARTS = /^[\p{Emoji}\p{Emoji_Component}\p{Extended_Pictographic}]+$/u;

/** The trimmed icon when it is exactly one emoji, else undefined (no icon). */
export function emojiIcon(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const icon = value.trim();
  const [first, second] = graphemes.segment(icon);
  if (first === undefined || second !== undefined) return undefined;
  return EMOJI_START.test(icon) && EMOJI_PARTS.test(icon) ? icon : undefined;
}
