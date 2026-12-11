import { describe, expect, it } from 'vitest';

import { listColumns, listTemplate, toggleColumn } from './listColumns';

describe('the list columns', () => {
  it('keeps the standing order', () => {
    expect(toggleColumn(['address', 'dateAdded'], 'tags')).toEqual(['address', 'tags', 'dateAdded']);
    expect(toggleColumn(['address', 'tags'], 'address')).toEqual(['tags']);
  });

  it('always starts with Name and ends search results with Folder', () => {
    expect(listColumns(['visitCount'], false).map((column) => column.id)).toEqual(['name', 'visitCount']);
    expect(listColumns([], true).map((column) => column.id)).toEqual(['name', 'folder']);
    expect(listTemplate(listColumns(['tags'], false))).toBe('var(--bm-track-name) var(--bm-track-tags)');
  });
});
