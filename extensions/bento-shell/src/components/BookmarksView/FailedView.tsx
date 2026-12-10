// The whole view while Firefox's bookmarks could not be read: the notice with Retry. Esc still
// closes the view, and the page's own right-click menu stays out of it.

import { useEffect } from 'react';
import type { BookmarksSnapshot } from '@shared/protocol';

import { LoadFailed } from './LoadFailed';
import './BookmarksView.css';

export function FailedView({
  snapshot,
  onRetry,
  onClose,
}: {
  snapshot: BookmarksSnapshot;
  onRetry: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  return (
    <div className="bento-bookmarks" onContextMenu={(event) => event.preventDefault()}>
      <LoadFailed snapshot={snapshot} onRetry={onRetry} onClose={onClose} />
    </div>
  );
}
