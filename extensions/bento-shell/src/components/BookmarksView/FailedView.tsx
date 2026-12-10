// The whole view while there is nothing to edit: before tools has sent the first snapshot (the
// busy view, with only Back to browser in the header) and when Firefox's bookmarks could not be
// read (the notice with Retry). Esc still closes the view in both, and the page's own right-click
// menu stays out of them.

import { useEffect } from 'react';
import type { BookmarksSnapshot } from '@shared/protocol';

import { BackButton } from './Header';
import { LoadFailed } from './LoadFailed';
import './BookmarksView.css';

function useEscapeCloses(onClose: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
}

/** Before the first snapshot: tools may still be reading Places, at boot or just after the manager
 * was turned on. */
export function BusyView({ onClose }: { onClose: () => void }) {
  useEscapeCloses(onClose);
  return (
    <div
      className="bento-bookmarks"
      aria-busy="true"
      onContextMenu={(event) => event.preventDefault()}
    >
      <header className="bento-bookmarks__header">
        <BackButton onBack={onClose} />
      </header>
    </div>
  );
}

export function FailedView({
  snapshot,
  onRetry,
  onClose,
}: {
  snapshot: BookmarksSnapshot;
  onRetry: () => void;
  onClose: () => void;
}) {
  useEscapeCloses(onClose);
  return (
    <div className="bento-bookmarks" onContextMenu={(event) => event.preventDefault()}>
      <LoadFailed snapshot={snapshot} onRetry={onRetry} onClose={onClose} />
    </div>
  );
}
