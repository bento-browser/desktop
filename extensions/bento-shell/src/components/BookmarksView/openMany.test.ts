import { describe, expect, it } from 'vitest';

import { openManyDecision, openManyQuestion } from './openMany';

describe('opening many bookmarks', () => {
  it('asks only past Firefox\'s warning count, and never when it is off', () => {
    const prepared = { requestId: 'r', count: 6, warnAbove: 5 };
    expect(openManyDecision(prepared)).toBe('confirm');
    expect(openManyDecision({ ...prepared, count: 5 })).toBe('open');
    expect(openManyDecision({ ...prepared, warnAbove: null })).toBe('open');
    expect(openManyDecision({ ...prepared, count: 0 })).toBe('none');
  });

  it('names what opens and where it comes from', () => {
    expect(openManyQuestion(24, 'tab', '“Design”').title).toBe('Open 24 tabs from “Design”?');
    expect(openManyQuestion(6, 'panel', 'the selection').confirmLabel).toBe('Open 6 panels');
  });
});
