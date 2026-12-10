// Fake Bookmarks manager data for Ladle stories and tests: a small Firefox bookmark tree, and
// `useFakeBookmarks`, which stands in for bento-tools. It answers the `bookmarks/*` actions the
// way the real store does, as `bookmarks/changed` deltas applied to the real mirror
// (`state/bookmarks.ts`), so reordering, moving, deleting, undoing and redoing work in a story.
// A create or save answers its request id in `created`, as tools does. Nothing here reaches the
// tools port.

import { useState } from 'react';
import type {
  Action,
  BookmarkFavicon,
  BookmarksBackup,
  BookmarksChange,
  BookmarksFileOperation,
  BookmarksSnapshot,
  PlacesNode,
  PlacesTag,
} from '@shared/protocol';
import { childrenOf, newPlacesGuid, useBookmarksStore, type BookmarksData } from '../bookmarks';

export type BookmarksAction = Extract<Action, { type: `bookmarks/${string}` }>;

// A square favicon, so a missing corner radius shows as sharp corners.
function favicon(host: string): string {
  const hue = [...host].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 0);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="hsl(${hue} 55% 46%)"/>` +
    `<text x="8" y="12" font-size="10" font-family="sans-serif" text-anchor="middle" fill="#fff">${host[0]!.toUpperCase()}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
};

// --- The sample tree -----------------------------------------------------------------------------

const ROOTS = {
  root: 'root________',
  toolbar: 'toolbar_____',
  menu: 'menu________',
  unfiled: 'unfiled_____',
  mobile: 'mobile______',
} as const;

const ROOT_TITLES: Record<string, string> = {
  [ROOTS.toolbar]: 'Bookmarks Toolbar',
  [ROOTS.menu]: 'Bookmarks Menu',
  [ROOTS.unfiled]: 'Other Bookmarks',
  [ROOTS.mobile]: 'Mobile Bookmarks',
};

/** A readable 12-character GUID for the sample nodes. */
const guid = (name: string) => name.padEnd(12, '_').slice(0, 12);

type Spec =
  | { link: [title: string, url: string]; tags?: string[]; keyword?: string }
  | { folder: string; children: Spec[] }
  | 'separator';

const link = (
  title: string,
  url: string,
  extra: { tags?: string[]; keyword?: string } = {},
): Spec => ({ link: [title, url], ...extra });
const folder = (name: string, children: Spec[]): Spec => ({ folder: name, children });

const BASE_TIME = Date.UTC(2026, 0, 5);
const DAY = 86_400_000;

/** The nodes of a spec list under `parentGuid`, in order, folders before their children. */
function nodesOf(parentGuid: string, specs: Spec[], clock = { n: 0 }): PlacesNode[] {
  return specs.flatMap((spec, index): PlacesNode[] => {
    const n = clock.n++;
    const time = BASE_TIME + n * DAY;
    const base = { parentGuid, index, dateAdded: time, lastModified: time + DAY / 2 };
    if (spec === 'separator') {
      return [{ ...base, guid: guid(`sep${n}`), type: 'separator', title: '' }];
    }
    if ('folder' in spec) {
      const self = guid(spec.folder.toLowerCase().replace(/\W+/g, '-'));
      return [
        { ...base, guid: self, type: 'folder', title: spec.folder },
        ...nodesOf(self, spec.children, clock),
      ];
    }
    const [title, url] = spec.link;
    return [
      {
        ...base,
        guid: guid(`bm${n}`),
        type: 'bookmark',
        title,
        url,
        ...(spec.tags ? { tags: spec.tags } : {}),
        ...(spec.keyword ? { keyword: spec.keyword, keywords: [{ keyword: spec.keyword }] } : {}),
        ...(isOpenableUrl(url) ? { openable: true } : {}),
      },
    ];
  });
}

/** What tools opens: a web, file or about: page (bento-tools `places/urls.ts`). */
function isOpenableUrl(url: string | undefined): boolean {
  try {
    return ['http:', 'https:', 'file:', 'about:'].includes(new URL(url ?? '').protocol);
  } catch {
    return false;
  }
}

/** Tag counts as Firefox reports them: bookmarks of one URL count once, names ignore case. */
export function countTags(nodes: Iterable<PlacesNode>): PlacesTag[] {
  const byTag = new Map<string, { name: string; urls: Set<string> }>();
  for (const node of nodes) {
    for (const tag of node.tags ?? []) {
      const entry = byTag.get(tag.toLowerCase()) ?? { name: tag, urls: new Set<string>() };
      entry.urls.add(node.url ?? node.guid);
      byTag.set(tag.toLowerCase(), entry);
    }
  }
  return [...byTag.values()]
    .map(({ name, urls }) => ({ name, count: urls.size }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

function rootNodes(): PlacesNode[] {
  const created = BASE_TIME - 30 * DAY;
  return [
    {
      guid: ROOTS.root,
      parentGuid: null,
      index: 0,
      type: 'folder',
      title: '',
      dateAdded: created,
      lastModified: created,
    },
    ...[ROOTS.toolbar, ROOTS.menu, ROOTS.unfiled, ROOTS.mobile].map(
      (rootGuid, index): PlacesNode => ({
        guid: rootGuid,
        parentGuid: ROOTS.root,
        index,
        type: 'folder',
        title: ROOT_TITLES[rootGuid]!,
        dateAdded: created,
        lastModified: created,
      }),
    ),
  ];
}

export const SAVED_PANELS_GUID = guid('saved-panels');

function snapshotOf(
  specs: Partial<Record<'toolbar' | 'menu' | 'unfiled' | 'mobile', Spec[]>>,
): BookmarksSnapshot {
  const clock = { n: 0 };
  const nodes = [
    ...rootNodes(),
    ...nodesOf(ROOTS.toolbar, specs.toolbar ?? [], clock),
    ...nodesOf(ROOTS.menu, specs.menu ?? [], clock),
    ...nodesOf(ROOTS.unfiled, specs.unfiled ?? [], clock),
    ...nodesOf(ROOTS.mobile, specs.mobile ?? [], clock),
  ];
  return {
    status: 'ready',
    nodes,
    roots: { ...ROOTS },
    tags: countTags(nodes),
    defaultFolderGuid: ROOTS.toolbar,
    savedPanelsFolderGuid: nodes.some((node) => node.guid === SAVED_PANELS_GUID)
      ? SAVED_PANELS_GUID
      : null,
    viewMode: 'grid',
    listColumns: ['address', 'tags', 'dateAdded'],
    sort: { key: 'manual', direction: 'ascending' },
    visits: nodes.flatMap((node, at) =>
      node.type === 'bookmark' && node.url && at % 3 === 0
        ? [{ url: node.url, visitCount: (at % 7) + 1, lastVisitDate: BASE_TIME + at * DAY }]
        : [],
    ),
    showMobileRoot: false,
    undo: { canUndo: false, canRedo: false },
    clipboard: { canPaste: false, cut: [] },
  };
}

export const SAMPLE_SNAPSHOT: BookmarksSnapshot = snapshotOf({
  toolbar: [
    folder('Bento', [
      link('Bento Browser', 'https://bentobrowser.app/', { tags: ['bento', 'browser'] }),
      link('Mux UI on GitHub', 'https://github.com/muxui/muxui', { tags: ['bento', 'design'] }),
      folder('Design', [
        link('Refero', 'https://refero.design/', { tags: ['design', 'reference'] }),
        link('Paper', 'https://paper.design/', { tags: ['design'] }),
        link('Motion', 'https://motion.dev/', { tags: ['animation', 'design'] }),
      ]),
      link('Firefox Source Docs', 'https://firefox-source-docs.mozilla.org/', {
        tags: ['docs', 'browser'],
      }),
    ]),
    folder('Climbing', [
      link('Kilter Board', 'https://kilterboardapp.com/', { tags: ['climbing'] }),
      link('Moon Board', 'https://moonboard.com/', { tags: ['climbing'] }),
      link('Etch', 'https://etch.app/signup'),
    ]),
    'separator',
    link('Hacker News', 'https://news.ycombinator.com/'),
    link('MDN Web Docs', 'https://developer.mozilla.org/', { tags: ['docs'], keyword: 'mdn' }),
  ],
  menu: [
    folder('Reading', [
      link('Aeon', 'https://aeon.co/', { tags: ['reading'] }),
      link('The Verge', 'https://www.theverge.com/', { tags: ['reading', 'news'] }),
      link('Quanta Magazine', 'https://www.quantamagazine.org/', { tags: ['reading'] }),
    ]),
    folder('Recipes', [
      link('Serious Eats', 'https://www.seriouseats.com/', { tags: ['recipes'] }),
      link('Smitten Kitchen', 'https://smittenkitchen.com/', { tags: ['recipes'] }),
    ]),
    link('Wikipedia', 'https://www.wikipedia.org/'),
  ],
  unfiled: [
    folder('Saved panels', [
      link('Linear', 'https://linear.app/'),
      link('Figma', 'https://www.figma.com/'),
    ]),
    link('Example Domain', 'https://example.com/'),
    link(
      'A deliberately long bookmark title that keeps going to check how a row truncates when the sidebar is narrow and the title has no natural place to break',
      'https://example.org/a/very/long/path/that/keeps/going/to/check/url/truncation/in/the/inspector',
    ),
    link('Recently bookmarked', 'place:sort=12&maxResults=10'),
  ],
  mobile: [link('Lobsters', 'https://lobste.rs/'), link('Weather', 'https://www.bom.gov.au/')],
});

/** Only the four roots, as a new profile has them. */
export const EMPTY_SNAPSHOT: BookmarksSnapshot = snapshotOf({});

/** Places could not be read; `bookmarks/requestSnapshot` retries (the fake finds the sample tree). */
export const LOAD_FAILED_SNAPSHOT: BookmarksSnapshot = {
  ...EMPTY_SNAPSHOT,
  status: 'loadFailed',
  nodes: [],
  tags: [],
};

/** One toolbar folder with 600 bookmarks, to see scrolling and virtualization. */
export const MANY_SNAPSHOT: BookmarksSnapshot = snapshotOf({
  toolbar: [
    folder(
      'Archive',
      Array.from({ length: 600 }, (_, i) =>
        link(`Article ${i + 1}`, `https://example${i % 12}.com/post/${i}`, {
          ...(i % 7 === 0 ? { tags: ['reading'] } : {}),
        }),
      ),
    ),
  ],
});

/** Open tabs for the view's drawer. */
export const SAMPLE_TABS: { id: number; title: string; url: string; favIconUrl?: string }[] = [
  {
    id: 101,
    title: 'Sign up | Etch',
    url: 'https://etch.app/signup',
    favIconUrl: favicon('etch.app'),
  },
  {
    id: 102,
    title: 'Kilter Board app',
    url: 'https://kilterboardapp.com/',
    favIconUrl: favicon('kilterboardapp.com'),
  },
  {
    id: 103,
    title:
      '1.4 Display Port KVM Switch for two computers, dual monitor, with USB 3.0 hub and a very long title',
    url: 'https://www.amazon.com.au/dp/B0KVM',
    favIconUrl: favicon('amazon.com.au'),
  },
  {
    id: 104,
    title: 'Moon Board',
    url: 'https://moonboard.com/',
    favIconUrl: favicon('moonboard.com'),
  },
  { id: 105, title: 'Google', url: 'https://www.google.com/' },
];

// --- The fake tools -----------------------------------------------------------------------------------

const ROOT_GUIDS: ReadonlySet<string> = new Set(Object.values(ROOTS));
const isFolder = (data: BookmarksData, guid: string) => data.nodes.get(guid)?.type === 'folder';

/** Whether `ancestor` is `guid` or one of the folders above it. */
function isWithin(data: BookmarksData, guid: string, ancestor: string): boolean {
  for (let node = data.nodes.get(guid); node; node = data.nodes.get(node.parentGuid ?? '')) {
    if (node.guid === ancestor) return true;
  }
  return false;
}

/** The nodes of `parentGuid` in `order`, renumbered; only the ones whose index moved (or that are
 * new to the folder) come back. */
function placed(parentGuid: string, order: PlacesNode[]): PlacesNode[] {
  const moved: PlacesNode[] = [];
  order.forEach((node, index) => {
    if (node.index !== index || node.parentGuid !== parentGuid) {
      moved.push({ ...node, parentGuid, index });
    }
  });
  return moved;
}

const byTitle = (a: PlacesNode, b: PlacesNode) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });

/** With tags or a keyword changed on every bookmark of `url`, the nodes to upsert. */
function withUrlFields(
  data: BookmarksData,
  url: string,
  fields: (node: PlacesNode) => Partial<PlacesNode>,
): PlacesNode[] {
  return [...data.nodes.values()]
    .filter((node) => node.type === 'bookmark' && node.url === url)
    .map((node) => ({ ...node, ...fields(node) }));
}

const dropEmpty = (node: PlacesNode): PlacesNode => {
  const { tags, keyword, keywords, ...rest } = node;
  delete rest.openable;
  return {
    ...rest,
    ...(tags?.length ? { tags } : {}),
    ...(keyword ? { keyword, keywords: keywords?.length ? keywords : [{ keyword }] } : {}),
    ...(node.type === 'bookmark' && isOpenableUrl(node.url) ? { openable: true } : {}),
  };
};

/**
 * What the real store would announce for one action, given the mirror: null when it refuses or
 * the action changes nothing the mirror shows. A refused action leaves the screen as it was.
 */
export function fakeChange(
  data: BookmarksData & { tags: readonly PlacesTag[] },
  action: BookmarksAction,
  tabs: readonly { id: number; title: string; url: string }[] = SAMPLE_TABS,
): BookmarksChange | null {
  const siblings = (parentGuid: string) => childrenOf(data, parentGuid);
  /** A node and everything below it. */
  const below = (guid: string): string[] => [
    guid,
    ...(data.children.get(guid) ?? []).flatMap(below),
  ];
  const withTags = (change: BookmarksChange): BookmarksChange => {
    const nodes = new Map(data.nodes);
    for (const guid of change.removed ?? []) nodes.delete(guid);
    for (const node of change.upserts ?? []) nodes.set(node.guid, node);
    return { ...change, tags: countTags(nodes.values()) };
  };

  switch (action.type) {
    case 'bookmarks/create': {
      const guid = newPlacesGuid();
      const parent = data.nodes.get(action.parentGuid);
      if (parent?.type !== 'folder') return null;
      const list = siblings(action.parentGuid);
      const at = Math.min(action.index ?? list.length, list.length);
      const now = Date.now();
      const node: PlacesNode = dropEmpty({
        guid,
        parentGuid: action.parentGuid,
        index: at,
        type: action.nodeType,
        title: action.nodeType === 'separator' ? '' : (action.title ?? ''),
        ...(action.nodeType === 'bookmark' && action.url ? { url: action.url } : {}),
        ...(action.nodeType === 'bookmark' && action.tags ? { tags: action.tags } : {}),
        ...(action.nodeType === 'bookmark' && action.keyword ? { keyword: action.keyword } : {}),
        dateAdded: now,
        lastModified: now,
      });
      // The siblings after the new node shift down by one.
      const shifted = placed(action.parentGuid, [...list.slice(0, at), node, ...list.slice(at)]);
      return withTags({
        upserts: [node, ...shifted],
        ...(action.requestId ? { created: [{ requestId: action.requestId, guids: [guid] }] } : {}),
      });
    }
    case 'bookmarks/update': {
      const node = data.nodes.get(action.guid);
      if (!node || ROOT_GUIDS.has(node.guid)) return null;
      return {
        upserts: [
          {
            ...node,
            ...(action.title !== undefined && node.type !== 'separator'
              ? { title: action.title }
              : {}),
            ...(action.url !== undefined && node.type === 'bookmark' ? { url: action.url } : {}),
            lastModified: Date.now(),
          },
        ],
      };
    }
    case 'bookmarks/move': {
      if (!isFolder(data, action.parentGuid) || action.parentGuid === ROOTS.root) return null;
      const moving = action.guids
        .map((guid) => data.nodes.get(guid))
        .filter((node): node is PlacesNode => !!node && !ROOT_GUIDS.has(node.guid));
      if (moving.length !== action.guids.length) return null;
      if (moving.some((node) => isWithin(data, action.parentGuid, node.guid))) return null;
      const moved = new Set(action.guids);
      const target = siblings(action.parentGuid);
      const rest = target.filter((node) => !moved.has(node.guid));
      // The slot is a position in the folder as it was: nodes above it that leave do not count.
      const slot = action.index ?? target.length;
      const at = target.slice(0, slot).filter((node) => !moved.has(node.guid)).length;
      const upserts = placed(action.parentGuid, [
        ...rest.slice(0, at),
        ...moving,
        ...rest.slice(at),
      ]);
      for (const parentGuid of new Set(moving.map((node) => node.parentGuid))) {
        if (parentGuid && parentGuid !== action.parentGuid) {
          upserts.push(
            ...placed(
              parentGuid,
              siblings(parentGuid).filter((node) => !moved.has(node.guid)),
            ),
          );
        }
      }
      return upserts.length ? { upserts } : null;
    }
    case 'bookmarks/remove': {
      const nodes = action.guids.map((guid) => data.nodes.get(guid));
      if (nodes.some((node) => !node || ROOT_GUIDS.has(node.guid))) return null;
      const gone = new Set(action.guids);
      const upserts: PlacesNode[] = [];
      for (const parentGuid of new Set(nodes.map((node) => node!.parentGuid))) {
        if (parentGuid)
          upserts.push(
            ...placed(
              parentGuid,
              siblings(parentGuid).filter((n) => !gone.has(n.guid)),
            ),
          );
      }
      // Like tools, every removed node is listed, the descendants of a folder included.
      const removed = [...new Set(action.guids.flatMap(below))];
      return withTags({ removed, ...(upserts.length ? { upserts } : {}) });
    }
    case 'bookmarks/setTags': {
      const upserts = withUrlFields(data, action.url, () => ({
        tags: action.tags.length ? action.tags : undefined,
      })).map(dropEmpty);
      return upserts.length ? withTags({ upserts }) : null;
    }
    case 'bookmarks/tag':
    case 'bookmarks/untag': {
      const adding = action.type === 'bookmarks/tag';
      const upserts = action.urls
        .flatMap((url) =>
          withUrlFields(data, url, (node) => {
            const kept = (node.tags ?? []).filter(
              (tag) => !action.tags.some((t) => t.toLowerCase() === tag.toLowerCase()),
            );
            return { tags: adding ? [...kept, ...action.tags] : kept };
          }),
        )
        .map(dropEmpty);
      return upserts.length ? withTags({ upserts }) : null;
    }
    case 'bookmarks/renameTag': {
      const from = action.from.toLowerCase();
      const upserts = [...data.nodes.values()]
        .filter((node) => node.tags?.some((tag) => tag.toLowerCase() === from))
        .map((node) =>
          dropEmpty({
            ...node,
            tags: [
              ...new Set(node.tags!.map((tag) => (tag.toLowerCase() === from ? action.to : tag))),
            ],
          }),
        );
      return upserts.length ? withTags({ upserts }) : null;
    }
    case 'bookmarks/setSort':
      return { sort: action.sort };
    case 'bookmarks/setKeyword': {
      const upserts = withUrlFields(data, action.url, () => ({
        keyword: action.keyword ?? undefined,
        keywords: action.keyword ? [{ keyword: action.keyword }] : undefined,
      })).map(dropEmpty);
      // A keyword names one page: whoever had it loses it.
      if (action.keyword) {
        for (const node of data.nodes.values()) {
          if (node.keyword === action.keyword && node.url !== action.url) {
            upserts.push(dropEmpty({ ...node, keyword: undefined, keywords: undefined }));
          }
        }
      }
      return upserts.length ? { upserts } : null;
    }
    case 'bookmarks/sortByName': {
      // Firefox's order: each run between separators sorted, folders first, then by title.
      if (!isFolder(data, action.parentGuid)) return null;
      const sorted: PlacesNode[] = [];
      let run: PlacesNode[] = [];
      const flush = () => {
        sorted.push(
          ...run.filter((node) => node.type === 'folder').sort(byTitle),
          ...run.filter((node) => node.type !== 'folder').sort(byTitle),
        );
        run = [];
      };
      for (const node of siblings(action.parentGuid)) {
        if (node.type !== 'separator') {
          run.push(node);
          continue;
        }
        flush();
        sorted.push(node);
      }
      flush();
      const upserts = placed(action.parentGuid, sorted);
      return upserts.length ? { upserts } : null;
    }
    case 'bookmarks/setDefaultFolder':
      return isFolder(data, action.guid) &&
        action.guid !== ROOTS.mobile &&
        action.guid !== ROOTS.root
        ? { defaultFolderGuid: action.guid }
        : null;
    case 'bookmarks/setViewMode':
      return { viewMode: action.mode };
    case 'bookmarks/setListColumns':
      return { listColumns: action.columns };
    case 'bookmarks/saveTabs': {
      if (!isFolder(data, action.parentGuid)) return null;
      const list = siblings(action.parentGuid);
      const at = Math.min(action.index ?? list.length, list.length);
      const now = Date.now();
      const saved = action.tabIds.flatMap((tabId): PlacesNode[] => {
        const tab = tabs.find((entry) => entry.id === tabId);
        if (!tab) return [];
        return [
          {
            guid: newPlacesGuid(),
            parentGuid: action.parentGuid,
            // Placed below with the siblings: -1 is never a node's real index.
            index: -1,
            type: 'bookmark',
            title: tab.title,
            url: tab.url,
            ...(isOpenableUrl(tab.url) ? { openable: true } : {}),
            dateAdded: now,
            lastModified: now,
          },
        ];
      });
      if (!saved.length) return null;
      const savedFor = new Map(
        action.tabIds
          .filter((tabId) => tabs.some((entry) => entry.id === tabId))
          .map((tabId, i) => [tabId, saved[i]!.guid]),
      );
      return {
        upserts: placed(action.parentGuid, [...list.slice(0, at), ...saved, ...list.slice(at)]),
        ...(action.requestId
          ? {
              created: [
                {
                  requestId: action.requestId,
                  guids: action.tabIds.map((tabId) => savedFor.get(tabId) ?? null),
                },
              ],
            }
          : {}),
      };
    }
    default:
      // requestSnapshot, undo, redo, open, openAll, prepareOpen and favicons/request answer
      // outside this function.
      return null;
  }
}

/** The favicons the fake serves: a square tile per host. */
export function fakeFavicons(urls: readonly string[]): BookmarkFavicon[] {
  return urls.map((url) => ({
    url,
    dataUrl: url.startsWith('place:') ? null : favicon(hostOf(url)),
  }));
}

/**
 * Seeds the real mirror with `initial` and returns the `send` that edits it as the real store
 * would, with an undo stack (one step per change, as Firefox's). A `requestSnapshot` after a
 * failed load finds the sample tree. An open is counted on <body> (`data-last-open`) so a story
 * can show that one was requested.
 */
export function fakeBookmarksTools(
  initial: BookmarksSnapshot = SAMPLE_SNAPSHOT,
  tabs: readonly { id: number; title: string; url: string }[] = SAMPLE_TABS,
): (action: BookmarksAction) => void {
  useBookmarksStore.getState().apply(initial);
  // The undo stack: the node lists before each change, and after each undone one.
  const undone: PlacesNode[][] = [];
  const done: PlacesNode[][] = [];
  const stackState = () => ({ canUndo: done.length > 0, canRedo: undone.length > 0 });
  /** What Copy or Cut put on the fake clipboard. */
  let clipboard: { guids: string[]; cut: boolean } | null = null;
  /** A cut moves the nodes and empties the clipboard; a copy puts new copies of the bookmarks and
   * separators there (a folder goes as an empty one), as one undo step. */
  const paste = (action: Extract<BookmarksAction, { type: 'bookmarks/paste' }>) => {
    const store = useBookmarksStore.getState();
    if (!clipboard || store.snapshot?.status !== 'ready') return;
    const before = [...store.nodes.values()];
    let guids: string[] = [];
    if (clipboard.cut) {
      const change = fakeChange(store, {
        type: 'bookmarks/move',
        guids: clipboard.guids,
        parentGuid: action.parentGuid,
        index: action.index,
      });
      if (!change) return;
      store.applyChange(change);
      guids = clipboard.guids;
      clipboard = null;
    } else {
      let index = action.index;
      for (const node of clipboard.guids.flatMap((guid) => store.nodes.get(guid) ?? [])) {
        const requestId = newPlacesGuid();
        const change = fakeChange(useBookmarksStore.getState(), {
          type: 'bookmarks/create',
          requestId,
          parentGuid: action.parentGuid,
          ...(index === null ? {} : { index }),
          nodeType: node.type,
          title: node.title,
          ...(node.url ? { url: node.url } : {}),
          ...(node.tags ? { tags: node.tags } : {}),
        });
        if (!change) continue;
        useBookmarksStore.getState().applyChange(change);
        guids.push(...(change.created?.[0]?.guids ?? []).flatMap((guid) => guid ?? []));
        if (index !== null) index += 1;
      }
    }
    done.push(before);
    undone.length = 0;
    useBookmarksStore.getState().applyChange({
      undo: stackState(),
      clipboard: { canPaste: clipboard !== null, cut: [] },
      ...(action.requestId ? { created: [{ requestId: action.requestId, guids }] } : {}),
    });
  };
  /** Moves the mirror to `nodes`, as a delta. */
  const travel = (nodes: PlacesNode[]) => {
    const store = useBookmarksStore.getState();
    const target = new Map(nodes.map((node) => [node.guid, node]));
    store.applyChange({
      removed: [...store.nodes.keys()].filter((guid) => !target.has(guid)),
      upserts: nodes.filter((node) => store.nodes.get(node.guid) !== node),
      tags: countTags(nodes),
      undo: stackState(),
    });
  };
  return (action: BookmarksAction) => {
    const store = useBookmarksStore.getState();
    switch (action.type) {
      case 'bookmarks/requestSnapshot':
        store.apply(
          store.snapshot?.status === 'loadFailed' ? SAMPLE_SNAPSHOT : (store.snapshot ?? initial),
        );
        return;
      case 'bookmarks/open':
        document.body.dataset.lastOpen = `${action.where}:${action.guid}`;
        return;
      case 'bookmarks/openAll':
        document.body.dataset.lastOpen = `${action.where}:all:${action.guids?.join(',') ?? action.parentGuid}`;
        return;
      case 'bookmarks/favicons/request':
        store.applyFavicons(fakeFavicons(action.urls));
        return;
      case 'bookmarks/copy':
      case 'bookmarks/cut':
        clipboard = { guids: [...action.guids], cut: action.type === 'bookmarks/cut' };
        store.applyChange({
          clipboard: { canPaste: true, cut: clipboard.cut ? clipboard.guids : [] },
        });
        return;
      case 'bookmarks/paste':
        paste(action);
        return;
      case 'bookmarks/listBackups':
        store.applyFileResult({
          requestId: action.requestId,
          operation: 'listBackups',
          outcome: 'done',
          backups: FAKE_BACKUPS,
        });
        return;
      case 'bookmarks/exportHtml':
      case 'bookmarks/importHtml':
      case 'bookmarks/backup':
      case 'bookmarks/restoreBackup':
        store.applyFileResult({
          requestId: action.requestId,
          operation: action.type.slice('bookmarks/'.length) as BookmarksFileOperation,
          outcome: 'done',
        });
        return;
      case 'bookmarks/undo': {
        const before = done.pop();
        if (!before) return;
        undone.push([...store.nodes.values()]);
        travel(before);
        return;
      }
      case 'bookmarks/redo': {
        const after = undone.pop();
        if (!after) return;
        done.push([...store.nodes.values()]);
        travel(after);
        return;
      }
      default: {
        if (store.snapshot?.status !== 'ready') return;
        const change = fakeChange(store, action, tabs);
        if (!change) return;
        if (change.upserts || change.removed) {
          done.push([...store.nodes.values()]);
          undone.length = 0;
          change.undo = stackState();
        }
        store.applyChange(change);
      }
    }
  };
}

/** `fakeBookmarksTools` for a story: seeded once, the same `send` on every render. */
/** The fake's automatic backups for the Restore submenu, newest first. */
export const FAKE_BACKUPS: BookmarksBackup[] = [
  { name: 'bookmarks-2026-11-08_42_fake.jsonlz4', date: BASE_TIME, count: 42, size: 18_000 },
  { name: 'bookmarks-2026-11-07_41_fake.jsonlz4', date: BASE_TIME - DAY, count: 41, size: 17_600 },
  { name: 'bookmarks-2026-11-01.jsonlz4', date: BASE_TIME - 7 * DAY, count: null, size: 16_900 },
];

export function useFakeBookmarks(
  initial: BookmarksSnapshot = SAMPLE_SNAPSHOT,
  tabs: readonly { id: number; title: string; url: string }[] = SAMPLE_TABS,
) {
  const [send] = useState(() => fakeBookmarksTools(initial, tabs));
  return { send };
}
