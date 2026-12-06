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
  const openMany = vi.fn<ActionUi['openMany']>();
  const confirm = vi.fn<ActionUi['confirm']>();
  const tagRenamed = vi.fn<ActionUi['tagRenamed']>();
  const fileSent = vi.fn<ActionUi['fileSent']>();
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
        openMany,
        confirm,
        renameTag: () => {},
        tagRenamed,
        chooseFolder: () => {},
        fileSent,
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
  return {
    actions,
    send,
    onClose,
    toast,
    select,
    openMany,
    confirm,
    tagRenamed,
    fileSent,
    settle,
    arrive,
    mirrorRef,
  };
}

const tabsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: 1000 + i,
    title: `Tab ${i}`,
    url: `https://example.com/tab/${i}`,
  }));

describe('opening bookmarks', () => {
  it('opens one bookmark at once and closes the view for a panel or tab, not a window', () => {
    const { actions, send, onClose, openMany } = setup();
    const { guid } = byTitle('Bento Browser');

    actions.open([guid, byTitle('Bento').guid], 'panel');
    expect(send).toHaveBeenCalledWith({ type: 'bookmarks/open', guid, where: 'panel' });
    expect(onClose).toHaveBeenCalledTimes(1);

    actions.open([guid], 'privateWindow');
    expect(send).toHaveBeenLastCalledWith({ type: 'bookmarks/open', guid, where: 'privateWindow' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(openMany).not.toHaveBeenCalled();
  });

  it('counts several first, skipping folders and what Bento does not open', () => {
    const { actions, send, openMany } = setup();
    const guids = ['Firefox Source Docs', 'Bento', 'Recently bookmarked', 'Bento Browser'].map(
      (t) => byTitle(t).guid,
    );

    actions.open(guids, 'tab');

    expect(send).not.toHaveBeenCalled();
    expect(openMany).toHaveBeenCalledWith(
      { guids: [guids[0], guids[3]] },
      'tab',
      'the selection',
      false,
    );
  });

  it('sends nothing when no bookmark that opens is among the GUIDs', () => {
    const { actions, send, onClose, openMany } = setup();

    actions.open([byTitle('Bento').guid, 'unknownGuid1'], 'tab');

    expect(send).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(openMany).not.toHaveBeenCalled();
  });

  it('keeps the first 500 of a longer list, the most the wire accepts', () => {
    const { actions, openMany } = setup();
    const guid = byTitle('Bento Browser').guid;

    actions.open(
      Array.from({ length: 600 }, () => guid),
      'panel',
    );

    const [source] = openMany.mock.calls[0]!;
    expect('guids' in source && source.guids).toHaveLength(BOOKMARK_LIMITS.openAll);
  });

  it('counts a whole folder through the folder form, then opens it as one openAll', () => {
    const { actions, send, onClose, openMany } = setup();
    const { guid } = byTitle('Bento');

    actions.openAll(guid, 'tab');
    expect(openMany).toHaveBeenCalledWith({ parentGuid: guid }, 'tab', '“Bento”');

    actions.openNow({ parentGuid: guid }, 'tab');
    expect(send).toHaveBeenCalledWith({ type: 'bookmarks/openAll', parentGuid: guid, where: 'tab' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens a middle-clicked bookmark in a background tab and leaves the view open', () => {
    const { actions, send, onClose } = setup();
    const { guid } = byTitle('Hacker News');

    actions.openInBackground(guid);
    actions.openInBackground(byTitle('Recently bookmarked').guid);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'bookmarks/open', guid, where: 'tab', background: true });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('tags', () => {
  it('adds and removes a tag on many bookmarks as one action, each address once', () => {
    const { actions, send } = setup();
    const nodes = ['Bento Browser', 'Mux UI on GitHub', 'Bento'].map(byTitle);

    actions.addTag(nodes, ' later ');
    actions.removeTag(
      nodes.map((node) => node.guid),
      'bento',
    );

    expect(send.mock.calls.map(([action]) => action)).toEqual([
      { type: 'bookmarks/tag', urls: [nodes[0]!.url, nodes[1]!.url], tags: ['later'] },
      { type: 'bookmarks/untag', urls: [nodes[0]!.url, nodes[1]!.url], tags: ['bento'] },
    ]);
  });

  it('renames a tag at once, and the view follows it when it shows', () => {
    const { actions, send, confirm, tagRenamed, settle } = setup();

    actions.commitTagRename('docs', 'documentation');

    expect(confirm).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith({ type: 'bookmarks/renameTag', from: 'docs', to: 'documentation' });
    settle([]);
    expect(tagRenamed).toHaveBeenCalledWith('docs', 'documentation');
  });

  it('asks before a rename that merges two tags, naming the one that stays', () => {
    const { actions, send, confirm } = setup();

    actions.commitTagRename('docs', 'Browser');

    expect(send).not.toHaveBeenCalled();
    const [question] = confirm.mock.calls[0]!;
    expect(question.title).toBe('Merge “docs” into “browser”?');
    expect(question.detail).toBe('2 bookmarks tagged “docs” will be tagged “browser”.');
    question.onConfirm();
    expect(send).toHaveBeenCalledWith({ type: 'bookmarks/renameTag', from: 'docs', to: 'browser' });
  });

  it('does nothing for an empty or unchanged name', () => {
    const { actions, send, confirm } = setup();
    actions.commitTagRename('docs', '  ');
    actions.commitTagRename('docs', 'docs');
    expect(send).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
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
  it('lets go of a create or paste that tools answered with nothing made', () => {
    const { actions, send, select, arrive, mirrorRef } = setup();
    actions.create('folder', ROOTS.menu);
    actions.paste({ parentGuid: ROOTS.menu, index: null });
    const requestIds = send.mock.calls.map(([action]) =>
      'requestId' in action ? action.requestId! : '',
    );

    arrive({ created: requestIds.map((requestId) => ({ requestId, guids: [null] })) });

    // The follow-ups ran (nothing waits any more) and selected nothing.
    expect(requestIds.map((id) => createdGuids(mirrorRef.current, id))).toEqual([[], []]);
    expect(select).not.toHaveBeenCalled();
    arrive({ created: [{ requestId: requestIds[0]!, guids: [byTitle('Bento').guid] }] });
    expect(select).not.toHaveBeenCalled();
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

describe('the clipboard', () => {
  it('cuts and copies the GUIDs as given, and sends nothing for none', () => {
    const { actions, send } = setup();
    const guids = [byTitle('Hacker News').guid, byTitle('Bento').guid];

    actions.cut(guids);
    actions.copy(guids);
    actions.copy([]);

    expect(send.mock.calls.map(([action]) => action)).toEqual([
      { type: 'bookmarks/cut', guids },
      { type: 'bookmarks/copy', guids },
    ]);
  });

  it('selects what a paste brought once it shows, and lists the addresses it could not read', () => {
    const { actions, send, select, toast, arrive } = setup();
    const moved = byTitle('Hacker News').guid;

    actions.paste({ parentGuid: ROOTS.menu, index: 0 });
    const [action] = send.mock.calls[0]!;
    if (action.type !== 'bookmarks/paste') throw new Error('expected a paste');
    expect(action).toMatchObject({ parentGuid: ROOTS.menu, index: 0 });
    arrive({ created: [{ requestId: action.requestId!, guids: [moved], invalid: ['not a url'] }] });

    expect(select).toHaveBeenCalledWith([moved]);
    expect(toast).toHaveBeenCalledWith({ title: 'Some addresses were not pasted', label: 'not a url' });
  });
});

describe('files', () => {
  it('marks each file action as the view\'s before sending it', () => {
    const { actions, send, fileSent } = setup();

    actions.file('exportHtml');

    const [action] = send.mock.calls[0]!;
    expect(action).toMatchObject({ type: 'bookmarks/exportHtml' });
    expect(fileSent).toHaveBeenCalledWith('requestId' in action ? action.requestId : null);
  });

  it('asks before a restore and sends it, confirmed, only after a yes', () => {
    const { actions, send, confirm, fileSent } = setup();
    const backup = { name: 'bookmarks-2026-12-07.jsonlz4', date: Date.UTC(2026, 11, 7), count: 3, size: 10 };

    actions.restore(backup);
    expect(send).not.toHaveBeenCalled();
    const [question] = confirm.mock.calls[0]!;
    expect(question).toMatchObject({
      title: 'Replace all bookmarks?',
      confirmLabel: 'Replace all',
      focusCancel: true,
    });
    expect(question.detail).toContain('replaced with the backup from');

    question.onConfirm();
    const [action] = send.mock.calls[0]!;
    expect(action).toMatchObject({
      type: 'bookmarks/restoreBackup',
      confirmed: true,
      backup: backup.name,
    });
    expect(fileSent).toHaveBeenCalledTimes(1);
  });

  it('picks a file first, then asks naming it, then restores that file', () => {
    const { actions, send, confirm, fileSent } = setup();

    actions.restore(null);
    expect(confirm).not.toHaveBeenCalled();
    expect(send.mock.calls[0]![0]).toMatchObject({ type: 'bookmarks/chooseRestoreFile' });
    expect(fileSent).toHaveBeenCalledTimes(1);

    actions.restoreFile({ name: 'old.json', token: 'file-1' });
    const [question] = confirm.mock.calls[0]!;
    expect(question.detail).toContain('“old.json”');
    expect(question.focusCancel).toBe(true);
    question.onConfirm();
    expect(send.mock.calls[1]![0]).toMatchObject({
      type: 'bookmarks/restoreBackup',
      confirmed: true,
      file: 'file-1',
    });
    expect(send.mock.calls[1]![0]).not.toHaveProperty('backup');
  });
});
