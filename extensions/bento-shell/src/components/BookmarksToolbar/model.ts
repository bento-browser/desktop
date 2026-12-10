// What the bookmarks toolbar shows for one snapshot, and how many of its entries fit. Pure, so it
// is tested on plain data.

import type { BookmarksSnapshot, PlacesNode } from '@shared/protocol';

import { childrenOf, type BookmarksData } from '../../state/bookmarks';
import { UNTITLED_FOLDER } from '../BookmarkPopup/folderOptions';
import { bookmarkLabel, trimSeparators } from '../BookmarkPopup/menuModel';

export interface ToolbarModel {
  /** The children of the Bookmarks Toolbar folder, in Places index order. */
  entries: PlacesNode[];
}

/** Null while there is nothing to show: no snapshot, or a failed load. An empty toolbar still has
 * a model, because it shows a hint. */
export function toolbarModel(
  snapshot: BookmarksSnapshot | null,
  data: BookmarksData,
): ToolbarModel | null {
  if (snapshot?.status !== 'ready') return null;
  return { entries: childrenOf(data, snapshot.roots.toolbar) };
}

/** The text an entry's button shows: an untitled bookmark shows its address. None for a
 * separator. */
export function entryLabel(node: PlacesNode): string {
  if (node.type === 'separator') return '';
  return node.type === 'folder' ? node.title || UNTITLED_FOLDER : bookmarkLabel(node);
}

/** What the entries' widths depend on: the row is measured again whenever it changes. It reads
 * the shown label, so a new address on an untitled bookmark counts as a change. */
export const measureSignature = (entries: readonly PlacesNode[]): string =>
  entries.map((node) => `${node.guid}:${node.type}:${entryLabel(node)}`).join('\n');

/**
 * How many entries, from the start, fit in `available` px. When they all fit there is no
 * overflow button; otherwise the overflow button takes `overflowWidth` plus one gap, and the
 * entries that still fit stay. `widths` are the entries' own widths, `gap` the space between
 * neighbours.
 */
export function visibleEntryCount(
  widths: readonly number[],
  available: number,
  gap: number,
  overflowWidth: number,
): number {
  const fits = (count: number, room: number) => {
    const used = widths.slice(0, count).reduce((sum, width) => sum + width, 0);
    return used + Math.max(0, count - 1) * gap <= room;
  };
  if (fits(widths.length, available)) return widths.length;
  const room = available - overflowWidth - gap;
  let count = 0;
  while (count < widths.length && fits(count + 1, room)) count += 1;
  return count;
}

export interface ToolbarSplit {
  /** How many entries stay in the row. */
  shown: number;
  /** The GUIDs behind the overflow button, in order, with no separator at either end. Empty when
   * nothing needs the button. */
  hiddenGuids: string[];
}

/**
 * Splits the entries after `fit` (how many fit; null before the row is measured, which shows
 * them all). A separator that would end the row is moved out with the rest, so the row never
 * ends in a rule next to the overflow button.
 */
export function splitToolbar(entries: readonly PlacesNode[], fit: number | null): ToolbarSplit {
  let shown = fit === null ? entries.length : Math.max(0, Math.min(fit, entries.length));
  while (shown > 0 && shown < entries.length && entries[shown - 1]!.type === 'separator') {
    shown -= 1;
  }
  return { shown, hiddenGuids: trimSeparators(entries.slice(shown)).map((node) => node.guid) };
}
