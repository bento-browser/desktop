import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRowHighlight } from './useRowHighlight';

// One ref per test, and the effects recorded, so a test can run the `rearmOn` effect by hand.
const react = vi.hoisted(() => ({
  ref: { current: undefined as unknown },
  effects: [] as (() => void)[],
}));
vi.mock('react', () => ({
  useRef: () => react.ref,
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => {
    react.effects.push(effect);
  },
}));

/** Delivers only subscribed attributes, like the browser's MutationObserver. */
class ObservedAttributes {
  static instances: ObservedAttributes[] = [];
  private filter: string[] = [];
  disconnected = false;
  constructor(private callback: () => void) {
    ObservedAttributes.instances.push(this);
  }
  observe(_target: unknown, options: MutationObserverInit) {
    this.filter = options.attributeFilter ?? [];
  }
  deliver(name: string) {
    if (!this.disconnected && this.filter.includes(name)) this.callback();
  }
  disconnect() {
    this.disconnected = true;
  }
}

function measuredList() {
  const attributes = new Map<string, string>();
  const properties = new Map<string, string>();
  const rows = [
    {
      attributes: new Map([['role', 'option']]),
      offsetLeft: 8,
      offsetTop: 12,
      offsetWidth: 280,
      offsetHeight: 32,
    },
    {
      attributes: new Map([['role', 'option']]),
      offsetLeft: 8,
      offsetTop: 44,
      offsetWidth: 280,
      offsetHeight: 64,
    },
  ];
  const list = {
    ownerDocument: new EventTarget(),
    offsetHeight: 120,
    style: { setProperty: (name: string, value: string) => properties.set(name, value) },
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    // The hook uses compound attribute selectors; this fixture models presence and equality.
    querySelector: (selector: string) => {
      const row = rows.find((row) =>
        [...selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(
          ([, name, value]) =>
            row.attributes.has(name!) &&
            (value === undefined || row.attributes.get(name!) === value),
        ),
      );
      return row ? { ...row, offsetParent: list } : null;
    },
  };
  return {
    list: list as unknown as HTMLElement,
    rows: rows.map((row) => ({ ...row, offsetParent: list })),
    attributes,
    properties,
  };
}

beforeEach(() => {
  react.ref.current = undefined;
  react.effects = [];
  ObservedAttributes.instances = [];
  vi.stubGlobal('MutationObserver', ObservedAttributes);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

describe('useRowHighlight', () => {
  it('follows RC4 focus mutations and measures the next row, including its different height', () => {
    const fixture = measuredList();
    const ref = useRowHighlight();
    ref(fixture.list);
    expect(fixture.attributes.has('data-highlight')).toBe(false);
    fixture.rows[0]!.attributes.set('data-muxui-state-focused', '');
    ObservedAttributes.instances[0]!.deliver('data-muxui-state-focused');
    expect(fixture.properties.get('--bento-row-highlight-y')).toBe('12px');
    expect(fixture.attributes.has('data-highlight')).toBe(true);
    fixture.rows[0]!.attributes.delete('data-muxui-state-focused');
    fixture.rows[1]!.attributes.set('data-muxui-state-focused', '');
    ObservedAttributes.instances[0]!.deliver('data-muxui-state-focused');
    expect(Object.fromEntries(fixture.properties)).toEqual({
      '--bento-row-highlight-x': '8px',
      '--bento-row-highlight-y': '44px',
      '--bento-row-highlight-width': '280px',
      '--bento-row-highlight-height': '64px',
    });
    expect(fixture.attributes.has('data-highlight-motion')).toBe(true);
    fixture.rows[1]!.attributes.delete('data-muxui-state-focused');
    ObservedAttributes.instances[0]!.deliver('data-muxui-state-focused');
    expect(fixture.attributes.has('data-highlight')).toBe(false);
    ref(null);
    expect(ObservedAttributes.instances[0]!.disconnected).toBe(true);
  });

  it('tracks the number editor current row after Mux renames its supplied state attribute', () => {
    const fixture = measuredList();
    const ref = useRowHighlight('[role="option"][data-muxui-state-current]');
    ref(fixture.list);
    fixture.rows[1]!.attributes.set('data-muxui-state-current', '');
    ObservedAttributes.instances[0]!.deliver('data-muxui-state-current');
    expect(fixture.properties.get('--bento-row-highlight-y')).toBe('44px');
    expect(fixture.properties.get('--bento-row-highlight-height')).toBe('64px');
    ref(null);
  });
});

/** Stands in for the DOM's PointerEvent, whose `isTrusted` a test cannot set. */
class FakePointerEvent {
  stopped = false;
  constructor(
    readonly type: string,
    init: { clientX?: number; clientY?: number; target?: unknown; isTrusted?: boolean } = {},
  ) {
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.target = init.target ?? null;
    this.isTrusted = init.isTrusted ?? false;
  }
  readonly clientX: number;
  readonly clientY: number;
  readonly target: unknown;
  readonly relatedTarget = null;
  readonly isTrusted: boolean;
  readonly pointerType = 'mouse';
  stopPropagation() {
    this.stopped = true;
  }
}

class FakeNode {}

/** A document that runs its capturing listeners in order, and a list holding one row. */
function hoverFixture() {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const doc = {
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    removeEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((candidate) => candidate !== listener),
      ),
    dispatchEvent: (event: FakePointerEvent) => {
      for (const listener of listeners.get(event.type) ?? []) listener(event);
      return true;
    },
    elementFromPoint: () => null,
  };
  const row = new FakeNode();
  const list = {
    ownerDocument: doc,
    offsetHeight: 0,
    style: { setProperty() {} },
    setAttribute() {},
    removeAttribute() {},
    querySelector: () => null,
    contains: (node: unknown) => node === row,
  };
  /** A real event at (x, y); a `pointerover` lands on the row. Returns whether it was stopped. */
  const real = (type: string, x: number, y: number) => {
    const event = new FakePointerEvent(type, {
      clientX: x,
      clientY: y,
      isTrusted: true,
      target: type === 'pointerover' ? row : null,
    });
    doc.dispatchEvent(event);
    return event.stopped;
  };
  return { list: list as unknown as HTMLElement, real };
}

describe('the hover gate', () => {
  beforeEach(() => {
    vi.stubGlobal('PointerEvent', FakePointerEvent);
    vi.stubGlobal('Node', FakeNode);
  });

  it('closes again on a rearm, so a resting pointer cannot hover the row a closed menu uncovers', () => {
    const fixture = hoverFixture();
    const ref = useRowHighlight(undefined, 'menu open');
    ref(fixture.list);
    // A real move (over the open actions menu) opens the document-wide gate.
    fixture.real('pointermove', 10, 10);
    expect(fixture.real('pointerover', 10, 10)).toBe(false);
    // The menu closes: the rearm key changes and the effect runs.
    react.effects.at(-1)!();
    // The row under the resting pointer is reported without movement: React must not see it.
    expect(fixture.real('pointerover', 10, 10)).toBe(true);
    // The first real move reopens the gate.
    fixture.real('pointermove', 12, 10);
    expect(fixture.real('pointerover', 12, 10)).toBe(false);
    ref(null);
  });
});

describe('RowHighlight.css', () => {
  it('anchors the slab at the physical left edge, where the hook measures from', () => {
    // useRowHighlight writes physical offsets (offsetLeft), so a logical inline-start anchor
    // would put the slab at the right edge in RTL, shifted by the row's offset.
    const css = readFileSync(new URL('./RowHighlight.css', import.meta.url), 'utf8');
    const slab = /\.bento-row-highlight::before\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(slab).toMatch(/\bleft:\s*0\b/);
    expect(slab).not.toMatch(/inset-inline-start/);
    expect(slab).toMatch(/translate\(var\(--bento-row-highlight-x/);
  });
});
