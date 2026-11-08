// The Tags field of the save popover: an input, the tags as removable tokens, and the known tags
// that would complete what is typed. The rules (what adds, what removes, which suggestions) are
// in tagTokens.ts and the state in useEditFields.ts; this only draws them.

import { Button, IconButton, Text, TextField } from '@muxui/react';
import X from 'lucide-react/dist/esm/icons/x';

import { BentoIcon } from '../primitives';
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
        // Plain tokens from parts every shell document already loads: Mux's TagGroup would add
        // its grid-list machinery to the shared chunk of every cold start for this one field.
        <div className="bento-bookmark-popup__tokens" role="list" aria-label="Current tags">
          {tags.map((tag) => (
            <span key={tag} className="bento-bookmark-popup__token" role="listitem">
              <Text variant="body" size="sm">
                {tag}
              </Text>
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={`Remove tag ${tag}`}
                onActivate={() => onRemove(tag)}
              >
                <BentoIcon icon={X} size="xs" />
              </IconButton>
            </span>
          ))}
        </div>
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
