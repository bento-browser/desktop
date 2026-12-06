// Tags as the view draws them: a dot in the tag's hue (tagHue.ts) beside its name, never a fill.
// A tag the user acts on, the header's tag filter and the inspector's tag field, is a public Mux
// `TagGroup` in its `dot` variant with the hue as the item's `color`. A tile's or row's tags, and
// the tag rail's, are display only and drawn with a bare dot (`TagDot`) coloured by the same Mux
// hue token in BookmarksView.css: a `TagGroup` is a React Aria grid per tile, which tripled the time
// a grid of 600 tagged bookmarks took to switch to the list and back, and inside a listbox option
// its tags would need to be made inert to keep them out of the tab order and the pointer.

import { TagGroup, Text } from '@muxui/react';

import { tagHue } from './tagHue';

/** Tags a tile or row names before the rest become "+N". */
export const INLINE_TAGS = 2;

/** A tag as a `TagGroup` item: its name and its hue. */
export const tagItem = (name: string) => ({
  id: name,
  textValue: name,
  color: tagHue(name),
  label: name,
});

/** A tile's or row's tags: at most two, each a dot and a name, then "+N". */
export function InlineTags({ tags }: { tags: readonly string[] }) {
  if (tags.length === 0) return null;
  const more = tags.length - INLINE_TAGS;
  return (
    <span className="bento-bookmarks__tags">
      {tags.slice(0, INLINE_TAGS).map((name) => (
        <span key={name} className="bento-bookmarks__tag">
          <TagDot name={name} />
          <Text variant="body" size="xs" color="muted" truncate className="bento-bookmarks__tag-label">
            {name}
          </Text>
        </span>
      ))}
      {more > 0 ? (
        <Text variant="body" size="xs" color="muted" className="bento-bookmarks__tags-more">
          {`+${more}`}
        </Text>
      ) : null}
    </span>
  );
}

/** A tag's dot without a `TagGroup`: a tile's or row's tags and the tag rail. */
export function TagDot({ name }: { name: string }) {
  return <span className="bento-bookmarks__tag-dot" data-hue={tagHue(name)} aria-hidden="true" />;
}

/** The active tag filter in the header: one removable tag and the count of what it shows. */
export function TagFilter({
  name,
  count,
  onRemove,
}: {
  name: string;
  count: string;
  onRemove: () => void;
}) {
  return (
    <span className="bento-bookmarks__filter">
      <Text as="h1" variant="label" size="md" className="bento-bookmarks__sr-only">
        {`Tag: ${name}`}
      </Text>
      <TagGroup
        aria-label="Tag filter"
        variant="dot"
        items={[tagItem(name)]}
        onRemove={onRemove}
      />
      <Text variant="body" size="sm" color="muted" className="bento-bookmarks__summary">
        {count}
      </Text>
    </span>
  );
}
