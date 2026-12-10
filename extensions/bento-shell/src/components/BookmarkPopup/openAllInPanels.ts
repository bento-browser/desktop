// The toolbar menu's "Open all in panels". Tools counts the folder first, as the Bookmarks view's
// opens do (BookmarksView/openMany.ts): below Firefox's warning count the bookmarks open at once;
// at it or above, the window's confirm layer asks (the menu has closed by then) and opens them on
// a yes. Tools refuses an unconfirmed open at that count, so no route skips the question.

import { requestConfirm } from '../../bridge/useConfirm';
import { newPlacesGuid, useBookmarksStore } from '../../state/bookmarks';
import { openManyDecision, openManyQuestion } from '../BookmarksView/openMany';
import type { SendBookmarks } from './types';

/** How long the count is waited for; tools answers every `bookmarks/prepareOpen` it can run. */
const ANSWER_WAIT_MS = 30_000;

export function openAllInPanels(send: SendBookmarks, parentGuid: string, from: string): void {
  const requestId = newPlacesGuid();
  const stop = () => {
    clearTimeout(timer);
    unsubscribe();
  };
  const unsubscribe = useBookmarksStore.subscribe(({ openPrepared: prepared }) => {
    if (prepared?.requestId !== requestId) return;
    stop();
    const action = { type: 'bookmarks/openAll', parentGuid, where: 'panel' } as const;
    switch (openManyDecision(prepared)) {
      case 'open':
        send(action);
        return;
      case 'confirm': {
        const question = openManyQuestion(prepared.count, 'panel', from, prepared.capped);
        requestConfirm({
          title: question.title,
          description: question.detail,
          confirmLabel: question.confirmLabel,
          variant: 'primary',
          action: { ...action, confirmed: true },
        });
        return;
      }
      case 'none':
        return;
    }
  });
  const timer = setTimeout(stop, ANSWER_WAIT_MS);
  send({ type: 'bookmarks/prepareOpen', requestId, parentGuid });
}
