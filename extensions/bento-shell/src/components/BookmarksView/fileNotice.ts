// What the view says when a file action of the "..." menu ends (export, import, back up, restore),
// shown on the toast surface without an Undo. A list of backups says nothing (it fills the Restore
// submenu), and `busy` means another file dialog of this window is still open, so it says nothing
// either. The failure texts are the Library's. Pure.

import type { BookmarksFileResult } from '@shared/protocol';

export interface FileNotice {
  title: string;
  label: string;
}

type NoticeOperation = Exclude<BookmarksFileResult['operation'], 'listBackups'>;

const NAMES: Record<NoticeOperation, { done: string; detail: string; noun: string }> = {
  exportHtml: { done: 'Bookmarks exported', detail: 'Saved as an HTML file', noun: 'Export' },
  importHtml: { done: 'Bookmarks imported', detail: 'Added from an HTML file', noun: 'Import' },
  backup: { done: 'Bookmarks backed up', detail: 'Saved as a JSON file', noun: 'Backup' },
  restoreBackup: { done: 'Bookmarks restored', detail: 'Replaced from the backup', noun: 'Restore' },
};

export function fileNotice(result: BookmarksFileResult): FileNotice | null {
  if (result.operation === 'listBackups' || result.outcome === 'busy') return null;
  const names = NAMES[result.operation];
  switch (result.outcome) {
    case 'done':
      return { title: names.done, label: names.detail };
    case 'cancelled':
      return { title: `${names.noun} cancelled`, label: 'Nothing was changed' };
    case 'unsupportedFile':
      return { title: `${names.noun} failed`, label: 'Unsupported file type' };
    case 'failed':
      return {
        title: `${names.noun} failed`,
        label:
          result.operation === 'restoreBackup'
            ? 'Unable to process the backup file'
            : 'The file could not be read or written',
      };
  }
}
