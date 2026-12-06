// Story data for the visual folder and tag states: the sample tree with a "Previews" folder on the
// toolbar whose subfolders hold 0, 1, 2 and 6 bookmarks (the folder tiles' previews), bookmarks
// with many tags and long tag names, one with three keywords and a bookmarklet Bento does not
// open. Built from the shared fixture, so the fake tools
// in `useFakeBookmarks` edit it like the sample.

import type { BookmarksSnapshot, PlacesNode } from '@shared/protocol';

import { MANY_SNAPSHOT, SAMPLE_SNAPSHOT, countTags } from '../../state/__fixtures__/bookmarks';

const TIME = Date.UTC(2026, 5, 1);

const guid = (name: string) => name.padEnd(12, '_').slice(0, 12);

function node(
  name: string,
  parentGuid: string,
  index: number,
  fields: Partial<PlacesNode> & Pick<PlacesNode, 'type' | 'title'>,
): PlacesNode {
  return { guid: guid(name), parentGuid, index, dateAdded: TIME, lastModified: TIME, ...fields };
}

const bookmark = (name: string, parentGuid: string, index: number, url: string, tags?: string[]) =>
  node(name, parentGuid, index, {
    type: 'bookmark',
    title: new URL(url).hostname.replace(/^www\./, ''),
    url,
    openable: true,
    ...(tags ? { tags } : {}),
  });

const SITES = [
  'https://vercel.com/',
  'https://linear.app/',
  'https://www.figma.com/',
  'https://stripe.com/',
  'https://github.com/',
  'https://news.ycombinator.com/',
];

export const PREVIEWS_GUID = guid('previews');

/** A folder of the given bookmarks, under "Previews". */
function previewFolder(name: string, index: number, count: number, extra: PlacesNode[] = []) {
  const self = guid(`pv-${name}`);
  return [
    node(`pv-${name}`, PREVIEWS_GUID, index, { type: 'folder', title: name }),
    ...SITES.slice(0, count).map((url, i) => bookmark(`pv-${name}-${i}`, self, i, url)),
    ...extra.map((child, i) => ({ ...child, parentGuid: self, index: count + i })),
  ];
}

const added: PlacesNode[] = [
  node('previews', SAMPLE_SNAPSHOT.roots.toolbar, 5, { type: 'folder', title: 'Previews' }),
  ...previewFolder('Only folders', 0, 0, [
    node('pv-sub', '', 0, { type: 'folder', title: 'Nested' }),
  ]),
  ...previewFolder('One', 1, 1),
  ...previewFolder('Two', 2, 2),
  ...previewFolder('Six', 3, 6),
  bookmark('pv-tags-many', PREVIEWS_GUID, 4, 'https://www.are.na/', [
    'design',
    'reference',
    'reading',
    'inspiration',
  ]),
  bookmark('pv-tags-long', PREVIEWS_GUID, 5, 'https://www.typewolf.com/', [
    'typography and type specimens for later',
    'a second very long tag name that will not fit',
  ]),
  {
    ...bookmark('pv-tags-one', PREVIEWS_GUID, 6, 'https://fonts.google.com/', ['typography']),
    keyword: 'gf',
    keywords: [{ keyword: 'gf' }, { keyword: 'fonts', postData: 'q=%s' }, { keyword: 'type' }],
  },
  // A bookmarklet: kept and edited like any other, never opened (no `openable`).
  node('pv-bookmarklet', PREVIEWS_GUID, 7, {
    type: 'bookmark',
    title: 'Make readable',
    url: 'javascript:void(document.body.style.maxWidth=%2240em%22)',
    tags: ['tools'],
  }),
];

export const BOOKMARKLET_GUID = guid('pv-bookmarklet');
export const KEYWORDS_GUID = guid('pv-tags-one');

const nodes = [...SAMPLE_SNAPSHOT.nodes, ...added];

/** The sample tree with the "Previews" folder. */
export const VISUAL_SNAPSHOT: BookmarksSnapshot = {
  ...SAMPLE_SNAPSHOT,
  nodes,
  tags: countTags(nodes),
};

const TAG_SETS = [['reading'], ['reading', 'later'], ['design', 'reference', 'later'], ['news']];
const taggedNodes = MANY_SNAPSHOT.nodes.map((entry, i) =>
  entry.type === 'bookmark' ? { ...entry, tags: TAG_SETS[i % TAG_SETS.length]! } : entry,
);

/** Six hundred bookmarks in one folder, every one tagged: the cost of inline tags at scale. */
export const MANY_TAGGED_SNAPSHOT: BookmarksSnapshot = {
  ...MANY_SNAPSHOT,
  nodes: taggedNodes,
  tags: countTags(taggedNodes),
};
