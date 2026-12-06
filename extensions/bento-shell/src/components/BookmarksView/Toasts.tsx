// The view's toasts: a delete (and that Cmd+Z undoes it), a file action's outcome, an action that
// failed or did less than asked. A small Bento composite on Mux parts rather than Mux's Toast: the
// Mux ToastProvider pulls React Aria's toast machinery into the vendor chunk every shell document
// loads (about 7 KB gzipped on each of the 14 documents' cold starts), for a toast only this view
// shows. A toast enters on the reveal role and leaves on the dismiss role (BookmarksView.css),
// stays while the pointer or the keyboard is on it (each tracked on its own, dismissTimer.ts), and
// goes by itself after a few seconds. A toast has no Undo of its own: by the time it is pressed,
// another window or the Library may have put a different step on Firefox's shared undo stack.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconButton, Text } from '@muxui/react';
import X from 'lucide-react/dist/esm/icons/x';

import { afterMotion } from '../../motion/afterMotion';
import { BentoIcon } from '../primitives';
import { createDismissTimer, type DismissTimer } from './dismissTimer';

export interface Toast {
  id: number;
  title: string;
  /** The detail: what was deleted, or why an action failed. */
  label: string;
  /** The detail wraps instead of being cut to one line (a reason, not a title). */
  wrap?: boolean;
}

/** How long a toast stays when nothing is on it. */
export const TOAST_MS = 10_000;

function ToastItem({ toast, onRemove }: { toast: Toast; onRemove: (id: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [exiting, setExiting] = useState(false);
  const timer = useRef<DismissTimer | null>(null);

  useEffect(() => {
    const countdown = createDismissTimer(TOAST_MS, () => setExiting(true));
    timer.current = countdown;
    return () => {
      countdown.cancel();
      timer.current = null;
    };
  }, []);

  useEffect(() => {
    if (exiting) timer.current?.cancel();
  }, [exiting]);

  useLayoutEffect(() => {
    if (!exiting) return;
    const element = ref.current;
    if (!element) {
      onRemove(toast.id);
      return;
    }
    return afterMotion(element, { animations: ['bento-bookmarks-toast-out'] }, () =>
      onRemove(toast.id),
    );
  }, [exiting, onRemove, toast.id]);

  return (
    <div
      ref={ref}
      className="bento-bookmarks__toast"
      role="group"
      aria-label={toast.title}
      data-exiting={exiting ? 'true' : undefined}
      inert={exiting}
      onPointerEnter={() => timer.current?.hold('pointer')}
      onPointerLeave={() => timer.current?.release('pointer')}
      onFocus={() => timer.current?.hold('focus')}
      onBlur={(event) => {
        // Focus moving inside the toast is not leaving it.
        if (!event.currentTarget.contains(event.relatedTarget)) timer.current?.release('focus');
      }}
    >
      <div className="bento-bookmarks__toast-text">
        <Text variant="label" size="sm" truncate>
          {toast.title}
        </Text>
        <Text variant="body" size="sm" color="muted" truncate={!toast.wrap}>
          {toast.label}
        </Text>
      </div>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label="Dismiss"
        onActivate={() => setExiting(true)}
      >
        <BentoIcon icon={X} size="sm" />
      </IconButton>
    </div>
  );
}

export function Toasts({
  toasts,
  onRemove,
}: {
  toasts: readonly Toast[];
  onRemove: (id: number) => void;
}) {
  return (
    <div className="bento-bookmarks__toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onRemove={onRemove} />
      ))}
    </div>
  );
}
