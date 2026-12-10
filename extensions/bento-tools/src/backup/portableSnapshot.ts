// Brings a backup snapshot within what validateExportSchema accepts, so every backup Bento writes
// can be restored. collectSnapshot runs it on what it reads from the live stores, and a stored
// backup restore runs it again, for auto-backups written before it existed.

import {
  MAX_ID_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PANELS_PER_WORKSPACE,
  MAX_PINNED_PANELS_PER_WORKSPACE,
  MAX_SAVED_PANELS,
  MAX_STRIP_SCROLL_PX,
  MAX_TABS_PER_WORKSPACE,
  MAX_TABS_TOTAL,
  MAX_TITLE_LENGTH,
  MAX_WIDTH_PX,
  MAX_WORKSPACES,
  isSafeUrl,
  isValidBentoSettingsPatch,
} from '@shared/export-schema';
import type { BentoExportPanel, BentoExportSchema, PanelLayoutExport } from '@shared/protocol';
import { removePersistedPanel } from '../panels/PanelLayout';

type ExportedWorkspace = BentoExportSchema['workspaces'][number];
type ExportedPin = ExportedWorkspace['pinnedPanels'][number];

const PANEL_NEW_TAB_PATH = '/dist/panel-newtab.html';

/** The page an empty panel shows: Firefox's new tab, or bento-shell's new-tab page, whose
 * moz-extension origin differs per profile (the mount script's isBentoPanelNewTabUrl). */
export function isEmptyPanelUrl(url: string): boolean {
  if (url === 'about:newtab') return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'moz-extension:' && parsed.pathname === PANEL_NEW_TAB_PATH;
  } catch {
    return false;
  }
}

function clip(text: string, maxLength: number): string {
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

/** A finite value moved into [min, max]; anything else becomes undefined. */
function clamp(value: number | undefined, min: number, max: number): number | undefined {
  return value !== undefined && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : undefined;
}

function withWidth<T extends object>(entry: T, widthPx: number | undefined): T {
  const width = clamp(widthPx, 1, MAX_WIDTH_PX);
  return width === undefined ? entry : { ...entry, widthPx: width };
}

/** The panel as restore accepts it, or null when its page cannot be opened by a restore. */
function portablePanel(panel: BentoExportPanel): BentoExportPanel | null {
  if (panel.empty === true || (panel.url !== undefined && isEmptyPanelUrl(panel.url))) {
    return withWidth<BentoExportPanel>({ panelKey: panel.panelKey, empty: true }, panel.widthPx);
  }
  if (!isSafeUrl(panel.url)) return null;
  return withWidth<BentoExportPanel>({ panelKey: panel.panelKey, url: panel.url }, panel.widthPx);
}

/**
 * Gives a chooser whose owner panel was dropped to the first panel of its top, as a read of the
 * layout (fromPersistenceRootNode) does. removePersistedPanel keeps the old owner when it takes
 * that panel out of a split top, and the validator refuses an owner that is not a kept panel.
 */
function withChooserOwners(layout: PanelLayoutExport, panelKeys: Set<string>): PanelLayoutExport {
  return {
    ...layout,
    root: layout.root.map((node) => {
      if (node.kind !== 'group') return node;
      const [top, bottom] = node.children;
      if (bottom.kind !== 'chooser' || panelKeys.has(bottom.ownerPanelKey)) return node;
      const ownerPanelKey = top.kind === 'panel' ? top.panelKey : top.children[0].panelKey;
      return { ...node, children: [top, { ...bottom, ownerPanelKey }] };
    }),
  };
}

function portableWorkspace(workspace: ExportedWorkspace, tabBudget: number): ExportedWorkspace {
  const tabs = workspace.tabs
    .filter((tab) => isSafeUrl(tab.url))
    .slice(0, Math.min(MAX_TABS_PER_WORKSPACE, tabBudget))
    .map((tab) => ({
      ...tab,
      title: clip(tab.title, MAX_TITLE_LENGTH),
      customTitle:
        tab.customTitle === undefined ? undefined : clip(tab.customTitle, MAX_TITLE_LENGTH),
    }));

  // An empty panel keeps its place as the marker. A panel on any other page a restore cannot
  // open, or past the panel limit, leaves the layout the way a closed panel does.
  let panelLayout = workspace.panelLayout;
  const panels: BentoExportPanel[] = [];
  for (const panel of workspace.panels) {
    const portable = portablePanel(panel);
    if (portable && panels.length < MAX_PANELS_PER_WORKSPACE) {
      panels.push(portable);
    } else {
      panelLayout = removePersistedPanel(panelLayout, panel.panelKey);
    }
  }
  const panelKeys = new Set(panels.map((panel) => panel.panelKey));
  panelLayout = withChooserOwners(panelLayout, panelKeys);

  // Restore re-adds pins in array order and never reads `order`, so pins are renumbered from 0
  // in their current order. A pin keeps its panel key while that panel is kept, and its URL
  // while the URL is a page restore can open.
  const pinnedPanels: ExportedPin[] = [];
  for (const pin of [...workspace.pinnedPanels].sort((a, b) => a.order - b.order)) {
    if (pinnedPanels.length === MAX_PINNED_PANELS_PER_WORKSPACE) break;
    const panelKey =
      pin.panelKey !== undefined && panelKeys.has(pin.panelKey) ? pin.panelKey : undefined;
    const url =
      pin.url !== undefined && isSafeUrl(pin.url) && !isEmptyPanelUrl(pin.url)
        ? pin.url
        : undefined;
    if (panelKey === undefined && url === undefined) continue;
    pinnedPanels.push(
      withWidth(
        {
          ...(panelKey !== undefined ? { panelKey } : {}),
          ...(url !== undefined ? { url } : {}),
          order: pinnedPanels.length,
        },
        pin.widthPx,
      ),
    );
  }

  // A theme id or icon past the id limit names nothing once cut, so it is dropped instead.
  const { themeId, icon, mainWidthPx, stripScrollLeft, ...rest } = workspace;
  const portable: ExportedWorkspace = {
    ...rest,
    id: clip(workspace.id, MAX_ID_LENGTH),
    name: clip(workspace.name, MAX_NAME_LENGTH),
    createdAt: clamp(workspace.createdAt, 0, Number.MAX_SAFE_INTEGER) ?? 0,
    tabs,
    panels,
    panelLayout,
    pinnedPanels,
  };
  if (themeId !== undefined && themeId.length <= MAX_ID_LENGTH) portable.themeId = themeId;
  if (icon !== undefined && icon.length <= MAX_ID_LENGTH) portable.icon = icon;
  const mainWidth = clamp(mainWidthPx, 1, MAX_WIDTH_PX);
  if (mainWidth !== undefined) portable.mainWidthPx = mainWidth;
  const stripScroll = clamp(stripScrollLeft, 0, MAX_STRIP_SCROLL_PX);
  if (stripScroll !== undefined) portable.stripScrollLeft = stripScroll;
  return portable;
}

/** The settings overrides the validator accepts, one key at a time; a key a newer or older
 * build does not know, or a value out of range, is left out. */
function portableSettings(settings: BentoExportSchema['settings']): BentoExportSchema['settings'] {
  if (settings === undefined) return undefined;
  const kept = Object.fromEntries(
    Object.entries(settings).filter(([key, value]) => isValidBentoSettingsPatch({ [key]: value })),
  );
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/**
 * Every count over a validator limit (workspaces, tabs per workspace and in all, panels, pins,
 * saved panels) keeps its first entries in order up to the limit.
 */
export function toPortableSnapshot(data: BentoExportSchema): BentoExportSchema {
  let tabBudget = MAX_TABS_TOTAL;
  const workspaces = data.workspaces.slice(0, MAX_WORKSPACES).map((workspace) => {
    const portable = portableWorkspace(workspace, tabBudget);
    tabBudget -= portable.tabs.length;
    return portable;
  });
  return {
    ...data,
    workspaces,
    settings: portableSettings(data.settings),
    savedPanels: data.savedPanels
      .filter((saved) => isSafeUrl(saved.url))
      .slice(0, MAX_SAVED_PANELS)
      .map((saved) => ({ ...saved, title: clip(saved.title, MAX_TITLE_LENGTH) })),
  };
}
