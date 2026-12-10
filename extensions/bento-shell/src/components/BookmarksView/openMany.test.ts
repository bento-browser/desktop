import { describe, expect, it } from 'vitest';

import { openManyDecision, openManyQuestion } from './openMany';

describe('opening many bookmarks', () => {
  it("asks at Firefox's warning count and above, as Firefox does, and never when it is off", () => {
    const prepared = { requestId: 'r', count: 5, capped: false, warnAt: 5 };
    expect(openManyDecision(prepared)).toBe('confirm');
    expect(openManyDecision({ ...prepared, count: 4 })).toBe('open');
    expect(openManyDecision({ ...prepared, warnAt: null })).toBe('open');
    expect(openManyDecision({ ...prepared, count: 0 })).toBe('none');
  });

  it('names what opens and where it comes from, and says when only the first ones open', () => {
    expect(openManyQuestion(24, 'tab', '“Design”').title).toBe('Open 24 tabs from “Design”?');
    expect(openManyQuestion(6, 'panel', 'the selection').confirmLabel).toBe('Open 6 panels');
    expect(openManyQuestion(500, 'panel', '“All”', true).detail).toMatch(/^Only the first 500 /);
  });
});
