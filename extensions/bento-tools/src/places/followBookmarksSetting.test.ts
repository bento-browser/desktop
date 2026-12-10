// The Bookmarks manager store follows its Settings switch: nothing while off, a start at boot or on
// a change to on, a stop on a change to off, and toggles while a start is still reading.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BentoSettings } from '@shared/protocol';
import { followBookmarksSetting } from './followBookmarksSetting';
import { PlacesBookmarksStore, type BookmarksEvent } from './PlacesBookmarksStore';
import { PLACES_ROOTS } from './PlacesMirror';
import { installFakePlaces, sampleTree } from './placesTestKit';

/** The part of SettingsStore the follower uses; `set` changes the switch and broadcasts. */
function fakeSettings(bookmarksEnabled: boolean) {
  let current = { bookmarksEnabled } as BentoSettings;
  const listeners = new Set<(next: BentoSettings) => void>();
  return {
    snapshot: () => current,
    onChange: (listener: (next: BentoSettings) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(enabled: boolean) {
      current = { ...current, bookmarksEnabled: enabled };
      for (const listener of listeners) listener(current);
    },
  };
}

function setup() {
  const fake = installFakePlaces();
  const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
  const events: BookmarksEvent[] = [];
  store.onEvent((event) => events.push(event));
  const listening = () => [
    fake.bookmarks.onCreated.listenerCount,
    fake.bookmarks.onRemoved.listenerCount,
    fake.bookmarks.onMoved.listenerCount,
    fake.bookmarks.onChanged.listenerCount,
    fake.placesChanged.listenerCount,
  ];
  const snapshots = () => events.filter((event) => event.type === 'bookmarks/snapshot');
  return { ...fake, store, events, listening, snapshots };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('followBookmarksSetting', () => {
  it('off at startup: nothing is read, listened to or written, and writes are refused', async () => {
    const { store, bentoPlaces, listening, events } = setup();
    const settings = fakeSettings(false);

    await followBookmarksSetting(settings, store);
    // Another setting changing leaves it off.
    settings.set(false);

    expect(store.active).toBe(false);
    expect(listening()).toEqual([0, 0, 0, 0, 0]);
    expect(bentoPlaces.getTree).not.toHaveBeenCalled();
    expect(bentoPlaces.getVisits).not.toHaveBeenCalled();
    expect(bentoPlaces.canPaste).not.toHaveBeenCalled();
    expect(
      await store.create({ parentGuid: PLACES_ROOTS.toolbar, nodeType: 'folder', title: 'F' }),
    ).toEqual({
      failed: true,
      message: 'the Bookmarks manager is off',
    });
    expect(bentoPlaces.create).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it('on at startup: reads once before resolving and announces one snapshot', async () => {
    const { store, bentoPlaces, listening, snapshots } = setup();

    await followBookmarksSetting(fakeSettings(true), store);

    expect(store.snapshot().status).toBe('ready');
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1);
    expect(listening()).toEqual([1, 1, 1, 1, 1]);
    // Boot does not wait for the read, so a document that connected while it ran gets this.
    expect(snapshots()).toHaveLength(1);
    expect(snapshots()[0]).toMatchObject({ snapshot: { status: 'ready' } });
  });

  it('off to on at runtime starts the store and announces one snapshot', async () => {
    const { store, listening, snapshots } = setup();
    const settings = fakeSettings(false);
    await followBookmarksSetting(settings, store);

    settings.set(true);
    expect(store.active).toBe(true);
    await vi.waitFor(() => expect(snapshots()).toHaveLength(1));

    expect(snapshots()[0]).toMatchObject({ snapshot: { status: 'ready' } });
    expect(listening()).toEqual([1, 1, 1, 1, 1]);
  });

  it('on to off at runtime stops the store at once', async () => {
    const { store, listening, events } = setup();
    const settings = fakeSettings(true);
    await followBookmarksSetting(settings, store);
    events.length = 0;

    settings.set(false);

    expect(store.active).toBe(false);
    expect(listening()).toEqual([0, 0, 0, 0, 0]);
    expect(store.snapshot().nodes).toEqual([]);
    expect(events).toEqual([]);
  });

  it('settles on the last value when toggled while the start is still reading', async () => {
    const { store, bentoPlaces, listening, snapshots } = setup();
    let release = () => {};
    bentoPlaces.getTree.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              nodes: sampleTree(),
              defaultFolderGuid: PLACES_ROOTS.toolbar,
              showMobileRoot: false,
            });
        }),
    );
    const settings = fakeSettings(false);
    await followBookmarksSetting(settings, store);

    settings.set(true);
    await vi.waitFor(() => expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1));
    settings.set(false);
    settings.set(true);
    await vi.waitFor(() => expect(snapshots()).toHaveLength(1));
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(store.snapshot().status).toBe('ready');
    expect(snapshots()).toHaveLength(1);
    expect(listening()).toEqual([1, 1, 1, 1, 1]);

    settings.set(false);
    expect(listening()).toEqual([0, 0, 0, 0, 0]);
  });

  it('acts only when the switch changes: another setting does not retry a failed load', async () => {
    const { store, bentoPlaces } = setup();
    bentoPlaces.getTree.mockRejectedValueOnce(new Error('database locked'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const settings = fakeSettings(true);
    await followBookmarksSetting(settings, store);
    expect(store.snapshot().status).toBe('loadFailed');

    // Another setting changed: the switch is still on.
    settings.set(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1);

    // A snapshot request still retries.
    expect((await store.requestSnapshot())?.status).toBe('ready');
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(2);
  });

  it('keeps a failure inside the settings broadcast', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const settings = fakeSettings(true);
    await followBookmarksSetting(settings, {
      init: async () => {},
      stop: () => {
        throw new Error('boom');
      },
    });
    const later = vi.fn();
    settings.onChange(later);

    settings.set(false);

    expect(later).toHaveBeenCalledTimes(1);
  });
});
