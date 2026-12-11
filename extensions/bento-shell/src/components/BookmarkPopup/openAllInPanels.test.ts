import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useBookmarksStore } from '../../state/bookmarks';
import { openAllInPanels } from './openAllInPanels';
import type { BookmarksAction } from './types';

const requestConfirm = vi.hoisted(() => vi.fn());
vi.mock('../../bridge/useConfirm', () => ({ requestConfirm }));

/** Sends "Open all in panels" and answers its count as tools would. */
function openWith(count: number, warnAt: number | null, capped = false) {
  const send = vi.fn<(action: BookmarksAction) => void>();
  openAllInPanels(send, 'folder______', '“Reading”');
  const [ask] = send.mock.calls[0]!;
  if (ask.type !== 'bookmarks/prepareOpen') throw new Error('no count was asked for');
  useBookmarksStore
    .getState()
    .applyOpenPrepared({ requestId: ask.requestId, count, capped, warnAt });
  return send;
}

describe("the toolbar menu's Open all in panels", () => {
  beforeEach(() => requestConfirm.mockClear());

  it("opens at once below Firefox's warning count", () => {
    const send = openWith(4, 5);
    expect(send).toHaveBeenLastCalledWith({
      type: 'bookmarks/openAll',
      parentGuid: 'folder______',
      where: 'panel',
    });
    expect(requestConfirm).not.toHaveBeenCalled();
  });

  it('asks at the warning count, and opens confirmed only through the question', () => {
    const send = openWith(5, 5, true);
    expect(send).toHaveBeenCalledTimes(1);
    const [payload] = requestConfirm.mock.calls[0]!;
    expect(payload.title).toBe('Open 5 panels from “Reading”?');
    expect(payload.description).toMatch(/^Only the first 500 /);
    expect(payload.action).toEqual({
      type: 'bookmarks/openAll',
      parentGuid: 'folder______',
      where: 'panel',
      confirmed: true,
    });
  });
});
