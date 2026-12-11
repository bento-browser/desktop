// The popover's Tags field as pure rules: what typed text adds, what removes a token, which
// suggestions to offer, and which key does what. The field itself is TagsField.tsx.
//
// Tags belong to a URL and names ignore case ("Design" and "design" are one tag), so every
// comparison here is case-insensitive. A tag is 1 to 100 characters without a comma, and a
// bookmark holds at most 64 (BOOKMARK_LIMITS).

import { BOOKMARK_LIMITS, type PlacesTag } from '@shared/protocol';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The tags in a run of typed or pasted text: split at commas, trimmed, empty ones dropped and
 * long ones cut at the stored limit. */
export function parseTags(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim().slice(0, BOOKMARK_LIMITS.tag).trim())
    .filter(Boolean);
}

/** `current` plus the tags in `text` that it lacks, in order. The same array comes back when
 * nothing was added, so a caller can tell by identity. */
export function addTags(current: readonly string[], text: string): readonly string[] {
  const next = [...current];
  for (const tag of parseTags(text)) {
    if (next.length >= BOOKMARK_LIMITS.tags) break;
    if (!next.some((existing) => same(existing, tag))) next.push(tag);
  }
  return next.length === current.length ? current : next;
}

export function removeTag(current: readonly string[], tag: string): readonly string[] {
  const next = current.filter((existing) => !same(existing, tag));
  return next.length === current.length ? current : next;
}

export function removeLastTag(current: readonly string[]): readonly string[] {
  return current.length === 0 ? current : current.slice(0, -1);
}

/** Whether two tag lists name the same tags, whatever their order. */
export function sameTags(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tag) => b.some((other) => same(tag, other)));
}

/** How many suggestions the field offers. */
export const TAG_SUGGESTIONS = 5;

/**
 * The known tags to offer: those the bookmark lacks that start with what is typed (everything
 * while nothing is), most used first, then by name.
 */
export function tagSuggestions(
  known: readonly PlacesTag[],
  current: readonly string[],
  typed: string,
  limit = TAG_SUGGESTIONS,
): string[] {
  const prefix = typed.trim().toLowerCase();
  return known
    .filter(
      (tag) =>
        tag.name.toLowerCase().startsWith(prefix) && !current.some((have) => same(have, tag.name)),
    )
    .sort(
      (a, b) =>
        b.count - a.count || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    )
    .slice(0, limit)
    .map((tag) => tag.name);
}

export type TagKeyAction = 'add' | 'removeLast';

/**
 * What a key does in the tag input: Enter and a comma add the typed text as tags, Backspace in
 * an empty input removes the last tag. Nothing while an input method is composing text.
 */
export function tagKeyAction(
  key: string,
  typed: string,
  tagCount: number,
  composing: boolean,
): TagKeyAction | null {
  if (composing) return null;
  if (key === 'Enter' || key === ',') return 'add';
  if (key === 'Backspace' && typed === '' && tagCount > 0) return 'removeLast';
  return null;
}
