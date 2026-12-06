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

  it('names what opens', () => {
    expect(openManyQuestion(24, 'tab').title).toBe('Open 24 tabs?');
    expect(openManyQuestion(6, 'panel').confirmLabel).toBe('Open 6 panels');
  });
});
