import { describe, expect, it } from 'vitest';
import { splitSpaceMarks } from './tabRowMarks';

describe('tab row marks', () => {
  it('shows at most two space marks and counts the rest', () => {
    expect(splitSpaceMarks(['a'])).toEqual({ shown: ['a'], more: 0 });
    expect(splitSpaceMarks(['a', 'b'])).toEqual({ shown: ['a', 'b'], more: 0 });
    expect(splitSpaceMarks(['a', 'b', 'c', 'd'])).toEqual({ shown: ['a', 'b'], more: 2 });
  });
});
