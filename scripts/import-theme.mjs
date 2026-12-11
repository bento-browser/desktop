#!/usr/bin/env node
/* global console, process */
/**
 * Import a static Scale palette into Bento as a workspace theme preset.
 *
 * Usage:
 *   pnpm theme:import <id> <path-to-scale.css> [--name "Display Name"]
 *
 * Scale emits canonical CSS that re-points --brand-* and --neutral-default-*
 * under :root, plus
 * --color-N-fg overrides under various selector forms that assume a
 * themed page root. This script:
 *
 *   1. Reads the Scale CSS.
 *   2. Extracts --brand-60 (used as the picker swatch in BENTO_THEMES).
 *   3. Rewrites top-level :root → [data-bento-theme="<id>"].
 *   4. Collapses Scale's fg-override selectors into compound form
 *      anchored on the <html> element (data-bento-theme +
 *      data-color-mode), dropping the legacy class-based mode siblings.
 *   5. Renames Scale's text colour overrides to their Mux names
 *      (--color-N-fg: var(--color-M) becomes
 *      --muxui-semantic-color-color-N-fg: var(--muxui-semantic-color-color-M)).
 *      Bento declares no short names, and the sync rejects them, so the
 *      importer refuses, writing nothing, when a short name remains elsewhere.
 *   6. Writes extensions/bento-shell/src/theme/presets/<id>.css.
 *   7. Runs scripts/sync-theme-presets.mjs so the generated CSS and metadata
 *      registry include the repo-local theme alongside the public Mux themes.
 *      If the sync rejects the preset, the previous file (or none) is put back.
 *
 * After running, regenerate the chrome stylesheet so the chrome window
 * picks up the new theme too:
 *   pnpm run import   # invokes scripts/generate-chrome-tokens.mjs
 *
 * Idempotent: re-running with the same <id> overwrites the repo-local CSS file
 * and deterministically regenerates index.css and index.ts.
 */

import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { muxForegroundOverrides, shortColourNames } from './theme-colour-names.mjs';
import { rewriteThemeSelectors } from './theme-selector.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const PRESETS_DIR = resolve(REPO_ROOT, 'extensions/bento-shell/src/theme/presets');

function usage(extra) {
  if (extra) console.error('import-theme: ' + extra + '\n');
  console.error('Usage:');
  console.error('  pnpm theme:import <id> <path-to-scale.css> [--name "Display Name"]');
  console.error('');
  console.error('  <id> must be lowercase kebab-case (matches /^[a-z][a-z0-9-]*$/).');
  console.error('  "default" is not importable: Default follows Mux\'s Harbour preset.');
  process.exit(1);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--name') {
      const v = argv[i + 1];
      if (v === undefined) usage(a + ' needs a value');
      flags[a.slice(2)] = v;
      i++;
    } else if (a.startsWith('--')) {
      usage('unknown flag: ' + a);
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

const { positional, flags } = parseArgs(process.argv.slice(2));
if (positional.length !== 2) usage('expected exactly two positional args');

const id = positional[0];
const inputPath = resolve(process.cwd(), positional[1]);

if (!/^[a-z][a-z0-9-]*$/.test(id)) {
  usage('<id> must match /^[a-z][a-z0-9-]*$/ (got: ' + JSON.stringify(id) + ')');
}
if (!existsSync(inputPath)) usage('input file not found: ' + inputPath);
// Default is Harbour under Bento's id (scripts/sync-theme-presets.mjs checks its ladders and
// takes its text colours from Harbour), so a Scale export cannot replace it.
if (id === 'default') {
  usage('Default follows standard-harbour from @muxui/react; see docs/themes.md');
}

const name = flags.name || id.charAt(0).toUpperCase() + id.slice(1);

const raw = readFileSync(inputPath, 'utf-8');

// Extract --brand-60 + --neutral-default-20 as the metadata swatch hexes.
// brand-60 = saturated accent half; neutral-20 = pale surface half. The
// pair shows up in the Edit Workspace picker as a split-diagonal swatch.
const brandMatch = raw.match(/--brand-60\s*:\s*(#[0-9a-fA-F]+)/);
if (!brandMatch) {
  console.error('import-theme: input CSS has no --brand-60 declaration — is this Scale output?');
  process.exit(1);
}
const brand60 = brandMatch[1].toLowerCase();
const neutralMatch = raw.match(/--neutral-default-20\s*:\s*(#[0-9a-fA-F]+)/);
if (!neutralMatch) {
  console.error(
    'import-theme: input CSS has no --neutral-default-20 declaration — is this Scale output?',
  );
  process.exit(1);
}
const css = muxForegroundOverrides(rewriteThemeSelectors(raw, id, { attributeQuote: '"' }));

// The sync rejects a preset that declares or reads a colour name nothing declares (a short name
// outside a text colour override, such as --display-color: var(--neutral-90)); refuse here so
// no preset is left behind that fails every later sync.
// Each name once: line numbers in the converted preset would not match the input.
const shortNames = new Map(shortColourNames(css).map(({ name, mux }) => [name, mux]));
if (shortNames.size > 0) {
  console.error(
    `import-theme: ${inputPath} uses colour names nothing declares outside its text colour ` +
      'overrides; rename them to their Mux names in the input and import again ' +
      '(docs/themes.md). Nothing was written.\n  ' +
      [...shortNames].map(([name, mux]) => `${name} → ${mux}`).join('\n  '),
  );
  process.exit(1);
}

// ─── Write the preset file ─────────────────────────────────────────────
const header =
  '/*\n' +
  ` * ${name} — generated by scripts/import-theme.mjs from static Scale\n` +
  ' * CSS output. Selectors are scoped to [data-bento-theme="' +
  id +
  '"]\n' +
  ' * so the overrides only apply when an active workspace selects this\n' +
  ' * theme. See the converter source for the selector-rewrite logic.\n' +
  ' *\n' +
  ` * Brand base: ${brand60}\n` +
  ' * Source file: ' +
  inputPath +
  '\n' +
  ' *\n' +
  ' * Re-running `pnpm theme:import ' +
  id +
  ' <path>` regenerates this\n' +
  ' * file from the source CSS. Hand edits will be lost on re-import.\n' +
  ' */\n\n';

const outputPath = resolve(PRESETS_DIR, `${id}.css`);
// Read without an existence check first; a missing preset (a new theme) is null.
let previous = null;
try {
  previous = readFileSync(outputPath, 'utf-8');
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}
writeFileSync(outputPath, header + css.trimEnd() + '\n');
console.log('import-theme: wrote', outputPath);

const syncResult = spawnSync(
  process.execPath,
  [resolve(REPO_ROOT, 'scripts/sync-theme-presets.mjs')],
  { stdio: 'inherit' },
);
if (syncResult.status !== 0) {
  // Put the presets back as they were, so the rejected file does not fail every later sync.
  if (previous === null) rmSync(outputPath);
  else writeFileSync(outputPath, previous);
  console.error(
    `import-theme: the sync rejected the preset; ${previous === null ? 'removed' : 'restored'}`,
    outputPath,
  );
  process.exit(syncResult.status ?? 1);
}

console.log('\nDone. Run `pnpm run import` to regenerate the chrome token stylesheet.');
