// Layer-2 component: CommandPalette.
//
// Mux CommandPalette wrapped around Bento's command data. Default export
// so the entry chunk can React.lazy() it.
//
// Controlled by the parent via `onClose` — the parent decides when to mount
// the component (typically gated on a flag), and the component invokes
// `onClose` whenever the user dismisses (Esc, backdrop, or running a
// command). The palette page in src/palette/main.tsx wraps the close
// signal as a postMessage to the chrome process, which then hides the
// chrome overlay <browser> frame holding this page.
//
// Structure: a scrimless, opaque bar. With an empty query a "Pinned" toolbar of the active
// workspace's pinned tabs sits above the list (tiles, outside the list's arrow navigation, which
// cannot move over a row of tiles). Mux's autoFocusFirst keeps a row focused while the search
// field has focus (the first, until an arrow key or a real pointer move picks another), so the
// focused row is the one Enter runs: the slab, its ItemAction and the footer name it, and Cmd+K
// opens its actions menu (tabs and panels only). A focused tile takes the footer instead, and the open menu takes Enter, so the footer then shows
// only its Actions hint.
//
// Commands are computed from current tabs + workspaces + a static list. No
// persistence — command history is a future enhancement.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Avatar,
  Button,
  CommandPalette as MuxCommandPalette,
  Menu,
  Toolbar,
  useCommandPalette,
  type CommandPaletteCommand,
} from '@muxui/react';
import { useShallow } from 'zustand/shallow';
import type { TabSnapshot, Workspace } from '@shared/protocol';
import { groupDuplicates } from '@shared/tab-duplicates';

// Per-icon imports — barrel forbidden by eslint (bundle, §6.2).
import BookmarkIcon from 'lucide-react/dist/esm/icons/bookmark';
import SettingsIcon from 'lucide-react/dist/esm/icons/settings';
import ShieldIcon from 'lucide-react/dist/esm/icons/shield';
import MergeIcon from 'lucide-react/dist/esm/icons/merge';
import PlusIcon from 'lucide-react/dist/esm/icons/plus';
import XIcon from 'lucide-react/dist/esm/icons/x';
import SearchIcon from 'lucide-react/dist/esm/icons/search';
import RotateIcon from 'lucide-react/dist/esm/icons/rotate-cw';
import PinIcon from 'lucide-react/dist/esm/icons/pin';
import PanelRightOpenIcon from 'lucide-react/dist/esm/icons/panel-right-open';
import PanelRightCloseIcon from 'lucide-react/dist/esm/icons/panel-right-close';
import CopyIcon from 'lucide-react/dist/esm/icons/copy';

import { useTabsStore } from '../../state/tabs';
import { useActiveWorkspaceIdForWindow, useWorkspacesStore } from '../../state/workspaces';
import { usePrivateWindow } from '../../state/privateWindow';
import { useSettingsStore } from '../../state/settings';
import { usePanelsStore } from '../../state/panels';
import { dispatch, useCurrentWindowId } from '../../bridge/useToolsPort';
import { getThemeScopeAttributes, useResolvedColorScheme } from '../../theme/themeScope';
import { useThemeSheets } from '../../theme/themeSheets';
import { BentoIcon } from '../primitives';
import { Favicon } from '../primitives/Favicon';
import { IN_TAB_ORDER } from '../primitives/inTabOrder';
import {
  FOCUS_ON_HOVER,
  ROW_HIGHLIGHT_CLASS,
  useRowHighlight,
} from '../primitives/useRowHighlight';
import './CommandPalette.css';
import { sendChromeTitle } from '../../bridge/chromeTitle';
import { subscribeToHostHidden } from '../../bridge/hostPresentation';
import { SETTINGS_INDEX } from './settingsIndex';
import { openBookmarksView } from '../../bookmarks/titles';
import { requestDuplicatesReview } from '../../bridge/duplicatesReview';

export interface CommandPaletteProps {
  /** Invoked whenever the palette is dismissed (Esc, backdrop click, or
   * running a command). The parent decides what "dismiss" means at the
   * outer container level — for the chrome overlay version, parent will
   * postMessage to the chrome process to hide the frame. */
  onClose: () => void;
  /** Search text to start with (for stories; the page itself starts empty). */
  initialQuery?: string;
}

type CommandSection = 'Tabs' | 'Panels' | 'Workspaces' | 'Commands' | 'Settings';
type CommandKind = 'tab' | 'panel' | 'workspace' | 'command' | 'setting';

/** One entry of a row's actions menu (Cmd+K). */
export interface RowMenuItem {
  id: string;
  label: string;
  /** Runs inside the menu item's activation, which the Clipboard API needs for Copy link. */
  run: () => void;
  /** Closes only the menu and leaves the palette open (Copy link). */
  keepsPaletteOpen?: boolean;
}

export interface BentoCommand extends CommandPaletteCommand {
  id: string;
  title: string;
  /** Short muted meta after the title: "host · Workspace", "3 tabs", a Settings group. */
  subtitle?: string;
  group: CommandSection;
  kind: CommandKind;
  /** What Enter does to the row: shown on the row Enter would run and in the footer. */
  actionLabel: string;
  /** Commands and settings: a lucide icon. */
  icon?: ReactNode;
  /** Tabs and panels: the site's favicon (a globe without one). */
  favIconUrl?: string;
  /** Workspaces: the workspace's own mark, in its theme. */
  workspace?: Pick<Workspace, 'name' | 'themeId' | 'icon'>;
  meta?: string;
  /** The Cmd+K actions menu; tabs and panels only. */
  menu?: readonly RowMenuItem[];
}

function signalOpenSettings(privacy = false): void {
  // The palette's own close title follows right after; the shared writer
  // delivers both to chrome in order.
  sendChromeTitle(
    `${privacy ? 'BENTO_OPEN_SETTINGS_PRIVACY' : 'BENTO_OPEN_SETTINGS'}_${Date.now()}`,
  );
}

/** Opens the Settings palette at one setting (`id` is a root row of that palette). */
function signalOpenSettingAt(id: string): void {
  sendChromeTitle(`BENTO_OPEN_SETTING:${id}:${Date.now()}`);
}

function signalOpenMergePalette(): void {
  // Chrome closes this palette when it opens the merge palette.
  sendChromeTitle(`BENTO_OPEN_MERGE_PALETTE_${Date.now()}`);
}

function commandIcon(icon: typeof SettingsIcon): ReactNode {
  return <BentoIcon icon={icon} size="sm" />;
}

/** Cmd+Opt+N switches to the Nth workspace (bentoKey shortcuts); macOS key caps. */
function workspaceShortcut(index: number): readonly string[] | undefined {
  if (index < 0 || index > 8) return undefined;
  return ['⌘', '⌥', String(index + 1)];
}

function commandTextValue(command: BentoCommand): string {
  return [command.title, command.subtitle, command.group, ...(command.keywords ?? [])]
    .filter(Boolean)
    .join(' ');
}

/** The host a row shows, without "www."; none for internal pages. */
function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'http:' && protocol !== 'https:') return undefined;
    return hostname.replace(/^www\./, '') || undefined;
  } catch {
    return undefined;
  }
}

function tabTitle(tab: TabSnapshot): string {
  return tab.customTitle || tab.title || 'Untitled';
}

function copyLink(url: string): void {
  // Needs the Clipboard API's user activation, which the menu item's click or key press gives.
  void navigator.clipboard?.writeText(url).catch(() => {});
}

/**
 * The pinned tabs the palette shows as tiles: the active workspace's pinned tabs in this window,
 * in tab order, without panels (as the sidebar's pinned run).
 */
export function pinnedTilesFor(
  tabs: readonly TabSnapshot[],
  {
    windowId,
    activeWorkspaceId,
    panelIds,
  }: {
    windowId: number | null | undefined;
    activeWorkspaceId: string | null | undefined;
    panelIds: ReadonlySet<number>;
  },
): TabSnapshot[] {
  if (!activeWorkspaceId) return [];
  return tabs.filter(
    (tab) =>
      tab.pinned &&
      tab.workspaceId === activeWorkspaceId &&
      (typeof windowId !== 'number' || tab.windowId === windowId) &&
      !panelIds.has(tab.id),
  );
}

/** The store reads the commands and the pinned tiles share. */
function usePaletteData() {
  const workspaces = useWorkspacesStore(useShallow((s) => s.orderedIds.map((id) => s.byId[id]!)));
  const tabs = useTabsStore(
    useShallow((s) => s.orderedIds.map((id) => s.byId[id]).filter((t) => !!t)),
  );
  const panelsByWorkspace = usePanelsStore((s) => s.byWorkspace);
  const activeTabId = useTabsStore((s) => s.activeId);
  const windowId = useCurrentWindowId();
  const activeWorkspaceId = useActiveWorkspaceIdForWindow(windowId);
  const panelEntries = useMemo(
    () =>
      Array.from(panelsByWorkspace.entries()).flatMap(([workspaceId, ids]) =>
        Array.from(ids, (id) => ({ workspaceId, id })),
      ),
    [panelsByWorkspace],
  );
  const panelIds = useMemo(() => new Set(panelEntries.map((entry) => entry.id)), [panelEntries]);
  const pinned = useMemo(
    () => pinnedTilesFor(tabs, { windowId, activeWorkspaceId, panelIds }),
    [tabs, windowId, activeWorkspaceId, panelIds],
  );
  return useMemo(
    () => ({
      workspaces,
      tabs,
      panelEntries,
      panelIds,
      pinned,
      activeTabId,
      windowId,
      activeWorkspaceId,
    }),
    [workspaces, tabs, panelEntries, panelIds, pinned, activeTabId, windowId, activeWorkspaceId],
  );
}

/** The active workspace's pinned tabs in this window, shown as tiles while the query is empty. */
export function usePinnedTiles(): TabSnapshot[] {
  return usePaletteData().pinned;
}

/** The palette's commands for `query`. Exported for tests, which cannot render the portal. */
export function useCommands(query: string): BentoCommand[] {
  const data = usePaletteData();
  const isPrivate = usePrivateWindow();
  const bookmarksEnabled = useSettingsStore((s) => s.current?.bookmarksEnabled ?? true);
  const searching = query.trim() !== '';
  return useMemo(
    () => buildCommands({ ...data, isPrivate, bookmarksEnabled, searching }),
    [data, isPrivate, bookmarksEnabled, searching],
  );
}

/** What the commands are built from: the store reads, the window's state and the query. */
export interface CommandInputs {
  workspaces: readonly Workspace[];
  tabs: readonly TabSnapshot[];
  panelEntries: readonly { workspaceId: string; id: number }[];
  panelIds: ReadonlySet<number>;
  /** The tiles' tabs, which leave the tab list while the query is empty. */
  pinned: readonly TabSnapshot[];
  activeTabId: number | null;
  windowId: number | null | undefined;
  activeWorkspaceId: string | null | undefined;
  /** A private window has one temporary workspace and merges nothing in. */
  isPrivate: boolean;
  bookmarksEnabled: boolean;
  searching: boolean;
}

/** The palette's commands, before Mux filters and ranks them by the query. Pure, for tests. */
export function buildCommands({
  workspaces,
  tabs,
  panelEntries,
  panelIds,
  pinned,
  activeTabId,
  windowId,
  activeWorkspaceId,
  isPrivate,
  bookmarksEnabled,
  searching,
}: CommandInputs): BentoCommand[] {
  const cmds: BentoCommand[] = [];
  const workspaceNameById = new Map(workspaces.map((w) => [w.id, w.name]));
  const currentWindowTabs =
    typeof windowId === 'number' ? tabs.filter((t) => t.windowId === windowId) : tabs;
  // The tiles show these while the query is empty; a search lists them as tabs.
  const tileIds = new Set(searching ? [] : pinned.map((t) => t.id));
  const meta = (tab: TabSnapshot, workspaceId: string | undefined) =>
    [hostOf(tab.url), workspaceId ? workspaceNameById.get(workspaceId) : undefined]
      .filter(Boolean)
      .join(' · ') || undefined;

  // Tabs. Panel tabs are excluded here and listed in their own Panels
  // section below; selecting a panel must focus its side slot, not
  // activate it as the main content tab.
  for (const t of currentWindowTabs) {
    if (panelIds.has(t.id) || tileIds.has(t.id)) continue;
    const title = tabTitle(t);
    const workspaceName = t.workspaceId ? workspaceNameById.get(t.workspaceId) : undefined;
    const isActive = t.id === activeTabId;
    const menu: RowMenuItem[] = [
      {
        id: 'switch',
        label: 'Switch to tab',
        run: () => dispatch({ type: 'tab/activate', id: t.id }),
      },
    ];
    // panel/add adds to the active workspace, so only its own tabs offer it.
    if (t.workspaceId && t.workspaceId === activeWorkspaceId) {
      menu.push({
        id: 'side-panel',
        label: 'Open in side panel',
        run: () => dispatch({ type: 'panel/add', id: t.id }),
      });
    }
    menu.push({
      id: 'pin',
      label: t.pinned ? 'Unpin tab' : 'Pin tab',
      run: () => dispatch({ type: 'tab/togglePin', id: t.id }),
    });
    const { url } = t;
    if (url) {
      menu.push({
        id: 'copy-link',
        label: 'Copy link',
        run: () => copyLink(url),
        keepsPaletteOpen: true,
      });
    }
    menu.push({
      id: 'close',
      label: 'Close tab',
      run: () => dispatch({ type: 'tab/close', id: t.id }),
    });
    cmds.push({
      id: `tab:${t.id}`,
      title,
      subtitle: meta(t, t.workspaceId),
      group: 'Tabs',
      kind: 'tab',
      actionLabel: isActive ? 'Current tab' : 'Switch to tab',
      favIconUrl: t.favIconUrl,
      keywords: ['tab', title, workspaceName ?? ''],
      meta: isActive ? 'Current' : undefined,
      menu,
      action: () => {
        dispatch({ type: 'tab/activate', id: t.id });
      },
    });
  }

  // Panels
  for (const entry of panelEntries) {
    const t = tabs.find((candidate) => candidate.id === entry.id);
    if (!t) continue;
    if (typeof windowId === 'number' && t.windowId !== windowId) continue;
    const title = tabTitle(t);
    const workspaceName = workspaceNameById.get(entry.workspaceId);
    const focus = () =>
      dispatch({ type: 'panel/focus', workspaceId: entry.workspaceId, id: entry.id });
    cmds.push({
      id: `panel:${entry.workspaceId}:${entry.id}`,
      title,
      subtitle: meta(t, entry.workspaceId),
      group: 'Panels',
      kind: 'panel',
      actionLabel: 'Focus panel',
      favIconUrl: t.favIconUrl,
      keywords: ['panel', 'side panel', title, workspaceName ?? ''],
      menu: [
        { id: 'focus', label: 'Focus panel', run: focus },
        {
          id: 'close',
          label: 'Close panel',
          run: () => dispatch({ type: 'tab/close', id: entry.id }),
        },
      ],
      action: focus,
    });
  }

  // Workspaces
  if (!isPrivate) {
    const tabCounts = new Map<string, number>();
    for (const t of tabs) {
      if (!t.workspaceId || panelIds.has(t.id)) continue;
      tabCounts.set(t.workspaceId, (tabCounts.get(t.workspaceId) ?? 0) + 1);
    }
    workspaces.forEach((w, index) => {
      const isActive = w.id === activeWorkspaceId;
      const count = tabCounts.get(w.id) ?? 0;
      cmds.push({
        id: `workspace:${w.id}`,
        title: w.name,
        subtitle: `${count} ${count === 1 ? 'tab' : 'tabs'}`,
        group: 'Workspaces',
        kind: 'workspace',
        actionLabel: isActive ? 'Current workspace' : 'Switch workspace',
        workspace: { name: w.name, themeId: w.themeId, icon: w.icon },
        keywords: ['workspace', w.name, isActive ? 'active current' : 'switch'],
        shortcut: workspaceShortcut(index),
        action: () => {
          dispatch({ type: 'workspace/activate', id: w.id });
        },
      });
    });
  }

  // Commands
  cmds.push({
    id: 'action:new-tab',
    title: 'New tab',
    group: 'Commands',
    kind: 'command',
    actionLabel: 'Run',
    icon: commandIcon(PlusIcon),
    keywords: ['tab', 'create', 'open', 'blank'],
    action: () => {
      // tab/create (no URL) sidesteps AboutNewTabRedirector startup-race
      // noise by using browser.tabs.create({active: true}) — Firefox
      // resolves the user's configured new-tab page on its own.
      dispatch({ type: 'tab/create' });
    },
  });
  if (activeTabId !== null) {
    const activeTab = tabs.find((t) => t.id === activeTabId);
    cmds.push({
      id: 'action:close-tab',
      title: 'Close current tab',
      group: 'Commands',
      kind: 'command',
      actionLabel: 'Run',
      icon: commandIcon(XIcon),
      keywords: ['tab', 'close', 'remove', 'promote panel'],
      action: () => {
        dispatch({ type: 'tab/close', id: activeTabId });
      },
    });
    cmds.push({
      id: 'action:reload-tab',
      title: 'Reload current tab',
      group: 'Commands',
      kind: 'command',
      actionLabel: 'Run',
      icon: commandIcon(RotateIcon),
      keywords: ['tab', 'reload', 'refresh'],
      action: () => {
        dispatch({ type: 'tab/reload', id: activeTabId });
      },
    });
    cmds.push({
      id: 'action:toggle-pin',
      title: activeTab?.pinned ? 'Unpin current tab' : 'Pin current tab',
      group: 'Commands',
      kind: 'command',
      actionLabel: 'Run',
      icon: commandIcon(PinIcon),
      keywords: ['tab', 'pin', 'pinned'],
      action: () => {
        dispatch({ type: 'tab/togglePin', id: activeTabId });
      },
    });
    cmds.push({
      id: 'action:open-in-side-panel',
      title: 'Add current tab to side panels',
      group: 'Commands',
      kind: 'command',
      actionLabel: 'Run',
      icon: commandIcon(PanelRightOpenIcon),
      keywords: ['panel', 'side panel', 'tab', 'move'],
      action: () => {
        dispatch({ type: 'panel/add', id: activeTabId });
      },
    });
  }
  cmds.push({
    id: 'action:close-side-panels',
    title: 'Close all side panels',
    group: 'Commands',
    kind: 'command',
    actionLabel: 'Run',
    icon: commandIcon(PanelRightCloseIcon),
    keywords: ['panel', 'side panel', 'close', 'clear', 'remove'],
    action: () => {
      dispatch({ type: 'panels/clear' });
    },
  });
  // The sidebar's duplicates view, while closing the active space's duplicates would close a tab
  // (duplicateCloseCount in state/tabDuplicates.ts: pinned copies never close).
  const spaceTabs = currentWindowTabs.filter(
    (t) => t.workspaceId === activeWorkspaceId && !panelIds.has(t.id),
  );
  if (activeWorkspaceId && groupDuplicates(spaceTabs).some((group) => group.close.length > 0)) {
    cmds.push({
      id: 'action:review-duplicates',
      title: 'Review duplicate tabs',
      group: 'Commands',
      kind: 'command',
      actionLabel: 'Run',
      icon: commandIcon(CopyIcon),
      keywords: ['duplicates', 'dedupe', 'same', 'tabs', 'close', 'spaces'],
      action: () => requestDuplicatesReview(),
    });
  }
  // Navigation. focusExisting: Settings and Privacy are singletons —
  // re-running the command should bring the existing tab forward rather
  // than stack duplicates inside the workspace.
  cmds.push({
    id: 'nav:settings',
    title: 'Open Settings',
    group: 'Commands',
    kind: 'command',
    actionLabel: 'Open',
    icon: commandIcon(SettingsIcon),
    keywords: ['preferences', 'options', 'Bento'],
    action: () => signalOpenSettings(),
  });
  // The Bookmarks view is for regular windows only, and only while the Bookmarks manager is on in
  // Settings (chrome refuses the open otherwise). Chrome closes this palette as it opens.
  if (!isPrivate && bookmarksEnabled) {
    cmds.push({
      id: 'nav:bookmarks',
      title: 'Open Bookmarks',
      group: 'Commands',
      kind: 'command',
      actionLabel: 'Open',
      icon: commandIcon(BookmarkIcon),
      keywords: ['bookmarks', 'links', 'boards', 'saved', 'spaces', 'notes', 'to-dos'],
      action: () => openBookmarksView(),
    });
  }
  cmds.push({
    id: 'nav:privacy',
    title: 'Open Bento Privacy Settings',
    group: 'Commands',
    kind: 'command',
    actionLabel: 'Open',
    icon: commandIcon(ShieldIcon),
    keywords: ['privacy', 'dashboard', 'site controls', 'search', 'Bento'],
    action: () => signalOpenSettings(true),
  });
  if (!isPrivate) {
    cmds.push({
      id: 'action:merge-session',
      title: 'Merge browser session',
      group: 'Commands',
      kind: 'command',
      actionLabel: 'Run',
      icon: commandIcon(MergeIcon),
      keywords: ['import', 'merge', 'session', 'browser', 'profile', 'tabs', 'Chrome', 'Firefox'],
      action: () => signalOpenMergePalette(),
    });
    cmds.push({
      id: 'workspace:new',
      title: 'New workspace',
      subtitle: `Workspace ${workspaces.length + 1}`,
      group: 'Commands',
      kind: 'command',
      actionLabel: 'Run',
      icon: commandIcon(PlusIcon),
      keywords: ['workspace', 'create', 'add'],
      action: () => {
        dispatch({
          type: 'workspace/create',
          name: `Workspace ${workspaces.length + 1}`,
        });
      },
    });
  }

  // Settings: only while searching, so the empty palette stays short. Labels only; the
  // Settings palette shows the values.
  if (searching) {
    for (const entry of SETTINGS_INDEX) {
      if (isPrivate && entry.regularOnly) continue;
      cmds.push({
        id: `settings-index:${entry.id}`,
        title: entry.label,
        subtitle: entry.group,
        group: 'Settings',
        kind: 'setting',
        actionLabel: 'Open setting',
        icon: commandIcon(SettingsIcon),
        keywords: ['settings', ...(entry.keywords ?? [])],
        action: () => signalOpenSettingAt(entry.id),
      });
    }
  }

  return cmds;
}

function workspaceInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed[0]!.toUpperCase() : '?';
}

function looksLikeEmojiValue(value: string): boolean {
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}️]/u.test(value);
}

/** A row's leading mark: favicon, workspace mark or icon. */
function RowMark({ command, colorScheme }: { command: BentoCommand; colorScheme: string }) {
  if (command.kind === 'tab' || command.kind === 'panel') {
    return <Favicon src={command.favIconUrl} className="bento-command-palette__favicon" />;
  }
  if (command.workspace) {
    const { name, themeId } = command.workspace;
    const icon = command.workspace.icon?.trim();
    return (
      <Avatar.Root
        size="sm"
        className="bento-command-palette__workspace-mark"
        {...getThemeScopeAttributes(themeId, colorScheme)}
        data-bento-emoji-icon={icon && looksLikeEmojiValue(icon) ? 'true' : undefined}
      >
        <Avatar.Fallback>{icon || workspaceInitial(name)}</Avatar.Fallback>
      </Avatar.Root>
    );
  }
  return command.icon;
}

/** The command id of the row holding the list's virtual focus. */
function focusedCommandId(list: HTMLElement | null): string | null {
  return (
    list
      ?.querySelector('[role="option"][data-muxui-state-focused]')
      ?.getAttribute('data-command-id') ?? null
  );
}

/** The tab id of the pinned tile holding DOM focus. */
function focusedTileId(target: EventTarget | null): number | null {
  const tile = target instanceof Element ? target.closest('[data-tile-id]') : null;
  return tile ? Number(tile.getAttribute('data-tile-id')) : null;
}

/** What the footer's key hints name: the Enter hint's label, and whether Actions (Cmd+K) shows. */
export interface FooterHints {
  enter?: string;
  actions: boolean;
}

/**
 * The footer's hints. While the actions menu is open the menu owns Enter, so the footer drops the
 * Enter hint and keeps only Actions, the span the menu's popup is anchored to (the same element as
 * before it opened, so the popup does not move). Otherwise a focused tile, then the focused row.
 */
export function footerHints({
  menuOpen,
  tile,
  activeTabId,
  focused,
}: {
  menuOpen: boolean;
  tile: TabSnapshot | undefined;
  activeTabId: number | null;
  focused: BentoCommand | undefined;
}): FooterHints | undefined {
  if (menuOpen) return { actions: true };
  if (tile) {
    return { enter: tile.id === activeTabId ? 'Current tab' : 'Switch to tab', actions: false };
  }
  if (focused) return { enter: focused.actionLabel, actions: !!focused.menu?.length };
  return undefined;
}

/**
 * What closes the list's hover gate again (`useRowHighlight`'s `rearmOn`): each query change, and
 * the actions menu opening and closing. A real move over the open menu opens the document-wide
 * gate, and closing the menu changes neither the query nor the list, so without the rearm the
 * row a resting pointer sits on after the menu goes would take the focus and Enter.
 */
export function hoverRearmKey(query: string, menuOpen: boolean): string | null {
  return menuOpen ? null : query;
}

/**
 * The palette's close and the reset of its view for the next show (`reset`: remount the list, drop
 * the actions menu). Close only signals `onClose`: chrome fades the host out with what it showed,
 * also while the next overlay fades in over it (a Settings result, Open Settings, Merge). The
 * reset runs from `resetOnHide`'s subscription once chrome has hidden the host, after the fade;
 * a reopen during the fade cancels that hide, so the palette shows on as it was. Resetting at
 * close remounted the list at once: it jumped to its first row in the frames before the fade.
 * Every hide resets, also one chrome starts (toggle, another overlay's stack rule).
 * Exported for tests, which cannot render the portal.
 */
export function paletteCloseCycle(onClose: () => void, reset: () => void) {
  return {
    close: () => onClose(),
    /** Subscribes the reset to chrome hiding the host; returns the unsubscribe. */
    resetOnHide: () => subscribeToHostHidden(reset),
  };
}

function isActionsShortcut(event: globalThis.KeyboardEvent): boolean {
  return (
    event.key.toLowerCase() === 'k' &&
    event.metaKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.shiftKey
  );
}

export default function CommandPalette({ onClose, initialQuery = '' }: CommandPaletteProps) {
  // The row actions menu (Cmd+K): the row it was opened for, kept while it plays its exit.
  const [menu, setMenu] = useState<{ command: BentoCommand; open: boolean } | null>(null);
  const menuIsOpen = menu?.open ?? false;
  const menuOpen = useRef(false);
  menuOpen.current = menuIsOpen;
  const actionsHintRef = useRef<HTMLSpanElement>(null);
  // Mux's Menu has no autofocus option, and a menu opened by Cmd+K (no trigger) focuses only its
  // list, so Enter would do nothing until an arrow key. Focus the first item once it is rendered.
  useEffect(() => {
    if (!menuIsOpen) return;
    const frame = requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>('.bento-command-palette__menu [role="menuitem"]')
        ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [menuIsOpen]);
  // Each hide remounts the list, so the next show starts on the first row with the hover gate
  // closed (autoFocusFirst focuses the first row of a new list once the search field has focus).
  const [listKey, setListKey] = useState(0);
  const resetView = useCallback(() => {
    setMenu(null);
    setListKey((key) => key + 1);
  }, []);
  // CommandPalette.Root is permanently open inside this component — the
  // chrome host overlay's visibility is what actually shows/hides the
  // palette. Keeping open=true means: (a) no remount on each show, so
  // opening is instant after first paint, and (b) Mux's enter animation
  // only runs the first time, while subsequent opens fade via the chrome
  // opacity transition. close() only signals the parent (which signals
  // chrome); the view resets once chrome has hidden the host.
  const cycle = useMemo(() => paletteCloseCycle(onClose, resetView), [onClose, resetView]);
  useEffect(cycle.resetOnHide, [cycle]);
  const { close } = cycle;
  const [query, setQuery] = useState(initialQuery);
  const searching = query.trim() !== '';
  const colorScheme = useResolvedColorScheme();
  const commands = useCommands(query);
  const pinned = usePinnedTiles();
  // Each workspace mark renders in its own workspace's theme scope.
  useThemeSheets(commands.flatMap((c) => (c.workspace ? [c.workspace.themeId] : [])));
  const palette = useCommandPalette<BentoCommand>({
    commands,
    query,
    onQueryChange: setQuery,
    close,
  });

  // The row holding the list's virtual focus, for the footer. Key handlers read the DOM instead.
  const listEl = useRef<HTMLDivElement | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // The query and the actions menu close the hover gate again: rows that move under a resting
  // pointer as the results change, or that the closing menu uncovers, must not take the focus,
  // which is the row Enter runs (Firefox reports the row under a stationary pointer with a
  // pointerover; only a real move reopens the gate).
  const highlightRef = useRowHighlight(undefined, hoverRearmKey(query, menuIsOpen));
  const listRef = useCallback(
    (list: HTMLDivElement | null) => {
      highlightRef(list);
      listEl.current = list;
      if (!list) return;
      const read = () => setFocusedId(focusedCommandId(list));
      const observer = new MutationObserver(read);
      observer.observe(list, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-muxui-state-focused'],
      });
      read();
      return () => {
        observer.disconnect();
        highlightRef(null);
        listEl.current = null;
      };
    },
    [highlightRef],
  );
  // The pinned tile holding DOM focus, which takes the footer while the list shows no focus.
  const [tileId, setTileId] = useState<number | null>(null);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => setTileId(focusedTileId(event.target));
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);
  const tile = searching ? undefined : pinned.find((tab) => tab.id === tileId);
  const activeTabId = useTabsStore((s) => s.activeId);
  // Focus in the open menu clears the list's virtual focus; footerHints covers that case.
  const hints = footerHints({
    menuOpen: menuIsOpen,
    tile,
    activeTabId,
    focused: palette.filteredCommands.find((c) => c.id === focusedId),
  });

  // Esc and Cmd+K, on the window in the capture phase so they come before React Aria and reach
  // the palette wherever the focus is (search field, tiles, Close, Clear, the open menu). Chrome
  // leaves Esc to this document (docs/technical/palettes-and-address-bar.md).
  const keys = useRef({ query, commands: palette.filteredCommands, setQuery, close });
  keys.current = { query, commands: palette.filteredCommands, setQuery, close };
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        // An open menu closes first: React Aria gives Esc to the topmost overlay. Otherwise
        // this owns Esc, so neither the SearchField (which clears its own value, not the
        // controlled query, and then takes the next Esc too) nor the modal sees it.
        if (menuOpen.current) return;
        event.preventDefault();
        event.stopPropagation();
        if (keys.current.query === '') {
          keys.current.close();
          return;
        }
        keys.current.setQuery('');
        document.querySelector<HTMLInputElement>('.bento-command-palette__input')?.focus();
        return;
      }
      if (!isActionsShortcut(event)) return;
      // Always: this is what keeps Firefox's accel+K (key_search) from running.
      event.preventDefault();
      if (menuOpen.current) {
        setMenu((current) => (current ? { ...current, open: false } : null));
        return;
      }
      // The focused row's menu; a focused tile (or Close, Clear) leaves no row focused.
      const id = focusedCommandId(listEl.current);
      const command = keys.current.commands.find((c) => c.id === id);
      if (command?.menu?.length) setMenu({ command, open: true });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Refocus the search input every time the chrome process focuses the
  // palette frame. Because the palette stays mounted between opens (no
  // reload), autoFocus only fires on first mount — without this effect
  // subsequent opens would land focus wherever it was last (often blurred
  // because the host went display:none). Selecting existing text lets the
  // user immediately type a new query to replace, Spotlight-style.
  useEffect(() => {
    const focusSearch = () => {
      const input = document.querySelector(
        '.bento-command-palette__input',
      ) as HTMLInputElement | null;
      if (!input) return;
      input.focus();
      input.select();
    };
    focusSearch();
    window.addEventListener('focus', focusSearch);
    return () => window.removeEventListener('focus', focusSearch);
  }, []);

  const runMenuItem = (item: RowMenuItem) => {
    item.run();
    if (!item.keepsPaletteOpen) close();
  };
  const activateTile = (tab: TabSnapshot) => {
    dispatch({ type: 'tab/activate', id: tab.id });
    close();
  };

  return (
    <MuxCommandPalette.Root
      open={true}
      closeOnSelect={false}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      {/* Scrimless: the page and the toolbar stay undimmed; an outside press still dismisses. */}
      <MuxCommandPalette.Backdrop dismissable>
        <MuxCommandPalette.Popup
          aria-label="Command palette"
          className="bento-command-palette__dialog"
        >
          <MuxCommandPalette.Title className="bento-command-palette__sr-only">
            Command palette
          </MuxCommandPalette.Title>
          <MuxCommandPalette.Content className="bento-command-palette__content" autoFocusFirst>
            <MuxCommandPalette.SearchField className="bento-command-palette__search-field">
              <span className="bento-command-palette__search-icon">
                <BentoIcon icon={SearchIcon} size="md" />
              </span>
              <MuxCommandPalette.Input
                placeholder="Search tabs, workspaces and commands"
                className="bento-command-palette__input"
                value={palette.query}
                onChange={(event) => palette.setQuery(event.currentTarget.value)}
                autoFocus
              />
              {palette.query.length > 0 ? (
                <MuxCommandPalette.ClearButton
                  aria-label="Clear search"
                  onClick={() => palette.setQuery('')}
                  {...IN_TAB_ORDER}
                />
              ) : null}
              <MuxCommandPalette.Close
                aria-label="Close command palette"
                className="bento-command-palette__close"
                {...IN_TAB_ORDER}
              />
            </MuxCommandPalette.SearchField>
            {!searching && pinned.length > 0 ? (
              <>
                {/* The list's section header part, outside the list: the toolbar names itself. */}
                <MuxCommandPalette.SectionHeader
                  aria-hidden
                  className="bento-command-palette__pinned-header"
                >
                  Pinned
                </MuxCommandPalette.SectionHeader>
                <Toolbar aria-label="Pinned tabs" className="bento-command-palette__tiles">
                  {pinned.map((tab) => (
                    <Button
                      key={tab.id}
                      variant="ghost"
                      className="bento-command-palette__tile"
                      data-tile-id={tab.id}
                      onActivate={() => activateTile(tab)}
                    >
                      <span className="bento-command-palette__tile-mark">
                        <Favicon
                          src={tab.favIconUrl}
                          className="bento-command-palette__tile-favicon"
                        />
                      </span>
                      <span className="bento-command-palette__tile-label">{tabTitle(tab)}</span>
                    </Button>
                  ))}
                </Toolbar>
              </>
            ) : null}
            <MuxCommandPalette.ListBox
              key={listKey}
              ref={listRef}
              aria-label="Commands"
              className={`bento-command-palette__listbox ${ROW_HIGHLIGHT_CLASS}`}
              {...FOCUS_ON_HOVER}
            >
              {palette.groupedCommands.map((group) => (
                <MuxCommandPalette.Section key={group.id}>
                  <MuxCommandPalette.SectionHeader>{group.title}</MuxCommandPalette.SectionHeader>
                  {group.commands.map((command) => (
                    <MuxCommandPalette.Item
                      key={command.id}
                      {...palette.getItemProps(command)}
                      data-command-id={command.id}
                      textValue={commandTextValue(command)}
                    >
                      <MuxCommandPalette.ItemIcon>
                        <RowMark command={command} colorScheme={colorScheme} />
                      </MuxCommandPalette.ItemIcon>
                      <MuxCommandPalette.ItemContent>
                        <MuxCommandPalette.ItemTitle>{command.title}</MuxCommandPalette.ItemTitle>
                        {command.subtitle ? (
                          <MuxCommandPalette.ItemDescription>
                            {command.subtitle}
                          </MuxCommandPalette.ItemDescription>
                        ) : null}
                      </MuxCommandPalette.ItemContent>
                      {command.shortcut ? (
                        <MuxCommandPalette.ItemMeta>
                          <MuxCommandPalette.Shortcut keys={command.shortcut} />
                        </MuxCommandPalette.ItemMeta>
                      ) : command.meta ? (
                        <MuxCommandPalette.ItemMeta>{command.meta}</MuxCommandPalette.ItemMeta>
                      ) : null}
                      <MuxCommandPalette.ItemAction>
                        {command.actionLabel}
                      </MuxCommandPalette.ItemAction>
                    </MuxCommandPalette.Item>
                  ))}
                </MuxCommandPalette.Section>
              ))}
            </MuxCommandPalette.ListBox>
            {palette.filteredCommands.length === 0 ? (
              <MuxCommandPalette.Empty>No matching commands.</MuxCommandPalette.Empty>
            ) : null}
            {/* Kept while there are results, so the bar keeps its height when focus leaves the rows
                for Close or Clear; its hints name the target only. */}
            {palette.filteredCommands.length > 0 || hints ? (
              <MuxCommandPalette.Footer className="bento-command-palette__footer">
                {hints?.enter ? (
                  <span>
                    {hints.enter} <MuxCommandPalette.Shortcut keys={['↵']} />
                  </span>
                ) : null}
                {hints?.actions ? (
                  <span ref={actionsHintRef}>
                    Actions <MuxCommandPalette.Shortcut keys={['⌘', 'K']} />
                  </span>
                ) : null}
              </MuxCommandPalette.Footer>
            ) : null}
          </MuxCommandPalette.Content>
          {/* Inside the popup, so the dialog's focus scope and Esc treat it as a nested overlay. */}
          {menu ? (
            <Menu.Root
              open={menu.open}
              onOpenChange={(open) => {
                if (!open) setMenu((current) => (current ? { ...current, open: false } : null));
              }}
            >
              <Menu.Popup anchorRef={actionsHintRef} placement="top-end" offset={8}>
                <Menu.List
                  aria-label={`Actions for ${menu.command.title}`}
                  className="bento-command-palette__menu"
                >
                  {menu.command.menu?.map((item) => (
                    <Menu.Item
                      key={item.id}
                      id={item.id}
                      textValue={item.label}
                      onAction={() => runMenuItem(item)}
                    >
                      {item.label}
                    </Menu.Item>
                  ))}
                </Menu.List>
              </Menu.Popup>
            </Menu.Root>
          ) : null}
        </MuxCommandPalette.Popup>
      </MuxCommandPalette.Backdrop>
    </MuxCommandPalette.Root>
  );
}
