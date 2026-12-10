import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { useBookmarksStore } from '../../state/bookmarks';
import {
  EMPTY_SNAPSHOT,
  LOAD_FAILED_SNAPSHOT,
  SAMPLE_SNAPSHOT,
  SAMPLE_TABS,
} from '../../state/__fixtures__/bookmarks';
import BookmarksView, { type BookmarksViewProps } from './BookmarksView';
import { tagHue } from './tagHue';
import { byTitle } from './testData';

/** Server rendering reads the store's initial state, so the view is handed the mirror. */
function render(snapshot = SAMPLE_SNAPSHOT, props: Partial<BookmarksViewProps> = {}) {
  useBookmarksStore.getState().apply(snapshot);
  return renderToStaticMarkup(
    <BookmarksView
      mirror={useBookmarksStore.getState()}
      openTabs={SAMPLE_TABS}
      send={() => {}}
      onClose={() => {}}
      initialLocation={{ kind: 'folder', guid: byTitle('Bento').guid }}
      {...props}
    />,
  );
}

describe('the default story', () => {
  const markup = render();

  it('has the header with Back, the breadcrumb, search, the view toggle, Sort and New', () => {
    expect(markup).toContain('aria-label="Back to browser"');
    expect(markup).toContain('aria-label="Location"');
    expect(markup).toContain('Bookmarks Toolbar');
    expect(markup).toContain('4 items');
    expect(markup).toContain('aria-label="Search bookmarks"');
    expect(markup).toContain('aria-label="View"');
    expect(markup).toContain('aria-label="Sort: Manual"');
    expect(markup).toContain('aria-label="New"');
  });

  it('has the folder tree with the roots and counts, and the tags with theirs', () => {
    for (const root of ['Bookmarks Toolbar', 'Bookmarks Menu', 'Other Bookmarks', 'Mobile Bookmarks']) {
      expect(markup).toContain(`>${root}<`);
    }
    expect(markup).toContain('aria-label="Folders and tags"');
    expect(markup).toContain('>Tags<');
    expect(markup).toContain('>design<');
    expect(markup).toContain('aria-label="More"');
  });

  it('has the shown folder as a grid of its nodes, in order', () => {
    expect(markup).toContain('role="listbox"');
    expect(markup).toContain('data-layout="grid"');
    expect(markup.match(/data-bm-guid=/g)).toHaveLength(4);
    const order = ['Bento Browser', 'Mux UI on GitHub', 'Design', 'Firefox Source Docs'].map((title) =>
      markup.indexOf(`>${title}<`),
    );
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('has the inspector for the shown folder, and no drawer until it is asked for', () => {
    expect(markup).toContain('aria-label="Details"');
    expect(markup).toContain('3 bookmarks, 1 folder');
    expect(markup).not.toContain('aria-label="Open tabs"');
    expect(render(SAMPLE_SNAPSHOT, { initialDrawerOpen: true })).toContain('aria-label="Open tabs"');
  });

  it('marks a selected node and shows its fields in the inspector', () => {
    const selected = render(SAMPLE_SNAPSHOT, { initialSelection: [byTitle('Bento Browser').guid] });
    expect(selected).toContain('aria-selected="true"');
    expect(selected).toContain('https://bentobrowser.app/');
    expect(selected).toContain('Add tag');
  });
});

describe('other states', () => {
  it('shows a list with its columns when the snapshot says list', () => {
    const markup = render({ ...SAMPLE_SNAPSHOT, viewMode: 'list' });
    expect(markup).toContain('data-layout="list"');
    expect(markup).toContain('>Address<');
  });

  it('shows results with their folders for a search, and the empty note for no match', () => {
    const found = render(SAMPLE_SNAPSHOT, { initialQuery: 'moon' });
    expect(found).toContain('Moon Board');
    expect(found).toContain('Climbing');
    expect(render(SAMPLE_SNAPSHOT, { initialQuery: 'zzzz' })).toContain('No results for');
  });

  it('shows the empty folder with New bookmark and Show open tabs', () => {
    const markup = render(EMPTY_SNAPSHOT, { initialLocation: undefined });
    expect(markup).toContain('Empty folder');
    expect(markup).toContain('New bookmark');
    expect(markup).toContain('Show open tabs');
  });

  it('shows a tag as a folder of its bookmarks', () => {
    const markup = render(SAMPLE_SNAPSHOT, { initialLocation: { kind: 'tag', name: 'docs' } });
    expect(markup).toContain('Tag: docs');
    expect(markup).toContain('MDN Web Docs');
    expect(markup).not.toContain('>Hacker News<');
  });

  it('previews a folder tile with its bookmarks, and names a tile\'s tags', () => {
    const markup = render();
    // Design holds three bookmarks: three cells, each watched for its icon.
    expect(markup.match(/bento-bookmarks__mosaic-cell/g)).toHaveLength(3);
    expect(markup).toContain('data-bm-url="https://paper.design/"');
    // Bento Browser's tags: a dot in each tag's hue and its name.
    expect(markup).toContain(`data-hue="${tagHue('bento')}"`);
    expect(markup).toMatch(/bento-bookmarks__tag-label[^>]*>browser</);
  });

  it('shows a tag filter as a removable tag with its count, and searches inside it', () => {
    const tag = { kind: 'tag', name: 'design' } as const;
    const filtered = render(SAMPLE_SNAPSHOT, { initialLocation: tag });
    expect(filtered).toContain('aria-label="Tag filter"');
    expect(filtered).toContain('4 items');
    const none = render(SAMPLE_SNAPSHOT, { initialLocation: tag, initialQuery: 'moon' });
    expect(none).toContain('Search all folders');
    expect(none).toContain('Clear search');
  });

  it('shows the notice with Retry instead of an editable view when the load failed', () => {
    const markup = render(LOAD_FAILED_SNAPSHOT);
    expect(markup).toContain('Bookmarks couldn&#x27;t load');
    expect(markup).toContain('Retry');
    expect(markup).toContain('role="alert"');
    expect(markup).not.toContain('role="listbox"');
  });

  it('shows only the busy page with Back to browser before the first snapshot', () => {
    const markup = renderToStaticMarkup(
      <BookmarksView
        mirror={{ ...useBookmarksStore.getState(), snapshot: null }}
        openTabs={[]}
        send={() => {}}
        onClose={() => {}}
      />,
    );
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('aria-label="Back to browser"');
    expect(markup).not.toContain('role="listbox"');
    expect(markup).not.toContain('aria-label="Search bookmarks"');
  });
});

describe('the clipboard', () => {
  it('dims what was cut until it is pasted', () => {
    const cut = byTitle('Bento Browser').guid;
    const markup = render({ ...SAMPLE_SNAPSHOT, clipboard: { canPaste: true, cut: [cut] } });
    expect(markup).toMatch(new RegExp(`data-bm-guid="${cut}"[^>]*data-cut="true"`));
    expect(markup.match(/data-cut="true"/g)).toHaveLength(1);
  });
});
