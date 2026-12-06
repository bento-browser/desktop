import { describe, expect, it } from 'vitest';

import { fileNotice } from './fileNotice';

describe('the toast a file action ends with', () => {
  it('says what was done, what was cancelled and why a restore failed', () => {
    expect(fileNotice({ requestId: 'a', operation: 'exportHtml', outcome: 'done' })).toEqual({
      title: 'Bookmarks exported',
      label: 'Saved as an HTML file',
    });
    expect(fileNotice({ requestId: 'a', operation: 'importHtml', outcome: 'cancelled' })).toEqual({
      title: 'Import cancelled',
      label: 'Nothing was changed',
    });
    expect(fileNotice({ requestId: 'a', operation: 'restoreBackup', outcome: 'failed' })).toEqual({
      title: 'Restore failed',
      label: 'Unable to process the backup file',
    });
    expect(fileNotice({ requestId: 'a', operation: 'restoreBackup', outcome: 'unsupportedFile' }))
      .toMatchObject({ label: 'Unsupported file type' });
    expect(fileNotice({ requestId: 'a', operation: 'chooseRestoreFile', outcome: 'invalidFile' }))
      .toEqual({ title: 'Restore failed', label: 'The file is not a bookmarks backup' });
  });

  it('says nothing for a list of backups, a picked restore file or a dialog still open', () => {
    expect(fileNotice({ requestId: 'a', operation: 'listBackups', outcome: 'done', backups: [] })).toBeNull();
    expect(fileNotice({ requestId: 'a', operation: 'backup', outcome: 'busy' })).toBeNull();
    // A confirmed restore refused because another runs says so.
    expect(fileNotice({ requestId: 'a', operation: 'restoreBackup', outcome: 'busy' })).toEqual({
      title: 'Restore failed',
      label: 'Another restore is running; nothing was changed',
    });
    const file = { name: 'old.json', token: 'file-1' };
    expect(fileNotice({ requestId: 'a', operation: 'chooseRestoreFile', outcome: 'picked', file }))
      .toBeNull();
  });
});
