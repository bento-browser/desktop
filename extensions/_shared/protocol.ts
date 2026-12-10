// Cross-extension wire protocol. Imported by both bento-shell and bento-tools
// via the `@shared/*` TS path alias (configured in tsconfig.base.json).
//
// Pattern (§4.2): bento-shell sends Action messages to bento-tools, which
// performs the mutation against persistent state and broadcasts Event deltas
// back. The shell's Zustand stores are downstream mirrors.

import type { UiScale } from './ui-scale';

export const SHELL_TOOLS_PORT = 'bento-shell<->bento-tools';

/** Compact tab payload sent over the wire. */
export interface TabSnapshot {
  id: number;
  windowId: number;
  index: number;
  /** Optional Bento-side display name for the sidebar. Does not mutate
   * the page title; the live browser title remains in `title`. */
  customTitle?: string;
  title: string;
  /** Current tab URL, when Firefox exposes one. May be absent for blank,
   * internal placeholder, or still-resolving tabs. */
  url?: string;
  favIconUrl?: string;
  active: boolean;
  pinned: boolean;
  audible: boolean;
  /** True when Firefox has muted this tab. Kept separate from `audible`
   * because muted media tabs must still expose the unmute affordance. */
  muted: boolean;
  /** True while the tab is loading (browser.tabs status === 'loading').
   * Surfaces the throbber on the sidebar tab row. */
  loading?: boolean;
  /** True when Firefox has unloaded the tab (SleepPolicy or user discard).
   * Sidebar dims the favicon so users can see at a glance which tabs are
   * sleeping vs. resident in memory. */
  discarded?: boolean;
  /** Set while the tab's top-level document is one of Firefox's own pages for a failure:
   * `crashed` (the crashed-tab page, `about:tabcrashed`, after a content process crash),
   * `unavailable` (a site that cannot be reached, `about:neterror` and `about:httpsonlyerror`),
   * `certificate-warning` (`about:certerror` and the TLS failures of `about:neterror`) or
   * `blocked` (`about:blocked` for Safe Browsing, `about:restricted` for parental controls,
   * and a site blocked by enterprise policy). Read by bento-tools from the browser's actual
   * document, never inferred from the favicon or URL, which a website controls. Absent
   * otherwise. */
  pageError?: 'crashed' | 'unavailable' | 'certificate-warning' | 'blocked';
  /** Workspace this tab belongs to. Undefined during the brief window between
   * tab creation and tools assigning it to the active workspace. */
  workspaceId?: string;
  /** Optional workspace-scoped tab folder membership. Folder metadata is
   * mirrored separately through tabFolders/* events; membership rides tab
   * deltas so tab closure automatically drops the binding. */
  folderId?: string;
  /** When the tab was last in use, in epoch ms: Firefox's value when tools first sees the tab, then
   * the time it was last selected or deselected. Rides the `active` change of an activation, so it
   * adds no delta of its own. Absent when Firefox gave none. */
  lastAccessed?: number;
}

/** The fields an `updated` delta changes. `null` clears a field (`favIconUrl`, `url`, `customTitle`
 * and `pageError`): a private window's relay JSON-serialises messages, which drops an `undefined`
 * property and so would leave the old value in the shell's mirror. Snapshots never hold `null`; the
 * shell's tabs store deletes the field. `workspaceId` and `folderId` still clear with `undefined`. */
export type TabChanges = { [K in keyof TabSnapshot]?: TabSnapshot[K] | null };

export type TabDelta =
  | { kind: 'created'; tab: TabSnapshot }
  | { kind: 'updated'; id: number; changes: TabChanges }
  | { kind: 'removed'; id: number }
  | { kind: 'activated'; id: number; windowId: number };

/** Workspace metadata. `themeId` keys into the theme presets registry
 * (`extensions/bento-shell/src/theme/presets/index.ts`) and is mirrored
 * onto `<html data-bento-theme="…">` for both the shell and the chrome
 * window. */
export interface Workspace {
  id: string;
  name: string;
  /** Theme preset id. Resolves to a `BentoThemeMeta` in the shell's
   * presets registry. Undefined falls back to the Default theme. */
  themeId?: string;
  /** Optional emoji or short string rendered in the workspace switcher. */
  icon?: string;
  createdAt: number;
  /** The temporary Private workspace of one private window. It lives in memory
   * only and is sent to that window's documents alone. */
  private?: true;
}

export type WorkspaceDelta =
  | { kind: 'created'; workspace: Workspace }
  | { kind: 'updated'; id: string; changes: Partial<Workspace> }
  | { kind: 'removed'; id: string }
  /** When `windowId` is present the activation is scoped to that chrome
   * window only (Bento's per-window active workspace). When absent it's
   * a global activation: legacy single-window UI and tools-internal flows
   * use this form and every shell mirror treats it as "the active id for
   * everyone". Shells that track per-window state should apply the new
   * id to `activeIdByWindow[windowId]` when present, otherwise to the
   * fallback `activeId` field. */
  | { kind: 'activated'; id: string; windowId?: number };

export interface TabFolder {
  id: string;
  workspaceId: string;
  name: string;
  order: number;
  collapsed: boolean;
  createdAt: number;
}

export type TabFolderDelta =
  | { kind: 'created'; folder: TabFolder }
  | { kind: 'updated'; id: string; changes: Partial<TabFolder> }
  | { kind: 'removed'; id: string };

/** User-configurable Bento settings. Persisted in storage.local; defaults
 * mirror the values declared in prefs/bento.js (the latter remain the source
 * of truth for "what Bento ships as"; SettingsStore lets users override).
 *
 * Add a new field by: (1) extending this interface, (2) adding a default
 * in DEFAULT_SETTINGS in SettingsStore.ts, (3) reading it where consumed.
 * Reverting a field to default = removing it from storage.local. */
/** Exported workspace snapshot schema. Used for manual export/import and
 * auto-backups. Versioned so the importer can migrate older exports. */
export interface BentoExportSchema {
  schemaVersion: 1 | 2;
  bentoVersion: string;
  exportedAt: number;
  workspaces: Array<{
    id: string;
    name: string;
    themeId?: string;
    icon?: string;
    createdAt: number;
    tabs: Array<{
      url: string;
      title: string;
      customTitle?: string;
      pinned: boolean;
    }>;
    panels: Array<{
      panelKey?: string;
      url: string;
      widthPx?: number;
      subdivision?: {
        mode: SubdivisionMode;
        topHeightFraction: number;
        subPanelUrls: string[];
        splitRatio?: number;
      };
    }>;
    /** Workspace-scoped main content slot width in CSS pixels. */
    mainWidthPx?: number;
    /** Workspace-scoped panel-strip horizontal scroll position in CSS pixels. */
    stripScrollLeft?: number;
    panelLayout?: PanelLayoutExport;
    pinnedPanels: Array<{
      panelKey?: string;
      url?: string;
      order: number;
      widthPx?: number;
    }>;
  }>;
  settings?: Partial<BentoSettings>;
  savedPanels: Array<{
    title: string;
    url: string;
  }>;
}

export interface ImportOptions {
  importSettings: boolean;
  importSavedPanels: boolean;
  replaceExisting: boolean;
}

export interface ImportSummary {
  workspacesCreated: number;
  tabsOpened: number;
  panelsRestored: number;
  settingsApplied: boolean;
}

export interface BackupListEntry {
  id: string;
  createdAt: number;
  workspaceCount: number;
  tabCount: number;
  /** New records are filtered at schema construction. Untagged or unknown
   * pre-fix records are retained but must not be represented as safe. */
  privacySafety: 'private-filtered-v1' | 'legacy-unknown';
}

export type SidebarShortcutBehavior = 'collapse' | 'hide';

export interface BentoSettings {
  /** Tab sleep on/off. When false, SleepPolicy's sweep is a no-op. */
  tabSleepEnabled: boolean;
  /** Minutes of inactivity before a tab is eligible for discard. */
  tabSleepAfterMinutes: number;
  /** Last-N most-recently-active tabs per workspace that stay warm. */
  tabSleepKeepAlivePerWorkspace: number;
  /** False until the user dismisses the first-run welcome banner. The banner
   * surfaces only when this is false; flipping it true hides the banner
   * everywhere (storage.local persists the choice across launches). */
  welcomeSeen: boolean;
  /** Color mode for Bento's chrome + shell UI. Plumbed by setting
   * data-color-mode on the shell's <html> AND on the chrome window's
   * <window> root — the Mux color-mode cascade (rewritten to
   * :root selectors by scripts/generate-chrome-tokens.mjs) does the
   * rest. 'system' resolves to the current OS color scheme at render time
   * while preserving the user-facing Auto setting. */
  uiColorMode: UiColorModePref;
  /** Scale of the whole Bento window (chrome, shell UI and web content) relative to the display's
   * own size: the text of the factor, '1' for none. One profile-wide value; tools turns it into
   * Firefox's `layout.css.devPixelsPerPx` for every window. */
  uiScale: UiScale;
  /** Show status tints on tab rows when the shell supports them. */
  tabStateTintsEnabled: boolean;
  /** Use custom tab-state artwork when the shell supports it. Independent of tints. */
  customTabStateIconsEnabled: boolean;
  /** Color mode hint forwarded to web content via
   * browser.browserSettings.overrideContentColorScheme. The page is
   * told to render in the chosen mode regardless of OS preference.
   * Independent of uiColorMode so the user can keep Bento dark while
   * pages render light, or vice versa. */
  contentColorMode: ColorModePref;
  /** Sidebar collapsed state. When true, the chrome shrinks the sidebar
   * to a narrow rail showing only tab favicons + workspace avatar; the
   * footer buttons stack vertically (with the collapse-toggle pinned at
   * the same screen position so the cursor doesn't have to move). */
  sidebarCollapsed: boolean;
  /** Sidebar hidden state. Set by the Cmd/Ctrl+S shortcut when
   * sidebarShortcutBehavior is 'hide'. The chrome removes the sidebar's
   * effective layout footprint while keeping the collapsed rail available
   * through left-edge hover; the same shortcut restores the expanded sidebar. */
  sidebarHidden: boolean;
  /** Minimized sidebar target used by Cmd/Ctrl+S. 'collapse' preserves the
   * narrow rail behavior; 'hide' removes the sidebar's effective layout
   * footprint while preserving a left-edge hover reveal for the collapsed rail. */
  sidebarShortcutBehavior: SidebarShortcutBehavior;
  /** Default width (CSS pixels) applied to a newly-added panel before
   * the user has dragged its splitter. Also used as the default minimum
   * width for an unresized main content slot while side panels consume
   * space. Persists per side panel after the first drag
   * (PanelStore.setWidth). 640 is wide enough for most sites' content
   * without horizontally squishing them yet narrow enough that 2-3
   * panels fit comfortably on a typical 1440px+ viewport. */
  defaultPanelWidthPx: number;
  /** Preset widths (CSS pixels) surfaced in each side panel header's
   * kebab menu. Clicking a preset resizes only the panel whose menu is
   * open, via panel/setWidth (same code path the drag-splitter uses).
   * Order is preserved as the user entered it — no auto-sort, no
   * dedup. Empty array = the kebab menu shows no presets (still opens,
   * lets future menu items live there). Defaults [320, 480, 768, 1280]
   * cover narrow chat / standard reading / wide research / near-full-
   * width split-screen breakpoints. */
  customPanelSizes: number[];
  /** Wrap Cmd/Ctrl+Shift+Left/Right panel cycling at the ends of the strip. When
   * false (default), pressing the Right shortcut at the Add-panel trailer (or
   * the Left shortcut at the main panel) is a no-op — cycling clamps at the
   * endpoints. When true, Right at the trailer wraps back to the main panel and
   * Left at the main panel wraps forward to the trailer. */
  panelCycleWraparound: boolean;
  /** Render outer box shadows around split-view panels. Enabled by
   * default; disabling removes the chrome-side shadow proxy elements for
   * users who prefer flatter panels or want less visual separation. */
  panelShadowsEnabled: boolean;
  /** Rounded corner radius, in CSS pixels, for Bento split-view panel
   * frames. The default matches the current Mux radius-m panel
   * corner value. */
  panelCornerRadiusPx: number;
  /** Splitter hit target size, in CSS pixels, for Bento split-view
   * panel boundaries. This also controls the visual gap between panels.
   * The default matches the current hard-coded splitter size. */
  panelSplitterSizePx: number;
  /** The Bookmarks manager is on (default off). When false, chrome refuses to open the Bookmarks
   * view (and closes it if it is open), Cmd/Ctrl+Shift+O goes back to Firefox's Library, and the
   * command palette hides "Open Bookmarks". The bookmarks are Firefox's own (Places), so turning
   * the manager off deletes nothing. */
  bookmarksEnabled: boolean;
  /** Automatic periodic backup of workspace state to storage.local. */
  autoBackupEnabled: boolean;
  /** Minutes between automatic backups. */
  autoBackupIntervalMinutes: number;
  /** Maximum number of automatic backups to retain (FIFO). */
  autoBackupMaxCount: number;
  /** Bento privacy preset selected by the user. `custom` is computed in the
   * live privacy snapshot and is never stored here. */
  privacyProtectionLevel: SelectablePrivacyProtectionLevel;
  /** Default search engine id for the fresh-profile search bundle. */
  defaultSearchEngine: SearchEngineId;
}

export type ColorModePref = 'light' | 'dark';
export type UiColorModePref = ColorModePref | 'system';
export type PrivacyProtectionLevel = 'standard' | 'enhanced' | 'hardened' | 'custom';
export type SelectablePrivacyProtectionLevel = Exclude<PrivacyProtectionLevel, 'custom'>;
export type SearchEngineId = string;
export interface SearchEngineChoice {
  id: SearchEngineId;
  name: string;
  isDefault: boolean;
  iconUrl?: string;
}
export interface SearchEnginesSnapshot {
  defaultSearchEngine: SearchEngineId;
  availableSearchEngines: SearchEngineChoice[];
}
export type PrivacyAdvancedKey =
  | 'safeBrowsingEnabled'
  | 'remoteSafeBrowsingEnabled'
  | 'drmEnabled'
  | 'sanitizeOnShutdown'
  | 'resistFingerprinting'
  | 'letterboxing'
  | 'networkPrediction'
  | 'peerConnection'
  | 'webRTCIPHandlingPolicy'
  | 'httpsOnlyMode'
  | 'searchSuggestionsEnabled'
  | 'diskCacheEnabled'
  | 'webglEnabled'
  | 'webgpuEnabled'
  | 'passwordSavingEnabled'
  | 'formHistoryEnabled';

export type SubdivisionMode = 'single' | 'dual';

export type PanelLayoutStatus =
  | 'root-panel'
  | 'subdivision-top'
  | 'subdivision-bottom'
  | 'split-child'
  | 'chooser-owner'
  | 'unknown';

export type PanelLayoutFillMode = 'single' | 'dual';

export type PanelLayoutMoveTarget =
  | { type: 'root'; index: number }
  | { type: 'chooser'; chooserId: string }
  | {
      type: 'horizontal';
      groupId: string;
      row: 'top' | 'bottom';
      position: 'before' | 'after';
    };

export interface PanelLayoutSync {
  root: PanelLayoutSyncRootNode[];
}

export interface DevtoolsPanelLinkSync {
  devtoolsTabId: number;
  callerTabId: number | null;
  inspectedTabId: number;
}

export type PanelLayoutSyncRootNode = PanelLayoutSyncPanelNode | PanelLayoutSyncVerticalGroupNode;

export type PanelLayoutSyncVerticalTopNode =
  PanelLayoutSyncPanelNode | PanelLayoutSyncHorizontalGroupNode;

export type PanelLayoutSyncVerticalBottomNode =
  PanelLayoutSyncPanelNode | PanelLayoutSyncChooserNode | PanelLayoutSyncHorizontalGroupNode;

export interface PanelLayoutSyncPanelNode {
  kind: 'panel';
  tabId: number;
}

export interface PanelLayoutSyncVerticalGroupNode {
  kind: 'group';
  id: string;
  axis: 'vertical';
  ratio: number;
  children: [PanelLayoutSyncVerticalTopNode, PanelLayoutSyncVerticalBottomNode];
}

export interface PanelLayoutSyncHorizontalGroupNode {
  kind: 'group';
  id: string;
  axis: 'horizontal';
  ratio: number;
  children: [PanelLayoutSyncPanelNode, PanelLayoutSyncPanelNode];
}

export interface PanelLayoutSyncChooserNode {
  kind: 'chooser';
  id: string;
  ownerTabId: number;
}

export interface PanelLayoutExport {
  root: PanelLayoutExportRootNode[];
}

export type PanelLayoutExportRootNode =
  PanelLayoutExportPanelNode | PanelLayoutExportVerticalGroupNode;

export type PanelLayoutExportVerticalTopNode =
  PanelLayoutExportPanelNode | PanelLayoutExportHorizontalGroupNode;

export type PanelLayoutExportVerticalBottomNode =
  PanelLayoutExportPanelNode | PanelLayoutExportChooserNode | PanelLayoutExportHorizontalGroupNode;

export interface PanelLayoutExportPanelNode {
  kind: 'panel';
  panelKey: string;
}

export interface PanelLayoutExportVerticalGroupNode {
  kind: 'group';
  id: string;
  axis: 'vertical';
  ratio: number;
  children: [PanelLayoutExportVerticalTopNode, PanelLayoutExportVerticalBottomNode];
}

export interface PanelLayoutExportHorizontalGroupNode {
  kind: 'group';
  id: string;
  axis: 'horizontal';
  ratio: number;
  children: [PanelLayoutExportPanelNode, PanelLayoutExportPanelNode];
}

export interface PanelLayoutExportChooserNode {
  kind: 'chooser';
  id: string;
  ownerPanelKey: string;
}

/** One reviewed address of a `tabs/closeDuplicates`: the copies to close and the copies the
 * review kept. */
export interface DuplicateCloseGroup {
  url: string;
  close: number[];
  keep: number[];
}

export type Action =
  /** Sent once per shell-document connection so bento-tools learns which
   * chrome window this shell instance lives in. Per-window awareness is
   * the foundation for multi-window features (synced windows, per-window
   * active workspace). Architectural note: bento-shell's background is a
   * SINGLETON across all chrome windows — every shell document shares one
   * port to tools — so the port itself can't be window-tagged. Each shell
   * document instead identifies itself with this action on mount, and
   * every subsequent dispatch carries the same windowId on the wire
   * envelope (see WireAction). */
  | { type: 'shell/hello'; windowId: number }
  | { type: 'tabs/requestSnapshot' }
  | { type: 'tabFolders/requestSnapshot' }
  /** Select the tab, switching the window to its workspace first. When another window shows that
   * workspace, that window is raised and the tab selected there. */
  | { type: 'tab/activate'; id: number }
  /** "Also open in": go to `copyId`, a copy of `sourceId`'s address in another space. Tools goes
   * there only when `sourceId` is in the sending window, the copy still has exactly its URL, and
   * the copy is a regular sidebar tab of a regular window; a private window's request is refused.
   * Then it behaves as `tab/activate` on `copyId`. */
  | { type: 'tab/goToCopy'; sourceId: number; copyId: number }
  | { type: 'tab/close'; id: number }
  | { type: 'tabs/close'; ids: number[] }
  | { type: 'tabs/reload'; ids: number[]; bypassCache?: boolean }
  | { type: 'tab/closeMain'; id: number }
  | { type: 'tab/rename'; id: number; title: string }
  | { type: 'tab/assignWorkspace'; id: number; workspaceId: string }
  /** Assign multiple existing sidebar tabs to a workspace. Used by the
   * sidebar's multi-select context menu; tools applies the same cleanup
   * policy as single-tab assignment after the batch finishes. */
  | { type: 'tabs/assignWorkspace'; ids: number[]; workspaceId: string }
  | { type: 'tabFolder/create'; id?: string; name?: string; tabIds: number[] }
  | { type: 'tabFolder/rename'; id: string; name: string }
  | { type: 'tabFolder/delete'; id: string }
  | { type: 'tabFolder/setCollapsed'; id: string; collapsed: boolean }
  | { type: 'tabFolder/reorder'; workspaceId: string; orderedIds: string[] }
  | { type: 'tabFolder/assignWorkspace'; id: string; workspaceId: string }
  /** Assign tabs to a folder, or clear folder membership. Folder members
   * are always normal unpinned tabs; tools demotes pinned sources before
   * applying a non-null folder target. */
  | { type: 'tabs/setFolder'; ids: number[]; folderId: string | null }
  /** Create a new workspace and move the selected sidebar tabs into it.
   * The new workspace auto-activates in the requesting window. */
  | { type: 'tabs/moveToNewWorkspace'; ids: number[]; name?: string }
  /** Open `url` in a new tab. When `focusExisting` is set, the handler
   * first looks for a tab in the source window's active workspace whose
   * URL exactly matches `url`; if found, it activates that tab instead
   * of creating a new one. Useful for singleton internal pages (Bento
   * Settings, Privacy) where re-opening the button should bring the
   * existing tab forward rather than stack duplicates. */
  | { type: 'tab/openUrl'; url: string; active?: boolean; focusExisting?: boolean }
  /** Restore the most recently closed tab/window entry using Firefox's
   * SessionStore-backed WebExtension sessions API. */
  | { type: 'tab/reopenClosed' }
  /** Close the duplicates the sidebar reviewed (`groupDuplicates` in `tab-duplicates.ts` picks
   * them), as one action. Per address, `close` names the copies to close and `keep` the copies
   * the review kept. At removal tools closes a copy only if it still exists, is in `workspaceId`
   * and the sending window, still has exactly `url`, is not pinned, and a copy named in `keep`
   * still has that URL in that workspace and is not closing: never every copy of an address.
   * When the window's active tab is among them, a kept copy (a pinned one first) is selected
   * first. Tools answers with `tabs/duplicatesClosed` once every close settled.
   * `operationId` is a client UUID (`crypto.randomUUID()`) that `tabs/undoCloseDuplicates`
   * names: only the latest close of a window can be undone, and only once. */
  | {
      type: 'tabs/closeDuplicates';
      operationId: string;
      workspaceId: string;
      groups: DuplicateCloseGroup[];
    }
  /** Reopen every tab a `tabs/closeDuplicates` closed, in the window that sent it: through Firefox
   * session restore (as Cmd+Shift+T does) while the closed entry exists, else as a new unloaded
   * tab at the same address, workspace, folder and position. Ignored when `operationId` is not
   * the window's latest completed close, was already undone, or came from another window. */
  | { type: 'tabs/undoCloseDuplicates'; operationId: string }
  /** Open a new tab at the user's configured new-tab page (about:newtab,
   * about:home, or whatever the pref points at). Uses
   * browser.tabs.create({active: true}) — no explicit URL — which avoids
   * the AboutNewTabRedirector startup-race noise that hits when chrome
   * tries to resolve about:newtab before activity-stream is ready.
   * `index` is a Firefox tab-strip index, used by the sidebar context
   * menu's "New tab below" command to insert after the clicked row. */
  | { type: 'tab/create'; active?: boolean; index?: number }
  | { type: 'tab/reload'; id: number; bypassCache?: boolean }
  | { type: 'tab/unload'; id: number }
  | { type: 'tab/setPinned'; id: number; pinned: boolean }
  | { type: 'tab/togglePin'; id: number }
  | { type: 'tab/toggleMuted'; id: number }
  | { type: 'workspaces/requestSnapshot' }
  | { type: 'workspace/create'; name: string; themeId?: string; icon?: string }
  /** Atomic update for the editable workspace fields (name + themeId + icon).
   * The edit-workspace dialog dispatches a single `workspace/update` so the
   * sidebar mirror sees one delta instead of three flickering ones, and a
   * future history/undo stack records one logical change. */
  | {
      type: 'workspace/update';
      id: string;
      changes: Partial<Pick<Workspace, 'name' | 'themeId' | 'icon'>>;
    }
  | { type: 'workspace/delete'; id: string; closeTabs?: boolean }
  | { type: 'workspace/activate'; id: string }
  | { type: 'settings/requestSnapshot' }
  | { type: 'settings/update'; changes: Partial<BentoSettings> }
  /** Add an existing tab to the active workspace's side panels. Appends
   * to the panel strip (rightmost slot). No-op if already a panel.
   * Multi-panel: each workspace can have arbitrary N panels, scrolled
   * horizontally if they overflow. */
  | { type: 'panel/add'; id: number }
  | { type: 'panel/addDevtools'; tabId: number; forTabId: number | null; inspectedTabId: number }
  /** Focus an existing side panel. Used by chrome-adjacent UI such as the
   * command palette: tools activates the panel's workspace for the source
   * window, then emits panels/sync with scrollToPanelTabId so chrome scrolls
   * the strip and focuses that panel without demoting it into the main slot. */
  | { type: 'panel/focus'; workspaceId: string; id: number }
  /** Open `url` in a new tab and insert it as a panel. Default
   * (`position` omitted or `'after'`): inserts immediately after the
   * source panel — `sourceTabId === null` means the right-click happened
   * in the main panel and the new panel becomes the first side panel
   * (position 0); otherwise the new panel is inserted at sourceTabId's
   * index + 1. Backs the "Open in new panel" link context-menu item.
   *
   * `position: 'end'` ignores `sourceTabId` and appends to the end of
   * the panel strip — used by the Add-panel trailer ("+" button and
   * saved-panel favicon buttons) where the natural insertion point is
   * the rightmost slot, not "after" any particular panel. */
  | {
      type: 'panel/openAt';
      url: string;
      sourceTabId: number | null;
      position?: 'after' | 'end';
    }
  /** Chrome-side focused panel changed. Used by the sidebar rail to mirror
   * the focused panel state onto pinned-panel favicon buttons. `null`
   * means no side panel is focused. */
  | { type: 'panel/focusedChanged'; tabId: number | null }
  /** Remove ALL panels from the active workspace (e.g., footer "close
   * side panel" button). */
  | { type: 'panels/clear' }
  /** Replace the active workspace's root layout ordering. IDs are
   * `panel:<tabId>` for panel roots and stable group IDs for grouped roots. */
  | { type: 'panelLayout/reorderRoot'; rootNodeIds: string[] }
  /** Move one visible panel leaf. Root targets break sub/split panels out
   * into the root strip; horizontal targets insert a panel next to a single
   * panel in a vertical group's top or bottom row; chooser targets fill an
   * unconfigured subdivision area with the moved panel. */
  | { type: 'panelLayout/movePanel'; tabId: number; target: PanelLayoutMoveTarget }
  /** Update the persisted width (in pixels) for a panel. Dispatched by
   * chrome from endPanelDrag after the user finishes resizing a panel
   * via its inter-panel splitter. Tools persists per-tabId; on next
   * launch the width is re-applied during reconcile. */
  | { type: 'panel/setWidth'; id: number; widthPx: number }
  /** Update whether a panel's chrome header is hidden. TabId-keyed like
   * panel/setWidth, and intentionally no sync echo because chrome applies
   * the attribute optimistically at click time. */
  | { type: 'panel/setHeaderHidden'; id: number; hidden: boolean }
  /** Update the persisted width (in pixels) for the main content slot.
   * Dispatched by chrome from endPanelDrag when the user resizes the
   * main slot. Tools scopes the write to the active workspace for the
   * dispatching window. */
  | { type: 'panel/setMainWidth'; widthPx: number }
  /** Update the persisted horizontal scroll position (in pixels) of the
   * chrome panel strip for a specific workspace. Chrome captures the
   * value from the tabpanels deck's scrollLeft on a debounced scroll
   * listener and dispatches it; tools persists per workspace and
   * includes it in the next panels/sync payload so chrome can restore
   * it after a workspace-switch reconcile. No echo: chrome already
   * holds the live value it just sent.
   *
   * `workspaceId` rides on the action (rather than resolving from
   * sourceWindowId on the tools side) because the dispatch is
   * debounced: by the time it fires the user may have switched
   * workspaces, and the SOURCE workspace's scroll value would
   * otherwise leak into the destination workspace's storage. */
  | { type: 'panel/setStripScroll'; workspaceId: string; scrollLeft: number }
  | { type: 'panelLayout/subdivide'; tabId: number }
  | { type: 'panelLayout/splitTopPanel'; tabId: number; url?: string }
  | { type: 'panelLayout/splitBottomPanel'; tabId: number; url?: string }
  | {
      type: 'panelLayout/fillChooser';
      chooserId: string;
      mode: PanelLayoutFillMode;
      urls: string[];
    }
  | { type: 'panelLayout/breakOut'; tabId: number }
  | { type: 'panelLayout/removeVerticalGroup'; groupId: string; closeDelayMs?: number }
  | { type: 'panelLayout/setGroupRatio'; groupId: string; ratio: number }
  /** Ask tools to read the current privacy settings via browser.privacy.*
   * and reply with a `privacy/snapshot` event. Tools also broadcasts
   * `privacy/changed` and `searchEngines/changed` after any mutation. */
  | { type: 'privacy/requestSnapshot' }
  | { type: 'privacy/setProtectionLevel'; level: SelectablePrivacyProtectionLevel }
  | { type: 'privacy/setDefaultSearchEngine'; id: SearchEngineId }
  | { type: 'searchEngines/requestSnapshot' }
  | { type: 'addrbar/query'; requestId: string; query: string; limit?: number }
  | { type: 'addrbar/restoreClosed'; requestId: string; sessionId: string }
  /** Pin a panel binding `(workspaceId, tabId)` to the global Pinned panels
   * rail. Validated against the live panel set — tools no-ops when the
   * tab isn't currently a panel in that workspace, or when the binding is
   * already pinned. Pins persist by URL and survive panel/tab closure;
   * users remove them explicitly from the pinned rail context menu. */
  | { type: 'pinnedPanel/add'; workspaceId: string; tabId: number }
  /** Unpin a binding. Used by both the sidebar X button and the kebab
   * "Unpin this panel" item — the underlying panel/tab stays open. */
  | { type: 'pinnedPanel/remove'; workspaceId: string; tabId: number }
  /** Click on a pinned-panel rail button: focus the specific pinned panel
   * if it still exists, otherwise recreate that panel from the pin's URL
   * and rebind the pin to the replacement tab. */
  | { type: 'pinnedPanel/open'; workspaceId: string; tabId: number }
  /** Close the panel surface for a pinned binding but keep the pin. This
   * removes the side-panel binding and backing tab without removing the
   * pinned rail entry. */
  | { type: 'pinnedPanel/close'; workspaceId: string; tabId: number }
  /** Commit a global pinned-panel rail order after a sidebar drag. The full
   * ordered identity list prevents a stale client from moving only a subset. */
  | {
      type: 'pinnedPanels/reorder';
      orderedKeys: Array<{ workspaceId: string; tabId: number }>;
    }
  | { type: 'pinnedPanels/requestSnapshot' }
  /** Bookmark the panel's URL into the "Saved panels" folder under
   * "Other Bookmarks". Tools find-or-creates the folder lazily and
   * de-dupes by URL (no-op when the URL is already saved). Chrome
   * dispatches this when the user picks "Save panel" from the panel
   * kebab menu — the dispatch carries the URL + title that chrome
   * read off the panel's <browser> element. */
  | { type: 'savedPanels/save'; url: string; title: string; favIconUrl?: string }
  /** Ask tools to broadcast the current "Saved panels" folder contents
   * as a `savedPanels/snapshot` event. Sent on shell entry mount so
   * the panel-trailer iframe paints its favicon row immediately. */
  | { type: 'savedPanels/requestSnapshot' }
  /** Ask tools to send the Bookmarks manager state as `bookmarks/snapshot`. A document that
   * mounts after boot sends this once; every later change arrives as `bookmarks/changed`. It
   * also retries a load that failed (`status: 'loadFailed'`). All `bookmarks/` actions are
   * refused in private windows.
   *
   * Every edit below is one step on Firefox's shared undo stack (PlacesTransactions), the one
   * the Library's Undo and Redo use. */
  | { type: 'bookmarks/requestSnapshot' }
  /** Create a bookmark, folder or separator in `parentGuid` at `index` (appended when absent).
   * Places chooses the GUID; `requestId` (12 characters of base64url, like a GUID) comes back in
   * `BookmarksChange.created` beside it, in the delta that adds the node. Separators ignore
   * `title` and `url`, folders ignore `url`; `tags` and `keyword` apply to a bookmark's URL. */
  | {
      type: 'bookmarks/create';
      requestId?: string;
      parentGuid: string;
      index?: number;
      /** Not `type`: that key names the action. */
      nodeType: PlacesNodeType;
      title?: string;
      url?: string;
      tags?: string[];
      keyword?: string;
    }
  /** Title and address in one step. An address that has keywords is refused: Places would move
   * them onto this bookmark's old address or delete them. */
  | { type: 'bookmarks/update'; guid: string; title?: string; url?: string }
  /** Move `guids` (in that order) into `parentGuid` at `index`; null appends. */
  | { type: 'bookmarks/move'; guids: string[]; parentGuid: string; index: number | null }
  /** Remove nodes; a folder goes with its subtree. `requestId` lets `bookmarks/undo` name this
   * removal. */
  | { type: 'bookmarks/remove'; guids: string[]; requestId?: string }
  /** Tags belong to a URL, so they change on every bookmark that has it. */
  | { type: 'bookmarks/setTags'; url: string; tags: string[] }
  /** Add `tags` to every listed URL in one step. URLs without a bookmark are refused (Places
   * would create one in Other Bookmarks). */
  | { type: 'bookmarks/tag'; urls: string[]; tags: string[] }
  /** Remove `tags` from every listed URL in one step. */
  | { type: 'bookmarks/untag'; urls: string[]; tags: string[] }
  /** Rename a tag on every URL that has it; a name another tag has merges the two. */
  | { type: 'bookmarks/renameTag'; from: string; to: string }
  /** Replace one keyword of the URL: `previous`, or the one `PlacesNode.keyword` shows when it is
   * absent. The new keyword keeps the replaced one's POST data; null removes it. A keyword maps
   * to one URL, so one another URL has is refused (`bookmarks/notice`), as is one this URL has
   * already. A replaced keyword beyond Latin-1 is removed outside the undo step, and the notice
   * says Undo will not bring it back. */
  | { type: 'bookmarks/setKeyword'; url: string; keyword: string | null; previous?: string }
  /** Firefox's Sort by Name: within each run between separators, folders first, then by title. */
  | { type: 'bookmarks/sortByName'; parentGuid: string }
  /** Undo the top step of Firefox's undo stack. With `requestId`, only when that step is still
   * the one the request made. */
  | { type: 'bookmarks/undo'; requestId?: string }
  | { type: 'bookmarks/redo' }
  /** The folder new saves go to: Firefox's `browser.bookmarks.defaultLocation`. */
  | { type: 'bookmarks/setDefaultFolder'; guid: string }
  | { type: 'bookmarks/setViewMode'; mode: BookmarksViewMode }
  /** The list view's shown columns besides Name, persisted for every folder (as the Library's). */
  | { type: 'bookmarks/setListColumns'; columns: BookmarksListColumn[] }
  /** The view sort, persisted for every folder (as the Library's columns are). */
  | { type: 'bookmarks/setSort'; sort: BookmarksSort }
  /** Open a bookmark: `panel` as a new panel at the end of the sending window's active workspace
   * (the `panel/openAt` path), `tab` as a new active tab there, `window` and `privateWindow` in a
   * new window. Bookmarks that are not `openable` are refused. `background` opens a `tab` target
   * without selecting it (a middle-click), so the view stays. */
  | ({ type: 'bookmarks/open'; guid: string; background?: true } & BookmarksOpenTarget)
  /** Open several bookmarks one after another, in order: the direct bookmark children of
   * `parentGuid`, or the listed `guids` (exactly one of the two is set). Folders, separators,
   * unknown GUIDs and bookmarks that are not `openable` are skipped; at most
   * `BOOKMARK_LIMITS.openAll` are opened. A window target opens them all in one new window. An
   * open Firefox would ask about (`asksBeforeOpening`) is refused unless `confirmed`. */
  | ({
      type: 'bookmarks/openAll';
      parentGuid: string;
      guids?: undefined;
      confirmed?: true;
    } & BookmarksOpenTarget)
  | ({
      type: 'bookmarks/openAll';
      guids: string[];
      parentGuid?: undefined;
      confirmed?: true;
    } & BookmarksOpenTarget)
  /** Before an open: how many bookmarks `bookmarks/openAll` would open, and when Firefox would
   * ask first. Answered with `bookmarks/openPrepared`. */
  | {
      type: 'bookmarks/prepareOpen';
      requestId: string;
      parentGuid: string;
      guids?: undefined;
    }
  | {
      type: 'bookmarks/prepareOpen';
      requestId: string;
      guids: string[];
      parentGuid?: undefined;
    }
  /** Save open tabs as bookmarks, in `tabIds` order, into `parentGuid` at `index` (null appends),
   * as one step. Private tabs, closed tabs and privileged URLs are skipped. `requestId` comes back
   * in `BookmarksChange.created` with one GUID per tab id, null for a skipped tab. */
  | {
      type: 'bookmarks/saveTabs';
      parentGuid: string;
      index: number | null;
      tabIds: number[];
      requestId?: string;
    }
  /** Ask for the favicons of `urls` (the visible rows). The answer arrives as
   * `bookmarks/favicons`, from the cache or the parent process. */
  | { type: 'bookmarks/favicons/request'; urls: string[] }
  /** Copy nodes to the system clipboard in the flavours Firefox's Library writes (Places JSON,
   * URL, HTML, plain text), so the Library, the toolbar and other apps can paste them. A node
   * inside another listed folder goes with that folder. Roots are refused. */
  | { type: 'bookmarks/copy'; guids: string[] }
  /** Copy as a cut: the first paste (in Bento or the Library) moves the nodes and empties the
   * clipboard. `BookmarksClipboard.cut` lists them until then. Roots are refused. */
  | { type: 'bookmarks/cut'; guids: string[] }
  /** Paste the clipboard into `parentGuid` at `index` (null appends), as one undo step, as the
   * Library does: Places nodes from this session are copied (or moved after a cut), URLs and
   * plain-text lines become new bookmarks. `requestId` comes back in `BookmarksChange.created`
   * with the pasted GUIDs and the addresses that could not be read (`invalid`). */
  | { type: 'bookmarks/paste'; parentGuid: string; index: number | null; requestId?: string }
  /** Read again whether the clipboard holds something to paste (`BookmarksClipboard.canPaste`).
   * Send it when the window gains focus and before a menu with Paste opens; it never reads the
   * clipboard's contents. */
  | { type: 'bookmarks/clipboard/refresh' }
  /** The Library's Import and Backup menu. Each opens a native file dialog over the window that
   * sent it and answers `bookmarks/fileResult` (sent to the regular windows; the asking one matches
   * `requestId`); only one dialog at a time. Export bookmarks to an HTML file. */
  | { type: 'bookmarks/exportHtml'; requestId: string }
  /** Import bookmarks from an HTML file, added to what is there. */
  | { type: 'bookmarks/importHtml'; requestId: string }
  /** Save a JSON backup. */
  | { type: 'bookmarks/backup'; requestId: string }
  /** Pick a .json or .jsonlz4 file for a restore and check that it is a bookmarks backup. Answered
   * with outcome `picked` and the file's name and token, so the question before the restore can
   * name it. */
  | { type: 'bookmarks/chooseRestoreFile'; requestId: string }
  /** Replace every bookmark with a JSON backup: `backup` names one of Firefox's automatic backups
   * (`BookmarksBackup.name`), `file` the token of a file this window picked with
   * `bookmarks/chooseRestoreFile` (exactly one of the two). The view must ask first; `confirmed`
   * must be true or nothing happens. One restore at a time (`busy`). A restore that throws, or
   * brings back no bookmark from a backup that has some, puts back the bookmarks there were and
   * answers `failed`. */
  | {
      type: 'bookmarks/restoreBackup';
      requestId: string;
      confirmed: true;
      backup?: string;
      file?: string;
    }
  /** List Firefox's automatic backups, newest first, in a `bookmarks/fileResult`. */
  | { type: 'bookmarks/listBackups'; requestId: string }
  /** Open Firefox's migration wizard ("Import Data from Another Browser") with the Library's entry
   * point, as a dialog over the current tab of the window that sent it (never another window,
   * which could be private), under the Bookmarks view, so the view closes after sending this. */
  | { type: 'bookmarks/importFromBrowser' }
  | { type: 'externalMerge/requestSources'; requestId: string }
  | {
      type: 'externalMerge/merge';
      sourceId: string;
      operationId: string;
      /** Optional source-space/window ids. Omit to import the whole source. */
      targetIds?: string[];
    }
  | { type: 'externalMerge/cancel'; operationId: string };

/** One entry in the "Saved panels" bookmark folder. `id` is the Firefox
 * bookmark id; `title` and `url` come straight from browser.bookmarks. */
export interface SavedPanelEntry {
  id: string;
  title: string;
  url: string;
  favIconUrl?: string;
}

export type PlacesNodeType = 'bookmark' | 'folder' | 'separator';

/** One node of Firefox's bookmark tree (Places). The GUID is the identity everywhere. */
export interface PlacesNode {
  /** Places GUID: 12 characters of [A-Za-z0-9_-]. */
  guid: string;
  /** Null only for `root________`. */
  parentGuid: string | null;
  index: number;
  type: PlacesNodeType;
  /** '' for separators; root titles are as Firefox localizes them. */
  title: string;
  /** Bookmarks only. */
  url?: string;
  /** Milliseconds since the epoch. */
  dateAdded: number;
  lastModified: number;
  /** Bookmarks only; omitted when there are none. */
  tags?: string[];
  /** Bookmarks only: the keyword single-keyword editing shows, the first of `keywords`. Omitted
   * when there is none. */
  keyword?: string;
  /** Bookmarks only: every keyword of the URL (one per POST data), in Places' order. Omitted when
   * there is none. */
  keywords?: PlacesKeyword[];
  /** Bookmarks only: the page's last known character set, as Firefox stores it. Omitted when
   * there is none. */
  charset?: string;
  /** Bookmarks only: true when Bento opens it (a web, file or about: page). A bookmarklet,
   * `place:` query or other address is kept and edited but never opened. */
  openable?: boolean;
}

/** One keyword of a URL. `postData` is opaque and never shown. */
export interface PlacesKeyword {
  keyword: string;
  postData?: string;
}

export interface PlacesTag {
  name: string;
  count: number;
}

export type BookmarksViewMode = 'grid' | 'list';

/** The list view's optional columns, in the order they stand (Name is always shown). */
export const BOOKMARKS_LIST_COLUMNS = [
  'address',
  'tags',
  'visitDate',
  'visitCount',
  'dateAdded',
  'lastModified',
] as const;
export type BookmarksListColumn = (typeof BOOKMARKS_LIST_COLUMNS)[number];

/** The Library's sort columns: `manual` is Places' own order, `visitDate` the most recent visit. */
export type BookmarksSortKey =
  'manual' | 'title' | 'tags' | 'url' | 'visitDate' | 'visitCount' | 'dateAdded' | 'lastModified';

export interface BookmarksSort {
  key: BookmarksSortKey;
  /** Ignored for `manual`. */
  direction: 'ascending' | 'descending';
}

/** History of one bookmarked URL. Only URLs with a visit are listed. */
export interface BookmarkVisit {
  url: string;
  visitCount: number;
  /** Milliseconds since the epoch; null when the history holds no date. */
  lastVisitDate: number | null;
}

/** Whether Firefox's shared bookmark undo stack has a step to undo and to redo. */
export interface BookmarksUndoState {
  canUndo: boolean;
  canRedo: boolean;
}

/** Where `bookmarks/open` and `bookmarks/openAll` open. */
export interface BookmarksOpenTarget {
  where: 'panel' | 'tab' | 'window' | 'privateWindow';
}

/** The answer to `bookmarks/prepareOpen`. */
export interface BookmarksOpenPrepared {
  requestId: string;
  /** Bookmarks `bookmarks/openAll` would open, after the cap. */
  count: number;
  /** More were openable than the cap lets one open take (`BOOKMARK_LIMITS.openAll`). */
  capped: boolean;
  /** Firefox asks before opening this many or more (`browser.tabs.maxOpenBeforeWarn`); null when
   * it never asks (`browser.tabs.warnOnOpen` is false). */
  warnAt: number | null;
}

/** Whether opening `count` bookmarks at once needs a question first, as Firefox's
 * OpenInTabsUtils.confirmOpenInTabs decides: at the threshold or above it. The one rule for every
 * open of several bookmarks; tools refuses an unconfirmed `bookmarks/openAll` it holds for. */
export function asksBeforeOpening(count: number, warnAt: number | null): boolean {
  return warnAt !== null && count > 0 && count >= warnAt;
}

/** The GUIDs Places gave the nodes of a request (`bookmarks/create`, `bookmarks/saveTabs` and
 * `bookmarks/paste`), in request order; null where nothing was created. A refused or failed
 * request answers too: `[null]` (one null per tab for a save). */
export interface BookmarksCreated {
  requestId: string;
  guids: (string | null)[];
  /** `bookmarks/paste` only, when some exist: the addresses on the clipboard that are not URLs
   * (at most 20, each cut to 100 characters, as the Library's paste error lists them). */
  invalid?: string[];
}

/** The system clipboard as the Bookmarks manager sees it. */
export interface BookmarksClipboard {
  /** It holds a Places, URL or text flavour, so Paste is offered (the Library's test; the
   * contents are read only by a paste). */
  canPaste: boolean;
  /** The nodes Bento cut that no paste has moved yet, shown dimmed. Emptied by a paste of them,
   * by a later copy or cut, and when anything else takes the clipboard. */
  cut: string[];
}

/** One of Firefox's automatic bookmark backups. */
export interface BookmarksBackup {
  /** The file name, which `bookmarks/restoreBackup` takes. */
  name: string;
  /** The day of the backup, milliseconds since the epoch. */
  date: number;
  /** Bookmarks in it, when the file name records it. */
  count: number | null;
  /** File size in bytes. */
  size: number;
}

export type BookmarksFileOperation =
  'exportHtml' | 'importHtml' | 'backup' | 'chooseRestoreFile' | 'restoreBackup' | 'listBackups';

/** The answer to a file action. `picked`: `chooseRestoreFile` found a bookmarks backup.
 * `cancelled`: the dialog was dismissed. `unsupportedFile`: a restore file that is not .json or
 * .jsonlz4 (the Library's "Unsupported file type"). `invalidFile`: a restore file that is not a
 * bookmarks backup; nothing was changed. `busy`: another file dialog was open. `failed`: Firefox
 * could not read or write it (the Library's "Unable to process the backup file" for a restore). */
export interface BookmarksFileResult {
  requestId: string;
  operation: BookmarksFileOperation;
  outcome: 'done' | 'picked' | 'cancelled' | 'unsupportedFile' | 'invalidFile' | 'busy' | 'failed';
  /** `listBackups` only, newest first. */
  backups?: BookmarksBackup[];
  /** `chooseRestoreFile` with `picked` only: the file's name, and the token
   * `bookmarks/restoreBackup` takes as `file`. */
  file?: { name: string; token: string };
}

/** What a `bookmarks/` action tells the window that sent it: why it failed or was refused, or
 * (`failed: false`) what it did not do, such as a keyword Undo will not bring back. */
export interface BookmarksNotice {
  action: Extract<Action, { type: `bookmarks/${string}` }>['type'];
  failed: boolean;
  /** For the user, from tools or the experiment (a sentence without its final stop). */
  message: string;
}

/** The favicon of a page as a data URI, or null when Firefox has none. The shell cannot load
 * `page-icon:` itself, so the parent process hands the pixels over. */
export interface BookmarkFavicon {
  url: string;
  dataUrl: string | null;
}

/** Whether a new keyword uses only Latin-1 characters. Places reports a keyword change with the
 * keyword as a ByteString, which fails for anything above U+00FF after the keyword was written,
 * so neither the view nor the experiment lets one through. */
export function isLatin1Keyword(keyword: string): boolean {
  return !/[\u0100-\uffff]/.test(keyword);
}

/** One cap per wire field (UTF-16 code units, or entries). The wire validators reject longer
 * input, and the experiment (`experiments/bento-places/api.js`) repeats the caps it enforces. */
export const BOOKMARK_LIMITS = {
  title: 4_096,
  url: 65_536,
  /** Characters in one tag. */
  tag: 100,
  /** Tags on one bookmark. */
  tags: 64,
  keyword: 100,
  /** A keyword Firefox already has, named as `previous`: it may be longer than one Bento makes. */
  existingKeyword: 1_000,
  /** GUIDs in `bookmarks/move` and `bookmarks/remove`, and URLs in `bookmarks/tag` and
   * `bookmarks/untag`. One action is one undo step, so the cap is high. */
  guids: 5_000,
  /** URLs in `bookmarks/favicons/request`. */
  favicons: 64,
  /** Tabs in `bookmarks/saveTabs`. */
  saveTabs: 500,
  /** Bookmarks one `bookmarks/openAll` opens, and GUIDs in its `guids` form. Firefox has no cap
   * but asks first (`BookmarksOpenPrepared.warnAbove`). */
  openAll: 500,
} as const;

/** The whole Bookmarks manager state, read from Firefox's Places. */
export interface BookmarksSnapshot {
  /** `loadFailed` means Places could not be read; `requestSnapshot` retries. */
  status: 'ready' | 'loadFailed';
  /** `root________`, the four roots and everything below them; never the tags root. */
  nodes: PlacesNode[];
  roots: { root: string; toolbar: string; menu: string; unfiled: string; mobile: string };
  tags: PlacesTag[];
  /** Firefox's `browser.bookmarks.defaultLocation`, or `toolbar_____`. */
  defaultFolderGuid: string;
  savedPanelsFolderGuid: string | null;
  /** Persisted by bento-tools. */
  viewMode: BookmarksViewMode;
  /** The list view's shown columns besides Name, in standing order. Persisted by bento-tools. */
  listColumns: BookmarksListColumn[];
  /** Persisted by bento-tools, one for every folder. */
  sort: BookmarksSort;
  /** The history of the bookmarked URLs that have any. */
  visits: BookmarkVisit[];
  /** Firefox's `browser.bookmarks.showMobileBookmarks` (Sync sets it): show Mobile Bookmarks even
   * when it is empty. */
  showMobileRoot: boolean;
  undo: BookmarksUndoState;
  clipboard: BookmarksClipboard;
}

/** A partial patch to the mirrored snapshot; every field is optional. */
export interface BookmarksChange {
  upserts?: PlacesNode[];
  /** Every removed node, a removed folder's descendants included; nothing else goes with them. A
   * node in both lists was removed and put back, so `removed` applies first. */
  removed?: string[];
  tags?: PlacesTag[];
  defaultFolderGuid?: string;
  viewMode?: BookmarksViewMode;
  listColumns?: BookmarksListColumn[];
  sort?: BookmarksSort;
  /** Replaces the entries of these URLs; one with no visit count and no date is dropped. */
  visits?: BookmarkVisit[];
  showMobileRoot?: boolean;
  undo?: BookmarksUndoState;
  /** Requests whose nodes this delta (or an earlier one) added. */
  created?: BookmarksCreated[];
  clipboard?: BookmarksClipboard;
}

/** A pinned-panel entry. Identity is `(workspaceId, tabId)` while the
 * backing tab exists. If the tab has been closed, `tabId` can be a
 * synthetic negative id until the user opens the pin and tools rebinds it
 * to a replacement tab. `order` is user-controlled, stable across
 * rebinds/restarts, and rendered ascending by the shell. */
export interface PinnedPanelEntry {
  workspaceId: string;
  tabId: number;
  order: number;
  url?: string;
  title?: string;
  favIconUrl?: string;
  widthPx?: number;
}

/** Pinned-panel delta. A reorder carries the complete canonical list so every
 * shell mirrors the same global rail order. */
export type PinnedPanelDelta =
  | { kind: 'added'; entry: PinnedPanelEntry }
  | { kind: 'updated'; workspaceId: string; tabId: number; changes: Partial<PinnedPanelEntry> }
  | { kind: 'removed'; workspaceId: string; tabId: number }
  | { kind: 'reordered'; entries: PinnedPanelEntry[] };

/** Snapshot of user-controllable privacy settings — read from
 * browser.privacy.* and refreshed after every privacy/set* action.
 * Only fields that have a Bento-side toggle. */
export interface PrivacySettings {
  protectionLevel: PrivacyProtectionLevel;
  defaultSearchEngine: SearchEngineId;
  availableSearchEngines: SearchEngineChoice[];
  safeBrowsingEnabled: boolean;
  remoteSafeBrowsingEnabled: boolean;
  drmEnabled: boolean;
  sanitizeOnShutdown: boolean;
  resistFingerprinting: boolean;
  letterboxing: boolean;
  networkPrediction: boolean;
  peerConnection: boolean;
  webRTCIPHandlingPolicy: string;
  httpsOnlyMode: string;
  searchSuggestionsEnabled: boolean;
  diskCacheEnabled: boolean;
  webglEnabled: boolean;
  webgpuEnabled: boolean;
  passwordSavingEnabled: boolean;
  formHistoryEnabled: boolean;
}

interface AddrResultBase {
  url: string;
  title: string;
  favIconUrl?: string;
  score: number;
}

export type AddrResult = AddrResultBase &
  (
    | { kind: 'history' | 'bookmark' | 'topSite' }
    | { kind: 'recentHistory'; lastVisitTime?: number }
    | { kind: 'recentlyClosed'; sessionId: string; closedAt?: number }
  );

export type AddrbarRestoreOutcome =
  | { status: 'restored'; tabId: number; windowId: number }
  | { status: 'unavailable' }
  | { status: 'failed' };

export interface AddrbarNavigatePayload {
  value: string;
  searchEngineId?: SearchEngineId;
}

export type ExternalMergeSourceKind =
  'firefox' | 'zen' | 'chrome' | 'chromium' | 'brave' | 'edge' | 'opera' | 'vivaldi';

export interface ExternalMergeTabPreview {
  title: string;
  url: string;
  pinned?: boolean;
  active?: boolean;
}

export interface ExternalMergeImportTarget {
  id: string;
  kind: 'workspace' | 'window';
  name: string;
  windowCount: number;
  tabCount: number;
  groupCount: number;
  previewTabs: ExternalMergeTabPreview[];
}

export interface ExternalMergeSource {
  id: string;
  kind: ExternalMergeSourceKind;
  browserName: string;
  profileName: string;
  lastModified: number;
  windowCount: number;
  tabCount: number;
  groupCount: number;
  targets?: ExternalMergeImportTarget[];
  unavailableReason?: string;
}

export interface ExternalMergeSummary {
  sourceId: string;
  workspacesCreated: number;
  foldersCreated: number;
  tabsOpened: number;
  pinnedTabsOpened: number;
  skippedDuplicates: number;
  skippedUnsupportedUrls: number;
  failedTabs: number;
}

export type ExternalMergeProgressActivity =
  | {
      kind: 'workspace';
      name: string;
      status: 'started' | 'completed' | 'failed';
    }
  | {
      kind: 'site';
      title: string;
      url: string;
      status: 'opened' | 'failed';
    };

export interface ExternalMergeProgress {
  stage: 'preparing' | 'importing' | 'finalizing';
  totalWorkspaces: number;
  completedWorkspaces: number;
  totalTabs: number;
  /** Tabs processed so far, opened or not (a failed or skipped tab counts). */
  completedTabs: number;
  /**
   * Tabs that actually opened in Bento so far; what a cancelled import left behind.
   * Every emit site sets it.
   */
  importedTabs?: number;
  currentWorkspaceName?: string;
  activity?: ExternalMergeProgressActivity;
  /** Name of the browser being imported, e.g. "Firefox". Set once the session
   * is read, so a shell document that never listed the sources (the sidebar)
   * can still say where the tabs come from. */
  sourceName?: string;
}

export type ExternalMergeErrorCode =
  | 'busy'
  | 'cancelled'
  | 'unreadable'
  | 'unsupported-session'
  | 'unknown-source'
  | 'no-importable-tabs';

/**
 * Orders one tools run's changes of the saved `uiColorMode`. `run` names the run (a new id every
 * time bento-tools starts) and `seq` rises with each change inside it, from 1 for the state the
 * run started with. Chrome compares `seq` only between stamps of the same run, so a restart, or
 * a clock that moved, can never leave it rejecting a legitimate change.
 *
 * `flipAt` (epoch ms, `Date.now()` of the producer; every Bento process shares the system clock)
 * is when the change that made this stamp should show. Each document that receives the mode
 * waits for it and applies the mode and its fade together, so the documents flip at one instant
 * whatever their delivery time. A document that receives it at or after `flipAt` applies at
 * once; a stamp without it (the state a run started with, an older build) applies at once.
 */
export interface ColorStamp {
  run: string;
  seq: number;
  flipAt?: number;
}

export type Event =
  | { type: 'tools/booted'; version: string }
  | { type: 'tabs/snapshot'; tabs: TabSnapshot[] }
  | { type: 'tabs/changed'; deltas: TabDelta[] }
  | { type: 'tabFolders/snapshot'; folders: TabFolder[] }
  | { type: 'tabFolders/changed'; deltas: TabFolderDelta[] }
  | {
      type: 'workspaces/snapshot';
      workspaces: Workspace[];
      /** Global fallback active id — used by legacy clients and for any
       * window that hasn't yet activated a workspace per-window. Persists
       * across sessions. */
      activeId: string | null;
      /** Per-window active workspace map. Empty at boot (windows fall back
       * to `activeId` until each one explicitly activates per-window).
       * Populated by per-window activations dispatched with a
       * non-null `__windowId` on the wire envelope. In-memory in tools;
       * phase G's disk sidebar will persist this. */
      activeIdByWindow: Record<number, string>;
    }
  | { type: 'workspaces/changed'; deltas: WorkspaceDelta[] }
  /** `colorStamp` orders the saved `uiColorMode` for chrome (SettingsStore.colorStamp); tools
   * sends it with every settings event, and it is absent only from a build that predates it. */
  | { type: 'settings/snapshot'; settings: BentoSettings; colorStamp?: ColorStamp }
  | { type: 'settings/changed'; settings: BentoSettings; colorStamp?: ColorStamp }
  /** Snapshot of the active workspace's panels. Sidebar receives this and
   * forwards to chrome via title-IPC (BENTO_PANELS:<ts>:<base64-json>);
   * chrome reconciles its panel strip — adds new <browser> hosts for new
   * panels, removes hosts for gone panels, navigates existing hosts whose
   * URL changed. Sent on:
   *   - workspace activation (active panel set may differ)
   *   - panel/add (and the new tab is in the active workspace)
   *   - panels/clear
   *   - tab removal (if removed tab was a panel in the active workspace)
   * Title-IPC is the only chrome-bound channel bento-tools has; chrome
   * has no extension-API access. */
  | {
      type: 'panels/sync';
      /** Workspace whose panel set this event describes. The chrome shell
       * keys its panelsStore by this so the sidebar filter for any workspace
       * can read the right panel ids — solves the workspace-switch
       * transient where the previous-active panel set briefly filtered
       * the new-active tab list, leaking panel tabs into the sidebar
       * during the slide animation. */
      workspaceId: string;
      /** Optional WebExtension windowId that this sync is intended to
       * initialize. Used for new-window activation races where the shell
       * has its windowId before its local workspace mirror has applied the
       * corresponding `activated` delta. */
      windowId?: number;
      /** Active theme for this workspace at the moment tools emitted the
       * sync. Carried from tools' authoritative workspace store so chrome
       * does not depend on the shell mirror having applied the matching
       * workspaces/changed delta first. */
      themeId?: string;
      panels: Array<{
        tabId: number;
        url: string;
        title?: string;
        favIconUrl?: string;
        audible?: boolean;
        muted?: boolean;
        /** True when Firefox has unloaded the panel's backing tab. Chrome
         * dims the panel frame and its navigator icon until the tab wakes. */
        discarded?: boolean;
        widthPx?: number;
        headerHidden?: boolean;
      }>;
      /** Per-workspace main-panel width in CSS pixels. Undefined when the
       * user hasn't dragged the main splitter for this workspace yet —
       * chrome falls back to its default flex sizing in that case. */
      mainWidthPx?: number;
      /** Current Bento Settings default panel width. Chrome mirrors this
       * into the main content slot's minimum width so a fresh workspace
       * with many spawned panels keeps a normal tab-content width instead
       * of shrinking to the low chrome fallback. */
      defaultPanelWidthPx?: number;
      /** Current Bento Settings panel corner radius in CSS pixels. Chrome
       * mirrors this into `--bento-panel-corner-radius` for panel frames,
       * content clips, focus rings, and subdivision chooser frames. */
      panelCornerRadiusPx?: number;
      /** Current Bento Settings splitter size in CSS pixels. Chrome mirrors
       * this into `--bento-splitter-hit-size`, which also drives the visual
       * gap between split-view panels. */
      panelSplitterSizePx?: number;
      /** Per-workspace horizontal scroll position of the chrome panel
       * strip in CSS pixels. Chrome restores tabpanels.scrollLeft to
       * this value after the workspace-switch reconcile. Undefined
       * when nothing has been recorded for the workspace (fresh
       * workspace or never-scrolled). */
      stripScrollLeft?: number;
      /** Subset of `workspaceId`'s panel tabIds that are currently
       * pinned. Workspace-filtered (not the global pin set) so chrome's
       * kebab menu for THIS window's active workspace can `Set.has(tabId)`
       * to pick the "Pin" vs "Unpin" label without having to track the
       * cross-workspace pin map. */
      pinnedTabIdsInWorkspace?: number[];
      /** Total count of bookmarks in the "Saved panels" folder. Global —
       * not workspace-scoped — but rides on panels/sync because chrome
       * already polls this channel and needs the count to size the
       * Add-panel trailer's inline favicon row. Undefined means tools
       * has no info to share (boot path before SavedPanelsStore.init
       * has finished) and chrome should treat as zero. */
      savedPanelCount?: number;
      /** Snapshot of saved-panel bookmark options for chrome-owned surfaces
       * outside the React shell iframe, such as the subdivision chooser. */
      savedPanelItems?: SavedPanelEntry[];
      devtoolsPairs?: DevtoolsPanelLinkSync[];
      /** One-shot chrome scroll target for a panel that was just created
       * by an explicit user action. Used when panel creation races chrome
       * tab resolution: chrome retries until the panel element exists. */
      scrollToPanelTabId?: number;
      /** How chrome should reveal `scrollToPanelTabId`. `full` aligns the
       * panel's left edge for explicit focus targets. `right-edge` keeps
       * creation flows visually adjacent to the source panel by nudging the
       * new panel's right edge into view. */
      scrollToPanelReveal?: 'full' | 'right-edge';
      layout: PanelLayoutSync;
      panelStatusByTabId: Record<number, PanelLayoutStatus>;
    }
  | { type: 'privacy/snapshot'; privacy: PrivacySettings }
  | { type: 'searchEngines/snapshot'; snapshot: SearchEnginesSnapshot }
  /** Broadcast after any privacy or search mutation (from any window or transport), so
   * mirrors in other documents stay current. Same shapes as the snapshot events. */
  | { type: 'privacy/changed'; privacy: PrivacySettings }
  | { type: 'searchEngines/changed'; snapshot: SearchEnginesSnapshot }
  | { type: 'addrbar/results'; requestId: string; query: string; results: AddrResult[] }
  | {
      type: 'addrbar/restoreClosedResult';
      requestId: string;
      sessionId: string;
      outcome: AddrbarRestoreOutcome;
    }
  /** Answer to `tabs/closeDuplicates`, sent once every close of the operation settled: `count`
   * tabs really closed (a tab kept by a "Stay on page" prompt, or skipped as stale, is not
   * counted). Undo is available from this event on when `count` is above zero. Sent only to the
   * sending window's audience, and not at all when a newer close in that window or the window's
   * removal superseded the operation. */
  | { type: 'tabs/duplicatesClosed'; operationId: string; windowId: number; count: number }
  | { type: 'panel/focusedChanged'; tabId: number | null; windowId?: number }
  | { type: 'pinnedPanels/snapshot'; entries: PinnedPanelEntry[] }
  | { type: 'pinnedPanels/changed'; deltas: PinnedPanelDelta[] }
  /** Full list of bookmarks in the "Saved panels" folder. Emitted on
   * shell connect, on `savedPanels/requestSnapshot`, and whenever
   * SavedPanelsStore detects a change (bookmark added/removed/renamed
   * inside the folder). The panel-trailer iframe mirrors this into its
   * Zustand store and re-renders the favicon row. */
  | { type: 'savedPanels/snapshot'; items: SavedPanelEntry[] }
  /** The Bookmarks manager state. Emitted on shell connect, on `bookmarks/requestSnapshot` and
   * after a full reload, to the documents of regular windows only. */
  | { type: 'bookmarks/snapshot'; snapshot: BookmarksSnapshot }
  /** A live delta, coalesced per macrotask, to the documents of regular windows only. */
  | { type: 'bookmarks/changed'; change: BookmarksChange }
  /** Favicons for `bookmarks/favicons/request`, and for pages whose icon changed. */
  | { type: 'bookmarks/favicons'; entries: BookmarkFavicon[] }
  /** The answer to `bookmarks/prepareOpen`, to the window that asked. */
  | { type: 'bookmarks/openPrepared'; prepared: BookmarksOpenPrepared }
  /** The answer to a file action (export, import, backup, restore, list of backups). Sent to the
   * regular windows; the one that asked matches `requestId`. */
  | { type: 'bookmarks/fileResult'; result: BookmarksFileResult }
  /** A bookmarks action failed, was refused, or did less than asked; to the window that sent it,
   * whose view says so. */
  | { type: 'bookmarks/notice'; notice: BookmarksNotice }
  | {
      type: 'externalMerge/sources';
      requestId: string;
      windowId: number | null;
      sources: ExternalMergeSource[];
    }
  | {
      type: 'externalMerge/started';
      operationId: string;
      windowId: number | null;
      sourceId: string;
    }
  | {
      type: 'externalMerge/progress';
      operationId: string;
      windowId: number | null;
      progress: ExternalMergeProgress;
    }
  | {
      type: 'externalMerge/complete';
      operationId: string;
      windowId: number | null;
      summary: ExternalMergeSummary;
    }
  | {
      type: 'externalMerge/error';
      requestId?: string;
      operationId?: string;
      windowId: number | null;
      sourceId?: string;
      code?: ExternalMergeErrorCode;
      message: string;
    };

/** Wire-level envelope around an Action: the action itself plus an
 * optional routing field that bento-shell's dispatcher stamps with the
 * source chrome window's WebExtension windowId. bento-tools reads this
 * to set `HandlerContext.sourceWindowId` so per-window state (active
 * workspace, panel emissions) routes correctly.
 *
 * `__windowId` lives in the prefix-double-underscore namespace because
 * it is NOT part of the action's semantic body — it's a routing hint
 * the action-handling code strips before dispatching to the action's
 * effect. Discriminated-union narrowing on `type` keeps working
 * unchanged: TS allows extra optional properties on union variants. */
export type WireAction = Action & { __windowId?: number };
