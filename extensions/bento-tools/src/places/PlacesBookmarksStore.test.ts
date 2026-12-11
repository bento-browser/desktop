import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOKMARK_LIMITS } from '@shared/protocol';
import type {
  BookmarkFavicon,
  BookmarksChange,
  BookmarksOpenPrepared,
  PlacesNode,
} from '@shared/protocol';
import type { PlacesUrlMeta } from './global';
import { PlacesBookmarksStore, type BookmarksEvent } from './PlacesBookmarksStore';
import { PLACES_ROOTS } from './PlacesMirror';
import {
  ALPHA,
  BETA,
  DESIGN,
  GAMMA,
  SAVED_PANELS,
  SEPARATOR,
  installFakePlaces,
  node,
  sampleTree,
} from './placesTestKit';

const { toolbar, menu, unfiled } = PLACES_ROOTS;

async function setup(options: Parameters<typeof installFakePlaces>[0] = undefined) {
  const fake = installFakePlaces(options);
  const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => SAVED_PANELS });
  const events: BookmarksEvent[] = [];
  store.onEvent((event) => events.push(event));
  await store.init();
  /** Lets the macrotask that coalesces a delta run, and returns what the store sent since. */
  const deltas = async (): Promise<BookmarksChange[]> => {
    await vi.advanceTimersByTimeAsync(0);
    const sent = events.splice(0);
    return sent.flatMap((event) => (event.type === 'bookmarks/changed' ? [event.change] : []));
  };
  events.length = 0;
  return { ...fake, store, events, deltas };
}

const guidsOf = (nodes: readonly PlacesNode[]) => nodes.map((n) => n.guid);
const indexes = (store: PlacesBookmarksStore, parentGuid: string) =>
  store
    .snapshot()
    .nodes.filter((n) => n.parentGuid === parentGuid)
    .sort((a, b) => a.index - b.index)
    .map((n) => [n.guid, n.index]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('init and snapshot', () => {
  it('mirrors the tree, tags, default folder, saved panels folder, view mode and sort', async () => {
    const { store, state } = await setup();
    state.stored['bento.bookmarks.ui.v1'] = {
      viewMode: 'list',
      sort: { key: 'visitCount', direction: 'descending' },
      listColumns: ['visitCount', 'bogus', 'address'],
    };
    const fresh = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    await fresh.init();

    const snapshot = store.snapshot();
    expect(snapshot.status).toBe('ready');
    expect(guidsOf(snapshot.nodes)).toEqual([
      'root________',
      toolbar,
      DESIGN,
      ALPHA,
      BETA,
      SEPARATOR,
      GAMMA,
      menu,
      unfiled,
      PLACES_ROOTS.mobile,
    ]);
    expect(snapshot.roots).toEqual({
      root: 'root________',
      toolbar,
      menu,
      unfiled,
      mobile: PLACES_ROOTS.mobile,
    });
    expect(snapshot.tags).toEqual([
      { name: 'ref', count: 1 },
      { name: 'ui', count: 2 },
    ]);
    expect(snapshot.defaultFolderGuid).toBe(toolbar);
    expect(snapshot.savedPanelsFolderGuid).toBe(SAVED_PANELS);
    expect(snapshot.viewMode).toBe('grid');
    expect(snapshot.sort).toEqual({ key: 'manual', direction: 'ascending' });
    expect(snapshot.undo).toEqual({ canUndo: false, canRedo: false });
    expect(snapshot.showMobileRoot).toBe(false);
    expect(fresh.snapshot().viewMode).toBe('list');
    expect(fresh.snapshot().sort).toEqual({ key: 'visitCount', direction: 'descending' });
    expect(snapshot.listColumns).toEqual(['address', 'tags', 'dateAdded']);
    expect(fresh.snapshot().listColumns).toEqual(['address', 'visitCount']);
    expect(fresh.snapshot().savedPanelsFolderGuid).toBeNull();
  });

  it('marks the bookmarks Bento opens, and keeps the others', async () => {
    const { store } = await setup({
      nodes: [
        ...sampleTree(),
        node('bookmarklet1', unfiled, 0, { url: 'javascript:alert(1)' }),
        node('placeQuery01', unfiled, 1, { url: 'place:sort=8' }),
      ],
      tags: [],
    });
    const byGuid = new Map(store.snapshot().nodes.map((n) => [n.guid, n]));

    expect(byGuid.get(ALPHA)!.openable).toBe(true);
    expect(byGuid.get('bookmarklet1')).toMatchObject({ url: 'javascript:alert(1)' });
    expect(byGuid.get('bookmarklet1')).not.toHaveProperty('openable');
    expect(byGuid.get('placeQuery01')).not.toHaveProperty('openable');
    expect(byGuid.get(DESIGN)).not.toHaveProperty('openable');
  });

  it('loads without visits or undo state when those reads fail', async () => {
    const fake = installFakePlaces();
    fake.bentoPlaces.getVisits.mockRejectedValueOnce(new Error('no such column'));
    fake.bentoPlaces.getUndoState.mockRejectedValueOnce(new Error('gone'));
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    await store.init();

    expect(store.snapshot()).toMatchObject({
      status: 'ready',
      visits: [],
      undo: { canUndo: false, canRedo: false },
    });
  });

  it('is loadFailed with no data when Places cannot be read, and requestSnapshot retries', async () => {
    const fake = installFakePlaces();
    fake.bentoPlaces.getTree.mockRejectedValueOnce(new Error('database locked'));
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const events: BookmarksEvent[] = [];
    store.onEvent((event) => events.push(event));
    await store.init();

    expect(store.snapshot()).toMatchObject({ status: 'loadFailed', nodes: [], tags: [] });
    await store.create({ parentGuid: toolbar, nodeType: 'folder', title: 'x' });
    await store.remove({ guids: [ALPHA] });
    expect(fake.bentoPlaces.create).not.toHaveBeenCalled();
    expect(fake.bentoPlaces.remove).not.toHaveBeenCalled();

    const snapshot = (await store.requestSnapshot())!;
    expect(snapshot.status).toBe('ready');
    expect(snapshot.nodes).toHaveLength(10);
    // The other windows learn of the recovery too.
    expect(events).toEqual([{ type: 'bookmarks/snapshot', snapshot }]);
  });

  it('announces a failed first read only when the read was announced', async () => {
    const fake = installFakePlaces();
    fake.bentoPlaces.getTree.mockRejectedValue(new Error('database locked'));
    const quiet = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const announced = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const quietEvents: BookmarksEvent[] = [];
    const announcedEvents: BookmarksEvent[] = [];
    quiet.onEvent((event) => quietEvents.push(event));
    announced.onEvent((event) => announcedEvents.push(event));

    await quiet.init();
    await announced.init({ announce: true });

    expect(quietEvents).toEqual([]);
    expect(announcedEvents).toEqual([
      { type: 'bookmarks/snapshot', snapshot: expect.objectContaining({ status: 'loadFailed' }) },
    ]);
  });
});

describe('live structure events', () => {
  it('shifts siblings on create and on remove, in one coalesced delta per macrotask', async () => {
    const { store, deltas, created, removed } = await setup();

    created('newBookmark1', DESIGN, 1);
    created('newBookmark2', DESIGN, 0);
    removed(BETA, DESIGN, 3);
    const [change, ...more] = await deltas();

    expect(more).toEqual([]);
    expect(indexes(store, DESIGN)).toEqual([
      ['newBookmark2', 0],
      [ALPHA, 1],
      ['newBookmark1', 2],
    ]);
    expect(change!.removed).toEqual([BETA]);
    expect(guidsOf(change!.upserts!).sort()).toEqual(
      ['newBookmark1', 'newBookmark2', ALPHA].sort(),
    );
    // A delta carries the final state of each node, never an intermediate index.
    expect(change!.upserts!.find((n) => n.guid === ALPHA)!.index).toBe(1);
  });

  it('removes a whole folder subtree from the mirror and lists every node it removed', async () => {
    const { store, deltas, removed } = await setup();

    removed(DESIGN, toolbar, 0);
    const [change] = await deltas();

    expect({ ...change, removed: [...change!.removed!].sort() }).toEqual({
      removed: [ALPHA, BETA, DESIGN].sort(),
      upserts: [
        expect.objectContaining({ guid: SEPARATOR, index: 0 }),
        expect.objectContaining({ guid: GAMMA, index: 1 }),
      ],
      tags: [
        { name: 'ref', count: 1 },
        { name: 'ui', count: 1 },
      ],
    });
    const left = guidsOf(store.snapshot().nodes);
    expect(left).not.toContain(DESIGN);
    expect(left).not.toContain(ALPHA);
    expect(left).not.toContain(BETA);
  });

  it('does not list a folder that moved out of a removed folder before the delta went out', async () => {
    const { store, deltas, created, moved, removed } = await setup();
    created('innerFolder1', DESIGN, 2, { type: 'folder', url: undefined });
    created('innerChild01', 'innerFolder1', 0);
    await deltas();

    moved('innerFolder1', toolbar, 0, DESIGN, 2);
    removed(DESIGN, toolbar, 1);
    const [change] = await deltas();

    // The shell removes exactly these, so the moved folder keeps its child.
    expect([...change!.removed!].sort()).toEqual([ALPHA, BETA, DESIGN].sort());
    expect(change!.upserts!.find((n) => n.guid === 'innerFolder1')).toMatchObject({
      parentGuid: toolbar,
      index: 0,
    });
    expect(guidsOf(store.snapshot().nodes)).toContain('innerChild01');
  });

  it('keeps a node that was removed and put back in the same delta (remove first, then upsert)', async () => {
    const { deltas, removed, created } = await setup();

    removed(GAMMA, toolbar, 2);
    created(GAMMA, toolbar, 2, { title: 'Gamma again' });
    const [change] = await deltas();

    expect(change!.removed).toEqual([GAMMA]);
    expect(change!.upserts).toEqual([
      expect.objectContaining({ guid: GAMMA, title: 'Gamma again' }),
    ]);
  });

  it('moves within a folder and across folders, adjusting both parents', async () => {
    const { store, deltas, moved } = await setup();

    moved(GAMMA, toolbar, 0, toolbar, 2);
    await deltas();
    expect(indexes(store, toolbar)).toEqual([
      [GAMMA, 0],
      [DESIGN, 1],
      [SEPARATOR, 2],
    ]);

    moved(ALPHA, toolbar, 1, DESIGN, 0);
    const [change] = await deltas();
    expect(indexes(store, DESIGN)).toEqual([[BETA, 0]]);
    expect(indexes(store, toolbar)).toEqual([
      [GAMMA, 0],
      [ALPHA, 1],
      [DESIGN, 2],
      [SEPARATOR, 3],
    ]);
    expect(change!.upserts!.find((n) => n.guid === ALPHA)).toMatchObject({
      parentGuid: toolbar,
      index: 1,
    });
    expect(change!.upserts!.find((n) => n.guid === BETA)!.index).toBe(0);
  });

  it('merges a title change and a url change into the existing node, one field at a time', async () => {
    const { store, deltas, bookmarks, bentoPlaces } = await setup();

    bookmarks.onChanged.fire(ALPHA, { title: 'Alpha 2' });
    bookmarks.onChanged.fire(ALPHA, { title: 'Alpha 2', url: 'https://other.test/' });
    await deltas();

    const alpha = store.snapshot().nodes.find((n) => n.guid === ALPHA)!;
    expect(alpha).toMatchObject({
      title: 'Alpha 2',
      url: 'https://other.test/',
      parentGuid: DESIGN,
      dateAdded: 1_700_000_000_000,
    });
    // Tags belong to the URL: Places says the new one has none, and the tag count follows.
    expect(bentoPlaces.fetchUrlMeta).toHaveBeenCalledWith('https://other.test/');
    expect(alpha.tags).toBeUndefined();
    expect(store.snapshot().tags).toEqual([
      { name: 'ref', count: 1 },
      { name: 'ui', count: 1 },
    ]);
  });

  it('keeps the keyword Firefox moves before it reports a new URL, then takes what Places holds', async () => {
    const { store, deltas, bookmarks, bentoPlaces, placesChanged } = await setup();
    let answer: (meta: PlacesUrlMeta) => void;
    bentoPlaces.fetchUrlMeta.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const gamma = () => store.snapshot().nodes.find((n) => n.guid === GAMMA)!;
    const moved = [{ keyword: 'g', postData: 'q=%s' }];

    // keywords.reassign clears the new URL's keywords, then reports the moved one, then the URL.
    const url = 'https://moved.test/';
    placesChanged.fire({ kind: 'keyword', guid: GAMMA, url, keywords: [] });
    placesChanged.fire({ kind: 'keyword', guid: GAMMA, url, keywords: moved });
    bookmarks.onChanged.fire(GAMMA, { title: 'Gamma', url });
    await deltas();
    expect(gamma()).toMatchObject({ url, keyword: 'g', keywords: moved });

    // A tags change after the URL change is newer than the answer and stays; the charset is the
    // new page's.
    placesChanged.fire({ kind: 'tags', guid: GAMMA, url, tags: ['later'], lastModified: 9 });
    answer!({ tags: ['stale'], keywords: moved, charset: 'windows-1252' });
    await deltas();
    expect(gamma()).toMatchObject({
      url,
      tags: ['later'],
      keyword: 'g',
      keywords: moved,
      charset: 'windows-1252',
    });
  });

  it('keeps a field that changed and changed back while the new URL was being read', async () => {
    const { store, deltas, bookmarks, bentoPlaces, placesChanged } = await setup();
    const answers: ((meta: PlacesUrlMeta) => void)[] = [];
    bentoPlaces.fetchUrlMeta.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const gamma = () => store.snapshot().nodes.find((n) => n.guid === GAMMA)!;
    const k = [{ keyword: 'k', postData: 'k=%s' }];

    // Tags change and change back; the stale answer's tags stay out, its keywords go in.
    const first = 'https://first.test/';
    bookmarks.onChanged.fire(GAMMA, { title: 'Gamma', url: first });
    placesChanged.fire({ kind: 'tags', guid: GAMMA, url: first, tags: ['temporary'] });
    placesChanged.fire({ kind: 'tags', guid: GAMMA, url: first, tags: ['ui', 'ref'] });
    answers[0]!({ tags: ['stale'], keywords: k });
    await deltas();
    expect(gamma()).toMatchObject({ tags: ['ui', 'ref'], keyword: 'k', keywords: k });

    // The keywords do the same; the answer's tags go in.
    const second = 'https://second.test/';
    bookmarks.onChanged.fire(GAMMA, { title: 'Gamma', url: second });
    placesChanged.fire({
      kind: 'keyword',
      guid: GAMMA,
      url: second,
      keywords: [{ keyword: 'temporary' }],
    });
    placesChanged.fire({ kind: 'keyword', guid: GAMMA, url: second, keywords: k });
    answers[1]!({ tags: ['fresh'], keywords: [{ keyword: 'stale' }] });
    await deltas();
    expect(gamma()).toMatchObject({ tags: ['fresh'], keyword: 'k', keywords: k });
  });
});

describe('changes only bentoPlaces reports', () => {
  it('applies tags (and refreshes the counts), keywords and times', async () => {
    const { store, deltas, placesChanged } = await setup();

    placesChanged.fire({
      kind: 'tags',
      guid: BETA,
      url: 'https://beta.test/',
      tags: ['ref', 'new'],
      lastModified: 1_800_000_000_000,
    });
    placesChanged.fire({
      kind: 'keyword',
      guid: BETA,
      url: 'https://beta.test/',
      keywords: [{ keyword: 'b' }],
    });
    placesChanged.fire({ kind: 'keyword', guid: GAMMA, url: 'https://gamma.test/', keywords: [] });
    placesChanged.fire({ kind: 'time', guid: ALPHA, dateAdded: 5, lastModified: 6 });
    const [change] = await deltas();

    const byGuid = new Map(store.snapshot().nodes.map((n) => [n.guid, n]));
    expect(byGuid.get(BETA)).toMatchObject({
      tags: ['ref', 'new'],
      keyword: 'b',
      lastModified: 1_800_000_000_000,
    });
    expect(byGuid.get(GAMMA)).not.toHaveProperty('keyword');
    expect(byGuid.get(GAMMA)).not.toHaveProperty('keywords');
    expect(byGuid.get(ALPHA)).toMatchObject({ dateAdded: 5, lastModified: 6 });
    expect(change!.tags).toEqual([
      { name: 'new', count: 1 },
      { name: 'ref', count: 2 },
      { name: 'ui', count: 2 },
    ]);
  });

  it('keeps every keyword of a URL, shows the first, and drops them all when none is left', async () => {
    const { store, deltas, placesChanged } = await setup();
    const beta = () => store.snapshot().nodes.find((n) => n.guid === BETA)!;
    const url = 'https://beta.test/';
    const keywords = [{ keyword: 'b', postData: 'q=%s' }, { keyword: 'bb' }];

    placesChanged.fire({ kind: 'keyword', guid: BETA, url, keywords });
    await deltas();
    expect(beta()).toMatchObject({ keyword: 'b', keywords });

    placesChanged.fire({ kind: 'keyword', guid: BETA, url, keywords: [] });
    await deltas();
    expect(beta()).not.toHaveProperty('keyword');
    expect(beta()).not.toHaveProperty('keywords');
  });

  it('holds a change for a node it does not have yet until the node is created, briefly', async () => {
    const { store, deltas, bentoPlaces, placesChanged, created } = await setup();
    bentoPlaces.getTree.mockClear();
    const find = (guid: string) => store.snapshot().nodes.find((n) => n.guid === guid);

    // Sync reports a new bookmark's tags and keyword beside its creation, possibly first.
    const url = 'https://sync.test/';
    placesChanged.fire({ kind: 'tags', guid: 'syncBookmark', url, tags: ['s'] });
    placesChanged.fire({
      kind: 'keyword',
      guid: 'syncBookmark',
      url,
      keywords: [{ keyword: 'sk', postData: 'q=%s' }],
    });
    expect(await deltas()).toEqual([]);
    created('syncBookmark', unfiled, 0, { url });
    await deltas();
    expect(find('syncBookmark')).toMatchObject({
      tags: ['s'],
      keyword: 'sk',
      keywords: [{ keyword: 'sk', postData: 'q=%s' }],
      lastModified: 1_700_000_000_001, // the tags came from the creation, which set it
    });

    // One held too long is dropped. Neither read the tree again.
    placesChanged.fire({
      kind: 'tags',
      guid: 'lateBookmark',
      url: 'https://late.test/',
      tags: ['x'],
    });
    await vi.advanceTimersByTimeAsync(1_001);
    created('lateBookmark', unfiled, 1, { url: 'https://late.test/' });
    await deltas();
    expect(find('lateBookmark')).not.toHaveProperty('tags');
    expect(bentoPlaces.getTree).not.toHaveBeenCalled();
  });

  it('drops only the held changes that waited too long, not a fresh one for the same node', async () => {
    const { store, deltas, placesChanged, created } = await setup();
    const find = (guid: string) => store.snapshot().nodes.find((n) => n.guid === guid);
    const url = 'https://sync.test/';

    placesChanged.fire({ kind: 'tags', guid: 'syncBookmark', url, tags: ['old'] });
    placesChanged.fire({
      kind: 'keyword',
      guid: 'syncBookmark',
      url,
      keywords: [{ keyword: 'old' }],
    });
    await vi.advanceTimersByTimeAsync(1_001);
    placesChanged.fire({ kind: 'tags', guid: 'syncBookmark', url, tags: ['fresh'] });
    created('syncBookmark', unfiled, 0, { url });
    await deltas();

    expect(find('syncBookmark')).toMatchObject({ tags: ['fresh'] });
    expect(find('syncBookmark')).not.toHaveProperty('keyword');
  });

  it('gives a new bookmark the tags and keyword that its URL already has', async () => {
    const { store, deltas, created } = await setup();

    created('twinOfGamma_', unfiled, 0, { url: 'https://gamma.test/' });
    const [change] = await deltas();

    const twin = store.snapshot().nodes.find((n) => n.guid === 'twinOfGamma_')!;
    expect(twin).toMatchObject({ tags: ['ui', 'ref'], keyword: 'g', keywords: [{ keyword: 'g' }] });
    // One URL, so the counts do not change.
    expect(change!.tags).toBeUndefined();
  });

  it('forgets a cached favicon when the page icon changes, and fetches it again if bookmarked', async () => {
    const { store, events, bentoPlaces, placesChanged } = await setup();
    const reply = vi.fn();
    await store.requestFavicons(['https://alpha.test/', 'https://elsewhere.test/'], reply);
    bentoPlaces.getFavicons.mockClear();

    placesChanged.fire({ kind: 'favicon', url: 'https://never-asked.test/' });
    placesChanged.fire({ kind: 'favicon', url: 'https://elsewhere.test/' });
    placesChanged.fire({ kind: 'favicon', url: 'https://alpha.test/' });
    await vi.advanceTimersByTimeAsync(0);

    // Only the bookmarked page that had been shown is fetched again, and pushed to the windows.
    expect(bentoPlaces.getFavicons).toHaveBeenCalledTimes(1);
    expect(bentoPlaces.getFavicons).toHaveBeenCalledWith(['https://alpha.test/'], 32);
    expect(events).toEqual([
      {
        type: 'bookmarks/favicons',
        entries: [
          { url: 'https://alpha.test/', dataUrl: 'data:image/png;base64,https://alpha.test/' },
        ],
      },
    ]);
    // The page that is not bookmarked is simply forgotten: asking again fetches it.
    bentoPlaces.getFavicons.mockClear();
    await store.requestFavicons(['https://elsewhere.test/'], reply);
    expect(bentoPlaces.getFavicons).toHaveBeenCalledTimes(1);
  });
});

describe('bursts and restores', () => {
  it('reads the tree again once a burst of more than 50 events has gone quiet', async () => {
    const { store, events, bentoPlaces, created } = await setup();
    bentoPlaces.getTree.mockClear();

    for (let i = 0; i < 51; i++) created(`burst${String(i).padStart(7, '0')}`, unfiled, i);
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual([]); // no per-event delta
    // Events keep pushing the read back.
    await vi.advanceTimersByTimeAsync(400);
    created('burstLate000', unfiled, 51);
    await vi.advanceTimersByTimeAsync(400);
    expect(bentoPlaces.getTree).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: 'bookmarks/snapshot', snapshot: store.snapshot() });
  });

  it('counts only events inside the 500 ms window', async () => {
    const { bentoPlaces, events, created } = await setup();

    for (let i = 0; i < 80; i++) {
      created(`slow${String(i).padStart(8, '0')}`, unfiled, i);
      await vi.advanceTimersByTimeAsync(20);
    }
    await vi.advanceTimersByTimeAsync(1000);

    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1); // only init
    expect(events.every((event) => event.type === 'bookmarks/changed')).toBe(true);
  });

  it('goes quiet when a restore begins and reads the tree when it succeeds', async () => {
    const { store, events, state, bentoPlaces, placesChanged, created } = await setup();
    bentoPlaces.getTree.mockClear();

    placesChanged.fire({ kind: 'restore', phase: 'begin' });
    created('restored0001', unfiled, 0);
    placesChanged.fire({
      kind: 'tags',
      guid: ALPHA,
      url: 'https://alpha.test/',
      tags: [],
      lastModified: 1,
    });
    state.nodes = [...sampleTree(), node('restored0001', unfiled, 0)];
    await vi.advanceTimersByTimeAsync(100);
    expect(events).toEqual([]);
    expect(bentoPlaces.getTree).not.toHaveBeenCalled();

    placesChanged.fire({ kind: 'restore', phase: 'success' });
    await vi.advanceTimersByTimeAsync(0);
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1);
    expect(guidsOf(store.snapshot().nodes)).toContain('restored0001');
    expect(events).toEqual([{ type: 'bookmarks/snapshot', snapshot: store.snapshot() }]);
  });

  it('reads the tree again once quiet when Sync gives nodes new GUIDs, once for several', async () => {
    const { store, events, state, bentoPlaces, placesChanged } = await setup();
    bentoPlaces.getTree.mockClear();

    placesChanged.fire({ kind: 'resync' });
    placesChanged.fire({ kind: 'resync' });
    state.nodes = sampleTree().map((n) => (n.guid === BETA ? { ...n, guid: 'betaDeduped1' } : n));
    await vi.advanceTimersByTimeAsync(499);
    expect(bentoPlaces.getTree).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1);
    expect(guidsOf(store.snapshot().nodes)).toContain('betaDeduped1');
    expect(guidsOf(store.snapshot().nodes)).not.toContain(BETA);
    expect(events).toEqual([{ type: 'bookmarks/snapshot', snapshot: store.snapshot() }]);
  });

  it('reads the tree again when Sync moves a node out of a folder it reported removed first', async () => {
    const { store, events, state, bentoPlaces, removed, moved } = await setup();
    bentoPlaces.getTree.mockClear();

    removed(DESIGN, toolbar, 0); // takes Beta out of the mirror with it
    moved(BETA, toolbar, 0, DESIGN, 1);
    state.nodes = sampleTree()
      .filter((n) => n.guid !== DESIGN && n.guid !== ALPHA)
      .map((n) => (n.guid === BETA ? { ...n, parentGuid: toolbar, index: 0 } : n));
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual([]); // the snapshot carries the dropped delta

    await vi.advanceTimersByTimeAsync(500);
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1);
    expect(store.snapshot().nodes.find((n) => n.guid === BETA)).toMatchObject({
      parentGuid: toolbar,
    });
    expect(events).toEqual([{ type: 'bookmarks/snapshot', snapshot: store.snapshot() }]);
  });

  it('reads again for a change to an unknown node or a node under an unknown folder, not during a read', async () => {
    const { state, bentoPlaces, bookmarks, created } = await setup();
    bentoPlaces.getTree.mockClear();

    bookmarks.onChanged.fire('unknownGuid1', { title: 'x' });
    await vi.advanceTimersByTimeAsync(500);
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(1);

    // An unknown node reported while that read runs only makes it read once more.
    bentoPlaces.getTree.mockImplementationOnce(async () => {
      bookmarks.onRemoved.fire('unknownGuid2', {
        parentId: toolbar,
        index: 0,
        node: { id: '', title: '' },
      });
      return {
        nodes: structuredClone(state.nodes),
        defaultFolderGuid: toolbar,
        showMobileRoot: false,
      };
    });
    created('orphan000001', 'unknownFoldr', 0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(3);
  });

  it('reads again when events arrive during a read', async () => {
    const { bentoPlaces, placesChanged, created } = await setup();
    bentoPlaces.getTree.mockClear();

    placesChanged.fire({ kind: 'restore', phase: 'success' });
    created('during000001', unfiled, 0); // the read in flight may predate this
    await vi.advanceTimersByTimeAsync(0);

    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(2);
  });
});

describe('writes', () => {
  it('creates through Places, says which GUID a request got, and writes nothing for bad input', async () => {
    const { store, bentoPlaces, deltas } = await setup();

    await store.create({
      requestId: 'request00001',
      parentGuid: toolbar,
      index: 1,
      nodeType: 'bookmark',
      title: 'New',
      url: 'javascript:alert(1)',
      tags: ['x'],
      keyword: 'n',
    });
    await store.create({ parentGuid: 'root________', nodeType: 'folder' });
    await store.create({ parentGuid: toolbar, nodeType: 'bookmark' });
    await store.create({
      parentGuid: toolbar,
      nodeType: 'separator',
      title: 'ignored',
      url: 'https://ignored.test/',
    });

    expect(bentoPlaces.create.mock.calls).toEqual([
      [
        {
          parentGuid: toolbar,
          index: 1,
          type: 'bookmark',
          title: 'New',
          url: 'javascript:alert(1)',
          tags: ['x'],
          keyword: 'n',
        },
      ],
      [{ parentGuid: toolbar, type: 'separator' }],
    ]);
    const changes = await deltas();
    expect(changes.flatMap((change) => change.created ?? [])).toEqual([
      { requestId: 'request00001', guids: ['inserted____'] },
    ]);
  });

  it('answers a refused or failed create or paste with nulls, so the view stops waiting', async () => {
    const { store, bentoPlaces, deltas } = await setup();
    bentoPlaces.create.mockRejectedValueOnce(new Error('bentoPlaces: nothing can go into a tag'));
    bentoPlaces.paste.mockRejectedValueOnce(new Error('the clipboard holds no bookmarks'));

    await store.create({ requestId: 'request00001', parentGuid: toolbar, nodeType: 'folder' });
    await store.create({
      requestId: 'request00002',
      parentGuid: 'root________',
      nodeType: 'folder',
    });
    await store.paste({ parentGuid: toolbar, index: null, requestId: 'pasteReq0001' });
    await store.paste({ parentGuid: ALPHA, index: null, requestId: 'pasteReq0002' });

    expect((await deltas()).flatMap((change) => change.created ?? [])).toEqual([
      { requestId: 'request00001', guids: [null] },
      { requestId: 'request00002', guids: [null] },
      { requestId: 'pasteReq0001', guids: [null] },
      { requestId: 'pasteReq0002', guids: [null] },
    ]);
  });

  it('keeps a request GUID answer for the delta after a full read', async () => {
    const { store, events, bentoPlaces, placesChanged } = await setup();
    bentoPlaces.create.mockImplementationOnce(async () => {
      placesChanged.fire({ kind: 'restore', phase: 'success' });
      return 'inserted____';
    });

    await store.create({ requestId: 'request00001', parentGuid: toolbar, nodeType: 'folder' });
    await vi.advanceTimersByTimeAsync(0);

    expect(events.map((event) => event.type)).toEqual(['bookmarks/snapshot', 'bookmarks/changed']);
    expect(events[1]).toMatchObject({
      change: { created: [{ requestId: 'request00001', guids: ['inserted____'] }] },
    });
  });

  it('runs writes in arrival order', async () => {
    const { store, bentoPlaces } = await setup();
    const order: string[] = [];
    bentoPlaces.create.mockImplementationOnce(async () => {
      await vi.advanceTimersByTimeAsync(50);
      order.push('create');
      return 'inserted____';
    });
    bentoPlaces.move.mockImplementationOnce(async () => void order.push('move'));

    void store.create({ parentGuid: toolbar, nodeType: 'folder' });
    await store.move({ guids: [ALPHA], parentGuid: menu, index: null });

    expect(order).toEqual(['create', 'move']);
  });

  it('edits title and URL in one call and refuses a root, a separator and a folder URL', async () => {
    const { store, bentoPlaces } = await setup();

    await store.update({ guid: ALPHA, title: 'A', url: 'https://a.test/' });
    await store.update({ guid: DESIGN, title: 'D' });
    await store.update({ guid: toolbar, title: 'nope' });
    await store.update({ guid: SEPARATOR, title: 'nope' });
    await store.update({ guid: DESIGN, url: 'https://folder.test/' });

    expect(bentoPlaces.edit.mock.calls).toEqual([
      [ALPHA, { title: 'A', url: 'https://a.test/' }],
      [DESIGN, { title: 'D' }],
    ]);
  });

  it('moves in the given order and appends for a null index', async () => {
    const { store, bentoPlaces } = await setup();

    await store.move({ guids: [GAMMA, ALPHA], parentGuid: menu, index: null });
    await store.move({ guids: [BETA], parentGuid: menu, index: 1 });
    await store.move({ guids: [toolbar], parentGuid: menu, index: 0 });

    expect(bentoPlaces.move.mock.calls).toEqual([
      [[GAMMA, ALPHA], menu, -1],
      [[BETA], menu, 1],
    ]);
  });

  it('moves a folder listed with its child as the folder alone, so the child stays inside', async () => {
    const { store, bentoPlaces } = await setup();

    await store.move({ guids: [DESIGN, ALPHA], parentGuid: menu, index: null });
    await store.move({ guids: [BETA, DESIGN], parentGuid: unfiled, index: 0 });

    expect(bentoPlaces.move.mock.calls).toEqual([
      [[DESIGN], menu, -1],
      [[DESIGN], unfiled, 0],
    ]);
  });

  it('removes only the top of a listed subtree, and refuses a root', async () => {
    const { store, bentoPlaces } = await setup();

    await store.remove({ guids: [ALPHA, DESIGN, GAMMA, BETA] });
    await store.remove({ guids: [GAMMA, unfiled] });

    expect(bentoPlaces.remove.mock.calls).toEqual([[[DESIGN, GAMMA]]]);
  });

  it('tags only bookmarked URLs, and sets keywords on a bookmark of the URL', async () => {
    const { store, bentoPlaces } = await setup();

    await store.setTags({ url: 'https://beta.test/', tags: ['a', 'b'] });
    await store.setTags({ url: 'https://nowhere.test/', tags: ['a'] });
    await store.tag({ urls: ['https://beta.test/', 'https://gamma.test/'], tags: ['t'] });
    await store.tag({ urls: ['https://beta.test/', 'https://nowhere.test/'], tags: ['t'] });
    await store.untag({ urls: ['https://alpha.test/'], tags: ['ui'] });
    await store.renameTag({ from: 'ui', to: 'design' });
    await store.setKeyword({ url: 'https://beta.test/', keyword: null });
    await store.setKeyword({ url: 'https://gamma.test/', keyword: 'h' });
    await store.setKeyword({ url: 'https://gamma.test/', keyword: null, previous: 'gg' });

    expect(bentoPlaces.setTags.mock.calls).toEqual([['https://beta.test/', ['a', 'b']]]);
    expect(bentoPlaces.tag.mock.calls).toEqual([
      [['https://beta.test/', 'https://gamma.test/'], ['t']],
    ]);
    expect(bentoPlaces.untag.mock.calls).toEqual([[['https://alpha.test/'], ['ui']]]);
    expect(bentoPlaces.renameTag.mock.calls).toEqual([['ui', 'design']]);
    // No keyword to remove for Beta; Gamma's shown keyword is the one replaced by default.
    expect(bentoPlaces.setKeyword.mock.calls).toEqual([
      [GAMMA, 'https://gamma.test/', 'h', 'g'],
      [GAMMA, 'https://gamma.test/', null, 'gg'],
    ]);
  });

  it("sorts a folder with Firefox's Sort by Name and refuses what is not a folder", async () => {
    const { store, bentoPlaces } = await setup();

    await store.sortByName({ parentGuid: DESIGN });
    await store.sortByName({ parentGuid: ALPHA });
    await store.sortByName({ parentGuid: 'root________' });

    expect(bentoPlaces.sortByName.mock.calls).toEqual([[DESIGN]]);
  });

  it('sets the default folder and sends it as a delta', async () => {
    const { store, deltas, bentoPlaces } = await setup();

    await store.setDefaultFolder({ guid: unfiled });

    expect(bentoPlaces.setDefaultFolder).toHaveBeenCalledWith(unfiled);
    expect(await deltas()).toEqual([{ defaultFolderGuid: unfiled }]);
    expect(store.snapshot().defaultFolderGuid).toBe(unfiled);
  });

  it('persists the view mode, the list columns and the sort together and sends each as a delta', async () => {
    const { store, deltas, state } = await setup();

    await store.setViewMode({ mode: 'list' });
    expect(await deltas()).toEqual([{ viewMode: 'list' }]);
    await store.setSort({ sort: { key: 'lastModified', direction: 'descending' } });
    expect(await deltas()).toEqual([{ sort: { key: 'lastModified', direction: 'descending' } }]);
    await store.setListColumns({ columns: ['tags', 'address'] });
    expect(await deltas()).toEqual([{ listColumns: ['address', 'tags'] }]);

    expect(state.stored['bento.bookmarks.ui.v1']).toEqual({
      viewMode: 'list',
      sort: { key: 'lastModified', direction: 'descending' },
      listColumns: ['address', 'tags'],
    });
    expect(store.snapshot()).toMatchObject({
      viewMode: 'list',
      sort: { key: 'lastModified', direction: 'descending' },
    });
  });

  it('refreshes the default folder when a snapshot is requested', async () => {
    const { store, deltas, state } = await setup();
    state.defaultFolder = menu; // Firefox's own star panel changed it

    const snapshot = (await store.requestSnapshot())!;

    expect(snapshot.defaultFolderGuid).toBe(menu);
    expect(await deltas()).toEqual([{ defaultFolderGuid: menu }]);
  });
});

describe('undo and redo', () => {
  it('sends where the shared undo stack stands after each write, undo and redo', async () => {
    const { store, deltas } = await setup();

    await store.move({ guids: [ALPHA], parentGuid: menu, index: null });
    expect(await deltas()).toEqual([{ undo: { canUndo: true, canRedo: false } }]);
    await store.undo({});
    expect(await deltas()).toEqual([{ undo: { canUndo: false, canRedo: true } }]);
    await store.redo();
    expect(await deltas()).toEqual([{ undo: { canUndo: true, canRedo: false } }]);
    expect(store.snapshot().undo).toEqual({ canUndo: true, canRedo: false });
  });

  it('reads the stack again after a delta, since a Library edit or undo causes one', async () => {
    const { store, deltas, stack, bentoPlaces, removed } = await setup();
    stack.undo.push(99); // the Library edited
    bentoPlaces.getUndoState.mockClear();

    removed(BETA, DESIGN, 1);
    await vi.advanceTimersByTimeAsync(1); // the undo read settles after the first delta
    const changes = await deltas();
    expect(bentoPlaces.getUndoState).toHaveBeenCalledTimes(1);
    expect(changes).toEqual([{ removed: [BETA] }, { undo: { canUndo: true, canRedo: false } }]);
    expect(store.snapshot().undo.canUndo).toBe(true);
  });

  it('remembers the step the removal names, not one another window added before the read', async () => {
    const { store, bentoPlaces, stack } = await setup();
    bentoPlaces.remove.mockImplementationOnce(async () => {
      stack.undo.push(stack.next++);
      const removal = stack.undo.at(-1)!;
      // The Library edits before tools reads the stack again.
      stack.undo.push(stack.next++);
      return removal;
    });

    await store.remove({ guids: [BETA], requestId: 'removal00001' });
    await store.undo({ requestId: 'removal00001' });

    expect(bentoPlaces.undo.mock.calls).toEqual([[1]]);
    expect(store.snapshot().undo).toEqual({ canUndo: true, canRedo: false });
  });

  it('undoes a removal by its request only while it is the top step', async () => {
    const { store, bentoPlaces } = await setup();

    await store.remove({ guids: [BETA], requestId: 'removal00001' });
    await store.move({ guids: [ALPHA], parentGuid: menu, index: null });
    await store.undo({ requestId: 'removal00001' });
    await store.undo({ requestId: 'unknown00001' });
    expect(bentoPlaces.undo.mock.calls).toEqual([[1]]);
    expect(bentoPlaces.undo.mock.results[0]!.value).resolves.toBe(false);

    await store.undo({}); // the move
    await store.undo({ requestId: 'removal00001' });
    expect(bentoPlaces.undo.mock.calls).toEqual([[1], [null], [1]]);
    expect(store.snapshot().undo).toEqual({ canUndo: false, canRedo: true });
  });

  it('applies a multi-node undo with the restored modified times, and redo removes them again', async () => {
    const { store, deltas, placesChanged, created, removed } = await setup();
    const find = (guid: string) => store.snapshot().nodes.find((n) => n.guid === guid);
    await store.remove({ guids: [DESIGN] });
    removed(DESIGN, toolbar, 0);
    await deltas();

    // Places' undo puts the folder back first, then its children, with their old dates; onCreated
    // knows only the added time, the `added` change brings the modified time (here, before the
    // folder's onCreated).
    await store.undo({});
    placesChanged.fire({ kind: 'added', guid: DESIGN, dateAdded: 1_000, lastModified: 9_000 });
    created(DESIGN, toolbar, 0, {
      type: 'folder',
      url: undefined,
      title: 'Design',
      dateAdded: 1_000,
    });
    created(ALPHA, DESIGN, 0, { url: 'https://alpha.test/', title: 'Alpha', dateAdded: 2_000 });
    created(BETA, DESIGN, 1, { url: 'https://beta.test/', title: 'Beta', dateAdded: 3_000 });
    placesChanged.fire({
      kind: 'added',
      guid: ALPHA,
      dateAdded: 2_000,
      lastModified: 8_000,
      url: 'https://alpha.test/',
      keywords: [],
      charset: 'Shift_JIS',
      visitCount: 3,
      lastVisitDate: 7_000,
    });
    const [change] = await deltas();

    expect(new Set(change!.upserts!.map((n) => n.guid))).toEqual(
      new Set([DESIGN, ALPHA, BETA, SEPARATOR, GAMMA]),
    );
    expect(find(DESIGN)).toMatchObject({ index: 0, lastModified: 9_000 });
    expect(find(ALPHA)).toMatchObject({
      parentGuid: DESIGN,
      dateAdded: 2_000,
      lastModified: 8_000,
      charset: 'Shift_JIS',
    });
    expect(find(BETA)).toMatchObject({ parentGuid: DESIGN, index: 1 });
    expect(change!.visits).toEqual([
      { url: 'https://alpha.test/', visitCount: 3, lastVisitDate: 7_000 },
    ]);

    await store.redo();
    removed(DESIGN, toolbar, 0);
    const [redone] = await deltas();
    expect([...redone!.removed!].sort()).toEqual([ALPHA, BETA, DESIGN].sort());
    expect(find(DESIGN)).toBeUndefined();
  });
});

describe('the manager off', () => {
  const OFF = { failed: true, message: 'the Bookmarks manager is off' };
  const listenerCounts = (fake: ReturnType<typeof installFakePlaces>) => [
    fake.bookmarks.onCreated.listenerCount,
    fake.bookmarks.onRemoved.listenerCount,
    fake.bookmarks.onMoved.listenerCount,
    fake.bookmarks.onChanged.listenerCount,
    fake.placesChanged.listenerCount,
  ];
  const pendingTree = (fake: ReturnType<typeof installFakePlaces>) => {
    let release = () => {};
    fake.bentoPlaces.getTree.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ nodes: sampleTree(), defaultFolderGuid: toolbar, showMobileRoot: false });
        }),
    );
    return () => release();
  };

  it('reads, listens to and writes nothing before init, and refuses every action', async () => {
    const fake = installFakePlaces();
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });

    expect(store.active).toBe(false);
    expect(await store.update({ guid: ALPHA, title: 'A' })).toEqual(OFF);
    expect(await store.open(GAMMA, vi.fn())).toEqual(OFF);
    expect(await store.requestSnapshot()).toBeNull();

    expect(listenerCounts(fake)).toEqual([0, 0, 0, 0, 0]);
    expect(fake.bentoPlaces.getTree).not.toHaveBeenCalled();
    expect(fake.bentoPlaces.canPaste).not.toHaveBeenCalled();
    expect(fake.bentoPlaces.edit).not.toHaveBeenCalled();
    expect(browser.storage.local.get).not.toHaveBeenCalled();
  });

  it('stop removes every listener, drops the mirror and refuses actions, and sends nothing', async () => {
    const fake = await setup();
    const { store, events, placesChanged } = fake;
    await store.requestFavicons(['https://alpha.test/'], vi.fn());
    expect(listenerCounts(fake)).toEqual([1, 1, 1, 1, 1]);

    store.stop();
    placesChanged.fire({
      kind: 'visit',
      url: 'https://alpha.test/',
      visitCount: 1,
      lastVisitDate: 1,
    });
    placesChanged.fire({ kind: 'favicon', url: 'https://alpha.test/' });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(listenerCounts(fake)).toEqual([0, 0, 0, 0, 0]);
    expect(store.active).toBe(false);
    expect(store.snapshot()).toMatchObject({
      status: 'loadFailed',
      nodes: [],
      tags: [],
      visits: [],
    });
    expect(await store.remove({ guids: [ALPHA] })).toEqual(OFF);
    expect(await store.copy({ guids: [ALPHA] })).toEqual(OFF);
    expect(fake.bentoPlaces.remove).not.toHaveBeenCalled();
    expect(fake.bentoPlaces.copy).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it('a start after a stop reads again, follows Places with one set of listeners and announces once', async () => {
    const fake = await setup();
    const { store, events } = fake;
    store.stop();
    fake.bentoPlaces.getTree.mockClear();

    await store.init({ announce: true });
    await store.init({ announce: true });

    expect(fake.bentoPlaces.getTree).toHaveBeenCalledTimes(1);
    expect(listenerCounts(fake)).toEqual([1, 1, 1, 1, 1]);
    expect(events).toEqual([
      { type: 'bookmarks/snapshot', snapshot: expect.objectContaining({ status: 'ready' }) },
    ]);
    expect(store.snapshot().nodes).toHaveLength(10);
  });

  it('a stop during the first read leaves the store off, with nothing sent or listened to', async () => {
    const fake = installFakePlaces();
    const release = pendingTree(fake);
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const events: BookmarksEvent[] = [];
    store.onEvent((event) => events.push(event));
    const first = store.init({ announce: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.bentoPlaces.getTree).toHaveBeenCalledTimes(1);
    const update = store.update({ guid: ALPHA, title: 'A' });

    store.stop();
    release();
    await first;

    expect(await update).toEqual(OFF);
    expect(store.snapshot().status).toBe('loadFailed');
    expect(store.active).toBe(false);
    expect(listenerCounts(fake)).toEqual([0, 0, 0, 0, 0]);
    expect(events).toEqual([]);
    expect(fake.bentoPlaces.edit).not.toHaveBeenCalled();
  });

  it('on, off and on again during the first read ends ready once, with one set of listeners', async () => {
    const fake = installFakePlaces();
    const release = pendingTree(fake);
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const events: BookmarksEvent[] = [];
    store.onEvent((event) => events.push(event));
    const first = store.init({ announce: true });
    await vi.advanceTimersByTimeAsync(0);

    store.stop();
    const second = store.init({ announce: true });
    // A request made meanwhile waits for the newer read, not the stale one.
    const requested = store.requestSnapshot();
    await second;
    release();
    await first;

    expect((await requested)?.status).toBe('ready');
    expect(store.snapshot().status).toBe('ready');
    expect(listenerCounts(fake)).toEqual([1, 1, 1, 1, 1]);
    expect(events.filter((event) => event.type === 'bookmarks/snapshot')).toHaveLength(1);
    expect(fake.bentoPlaces.getTree).toHaveBeenCalledTimes(2);
  });

  it('refuses a write queued behind a running one at a stop, and the running one sends nothing', async () => {
    const { store, bentoPlaces, events, deltas } = await setup();
    let finishCreate = () => {};
    bentoPlaces.create.mockImplementationOnce(
      () => new Promise<string>((resolve) => (finishCreate = () => resolve('inserted____'))),
    );
    const create = store.create({
      requestId: 'request00001',
      parentGuid: toolbar,
      nodeType: 'folder',
      title: 'F',
    });
    const update = store.update({ guid: ALPHA, title: 'A' });
    await vi.advanceTimersByTimeAsync(0);

    store.stop();
    finishCreate();

    expect(await create).toBeNull();
    expect(await update).toEqual(OFF);
    expect(bentoPlaces.edit).not.toHaveBeenCalled();
    expect(await deltas()).toEqual([]);
    expect(events).toEqual([]);
    // Nor once the manager is on again.
    await store.init();
    expect(await deltas()).toEqual([]);
  });

  it('is loading during a runtime start, and a request made then answers the newer read', async () => {
    const fake = await setup();
    const { store, bentoPlaces } = fake;
    let finishFolder = () => {};
    bentoPlaces.getDefaultFolder.mockImplementationOnce(
      () => new Promise<string>((resolve) => (finishFolder = () => resolve(toolbar))),
    );
    const requested = store.requestSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.loading).toBe(false);

    // Off and on again while the request reads the default folder.
    store.stop();
    const release = pendingTree(fake);
    const start = store.init({ announce: true });
    expect(store.loading).toBe(true);
    finishFolder();
    await vi.advanceTimersByTimeAsync(0);
    release();
    await start;

    expect(store.loading).toBe(false);
    expect((await requested)?.status).toBe('ready');
  });

  it('refuses a saveTabs whose tabs were read across a stop, and creates nothing', async () => {
    const { store, state, bentoPlaces } = await setup();
    state.tabs.set(1, { id: 1, url: 'https://one.test/', title: 'One' });
    let finishTab = () => {};
    vi.mocked(browser.tabs.get).mockImplementationOnce(
      () =>
        new Promise(
          (resolve) => (finishTab = () => resolve(state.tabs.get(1) as browser.tabs.Tab)),
        ),
    );
    const save = store.saveTabs({ parentGuid: toolbar, index: null, tabIds: [1] });
    await vi.advanceTimersByTimeAsync(0);

    store.stop();
    finishTab();

    expect(await save).toEqual(OFF);
    expect(bentoPlaces.createBookmarks).not.toHaveBeenCalled();
  });

  it('refuses an openAll that read the warning count across a stop, and opens nothing', async () => {
    const { store, bentoPlaces } = await setup();
    let finishOptions = () => {};
    bentoPlaces.getOpenOptions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOptions = () => resolve({ warnOnOpen: true, maxOpenBeforeWarn: 15 });
        }),
    );
    const sink = vi.fn();
    const open = store.openAll({ parentGuid: DESIGN }, sink);
    await vi.advanceTimersByTimeAsync(0);

    store.stop();
    finishOptions();

    expect(await open).toEqual(OFF);
    expect(sink).not.toHaveBeenCalled();
  });

  it('does not read again when a quiet timer armed before the stop fires', async () => {
    const { store, bentoPlaces, placesChanged, events } = await setup();
    placesChanged.fire({ kind: 'restore', phase: 'begin' });
    bentoPlaces.getTree.mockClear();

    store.stop();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(bentoPlaces.getTree).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});

describe('visits and Mobile Bookmarks', () => {
  it('reads the visits with the tree and follows visits to bookmarked pages only', async () => {
    const fake = installFakePlaces();
    fake.state.visits = [{ url: 'https://alpha.test/', visitCount: 2, lastVisitDate: 5 }];
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const events: BookmarksEvent[] = [];
    store.onEvent((event) => events.push(event));
    await store.init();
    expect(store.snapshot().visits).toEqual(fake.state.visits);

    fake.placesChanged.fire({
      kind: 'visit',
      url: 'https://beta.test/',
      visitCount: 1,
      lastVisitDate: 9,
    });
    fake.placesChanged.fire({
      kind: 'visit',
      url: 'https://elsewhere.test/',
      visitCount: 1,
      lastVisitDate: 9,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(events).toEqual([
      {
        type: 'bookmarks/changed',
        change: { visits: [{ url: 'https://beta.test/', visitCount: 1, lastVisitDate: 9 }] },
      },
    ]);
  });

  it('reads the visits again when history is cleared and reports the pages that lost them', async () => {
    const { store, deltas, state, placesChanged } = await setup();
    placesChanged.fire({
      kind: 'visit',
      url: 'https://alpha.test/',
      visitCount: 4,
      lastVisitDate: 9,
    });
    await deltas();

    state.visits = [];
    placesChanged.fire({ kind: 'visitsChanged' });
    await vi.advanceTimersByTimeAsync(0);
    expect(await deltas()).toEqual([
      { visits: [{ url: 'https://alpha.test/', visitCount: 0, lastVisitDate: null }] },
    ]);
    expect(store.snapshot().visits).toEqual([]);
  });

  it('keeps a visit Places reported while the tree was being read over the older count', async () => {
    const fake = installFakePlaces();
    fake.state.visits = [{ url: 'https://alpha.test/', visitCount: 2, lastVisitDate: 5 }];
    const { getTree } = fake.bentoPlaces;
    let finishTree = () => {};
    getTree.mockImplementationOnce(async () => {
      const tree = await getTree.getMockImplementation()!();
      await new Promise<void>((resolve) => (finishTree = resolve));
      return tree;
    });
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const loading = store.init();
    await vi.advanceTimersByTimeAsync(0);

    // After the visits query, before the tree is in.
    fake.placesChanged.fire({
      kind: 'visit',
      url: 'https://alpha.test/',
      visitCount: 3,
      lastVisitDate: 8,
    });
    finishTree();
    await loading;

    expect(store.snapshot().visits).toEqual([
      { url: 'https://alpha.test/', visitCount: 3, lastVisitDate: 8 },
    ]);
  });

  it('keeps a visit Places reported while the first load read the preferences and clipboard', async () => {
    const fake = installFakePlaces();
    fake.state.visits = [{ url: 'https://alpha.test/', visitCount: 2, lastVisitDate: 5 }];
    let finishClipboard = () => {};
    fake.bentoPlaces.canPaste.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finishClipboard = () => resolve(false))),
    );
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const loading = store.init();
    await vi.advanceTimersByTimeAsync(0);

    // Places has the visit by now, and reports it while the clipboard is read.
    const visit = { url: 'https://alpha.test/', visitCount: 3, lastVisitDate: 8 };
    fake.state.visits = [visit];
    fake.placesChanged.fire({ kind: 'visit', ...visit });
    finishClipboard();
    await loading;

    expect(store.snapshot().visits).toEqual([visit]);
  });

  it('reads the visits again when history is removed while the tree is being read', async () => {
    const fake = installFakePlaces();
    fake.state.visits = [{ url: 'https://alpha.test/', visitCount: 2, lastVisitDate: 5 }];
    const { getTree, getVisits } = fake.bentoPlaces;
    let finishTree = () => {};
    getTree.mockImplementationOnce(async () => {
      const tree = await getTree.getMockImplementation()!();
      await new Promise<void>((resolve) => (finishTree = resolve));
      return tree;
    });
    const store = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
    const loading = store.init();
    await vi.advanceTimersByTimeAsync(0);

    fake.state.visits = [];
    fake.placesChanged.fire({ kind: 'visitsChanged' });
    finishTree();
    await loading;

    expect(getVisits).toHaveBeenCalledTimes(2);
    expect(store.snapshot().visits).toEqual([]);
  });

  it('shows Mobile Bookmarks when Sync sets the pref', async () => {
    const { store, deltas, placesChanged } = await setup();

    placesChanged.fire({ kind: 'mobile', show: true });

    expect(await deltas()).toEqual([{ showMobileRoot: true }]);
    expect(store.snapshot().showMobileRoot).toBe(true);
  });
});

describe('saveTabs', () => {
  it('saves savable tabs in order as one call, with a GUID or null per tab id', async () => {
    const { store, state, bentoPlaces, deltas } = await setup();
    state.tabs.set(1, { id: 1, url: 'https://one.test/', title: 'One' });
    state.tabs.set(2, { id: 2, url: 'moz-extension://x/shell.html', title: 'Shell' });
    state.tabs.set(3, { id: 3, url: 'https://three.test/', title: '  ' });
    state.tabs.set(4, { id: 4, url: 'https://secret.test/', incognito: true });
    state.tabs.set(5, { id: 5, url: 'about:preferences', title: 'Settings' });
    state.tabs.set(6, { id: 6, url: 'javascript:alert(1)' });
    state.tabs.set(7, { id: 7, url: 'file:///tmp/a.html', title: 'File' });

    await store.saveTabs({
      parentGuid: DESIGN,
      index: 1,
      tabIds: [1, 2, 3, 4, 5, 6, 99, 7, 1],
      requestId: 'request00001',
    });

    expect(bentoPlaces.createBookmarks.mock.calls).toEqual([
      [
        DESIGN,
        1,
        [
          { title: 'One', url: 'https://one.test/' },
          { title: 'https://three.test/', url: 'https://three.test/' },
          { title: 'Settings', url: 'about:preferences' },
          { title: 'File', url: 'file:///tmp/a.html' },
        ],
      ],
    ]);
    const [change] = await deltas();
    expect(change!.created).toEqual([
      {
        requestId: 'request00001',
        guids: [
          'inserted0000',
          null,
          'inserted0001',
          null,
          'inserted0002',
          null,
          null,
          'inserted0003',
          null,
        ],
      },
    ]);
  });

  it('cuts a title over the limit instead of failing the batch', async () => {
    const { store, state, bentoPlaces } = await setup();
    state.tabs.set(1, { id: 1, url: 'https://long.test/', title: 'x'.repeat(5000) });
    state.tabs.set(2, { id: 2, url: 'https://two.test/', title: 'Two' });

    await store.saveTabs({ parentGuid: DESIGN, index: null, tabIds: [1, 2] });

    expect(bentoPlaces.createBookmarks.mock.calls).toEqual([
      [
        DESIGN,
        -1,
        [
          { title: 'x'.repeat(BOOKMARK_LIMITS.title), url: 'https://long.test/' },
          { title: 'Two', url: 'https://two.test/' },
        ],
      ],
    ]);
  });

  it('appends for a null index and calls nothing when no tab can be saved', async () => {
    const { store, state, bentoPlaces } = await setup();
    state.tabs.set(1, { id: 1, url: 'https://one.test/', title: 'One' });
    state.tabs.set(2, { id: 2, url: 'chrome://browser/content/' });

    await store.saveTabs({ parentGuid: DESIGN, index: null, tabIds: [1] });
    await store.saveTabs({ parentGuid: DESIGN, index: null, tabIds: [2] });

    expect(bentoPlaces.createBookmarks.mock.calls).toEqual([
      [DESIGN, -1, [{ title: 'One', url: 'https://one.test/' }]],
    ]);
  });
});

describe('opening', () => {
  it('opens an openable bookmark and nothing else', async () => {
    const { store, created } = await setup();
    created('placeQuery01', unfiled, 0, { url: 'place:sort=8&maxResults=10' });
    created('bookmarklet1', unfiled, 1, { url: 'javascript:void(0)' });
    const opened: string[][] = [];
    const sink = (urls: string[]) => void opened.push(urls);

    await store.open(GAMMA, sink);
    await store.open(DESIGN, sink);
    await store.open(SEPARATOR, sink);
    await store.open('placeQuery01', sink);
    await store.open('bookmarklet1', sink);

    expect(opened).toEqual([['https://gamma.test/']]);
  });

  it("opens a folder's or a list's openable bookmarks in order, up to 500, in one call", async () => {
    const kids = Array.from({ length: 510 }, (_, i) =>
      node(`open${String(i).padStart(8, '0')}`, menu, i, {
        url:
          i === 1
            ? 'javascript:void(0)'
            : i === 2
              ? 'chrome://browser/content/'
              : `https://p${i}.test/`,
      }),
    );
    const { store } = await setup({ nodes: [...sampleTree(), ...kids], tags: [] });
    const opened: string[][] = [];
    const sink = (urls: string[]) => void opened.push(urls);

    // 500 is past Firefox's warning count: only a confirmed open goes.
    await store.openAll({ parentGuid: menu }, sink);
    expect(opened).toEqual([]);
    await store.openAll({ parentGuid: menu }, sink, true);
    await store.openAll({ guids: [GAMMA, DESIGN, 'unknownGuid1', SEPARATOR, ALPHA] }, sink);

    expect(opened[0]).toHaveLength(500);
    expect(opened[0]!.slice(0, 3)).toEqual([
      'https://p0.test/',
      'https://p3.test/',
      'https://p4.test/',
    ]);
    expect(opened[1]).toEqual(['https://gamma.test/', 'https://alpha.test/']);
  });

  it('answers prepareOpen with the count and the warning threshold', async () => {
    const { store, bentoPlaces } = await setup();
    const answers: BookmarksOpenPrepared[] = [];

    await store.prepareOpen('request00001', { parentGuid: DESIGN }, (p) => answers.push(p));
    bentoPlaces.getOpenOptions.mockResolvedValueOnce({
      warnOnOpen: false,
      maxOpenBeforeWarn: 15,
    });
    await store.prepareOpen('request00002', { guids: [GAMMA] }, (p) => answers.push(p));

    expect(answers).toEqual([
      { requestId: 'request00001', count: 2, capped: false, warnAt: 15 },
      { requestId: 'request00002', count: 1, capped: false, warnAt: null },
    ]);
  });

  it('refuses an unconfirmed open at the warning count, as Firefox asks at it', async () => {
    const { store, bentoPlaces } = await setup();
    const opened: string[][] = [];
    const sink = (urls: string[]) => void opened.push(urls);
    bentoPlaces.getOpenOptions.mockResolvedValue({ warnOnOpen: true, maxOpenBeforeWarn: 2 });

    await store.openAll({ parentGuid: DESIGN }, sink);
    await store.openAll({ guids: [GAMMA] }, sink);
    expect(opened).toEqual([['https://gamma.test/']]);

    await store.openAll({ parentGuid: DESIGN }, sink, true);
    expect(opened).toHaveLength(2);
  });

  it('says when the cap cut what a folder would open', async () => {
    const kids = Array.from({ length: 501 }, (_, i) =>
      node(`many${String(i).padStart(8, '0')}`, menu, i, { url: `https://m${i}.test/` }),
    );
    const { store } = await setup({ nodes: [...sampleTree(), ...kids], tags: [] });
    const answers: BookmarksOpenPrepared[] = [];
    await store.prepareOpen('request00003', { parentGuid: menu }, (p) => answers.push(p));
    expect(answers[0]).toMatchObject({ count: 500, capped: true });
  });
});

describe('favicons', () => {
  it('answers cached icons at once and fetches the rest in one batch', async () => {
    const { store, bentoPlaces } = await setup();
    const sent: BookmarkFavicon[][] = [];
    const reply = (event: BookmarksEvent) =>
      event.type === 'bookmarks/favicons' && sent.push(event.entries);
    const urls = Array.from({ length: 64 }, (_, i) => `https://f${i}.test/`);

    await store.requestFavicons(urls, reply);
    expect(bentoPlaces.getFavicons).toHaveBeenCalledTimes(1);
    expect(bentoPlaces.getFavicons.mock.calls[0]![1]).toBe(32);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toHaveLength(64);

    sent.length = 0;
    bentoPlaces.getFavicons.mockClear();
    await store.requestFavicons([urls[0]!, 'https://new.test/', urls[0]!], reply);
    expect(bentoPlaces.getFavicons).toHaveBeenCalledWith(['https://new.test/'], 32);
    expect(sent.map((entries) => entries.map((e) => e.url))).toEqual([
      [urls[0]],
      ['https://new.test/'],
    ]);
  });

  it('keeps a page without an icon as a known null', async () => {
    const { store, bentoPlaces } = await setup();
    bentoPlaces.getFavicons.mockResolvedValueOnce([{ url: 'https://none.test/', dataUrl: null }]);
    const reply = vi.fn();

    await store.requestFavicons(['https://none.test/'], reply);
    await store.requestFavicons(['https://none.test/'], reply);

    expect(bentoPlaces.getFavicons).toHaveBeenCalledTimes(1);
    expect(reply).toHaveBeenLastCalledWith({
      type: 'bookmarks/favicons',
      entries: [{ url: 'https://none.test/', dataUrl: null }],
    });
  });
});

describe('clipboard', () => {
  it('copies the top nodes in order, keeps a cut until it is pasted, and sends the clipboard', async () => {
    const { store, bentoPlaces, deltas } = await setup();
    expect(store.snapshot().clipboard).toEqual({ canPaste: false, cut: [] });

    await store.cut({ guids: [GAMMA, ALPHA, DESIGN, GAMMA] });
    // Alpha goes with Design; a repeat counts once.
    expect(bentoPlaces.copy.mock.calls).toEqual([[[GAMMA, DESIGN], true]]);
    expect((await deltas()).at(-1)?.clipboard).toEqual({ canPaste: true, cut: [GAMMA, DESIGN] });

    // A paste that moved nothing leaves the cut where it is.
    bentoPlaces.paste.mockResolvedValueOnce({
      guids: [],
      invalid: [],
      cut: true,
      cleared: false,
      undoId: null,
    });
    await store.paste({ parentGuid: unfiled, index: null });
    expect(store.snapshot().clipboard.cut).toEqual([GAMMA, DESIGN]);

    // A paste that moved a cut while the clipboard changed (the same nodes cut again) leaves it.
    bentoPlaces.paste.mockResolvedValueOnce({
      guids: [GAMMA, DESIGN],
      invalid: [],
      cut: true,
      cleared: false,
      undoId: null,
    });
    await store.paste({ parentGuid: unfiled, index: null });
    expect(store.snapshot().clipboard.cut).toEqual([GAMMA, DESIGN]);

    bentoPlaces.paste.mockResolvedValueOnce({
      guids: [GAMMA, DESIGN],
      invalid: [],
      cut: true,
      cleared: true,
      undoId: null,
    });
    await store.paste({ parentGuid: unfiled, index: null, requestId: 'pasteReq0001' });
    expect(bentoPlaces.paste.mock.calls).toEqual([
      [unfiled, -1],
      [unfiled, -1],
      [unfiled, -1],
    ]);
    const change = (await deltas()).find((each) => each.created);
    expect(change?.created).toEqual([{ requestId: 'pasteReq0001', guids: [GAMMA, DESIGN] }]);
    expect(store.snapshot().clipboard.cut).toEqual([]);
  });

  it('answers the addresses a paste could not read beside its GUIDs', async () => {
    const { store, bentoPlaces, deltas } = await setup();
    bentoPlaces.paste.mockResolvedValueOnce({
      guids: ['pasted000001'],
      invalid: ['nope'],
      cut: false,
      cleared: false,
      undoId: null,
    });
    await store.paste({ parentGuid: DESIGN, index: 1, requestId: 'pasteReq0002' });
    const change = (await deltas()).find((each) => each.created);
    expect(change?.created).toEqual([
      { requestId: 'pasteReq0002', guids: ['pasted000001'], invalid: ['nope'] },
    ]);
  });

  it('refuses roots, unknown nodes and targets that are not folders', async () => {
    const { store, bentoPlaces } = await setup();
    await store.copy({ guids: [toolbar] });
    await store.cut({ guids: ['missing00000'] });
    await store.paste({ parentGuid: ALPHA, index: null });
    await store.paste({ parentGuid: 'root________', index: null });
    await store.paste({ parentGuid: 'tags________', index: null });
    expect(bentoPlaces.copy).not.toHaveBeenCalled();
    expect(bentoPlaces.paste).not.toHaveBeenCalled();
  });

  it('forgets the cut when something else takes the clipboard, and refreshes on request', async () => {
    const { store, state, placesChanged, deltas } = await setup();
    await store.cut({ guids: [ALPHA] });
    await deltas();
    state.canPaste = true;
    placesChanged.fire({ kind: 'clipboard' });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.snapshot().clipboard).toEqual({ canPaste: true, cut: [] });

    state.canPaste = false;
    await store.refreshClipboard();
    expect((await deltas()).at(-1)?.clipboard).toEqual({ canPaste: false, cut: [] });
  });
});

describe('files', () => {
  const WINDOW = 3;

  it('answers every file action to the asking window', async () => {
    const { store, bentoPlaces } = await setup();
    const replies: unknown[] = [];
    const reply = (result: unknown) => void replies.push(result);
    bentoPlaces.exportHtml.mockResolvedValueOnce('cancelled');
    await store.exportHtml('request00001', WINDOW, reply);
    await store.backup('request00002', WINDOW, reply);
    bentoPlaces.listBackups.mockResolvedValueOnce([
      { name: 'bookmarks-2026-12-01.json', date: 1, count: null, size: 2 },
    ]);
    await store.listBackups('request00003', reply);
    bentoPlaces.importHtml.mockRejectedValueOnce(new Error('broken'));
    await store.importHtml('request00004', WINDOW, reply);
    // Without the asking window no dialog shows.
    await store.backup('request00009', null, reply);
    expect(bentoPlaces.backup).toHaveBeenCalledTimes(1);
    expect(bentoPlaces.backup).toHaveBeenCalledWith(WINDOW);
    expect(replies).toEqual([
      { requestId: 'request00001', operation: 'exportHtml', outcome: 'cancelled' },
      { requestId: 'request00002', operation: 'backup', outcome: 'done' },
      {
        requestId: 'request00003',
        operation: 'listBackups',
        outcome: 'done',
        backups: [{ name: 'bookmarks-2026-12-01.json', date: 1, count: null, size: 2 }],
      },
      { requestId: 'request00004', operation: 'importHtml', outcome: 'failed' },
      { requestId: 'request00009', operation: 'backup', outcome: 'failed' },
    ]);
  });

  it('answers a picked restore file with its name and token, or why not', async () => {
    const { store, bentoPlaces } = await setup();
    const replies: unknown[] = [];
    const reply = (result: unknown) => void replies.push(result);
    await store.chooseRestoreFile('request00010', WINDOW, reply);
    bentoPlaces.chooseRestoreFile.mockResolvedValueOnce({ outcome: 'invalidFile' });
    await store.chooseRestoreFile('request00011', WINDOW, reply);
    expect(bentoPlaces.chooseRestoreFile).toHaveBeenCalledWith(WINDOW);
    expect(replies).toEqual([
      {
        requestId: 'request00010',
        operation: 'chooseRestoreFile',
        outcome: 'picked',
        file: { token: 'file-1', name: 'bookmarks.json' },
      },
      { requestId: 'request00011', operation: 'chooseRestoreFile', outcome: 'invalidFile' },
    ]);
  });

  it('refuses a restore without confirmation', async () => {
    const { store, bentoPlaces } = await setup();
    const replies: unknown[] = [];
    const unconfirmed = { requestId: 'request00005', confirmed: false } as unknown as {
      requestId: string;
      confirmed: true;
    };
    await store.restoreBackup(unconfirmed, WINDOW, (result) => void replies.push(result));
    expect(bentoPlaces.restore).not.toHaveBeenCalled();
    expect(replies).toEqual([
      { requestId: 'request00005', operation: 'restoreBackup', outcome: 'failed' },
    ]);

    await store.restoreBackup(
      { requestId: 'request00006', confirmed: true, backup: 'bookmarks-2026-12-01.json' },
      WINDOW,
      () => {},
    );
    expect(bentoPlaces.restore.mock.calls).toEqual([
      [true, 'bookmarks-2026-12-01.json', null, WINDOW],
    ]);
  });

  it('reads the whole tree after an import or restore, even without the restore topics', async () => {
    const { store, state, bentoPlaces, events } = await setup();
    state.nodes = [...sampleTree(), node('imported0001', unfiled, 0)];
    await store.importHtml('request00007', WINDOW, () => {});
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(2);
    expect(guidsOf(store.snapshot().nodes)).toContain('imported0001');
    expect(events.some((event) => event.type === 'bookmarks/snapshot')).toBe(true);

    bentoPlaces.restore.mockResolvedValueOnce('cancelled');
    await store.restoreBackup(
      { requestId: 'request00008', confirmed: true, file: 'file-1' },
      WINDOW,
      () => {},
    );
    expect(bentoPlaces.restore.mock.calls).toEqual([[true, null, 'file-1', WINDOW]]);
    expect(bentoPlaces.getTree).toHaveBeenCalledTimes(2);
  });
});
