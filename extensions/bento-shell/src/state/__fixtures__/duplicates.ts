// A Design space with duplicate tabs, for the duplicates view stories: three addresses open more
// than once (four tabs close by default), a folder, sleeping copies and copies in other spaces.

import type { TabSnapshot } from '@shared/protocol';
import { useDuplicatesViewStore, type DuplicatesScope } from '../duplicatesView';
import { useTabsStore } from '../tabs';
import { seedPanelsHydrated } from './panels';
import { makeFolder, seedTabFolders } from './tabFolders';
import { letterFavicon, makeTab } from './tabs';
import { makeWorkspace, seedWorkspaces } from './workspaces';

export const DUPLICATES_WORKSPACE_ID = 'w-design';

const FIGMA = 'https://www.figma.com/design/Qx7/Sidebar-tabs';
const MDN = 'https://developer.mozilla.org/en-US/docs/Web/CSS/mask-image';
const PR = 'https://github.com/acme/app/pull/482';
const CALENDAR = 'https://calendar.google.com/calendar/r/week';

const SITES = {
  figma: { url: FIGMA, title: 'Sidebar tabs – Figma', favIconUrl: letterFavicon('#f24e1e', 'F') },
  linear: {
    url: 'https://linear.app/acme/inbox',
    title: 'Inbox – Linear',
    favIconUrl: letterFavicon('#5e6ad2', 'L'),
  },
  mdn: {
    url: MDN,
    title: 'mask-image - CSS: Cascading Style Sheets | MDN',
    favIconUrl: letterFavicon('#1b4fa8', 'M'),
  },
  grid: {
    url: 'https://css-tricks.com/snippets/css/complete-guide-grid/',
    title: 'A Complete Guide to CSS Grid | CSS-Tricks',
    favIconUrl: letterFavicon('#e8a317', 'C'),
  },
  issues: {
    url: 'https://github.com/acme/app/issues',
    title: 'Issues · acme/app',
    favIconUrl: letterFavicon('#57606a', 'G'),
  },
  pr: {
    url: PR,
    title: 'Flush tab rows · Pull Request #482 · acme/app',
    favIconUrl: letterFavicon('#57606a', 'G'),
  },
  calendar: {
    url: CALENDAR,
    title: 'Google Calendar - Week of 7 December 2026',
    favIconUrl: letterFavicon('#188038', 'C'),
  },
  hn: {
    url: 'https://news.ycombinator.com/',
    title: 'Hacker News',
    favIconUrl: letterFavicon('#ff6600', 'Y'),
  },
  inter: {
    url: 'https://rsms.me/inter/',
    title: 'Inter font family',
    favIconUrl: letterFavicon('#117a65', 'I'),
  },
} satisfies Record<string, Pick<TabSnapshot, 'url' | 'title' | 'favIconUrl'>>;

export type DuplicatesFixture = 'default' | 'edge' | 'long-title' | 'empty' | 'non-web-cap';

/** A local file the 'non-web-cap' variant opens 30 times: past the one-close cap on pages that
 * are not websites, so 4 of its copies stay open. */
const NOTES_FILE = 'file:///Users/me/Documents/notes.txt';

function designTabs(variant: DuplicatesFixture): TabSnapshot[] {
  const tab = (id: number, site: keyof typeof SITES, extra: Partial<TabSnapshot> = {}) =>
    makeTab({ id, index: id, workspaceId: DUPLICATES_WORKSPACE_ID, ...SITES[site], ...extra });
  if (variant === 'empty') {
    return [
      tab(1, 'figma', { pinned: true }),
      tab(2, 'linear', { pinned: true }),
      tab(3, 'pr', { active: true }),
      tab(4, 'inter'),
    ];
  }
  const longTitle =
    variant === 'long-title'
      ? {
          title:
            'Sidebar tabs, folders, pinned panels and the duplicate review flow, round four – Figma',
        }
      : {};
  const edge = variant === 'edge';
  const files =
    variant === 'non-web-cap'
      ? Array.from({ length: 30 }, (_, i) =>
          makeTab({
            id: 100 + i,
            index: 100 + i,
            workspaceId: DUPLICATES_WORKSPACE_ID,
            url: NOTES_FILE,
            title: 'notes.txt',
          }),
        )
      : [];
  return [
    tab(1, 'figma', { pinned: true, ...longTitle }),
    tab(2, 'linear', { pinned: true }),
    tab(3, 'mdn', { folderId: 'f-read', lastAccessed: 10 }),
    tab(4, 'grid', { folderId: 'f-read' }),
    tab(5, 'issues', { folderId: 'f-read' }),
    tab(6, 'pr', { active: !edge, lastAccessed: 50 }),
    tab(7, 'mdn', { lastAccessed: 40 }),
    tab(8, 'calendar'),
    tab(9, 'figma', { active: edge, ...longTitle }),
    tab(10, 'hn', { discarded: true }),
    tab(11, 'mdn', { discarded: true }),
    tab(12, 'pr', { lastAccessed: 20 }),
    tab(13, 'inter'),
    ...files,
  ];
}

/** Seeds the Design space (and the Work, Personal and Research spaces with copies of some of
 * its addresses), and the duplicates view's scope and choices. */
export function seedDuplicates(
  variant: DuplicatesFixture = 'default',
  view: {
    open?: boolean;
    scope?: DuplicatesScope;
    choices?: ReadonlyMap<string, number>;
    focusUrl?: string;
  } = {},
): void {
  seedWorkspaces(
    [
      makeWorkspace({ id: DUPLICATES_WORKSPACE_ID, name: 'Design', createdAt: 1 }),
      makeWorkspace({ id: 'w-work', name: 'Work', themeId: 'monochrome-teal', createdAt: 2 }),
      makeWorkspace({
        id: 'w-personal',
        name: 'Personal',
        themeId: 'monochrome-terracotta',
        createdAt: 3,
      }),
      makeWorkspace({ id: 'w-research', name: 'Research', icon: '🔬', createdAt: 4 }),
    ],
    DUPLICATES_WORKSPACE_ID,
  );
  const elsewhere =
    variant === 'empty'
      ? []
      : [
          makeTab({ id: 30, index: 30, workspaceId: 'w-research', ...SITES.mdn }),
          makeTab({ id: 31, index: 31, workspaceId: 'w-work', ...SITES.calendar }),
          makeTab({ id: 32, index: 32, workspaceId: 'w-personal', ...SITES.calendar }),
        ];
  useTabsStore.getState().applySnapshot([...designTabs(variant), ...elsewhere]);
  seedTabFolders([
    makeFolder({ id: 'f-read', workspaceId: DUPLICATES_WORKSPACE_ID, name: 'Reading' }),
  ]);
  seedPanelsHydrated([DUPLICATES_WORKSPACE_ID, 'w-work', 'w-personal', 'w-research']);
  useDuplicatesViewStore.setState({
    open: view.open ?? true,
    focusUrl: view.focusUrl ?? null,
    scope: view.scope ?? 'here',
    choices: view.choices ?? new Map(),
    notice: null,
    pendingOperationId: null,
  });
}

/** The pull request's address, open twice in the Design space. */
export const DUPLICATED_PR_URL = PR;

/** The copy a "changed choice" story keeps: the sleeping loose MDN tab instead of the folder one. */
export const CHANGED_CHOICE: ReadonlyMap<string, number> = new Map([[MDN, 11]]);
