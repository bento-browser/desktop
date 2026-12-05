// A workspace icon is an emoji, the only thing the icon picker writes. Every way into the store
// (stored workspaces, a profile import's Zen spaces, create and update) passes through
// `emojiIcon`, so any other value, such as a Zen icon path, is dropped and the workspace shows
// its initial instead.

const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}️]/u;

/** The trimmed icon when it is an emoji, else undefined (no icon). */
export function emojiIcon(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const icon = value.trim();
  return icon && EMOJI.test(icon) ? icon : undefined;
}
