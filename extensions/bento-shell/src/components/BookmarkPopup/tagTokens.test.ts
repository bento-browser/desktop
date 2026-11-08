import { describe, expect, it } from 'vitest';
import { BOOKMARK_LIMITS } from '@shared/protocol';

import {
  addTags,
  parseTags,
  removeLastTag,
  removeTag,
  sameTags,
  tagKeyAction,
  tagSuggestions,
} from './tagTokens';

describe('adding tags', () => {
  it('splits typed text at commas, trims it and drops empty parts', () => {
    expect(parseTags(' design , , web ,')).toEqual(['design', 'web']);
    expect(parseTags('   ')).toEqual([]);
  });

  it('cuts a tag at the stored length', () => {
    const [tag] = parseTags('x'.repeat(BOOKMARK_LIMITS.tag + 20));
    expect(tag).toHaveLength(BOOKMARK_LIMITS.tag);
  });

  it('appends new tags and skips ones it has, whatever their case', () => {
    expect(addTags(['bento'], 'Bento, code ,CODE')).toEqual(['bento', 'code']);
  });

  it('returns the same list when nothing was added', () => {
    const current = ['bento'];
    expect(addTags(current, 'BENTO')).toBe(current);
    expect(addTags(current, ' , ')).toBe(current);
  });

  it('stops at the most tags a bookmark holds', () => {
    const full = Array.from({ length: BOOKMARK_LIMITS.tags }, (_, i) => `tag${i}`);
    expect(addTags(full, 'one more')).toBe(full);
    expect(addTags(full.slice(1), 'a, b')).toHaveLength(BOOKMARK_LIMITS.tags);
  });
});

describe('removing tags', () => {
  it('removes one tag by name or the last tag', () => {
    expect(removeTag(['a', 'b', 'c'], 'B')).toEqual(['a', 'c']);
    expect(removeLastTag(['a', 'b', 'c'])).toEqual(['a', 'b']);
  });

  it('returns the same list when there is nothing to remove', () => {
    const current = ['a'];
    expect(removeTag(current, 'z')).toBe(current);
    const none: string[] = [];
    expect(removeLastTag(none)).toBe(none);
  });
});

describe('comparing tag lists', () => {
  it('ignores order and case', () => {
    expect(sameTags(['Design', 'web'], ['WEB', 'design'])).toBe(true);
    expect(sameTags(['design'], ['design', 'web'])).toBe(false);
    expect(sameTags(['design', 'web'], ['design', 'docs'])).toBe(false);
  });
});

describe('suggestions', () => {
  const known = [
    { name: 'design', count: 5 },
    { name: 'docs', count: 5 },
    { name: 'Dev', count: 2 },
    { name: 'reading', count: 9 },
    { name: 'recipes', count: 1 },
  ];

  it('offers the most used tags the bookmark lacks, by count and then name', () => {
    expect(tagSuggestions(known, ['reading'], '')).toEqual(['design', 'docs', 'Dev', 'recipes']);
    expect(tagSuggestions(known, [], '', 3)).toEqual(['reading', 'design', 'docs']);
  });

  it('keeps those that start with the typed text, whatever the case', () => {
    expect(tagSuggestions(known, [], ' D')).toEqual(['design', 'docs', 'Dev']);
    expect(tagSuggestions(known, [], 're')).toEqual(['reading', 'recipes']);
    expect(tagSuggestions(known, ['Design'], 'des')).toEqual([]);
  });
});

describe('keys in the tag input', () => {
  it('adds on Enter and on a comma, but not while an input method composes', () => {
    expect(tagKeyAction('Enter', 'web', 0, false)).toBe('add');
    expect(tagKeyAction(',', 'web', 0, false)).toBe('add');
    expect(tagKeyAction('Enter', 'web', 0, true)).toBeNull();
  });

  it('removes the last tag on Backspace only from an empty input that has tags', () => {
    expect(tagKeyAction('Backspace', '', 2, false)).toBe('removeLast');
    expect(tagKeyAction('Backspace', 'w', 2, false)).toBeNull();
    expect(tagKeyAction('Backspace', '', 0, false)).toBeNull();
    expect(tagKeyAction('a', '', 2, false)).toBeNull();
  });
});
