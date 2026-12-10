// "Review duplicate tabs" opens the duplicates view in this window's sidebar, which the Bookmarks
// view covers (the command palette opens above the view). While the view is shown, this document
// closes it through its own BENTO_CLOSE_BOOKMARKS title (chrome hears that close only from the
// view's frame), so the user sees the review.

import { subscribeToDuplicatesReview } from '../bridge/duplicatesReview';
import { listenForVisibility } from './visibility';

/** Calls `close` for each duplicates review asked for in this window while chrome shows the view.
 * Returns the unsubscribe. */
export function closeForDuplicatesReview(source: EventTarget, close: () => void): () => void {
  let shown = false;
  const stopVisibility = listenForVisibility(source, {
    onShow: () => {
      shown = true;
    },
    onHide: () => {
      shown = false;
    },
  });
  const stopReview = subscribeToDuplicatesReview(() => {
    if (shown) close();
  });
  return () => {
    stopVisibility();
    stopReview();
  };
}
