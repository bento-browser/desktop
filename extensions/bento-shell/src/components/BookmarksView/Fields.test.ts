import { describe, expect, it } from 'vitest';

import { answersOnBlur } from './Fields';

describe('the tag field on blur', () => {
  // The tag field holds the input, the tokens' buttons and the suggestions.
  const suggestion = {} as Node;
  const field = { contains: (node: Node | null) => node === suggestion };

  it('keeps the typed prefix when focus moves to a suggestion, so choosing it adds it alone', () => {
    expect(answersOnBlur('de', field, suggestion)).toBe(false);
  });

  it('answers the typed text when focus leaves the field or goes nowhere', () => {
    expect(answersOnBlur('de', field, {} as Node)).toBe(true);
    expect(answersOnBlur('de', field, null)).toBe(true);
  });

  it('has nothing to answer when nothing was typed', () => {
    expect(answersOnBlur('  ', field, null)).toBe(false);
  });
});
