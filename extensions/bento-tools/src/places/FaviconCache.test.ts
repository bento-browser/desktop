import { describe, expect, it } from 'vitest';
import { FaviconCache } from './FaviconCache';

describe('FaviconCache', () => {
  it('drops the least recently used URL past its limit, and keeps a known absence', () => {
    const cache = new FaviconCache(2);
    cache.set('a', 'data:a');
    cache.set('b', null);
    expect(cache.get('a')).toBe('data:a'); // a is now the most recent
    cache.set('c', 'data:c');

    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('data:a');
    expect(cache.get('c')).toBe('data:c');
    expect(cache.delete('a')).toBe(true);
    expect(cache.delete('a')).toBe(false);
  });

  it('forgets every URL on clear', () => {
    const cache = new FaviconCache(2);
    cache.set('a', 'data:a');
    cache.set('b', null);
    cache.clear();

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBeUndefined();
  });
});
