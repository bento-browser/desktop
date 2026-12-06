import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BentoSettings, TabSnapshot, Workspace } from '@shared/protocol';
import { DEFAULT_FIXTURE } from '../../state/__fixtures__/settings';
import { TabRow } from './TabRow';

const state = vi.hoisted(() => ({
  tab: undefined as TabSnapshot | undefined,
  settings: null as BentoSettings | null,
  copies: 0,
  showSpaces: false,
  spaces: [] as Workspace[],
}));
vi.mock('../../bridge/useToolsPort', () => ({ dispatch: vi.fn() }));
vi.mock('../../state/tabs', () => ({ useTab: () => state.tab }));
vi.mock('../../state/tabDuplicates', () => ({
  useTabDuplicateCopies: () => state.copies,
  useShowTabsInOtherSpaces: () => state.showSpaces,
  useTabOtherWorkspaces: () => state.spaces,
}));
vi.mock('../../state/settings', () => ({
  useSettingsStore: (selector: (value: { current: BentoSettings | null }) => unknown) =>
    selector({ current: state.settings }),
}));

const failedUrl = 'https://example.org/';
const blockedIcon = 'chrome://global/skin/icons/blocked.svg';
const favicon = 'https://example.org/favicon.svg';
const render = (active = false) =>
  renderToStaticMarkup(
    <TabRow
      id={1}
      active={active}
      onActivate={() => {}}
      onClose={() => {}}
      onOpenInSidePanel={() => {}}
    />,
  );
const rowTag = (markup: string) => markup.match(/<div[^>]*data-bento-tab-id="1"[^>]*>/)?.[0];
const stateIcon = (markup: string) => markup.match(/<img[^>]*bento-tab-row__state-icon[^>]*>/)?.[0];

beforeEach(() => {
  state.settings = { ...DEFAULT_FIXTURE };
  state.copies = 0;
  state.showSpaces = false;
  state.spaces = [];
  state.tab = {
    id: 1,
    windowId: 1,
    index: 0,
    title: 'Example',
    active: false,
    pinned: false,
    audible: false,
    muted: false,
    url: failedUrl,
    favIconUrl: blockedIcon,
    pageError: 'blocked',
  };
});

describe('tab appearance preferences', () => {
  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])('renders tints %s and custom icons %s independently', (tints, icons) => {
    state.settings = {
      ...DEFAULT_FIXTURE,
      tabStateTintsEnabled: tints,
      customTabStateIconsEnabled: icons,
    };
    const markup = render();
    expect(rowTag(markup)?.includes('data-tab-state="blocked"')).toBe(tints);
    expect(stateIcon(markup)?.includes('data-tab-state="blocked"') ?? false).toBe(icons);
    expect(stateIcon(markup)?.includes('alt="Blocked"') ?? false).toBe(icons);
    expect(markup.includes(`src="${blockedIcon}"`)).toBe(!icons);
  });

  it('uses enabled defaults before settings hydrate and keeps missing rows empty', () => {
    state.settings = null;
    const markup = render();
    expect(rowTag(markup)).toContain('data-tab-state="blocked"');
    expect(stateIcon(markup)).toBeDefined();
    state.tab = undefined;
    expect(render()).toBe('');
  });

  it('keeps real website favicons with both controls On', () => {
    state.tab = { ...state.tab!, pageError: undefined, favIconUrl: favicon };
    const markup = render();
    expect(markup).toContain(`src="${favicon}"`);
    expect(stateIcon(markup)).toBeUndefined();
    expect(rowTag(markup)).not.toContain('data-tab-state');
  });

  it('shows a sleeping tab its own favicon in the discarded style, with no state icon', () => {
    state.tab = { ...state.tab!, pageError: undefined, favIconUrl: favicon, discarded: true };
    const markup = render();
    expect(markup).toContain(`src="${favicon}"`);
    expect(stateIcon(markup)).toBeUndefined();
    expect(rowTag(markup)).toContain('bento-tab-row--discarded');
    expect(rowTag(markup)).not.toContain('data-tab-state');
  });

  it('keeps the favicon of a website that declares a Firefox error icon', () => {
    state.tab = { ...state.tab!, pageError: undefined, favIconUrl: blockedIcon };
    const markup = render();
    expect(markup).toContain(`src="${blockedIcon}"`);
    expect(stateIcon(markup)).toBeUndefined();
    expect(rowTag(markup)).not.toContain('data-tab-state');
  });

  it('shows the state icon from the real tab fields, tinting only failure states', () => {
    const cases = [
      [{ favIconUrl: undefined }, 'default', false],
      [{ discarded: true, favIconUrl: undefined }, 'default', false],
      [{ pageError: 'crashed' }, 'crashed', true],
      [{ pageError: 'crashed', loading: true }, 'crashed', true],
      [{ url: 'about:preferences#privacy', favIconUrl: favicon }, 'internal-settings', true],
      [{ pageError: 'unavailable' }, 'unavailable', true],
      [{ pageError: 'certificate-warning' }, 'certificate-warning', true],
      [{ pageError: 'blocked' }, 'blocked', true],
    ] as const;
    const base = state.tab!;
    for (const [changes, expected, tinted] of cases) {
      state.tab = { ...base, pageError: undefined, ...changes };
      const markup = render();
      expect(stateIcon(markup), expected).toContain(`data-tab-state="${expected}"`);
      expect(stateIcon(markup), expected).toMatch(/src="[^"]*tab-state-[^"]*\.svg/);
      expect(rowTag(markup)?.includes(`data-tab-state="${expected}"`), expected).toBe(tinted);
    }
  });

  it('keeps the Mux progress circle for a loading tab with both controls On', () => {
    state.tab = { ...state.tab!, loading: true };
    const markup = render();
    expect(markup).toContain('bento-tab-row__favicon--loading');
    expect(markup).toContain('aria-label="Loading"');
    expect(markup).toContain('title="Loading — Example"');
    expect(stateIcon(markup)).toBeUndefined();
    expect(rowTag(markup)).not.toContain('data-tab-state');
    expect(markup).not.toContain('<img');
  });

  it('retains native loading, discarded styling, and titles with custom icons Off', () => {
    state.settings = { ...DEFAULT_FIXTURE, customTabStateIconsEnabled: false };
    state.tab = {
      ...state.tab!,
      url: failedUrl,
      favIconUrl: favicon,
      loading: true,
      discarded: true,
    };
    const loading = render();
    expect(loading).toContain('bento-tab-row__favicon--loading');
    expect(loading).toContain('aria-label="Loading"');
    expect(loading).toContain('title="Loading — Example"');
    expect(loading).toContain('bento-tab-row--discarded');
    expect(loading).not.toContain(`src="${favicon}"`);
    state.tab.loading = false;
    const sleeping = render();
    expect(sleeping).toContain(`src="${favicon}"`);
    expect(sleeping).toContain('title="Sleeping — Example"');
    expect(sleeping).toContain('bento-tab-row--discarded');
    state.tab.favIconUrl = undefined;
    expect(render()).toContain('bento-tab-row__favicon--placeholder');
  });
});

describe('duplicate marks', () => {
  const space = (id: string, name: string): Workspace => ({ id, name, createdAt: 0 });
  const trailing = (markup: string) =>
    markup.match(/<span class="bento-tab-row__trailing".*$/)?.[0];
  const marks = (markup: string) =>
    [...markup.matchAll(/aria-label="(Also open in [^"]+)"/g)].map((match) => match[1]);

  it('shows nothing at the right edge of a tab with no copies', () => {
    state.spaces = [space('w-work', 'Work')];
    expect(trailing(render())).toBeUndefined();
  });

  it('shows the copy count, on the active row too', () => {
    state.copies = 3;
    for (const active of [false, true]) {
      const markup = trailing(render(active));
      expect(markup).toContain('>3</span>');
      expect(markup).toContain('3 copies open in this space');
    }
  });

  it('shows other-space marks only with the setting on, at most two then +N', () => {
    state.copies = 2;
    state.spaces = ['Work', 'Personal', 'Research', 'Travel'].map((name) =>
      space(`w-${name}`, name),
    );
    expect(marks(render())).toEqual([]);
    state.showSpaces = true;
    const markup = render();
    expect(marks(markup)).toEqual(['Also open in Work', 'Also open in Personal']);
    expect(markup).toContain('>+2</span>');
    expect(markup).toContain('Also open in Research, Travel');
    expect(markup).toContain('>2</span>');
  });

  it('titles the marks as one group naming every space, not each mark', () => {
    state.showSpaces = true;
    state.spaces = ['Work', 'Personal', 'Research'].map((name) => space(`w-${name}`, name));
    const markup = trailing(render())!;
    expect(markup).toContain(
      '<span class="bento-tab-row__spaces" title="Also open in Work, Personal, Research">',
    );
    const group = markup.slice(0, markup.indexOf('bento-tab-row__count'));
    expect(group.match(/title="/g)).toHaveLength(1);
  });

  it('leaves the count to the row and keeps drags only off the marks', () => {
    state.copies = 2;
    state.showSpaces = true;
    state.spaces = [space('w-work', 'Work')];
    const markup = trailing(render(true))!;
    expect(markup).toMatch(/^<span class="bento-tab-row__trailing">/);
    expect(markup).toMatch(/<span class="bento-tab-row__space"[^>]*draggable="false"/);
    expect(markup).toMatch(/<span class="bento-tab-row__count">/);
  });

  it('keeps an empty count slot on a row with marks and no copies', () => {
    state.showSpaces = true;
    state.spaces = [space('w-work', 'Work')];
    const markup = trailing(render());
    expect(marks(markup!)).toEqual(['Also open in Work']);
    expect(markup).toContain('<span class="bento-tab-row__count"></span>');
  });
});
