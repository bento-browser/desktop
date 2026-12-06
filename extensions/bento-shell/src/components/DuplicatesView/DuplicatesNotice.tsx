// The notice after the duplicates view closed tabs: "Closed N duplicate tabs" with Undo, as a
// card in SidebarCards. It appears when tools reports the close finished (N is what really
// closed; nothing shows for none), and its time starts then. It goes on Undo, when a newer close
// replaces it, or after the Bookmarks undo toasts' time with nothing on it (the pointer or the
// focus holds it). Hidden in the rail.

import { useEffect, useRef } from 'react';
import { Button, Text } from '@muxui/react';
import { dispatch } from '../../bridge/useToolsPort';
import { useDuplicatesViewStore } from '../../state/duplicatesView';
import { useInvertedThemeScope } from '../../theme/useInvertedThemeScope';
import { createDismissTimer, type DismissTimer } from '../BookmarksView/dismissTimer';
import { UNDO_TOAST_MS } from '../BookmarksView/UndoToasts';
import { useCardPresence } from '../SidebarCards/useCardPresence';
import { noticeLabel } from './reviewModel';
import './DuplicatesView.css';

export function DuplicatesNotice({ rail = false }: { rail?: boolean }) {
  const notice = useDuplicatesViewStore((s) => s.notice);
  const { shown, exiting, ref } = useCardPresence(rail ? null : notice);
  const scope = useInvertedThemeScope();
  const timer = useRef<DismissTimer | null>(null);

  // A new close restarts the time.
  const operationId = notice?.operationId;
  useEffect(() => {
    if (!operationId) return;
    const countdown = createDismissTimer(UNDO_TOAST_MS, () =>
      useDuplicatesViewStore.getState().clearNotice(),
    );
    timer.current = countdown;
    return () => {
      countdown.cancel();
      timer.current = null;
    };
  }, [operationId]);

  const undo = () => {
    const current = useDuplicatesViewStore.getState().notice;
    if (!current) return;
    dispatch({ type: 'tabs/undoCloseDuplicates', operationId: current.operationId });
    useDuplicatesViewStore.getState().clearNotice();
  };

  return (
    <>
      <div role="status" className="bento-visually-hidden">
        {notice ? noticeLabel(notice.count) : ''}
      </div>
      {shown && (
        <div
          ref={ref}
          className="bento-sidebar-card bento-duplicates-notice"
          data-exiting={exiting ? '' : undefined}
          inert={exiting}
          {...scope}
          onPointerEnter={() => timer.current?.hold('pointer')}
          onPointerLeave={() => timer.current?.release('pointer')}
          onFocus={() => timer.current?.hold('focus')}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) timer.current?.release('focus');
          }}
        >
          <Text variant="body" size="sm" truncate className="bento-duplicates-notice__text">
            {noticeLabel(shown.count)}
          </Text>
          <Button
            variant="ghost"
            size="sm"
            className="bento-duplicates-notice__undo"
            onActivate={undo}
          >
            Undo
          </Button>
        </div>
      )}
    </>
  );
}
