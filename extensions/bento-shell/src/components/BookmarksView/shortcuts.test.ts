import { describe, expect, it } from 'vitest';

import { clipboardScope, clipboardShortcut, undoShortcut } from './shortcuts';

const element = (tagName: string, type: string | null = null, isContentEditable = false) => ({
  tagName,
  isContentEditable,
  getAttribute: (name: string) => (name === 'type' ? type : null),
});

const key = (key: string, mods: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  key,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
});

describe('the undo keys', () => {
  const list = element('DIV');

  it('undo with Cmd+Z and redo with Shift+Cmd+Z or Ctrl+Y outside text fields', () => {
    expect(undoShortcut(key('z', { meta: true }), list)).toBe('undo');
    expect(undoShortcut(key('Z', { meta: true, shift: true }), list)).toBe('redo');
    expect(undoShortcut(key('z', { ctrl: true }), null)).toBe('undo');
    expect(undoShortcut(key('y', { ctrl: true }), list)).toBe('redo');
  });

  it('stay the text field\'s own undo while one has the focus', () => {
    expect(undoShortcut(key('z', { meta: true }), element('INPUT', 'text'))).toBeNull();
    expect(undoShortcut(key('z', { meta: true }), element('INPUT', null))).toBeNull();
    expect(undoShortcut(key('z', { meta: true, shift: true }), element('TEXTAREA'))).toBeNull();
    expect(undoShortcut(key('z', { meta: true }), element('DIV', null, true))).toBeNull();
    expect(undoShortcut(key('z', { meta: true }), element('INPUT', 'checkbox'))).toBe('undo');
  });

  it('ignore other keys and modifiers', () => {
    expect(undoShortcut(key('z'), list)).toBeNull();
    expect(undoShortcut(key('z', { meta: true, alt: true }), list)).toBeNull();
    expect(undoShortcut(key('y', { meta: true }), list)).toBeNull();
    expect(undoShortcut({ ...key('z', { meta: true }), isComposing: true }, list)).toBeNull();
  });
});

describe('the clipboard keys', () => {
  const list = element('DIV');

  it('cut, copy and paste with Cmd or Ctrl outside text fields', () => {
    expect(clipboardShortcut(key('x', { meta: true }), list)).toBe('cut');
    expect(clipboardShortcut(key('c', { ctrl: true }), list)).toBe('copy');
    expect(clipboardShortcut(key('V', { meta: true }), null)).toBe('paste');
  });

  it('stay the text field\'s own while one has the focus', () => {
    expect(clipboardShortcut(key('c', { meta: true }), element('INPUT', 'search'))).toBeNull();
    expect(clipboardShortcut(key('v', { meta: true }), element('TEXTAREA'))).toBeNull();
    expect(clipboardShortcut(key('x', { meta: true }), element('DIV', null, true))).toBeNull();
  });

  it('ignore a held key, other modifiers and composition', () => {
    expect(clipboardShortcut({ ...key('v', { meta: true }), repeat: true }, list)).toBeNull();
    expect(clipboardShortcut(key('v', { meta: true, shift: true }), list)).toBeNull();
    expect(clipboardShortcut(key('c', { meta: true, alt: true }), list)).toBeNull();
    expect(clipboardShortcut(key('c'), list)).toBeNull();
    expect(clipboardShortcut({ ...key('c', { meta: true }), isComposing: true }, list)).toBeNull();
  });
});

describe('where a clipboard key acts', () => {
  const place = { treeRow: false, inContent: false, onPage: false, textSelected: false };

  it('acts on a tree row and in the content, whatever text is selected', () => {
    expect(clipboardScope({ ...place, treeRow: true, textSelected: true }, 'paste')).toBe('tree');
    expect(clipboardScope({ ...place, inContent: true, textSelected: true }, 'copy')).toBe(
      'content',
    );
  });

  it('leaves the key to the page while text is selected on it, and elsewhere', () => {
    expect(clipboardScope({ ...place, onPage: true }, 'copy')).toBe('content');
    expect(clipboardScope({ ...place, onPage: true, textSelected: true }, 'cut')).toBeNull();
    expect(clipboardScope(place, 'copy')).toBeNull();
  });

  it('pastes only with the focus in the tree or the list, never from the page', () => {
    expect(clipboardScope({ ...place, onPage: true }, 'paste')).toBeNull();
    expect(clipboardScope({ ...place, inContent: true }, 'paste')).toBe('content');
  });
});
