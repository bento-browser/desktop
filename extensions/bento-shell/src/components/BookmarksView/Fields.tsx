// The inspector's fields. `CommitField` is a text field that changes nothing until it is answered
// (Enter or leaving the field): Esc puts the old text back, and a value the caller refuses goes
// back too, marked invalid until the next keystroke. `TagsField` shows a bookmark's tags as
// tokens, with a field to add one and the most used tags that are still free as suggestions. The
// typed tag is added on Enter or when focus leaves the whole field, not when it moves to a
// suggestion, so choosing `design` after typing `de` adds `design` alone.

import { useEffect, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, Ref } from 'react';
import { Button, IconButton, Input, Text, TextField } from '@muxui/react';
import X from 'lucide-react/dist/esm/icons/x';
import type { PlacesTag } from '@shared/protocol';

import { BentoIcon } from '../primitives';
import { suggestTags, withTag } from './model';

export interface CommitFieldProps {
  label: string;
  value: string;
  /** Called with the new text when it was answered with a change. False refuses it. */
  onCommit: (text: string) => boolean;
  disabled?: boolean;
  placeholder?: string;
  maxLength?: number;
  inputRef?: Ref<HTMLInputElement>;
  /** Shown while a refused text is marked. */
  errorMessage?: string;
}

export function CommitField({
  label,
  value,
  onCommit,
  disabled,
  placeholder,
  maxLength,
  inputRef,
  errorMessage,
}: CommitFieldProps) {
  const [draft, setDraft] = useState(value);
  const [refused, setRefused] = useState(false);
  // A change from elsewhere (another window, the Library) replaces the text, unless it is the
  // value this field just sent.
  useEffect(() => {
    setDraft(value);
    setRefused(false);
  }, [value]);

  const answer = () => {
    if (draft === value) return;
    if (!onCommit(draft)) {
      setRefused(true);
      setDraft(value);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      answer();
    } else if (event.key === 'Escape' && draft !== value) {
      // The first Esc puts the text back; the next one goes on to close things.
      event.preventDefault();
      event.stopPropagation();
      setDraft(value);
    }
  };

  return (
    <TextField
      className="bento-bookmarks__inspector-field"
      size="sm"
      label={label}
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      maxLength={maxLength}
      inputRef={inputRef}
      invalid={refused}
      errorMessage={errorMessage}
      onChange={(next) => {
        setDraft(next);
        setRefused(false);
      }}
      inputProps={{ onBlur: answer, onKeyDown }}
    />
  );
}

/** Whether a blur inside the tag field answers the typed text: only when there is some and focus
 * goes outside `field` (or nowhere). A suggestion or a token's button is inside it. */
export const answersOnBlur = (
  draft: string,
  field: Pick<Node, 'contains'>,
  next: Node | null,
): boolean => draft.trim() !== '' && !field.contains(next);

export interface TagsFieldProps {
  tags: readonly string[];
  /** Every tag Firefox knows, with its count. */
  known: readonly PlacesTag[];
  /** Called with the new list of tags. */
  onChange: (tags: readonly string[]) => void;
  inputRef?: Ref<HTMLInputElement>;
  label?: string;
  placeholder?: string;
}

export function TagsField({
  tags,
  known,
  onChange,
  inputRef,
  label = 'Tags',
  placeholder = 'Add tag',
}: TagsFieldProps) {
  const [draft, setDraft] = useState('');

  const commit = (text: string) => {
    const next = withTag(tags, text);
    setDraft('');
    if (next) onChange(next);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      commit(draft);
    } else if (event.key === 'Backspace' && draft === '' && tags.length > 0) {
      onChange(tags.slice(0, -1));
    } else if (event.key === 'Escape' && draft !== '') {
      event.preventDefault();
      event.stopPropagation();
      setDraft('');
    }
  };

  const suggestions = suggestTags(known, tags, draft);

  return (
    <div
      className="bento-bookmarks__tags-field"
      onBlur={(event) => {
        if (answersOnBlur(draft, event.currentTarget, event.relatedTarget)) commit(draft);
      }}
    >
      <Text variant="body" size="xs" color="muted">
        {label}
      </Text>
      <div className="bento-bookmarks__tag-box">
        {tags.map((tag) => (
          <span key={tag} className="bento-bookmarks__token">
            <Text variant="body" size="sm">
              {tag}
            </Text>
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={`Remove tag ${tag}`}
              onActivate={() => onChange(tags.filter((entry) => entry !== tag))}
            >
              <BentoIcon icon={X} size="xs" />
            </IconButton>
          </span>
        ))}
        <Input.Input
          ref={inputRef}
          className="bento-bookmarks__tag-input"
          aria-label={label === 'Tags' ? 'Add tag' : label}
          placeholder={placeholder}
          value={draft}
          data-bm-tags-input=""
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      {suggestions.length > 0 ? (
        <div className="bento-bookmarks__suggestions">
          <Text variant="body" size="xs" color="muted">
            Suggested
          </Text>
          {suggestions.map((tag) => (
            <Button
              key={tag.name}
              variant="ghost"
              size="sm"
              // Keeps focus in the input. macOS does not focus a clicked button, so the blur would
              // name no target and answer the typed prefix before the suggestion.
              onMouseDown={(event) => event.preventDefault()}
              onActivate={() => commit(tag.name)}
            >
              {tag.name}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
