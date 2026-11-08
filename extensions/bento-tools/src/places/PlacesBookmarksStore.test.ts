import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookmarkFavicon, BookmarksChange, PlacesNode } from '@shared/protocol';
import { PlacesBookmarksStore, sortedByName, type BookmarksEvent } from './PlacesBookmarksStore';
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
  it('mirrors the tree, tags, default folder, saved panels folder and view mode', async () => {
    const { store, state } = await setup();
    state.stored['bento.bookmarks.ui.v1'] = { viewMode: 'list' };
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
    expect(fresh.snapshot().viewMode).toBe('list');
    expect(fresh.snapshot().savedPanelsFolderGuid).toBeNull();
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
    expect(fake.bentoPlaces.insert).not.toHaveBeenCalled();
    expect(fake.bentoPlaces.remove).not.toHaveBeenCalled();

    const snapshot = await store.requestSnapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.nodes).toHaveLength(10);
    // The other windows learn of the recovery too.
    expect(events).toEqual([{ type: 'bookmarks/snapshot', snapshot }]);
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
    let answer: (meta: { tags: string[]; keyword: string | null; postData?: string }) => void;
    bentoPlaces.fetchUrlMeta.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const gamma = () => store.snapshot().nodes.find((n) => n.guid === GAMMA)!;

    // keywords.reassign clears the new URL's keywords, then reports the moved one, then the URL.
    const url = 'https://moved.test/';
    placesChanged.fire({ kind: 'keyword', guid: GAMMA, url, keyword: '' });
    placesChanged.fire({ kind: 'keyword', guid: GAMMA, url, keyword: 'g', postData: 'q=%s' });
    bookmarks.onChanged.fire(GAMMA, { title: 'Gamma', url });
    await deltas();
    expect(gamma()).toMatchObject({ url, keyword: 'g', postData: 'q=%s' });

    // A tags change after the URL change is newer than the answer and stays.
    placesChanged.fire({ kind: 'tags', guid: GAMMA, url, tags: ['later'], lastModified: 9 });
    answer!({ tags: ['stale'], keyword: 'g', postData: 'q=%s' });
    await deltas();
    expect(gamma()).toMatchObject({ url, tags: ['later'], keyword: 'g', postData: 'q=%s' });
  });

  it('keeps a field that changed and changed back while the new URL was being read', async () => {
    const { store, deltas, bookmarks, bentoPlaces, placesChanged } = await setup();
    type Meta = { tags: string[]; keyword: string | null; postData?: string };
    const answers: ((meta: Meta) => void)[] = [];
    bentoPlaces.fetchUrlMeta.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const gamma = () => store.snapshot().nodes.find((n) => n.guid === GAMMA)!;

    // Tags change and change back; the stale answer's tags stay out, its keyword goes in.
    const first = 'https://first.test/';
    bookmarks.onChanged.fire(GAMMA, { title: 'Gamma', url: first });
    placesChanged.fire({ kind: 'tags', guid: GAMMA, url: first, tags: ['temporary'] });
    placesChanged.fire({ kind: 'tags', guid: GAMMA, url: first, tags: ['ui', 'ref'] });
    answers[0]!({ tags: ['stale'], keyword: 'k', postData: 'k=%s' });
    await deltas();
    expect(gamma()).toMatchObject({ tags: ['ui', 'ref'], keyword: 'k', postData: 'k=%s' });

    // The keyword and its POST data do the same; the answer's tags go in.
    const second = 'https://second.test/';
    bookmarks.onChanged.fire(GAMMA, { title: 'Gamma', url: second });
    placesChanged.fire({ kind: 'keyword', guid: GAMMA, url: second, keyword: 'temporary' });
    placesChanged.fire({
      kind: 'keyword',
      guid: GAMMA,
      url: second,
      keyword: 'k',
      postData: 'k=%s',
    });
    answers[1]!({ tags: ['fresh'], keyword: 'stale', postData: 'stale=%s' });
    await deltas();
    expect(gamma()).toMatchObject({ tags: ['fresh'], keyword: 'k', postData: 'k=%s' });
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
    placesChanged.fire({ kind: 'keyword', guid: BETA, url: 'https://beta.test/', keyword: 'b' });
    placesChanged.fire({ kind: 'keyword', guid: GAMMA, url: 'https://gamma.test/', keyword: '' });
    placesChanged.fire({ kind: 'time', guid: ALPHA, dateAdded: 5, lastModified: 6 });
    const [change] = await deltas();

    const byGuid = new Map(store.snapshot().nodes.map((n) => [n.guid, n]));
    expect(byGuid.get(BETA)).toMatchObject({
      tags: ['ref', 'new'],
      keyword: 'b',
      lastModified: 1_800_000_000_000,
    });
    expect(byGuid.get(GAMMA)!.keyword).toBeUndefined();
    expect(byGuid.get(ALPHA)).toMatchObject({ dateAdded: 5, lastModified: 6 });
    expect(change!.tags).toEqual([
      { name: 'new', count: 1 },
      { name: 'ref', count: 2 },
      { name: 'ui', count: 2 },
    ]);
  });

  it("keeps a keyword's POST data beside it and drops it with the keyword", async () => {
    const { store, deltas, placesChanged } = await setup();
    const beta = () => store.snapshot().nodes.find((n) => n.guid === BETA)!;
    const url = 'https://beta.test/';

    placesChanged.fire({ kind: 'keyword', guid: BETA, url, keyword: 'b', postData: 'q=%s' });
    await deltas();
    expect(beta()).toMatchObject({ keyword: 'b', postData: 'q=%s' });

    placesChanged.fire({ kind: 'keyword', guid: BETA, url, keyword: '' });
    await deltas();
    expect(beta()).not.toHaveProperty('keyword');
    expect(beta()).not.toHaveProperty('postData');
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
      keyword: 'sk',
      postData: 'q=%s',
    });
    expect(await deltas()).toEqual([]);
    created('syncBookmark', unfiled, 0, { url });
    await deltas();
    expect(find('syncBookmark')).toMatchObject({
      tags: ['s'],
      keyword: 'sk',
      postData: 'q=%s',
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
    placesChanged.fire({ kind: 'keyword', guid: 'syncBookmark', url, keyword: 'old' });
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
    expect(twin).toMatchObject({ tags: ['ui', 'ref'], keyword: 'g' });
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
      return { nodes: structuredClone(state.nodes), defaultFolderGuid: toolbar };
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
  it('creates with the client GUID, refuses a GUID that exists, and writes nothing for bad input', async () => {
    const { store, bentoPlaces } = await setup();

    await store.create({
      guid: 'clientGuid01',
      parentGuid: toolbar,
      index: 1,
      nodeType: 'bookmark',
      title: 'New',
      url: 'https://new.test/',
      tags: ['x'],
    });
    await store.create({ guid: ALPHA, parentGuid: toolbar, nodeType: 'folder', title: 'dup' });
    await store.create({ parentGuid: 'root________', nodeType: 'folder' });
    await store.create({ parentGuid: toolbar, nodeType: 'bookmark' });
    await store.create({
      parentGuid: toolbar,
      nodeType: 'separator',
      title: 'ignored',
      url: 'https://ignored.test/',
    });

    expect(bentoPlaces.insert.mock.calls).toEqual([
      [
        {
          guid: 'clientGuid01',
          parentGuid: toolbar,
          index: 1,
          type: 'bookmark',
          title: 'New',
          url: 'https://new.test/',
          tags: ['x'],
        },
      ],
      [{ parentGuid: toolbar, type: 'separator' }],
    ]);
  });

  it('runs writes in arrival order, so a follow-up can name a node an earlier action created', async () => {
    const { store, bentoPlaces } = await setup();
    const order: string[] = [];
    bentoPlaces.insert.mockImplementationOnce(async () => {
      await vi.advanceTimersByTimeAsync(50);
      order.push('insert');
      return 'clientGuid01';
    });
    bentoPlaces.moveToFolder.mockImplementationOnce(async () => void order.push('move'));

    void store.create({ guid: 'clientGuid01', parentGuid: toolbar, nodeType: 'folder' });
    await store.move({ guids: ['clientGuid01'], parentGuid: menu, index: null });

    expect(order).toEqual(['insert', 'move']);
  });

  it('updates through browser.bookmarks and refuses a root', async () => {
    const { store, bookmarks } = await setup();

    await store.update({ guid: ALPHA, title: 'A', url: 'https://a.test/' });
    await store.update({ guid: DESIGN, title: 'D' });
    await store.update({ guid: toolbar, title: 'nope' });
    await store.update({ guid: SEPARATOR, title: 'nope' });
    await store.update({ guid: DESIGN, url: 'https://folder.test/' });

    expect(bookmarks.update.mock.calls).toEqual([
      [ALPHA, { title: 'A', url: 'https://a.test/' }],
      [DESIGN, { title: 'D' }],
    ]);
  });

  it('moves in the given order and appends for a null index', async () => {
    const { store, bentoPlaces } = await setup();

    await store.move({ guids: [GAMMA, ALPHA], parentGuid: menu, index: null });
    await store.move({ guids: [BETA], parentGuid: menu, index: 1 });
    await store.move({ guids: [toolbar], parentGuid: menu, index: 0 });

    expect(bentoPlaces.moveToFolder.mock.calls).toEqual([
      [[GAMMA, ALPHA], menu, -1],
      [[BETA], menu, 1],
    ]);
  });

  it('removes only the top of a listed subtree, and refuses a root', async () => {
    const { store, bentoPlaces } = await setup();

    await store.remove({ guids: [ALPHA, DESIGN, GAMMA, BETA] });
    await store.remove({ guids: [GAMMA, unfiled] });

    expect(bentoPlaces.remove.mock.calls).toEqual([[[DESIGN, GAMMA]]]);
  });

  it('restores through insertTree and refuses nodes whose GUIDs exist', async () => {
    const { store, bentoPlaces } = await setup();
    const gone = [node('goneFolder01', unfiled, 0, { type: 'folder' })];

    await store.restore({ nodes: gone });
    await store.restore({ nodes: [...gone, node(ALPHA, unfiled, 1)] });

    expect(bentoPlaces.insertTree.mock.calls).toEqual([[gone]]);
  });

  it("puts a restored node's own modified time in the mirror, whenever onCreated arrives", async () => {
    const { store, deltas, bentoPlaces, created } = await setup();
    const find = (guid: string) => store.snapshot().nodes.find((n) => n.guid === guid);
    const first = node('restored0001', unfiled, 0, { dateAdded: 1_000, lastModified: 5_000 });
    const second = node('restored0002', unfiled, 1, { dateAdded: 2_000, lastModified: 6_000 });

    // onCreated carries the added time only; here it arrives before insertTree resolves.
    bentoPlaces.insertTree.mockImplementationOnce(
      async () => void created(first.guid, unfiled, 0, { url: first.url, dateAdded: 1_000 }),
    );
    await store.restore({ nodes: [first] });
    await deltas();
    expect(find(first.guid)).toMatchObject({ dateAdded: 1_000, lastModified: 5_000 });

    // And here after.
    await store.restore({ nodes: [second] });
    created(second.guid, unfiled, 1, { url: second.url, dateAdded: 2_000 });
    await deltas();
    expect(find(second.guid)).toMatchObject({ dateAdded: 2_000, lastModified: 6_000 });
  });

  it('sets tags and keywords through the experiment, naming the keyword the mirror shows', async () => {
    const { store, bentoPlaces } = await setup();

    await store.setTags({ url: 'https://beta.test/', tags: ['a', 'b'] });
    await store.setKeyword({ url: 'https://beta.test/', keyword: null });
    await store.setKeyword({ url: 'https://gamma.test/', keyword: 'h' });

    expect(bentoPlaces.setTags).toHaveBeenCalledWith('https://beta.test/', ['a', 'b']);
    expect(bentoPlaces.setKeyword.mock.calls).toEqual([
      ['https://beta.test/', null, null],
      ['https://gamma.test/', 'h', 'g'],
    ]);
  });

  it('sorts folders first, then bookmarks, separators last, and skips a folder already in order', async () => {
    const g = (prefix: string, n: number) =>
      `${prefix}${String(n).padStart(12 - prefix.length, '0')}`;
    const kids = [
      node(g('bk', 10), unfiled, 0, { title: 'item 10' }),
      node(g('sep', 1), unfiled, 1, { type: 'separator' }),
      node(g('bk', 2), unfiled, 2, { title: 'Item 2' }),
      node(g('fo', 1), unfiled, 3, { type: 'folder', title: 'zeta' }),
      node(g('bk', 3), unfiled, 4, { title: 'apple' }),
      node(g('sep', 2), unfiled, 5, { type: 'separator' }),
      node(g('fo', 2), unfiled, 6, { type: 'folder', title: 'Alpha' }),
    ];
    const { store, bentoPlaces } = await setup({ nodes: [...sampleTree(), ...kids], tags: [] });

    await store.sortByName({ parentGuid: unfiled });
    expect(bentoPlaces.reorder).toHaveBeenCalledWith(unfiled, [
      g('fo', 2),
      g('fo', 1),
      g('bk', 3),
      g('bk', 2),
      g('bk', 10),
      g('sep', 1),
      g('sep', 2),
    ]);

    // Design is already in order (Alpha, Beta).
    bentoPlaces.reorder.mockClear();
    await store.sortByName({ parentGuid: DESIGN });
    expect(bentoPlaces.reorder).not.toHaveBeenCalled();
    expect(sortedByName(kids)[0]!.guid).toBe(g('fo', 2));
  });

  it('sets the default folder and sends it as a delta', async () => {
    const { store, deltas, bentoPlaces } = await setup();

    await store.setDefaultFolder({ guid: unfiled });

    expect(bentoPlaces.setDefaultFolder).toHaveBeenCalledWith(unfiled);
    expect(await deltas()).toEqual([{ defaultFolderGuid: unfiled }]);
    expect(store.snapshot().defaultFolderGuid).toBe(unfiled);
  });

  it('persists the view mode and sends it as a delta', async () => {
    const { store, deltas, state } = await setup();

    await store.setViewMode({ mode: 'list' });

    expect(state.stored['bento.bookmarks.ui.v1']).toEqual({ viewMode: 'list' });
    expect(await deltas()).toEqual([{ viewMode: 'list' }]);
    expect(store.snapshot().viewMode).toBe('list');
  });

  it('refreshes the default folder when a snapshot is requested', async () => {
    const { store, deltas, state } = await setup();
    state.defaultFolder = menu; // Firefox's own star panel changed it

    const snapshot = await store.requestSnapshot();

    expect(snapshot.defaultFolderGuid).toBe(menu);
    expect(await deltas()).toEqual([{ defaultFolderGuid: menu }]);
  });
});

describe('saveTabs', () => {
  it('saves savable tabs in order with client GUIDs by position, skipping the rest', async () => {
    const { store, state, bentoPlaces } = await setup();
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
      guids: [
        'guidForTab01',
        'guidForTab02',
        'guidForTab03',
        'guidForTab04',
        'guidForTab05',
        'guidForTab06',
        'guidForTab99',
        'guidForTab07',
        'guidDupTab01',
      ],
    });

    expect(bentoPlaces.insert.mock.calls.map(([info]) => info)).toEqual([
      {
        guid: 'guidForTab01',
        parentGuid: DESIGN,
        index: 1,
        type: 'bookmark',
        title: 'One',
        url: 'https://one.test/',
      },
      {
        guid: 'guidForTab03',
        parentGuid: DESIGN,
        index: 2,
        type: 'bookmark',
        title: 'https://three.test/',
        url: 'https://three.test/',
      },
      {
        guid: 'guidForTab05',
        parentGuid: DESIGN,
        index: 3,
        type: 'bookmark',
        title: 'Settings',
        url: 'about:preferences',
      },
      {
        guid: 'guidForTab07',
        parentGuid: DESIGN,
        index: 4,
        type: 'bookmark',
        title: 'File',
        url: 'file:///tmp/a.html',
      },
    ]);
  });

  it('appends for a null index and generates no GUID when none is given', async () => {
    const { store, state, bentoPlaces } = await setup();
    state.tabs.set(1, { id: 1, url: 'https://one.test/', title: 'One' });

    await store.saveTabs({ parentGuid: DESIGN, index: null, tabIds: [1] });

    expect(bentoPlaces.insert.mock.calls[0]![0]).toEqual({
      parentGuid: DESIGN,
      type: 'bookmark',
      title: 'One',
      url: 'https://one.test/',
    });
  });

  it('saves nothing when a client GUID exists or repeats', async () => {
    const { store, state, bentoPlaces } = await setup();
    state.tabs.set(1, { id: 1, url: 'https://one.test/' });
    state.tabs.set(2, { id: 2, url: 'https://two.test/' });

    await store.saveTabs({ parentGuid: DESIGN, index: null, tabIds: [1], guids: [ALPHA] });
    await store.saveTabs({
      parentGuid: DESIGN,
      index: null,
      tabIds: [1, 2],
      guids: ['sameGuid0001', 'sameGuid0001'],
    });

    expect(bentoPlaces.insert).not.toHaveBeenCalled();
  });
});

describe('open and openAll', () => {
  it('opens a page bookmark and nothing else', async () => {
    const { store, created } = await setup();
    created('placeQuery01', unfiled, 0, { url: 'place:sort=8&maxResults=10' });
    const opened: [string, boolean][] = [];
    const opener = (url: string, first: boolean) => void opened.push([url, first]);

    await store.open(GAMMA, opener);
    await store.open(DESIGN, opener);
    await store.open(SEPARATOR, opener);
    await store.open('placeQuery01', opener);

    expect(opened).toEqual([['https://gamma.test/', true]]);
  });

  it('opens the direct bookmark children one at a time, skipping privileged URLs, up to 50', async () => {
    const kids = Array.from({ length: 60 }, (_, i) =>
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
    const active: string[] = [];
    const log: string[] = [];
    let busy = false;
    const opener = async (url: string, first: boolean) => {
      expect(busy).toBe(false); // the previous open has finished
      busy = true;
      await vi.advanceTimersByTimeAsync(1);
      busy = false;
      log.push(url);
      if (first) active.push(url);
    };

    await store.openAll(menu, opener);
    await store.openAll(toolbar, opener); // Gamma only: Design is a folder

    expect(log).toHaveLength(51);
    expect(log.slice(0, 3)).toEqual(['https://p0.test/', 'https://p3.test/', 'https://p4.test/']);
    expect(log.at(-1)).toBe('https://gamma.test/');
    expect(active).toEqual(['https://p0.test/', 'https://gamma.test/']);
  });
});

describe('openGuids', () => {
  it('opens the listed page bookmarks in that order, one at a time, skipping the rest', async () => {
    const { store } = await setup({
      nodes: [
        ...sampleTree(),
        node('bookmarkJs01', toolbar, 3, { url: 'javascript:void(0)' }),
        node('bookmarkChr01', toolbar, 4, { url: 'chrome://browser/content/' }),
      ],
      tags: [],
    });
    const log: [string, boolean][] = [];
    let busy = false;
    const opener = async (url: string, first: boolean) => {
      expect(busy).toBe(false); // the previous open has finished
      busy = true;
      await vi.advanceTimersByTimeAsync(1);
      busy = false;
      log.push([url, first]);
    };

    await store.openGuids(
      [GAMMA, 'bookmarkJs01', DESIGN, 'unknownGuid1', 'bookmarkChr01', ALPHA, SEPARATOR, BETA],
      opener,
    );

    expect(log).toEqual([
      ['https://gamma.test/', true],
      ['https://alpha.test/', false],
      ['https://beta.test/', false],
    ]);
  });

  it('opens at most 50', async () => {
    const kids = Array.from({ length: 60 }, (_, i) =>
      node(`open${String(i).padStart(8, '0')}`, menu, i, { url: `https://p${i}.test/` }),
    );
    const { store } = await setup({ nodes: [...sampleTree(), ...kids], tags: [] });
    const opened: string[] = [];

    await store.openGuids(
      kids.map((kid) => kid.guid),
      (url) => void opened.push(url),
    );

    expect(opened).toHaveLength(50);
    expect(opened.at(-1)).toBe('https://p49.test/');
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
