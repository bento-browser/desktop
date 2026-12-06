// One plain question before an action that is large, merges things or replaces them: opening more
// bookmarks than Firefox opens without asking, renaming a tag to one that exists, or restoring a
// backup over every bookmark. It is the undo toast's
// surface at the foot of the view (no modal), with the question, a Cancel and the action. The
// action's button takes the focus once the page is not inert (a menu that asked may still be
// closing), or Cancel does for a question whose action cannot be undone (a restore), so Enter
// does not replace every bookmark. Esc and Cancel drop the question (the view's own Esc drops it too, should the focus be
// elsewhere), and a focus left on the body goes back where the view says. It enters on the toast's
// reveal role and leaves at once.

import { useEffect, useId, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button, Text } from '@muxui/react';

import { focusWhenReady, refocusIfLost } from './focusWhenReady';

export interface ConfirmRequest {
  /** Changes for every new question, so one replacing another starts fresh. */
  id: number;
  title: string;
  detail: string;
  confirmLabel: string;
  onConfirm: () => void;
  /** Where the focus goes when the question leaves it on the body (`focusReturnTarget`). */
  returnFocus?: () => HTMLElement | null;
  /** The question is about what the view shows, and goes when the view moves elsewhere. */
  dropOnNavigate?: boolean;
  /** Cancel takes the focus instead of the action. */
  focusCancel?: boolean;
}

export interface ConfirmBarProps {
  request: ConfirmRequest | null;
  onClose: () => void;
}

function Question({ request, onClose }: { request: ConfirmRequest; onClose: () => void }) {
  const titleId = useId();
  const detailId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const first = (request.focusCancel ? cancelRef : confirmRef).current;
    const stop = first ? focusWhenReady(first) : undefined;
    return () => {
      stop?.();
      // The question's own buttons are gone by now, which leaves the focus on the body; anything
      // that took it meanwhile keeps it.
      const back = request.returnFocus?.();
      if (back) refocusIfLost(back);
    };
  }, [request]);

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
      <Button ref={cancelRef} variant="ghost" size="sm" onActivate={onClose}>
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
