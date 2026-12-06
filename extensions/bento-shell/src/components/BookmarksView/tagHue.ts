// A tag's colour. Places gives a tag no colour, so the view derives one from the name: a stable
// hash of the lowercased name picks one of the Mux TagGroup hue families (never neutral, brand or
// a status colour). It is display only: two tags can share a hue, and a rename changes it.

import type { TagGroupColor } from '@muxui/react';

export type TagHue = Exclude<TagGroupColor, 'neutral' | 'brand' | 'success' | 'warning' | 'error'>;

export const TAG_HUES: readonly TagHue[] = [
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'teal',
  'bluegreen',
  'cyan',
  'sky',
  'indigo',
  'violet',
  'purple',
  'fuchsia',
  'pink',
  'rose',
];

/** The hue of a tag: FNV-1a over the lowercased name's UTF-16 code units. Tags ignore case, so
 * `Design` and `design` share one. */
export function tagHue(name: string): TagHue {
  let hash = 0x811c9dc5;
  for (const char of name.toLowerCase()) {
    for (let i = 0; i < char.length; i += 1) {
      hash ^= char.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return TAG_HUES[(hash >>> 0) % TAG_HUES.length]!;
}
