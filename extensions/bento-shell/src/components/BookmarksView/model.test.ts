import { beforeEach, describe, expect, it } from 'vitest';

import {
  ancestorsOf,
  bookmarksWithTag,
  breadcrumb,
  canOpen,
  contentItems,
  countOf,
  displayTitle,
  folderChoices,
  folderPreview,
  folderTree,
  formatDate,
  isRootGuid,
  moveExclusions,
  openBlockedReason,
  keywordsWouldBeLost,
  keywordTaken,
  parseBookmarkUrl,
  parseTag,
  resolveFavicon,
  resolveLocation,
  searchItems,
  suggestTags,
  tagRename,
  treeRows,
  withTag,
} from './model';
import { useBookmarksStore } from '../../state/bookmarks';
import { SAMPLE_SNAPSHOT } from '../../state/__fixtures__/bookmarks';
import { MANUAL } from './sortModel';
import { ROOTS, byTitle, sampleMirror } from './testData';
import type { BookmarksMirror } from './types';

let mirror: BookmarksMirror;
beforeEach(() => {
  mirror = sampleMirror();
});

const titles = (items: { node: { title: string } }[]) => items.map((item) => item.node.title);

describe('the folder tree', () => {
  it('lists the four roots with their direct item counts, and opens the folders that are expanded', () => {
    const closed = treeRows(mirror, ROOTS, new Set(), false);
    expect(closed.map((row) => [row.title, row.count, row.depth])).toEqual([
      ['Bookmarks Toolbar', 4, 0],
      ['Bookmarks Menu', 3, 0],
      ['Other Bookmarks', 4, 0],
      ['Mobile Bookmarks', 2, 0],
    ]);
    const open = treeRows(mirror, ROOTS, new Set([ROOTS.toolbar, byTitle('Bento').guid]), false);
    expect(open.map((row) => row.title)).toEqual([
      'Bookmarks Toolbar',
      'Bento',
      'Design',
      'Climbing',
      'Bookmarks Menu',
      'Other Bookmarks',
      'Mobile Bookmarks',
    ]);
    expect(open.find((row) => row.title === 'Bento')).toMatchObject({
      depth: 1,
      expandable: true,
      expanded: true,
      root: false,
    });
  });

  it('counts a folder as items, not separators', () => {
    // Toolbar: Bento, Climbing, a separator, Hacker News, MDN.
    expect(countOf(mirror, ROOTS.toolbar)).toBe(4);
  });

  it('leaves Mobile Bookmarks out while it is empty', () => {
    const emptyMobile = {
      ...mirror,
      children: new Map(mirror.children).set(ROOTS.mobile, []),
    };
    expect(treeRows(emptyMobile, ROOTS, new Set(), false).map((row) => row.title)).not.toContain(
      'Mobile Bookmarks',
    );
    // Sync's show-mobile flag lists it anyway.
    expect(treeRows(emptyMobile, ROOTS, new Set(), true).map((row) => row.title)).toContain(
      'Mobile Bookmarks',
    );
  });

  it('knows the folders above a node, for opening the tree down to it', () => {
    expect(ancestorsOf(mirror, byTitle('Design').guid)).toEqual([ROOTS.toolbar, byTitle('Bento').guid]);
  });
});

describe('the content of a location', () => {
  it('keeps Places order in a folder, separators and folders included', () => {
    const items = contentItems(mirror, { kind: 'folder', guid: ROOTS.toolbar }, MANUAL, new Map());
    expect(items.map((item) => item.node.type)).toEqual([
      'folder',
      'folder',
      'separator',
      'bookmark',
      'bookmark',
    ]);
    expect(titles(items).filter(Boolean)).toEqual(['Bento', 'Climbing', 'Hacker News', 'MDN Web Docs']);
  });

  it('sorts in the Library\'s order and leaves the separators out of a sorted folder', () => {
    const folder = { kind: 'folder', guid: ROOTS.toolbar } as const;
    const byName = contentItems(mirror, folder, { key: 'title', direction: 'ascending' }, new Map());
    expect(titles(byName)).toEqual(['Bento', 'Climbing', 'Hacker News', 'MDN Web Docs']);
    const reversed = contentItems(mirror, folder, { key: 'title', direction: 'descending' }, new Map());
    expect(titles(reversed)).toEqual([...titles(byName)].reverse());
    const manual = contentItems(mirror, folder, MANUAL, new Map());
    expect(manual.some((item) => item.node.type === 'separator')).toBe(true);
  });

  it('sorts by visits from the mirror, most visited first', () => {
    const folder = { kind: 'folder', guid: ROOTS.toolbar } as const;
    const hn = byTitle('Hacker News').url!;
    const visits = new Map([[hn, { url: hn, visitCount: 9, lastVisitDate: 1 }]]);
    const items = contentItems(mirror, folder, { key: 'visitCount', direction: 'descending' }, visits);
    expect(titles(items)[0]).toBe('Hacker News');
  });

  it('shows a tag as a virtual folder of its bookmarks by title, ignoring case', () => {
    expect(bookmarksWithTag(mirror, 'DESIGN').map((node) => node.title)).toEqual([
      'Motion',
      'Mux UI on GitHub',
      'Paper',
      'Refero',
    ]);
    expect(titles(contentItems(mirror, { kind: 'tag', name: 'design' }, MANUAL, new Map()))).toHaveLength(4);
  });

  it('falls back to the toolbar for a folder that is gone and a tag nothing has', () => {
    const toolbar = { kind: 'folder', guid: ROOTS.toolbar } as const;
    expect(resolveLocation(mirror, ROOTS, { kind: 'folder', guid: 'nothing_here' })).toEqual(toolbar);
    expect(resolveLocation(mirror, ROOTS, { kind: 'folder', guid: byTitle('Hacker News').guid })).toEqual(
      toolbar,
    );
    expect(resolveLocation(mirror, ROOTS, { kind: 'tag', name: 'zzz' })).toEqual(toolbar);
    const bento = { kind: 'folder', guid: byTitle('Bento').guid } as const;
    expect(resolveLocation(mirror, ROOTS, bento)).toEqual(bento);
  });

  it('hands back the fallback itself, also when the mirror has no toolbar, so it stays put', () => {
    const fallback = { kind: 'folder', guid: ROOTS.toolbar } as const;
    const noToolbar = { ...mirror, nodes: new Map([...mirror.nodes].filter(([guid]) => guid !== ROOTS.toolbar)) };
    expect(resolveLocation(noToolbar, ROOTS, fallback)).toBe(fallback);
    const once = resolveLocation(noToolbar, ROOTS, { kind: 'tag', name: 'zzz' });
    expect(resolveLocation(noToolbar, ROOTS, once)).toBe(once);
  });

  it('makes a breadcrumb from the root down, the current place last and not a link', () => {
    const crumbs = breadcrumb(mirror, { kind: 'folder', guid: byTitle('Design').guid });
    expect(crumbs.map((crumb) => crumb.label)).toEqual(['Bookmarks Toolbar', 'Bento', 'Design']);
    expect(crumbs.map((crumb) => crumb.location === null)).toEqual([false, false, true]);
    expect(breadcrumb(mirror, { kind: 'tag', name: 'docs' })).toEqual([
      { label: 'Tag: docs', location: null },
    ]);
  });
});

describe('search', () => {
  it('matches title, address and tags, title prefixes first, and gives each hit its folders', () => {
    const hits = searchItems(mirror, ROOTS, 'de');
    expect(hits[0]!.node.title).toBe('Design');
    const refero = hits.find((hit) => hit.node.title === 'Refero')!;
    expect(refero.path!.map((node) => node.title)).toEqual(['Bookmarks Toolbar', 'Bento', 'Design']);
    // "Mux UI on GitHub" matches only through its tag "design".
    expect(hits.some((hit) => hit.node.title === 'Mux UI on GitHub')).toBe(true);
  });

  it('is case-insensitive, skips separators and the roots, and is empty for a blank query', () => {
    expect(titles(searchItems(mirror, ROOTS, 'MOON'))).toEqual(['Moon Board']);
    expect(searchItems(mirror, ROOTS, '   ')).toEqual([]);
    expect(searchItems(mirror, ROOTS, 'bookmarks').every((hit) => !isRootGuid(ROOTS, hit.node.guid))).toBe(
      true,
    );
  });

  it('searches only the bookmarks with the tag while the tag filter is on', () => {
    expect(titles(searchItems(mirror, ROOTS, 'r', 'climbing'))).toEqual(['Kilter Board', 'Moon Board']);
    expect(searchItems(mirror, ROOTS, 'moon', 'design')).toEqual([]);
  });
});

describe('a folder tile preview', () => {
  it('takes the addresses of the first four bookmarks, skipping folders and queries', () => {
    expect(folderPreview(mirror, byTitle('Bento').guid)).toEqual([
      'https://bentobrowser.app/',
      'https://github.com/muxui/muxui',
      'https://firefox-source-docs.mozilla.org/',
    ]);
    expect(folderPreview(mirror, byTitle('Other Bookmarks').guid)).toHaveLength(2);
    expect(folderPreview(mirror, ROOTS.menu)).toEqual(['https://www.wikipedia.org/']);
  });
});

describe('moving', () => {
  it('offers every folder as an outline and leaves out a moved folder and what is in it', () => {
    const all = folderChoices(mirror, ROOTS, false);
    expect(all[0]).toEqual({ guid: ROOTS.toolbar, title: 'Bookmarks Toolbar', depth: 0 });
    expect(all.find((choice) => choice.title === 'Design')).toMatchObject({ depth: 2 });
    const bento = byTitle('Bento').guid;
    const some = folderChoices(mirror, ROOTS, false, moveExclusions(mirror, [bento]));
    expect(some.map((choice) => choice.title)).not.toContain('Bento');
    expect(some.map((choice) => choice.title)).not.toContain('Design');
    expect(some.map((choice) => choice.title)).toContain('Climbing');
  });
});

describe('addresses and tags', () => {
  it('reads a typed address: a web address without a scheme gets https', () => {
    expect(parseBookmarkUrl('example.com')).toBe('https://example.com/');
    expect(parseBookmarkUrl(' localhost:3000/app ')).toBe('https://localhost:3000/app');
    expect(parseBookmarkUrl('http://a.b/c?d=1')).toBe('http://a.b/c?d=1');
    expect(parseBookmarkUrl('place:sort=12')).toBe('place:sort=12');
  });

  it('keeps any scheme, as Firefox does, and refuses what is not an address', () => {
    expect(parseBookmarkUrl('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(parseBookmarkUrl('ftp://example.com/')).toBe('ftp://example.com/');
    expect(parseBookmarkUrl('tel:123')).toBe('tel:123');
    expect(parseBookmarkUrl('mailto:a@b.test')).toBe('mailto:a@b.test');
    expect(parseBookmarkUrl('example.com:8080/x')).toBe('https://example.com:8080/x');
    expect(parseBookmarkUrl('')).toBeNull();
    expect(parseBookmarkUrl('not a url')).toBeNull();
  });

  it('reads a name and a port as a web address, unless the name is a scheme Firefox knows', () => {
    // A scheme Firefox knows wins, digits or not.
    expect(parseBookmarkUrl('tel:123')).toBe('tel:123');
    expect(parseBookmarkUrl('sms:12345')).toBe('sms:12345');
    expect(parseBookmarkUrl('javascript:1')).toBe('javascript:1');
    expect(parseBookmarkUrl('data:1')).toBe('data:1');
    expect(parseBookmarkUrl('about:1')).toBe('about:1');
    // Then a name, a port and an optional path.
    expect(parseBookmarkUrl('intranet:8080')).toBe('https://intranet:8080/');
    expect(parseBookmarkUrl('intranet:8080/wiki?a=1')).toBe('https://intranet:8080/wiki?a=1');
    // Then any other scheme, as typed.
    expect(parseBookmarkUrl('custom:thing')).toBe('custom:thing');
    expect(parseBookmarkUrl('custom:80x')).toBe('custom:80x');
  });

  it('refuses a new address that has keywords, whatever the old one has', () => {
    const mirror = sampleMirror();
    const mdn = 'https://developer.mozilla.org/';
    const other = byTitle('Bento Browser').url!;
    expect(keywordsWouldBeLost(mirror, mdn, other)).toBe(false);
    expect(keywordsWouldBeLost(mirror, other, mdn)).toBe(true);
    expect(keywordsWouldBeLost(mirror, mdn, mdn)).toBe(false);
    expect(keywordTaken(mirror, other, 'mdn')).toBe(true);
    expect(keywordTaken(mirror, mdn, 'mdn')).toBe(false);
    expect(keywordTaken(mirror, other, 'free')).toBe(false);

    useBookmarksStore.getState().apply({
      ...SAMPLE_SNAPSHOT,
      nodes: SAMPLE_SNAPSHOT.nodes.map((node) =>
        node.url === other ? { ...node, keyword: 'bb', keywords: [{ keyword: 'bb' }] } : node,
      ),
    });
    expect(keywordsWouldBeLost(useBookmarksStore.getState(), mdn, other)).toBe(true);
  });

  it('takes a tag trimmed, 1 to 100 characters, with no comma, once (tags ignore case)', () => {
    expect(parseTag('  design ')).toBe('design');
    expect(parseTag('a,b')).toBeNull();
    expect(parseTag('')).toBeNull();
    expect(parseTag('x'.repeat(101))).toBeNull();
    expect(withTag(['Design'], 'design')).toBeNull();
    expect(withTag(['Design'], ' docs ')).toEqual(['Design', 'docs']);
  });

  it('suggests the most used tags the bookmark does not have, narrowed by what was typed', () => {
    const known = [
      { name: 'design', count: 4 },
      { name: 'docs', count: 2 },
      { name: 'reading', count: 3 },
    ];
    expect(suggestTags(known, ['Design'], '').map((tag) => tag.name)).toEqual(['reading', 'docs']);
    expect(suggestTags(known, [], 'd').map((tag) => tag.name)).toEqual(['design', 'docs']);
    expect(suggestTags(known, [], '', 1)).toHaveLength(1);
  });
});

describe('what a node is called and when it was added', () => {
  it('shows an untitled folder as Untitled and a bookmark with no title as its address', () => {
    expect(displayTitle({ ...byTitle('Bento'), title: '' })).toBe('Untitled');
    expect(displayTitle({ ...byTitle('Hacker News'), title: '' })).toBe(byTitle('Hacker News').url);
  });

  it('formats a date, with the time when asked', () => {
    const ms = Date.UTC(2026, 10, 8, 9, 5);
    expect(formatDate(ms, false, 'en-US')).toMatch(/Nov 8, 2026|Nov 7, 2026/);
    expect(formatDate(ms, true, 'en-US')).toMatch(/\d{1,2}:\d{2}/);
    expect(formatDate(0)).toBe('');
  });
});

describe('a bookmark icon', () => {
  it('is Firefox, else the open tab of the same page, else none', () => {
    const favicons = new Map<string, string | null>([['https://a.test/', 'data:a'], ['https://b.test/', null]]);
    const tabs = new Map([['https://b.test/', 'data:tab']]);
    expect(resolveFavicon(favicons, tabs, 'https://a.test/')).toBe('data:a');
    expect(resolveFavicon(favicons, tabs, 'https://b.test/')).toBe('data:tab');
    expect(resolveFavicon(favicons, tabs, 'https://c.test/')).toBeNull();
    expect(resolveFavicon(favicons, tabs, undefined)).toBeNull();
  });
});

describe('tag renames', () => {
  const tags = [
    { name: 'design', count: 4 },
    { name: 'Reading', count: 3 },
  ];

  it('renames, merges into an existing tag as it is spelled, or does nothing', () => {
    expect(tagRename(tags, 'design', 'visual')).toEqual({ kind: 'rename', to: 'visual' });
    expect(tagRename(tags, 'design', 'reading')).toEqual({ kind: 'merge', to: 'Reading' });
    expect(tagRename(tags, 'design', 'Design')).toEqual({ kind: 'rename', to: 'Design' });
    expect(tagRename(tags, 'design', ' design ')).toEqual({ kind: 'none' });
    expect(tagRename(tags, 'design', 'a,b')).toEqual({ kind: 'none' });
    expect(tagRename(tags, 'design', '')).toEqual({ kind: 'none' });
  });
});

describe('addresses Bento does not open', () => {
  it('names the scheme', () => {
    const base = { guid: 'bookmarklet1', parentGuid: ROOTS.toolbar, index: 0, dateAdded: 0, lastModified: 0 };
    const bookmarklet = { ...base, type: 'bookmark' as const, title: 'b', url: 'javascript:void(0)' };
    expect(canOpen(bookmarklet)).toBe(false);
    expect(openBlockedReason(bookmarklet)).toBe('Bento does not open javascript: addresses');
    expect(openBlockedReason({ ...bookmarklet, openable: true })).toBeNull();
    expect(openBlockedReason({ ...base, type: 'folder', title: 'f' })).toBeNull();
  });
});

describe('the folder picker tree', () => {
  it('nests the folders under the roots and leaves out the moving folder', () => {
    const tree = folderTree(mirror, ROOTS, false, new Set([byTitle('Design').guid]));
    expect(tree.map((node) => node.title)).toEqual([
      'Bookmarks Toolbar',
      'Bookmarks Menu',
      'Other Bookmarks',
      'Mobile Bookmarks',
    ]);
    const bento = tree[0]!.children.find((node) => node.title === 'Bento')!;
    expect(bento.children).toEqual([]);
    expect(tree[0]!.children.map((node) => node.title)).toEqual(['Bento', 'Climbing']);
  });
});
