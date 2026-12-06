import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOKMARK_LIMITS, type BookmarksSnapshot, type PlacesNode } from '@shared/protocol';

import { resolveGuid, useBookmarksStore } from '../../state/bookmarks';
import {
  LOAD_FAILED_SNAPSHOT,
  SAMPLE_SNAPSHOT,
  fakeChange,
} from '../../state/__fixtures__/bookmarks';
import {
  SAVE_ACK_MS,
  bookmarkToEdit,
  createSaveFlow,
  createSaveLedger,
  saveFolderGuid,
} from './saveFlow';
import type { BookmarksAction } from './types';

const PAGE = { url: 'https://page.test/a', title: 'Page A' };

const store = () => useBookmarksStore.getState();
const node = (title: string) => {
  const found = SAMPLE_SNAPSHOT.nodes.find((entry) => entry.title === title);
  if (!found) throw new Error(`no sample node "${title}"`);
  return found;
};

type Create = Extract<BookmarksAction, { type: 'bookmarks/create' }>;
const creates = (actions: BookmarksAction[]) =>
  actions.filter((action): action is Create => action.type === 'bookmarks/create');

/** Tools applying `actions`: the real mirror takes the change the fake store would announce. */
function land(actions: BookmarksAction[]): void {
  for (const action of actions) {
    const change = fakeChange(store(), action);
    if (change) store().applyChange(change);
  }
}

/** The sample tree plus bookmarks of `url` in the given folders (a title each, in folder order). */
function withCopies(url: string, parents: string[], defaultFolderGuid?: string): BookmarksSnapshot {
  const copies = parents.map((parentGuid, i): PlacesNode => ({
    guid: `copy-of-${i}`.padEnd(12, '_'),
    parentGuid,
    index: 90 + i,
    type: 'bookmark',
    title: `Copy ${i}`,
    url,
    dateAdded: 1,
    lastModified: 1,
  }));
  return {
    ...SAMPLE_SNAPSHOT,
    nodes: [...SAMPLE_SNAPSHOT.nodes, ...copies],
    ...(defaultFolderGuid ? { defaultFolderGuid } : {}),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  store().apply(SAMPLE_SNAPSHOT);
});
afterEach(() => vi.useRealTimers());

describe('which bookmark an open edits', () => {
  it('is the one in the default folder when the page is bookmarked in several', () => {
    const snapshot = withCopies(
      'https://shared.test/',
      [node('Recipes').guid, node('Climbing').guid],
      node('Recipes').guid,
    );
    store().apply(snapshot);
    expect(bookmarkToEdit(store(), snapshot, 'https://shared.test/')?.title).toBe('Copy 0');
  });

  it('is the first by tree order when none is in the default folder', () => {
    // Recipes is under Bookmarks Menu, Climbing under the Bookmarks Toolbar, which comes first.
    const snapshot = withCopies('https://shared.test/', [
      node('Recipes').guid,
      node('Climbing').guid,
    ]);
    store().apply(snapshot);
    expect(bookmarkToEdit(store(), snapshot, 'https://shared.test/')?.title).toBe('Copy 1');
  });

  it('is nothing for a page without a bookmark', () => {
    expect(bookmarkToEdit(store(), SAMPLE_SNAPSHOT, PAGE.url)).toBeNull();
  });
});

describe('where a new bookmark goes', () => {
  it('is the default folder, or the toolbar when that folder is gone', () => {
    expect(saveFolderGuid(store(), SAMPLE_SNAPSHOT)).toBe(SAMPLE_SNAPSHOT.roots.toolbar);
    expect(
      saveFolderGuid(store(), { ...SAMPLE_SNAPSHOT, defaultFolderGuid: node('Design').guid }),
    ).toBe(node('Design').guid);
    for (const stale of ['nosuchguid__', node('Hacker News').guid, SAMPLE_SNAPSHOT.roots.root]) {
      expect(saveFolderGuid(store(), { ...SAMPLE_SNAPSHOT, defaultFolderGuid: stale })).toBe(
        SAMPLE_SNAPSHOT.roots.toolbar,
      );
    }
  });
});

describe('the save ledger', () => {
  it('creates the bookmark in the default folder with a request id', () => {
    const snapshot = { ...SAMPLE_SNAPSHOT, defaultFolderGuid: node('Design').guid };
    const plan = createSaveLedger().plan(store(), snapshot, PAGE)!;
    expect(plan.actions).toEqual([
      {
        type: 'bookmarks/create',
        requestId: plan.guid,
        parentGuid: node('Design').guid,
        nodeType: 'bookmark',
        title: 'Page A',
        url: PAGE.url,
      },
    ]);
    expect(plan.guid).toMatch(/^[A-Za-z0-9_-]{12}$/);
  });

  it('saves a page without a title under its address, and cuts a title at the stored limit', () => {
    const ledger = createSaveLedger();
    expect(
      creates(ledger.plan(store(), SAMPLE_SNAPSHOT, { url: PAGE.url, title: '  ' })!.actions)[0]!
        .title,
    ).toBe(PAGE.url);
    const long = 'x'.repeat(BOOKMARK_LIMITS.title + 50);
    expect(
      creates(
        ledger.plan(store(), SAMPLE_SNAPSHOT, { url: 'https://page.test/b', title: long })!.actions,
      )[0]!.title,
    ).toHaveLength(BOOKMARK_LIMITS.title);
  });

  it('sends one create for a page asked for twice before the first lands', () => {
    const ledger = createSaveLedger();
    const first = ledger.plan(store(), SAMPLE_SNAPSHOT, PAGE)!;
    const second = ledger.plan(store(), SAMPLE_SNAPSHOT, PAGE)!;
    expect(first.actions).toHaveLength(1);
    expect(second).toEqual({ guid: first.guid, actions: [] });
  });

  it('edits the landed bookmark instead of saving again', () => {
    const ledger = createSaveLedger();
    const first = ledger.plan(store(), SAMPLE_SNAPSHOT, PAGE)!;
    land(first.actions);
    expect(ledger.plan(store(), store().snapshot!, PAGE)).toEqual({
      guid: resolveGuid(store(), first.guid),
      actions: [],
    });
  });

  it('saves again once a lost attempt is settled or stale', () => {
    let clock = 0;
    const ledger = createSaveLedger({ now: () => clock });
    const lost = ledger.plan(store(), SAMPLE_SNAPSHOT, PAGE)!;
    clock = SAVE_ACK_MS;
    const retried = ledger.plan(store(), SAMPLE_SNAPSHOT, PAGE)!;
    expect(retried.actions).toHaveLength(1);
    expect(retried.guid).not.toBe(lost.guid);

    ledger.settle(retried.guid);
    expect(ledger.plan(store(), SAMPLE_SNAPSHOT, PAGE)!.actions).toHaveLength(1);
  });

  it('plans nothing for text that is not a URL or an address the store would refuse', () => {
    const ledger = createSaveLedger();
    expect(ledger.plan(store(), SAMPLE_SNAPSHOT, { url: 'not a url', title: 'x' })).toBeNull();
    expect(
      ledger.plan(store(), SAMPLE_SNAPSHOT, {
        url: `https://page.test/${'a'.repeat(BOOKMARK_LIMITS.url)}`,
        title: 'x',
      }),
    ).toBeNull();
  });
});

describe('a popover save', () => {
  function flow(request = PAGE) {
    const sent: BookmarksAction[] = [];
    const close = vi.fn();
    const onGuid = vi.fn();
    const onFailed = vi.fn();
    const created = createSaveFlow({
      request,
      ledger: createSaveLedger(),
      send: (action) => sent.push(action),
      close,
      onGuid,
      onFailed,
    });
    const update = () => created.update(store().snapshot, store());
    return { created, sent, close, onGuid, onFailed, update };
  }

  it('says the page was not saved when tools answers the save with no bookmark', () => {
    const { sent, close, onFailed, update } = flow();
    update();
    const requestId = creates(sent)[0]!.requestId!;
    store().applyChange({ created: [{ requestId, guids: [null] }] });
    update();
    expect(onFailed).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SAVE_ACK_MS * 2);
    // The popover stays to say so; the user closes it.
    expect(close).not.toHaveBeenCalled();
  });

  it('creates once, on the first ready snapshot, then edits the bookmark once it is in the mirror', () => {
    const { sent, close, onGuid, update } = flow();
    useBookmarksStore.setState({ snapshot: null });
    update();
    expect(sent).toEqual([]);

    store().apply(SAMPLE_SNAPSHOT);
    update();
    update();
    expect(creates(sent)).toHaveLength(1);
    const requestId = creates(sent)[0]!.requestId!;
    expect(onGuid).toHaveBeenCalledExactlyOnceWith(requestId);

    land(sent);
    update();
    vi.advanceTimersByTime(SAVE_ACK_MS * 2);
    expect(close).not.toHaveBeenCalled();
    // Once tools answers, the popover edits the GUID Places gave the bookmark.
    const guid = resolveGuid(store(), requestId);
    expect(guid).not.toBe(requestId);
    expect(onGuid).toHaveBeenLastCalledWith(guid);
    expect(store().nodes.get(guid)?.url).toBe(PAGE.url);
  });

  it('edits the new bookmark when the GUID answer comes after the node, in the hook-shaped data', () => {
    const { sent, close, onGuid, created } = flow();
    const hookData = () => {
      const { nodes, children, byUrl, created: answers } = store();
      return { nodes, children, byUrl, created: answers };
    };
    created.update(store().snapshot, hookData());
    const change = fakeChange(store(), creates(sent)[0]!)!;
    const { created: answer, ...node } = change;
    store().applyChange(node);
    created.update(store().snapshot, hookData());
    store().applyChange({ created: answer });
    created.update(store().snapshot, hookData());

    vi.advanceTimersByTime(SAVE_ACK_MS * 2);
    expect(close).not.toHaveBeenCalled();
    expect(onGuid).toHaveBeenLastCalledWith(answer![0]!.guids[0]);
  });

  it('sends nothing for a page that is already bookmarked', () => {
    const { sent, onGuid, update } = flow({ url: 'https://news.ycombinator.com/', title: 'HN' });
    update();
    expect(sent).toEqual([]);
    expect(onGuid).toHaveBeenCalledExactlyOnceWith(node('Hacker News').guid);
  });

  it('closes when the create never reaches the mirror, counting from the send', () => {
    const { close, update } = flow();
    update();
    vi.advanceTimersByTime(SAVE_ACK_MS - 1);
    update();
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes when the bookmark it shows is removed elsewhere', () => {
    const { sent, close, update } = flow();
    update();
    land(sent);
    update();
    store().applyChange({ removed: [resolveGuid(store(), creates(sent)[0]!.requestId!)] });
    update();
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes at once for a page it cannot save', () => {
    const { sent, close, update } = flow({ url: 'not a url', title: 'x' });
    update();
    expect(sent).toEqual([]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('waits out a failed load, then saves when Retry loads', () => {
    const { sent, close, update } = flow();
    store().apply(LOAD_FAILED_SNAPSHOT);
    update();
    vi.advanceTimersByTime(SAVE_ACK_MS * 2);
    expect(sent).toEqual([]);
    expect(close).not.toHaveBeenCalled();

    store().apply(SAMPLE_SNAPSHOT);
    update();
    expect(creates(sent)).toHaveLength(1);
  });

  it('stops everything once disposed', () => {
    const { created, sent, close, update } = flow();
    update();
    created.dispose();
    vi.advanceTimersByTime(SAVE_ACK_MS * 2);
    update();
    expect(close).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
  });
});
