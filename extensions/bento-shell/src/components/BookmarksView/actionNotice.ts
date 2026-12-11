// What the view says when tools answers an action with a `bookmarks/notice`: the action failed or
// was refused (Places' or tools' reason underneath), or it did less than asked. Shown on the toast
// surface. Pure.

import type { BookmarksNotice } from '@shared/protocol';

import type { FileNotice } from './fileNotice';

const FAILED: Partial<Record<BookmarksNotice['action'], string>> = {
  'bookmarks/create': "Couldn't create it",
  'bookmarks/update': "Couldn't save the change",
  'bookmarks/move': "Couldn't move",
  'bookmarks/remove': "Couldn't delete",
  'bookmarks/setTags': "Couldn't change the tags",
  'bookmarks/tag': "Couldn't add the tag",
  'bookmarks/untag': "Couldn't remove the tag",
  'bookmarks/renameTag': "Couldn't rename the tag",
  'bookmarks/setKeyword': "Couldn't change the keyword",
  'bookmarks/sortByName': "Couldn't sort",
  'bookmarks/undo': "Couldn't undo",
  'bookmarks/redo': "Couldn't redo",
  'bookmarks/setDefaultFolder': "Couldn't change the default folder",
  'bookmarks/open': "Couldn't open",
  'bookmarks/openAll': "Couldn't open",
  'bookmarks/saveTabs': "Couldn't save the tabs",
  'bookmarks/copy': "Couldn't copy",
  'bookmarks/cut': "Couldn't cut",
  'bookmarks/paste': "Couldn't paste",
  'bookmarks/importFromBrowser': "Couldn't open the import",
};

const DONE: Partial<Record<BookmarksNotice['action'], string>> = {
  'bookmarks/setKeyword': 'Keyword changed',
};

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function actionNotice(notice: BookmarksNotice): FileNotice {
  const titles = notice.failed ? FAILED : DONE;
  return {
    title: titles[notice.action] ?? (notice.failed ? "Couldn't finish that" : 'Done'),
    label: sentence(notice.message),
  };
}
