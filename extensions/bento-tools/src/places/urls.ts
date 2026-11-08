// Which bookmark URLs tools opens or saves from a tab. Firefox's own bookmarks can point at
// anything (`javascript:`, `place:` queries, `data:`, `moz-extension:`), and the actions below
// re-dispatch a URL into a panel or tab without the wire validator in front of them, so the
// allowed schemes are listed here.

const PAGE_PROTOCOLS = new Set(['http:', 'https:', 'file:', 'about:']);

/** A web, file or about: page: the only URLs a bookmark opens in a panel or tab, and the only tab
 * URLs `bookmarks/saveTabs` saves. */
export function isPageUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    return PAGE_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}
