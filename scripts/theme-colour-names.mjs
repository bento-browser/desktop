// Colour names in repo-local theme presets (extensions/bento-shell/src/theme/presets/<id>.css),
// shared by scripts/import-theme.mjs, which writes a preset, and scripts/sync-theme-presets.mjs,
// which reads one, so the importer refuses exactly what the sync would.

import { findClosingBrace } from '../extensions/bento-shell/css-blocks.mjs';

// Names nothing declares, so a declaration or read of one is dead: the short names the removed
// alias bridge translated (--color-N, --neutral-N and the -fg forms, including
// --neutral-default-N-fg), and --muxui-semantic-color-neutral-default-N-fg, which Mux does not
// declare (its neutral text colours are --muxui-semantic-color-neutral-N-fg).
const SHORT_COLOUR_NAME = String.raw`(?<![\w-])(?:--(?:color|neutral(?:-default)?)-\d+-fg|--(?:color|neutral)-\d+|--muxui-semantic-color-neutral-default-\d+-fg)(?![\w-])`;

// A Scale short name, with or without -default and -fg. --neutral-default-N without -fg is
// a ladder and keeps its name in a declaration; only values map it.
const SCALE_NAME = /^--(color|neutral)(-default)?-(\d+)(-fg)?$/;

const blankComments = (css) =>
  css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));

/**
 * The Mux name for a Scale short colour name or for --muxui-semantic-color-neutral-default-N-fg.
 * Text colours drop -default (--neutral-default-N-fg → --muxui-semantic-color-neutral-N-fg);
 * other names keep it.
 */
export function muxColourName(name) {
  const muxDefaultFg = name.match(/^--muxui-semantic-color-neutral-default-(\d+)-fg$/);
  if (muxDefaultFg) return `--muxui-semantic-color-neutral-${muxDefaultFg[1]}-fg`;
  const match = name.match(SCALE_NAME);
  if (!match) throw new TypeError(`not a short colour name: ${name}`);
  const [, family, isDefault = '', shade, fg = ''] = match;
  return `--muxui-semantic-color-${family}${fg ? '' : isDefault}-${shade}${fg}`;
}

/** Every short colour name the CSS declares or reads outside comments, in source order. */
export function shortColourNames(css) {
  const lines = blankComments(css).split('\n');
  return lines.flatMap((text, index) =>
    [...text.matchAll(new RegExp(SHORT_COLOUR_NAME, 'g'))].map(([name]) => ({
      line: index + 1,
      name,
      mux: muxColourName(name),
    })),
  );
}

/** One line per short colour name: where it is and the Mux name to use instead. */
export function formatShortColourNames(hits) {
  return hits.map(({ line, name, mux }) => `line ${line}: ${name} → ${mux}`);
}

/**
 * Rename a Scale export's text colour overrides to their Mux names, in the declared name and in
 * the value (--color-N-fg: var(--color-M) → --muxui-semantic-color-color-N-fg:
 * var(--muxui-semantic-color-color-M)). The --brand-N and --neutral-default-N ladder
 * declarations keep Scale's names, which the sync reads to build the theme's Mux projection.
 * A value ends at ';' or at the end of its block, so a last declaration without ';' stays
 * inside its rule.
 */
export function muxForegroundOverrides(css) {
  return css.replace(
    /(?<![\w-])(--(?:color|neutral)(?:-default)?-\d+-fg)(\s*:\s*)([^;{}]+)/g,
    (_, name, colon, value) =>
      `${muxColourName(name)}${colon}${value.replace(
        /(?<![\w-])--(?:color|neutral)(?:-default)?-\d+(?:-fg)?(?![\w-])/g,
        muxColourName,
      )}`,
  );
}

/** Rules with their enclosing at-rule preludes. Throws on an unterminated block. */
function scanCssRules(css, atRules = [], rules = []) {
  let cursor = 0;
  while (cursor < css.length) {
    const openIndex = css.indexOf('{', cursor);
    if (openIndex < 0) break;
    const closeIndex = findClosingBrace(css, openIndex);
    if (closeIndex < 0) throw new Error('Bento preset CSS has an unterminated block');
    const prelude = css
      .slice(cursor, openIndex)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();
    const body = css.slice(openIndex + 1, closeIndex);
    if (prelude.startsWith('@')) {
      scanCssRules(body, [...atRules, prelude], rules);
    } else if (prelude) {
      rules.push({ atRules, selector: prelude, body });
    }
    cursor = closeIndex + 1;
  }
  return rules;
}

// A text colour override under its Mux name. The body is one rule's declarations, so a value
// ends at ';' or at the end of the body.
const FOREGROUND_OVERRIDE =
  /(?<![\w-])(--muxui-semantic-color-(?:color|neutral)-\d+-fg)\s*:\s*([^;{}]+)/g;

// The theme's base rule as the importer writes it: Scale's :root rewritten to the theme's scope.
const BASE_THEME_SELECTOR = /^\[data-bento-theme\s*=\s*(['"])[a-z][a-z0-9-]*\1\]$/;

/**
 * A custom theme's text colour overrides by mode: 'light' and 'dark' from the mode selectors and
 * media queries, 'root' from a :root or plain [data-bento-theme="<id>"] rule (the theme's base
 * rule). Later declarations win.
 * Throws on an unterminated block.
 */
export function extractForegroundOverrides(css) {
  const overrides = {
    root: new Map(),
    light: new Map(),
    dark: new Map(),
  };
  for (const { atRules, selector, body } of scanCssRules(css)) {
    const context = `${atRules.join(' ')} ${selector}`;
    const notDark = /not\(\s*\[data-color-mode\s*=\s*['"]dark['"]\s*\]\s*\)/.test(context);
    const notLight = /not\(\s*\[data-color-mode\s*=\s*['"]light['"]\s*\]\s*\)/.test(context);
    const explicitContext = context.replace(
      /not\(\s*\[data-color-mode\s*=\s*['"][^)]*\]\s*\)/g,
      '',
    );
    const mode =
      /prefers-color-scheme:\s*dark/.test(explicitContext) ||
      /data-color-mode\s*=\s*['"]dark['"]|\.dark(?:\s|\.|#|$)/.test(explicitContext) ||
      notLight
        ? 'dark'
        : /data-color-mode\s*=\s*['"]light['"]|\.light(?:\s|\.|#|$)/.test(explicitContext) ||
            notDark
          ? 'light'
          : selector.includes(':root') || BASE_THEME_SELECTOR.test(selector)
            ? 'root'
            : null;
    if (!mode) continue;
    for (const match of body.matchAll(FOREGROUND_OVERRIDE)) {
      overrides[mode].set(match[1], match[2].trim());
    }
  }
  return overrides;
}
