// Routes the `bookmarks/` shell actions to PlacesBookmarksStore. The protocol handler calls this
// after its private-window check, so nothing here runs for a private window. The wire validator
// has already checked every field. What only the Bookmarks manager sends (its edits beyond the
// star panel's, undo and redo, its clipboard, layout and file actions) is refused while the
// manager is off, also when it arrives late (a refused file action answers `failed`).
import type { Action, BookmarksFileOperation, BookmarksOpenTarget, Event } from '@shared/protocol';
import type { FileReply, OpenSource, PlacesBookmarksStore, UrlSink } from './PlacesBookmarksStore';

export type BookmarksAction = Extract<Action, { type: `bookmarks/${string}` }>;

export function isBookmarksAction(action: Action): action is BookmarksAction {
  return action.type.startsWith('bookmarks/');
}

/** The actions only the Bookmarks manager sends. The star panel, the toolbar and its menus send
 * the others (create, update, move, remove, setTags, setDefaultFolder, opening, favicons). */
const MANAGER_ONLY: ReadonlySet<BookmarksAction['type']> = new Set<BookmarksAction['type']>([
  'bookmarks/tag',
  'bookmarks/untag',
  'bookmarks/renameTag',
  'bookmarks/setKeyword',
  'bookmarks/sortByName',
  'bookmarks/undo',
  'bookmarks/redo',
  'bookmarks/saveTabs',
  'bookmarks/setViewMode',
  'bookmarks/setListColumns',
  'bookmarks/setSort',
  'bookmarks/copy',
  'bookmarks/cut',
  'bookmarks/paste',
  'bookmarks/clipboard/refresh',
  'bookmarks/exportHtml',
  'bookmarks/importHtml',
  'bookmarks/backup',
  'bookmarks/chooseRestoreFile',
  'bookmarks/restoreBackup',
  'bookmarks/listBackups',
  'bookmarks/importFromBrowser',
]);

/** What a file action is answered under, or null for any other action. */
function fileRequest(
  action: BookmarksAction,
): { requestId: string; operation: BookmarksFileOperation } | null {
  switch (action.type) {
    case 'bookmarks/exportHtml':
      return { requestId: action.requestId, operation: 'exportHtml' };
    case 'bookmarks/importHtml':
      return { requestId: action.requestId, operation: 'importHtml' };
    case 'bookmarks/backup':
      return { requestId: action.requestId, operation: 'backup' };
    case 'bookmarks/chooseRestoreFile':
      return { requestId: action.requestId, operation: 'chooseRestoreFile' };
    case 'bookmarks/restoreBackup':
      return { requestId: action.requestId, operation: 'restoreBackup' };
    case 'bookmarks/listBackups':
      return { requestId: action.requestId, operation: 'listBackups' };
    default:
      return null;
  }
}

export interface BookmarksActionContext {
  bookmarks: PlacesBookmarksStore;
  /** Whether the Bookmarks manager is on (Settings). */
  managerEnabled: () => boolean;
  /** The window that sent the action, which its file dialog belongs to; null when unknown. */
  windowId: number | null;
  /** Sends an event to the window that asked, in its audience. */
  reply: (event: Event) => void;
  /** Opens a URL as a panel at the end of the asking window's active workspace, and resolves when
   * the panel is in place (the next one's position depends on it). */
  openPanel: (url: string) => Promise<void>;
  /** Opens a URL as a new tab of the asking window's active workspace. */
  openTab: (url: string, active: boolean) => void;
  /** Opens URLs as the tabs of one new window, private or not. */
  openWindow: (urls: string[], incognito: boolean) => Promise<void>;
}

/** Where one open action's URLs go: panels and tabs one at a time in order, each panel in place
 * before the next; a window takes them all at once. The first tab takes focus, unless the open is
 * a background one. */
function sinkFor(
  target: BookmarksOpenTarget,
  ctx: BookmarksActionContext,
  background = false,
): UrlSink {
  switch (target.where) {
    case 'panel':
      return async (urls) => {
        for (const url of urls) await ctx.openPanel(url);
      };
    case 'tab':
      return (urls) => urls.forEach((url, at) => ctx.openTab(url, at === 0 && !background));
    case 'window':
    case 'privateWindow':
      return (urls) => ctx.openWindow(urls, target.where === 'privateWindow');
  }
}

const sourceOf = (action: { parentGuid?: string; guids?: string[] }): OpenSource =>
  action.guids ? { guids: action.guids } : { parentGuid: action.parentGuid! };

export function handleBookmarksAction(action: BookmarksAction, ctx: BookmarksActionContext): void {
  const { bookmarks, reply } = ctx;
  const fileReply: FileReply = (result) => reply({ type: 'bookmarks/fileResult', result });
  if (MANAGER_ONLY.has(action.type) && !ctx.managerEnabled()) {
    console.warn('[bento-tools] bookmarks: refused while the manager is off:', action.type);
    const file = fileRequest(action);
    if (file) fileReply({ ...file, outcome: 'failed' });
    return;
  }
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
    case 'bookmarks/setListColumns':
      void bookmarks.setListColumns(action);
      return;
    case 'bookmarks/setSort':
      void bookmarks.setSort(action);
      return;
    case 'bookmarks/open':
      void bookmarks.open(action.guid, sinkFor(action, ctx, action.background === true));
      return;
    case 'bookmarks/openAll':
      void bookmarks.openAll(sourceOf(action), sinkFor(action, ctx), action.confirmed === true);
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
    case 'bookmarks/copy':
      void bookmarks.copy(action);
      return;
    case 'bookmarks/cut':
      void bookmarks.cut(action);
      return;
    case 'bookmarks/paste':
      void bookmarks.paste(action);
      return;
    case 'bookmarks/clipboard/refresh':
      void bookmarks.refreshClipboard();
      return;
    case 'bookmarks/exportHtml':
      void bookmarks.exportHtml(action.requestId, ctx.windowId, fileReply);
      return;
    case 'bookmarks/importHtml':
      void bookmarks.importHtml(action.requestId, ctx.windowId, fileReply);
      return;
    case 'bookmarks/backup':
      void bookmarks.backup(action.requestId, ctx.windowId, fileReply);
      return;
    case 'bookmarks/chooseRestoreFile':
      void bookmarks.chooseRestoreFile(action.requestId, ctx.windowId, fileReply);
      return;
    case 'bookmarks/restoreBackup':
      void bookmarks.restoreBackup(action, ctx.windowId, fileReply);
      return;
    case 'bookmarks/listBackups':
      void bookmarks.listBackups(action.requestId, fileReply);
      return;
    case 'bookmarks/importFromBrowser':
      void bookmarks.importFromBrowser(ctx.windowId);
      return;
    default: {
      const unhandled: never = action;
      console.warn('[bento-tools] unhandled bookmarks action:', unhandled);
    }
  }
}
