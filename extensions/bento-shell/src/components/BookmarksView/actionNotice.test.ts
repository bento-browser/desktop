import { describe, expect, it } from 'vitest';

import { actionNotice } from './actionNotice';

describe('action notices', () => {
  it('names what failed and gives the reason as a sentence', () => {
    expect(
      actionNotice({
        action: 'bookmarks/create',
        failed: true,
        message: 'the address is not a valid URL',
      }),
    ).toEqual({ title: "Couldn't create it", label: 'The address is not a valid URL' });
    expect(
      actionNotice({ action: 'bookmarks/requestSnapshot', failed: true, message: 'x' }).title,
    ).toBe("Couldn't finish that");
  });

  it('says what an action that went through did not do', () => {
    expect(
      actionNotice({
        action: 'bookmarks/setKeyword',
        failed: false,
        message: 'Undo will not bring back the keyword “書”',
      }),
    ).toEqual({ title: 'Keyword changed', label: 'Undo will not bring back the keyword “書”' });
  });
});
