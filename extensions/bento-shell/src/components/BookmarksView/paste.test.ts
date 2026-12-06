import { describe, expect, it } from 'vitest';

import { contentPasteTarget } from './paste';
import { ROOTS, byTitle } from './testData';

describe('where Paste goes from the content', () => {
  it('goes before the last selected item, in its folder, as the Library does', () => {
    const last = byTitle('Hacker News');
    expect(contentPasteTarget(last.parentGuid, last, false)).toEqual({
      parentGuid: last.parentGuid,
      index: last.index,
    });
  });

  it('goes to the end of the open folder with no selection, or in a sorted view', () => {
    expect(contentPasteTarget(ROOTS.toolbar, undefined, false)).toEqual({
      parentGuid: ROOTS.toolbar,
      index: null,
    });
    const last = byTitle('Hacker News');
    expect(contentPasteTarget(last.parentGuid, last, true)).toEqual({
      parentGuid: last.parentGuid,
      index: null,
    });
  });

  it('has no place in a tag or a search', () => {
    expect(contentPasteTarget(null, byTitle('Hacker News'), false)).toBeNull();
  });
});
