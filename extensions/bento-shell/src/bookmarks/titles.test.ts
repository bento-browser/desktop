import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendChromeTitle = vi.hoisted(() => vi.fn());
vi.mock('../bridge/chromeTitle', () => ({ sendChromeTitle }));

import {
  CLOSE_TITLE_PREFIX,
  OPEN_LIBRARY_TITLE_PREFIX,
  OPEN_TITLE_PREFIX,
  closeBookmarksView,
  openBookmarksView,
  openLibrary,
  titleFor,
} from './titles';

const mount = readFileSync(
  new URL('../../../../src/browser/base/content/bento-shell-mount.js', import.meta.url),
  'utf8',
);

function mountConstant(name: string): string | undefined {
  return new RegExp(`const ${name} = '([A-Z_]+)';`).exec(mount)?.[1];
}

beforeEach(() => sendChromeTitle.mockClear());

describe('Bookmarks view title requests', () => {
  it('match the prefixes the chrome mount script listens for', () => {
    expect(mountConstant('BOOKMARKS_OPEN_PREFIX')).toBe(OPEN_TITLE_PREFIX);
    expect(mountConstant('BOOKMARKS_CLOSE_PREFIX')).toBe(CLOSE_TITLE_PREFIX);
  });

  it('puts a timestamp after the prefix so each request is a new title', () => {
    expect(titleFor(CLOSE_TITLE_PREFIX)).toMatch(new RegExp(`^${CLOSE_TITLE_PREFIX}_\\d+$`));
  });

  it('sends one title per request: open, close and the Library', () => {
    openBookmarksView();
    closeBookmarksView();
    openLibrary();
    const titles = sendChromeTitle.mock.calls.map(([title]) => String(title));
    expect(titles).toHaveLength(3);
    expect(titles[0]).toMatch(/^BENTO_OPEN_BOOKMARKS_\d+$/);
    expect(titles[1]).toMatch(/^BENTO_CLOSE_BOOKMARKS_\d+$/);
    expect(titles[2]).toMatch(/^BENTO_OPEN_LIBRARY_\d+$/);
  });

  it('names the Library request BENTO_OPEN_LIBRARY, the prefix the chrome lane listens for', () => {
    expect(OPEN_LIBRARY_TITLE_PREFIX).toBe('BENTO_OPEN_LIBRARY');
  });
});
