// Routes the `bookmarks/` shell actions to PlacesBookmarksStore. The protocol handler calls this
// after its private-window check, so nothing here runs for a private window. The wire validator
// has already checked every field.
import type { Action, Event } from '@shared/protocol';
import type { PlacesBookmarksStore, UrlOpener } from './PlacesBookmarksStore';

export type BookmarksAction = Extract<Action, { type: `bookmarks/${string}` }>;

export function isBookmarksAction(action: Action): action is BookmarksAction {
  return action.type.startsWith('bookmarks/');
}

export interface BookmarksActionContext {
  bookmarks: PlacesBookmarksStore;
  /** Sends an event to the window that asked, in its audience. */
  reply: (event: Event) => void;
  /** Opens a URL as a panel at the end of the asking window's active workspace, and resolves when
   * the panel is in place (the next one's position depends on it). */
  openPanel: (url: string) => Promise<void>;
  /** Opens a URL as a new tab of the asking window's active workspace. */
  openTab: (url: string, active: boolean) => void;
}

export function handleBookmarksAction(
  action: BookmarksAction,
  { bookmarks, reply, openPanel, openTab }: BookmarksActionContext,
): void {
  const opener = (where: 'panel' | 'tab'): UrlOpener =>
    where === 'panel' ? openPanel : (url, first) => openTab(url, first);
  switch (action.type) {
    case 'bookmarks/requestSnapshot':
      void bookmarks
        .requestSnapshot()
        .then((snapshot) => reply({ type: 'bookmarks/snapshot', snapshot }));
      return;
    case 'bookmarks/create':
      void bookmarks.create(action);
      return;
    case 'bookmarks/update':
      void bookmarks.update(action);
      return;
    case 'bookmarks/move':
      void bookmarks.move(action);
      return;
    case 'bookmarks/remove':
      void bookmarks.remove(action);
      return;
    case 'bookmarks/restore':
      void bookmarks.restore(action);
      return;
    case 'bookmarks/setTags':
      void bookmarks.setTags(action);
      return;
    case 'bookmarks/setKeyword':
      void bookmarks.setKeyword(action);
      return;
    case 'bookmarks/sortByName':
      void bookmarks.sortByName(action);
      return;
    case 'bookmarks/setDefaultFolder':
      void bookmarks.setDefaultFolder(action);
      return;
    case 'bookmarks/setViewMode':
      void bookmarks.setViewMode(action);
      return;
    case 'bookmarks/open':
      void bookmarks.open(action.guid, opener(action.where));
      return;
    case 'bookmarks/openAll':
      if (action.guids) void bookmarks.openGuids(action.guids, opener(action.where));
      else void bookmarks.openAll(action.parentGuid, opener(action.where));
      return;
    case 'bookmarks/saveTabs':
      void bookmarks.saveTabs(action);
      return;
    case 'bookmarks/favicons/request':
      void bookmarks.requestFavicons(action.urls, reply);
      return;
    default: {
      const unhandled: never = action;
      console.warn('[bento-tools] unhandled bookmarks action:', unhandled);
    }
  }
}
