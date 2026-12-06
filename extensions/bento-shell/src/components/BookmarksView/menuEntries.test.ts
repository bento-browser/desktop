import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createEntries,
  footerEntries,
  nodeEntries,
  sortEntries,
  tabEntries,
  type MenuContext,
  type MenuEntry,
  type MenuHandlers,
} from './menuEntries';
import { folderChoices, moveExclusions } from './model';
import { ROOTS, byTitle, sampleMirror } from './testData';
import type { BookmarksMirror, OpenTab } from './types';

let mirror: BookmarksMirror;
const h: MenuHandlers = {
  open: vi.fn(),
  openAll: vi.fn(),
  copyUrl: vi.fn(),
  editTags: vi.fn(),
  rename: vi.fn(),
  moveTo: vi.fn(),
  remove: vi.fn(),
  create: vi.fn(),
  sortFolder: vi.fn(),
  removeTag: vi.fn(),
  saveTab: vi.fn(),
};

beforeEach(() => {
  mirror = sampleMirror();
  vi.clearAllMocks();
});

const ctx = (tag: string | null = null): MenuContext => ({
  roots: ROOTS,
  choices: (moving) =>
    folderChoices(mirror, ROOTS, false, moveExclusions(mirror, moving.map((node) => node.guid))),
  tag,
});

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
      'Copy URL',
      'Edit tags',
      'Move to…',
      '---',
      'Delete',
    ]);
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
      'New bookmark',
      'New folder',
      'New separator',
      'Sort by name',
      'Rename',
      'Move to…',
      '---',
      'Delete',
    ]);
    run(entries, 'new-folder');
    expect(h.create).toHaveBeenCalledWith('folder', bento.guid);
    run(entries, 'rename');
    expect(h.rename).toHaveBeenCalledWith(bento.guid);
  });

  it('leaves out rename, move and delete for a root', () => {
    const root = mirror.nodes.get(ROOTS.toolbar)!;
    expect(labels(nodeEntries([root], ctx(), h))).toEqual([
      'Open all in panels',
      'New bookmark',
      'New folder',
      'New separator',
      'Sort by name',
    ]);
  });

  it('offers a separator only Delete', () => {
    const separator = mirror.nodes.get(mirror.children.get(ROOTS.toolbar)![2]!)!;
    expect(separator.type).toBe('separator');
    expect(labels(nodeEntries([separator], ctx(), h))).toEqual(['Delete']);
  });

  it('offers a query bookmark only Move and Delete', () => {
    const query = byTitle('Recently bookmarked');
    expect(labels(nodeEntries([query], ctx(), h))).toEqual(['Move to…', '---', 'Delete']);
  });

  it('offers a selection what works on all of it', () => {
    const nodes = [byTitle('Hacker News'), byTitle('MDN Web Docs'), byTitle('Bento')];
    const entries = nodeEntries(nodes, ctx(), h);
    expect(labels(entries)).toEqual([
      'Open in panels',
      'Add tag…',
      'Move to…',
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

describe('Move to', () => {
  it('lists the folders as an outline, disabling the one the node is in, and moves on pick', () => {
    const node = byTitle('Hacker News');
    const entries = nodeEntries([node], ctx(), h);
    const move = entries.find((entry) => entry.id === 'move');
    if (move?.type !== 'submenu') throw new Error('Move to is a submenu');
    const toolbar = move.entries.find((entry) => entry.id === `move:${ROOTS.toolbar}`);
    expect(toolbar).toMatchObject({ disabled: true });
    const climbing = move.entries.find((entry) => entry.id === `move:${byTitle('Climbing').guid}`);
    expect(climbing).toMatchObject({ depth: 1 });
    run(move.entries, `move:${byTitle('Climbing').guid}`);
    expect(h.moveTo).toHaveBeenCalledWith([node.guid], byTitle('Climbing').guid);
  });

  it('does not offer a folder itself or what is in it', () => {
    const bento = byTitle('Bento');
    const move = nodeEntries([bento], ctx(), h).find((entry) => entry.id === 'move');
    if (move?.type !== 'submenu') throw new Error('Move to is a submenu');
    const ids = move.entries.map((entry) => entry.id);
    expect(ids).not.toContain(`move:${bento.guid}`);
    expect(ids).not.toContain(`move:${byTitle('Design').guid}`);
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

  it('ticks the current sort', () => {
    const onSort = vi.fn();
    const entries = sortEntries('name', onSort);
    expect(entries.map((entry) => entry.type === 'action' && entry.checked)).toEqual([false, true, false]);
    run(entries, 'sort:date');
    expect(onSort).toHaveBeenCalledWith('date');
  });

  it('puts Sort folder by name, Show open tabs and the Library in the footer', () => {
    const handlers = { canSort: true, tabsOpen: true, onSort: vi.fn(), onToggleTabs: vi.fn(), onOpenLibrary: vi.fn() };
    const entries = footerEntries(handlers);
    expect(labels(entries)).toEqual(['Sort folder by name', 'Show open tabs', '---', 'Import and backup…']);
    expect(entries[1]).toMatchObject({ checked: true });
    run(entries, 'library');
    expect(handlers.onOpenLibrary).toHaveBeenCalled();
    expect(footerEntries({ ...handlers, canSort: false })[0]).toMatchObject({ disabled: true });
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
