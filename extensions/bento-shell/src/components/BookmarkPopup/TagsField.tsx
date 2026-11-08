// The Tags field of the save popover: an input, the tags as removable tokens, and the known tags
// that would complete what is typed. The rules (what adds, what removes, which suggestions) are
// in tagTokens.ts and the state in useEditFields.ts; this only draws them.

import { Button, TagGroup, TextField } from '@muxui/react';

import { tagKeyAction } from './tagTokens';

export interface TagsFieldProps {
  tags: readonly string[];
  /** The text in the input. */
  typed: string;
  suggestions: readonly string[];
  onTyped: (text: string) => void;
  /** Adds the tags in `text` and clears the input. */
  onAdd: (text: string) => void;
  onRemove: (tag: string) => void;
  onRemoveLast: () => void;
}

export function TagsField({
  tags,
  typed,
  suggestions,
  onTyped,
  onAdd,
  onRemove,
  onRemoveLast,
}: TagsFieldProps) {
  return (
    <div className="bento-bookmark-popup__tags">
      <TextField
        label="Tags"
        size="sm"
        placeholder="Add tag"
        value={typed}
        // Pasted text with commas is several tags at once.
        onChange={(value) => (value.includes(',') ? onAdd(value) : onTyped(value))}
        inputProps={{
          onKeyDown: (event) => {
            const action = tagKeyAction(
              event.key,
              typed,
              tags.length,
              event.nativeEvent.isComposing,
            );
            if (!action) return;
            event.preventDefault();
            if (action === 'add') onAdd(typed);
            else onRemoveLast();
          },
        }}
      />
      {tags.length > 0 ? (
        <TagGroup
          aria-label="Current tags"
          items={tags.map((tag) => ({ id: tag, label: tag }))}
          onRemove={(removed) => {
            for (const { id } of removed) if (id) onRemove(id);
          }}
        />
      ) : null}
      {suggestions.length > 0 ? (
        <div className="bento-bookmark-popup__suggestions">
          {suggestions.map((name) => (
            <Button
              key={name}
              variant="neutral"
              size="sm"
              className="bento-bookmark-popup__suggestion"
              aria-label={`Add tag ${name}`}
              onActivate={() => onAdd(name)}
            >
              {name}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
