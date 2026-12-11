import { describe, expect, it } from 'vitest';

import { MANUAL, nextHeaderSort, pickSortDirection, pickSortKey, sortLabel } from './sortModel';

describe('the Sort menu', () => {
  it('gives a key its own direction from an unsorted view, else keeps the direction', () => {
    expect(pickSortKey(MANUAL, 'title')).toEqual({ key: 'title', direction: 'ascending' });
    expect(pickSortKey(MANUAL, 'dateAdded')).toEqual({ key: 'dateAdded', direction: 'descending' });
    expect(pickSortKey({ key: 'title', direction: 'descending' }, 'url')).toEqual({
      key: 'url',
      direction: 'descending',
    });
    expect(pickSortKey({ key: 'title', direction: 'descending' }, 'manual')).toEqual(MANUAL);
  });

  it('sorts an unsorted view by name when a direction is picked', () => {
    expect(pickSortDirection(MANUAL, 'descending')).toEqual({ key: 'title', direction: 'descending' });
    expect(pickSortDirection({ key: 'visitCount', direction: 'descending' }, 'ascending')).toEqual({
      key: 'visitCount',
      direction: 'ascending',
    });
  });
});

describe('a click on a column heading', () => {
  it('cycles ascending, descending and back to manual in a folder', () => {
    const once = nextHeaderSort(MANUAL, 'title', true);
    expect(once).toEqual({ key: 'title', direction: 'ascending' });
    const twice = nextHeaderSort(once, 'title', true);
    expect(twice).toEqual({ key: 'title', direction: 'descending' });
    expect(nextHeaderSort(twice, 'title', true)).toEqual(MANUAL);
  });

  it('starts Visit count with the most visited, and only reverses where there is no manual order', () => {
    const first = nextHeaderSort({ key: 'title', direction: 'ascending' }, 'visitCount', false);
    expect(first).toEqual({ key: 'visitCount', direction: 'descending' });
    const second = nextHeaderSort(first, 'visitCount', false);
    expect(nextHeaderSort(second, 'visitCount', false)).toEqual(first);
  });

  it('names the sort for assistive technology', () => {
    expect(sortLabel(MANUAL)).toBe('Sort: Manual');
    expect(sortLabel({ key: 'visitDate', direction: 'descending' })).toBe(
      'Sort: Most recent visit, descending',
    );
  });
});
