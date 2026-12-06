import { describe, expect, it } from 'vitest';
import {
  groupDuplicates,
  isDedupableUrl,
  otherWorkspaceIds,
  pickSurvivors,
  workspacesByUrl,
  type DuplicateCandidate,
} from '@shared/tab-duplicates';

const tab = (
  id: number,
  url: string | undefined,
  extra: Partial<DuplicateCandidate> = {},
): DuplicateCandidate => ({ id, url, pinned: false, active: false, ...extra });

const ids = (tabs: readonly DuplicateCandidate[]) => tabs.map((t) => t.id);

describe('isDedupableUrl', () => {
  it('rejects missing, blank and new-tab addresses', () => {
    for (const url of [undefined, '', 'about:blank', 'about:newtab', 'about:home']) {
      expect(isDedupableUrl(url), String(url)).toBe(false);
    }
    expect(isDedupableUrl('about:privatebrowsing')).toBe(false);
    expect(isDedupableUrl('https://a.test/')).toBe(true);
    expect(isDedupableUrl('about:preferences')).toBe(true);
  });
});

describe('groupDuplicates', () => {
  it('groups exact address matches only, in order of first appearance', () => {
    const groups = groupDuplicates([
      tab(1, 'https://b.test/'),
      tab(2, 'https://a.test/'),
      tab(3, 'https://a.test/#top'),
      tab(4, 'https://a.test/?q=1'),
      tab(5, 'https://a.test/'),
      tab(6, 'https://b.test/'),
      tab(7, 'about:newtab'),
      tab(8, 'about:newtab'),
      tab(9, undefined),
      tab(10, undefined),
    ]);

    expect(groups.map((g) => [g.url, ids(g.tabs)])).toEqual([
      ['https://b.test/', [1, 6]],
      ['https://a.test/', [2, 5]],
    ]);
  });

  it('splits each group into kept and closed copies', () => {
    const [group] = groupDuplicates([
      tab(1, 'https://a.test/'),
      tab(2, 'https://a.test/', { active: true }),
      tab(3, 'https://a.test/'),
    ]);

    expect(ids(group!.keep)).toEqual([2]);
    expect(ids(group!.close)).toEqual([1, 3]);
  });

  it('keeps the copies a caller chose, and every pinned copy with them', () => {
    const [group] = groupDuplicates(
      [
        tab(1, 'https://a.test/', { pinned: true }),
        tab(2, 'https://a.test/', { active: true }),
        tab(3, 'https://a.test/'),
      ],
      { keepIds: new Set([3]) },
    );

    expect(ids(group!.keep)).toEqual([1, 3]);
    expect(ids(group!.close)).toEqual([2]);
  });
});

describe('pickSurvivors', () => {
  it('keeps every pinned copy over the active one', () => {
    expect(
      ids(
        pickSurvivors([
          tab(1, 'u', { pinned: true }),
          tab(2, 'u', { active: true }),
          tab(3, 'u', { pinned: true }),
        ]),
      ),
    ).toEqual([1, 3]);
  });

  it('then the active tab, a folder copy, the most recently used, the first', () => {
    const folder = tab(2, 'u', { folderId: 'f' });
    const recent = tab(3, 'u', { lastAccessed: 9 });
    expect(
      ids(pickSurvivors([tab(1, 'u'), folder, recent, tab(4, 'u', { active: true })])),
    ).toEqual([4]);
    expect(ids(pickSurvivors([tab(1, 'u'), folder, recent]))).toEqual([2]);
    expect(ids(pickSurvivors([tab(1, 'u', { lastAccessed: 5 }), recent]))).toEqual([3]);
    expect(ids(pickSurvivors([tab(1, 'u'), tab(2, 'u')]))).toEqual([1]);
  });
});

describe('other spaces', () => {
  it('lists the other workspaces with the address, in workspace order', () => {
    const byUrl = workspacesByUrl([
      { url: 'https://a.test/', workspaceId: 'ws-3' },
      { url: 'https://a.test/', workspaceId: 'ws-1' },
      { url: 'https://a.test/', workspaceId: 'ws-2' },
      { url: 'https://a.test/', workspaceId: 'ws-private' },
      { url: 'about:newtab', workspaceId: 'ws-2' },
      { url: 'https://b.test/', workspaceId: undefined },
    ]);
    const order = ['ws-1', 'ws-2', 'ws-3'];

    expect(otherWorkspaceIds(byUrl, 'https://a.test/', 'ws-1', order)).toEqual(['ws-2', 'ws-3']);
    expect(otherWorkspaceIds(byUrl, 'about:newtab', 'ws-1', order)).toEqual([]);
    expect(otherWorkspaceIds(byUrl, 'https://b.test/', 'ws-1', order)).toEqual([]);
    expect(otherWorkspaceIds(byUrl, undefined, 'ws-1', order)).toEqual([]);
  });
});
