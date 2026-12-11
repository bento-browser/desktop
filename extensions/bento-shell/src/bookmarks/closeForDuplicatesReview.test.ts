import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { requestDuplicatesReview } from '../bridge/duplicatesReview';
import { installFakeNetwork } from '../bridge/overlayTestKit';
import { closeForDuplicatesReview } from './closeForDuplicatesReview';
import { BOOKMARKS_HIDE_EVENT, BOOKMARKS_SHOW_EVENT } from './visibility';

beforeEach(() => {
  installFakeNetwork();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('closeForDuplicatesReview', () => {
  it('closes the view for a review only while chrome shows it', () => {
    const source = new EventTarget();
    const close = vi.fn();
    const stop = closeForDuplicatesReview(source, close);

    requestDuplicatesReview();
    expect(close).not.toHaveBeenCalled();

    source.dispatchEvent(new CustomEvent(BOOKMARKS_SHOW_EVENT));
    requestDuplicatesReview();
    expect(close).toHaveBeenCalledTimes(1);

    source.dispatchEvent(new CustomEvent(BOOKMARKS_HIDE_EVENT));
    requestDuplicatesReview();
    expect(close).toHaveBeenCalledTimes(1);

    source.dispatchEvent(new CustomEvent(BOOKMARKS_SHOW_EVENT));
    stop();
    requestDuplicatesReview();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
