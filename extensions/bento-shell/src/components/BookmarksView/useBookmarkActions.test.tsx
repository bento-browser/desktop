import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BOOKMARK_LIMITS } from '@shared/protocol';

import { byTitle, sampleMirror } from './testData';
import { useBookmarkActions, type BookmarkActions } from './useBookmarkActions';
import type { BookmarksAction } from './types';

/** Runs the hook once against the sample mirror and hands back its actions and what they sent. */
function setup() {
  const send = vi.fn<(action: BookmarksAction) => void>();
  const onClose = vi.fn();
  const mirror = sampleMirror();
  let actions!: BookmarkActions;
  function Probe() {
    actions = useBookmarkActions({
      mirrorRef: { current: mirror },
      send,
      onClose,
      follow: () => {},
      ui: {
        select: () => {},
        rename: () => {},
        createBookmark: () => {},
        closeCreate: () => {},
        toast: () => {},
        reveal: () => {},
        focusTags: () => {},
      },
    });
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return { actions, send, onClose };
}

describe('opening bookmarks', () => {
  it('sends a selection as one ordered openAll, skipping folders, and closes the view', () => {
    const { actions, send, onClose } = setup();
    const guids = ['Firefox Source Docs', 'Bento', 'Bento Browser'].map((t) => byTitle(t).guid);

    actions.open(guids, 'panel');

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      type: 'bookmarks/openAll',
      guids: [guids[0], guids[2]],
      where: 'panel',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when no bookmark is among the GUIDs', () => {
    const { actions, send, onClose } = setup();

    actions.open([byTitle('Bento').guid, 'unknownGuid1'], 'tab');

    expect(send).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the first 50 of a longer list, the most the wire accepts', () => {
    const { actions, send } = setup();
    const guid = byTitle('Bento Browser').guid;

    actions.open(
      Array.from({ length: 80 }, () => guid),
      'panel',
    );

    const [action] = send.mock.calls[0]!;
    expect(action).toMatchObject({ type: 'bookmarks/openAll' });
    expect(action.type === 'bookmarks/openAll' && action.guids).toHaveLength(
      BOOKMARK_LIMITS.openAll,
    );
  });

  it('opens the whole folder through the folder form', () => {
    const { actions, send } = setup();
    const { guid } = byTitle('Bento');

    actions.openAll(guid);

    expect(send).toHaveBeenCalledWith({
      type: 'bookmarks/openAll',
      parentGuid: guid,
      where: 'panel',
    });
  });
});
