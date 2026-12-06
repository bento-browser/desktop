// The inspector's fields. `CommitField` is a text field that changes nothing until it is answered
// (Enter or leaving the field): Esc puts the old text back, and a value the caller refuses goes
// back too, marked invalid with the reason until the next keystroke. `TagsField` shows a bookmark's tags as a Mux
// `TagGroup` of removable dot tags (Tags.tsx), with a field to add one and the most used tags that are still free as suggestions. The
// typed tag is added on Enter or when focus leaves the whole field, not when it moves to a
// suggestion, so choosing `design` after typing `de` adds `design` alone.

import { useEffect, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, Ref } from 'react';
import { Button, Input, TagGroup, Text, TextField } from '@muxui/react';
import type { PlacesTag } from '@shared/protocol';

import { suggestTags, withTag } from './model';
import { tagItem } from './Tags';

export interface CommitFieldProps {
  label: string;
  value: string;
  /** Called with the new text when it was answered with a change. False refuses it with
   * `errorMessage`, a string refuses it with that reason. */
  onCommit: (text: string) => boolean | string;
  disabled?: boolean;
  placeholder?: string;
  maxLength?: number;
  inputRef?: Ref<HTMLInputElement>;
  /** Shown while a text refused with false is marked. */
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
  // The reason a refused text was marked with, or null.
  const [refused, setRefused] = useState<string | null>(null);
  // A change from elsewhere (another window, the Library) replaces the text, unless it is the
  // value this field just sent.
  useEffect(() => {
    setDraft(value);
    setRefused(null);
  }, [value]);

  const answer = () => {
    if (draft === value) return;
    const answered = onCommit(draft);
    if (answered === true) return;
    setRefused(answered === false ? (errorMessage ?? '') : answered);
    setDraft(value);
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
      invalid={refused !== null}
      errorMessage={refused || undefined}
      onChange={(next) => {
        setDraft(next);
        setRefused(null);
      }}
      inputProps={{ onBlur: answer, onKeyDown }}
    />
  );
}

/** Whether a blur inside the tag field answers the typed text: only when there is some and focus
 * goes outside `field` (or nowhere). A suggestion or a tag's remove button is inside it. */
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
        {tags.length > 0 ? (
          <TagGroup
            aria-label={label}
            variant="dot"
            items={tags.map(tagItem)}
            onRemove={(removed) =>
              onChange(tags.filter((tag) => !removed.some((item) => item.id === tag)))
            }
          />
        ) : null}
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
