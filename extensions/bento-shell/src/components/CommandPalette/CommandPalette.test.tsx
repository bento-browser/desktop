import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BentoSettings, TabSnapshot } from '@shared/protocol';
import { DEFAULT_FIXTURE } from '../../state/__fixtures__/settings';
import { makeTab } from '../../state/__fixtures__/tabs';
import { makeWorkspace } from '../../state/__fixtures__/workspaces';
import {
  buildCommands,
  footerHints,
  hoverRearmKey,
  paletteCloseCycle,
  pinnedTilesFor,
  useCommands,
  type BentoCommand,
} from './CommandPalette';

const state = vi.hoisted(() => ({
  settings: null as BentoSettings | null,
  isPrivate: false,
}));
vi.mock('../../bridge/useToolsPort', () => ({ dispatch: vi.fn(), useCurrentWindowId: () => 1 }));
vi.mock('../../bridge/chromeTitle', () => ({ sendChromeTitle: vi.fn() }));
vi.mock('../../state/privateWindow', () => ({ usePrivateWindow: () => state.isPrivate }));
vi.mock('../../state/settings', () => ({
  useSettingsStore: (selector: (value: { current: BentoSettings | null }) => unknown) =>
    selector({ current: state.settings }),
}));

/** The ids of the commands the hook offers for an empty query (a server render). */
function hookIds(): string[] {
  let commands: BentoCommand[] = [];
  function Read() {
    commands = useCommands('');
    return null;
  }
  renderToStaticMarkup(<Read />);
  return commands.map((command) => command.id);
}

const WORKSPACES = [
  makeWorkspace({ id: 'w-a', name: 'Alpha' }),
  makeWorkspace({ id: 'w-b', name: 'Beta' }),
];
const TABS: TabSnapshot[] = [
  makeTab({ id: 1, workspaceId: 'w-a', pinned: true, url: 'https://linear.app/' }),
  makeTab({ id: 2, workspaceId: 'w-a', active: true, url: 'https://www.github.com/x' }),
  makeTab({ id: 3, workspaceId: 'w-b', url: 'https://example.com/' }),
  // A panel of the active workspace.
  makeTab({ id: 4, workspaceId: 'w-a', url: 'https://developer.mozilla.org/' }),
  // No url: no Copy link.
  makeTab({ id: 5, workspaceId: 'w-a' }),
  // Pinned in another window.
  makeTab({ id: 6, workspaceId: 'w-a', pinned: true, windowId: 2 }),
];

const PANEL_IDS = new Set([4]);
const PINNED = pinnedTilesFor(TABS, { windowId: 1, activeWorkspaceId: 'w-a', panelIds: PANEL_IDS });

/** The commands for this window's state, before Mux filters them; `searching` as a query does. */
function commandsFor(searching = false): BentoCommand[] {
  return buildCommands({
    workspaces: WORKSPACES,
    tabs: TABS,
    panelEntries: [{ workspaceId: 'w-a', id: 4 }],
    panelIds: PANEL_IDS,
    pinned: PINNED,
    activeTabId: 2,
    windowId: 1,
    activeWorkspaceId: 'w-a',
    isPrivate: false,
    bookmarksEnabled: true,
    searching,
  });
}
const ids = (searching = false) => commandsFor(searching).map((command) => command.id);
const byId = (id: string, searching = false) =>
  commandsFor(searching).find((command) => command.id === id);

beforeEach(() => {
  state.settings = { ...DEFAULT_FIXTURE };
  state.isPrivate = false;
});

describe('the Open Bookmarks command', () => {
  it('shows while the Bookmarks manager is on', () => {
    state.settings = { ...DEFAULT_FIXTURE, bookmarksEnabled: true };
    expect(hookIds()).toContain('nav:bookmarks');
  });

  it('is hidden while the Bookmarks manager is off or before settings have arrived, and in a private window', () => {
    expect(hookIds()).not.toContain('nav:bookmarks');
    state.settings = null;
    expect(hookIds()).not.toContain('nav:bookmarks');
    state.settings = { ...DEFAULT_FIXTURE, bookmarksEnabled: true };
    state.isPrivate = true;
    expect(hookIds()).not.toContain('nav:bookmarks');
  });
});

describe('the Review duplicate tabs command', () => {
  const reviewIn = (tabs: TabSnapshot[]) =>
    buildCommands({
      workspaces: WORKSPACES,
      tabs,
      panelEntries: [{ workspaceId: 'w-a', id: 4 }],
      panelIds: PANEL_IDS,
      pinned: [],
      activeTabId: 2,
      windowId: 1,
      activeWorkspaceId: 'w-a',
      isPrivate: false,
      bookmarksEnabled: true,
      searching: false,
    }).some((command) => command.id === 'action:review-duplicates');

  it('shows while the active space shows an address twice in this window', () => {
    expect(reviewIn(TABS)).toBe(false);
    expect(
      reviewIn([...TABS, makeTab({ id: 7, workspaceId: 'w-a', url: 'https://linear.app/' })]),
    ).toBe(true);
  });

  it('does not show when every copy is pinned, since pinned copies never close', () => {
    const url = 'https://linear.app/';
    expect(
      reviewIn([
        ...TABS,
        makeTab({ id: 7, workspaceId: 'w-a', url, pinned: true }),
        makeTab({ id: 8, workspaceId: 'w-a', url, pinned: true }),
      ]),
    ).toBe(false);
  });

  it('does not count panels, other spaces or other windows', () => {
    const url = 'https://developer.mozilla.org/';
    expect(
      reviewIn([
        ...TABS,
        makeTab({ id: 7, workspaceId: 'w-b', url }),
        makeTab({ id: 8, workspaceId: 'w-a', url, windowId: 2 }),
        makeTab({ id: 9, workspaceId: 'w-a', url }),
      ]),
    ).toBe(false);
  });
});

describe('pinned tiles', () => {
  it("are the active workspace's pinned tabs in this window, without panels", () => {
    const pinnedPanel = { ...TABS[3]!, pinned: true };
    const tiles = pinnedTilesFor([...TABS, pinnedPanel], {
      windowId: 1,
      activeWorkspaceId: 'w-a',
      panelIds: new Set([4]),
    });
    expect(tiles.map((tab) => tab.id)).toEqual([1]);
  });

  it('leave the tab list while the query is empty and join it in a search', () => {
    expect(ids()).not.toContain('tab:1');
    expect(ids(true)).toContain('tab:1');
  });
});

describe('rows', () => {
  it('name what Enter does to them', () => {
    expect(byId('tab:2')?.actionLabel).toBe('Current tab');
    expect(byId('tab:3')?.actionLabel).toBe('Switch to tab');
    expect(byId('panel:w-a:4')?.actionLabel).toBe('Focus panel');
    expect(byId('workspace:w-a')?.actionLabel).toBe('Current workspace');
    expect(byId('workspace:w-b')?.actionLabel).toBe('Switch workspace');
    expect(byId('action:new-tab')?.actionLabel).toBe('Run');
    expect(byId('nav:settings')?.actionLabel).toBe('Open');
    expect(byId('settings-index:setting:uiColorMode', true)?.actionLabel).toBe('Open setting');
  });

  it('describe tabs by host and workspace, and workspaces by tab count', () => {
    expect(byId('tab:2')?.subtitle).toBe('github.com · Alpha');
    expect(byId('tab:5')?.subtitle).toBe('Alpha');
    expect(byId('workspace:w-a')?.subtitle).toBe('4 tabs');
    expect(byId('workspace:w-b')?.subtitle).toBe('1 tab');
  });
});

describe('the actions menu', () => {
  const labels = (id: string) => byId(id)?.menu?.map((item) => item.label);

  it('offers a tab of the active workspace every action', () => {
    expect(labels('tab:2')).toEqual([
      'Switch to tab',
      'Open in side panel',
      'Pin tab',
      'Copy link',
      'Close tab',
    ]);
  });

  it('offers no side panel for another workspace, no Copy link without a url, Unpin when pinned', () => {
    expect(labels('tab:3')).toEqual(['Switch to tab', 'Pin tab', 'Copy link', 'Close tab']);
    expect(labels('tab:5')).not.toContain('Copy link');
    expect(byId('tab:1', true)?.menu?.map((item) => item.label)).toContain('Unpin tab');
  });

  it('keeps the palette open only for Copy link', () => {
    const kept = byId('tab:2')
      ?.menu?.filter((item) => item.keepsPaletteOpen)
      .map((item) => item.id);
    expect(kept).toEqual(['copy-link']);
  });

  it('focuses or closes a panel, and is absent for workspaces and commands', () => {
    expect(labels('panel:w-a:4')).toEqual(['Focus panel', 'Close panel']);
    expect(byId('workspace:w-b')?.menu).toBeUndefined();
    expect(byId('action:new-tab')?.menu).toBeUndefined();
  });
});

describe('the footer', () => {
  const hints = (menuOpen: boolean, focused = byId('tab:3')) =>
    footerHints({ menuOpen, tile: undefined, activeTabId: 2, focused });

  it('names the focused row and offers Actions only for a row with a menu', () => {
    expect(hints(false)).toEqual({ enter: 'Switch to tab', actions: true });
    expect(hints(false, byId('action:new-tab'))).toEqual({ enter: 'Run', actions: false });
  });

  it('drops the Enter hint and keeps Actions, the popup anchor, while the menu owns focus', () => {
    // Focus in the menu clears the list's virtual focus, so no row is focused.
    expect(
      footerHints({ menuOpen: true, tile: undefined, activeTabId: 2, focused: undefined }),
    ).toEqual({
      actions: true,
    });
  });
});

describe('the hover gate rearm key', () => {
  it('changes with the query and as the actions menu opens and closes', () => {
    const closed = hoverRearmKey('git', false);
    const open = hoverRearmKey('git', true);
    expect(open).not.toBe(closed);
    expect(hoverRearmKey('git', false)).toBe(closed);
    expect(hoverRearmKey('gith', false)).not.toBe(closed);
    expect(hoverRearmKey('', true)).not.toBe(hoverRearmKey('', false));
  });
});

describe('close and the reset for the next show', () => {
  // The document parts subscribeToHostHidden touches. Like the BentoShellBus actor, `present`
  // writes the root attribute and then fires the event.
  let presented: string | null;
  let listeners: Set<() => void>;
  const present = (value: boolean) => {
    presented = String(value);
    for (const listener of listeners) listener();
  };
  beforeEach(() => {
    presented = null;
    listeners = new Set();
    vi.stubGlobal('document', {
      documentElement: { getAttribute: () => presented },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the view through the fade-out and resets it once chrome has hidden the host', () => {
    const onClose = vi.fn();
    const reset = vi.fn();
    const cycle = paletteCloseCycle(onClose, reset);
    const stop = cycle.resetOnHide();

    // A setting row runs: the palette signals chrome, which fades the host out (and Settings in).
    cycle.close();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();

    present(false);
    expect(reset).toHaveBeenCalledTimes(1);
    // A show does not reset; a hide after the unsubscribe is not followed.
    present(true);
    stop();
    present(false);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
