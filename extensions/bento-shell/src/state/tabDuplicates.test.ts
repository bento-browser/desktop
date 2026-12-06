import { describe, expect, it } from 'vitest';
import type { TabSnapshot } from '@shared/protocol';
import { duplicateCopies, otherWorkspaceIdsOfTab, sidebarTabIndex } from './tabDuplicates';

const tab = (id: number, url: string, extra: Partial<TabSnapshot> = {}): TabSnapshot => ({
  id,
  windowId: 1,
  index: id,
  title: `Tab ${id}`,
  url,
  active: false,
  pinned: false,
  audible: false,
  muted: false,
  workspaceId: 'ws-1',
  ...extra,
});

const byIdOf = (tabs: TabSnapshot[]) => Object.fromEntries(tabs.map((t) => [t.id, t]));

const A = 'https://a.test/';
const byId = byIdOf([
  tab(1, A),
  tab(2, A),
  tab(3, A, { windowId: 2 }),
  tab(4, A),
  tab(5, A, { workspaceId: 'ws-2', windowId: 2 }),
  tab(6, A, { workspaceId: 'ws-3', windowId: 3 }),
  tab(7, A, { workspaceId: 'ws-4', windowId: 4 }),
  tab(8, 'about:newtab'),
  tab(9, 'about:newtab'),
  tab(10, 'https://lone.test/'),
]);
// 4 is a panel of ws-1; ws-4's only copy is a panel.
const panels = new Map([
  ['ws-1', new Set([4])],
  ['ws-4', new Set([7])],
]);

describe('duplicateCopies', () => {
  it('counts the sidebar copies of the same workspace and window', () => {
    expect([1, 2, 3, 4, 5].map((id) => duplicateCopies(byId, panels, id))).toEqual([2, 2, 0, 0, 0]);
  });

  it('is 0 for blank pages, unique addresses and unknown tabs', () => {
    expect([8, 9, 10, 99].map((id) => duplicateCopies(byId, panels, id))).toEqual([0, 0, 0, 0]);
  });

  it('builds the index once per store state', () => {
    expect(sidebarTabIndex(byId, panels)).toBe(sidebarTabIndex(byId, panels));
    expect(sidebarTabIndex({ ...byId }, panels)).not.toBe(sidebarTabIndex(byId, panels));
  });
});

describe('otherWorkspaceIdsOfTab', () => {
  it('lists the other workspaces with a sidebar copy, in workspace order', () => {
    const order = ['ws-3', 'ws-2', 'ws-1', 'ws-4'];

    expect(otherWorkspaceIdsOfTab(byId, panels, order, 1)).toEqual(['ws-3', 'ws-2']);
    expect(otherWorkspaceIdsOfTab(byId, panels, order, 5)).toEqual(['ws-3', 'ws-1']);
    expect(otherWorkspaceIdsOfTab(byId, panels, order, 4)).toEqual([]);
    expect(otherWorkspaceIdsOfTab(byId, panels, order, 10)).toEqual([]);
  });

  it('leaves out workspaces missing from the order, such as a private one', () => {
    expect(otherWorkspaceIdsOfTab(byId, panels, ['ws-1', 'ws-2'], 1)).toEqual(['ws-2']);
  });
});
