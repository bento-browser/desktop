// Opening several bookmarks at once (a folder, a selection, a tag) is counted first, as Firefox's
// Library does: tools answers `bookmarks/prepareOpen` with how many would open and the count above
// which Firefox asks (`browser.tabs.maxOpenBeforeWarn`, null when `browser.tabs.warnOnOpen` is
// off). Past it the view asks before opening. Pure.

import type { BookmarksOpenPrepared } from '@shared/protocol';

import { plural } from './model';
import type { OpenWhere } from './types';

/** What a multiple open opens: a folder's bookmarks or a list of them. */
export type OpenSource = { parentGuid: string } | { guids: readonly string[] };

/** What to do with tools' count: nothing to open, open at once, or ask first. */
export function openManyDecision(prepared: BookmarksOpenPrepared): 'none' | 'open' | 'confirm' {
  if (prepared.count === 0) return 'none';
  return prepared.warnAbove !== null && prepared.count > prepared.warnAbove ? 'confirm' : 'open';
}

const NOUNS: Record<OpenWhere, string> = {
  panel: 'panel',
  tab: 'tab',
  window: 'tab',
  privateWindow: 'tab',
};

/** The question before a large open, naming what it opens: "Open 24 tabs from “Design”?" (`from`
 * is a folder's quoted name, a tag, or the selection), and what it may cost. */
export function openManyQuestion(
  count: number,
  where: OpenWhere,
  from: string,
): { title: string; detail: string; confirmLabel: string } {
  const what = plural(count, NOUNS[where]);
  return {
    title: `Open ${what} from ${from}?`,
    detail: 'Bento may slow down while the pages load.',
    confirmLabel: `Open ${what}`,
  };
}
