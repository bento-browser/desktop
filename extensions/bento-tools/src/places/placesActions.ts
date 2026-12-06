// Routes the `bookmarks/` shell actions to PlacesBookmarksStore. The protocol handler calls this
// after its private-window check, so nothing here runs for a private window. The wire validator
// has already checked every field.
import type { Action, BookmarksOpenTarget, Event } from '@shared/protocol';
import type { OpenSource, PlacesBookmarksStore, UrlSink } from './PlacesBookmarksStore';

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
  /** Opens URLs as the tabs of one new window, private or not. */
  openWindow: (urls: string[], incognito: boolean) => Promise<void>;
  /** Opens a URL as a tab in a container of the asking window. */
  openContainerTab: (url: string, cookieStoreId: string, active: boolean) => Promise<void>;
}

/** Where one open action's URLs go: panels and tabs one at a time in order, each panel in place
 * before the next; a window takes them all at once. The first tab or container tab takes focus. */
function sinkFor(target: BookmarksOpenTarget, ctx: BookmarksActionContext): UrlSink {
  switch (target.where) {
    case 'panel':
      return async (urls) => {
        for (const url of urls) await ctx.openPanel(url);
      };
    case 'tab':
      return (urls) => urls.forEach((url, at) => ctx.openTab(url, at === 0));
    case 'window':
    case 'privateWindow':
      return (urls) => ctx.openWindow(urls, target.where === 'privateWindow');
    case 'containerTab':
      return async (urls) => {
        for (const [at, url] of urls.entries()) {
          await ctx.openContainerTab(url, target.cookieStoreId, at === 0);
        }
      };
  }
}

const sourceOf = (action: { parentGuid?: string; guids?: string[] }): OpenSource =>
  action.guids ? { guids: action.guids } : { parentGuid: action.parentGuid! };

export function handleBookmarksAction(action: BookmarksAction, ctx: BookmarksActionContext): void {
  const { bookmarks, reply } = ctx;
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
    case 'bookmarks/setTags':
      void bookmarks.setTags(action);
      return;
    case 'bookmarks/tag':
      void bookmarks.tag(action);
      return;
    case 'bookmarks/untag':
      void bookmarks.untag(action);
      return;
    case 'bookmarks/renameTag':
      void bookmarks.renameTag(action);
      return;
    case 'bookmarks/setKeyword':
      void bookmarks.setKeyword(action);
      return;
    case 'bookmarks/sortByName':
      void bookmarks.sortByName(action);
      return;
    case 'bookmarks/undo':
      void bookmarks.undo(action);
      return;
    case 'bookmarks/redo':
      void bookmarks.redo();
      return;
    case 'bookmarks/setDefaultFolder':
      void bookmarks.setDefaultFolder(action);
      return;
    case 'bookmarks/setViewMode':
      void bookmarks.setViewMode(action);
      return;
    case 'bookmarks/setSort':
      void bookmarks.setSort(action);
      return;
    case 'bookmarks/open':
      void bookmarks.open(action.guid, sinkFor(action, ctx));
      return;
    case 'bookmarks/openAll':
      void bookmarks.openAll(sourceOf(action), sinkFor(action, ctx));
      return;
    case 'bookmarks/prepareOpen':
      void bookmarks.prepareOpen(action.requestId, sourceOf(action), (prepared) =>
        reply({ type: 'bookmarks/openPrepared', prepared }),
      );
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
