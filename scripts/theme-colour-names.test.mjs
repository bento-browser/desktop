import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import {
  extractForegroundOverrides,
  formatShortColourNames,
  muxColourName,
  muxForegroundOverrides,
  shortColourNames,
} from './theme-colour-names.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('muxColourName maps colour and neutral names, with and without -default', () => {
  const cases = [
    ['--color-60', '--muxui-semantic-color-color-60'],
    ['--color-60-fg', '--muxui-semantic-color-color-60-fg'],
    ['--neutral-5', '--muxui-semantic-color-neutral-5'],
    ['--neutral-5-fg', '--muxui-semantic-color-neutral-5-fg'],
    ['--neutral-default-5', '--muxui-semantic-color-neutral-default-5'],
    ['--neutral-default-5-fg', '--muxui-semantic-color-neutral-5-fg'],
    ['--muxui-semantic-color-neutral-default-5-fg', '--muxui-semantic-color-neutral-5-fg'],
  ];
  for (const [name, mux] of cases) assert.equal(muxColourName(name), mux, name);
  assert.throws(() => muxColourName('--brand-60'), TypeError);
});

test('muxForegroundOverrides renames text colour overrides and leaves the ladders', () => {
  const css = `[data-bento-theme="sunset"] {
  --brand-60: #d0d0d0;
  --neutral-default-5: #707070;
  --display-color: var(--neutral-default-90);
}
html[data-bento-theme="sunset"]:not([data-color-mode="dark"]) {
  --color-60-fg: var(--color-100);
  --neutral-default-60-fg:var(--neutral-default-5);
  --neutral-70-fg: var(--neutral-5)
}
html[data-bento-theme="sunset"][data-color-mode="dark"] {
  --color-40-fg: color-mix(in srgb, var(--color-5) 50%, var(--brand-100));
  --neutral-default-40-fg: var(--neutral-default-100-fg)
}
[data-bento-theme="sunset"] {
  --neutral-default-12: #606060;
}`;
  assert.equal(
    muxForegroundOverrides(css),
    `[data-bento-theme="sunset"] {
  --brand-60: #d0d0d0;
  --neutral-default-5: #707070;
  --display-color: var(--neutral-default-90);
}
html[data-bento-theme="sunset"]:not([data-color-mode="dark"]) {
  --muxui-semantic-color-color-60-fg: var(--muxui-semantic-color-color-100);
  --muxui-semantic-color-neutral-60-fg:var(--muxui-semantic-color-neutral-default-5);
  --muxui-semantic-color-neutral-70-fg: var(--muxui-semantic-color-neutral-5)
}
html[data-bento-theme="sunset"][data-color-mode="dark"] {
  --muxui-semantic-color-color-40-fg: color-mix(in srgb, var(--muxui-semantic-color-color-5) 50%, var(--brand-100));
  --muxui-semantic-color-neutral-40-fg: var(--muxui-semantic-color-neutral-100-fg)
}
[data-bento-theme="sunset"] {
  --neutral-default-12: #606060;
}`,
  );
});

test('extractForegroundOverrides reads light, dark and :root overrides, ending at the block', () => {
  const css = `:root {
  --brand-60: #d0d0d0;
  --muxui-semantic-color-color-50-fg: var(--muxui-semantic-color-color-100)
}
:where(html:not([data-color-mode="dark"])) .root {
  --muxui-semantic-color-color-60-fg: var(--muxui-semantic-color-color-100);
  --muxui-semantic-color-neutral-60-fg: var(--muxui-semantic-color-neutral-default-5)
}
@media (prefers-color-scheme: dark) {
  :where(html:not([data-color-mode="light"])) .root {
    --muxui-semantic-color-color-30-fg: var(--muxui-semantic-color-color-5);
  }
}
html[data-color-mode="dark"] .root {
  --muxui-semantic-color-color-40-fg: color-mix(in srgb, var(--muxui-semantic-color-color-5) 50%, var(--brand-100))
}
:root {
  --neutral-default-5: #707070;
}`;
  const { root, light, dark } = extractForegroundOverrides(css);
  assert.deepEqual(
    [...root],
    [['--muxui-semantic-color-color-50-fg', 'var(--muxui-semantic-color-color-100)']],
  );
  assert.deepEqual(
    [...light],
    [
      ['--muxui-semantic-color-color-60-fg', 'var(--muxui-semantic-color-color-100)'],
      ['--muxui-semantic-color-neutral-60-fg', 'var(--muxui-semantic-color-neutral-default-5)'],
    ],
  );
  assert.deepEqual(
    [...dark],
    [
      ['--muxui-semantic-color-color-30-fg', 'var(--muxui-semantic-color-color-5)'],
      [
        '--muxui-semantic-color-color-40-fg',
        'color-mix(in srgb, var(--muxui-semantic-color-color-5) 50%, var(--brand-100))',
      ],
    ],
  );
  assert.throws(() => extractForegroundOverrides(':root { --x: 1;'), /unterminated block/);
});

test('extractForegroundOverrides reads the importer-scoped base rule as the base', () => {
  const css = `[data-bento-theme="sunset"] {
  --muxui-semantic-color-color-50-fg: var(--muxui-semantic-color-color-100)
}
html[data-bento-theme="sunset"]:not([data-color-mode="dark"]) {
  --muxui-semantic-color-color-60-fg: var(--muxui-semantic-color-color-5);
}
html[data-bento-theme="sunset"][data-color-mode="dark"] {
  --muxui-semantic-color-color-30-fg: var(--muxui-semantic-color-color-5);
}`;
  const { root, light, dark } = extractForegroundOverrides(css);
  assert.deepEqual(
    [...root],
    [['--muxui-semantic-color-color-50-fg', 'var(--muxui-semantic-color-color-100)']],
  );
  assert.deepEqual([...light.keys()], ['--muxui-semantic-color-color-60-fg']);
  assert.deepEqual([...dark.keys()], ['--muxui-semantic-color-color-30-fg']);
  // A rule merely scoped under the theme is not its base rule.
  const nested = extractForegroundOverrides(
    `[data-bento-theme='sunset'] .x { --muxui-semantic-color-color-50-fg: red; }`,
  );
  assert.equal(nested.root.size, 0);
});

test('shortColourNames lists every hit with its Mux name and skips comments and ladders', () => {
  const css = `/* --color-60 in a comment */
[data-bento-theme='sunset'] {
  --brand-60: #d0d0d0;
  --neutral-default-90: #404040;
  --display-color: var(--neutral-90);
  --muxui-semantic-color-color-50: var(--muxui-semantic-color-neutral-default-5);
  --color-60-fg: var(--color-100);
  --muxui-semantic-color-neutral-default-40-fg: var(--neutral-default-100-fg);
}`;
  const hits = shortColourNames(css);
  assert.deepEqual(hits, [
    { line: 5, name: '--neutral-90', mux: '--muxui-semantic-color-neutral-90' },
    { line: 7, name: '--color-60-fg', mux: '--muxui-semantic-color-color-60-fg' },
    { line: 7, name: '--color-100', mux: '--muxui-semantic-color-color-100' },
    {
      line: 8,
      name: '--muxui-semantic-color-neutral-default-40-fg',
      mux: '--muxui-semantic-color-neutral-40-fg',
    },
    { line: 8, name: '--neutral-default-100-fg', mux: '--muxui-semantic-color-neutral-100-fg' },
  ]);
  assert.deepEqual(formatShortColourNames(hits.slice(0, 1)), [
    'line 5: --neutral-90 → --muxui-semantic-color-neutral-90',
  ]);
  assert.deepEqual(
    shortColourNames(muxForegroundOverrides('a { --color-5-fg: var(--color-5) }')),
    [],
  );
});

// A checkout with the importer, the sync and the shell files they read, so both run with their
// default paths inside the copy. Only node_modules (Mux, Prettier) is linked: the presets and
// theme sheets they write are copies.
function importerCheckout() {
  const directory = mkdtempSync(join(tmpdir(), 'bento-theme-import-'));
  const root = join(directory, 'checkout');
  const shell = join(root, 'extensions/bento-shell');
  mkdirSync(shell, { recursive: true });
  cpSync(resolve(REPO_ROOT, 'scripts'), join(root, 'scripts'), { recursive: true });
  cpSync(resolve(REPO_ROOT, '.prettierrc'), join(root, '.prettierrc'));
  symlinkSync(resolve(REPO_ROOT, 'node_modules'), join(root, 'node_modules'), 'dir');
  for (const file of ['package.json', 'css-blocks.mjs', 'contrast-more.mjs']) {
    cpSync(resolve(REPO_ROOT, 'extensions/bento-shell', file), join(shell, file));
  }
  for (const path of ['src/theme/presets', 'public/themes']) {
    cpSync(resolve(REPO_ROOT, 'extensions/bento-shell', path), join(shell, path), {
      recursive: true,
    });
  }
  const presets = join(shell, 'src/theme/presets');
  const sheets = join(shell, 'public/themes');
  const run = (id, input) =>
    spawnSync(process.execPath, [join(root, 'scripts/import-theme.mjs'), id, input], {
      cwd: root,
      encoding: 'utf8',
    });
  const sync = () =>
    spawnSync(process.execPath, [join(root, 'scripts/sync-theme-presets.mjs')], {
      cwd: root,
      encoding: 'utf8',
    });
  return { directory, presets, sheets, run, sync };
}

const SCALE_EXPORT = `:root {
  --brand-60: #d0d0d0;
  --brand-100: #b0b0b0;
  --color-50-fg: var(--brand-100)
}

:where(html:not([data-color-mode="dark"])) .legacy-theme-root,
.light .legacy-theme-root {
  --color-60-fg: var(--color-100);
  --neutral-default-60-fg: var(--neutral-default-5)
}

html[data-color-mode="dark"] .legacy-theme-root,
.dark .legacy-theme-root {
  --color-40-fg: color-mix(in srgb, var(--color-5) 50%, var(--brand-100));
  --neutral-default-40-fg: var(--neutral-default-100-fg)
}

:root {
  --neutral-default-5: #707070;
  --neutral-default-20: #404040;
  --display-color: var(--neutral-default-20);
}
`;

test('the importer writes a preset the sync accepts, and writes nothing for a rejected input', () => {
  const { directory, presets, sheets, run, sync } = importerCheckout();
  try {
    const input = join(directory, 'sunset.css');
    writeFileSync(input, SCALE_EXPORT);
    const imported = run('sunset', input);
    assert.equal(imported.status, 0, imported.stderr);
    const preset = readFileSync(join(presets, 'sunset.css'), 'utf8');
    assert.deepEqual(shortColourNames(preset), []);
    assert.match(preset, /--neutral-default-5: #707070;/);
    const sheet = readFileSync(join(sheets, 'sunset.css'), 'utf8');
    for (const declaration of [
      '--muxui-semantic-color-color-60-fg: var(--muxui-semantic-color-color-100);',
      '--muxui-semantic-color-neutral-60-fg: var(--muxui-semantic-color-neutral-default-5);',
      '--muxui-semantic-color-neutral-40-fg: var(--muxui-semantic-color-neutral-100-fg);',
    ]) {
      assert.ok(sheet.includes(declaration), declaration);
    }

    // The :root override lands in the theme's base Mux rule (beside the preset's own rule),
    // not in a light or dark one.
    const rules = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
      selector: selector.replace(/\/\*[\s\S]*?\*\//g, '').trim(),
      body,
    }));
    const base = '--muxui-semantic-color-color-50-fg: var(--brand-100);';
    assert.deepEqual(
      rules.filter(({ body }) => body.includes(base)).map(({ selector }) => selector),
      ["[data-bento-theme='sunset']", "[data-muxui-theme='sunset']"],
    );

    const before = readdirSync(presets).sort();
    const rejected = join(directory, 'dusk.css');
    writeFileSync(rejected, SCALE_EXPORT.replace('var(--neutral-default-20)', 'var(--neutral-90)'));
    const refused = run('dusk', rejected);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /--neutral-90 → --muxui-semantic-color-neutral-90/);
    assert.deepEqual(readdirSync(presets).sort(), before);
    assert.equal(existsSync(join(sheets, 'dusk.css')), false);

    // A preset the sync rejects for another reason (here a reserved Mux id) is taken back out.
    const reserved = run('standard-harbour', input);
    assert.notEqual(reserved.status, 0);
    assert.match(reserved.stderr, /conflicts with a canonical Mux theme/);
    assert.deepEqual(readdirSync(presets).sort(), before);

    // The sync names every hit in a hand-written preset with its Mux name.
    writeFileSync(
      join(presets, 'dusk.css'),
      `:root {\n  --brand-60: #d0d0d0;\n  --text-color: var(--neutral-90);\n` +
        `  --muxui-semantic-color-neutral-default-40-fg: var(--color-5);\n}\n`,
    );
    const failed = sync();
    assert.notEqual(failed.status, 0);
    for (const hit of [
      'line 3: --neutral-90 → --muxui-semantic-color-neutral-90',
      'line 4: --muxui-semantic-color-neutral-default-40-fg → --muxui-semantic-color-neutral-40-fg',
      'line 4: --color-5 → --muxui-semantic-color-color-5',
    ]) {
      assert.ok(failed.stderr.includes(hit), failed.stderr);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the sync writes a preset name with quotes and backslashes as an exact string literal', () => {
  const { directory, presets, sync } = importerCheckout();
  try {
    const name = "O'Brien \\ Back\\'slash";
    writeFileSync(
      join(presets, 'quirky.css'),
      `/*\n * ${name} — test theme\n */\n:root {\n  --brand-60: #d0d0d0;\n}\n`,
    );
    const result = sync();
    assert.equal(result.status, 0, result.stderr);
    const registry = readFileSync(join(presets, 'index.ts'), 'utf8');
    const entry = registry.match(/id: 'quirky',\n\s*name: (.+),\n\s*description: (.+),\n/);
    assert.ok(entry, 'registry entry for quirky');
    assert.equal(runInNewContext(entry[1]), name);
    assert.equal(runInNewContext(entry[2]), `${name} workspace theme.`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
