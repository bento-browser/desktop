import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  backgroundEntries,
  columnEntries,
  createEntries,
  footerEntries,
  nodeEntries,
  sortEntries,
  tabEntries,
  tagEntries,
  type MenuContext,
  type MenuEntry,
  type MenuHandlers,
} from './menuEntries';
import { folderChoices, moveExclusions } from './model';
import type { PasteTarget } from './paste';
import { ROOTS, byTitle, sampleMirror } from './testData';
import type { BookmarksMirror, OpenTab } from './types';

let mirror: BookmarksMirror;
const h: MenuHandlers = {
  open: vi.fn(),
  openAll: vi.fn(),
  copyUrl: vi.fn(),
  editTags: vi.fn(),
  rename: vi.fn(),
  chooseFolder: vi.fn(),
  moveTo: vi.fn(),
  remove: vi.fn(),
  create: vi.fn(),
  sortFolder: vi.fn(),
  removeTag: vi.fn(),
  renameTag: vi.fn(),
  saveTab: vi.fn(),
  cut: vi.fn(),
  copy: vi.fn(),
  paste: vi.fn(),
};

beforeEach(() => {
  mirror = sampleMirror();
  vi.clearAllMocks();
});

const ctx = (tag: string | null = null, paste: PasteTarget | null = null): MenuContext => ({
  roots: ROOTS,
  choices: (moving) =>
    folderChoices(mirror, ROOTS, false, moveExclusions(mirror, moving.map((node) => node.guid))),
  tag,
  paste,
});

const CLIPBOARD = ['---', 'Cut', 'Copy', 'Paste'];

const labels = (entries: readonly MenuEntry[]) =>
  entries.map((entry) => (entry.type === 'separator' ? '---' : entry.label));

function run(entries: readonly MenuEntry[], id: string) {
  const entry = entries.find((candidate) => candidate.id === id);
  if (entry?.type !== 'action' || !entry.onAction) throw new Error(`No enabled action ${id}`);
  entry.onAction();
}

describe('the right-click menu of a node', () => {
  it('offers a bookmark its open, copy, tag, move and delete actions', () => {
    const node = byTitle('Hacker News');
    const entries = nodeEntries([node], ctx(), h);
    expect(labels(entries)).toEqual([
      'Open in panel',
      'Open in tab',
      'Open in new window',
      'Open in new private window',
      '---',
      'Copy URL',
      'Edit tags',
      'Move to…',
      ...CLIPBOARD,
      '---',
      'Delete',
    ]);
    run(entries, 'open-privateWindow');
    expect(h.open).toHaveBeenCalledWith([node.guid], 'privateWindow');
    run(entries, 'open-tab');
    expect(h.open).toHaveBeenCalledWith([node.guid], 'tab');
    run(entries, 'copy-url');
    expect(h.copyUrl).toHaveBeenCalledWith('https://news.ycombinator.com/');
    run(entries, 'delete');
    expect(h.remove).toHaveBeenCalledWith([node.guid]);
  });

  it('offers a folder the actions on what is in it, then rename, move and delete', () => {
    const bento = byTitle('Bento');
    const entries = nodeEntries([bento], ctx(), h);
    expect(labels(entries)).toEqual([
      'Open all in panels',
      'Open all in tabs',
      '---',
      'New bookmark',
      'New folder',
      'New separator',
      'Sort by name',
      'Rename',
      'Move to…',
      ...CLIPBOARD,
      '---',
      'Delete',
    ]);
    run(entries, 'open-all-tabs');
    expect(h.openAll).toHaveBeenCalledWith(bento.guid, 'tab');
    run(entries, 'new-folder');
    expect(h.create).toHaveBeenCalledWith('folder', bento.guid);
    run(entries, 'rename');
    expect(h.rename).toHaveBeenCalledWith(bento.guid);
  });

  it('leaves out rename, move, cut, copy and delete for a root, and pastes into it', () => {
    const root = mirror.nodes.get(ROOTS.toolbar)!;
    const entries = nodeEntries([root], ctx(null, { parentGuid: ROOTS.toolbar, index: null }), h);
    expect(labels(entries)).toEqual([
      'Open all in panels',
      'Open all in tabs',
      '---',
      'New bookmark',
      'New folder',
      'New separator',
      'Sort by name',
      '---',
      'Paste',
    ]);
    run(entries, 'paste');
    expect(h.paste).toHaveBeenCalledWith({ parentGuid: ROOTS.toolbar, index: null });
  });

  it('offers a separator the clipboard and Delete', () => {
    const separator = mirror.nodes.get(mirror.children.get(ROOTS.toolbar)![2]!)!;
    expect(separator.type).toBe('separator');
    expect(labels(nodeEntries([separator], ctx(), h))).toEqual(['Cut', 'Copy', 'Paste', '---', 'Delete']);
  });

  it('offers a query bookmark only Move, the clipboard and Delete', () => {
    const query = byTitle('Recently bookmarked');
    expect(labels(nodeEntries([query], ctx(), h))).toEqual(['Move to…', ...CLIPBOARD, '---', 'Delete']);
  });

  it('offers a selection what works on all of it', () => {
    const nodes = [byTitle('Hacker News'), byTitle('MDN Web Docs'), byTitle('Bento')];
    const entries = nodeEntries(nodes, ctx(), h);
    expect(labels(entries)).toEqual([
      'Open in panels',
      'Open in tabs',
      'Open in new window',
      '---',
      'Add tag…',
      'Move to…',
      ...CLIPBOARD,
      '---',
      'Delete',
    ]);
    run(entries, 'open-panel');
    expect(h.open).toHaveBeenCalledWith([nodes[0]!.guid, nodes[1]!.guid], 'panel');
    run(entries, 'delete');
    expect(h.remove).toHaveBeenCalledWith(nodes.map((node) => node.guid));
  });

  it('adds Remove tag in a tag folder', () => {
    const entries = nodeEntries([byTitle('Refero')], ctx('design'), h);
    expect(labels(entries)).toContain('Remove tag “design”');
    run(entries, 'remove-tag');
    expect(h.removeTag).toHaveBeenCalledWith([byTitle('Refero').guid], 'design');
  });
});

describe('Cut, Copy and Paste', () => {
  it('cuts and copies the nodes, and pastes at the menu\'s target', () => {
    const nodes = [byTitle('Hacker News'), byTitle('Bento')];
    const at: PasteTarget = { parentGuid: ROOTS.toolbar, index: 1 };
    const entries = nodeEntries(nodes, ctx(null, at), h);
    run(entries, 'cut');
    expect(h.cut).toHaveBeenCalledWith(nodes.map((node) => node.guid));
    run(entries, 'copy');
    expect(h.copy).toHaveBeenCalledWith(nodes.map((node) => node.guid));
    run(entries, 'paste');
    expect(h.paste).toHaveBeenCalledWith(at);
  });

  it('disables Paste with nothing to paste, and Cut and Copy for a root in a selection', () => {
    const entries = nodeEntries([byTitle('Bento'), mirror.nodes.get(ROOTS.menu)!], ctx(), h);
    for (const id of ['cut', 'copy', 'paste']) {
      expect(entries.find((entry) => entry.id === id)).toMatchObject({ disabled: true });
    }
  });

  it('gives the background New items and Paste at the end of the folder', () => {
    const at: PasteTarget = { parentGuid: ROOTS.toolbar, index: null };
    const entries = backgroundEntries(ROOTS.toolbar, ctx(null, at), h);
    expect(labels(entries)).toEqual(['Bookmark', 'Folder', 'Separator', '---', 'Paste']);
    run(entries, 'paste');
    expect(h.paste).toHaveBeenCalledWith(at);
  });
});

describe('Move to', () => {
  it('opens the folder picker for the nodes', () => {
    const nodes = [byTitle('Hacker News'), byTitle('Bento')];
    run(nodeEntries(nodes, ctx(), h), 'move');
    expect(h.chooseFolder).toHaveBeenCalledWith(nodes.map((node) => node.guid));
  });
});

describe('addresses Bento does not open', () => {
  const bookmarklet = { ...byTitle('Hacker News'), url: 'javascript:void(0)', openable: undefined };

  it('keeps the open entries, disabled, with the reason on the first', () => {
    const entries = nodeEntries([bookmarklet], ctx(), h);
    const opens = entries.filter((entry) => entry.id.startsWith('open-'));
    expect(opens).toHaveLength(4);
    expect(opens.every((entry) => entry.type === 'action' && entry.disabled)).toBe(true);
    expect(opens[0]).toMatchObject({ hint: 'Bento does not open javascript: addresses' });
    expect(labels(entries)).toContain('Edit tags');
  });

  it('disables a selection\'s opens when none of it opens', () => {
    const entries = nodeEntries([bookmarklet, { ...bookmarklet, guid: 'other_guid__' }], ctx(), h);
    expect(entries[0]).toMatchObject({ disabled: true, hint: 'Bento does not open these addresses' });
  });
});

describe('the menu of a tag', () => {
  it('opens, renames and removes the tag', () => {
    const guids = [byTitle('Refero').guid, byTitle('Paper').guid];
    const entries = tagEntries('design', guids, h);
    expect(labels(entries)).toEqual([
      'Open all in panels',
      'Open all in tabs',
      '---',
      'Rename tag',
      'Remove tag from all',
    ]);
    run(entries, 'open-all-tabs');
    expect(h.open).toHaveBeenCalledWith(guids, 'tab', 'tag “design”');
    run(entries, 'rename-tag');
    expect(h.renameTag).toHaveBeenCalledWith('design');
  });
});

describe('New, Sort and the footer menu', () => {
  it('creates in the shown folder, and is disabled where nothing can be created', () => {
    const entries = createEntries(ROOTS.toolbar, h);
    expect(labels(entries)).toEqual(['Bookmark', 'Folder', 'Separator']);
    run(entries, 'new-separator');
    expect(h.create).toHaveBeenCalledWith('separator', ROOTS.toolbar);
    expect(createEntries(null, h).every((entry) => entry.type === 'action' && entry.disabled)).toBe(true);
  });

  it('ticks the current sort key and direction, and picks as the Library does', () => {
    const onSort = vi.fn();
    const entries = sortEntries({ key: 'title', direction: 'descending' }, onSort);
    const ticked = entries.flatMap((entry) => (entry.type === 'action' && entry.checked ? [entry.id] : []));
    expect(ticked).toEqual(['sort:title', 'sort:descending']);
    run(entries, 'sort:dateAdded');
    expect(onSort).toHaveBeenLastCalledWith({ key: 'dateAdded', direction: 'descending' });
    run(entries, 'sort:ascending');
    expect(onSort).toHaveBeenLastCalledWith({ key: 'title', direction: 'ascending' });
    const manual = sortEntries({ key: 'manual', direction: 'ascending' }, onSort);
    expect(manual.find((entry) => entry.id === 'sort:ascending')).toMatchObject({ checked: false });
  });

  it('ticks the shown columns and keeps Name', () => {
    const onToggle = vi.fn();
    const entries = columnEntries(['address', 'visitCount'], onToggle);
    expect(entries[0]).toMatchObject({ label: 'Name', checked: true, disabled: true });
    expect(entries.find((entry) => entry.id === 'column:visitCount')).toMatchObject({ checked: true });
    run(entries, 'column:tags');
    expect(onToggle).toHaveBeenCalledWith('tags');
  });

  it('puts Undo, Redo, the sort, the tabs and the Library\'s Import and Backup in the footer', () => {
    const handlers = {
      canSort: true,
      tabsOpen: true,
      undo: { canUndo: true, canRedo: false },
      backups: [
        { name: 'bookmarks-2026-12-07_12_x.jsonlz4', date: Date.UTC(2026, 11, 7), count: 12, size: 900 },
      ],
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onSort: vi.fn(),
      onToggleTabs: vi.fn(),
      onBackup: vi.fn(),
      onRestore: vi.fn(),
      onImportHtml: vi.fn(),
      onExportHtml: vi.fn(),
      onImportBrowser: vi.fn(),
    };
    const entries = footerEntries(handlers);
    expect(labels(entries)).toEqual([
      'Undo',
      'Redo',
      '---',
      'Sort folder by name',
      'Show open tabs',
      '---',
      'Back up…',
      'Restore',
      '---',
      'Import bookmarks from HTML…',
      'Export bookmarks to HTML…',
      '---',
      'Import from another browser…',
    ]);
    expect(entries[1]).toMatchObject({ disabled: true });
    run(entries, 'undo');
    expect(handlers.onUndo).toHaveBeenCalled();
    expect(entries[4]).toMatchObject({ checked: true });
    run(entries, 'export-html');
    expect(handlers.onExportHtml).toHaveBeenCalled();
    run(entries, 'import-browser');
    expect(handlers.onImportBrowser).toHaveBeenCalled();
    expect(footerEntries({ ...handlers, canSort: false })[3]).toMatchObject({ disabled: true });

    const restore = entries.find((entry) => entry.id === 'restore');
    if (restore?.type !== 'submenu') throw new Error('Restore is a submenu');
    expect(labels(restore.entries)).toEqual([expect.stringContaining('(12 bookmarks)'), '---', 'Choose file…']);
    run(restore.entries, 'backup:bookmarks-2026-12-07_12_x.jsonlz4');
    expect(handlers.onRestore).toHaveBeenCalledWith(handlers.backups[0]);
    run(restore.entries, 'restore-file');
    expect(handlers.onRestore).toHaveBeenLastCalledWith(null);
    const unlisted = footerEntries({ ...handlers, backups: null }).find((entry) => entry.id === 'restore');
    expect(unlisted?.type === 'submenu' && labels(unlisted.entries)).toEqual(['Choose file…']);
  });
});

describe('the menu of an open tab', () => {
  const tab: OpenTab = { id: 7, title: 'Etch', url: 'https://etch.app/' };

  it('saves into the shown folder, or a folder picked from the list', () => {
    const entries = tabEntries(tab, ROOTS.toolbar, ctx(), h);
    expect(labels(entries)).toEqual(['Save here', 'Save to…']);
    run(entries, 'save-here');
    expect(h.saveTab).toHaveBeenCalledWith(tab, ROOTS.toolbar);
    const saveTo = entries[1];
    if (saveTo?.type !== 'submenu') throw new Error('Save to is a submenu');
    run(saveTo.entries, `save:${byTitle('Climbing').guid}`);
    expect(h.saveTab).toHaveBeenLastCalledWith(tab, byTitle('Climbing').guid);
  });

  it('cannot save here while a tag or a search is shown', () => {
    expect(tabEntries(tab, null, ctx(), h)[0]).toMatchObject({ disabled: true });
  });
});
