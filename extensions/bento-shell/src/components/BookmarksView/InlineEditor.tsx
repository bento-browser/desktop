// A one-field inline editor, used to rename a bookmark or folder in place. Enter saves, Esc
// cancels, and leaving the field saves what was typed. The parent decides what an empty or
// unchanged name means, so one rule covers both the blur and the Enter, and where the focus goes
// afterwards (back to the row after a key, nowhere after a blur).

import { useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { Input } from '@muxui/react';

import { useFocusWhenReady } from './focusWhenReady';

export interface InlineEditorProps {
  label: string;
  initial?: string;
  placeholder?: string;
  /** Select the whole initial text on focus (a rename), instead of putting the caret at the end. */
  selectAll?: boolean;
  /** The most characters the field takes (UTF-16 code units, as the stored field is capped). */
  maxLength?: number;
  /** Under the field: what Enter and Esc do. */
  hint?: ReactNode;
  className?: string;
  /** `reason` says how it was answered: Enter, or the field losing focus. */
  onCommit: (text: string, reason: 'enter' | 'blur') => void;
  onCancel: () => void;
}

export function InlineEditor({
  label,
  initial = '',
  placeholder,
  selectAll = false,
  maxLength,
  hint,
  className,
  onCommit,
  onCancel,
}: InlineEditorProps) {
  const [draft, setDraft] = useState(initial);
  const fieldRef = useRef<HTMLInputElement>(null);
  useFocusWhenReady(fieldRef);
  // Set once the editor has been answered, so the blur that follows an unmount or a key is not a second answer.
  const doneRef = useRef(false);

  const commit = (reason: 'enter' | 'blur') => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit(draft, reason);
  };
  const cancel = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCancel();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      commit('enter');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };
  const common = {
    'aria-label': label,
    className: 'bento-bookmarks__field',
    value: draft,
    placeholder,
    maxLength,
    onFocus: (event: FocusEvent<HTMLInputElement>) => {
      if (selectAll) event.currentTarget.select();
      else event.currentTarget.setSelectionRange(draft.length, draft.length);
    },
    onKeyDown,
    onBlur: () => commit('blur'),
    onClick: (event: MouseEvent) => event.stopPropagation(),
    onDoubleClick: (event: MouseEvent) => event.stopPropagation(),
  };

  return (
    <div className={`bento-bookmarks__editor ${className ?? ''}`} data-bm-no-drag>
      <Input.Input
        {...common}
        ref={fieldRef}
        onChange={(event) => setDraft(event.currentTarget.value)}
      />
      {hint ? <div className="bento-bookmarks__editor-hint">{hint}</div> : null}
    </div>
  );
}
