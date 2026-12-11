// The page an empty Bento panel shows. Tools (backups, duplicate tabs) and the shell share the test.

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
