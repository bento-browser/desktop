// Fake tab data for Ladle stories — seeds useTabsStore so layer-2
// components can be exercised in isolation without needing the real
// browser.tabs.* API.

import type { TabSnapshot } from '@shared/protocol';
import { useTabsStore } from '../tabs';

const SAMPLE_TITLES = [
  'GitHub — andrewtran/bento-browser',
  'Google',
  'OzBargain: Deals, Coupons, Vouchers, Discounts and Freebies',
  'A Very Long Tab Title That Should Definitely Get Truncated With An Ellipsis When It Runs Out Of Space',
  'Bento UI Documentation',
  'Mozilla Developer Network',
  'Hacker News',
  'Stack Overflow — How do I…',
  'YouTube',
  'Twitter / X',
  'Discord — #bento-dev',
  'Linear — Bento M1 backlog',
  'Notion — Engineering wiki',
  'Figma — Bento UI',
  'Slack — bento-team',
];

const FAVICON_URLS: Record<number, string | undefined> = {
  0: 'https://github.githubassets.com/favicons/favicon.svg',
  1: 'https://www.google.com/favicon.ico',
  2: 'https://files.ozbargain.com.au/favicon.ico',
  // 3 has no favicon to test the placeholder
  4: 'https://example.com/bento-ui/favicon.ico',
  5: 'https://developer.mozilla.org/favicon.ico',
};

export function makeTab(overrides: Partial<TabSnapshot> & { id: number }): TabSnapshot {
  const { id, ...rest } = overrides;
  return {
    id,
    windowId: 1,
    index: id,
    title: SAMPLE_TITLES[id % SAMPLE_TITLES.length] ?? `Tab ${id}`,
    favIconUrl: FAVICON_URLS[id % SAMPLE_TITLES.length],
    active: false,
    pinned: false,
    audible: false,
    muted: false,
    ...rest,
  };
}

export function seedTabs(count: number, activeIndex = 0): TabSnapshot[] {
  const tabs = Array.from({ length: count }, (_, i) =>
    makeTab({ id: i + 1, active: i === activeIndex }),
  );
  useTabsStore.getState().applySnapshot(tabs);
  return tabs;
}

export function seedEmpty(): void {
  useTabsStore.getState().applySnapshot([]);
}

export function seedSingle(snapshot: TabSnapshot): void {
  useTabsStore.getState().applySnapshot([snapshot]);
}

/** Seed tabs spread across multiple workspaces. `perWorkspace[i]` tabs are
 * assigned to `workspaceIds[i]`. The first tab of `activeWorkspaceId` is
 * marked active so the sidebar has a current selection to render. Used by
 * the App-level Ladle demo to populate the full shell layout (sidebar + tab
 * list + workspace switcher) without needing the real bento-tools port.
 */
export function seedTabsAcrossWorkspaces(
  spec: { workspaceId: string; count: number }[],
  activeWorkspaceId: string,
): TabSnapshot[] {
  const tabs: TabSnapshot[] = [];
  let nextId = 1;
  for (const { workspaceId, count } of spec) {
    for (let i = 0; i < count; i++) {
      const isActive = workspaceId === activeWorkspaceId && i === 0;
      tabs.push(makeTab({ id: nextId++, workspaceId, active: isActive }));
    }
  }
  useTabsStore.getState().applySnapshot(tabs);
  return tabs;
}

/** A letter on a coloured square, so stories show favicons without the network. */
export function letterFavicon(fill: string, letter: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="${fill}"/>` +
    `<text x="12" y="17" font-size="13" font-family="sans-serif" text-anchor="middle" fill="#fff">${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

type PaletteTab = Pick<TabSnapshot, 'title' | 'url' | 'favIconUrl' | 'workspaceId'>;

const PALETTE_PINS: PaletteTab[] = [
  ['Linear', 'https://linear.app/bento/inbox', '#5e6ad2', 'L'],
  ['Notion', 'https://www.notion.so/bento', '#191919', 'N'],
  ['Calendar', 'https://calendar.google.com/', '#1a73e8', '31'],
  ['Gmail', 'https://mail.google.com/mail/u/0/', '#d93025', 'M'],
  ['GitHub', 'https://github.com/', '#24292f', 'G'],
  ['Figma', 'https://www.figma.com/files', '#a259ff', 'F'],
  ['Vercel', 'https://vercel.com/dashboard', '#000000', 'V'],
  ['YouTube', 'https://www.youtube.com/', '#e62117', 'Y'],
  ['Hacker News', 'https://news.ycombinator.com/', '#ff6600', 'H'],
].map(([title, url, fill, letter]) => ({
  title: title!,
  url,
  favIconUrl: letterFavicon(fill!, letter!),
  workspaceId: 'w-work',
}));

const PALETTE_TABS: PaletteTab[] = [
  {
    title: 'bento-browser/desktop: Pull requests',
    url: 'https://github.com/bento-browser/desktop/pulls',
    favIconUrl: letterFavicon('#24292f', 'G'),
    workspaceId: 'w-work',
  },
  {
    title: 'CSS cascade layers',
    url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/@layer',
    favIconUrl: letterFavicon('#1b1b1b', 'M'),
    workspaceId: 'w-work',
  },
  {
    title: 'Command palette v3',
    url: 'https://www.figma.com/design/palette',
    favIconUrl: letterFavicon('#a259ff', 'F'),
    workspaceId: 'w-work',
  },
  // No favicon: the row shows the globe.
  {
    title: 'browser/base/content/browser.js',
    url: 'https://searchfox.org/',
    workspaceId: 'w-work',
  },
  {
    title: 'Lofi beats to code to',
    url: 'https://www.youtube.com/watch',
    favIconUrl: letterFavicon('#e62117', 'Y'),
    workspaceId: 'w-personal',
  },
  {
    title: 'Attention Is All You Need',
    url: 'https://arxiv.org/abs/1706.03762',
    favIconUrl: letterFavicon('#b31b1b', 'a'),
    workspaceId: 'w-research',
  },
];

/** A title for the long-text stories. */
export const LONG_PALETTE_TITLE =
  'A very long tab title that keeps going well past the width of the command palette row, so it has to end in an ellipsis';

/**
 * The command palette's tabs, for seedPaletteWorkspaces: `pinned` pinned tabs of the Work
 * workspace (up to nine), then tabs across the three workspaces, the first Work tab active.
 * `longTitles` gives every tab LONG_PALETTE_TITLE.
 */
export function seedPaletteTabs({
  pinned = 5,
  longTitles = false,
}: { pinned?: number; longTitles?: boolean } = {}): TabSnapshot[] {
  const tabs = [
    ...PALETTE_PINS.slice(0, pinned).map((tab) => ({ ...tab, pinned: true })),
    ...PALETTE_TABS,
  ].map((tab, index) =>
    makeTab({
      ...tab,
      // Explicit, so a site without one gets no sample favicon from makeTab.
      favIconUrl: tab.favIconUrl,
      id: 101 + index,
      index,
      active: tab.title === PALETTE_TABS[0]!.title,
      ...(longTitles ? { title: LONG_PALETTE_TITLE } : {}),
    }),
  );
  useTabsStore.getState().applySnapshot(tabs);
  return tabs;
}
