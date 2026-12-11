import { describe, expect, it } from 'vitest';

import { routeContextKey, routeContextMenu, type Probe } from './contextMenuModel';

/** A plain stand-in for a DOM element: a tag, attributes and a parent. */
function el(
  tagName: string,
  attrs: Record<string, string> = {},
  parent: Probe | null = null,
): Probe {
  return { tagName, parentElement: parent, getAttribute: (name) => attrs[name] ?? null };
}

/** The shape of the view: the content list > a node > its text; the tree > a row; the drawer. */
const content = el('DIV', { 'data-bm-content': '' });
const node = el('DIV', { 'data-bm-guid': 'abc' }, content);
const nodeText = el('SPAN', {}, node);
const treeRow = el('DIV', { 'data-bm-tree-guid': 'fold' }, el('NAV'));
const tabRow = el('LI', { 'data-bm-tab-id': '12' }, el('ASIDE'));

describe('routing a right-click', () => {
  it('opens the menu of the node, tree folder, open tab or content under the pointer', () => {
    expect(routeContextMenu(nodeText)).toEqual({ route: 'menu', target: { kind: 'node', guid: 'abc' } });
    expect(routeContextMenu(el('SPAN', {}, treeRow))).toEqual({
      route: 'menu',
      target: { kind: 'tree', guid: 'fold' },
    });
    expect(routeContextMenu(el('SPAN', {}, tabRow))).toEqual({
      route: 'menu',
      target: { kind: 'tab', id: 12 },
    });
    expect(routeContextMenu(content)).toEqual({ route: 'menu', target: { kind: 'background' } });
  });

  it('opens the menu of a tag in the tag list and of the list\'s column headings', () => {
    const tagRow = el('DIV', { 'data-bm-tag-name': 'design' }, el('NAV'));
    expect(routeContextMenu(el('SPAN', {}, tagRow))).toEqual({
      route: 'menu',
      target: { kind: 'tag', name: 'design' },
    });
    const head = el('DIV', { 'data-bm-columns': '' });
    expect(routeContextMenu(el('BUTTON', {}, head))).toEqual({ route: 'menu', target: { kind: 'columns' } });
  });

  it('takes the nearest one: a node inside the content is the node', () => {
    expect(routeContextMenu(node)).toEqual({ route: 'menu', target: { kind: 'node', guid: 'abc' } });
  });

  it('keeps the native menu in text fields and suppresses it elsewhere', () => {
    expect(routeContextMenu(el('INPUT', { type: 'text' }, node))).toEqual({ route: 'native' });
    expect(routeContextMenu(el('INPUT', {}, node))).toEqual({ route: 'native' });
    expect(routeContextMenu(el('TEXTAREA'))).toEqual({ route: 'native' });
    expect(routeContextMenu(el('INPUT', { type: 'checkbox' }))).toEqual({ route: 'suppress' });
    expect(routeContextMenu(el('HEADER'))).toEqual({ route: 'suppress' });
    expect(routeContextMenu(null)).toEqual({ route: 'suppress' });
  });
});

describe('routing a key', () => {
  it('opens a menu for the Menu key and Shift+F10, and ignores the rest', () => {
    expect(routeContextKey({ key: 'ContextMenu', shiftKey: false }, nodeText)).toEqual({
      route: 'menu',
      target: { kind: 'node', guid: 'abc' },
    });
    expect(routeContextKey({ key: 'F10', shiftKey: true }, treeRow)).toMatchObject({ route: 'menu' });
    expect(routeContextKey({ key: 'F10', shiftKey: false }, nodeText)).toBeNull();
    expect(routeContextKey({ key: 'a', shiftKey: false }, nodeText)).toBeNull();
  });
});
