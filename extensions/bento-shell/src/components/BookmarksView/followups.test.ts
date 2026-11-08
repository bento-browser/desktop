import { beforeEach, describe, expect, it, vi } from 'vitest';

import { exists, existsAny, settleFollowups } from './followups';
import { byTitle, sampleMirror } from './testData';
import type { BookmarksMirror } from './types';

let mirror: BookmarksMirror;
beforeEach(() => {
  mirror = sampleMirror();
});

describe('waiting for a GUID the view sent', () => {
  it('is ready when every GUID is in the mirror, or any with existsAny', () => {
    const hacker = byTitle('Hacker News').guid;
    expect(exists([hacker])(mirror)).toBe(true);
    expect(exists([hacker, 'not_created_'])(mirror)).toBe(false);
    expect(exists([])(mirror)).toBe(false);
    expect(existsAny([hacker, 'not_created_'])(mirror)).toBe(true);
    expect(existsAny(['not_created_'])(mirror)).toBe(false);
  });

  it('runs the follow-ups that are ready, once, and keeps the others', () => {
    const run = vi.fn();
    const later = vi.fn();
    const pending = [
      { ready: exists([byTitle('Hacker News').guid]), run },
      { ready: exists(['not_created_']), run: later },
    ];
    const waiting = settleFollowups(pending, mirror);
    expect(run).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();
    expect(waiting).toEqual([pending[1]]);
  });
});
