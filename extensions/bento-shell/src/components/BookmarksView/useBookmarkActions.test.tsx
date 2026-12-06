import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BOOKMARK_LIMITS, type BookmarksChange, type BookmarksSnapshot } from '@shared/protocol';

import { childrenOf, createdGuids, useBookmarksStore } from '../../state/bookmarks';
import { MANY_SNAPSHOT, SAMPLE_SNAPSHOT, fakeChange } from '../../state/__fixtures__/bookmarks';
import { settleFollowups, type Followup } from './followups';
import { byTitle, ROOTS } from './testData';
import { useBookmarkActions, type ActionUi, type BookmarkActions } from './useBookmarkActions';
import type { BookmarksAction } from './types';

/** Runs the hook once against a snapshot and hands back its actions and what they sent. */
function setup(snapshot: BookmarksSnapshot = SAMPLE_SNAPSHOT) {
  useBookmarksStore.getState().apply(snapshot);
  const mirrorRef = { current: useBookmarksStore.getState() };
  const send = vi.fn<(action: BookmarksAction) => void>();
  const onClose = vi.fn();
  const toast = vi.fn<ActionUi['toast']>();
  const select = vi.fn<ActionUi['select']>();
  let followups: Followup[] = [];
  let actions!: BookmarkActions;
  function Probe() {
    actions = useBookmarkActions({
      mirrorRef,
      send,
      onClose,
      follow: (ready, run) => followups.push({ ready, run }),
      ui: {
        select,
        rename: () => {},
        createBookmark: () => {},
        closeCreate: () => {},
        toast,
        reveal: () => {},
        focusTags: () => {},
      },
    });
    return null;
  }
  renderToStaticMarkup(<Probe />);
  /** Applies one mirror update and runs the follow-ups it makes ready. */
  const arrive = (change: BookmarksChange) => {
    useBookmarksStore.getState().applyChange(change);
    mirrorRef.current = useBookmarksStore.getState();
    followups = settleFollowups(followups, mirrorRef.current);
  };
  /** Answers each sent action the way tools would, in order, each in one update. */
  const settle = (tabs: Parameters<typeof fakeChange>[2]) => {
    for (const [action] of send.mock.calls) {
      const change = fakeChange(mirrorRef.current, action, tabs);
      if (change) arrive(change);
    }
  };
  return { actions, send, onClose, toast, select, settle, arrive, mirrorRef };
}

const tabsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: 1000 + i,
    title: `Tab ${i}`,
    url: `https://example.com/tab/${i}`,
  }));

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

  it('keeps the first 500 of a longer list, the most the wire accepts', () => {
    const { actions, send } = setup();
    const guid = byTitle('Bento Browser').guid;

    actions.open(
      Array.from({ length: 600 }, () => guid),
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

describe('created nodes', () => {
  it('selects a new folder once both its node and the GUID answer arrived, in either order', () => {
    const { actions, send, select, arrive, mirrorRef } = setup();

    actions.create('folder', ROOTS.menu);
    const [action] = send.mock.calls[0]!;
    const change = fakeChange(mirrorRef.current, action)!;
    const { created, ...node } = change;
    arrive(node);
    expect(select).not.toHaveBeenCalled();
    arrive({ created });

    expect(select).toHaveBeenCalledWith([created![0]!.guids[0]]);
  });
});

describe('bulk actions', () => {
  const archive = () => {
    const folder = MANY_SNAPSHOT.nodes.find((node) => node.title === 'Archive');
    return childrenOf(useBookmarksStore.getState(), folder?.guid ?? '').map((node) => node.guid);
  };
  const titlesIn = (parentGuid: string) =>
    childrenOf(useBookmarksStore.getState(), parentGuid).map((node) => node.title);

  it('deletes a large selection as one step, whose Undo names that removal', () => {
    const { actions, send, toast } = setup(MANY_SNAPSHOT);
    const guids = archive();

    actions.remove(guids);

    const removes = send.mock.calls.flatMap(([a]) => (a.type === 'bookmarks/remove' ? [a] : []));
    expect(removes).toHaveLength(1);
    expect(removes[0]!.guids).toEqual(guids);
    expect(toast).toHaveBeenCalledTimes(1);
    const shown = toast.mock.calls[0]![0];
    expect(shown.title).toBe('Deleted 600');
    shown.onUndo?.(false);
    expect(send).toHaveBeenLastCalledWith({
      type: 'bookmarks/undo',
      requestId: removes[0]!.requestId,
    });
  });

  it('moves a large selection in one action, appended in order', () => {
    const { actions, send, settle } = setup(MANY_SNAPSHOT);
    const guids = archive();

    actions.moveTo(guids, ROOTS.unfiled);
    settle([]);

    const moves = send.mock.calls.flatMap(([a]) => (a.type === 'bookmarks/move' ? [a] : []));
    expect(moves.map((action) => [action.guids.length, action.index])).toEqual([[600, null]]);
    expect(childrenOf(useBookmarksStore.getState(), ROOTS.unfiled).map((n) => n.guid)).toEqual(
      guids,
    );
  });

  it('saves more tabs than one action takes in runs, in tab order, and selects them all', () => {
    const { actions, send, select, settle, mirrorRef } = setup();
    const tabs = tabsOf(1_100);

    // Tab 999 is not open, so it is skipped and has no bookmark.
    actions.saveTabs(ROOTS.unfiled, null, [999, ...tabs.map((tab) => tab.id)]);
    settle(tabs);

    const saves = send.mock.calls.flatMap(([a]) => (a.type === 'bookmarks/saveTabs' ? [a] : []));
    expect(saves.map((action) => action.tabIds.length)).toEqual([
      BOOKMARK_LIMITS.saveTabs,
      BOOKMARK_LIMITS.saveTabs,
      101,
    ]);
    expect(titlesIn(ROOTS.unfiled).slice(-1_100)).toEqual(tabs.map((tab) => tab.title));
    const saved = saves.flatMap(
      (action) => createdGuids(mirrorRef.current, action.requestId!) ?? [],
    );
    expect(saved).toHaveLength(1_100);
    expect(select).toHaveBeenLastCalledWith(saved);
  });

  it('saves runs at a slot last run first, so they land in tab order', () => {
    const { actions, send, settle } = setup();
    const tabs = tabsOf(600);
    const [first, ...rest] = titlesIn(ROOTS.toolbar);

    actions.saveTabs(
      ROOTS.toolbar,
      1,
      tabs.map((tab) => tab.id),
    );
    settle(tabs);

    const saves = send.mock.calls.flatMap(([a]) => (a.type === 'bookmarks/saveTabs' ? [a] : []));
    expect(saves.map((action) => [action.tabIds[0], action.index])).toEqual([
      [tabs[500]!.id, 1],
      [tabs[0]!.id, 1],
    ]);
    expect(titlesIn(ROOTS.toolbar)).toEqual([first, ...tabs.map((tab) => tab.title), ...rest]);
  });
});
