// CommandPalette visual stories. The palette takes an onClose prop —
// stories pass a noop so the dialog stays open for inspection.

import { useEffect } from 'react';
import CommandPalette from './CommandPalette';
import { seedEmpty as seedEmptyTabs, seedPaletteTabs } from '../../state/__fixtures__/tabs';
import {
  seedEmpty as seedEmptyWorkspaces,
  seedPaletteWorkspaces,
} from '../../state/__fixtures__/workspaces';
import { seedPanelsByWorkspace } from '../../state/__fixtures__/panels';

const noop = () => {};

/** The URL's host name, or undefined for a missing or unparsable URL. */
function hostname(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

/** Three themed workspaces, `pinned` pinned Work tabs, six other tabs, one of them a Work panel. */
function seedPalette(options: Parameters<typeof seedPaletteTabs>[0] = {}): void {
  seedPaletteWorkspaces();
  const tabs = seedPaletteTabs(options);
  const panel = tabs.find((tab) => hostname(tab.url) === 'developer.mozilla.org');
  seedPanelsByWorkspace({ 'w-work': panel ? [panel.id] : [], 'w-personal': [], 'w-research': [] });
}

/** The palette after `seed`, opened on `initialQuery`. */
function Palette({ seed, initialQuery }: { seed: () => void; initialQuery?: string }) {
  useEffect(seed, [seed]);
  return <CommandPalette onClose={noop} initialQuery={initialQuery} />;
}

// The story id (default-3-workspaces-8-tabs-) is the one scripts/check-palette-hover.mjs opens.
const seedDefault = () => seedPalette({ pinned: 2 });
export const Default = () => <Palette seed={seedDefault} />;

Default.storyName = 'Default (3 workspaces, 8 tabs)';

const seedSearching = () => seedPalette();
export const Searching = () => <Palette seed={seedSearching} initialQuery="co" />;

Searching.storyName = 'Searching (tabs, panels, commands and settings)';

const seedManyPinned = () => seedPalette({ pinned: 9 });
export const ManyPinned = () => <Palette seed={seedManyPinned} />;

ManyPinned.storyName = 'Many pinned tabs (the tile row scrolls)';

const seedNoPinned = () => seedPalette({ pinned: 0 });
export const NoPinned = () => <Palette seed={seedNoPinned} />;

NoPinned.storyName = 'No pinned tabs (no tile row)';

const seedLongTitles = () => seedPalette({ pinned: 5, longTitles: true });
export const LongTitles = () => <Palette seed={seedLongTitles} />;

LongTitles.storyName = 'Long titles (rows and tiles end in an ellipsis)';

/** Cmd+K on the first row (a tab): its actions menu. Esc closes only the menu. */
export const MenuOpen = () => {
  useEffect(() => {
    seedPalette({ pinned: 2 });
    const timer = window.setTimeout(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }),
      );
    }, 100);
    return () => window.clearTimeout(timer);
  }, []);
  return <CommandPalette onClose={noop} />;
};

MenuOpen.storyName = 'Actions menu open (Cmd+K on a tab)';

const seedEmpty = () => {
  seedEmptyWorkspaces();
  seedEmptyTabs();
  seedPanelsByWorkspace({});
};
export const EmptyState = () => <Palette seed={seedEmpty} />;

EmptyState.storyName = 'No tabs, no workspaces (only static commands)';
