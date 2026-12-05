// Brings a backup snapshot within what validateExportSchema accepts, so every backup Bento writes
// can be restored. collectSnapshot runs it on what it reads from the live stores, and a stored
// backup restore runs it again, for auto-backups written before it existed.

import { MAX_TITLE_LENGTH, isSafeUrl } from '@shared/export-schema';
import type { BentoExportPanel, BentoExportSchema } from '@shared/protocol';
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

function clipTitle(title: string): string {
  return title.length > MAX_TITLE_LENGTH ? title.slice(0, MAX_TITLE_LENGTH) : title;
}

function withWidth<T extends object>(entry: T, widthPx: number | undefined): T {
  return widthPx === undefined ? entry : { ...entry, widthPx };
}

function portableWorkspace(workspace: ExportedWorkspace): ExportedWorkspace {
  const tabs = workspace.tabs
    .filter((tab) => isSafeUrl(tab.url))
    .map((tab) => ({
      ...tab,
      title: clipTitle(tab.title),
      customTitle: tab.customTitle === undefined ? undefined : clipTitle(tab.customTitle),
    }));

  // An empty panel keeps its place as the marker; a panel on any other page a restore cannot
  // open leaves the layout, the way a closed panel does.
  let panelLayout = workspace.panelLayout;
  const panels: BentoExportPanel[] = [];
  for (const panel of workspace.panels) {
    if (panel.empty === true || (panel.url !== undefined && isEmptyPanelUrl(panel.url))) {
      panels.push(withWidth({ panelKey: panel.panelKey, empty: true }, panel.widthPx));
    } else if (isSafeUrl(panel.url)) {
      panels.push(panel);
    } else {
      panelLayout = removePersistedPanel(panelLayout, panel.panelKey);
    }
  }
  const panelKeys = new Set(panels.map((panel) => panel.panelKey));

  // Restore re-adds pins in array order and never reads `order`, so pins are renumbered from 0
  // in their current order. A pin keeps its panel key while that panel is kept, and its URL
  // while the URL is a page restore can open.
  const pinnedPanels: ExportedPin[] = [];
  for (const pin of [...workspace.pinnedPanels].sort((a, b) => a.order - b.order)) {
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

  return { ...workspace, tabs, panels, panelLayout, pinnedPanels };
}

export function toPortableSnapshot(data: BentoExportSchema): BentoExportSchema {
  return {
    ...data,
    workspaces: data.workspaces.map(portableWorkspace),
    savedPanels: data.savedPanels
      .filter((saved) => isSafeUrl(saved.url))
      .map((saved) => ({ ...saved, title: clipTitle(saved.title) })),
  };
}
