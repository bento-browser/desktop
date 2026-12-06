// One plain question before an action that is large, merges things or replaces them: opening more
// bookmarks than Firefox opens without asking, renaming a tag to one that exists, or restoring a
// backup over every bookmark. It is the undo toast's
// surface at the foot of the view (no modal), with the question, a Cancel and the action. The
// action's button takes the focus, Esc and Cancel drop the question, and the focus goes back to
// where it was. It enters on the toast's reveal role and leaves at once.

import { useEffect, useId, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button, Text } from '@muxui/react';

export interface ConfirmRequest {
  /** Changes for every new question, so one replacing another starts fresh. */
  id: number;
  title: string;
  detail: string;
  confirmLabel: string;
  onConfirm: () => void;
}

export interface ConfirmBarProps {
  request: ConfirmRequest | null;
  onClose: () => void;
}

function Question({ request, onClose }: { request: ConfirmRequest; onClose: () => void }) {
  const titleId = useId();
  const detailId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    confirmRef.current?.focus();
    return () => {
      // Back to where the question came from, unless the focus has moved on by itself (the
      // question's own buttons are gone by now, which leaves it on the body).
      const now = document.activeElement;
      const lost = now === null || now === document.body;
      if (lost && before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <div
      className="bento-bookmarks__toast bento-bookmarks__confirm"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={detailId}
      onKeyDown={onKeyDown}
    >
      <div className="bento-bookmarks__toast-text">
        <Text id={titleId} variant="label" size="sm">
          {request.title}
        </Text>
        <Text id={detailId} variant="body" size="sm" color="muted">
          {request.detail}
        </Text>
      </div>
      <Button variant="ghost" size="sm" onActivate={onClose}>
        Cancel
      </Button>
      <Button
        ref={confirmRef}
        variant="neutral"
        size="sm"
        onActivate={() => {
          onClose();
          request.onConfirm();
        }}
      >
        {request.confirmLabel}
      </Button>
    </div>
  );
}

export function ConfirmBar({ request, onClose }: ConfirmBarProps) {
  return (
    <div className="bento-bookmarks__confirm-layer">
      {request ? <Question key={request.id} request={request} onClose={onClose} /> : null}
    </div>
  );
}
