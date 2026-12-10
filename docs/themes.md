# Workspace themes

Bento workspaces can each pick a theme — a swap of the `--brand-*` and
`--neutral-default-*` ladders and the `--muxui-semantic-color-*-fg` text colours that re-skins
the entire UI (sidebar, overlays, and Firefox chrome) when that
workspace is active. Bento consumes the curated Standard and Monochromatic
collections from `@muxui/react/themes`; repo-local CSS remains available for the
Bento Default palette and custom developer themes. Users pick a theme in the
Edit Workspace dialog or all-workspaces palette.

This doc covers the developer workflow: generating a theme, importing
it, what the import produces, where it lands at runtime, and how to
troubleshoot.

## Mental model

- The eight **Standard** and seven **Monochromatic** shipped themes are sourced
  from the public `@muxui/react/themes` metadata and `themes-apca.css` export
  (the `themes.css` presets with text colours chosen by APCA).
- `scripts/sync-theme-presets.mjs` rewrites the package selectors to Bento's
  `[data-bento-theme="<id>"]` contract and generates
  `theme/presets/index.css` plus `index.ts`.
- A repo-local **Bento/custom theme** is a CSS file at
  `extensions/bento-shell/src/theme/presets/<id>.css`. `default.css` supplies
  Bento's Default option.
- A **workspace** stores a `themeId` string (`extensions/_shared/protocol.ts`).
  Undefined means "use the Default theme" (`default`).
- The **Default theme** is Mux's Standard Harbour preset under Bento's own id.
  `extensions/bento-shell/src/theme/presets/default.css` declares only Harbour's
  brand and neutral ladders. The sync fails when any declaration there, under any
  selector, is not a Harbour ladder shade with Harbour's value in
  `themes-apca.css` (`scripts/default-theme.mjs`), and copies Harbour's APCA text colours (the
  `--muxui-semantic-color-*-fg` endpoint choices, which every other foreground role
  aliases) into Default's generated light and dark rules, so Default cannot drift
  from Harbour. Default's light and dark rules follow the scope's
  `data-muxui-color-scheme` (shell) or `data-color-mode` (chrome) attribute like every
  other theme; no Default rule reads `prefers-color-scheme`.
- `useWorkspaceTheme()` mirrors the active workspace's `themeId` onto
  `<html data-bento-theme="…">` in every shell document. The sidebar
  also sends it to the Firefox chrome window in the `BENTO_PANELS`
  payload; `bento-shell-mount.js` picks it up and copies it to the
  chrome `<window>` root.
- Each theme except Default is its own stylesheet, so a document loads only the
  theme it shows. `pnpm run theme:sync` writes `theme/presets/index.css` (Default
  and its Mux token projection, imported by every entry) and
  `extensions/bento-shell/public/themes/<id>.css` (one sheet per other theme,
  tracked). `theme/themeSheets.ts` attaches the sheet as a `<link>`; for a new
  window, `public/boot.js` requests the last applied theme's sheet before React
  mounts (localStorage `workspace-theme`) and `themeSheets.ts` adopts that link.
  `pnpm run import` writes the chrome equivalents: `bento-chrome-tokens.css`
  (shared tokens and Default) and `bento-chrome-themes/<id>.css`.

Switching themes attaches the new theme's sheet, then updates the shared scope's
theme, mode, and contrast attributes once it has loaded; the old sheet is removed
after that. No runtime CSS generation or `<style>` element churn is needed. If a
sheet cannot load, the document stays on Default.

## Generating a custom Bento theme with a static Scale export

The converter accepts a static Scale-compatible CSS export. Keep that source
file outside the repository and pass its path to the importer.

1. In the Scale UI, pick a brand colour (the `--brand-60` base shade).
   Scale auto-derives the 11-stop brand palette.

2. Switch Scale's mode to "neutral" and pick a neutral hue. Scale
   derives the 27-stop `--neutral-default-*` palette (with the
   intermediate 12/14/16/18/22/24/26/28/82/84/86/88/92/94/96/98 stops
   that bento-tokens consumers expect).

3. Click **Copy CSS** in Scale to copy the combined output. Paste it
   into a file you control, e.g. `~/Desktop/sunset.css`.

The CSS shape is roughly:

```css
:root {
  --brand-5:  …;
  …
  --brand-100: …;
}

:where(html:not([data-color-mode="dark"])) .legacy-theme-root,
.light .legacy-theme-root {
  --color-60-fg: var(--color-100);
  …
}

@media (prefers-color-scheme: dark) {
  :where(html:not([data-color-mode="light"])) .legacy-theme-root {
    --color-60-fg: var(--color-5);
    …
  }
}

html[data-color-mode="dark"] .legacy-theme-root,
.dark .legacy-theme-root {
  --color-30-fg: var(--color-5);
  …
}

:root {
  --neutral-default-5:  …;
  …
  --neutral-default-100: …;
  --display-color: var(--neutral-default-90);
  --text-color:    var(--neutral-default-90);
  --mono-color:    var(--neutral-default-90);
}
```

Scale names text colours with short names (`--color-N-fg`, `--color-N`) that Bento
no longer declares; the importer renames them to their Mux names (below).

## Importing a theme

From the bento-browser repo root:

```sh
pnpm theme:import <id> <path-to-scale.css> [--name "Display Name"]
```

Example:

```sh
pnpm theme:import sunset ~/Desktop/sunset.css \
  --name "Sunset"
```

`<id>` must be lowercase kebab-case (`/^[a-z][a-z0-9-]*$/`). `default` is
refused: Default follows Harbour (see below). Package ids and their legacy
monochromatic aliases are reserved and cannot be shadowed by a repo-local theme.

The script ([scripts/import-theme.mjs](../scripts/import-theme.mjs))
does two things:

1. **Writes** `extensions/bento-shell/src/theme/presets/<id>.css`,
   rewriting Scale's selectors so the overrides are scoped:
   - `:root { … }` → `[data-bento-theme="<id>"] { … }`
   - Light fg overrides → `html[data-bento-theme="<id>"]:not([data-color-mode="dark"])`
   - Dark fg overrides → `html[data-bento-theme="<id>"][data-color-mode="dark"]`
   - `@media (prefers-color-scheme: dark)` inner selector → similar compound form
   - Legacy class-based mode siblings are dropped
     (Bento uses `data-color-mode`, not those class names)
   - Text colour overrides take their Mux names: `--color-N-fg: var(--color-M)`
     becomes `--muxui-semantic-color-color-N-fg: var(--muxui-semantic-color-color-M)`,
     and `--neutral-N-fg` and `--neutral-default-N-fg` become
     `--muxui-semantic-color-neutral-N-fg`. The `--brand-N` and
     `--neutral-default-N` ladders keep Scale's names.
   - If a short colour name remains outside a text colour override (for example
     `--display-color: var(--neutral-90)`), the importer lists each one with its
     Mux name and writes nothing. Rename them in the input and import again.

2. **Runs** `scripts/sync-theme-presets.mjs`, which discovers the new sibling
   CSS file and regenerates `index.css` and `index.ts` alongside the installed
   `@muxui/react/themes` collections. `brand60` and `neutral20` are parsed for the
   split picker swatch. If the sync rejects the preset, the importer puts the
   previous `<id>.css` back, or removes it when there was none.

Re-running with the same `<id>` overwrites the `.css` file and deterministically
regenerates both generated artifacts.

After importing:

```sh
pnpm run import   # regenerate the chrome token sheets with the new theme
```

The importer's sync step wrote the shell sheet
(`public/themes/<id>.css`). `import` rebuilds the chrome stylesheets
(`bento-chrome-tokens.css` and `bento-chrome-themes/<id>.css`) so the new theme
reaches the Firefox chrome window too — required if you want the URL bar /
tabstrip / titlebar to re-skin alongside the shell.

### Updating the Default theme

Default is not imported. It follows the Standard Harbour preset of the pinned
`@muxui/react`:

- Text colours need no edit. `pnpm run theme:sync` copies Harbour's text colours
  from `themes-apca.css` into Default's rules on every run, and rejects a
  `default.css` that declares anything but Harbour's ladder shades, under any
  selector or at-rule (a text colour, a role, an alias or a plain property).
- When a Mux upgrade retunes Harbour's palettes, `pnpm run theme:sync` fails and
  names each `--brand-N` or `--neutral-default-N` shade whose value differs.
  Copy Harbour's values (its `--muxui-reference-color-brand-N` and
  `--muxui-reference-color-neutral-N` in `themes-apca.css`) into `default.css`,
  then run `pnpm run theme:sync` and `node scripts/generate-chrome-tokens.mjs`.

Workspaces with `themeId` unset, cleared, or explicitly set to `default` use this
theme.

## Picking a theme inside Bento

1. Open the workspace switcher (sidebar trigger).
2. Click **Edit `<workspace>`**.
3. The Edit Workspace dialog shows a **Theme** picker grouped into **Bento**,
   **Standard**, and **Monochromatic** sections. Search matches collection,
   theme name, id, and package description. Each tile shows a circular split swatch:
   the brand colour (`--brand-60`) and pale surface neutral
   (`--neutral-default-20`) read as a mini preview of the themed UI. Save.

Saving persists the change to `bento.workspaces` storage and the active shell +
chrome re-skin atomically.

Each workspace's row in the switcher menu shows that workspace's
theme via the avatar tint, so you can identify workspaces at a glance.

### Auto-rotated themes on new workspaces

Clicking **+ New workspace** in the switcher menu auto-assigns a theme
from a rotation list ([`THEME_ROTATION`](../extensions/bento-shell/src/workspace-layers/SwitcherLayer.tsx)).
The rotation picks the first non-default theme that isn't already in
use, then round-robins once every theme has been claimed at least
once. The first workspace at fresh-profile boot ("Personal") keeps the
Default theme — only workspaces created from the menu rotate.

All shipped package themes participate in the rotation. A custom theme imported
via `pnpm theme:import` joins automatically because the rotation reads from
`BENTO_THEMES` minus Default.

Existing workspaces created before this rotation was in place keep
whatever `themeId` they were saved with (typically undefined → Default
appearance). Edit them via the Edit Workspace dialog if you want them
visually distinct without recreating.

## Hand-authoring a theme (without the script)

If you need finer control than Scale offers (e.g. matching an
existing brand exactly), you can author a repo-local preset by hand. Use
[default.css](../extensions/bento-shell/src/theme/presets/default.css) as the
local template; shipped Standard and Monochromatic CSS remains owned by
`@muxui/react/themes`.

Minimum required structure:

```css
[data-bento-theme='<id>'] {
  --brand-5:   …;
  --brand-10:  …;
  …
  --brand-100: …;
}
```

That alone re-skins the accent (`--bento-workspace-accent`, which
derives from `--muxui-semantic-color-color-60`, which the theme's generated Mux
projection points at `--brand-60`).

Add the neutral palette for a full UI re-skin:

```css
[data-bento-theme='<id>'] {
  --neutral-default: var(--neutral-default-60);
  --neutral-default-5: …;
  --neutral-default-10: …;
  --neutral-default-12: …;
  /* full 27-stop ladder, see the generated presets/index.css */
  --neutral-default-100: …;
}
```

A custom theme's text colours are not chosen by APCA. Bento does not compute
contrast: without overrides, each `--muxui-semantic-color-color-N-fg` and
`--muxui-semantic-color-neutral-N-fg` takes the fixed endpoint that the public Mux
`styles.css` base theme maps to that shade, resolved against your ladder. Add text
colour overrides, under their Mux names, if your brand-60 doesn't pass contrast with
that default `--muxui-semantic-color-color-60-fg`:

```css
html[data-bento-theme='<id>']:not([data-color-mode='dark']) {
  --muxui-semantic-color-color-60-fg: var(--muxui-semantic-color-color-100);
  --muxui-semantic-color-color-70-fg: var(--muxui-semantic-color-color-100);
}

html[data-bento-theme='<id>'][data-color-mode='dark'] {
  --muxui-semantic-color-color-30-fg: var(--muxui-semantic-color-color-5);
  --muxui-semantic-color-color-40-fg: var(--muxui-semantic-color-color-5);
  --muxui-semantic-color-color-50-fg: var(--muxui-semantic-color-color-5);
}

@media (prefers-color-scheme: dark) {
  html[data-bento-theme='<id>']:not([data-color-mode='light']) {
    /* Mirror the explicit-dark block here so the theme still reacts
       to the OS preference when the user hasn't pinned light mode. */
    --muxui-semantic-color-color-30-fg: var(--muxui-semantic-color-color-5);
    --muxui-semantic-color-color-40-fg: var(--muxui-semantic-color-color-5);
    --muxui-semantic-color-color-50-fg: var(--muxui-semantic-color-color-5);
  }
}
```

The sync copies each override into the theme's generated light, dark or base Mux
rule (by the selector it sits under; an override in a `:root` rule, which the
importer writes as `[data-bento-theme="<id>"]`, goes into the base rule), after the
base value it replaces. The light and dark rules redeclare every color and neutral
`-fg`, so a base override shows only where neither applies: put an override meant
for a mode in that mode's rule. A value ends at `;` or at the end
of its rule. The sync fails on a file that declares or reads a short colour name
(`--color-N`, `--neutral-N`, or a `-fg` form such as `--color-N-fg` or
`--neutral-default-N-fg`) or `--muxui-semantic-color-neutral-default-N-fg`, and
lists each hit with its line and the Mux name to use (for example
`--neutral-90 → --muxui-semantic-color-neutral-90`): Bento and Mux declare none of
them, so the rule would do nothing.

Run `pnpm run theme:sync` to regenerate `index.css`, `index.ts` and the theme's
sheet in `public/themes/`, then `pnpm run import` to regenerate the chrome
stylesheets.

## Token surface

A theme can override:

| Token family          | Stops                                                                                                      | Effect                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `--brand-N`           | 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100                                                                 | Accent palette. The generated projection points Mux's color-N at `--brand-N`, so this also retunes the accent. |
| `--neutral-default-N` | 5, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 40, 50, 60, 70, 80, 82, 84, 86, 88, 90, 92, 94, 96, 98, 100 | Neutral palette. Drives sidebar bg, text colour, dividers, etc.                                           |
| `--muxui-semantic-color-color-N-fg`, `--muxui-semantic-color-neutral-N-fg` | per-stop; light, dark or base | Foreground contrast pairs against brand and neutral backgrounds. The sync copies them into the theme's light, dark or base Mux rule. |
| `--display-color`     | single                                                                                                     | Declared by theme sheets for completeness; nothing in Bento or Mux reads it today.                        |
| `--text-color`        | single                                                                                                     | Firefox's body text token, not a theme token. Chrome sets it from Mux's text colour role (`FIREFOX_TOKEN_OVERRIDES`, `bento-chrome-theme.css`) and the shell does not read it; Scale emits it. |
| `--mono-color`        | single                                                                                                     | Declared by theme sheets for completeness; nothing in Bento or Mux reads it today.                        |

A theme does **not** need to override every token in a family — Scale
emits the full ladder, but a hand-authored theme can supply only the
slots it wants to change and let the others fall back to Mux UI
defaults via inheritance.

## How it works (under the hood)

For maintainers — skip this if you're just adding themes.

### Shell side

- Every shell entry imports `theme/muxui.css`, followed by Bento tokens,
  `theme/presets/index.css`, and the local font boundary. The generated preset
  file contains public Mux compatibility projections plus repo-local presets,
  so every scoped rule ships in every shell bundle.
- `useWorkspaceTheme()` ([theme/useWorkspaceTheme.ts](../extensions/bento-shell/src/theme/useWorkspaceTheme.ts))
  subscribes to the active workspace via the existing Zustand store
  and calls `document.documentElement.setAttribute('data-bento-theme',
themeId ?? 'default')`. Flipping that attribute swaps which scoped
  rules apply across the document.
- The hook writes no `document.title` sentinel of its own: the sidebar
  sends the active theme to chrome in the `BENTO_PANELS` payload (title IPC
  is last-write-wins, so a separate theme write could clobber a panel sync).
- The workspace switcher menu avatars set `data-bento-theme` on each
  avatar element so even non-active workspaces' rows show their own
  theme colour (otherwise CSS inheritance bleeds the active theme
  down into every avatar).

### Chrome side

- [scripts/generate-chrome-tokens.mjs](../scripts/generate-chrome-tokens.mjs)
  reads generated `presets/index.css` into the chrome-side
  `bento-chrome-tokens.css`, and each `public/themes/<id>.css` sheet into
  `bento-chrome-themes/<id>.css`. The existing
  `rewriteHtmlToRoot` regex converts bare `html` selectors to `:root`
  so the chrome `<window>` element matches.
- [bento-shell-mount.js](../src/browser/base/content/bento-shell-mount.js)
  injects the base stylesheet at boot, then polls the shell sidebar's
  `document.title`. When it sees a `BENTO_PANELS` payload,
  `applyChromeThemeToDocument` attaches the theme's chrome sheet and, once it has
  loaded, sets the `themeId` on chrome's `documentElement[data-bento-theme]`.

### Why this shape

- Static CSS scoped by attribute = atomic theme switch via
  `setAttribute`, no runtime CSS string construction.
- IPC payload is just the `themeId` (~20 bytes), not the rendered
  CSS (~3 KB), so the title-sentinel channel stays cheap.
- Shell and chrome share one generated artifact. Package upgrades refresh
  shipped themes through `pnpm run theme:sync`; adding a custom theme is one
  `pnpm theme:import` + one `pnpm run import`.
- `@media (prefers-color-scheme)` and `[data-color-mode]` selectors
  work natively because the CSS is static — no need to re-render on
  mode flip.

### The per-element re-link rule (non-obvious cascade quirk)

CSS custom properties inherit as their **resolved** values, not as
unresolved `var()` references. So this naive setup _doesn't work_ for
per-element themes:

```css
:root {
  --accent: var(--muxui-semantic-color-color-60); /* declared on :root */
}

.avatar {
  background: var(--accent);
}
```

When `<html data-bento-theme="monochrome-rosewater">` and an avatar carries the
monochrome-teal theme's scope attributes:

1. `--accent` is declared only on `:root`, so it is computed there, as
   monochrome-rosewater's color-60.
2. The avatar inherits `--accent` from `:root` as the already-resolved
   monochrome-rosewater color. The avatar's own monochrome-teal Mux tokens
   never reach `--accent`.

The Mux tokens themselves re-resolve at the avatar: `getThemeScopeAttributes`
(`theme/themeScope.ts`) puts `data-muxui-theme` and the other Mux scope
attributes on it, and Mux declares its tokens on every element with those
attributes. A Bento token derived from them must be redeclared _at the element_:

```css
[data-bento-theme] {
  --bento-workspace-accent: var(--muxui-semantic-color-color-60);
}
```

This rule lives in [bento-tokens.css](../extensions/bento-shell/src/theme/bento-tokens.css)
alongside the root `--bento-workspace-accent` declaration (it also re-declares
`--bento-workspace-accent-fg` and `--bento-brand-bg`). If you add new derived
tokens that should re-resolve per-theme (e.g. `--card-bg:
var(--muxui-semantic-color-color-10)`), add them to the `[data-bento-theme]`
block too.

## Removing or renaming a theme

There is no `pnpm theme:remove` script. Only repo-local custom themes can be
removed independently:

1. Delete `extensions/bento-shell/src/theme/presets/<id>.css`.
2. Run `pnpm run theme:sync` (this deletes `public/themes/<id>.css`).
3. Run `pnpm run import` to delete `bento-chrome-themes/<id>.css`.

Shipped Standard and Monochromatic themes are controlled by the pinned
`@muxui/react/themes` version and are not edited in Bento.

Workspaces still carrying the deleted `themeId` will fall back to the
Default theme at runtime (see `getThemeMeta` in
[presets/index.ts](../extensions/bento-shell/src/theme/presets/index.ts)).

Renaming is delete + import with the new id; persisted workspace data
keeps the old id, so users need to re-pick the theme in Edit Workspace.

## Troubleshooting

**The new theme doesn't show up in the picker.**
Run `pnpm run theme:sync`, then open
`extensions/bento-shell/src/theme/presets/index.ts` and confirm the generated
metadata entry is present. A package-resolution error means the local Mux UI
build or registry install is incomplete.

**The picker shows the theme but selecting it changes nothing.**
Run `pnpm run theme:sync` and check `public/themes/<id>.css` for the theme's
`[data-bento-theme]` selector (the Default theme lives in `presets/index.css`).
Then check the network panel for `themes/<id>.css` — a missing file leaves the
document on Default. Vite's CSS pipeline may also have a stale cache; restart
`pnpm --filter @bento/shell dev` or rebuild.

**Shell re-skins but chrome stays default.**
You haven't re-run `pnpm run import` since adding the theme. The
chrome stylesheets (`bento-chrome-tokens.css` and
`bento-chrome-themes/<id>.css`) are rebuilt by
`scripts/generate-chrome-tokens.mjs`, which is wired into the
`import` script. After rebuilding, restart Bento — the chrome
stylesheets are registered at build time (jar.mn), not hot-swapped. A new theme
sheet added since the last full build only appears in a dev app after
`pnpm run import` links the `bento-chrome-themes/` directory.

**Foreground text reads poorly on a tinted button.**
Mux UI's defaults for `--muxui-semantic-color-color-N-fg` aren't tuned for your
custom brand. Add explicit `--muxui-semantic-color-color-N-fg` overrides under the
`html[data-bento-theme="<id>"]:not([data-color-mode="dark"])`
selector (and the dark + `@media` variants). The generated package section in
`presets/index.css` shows the pattern.

**Workspace avatars in the switcher menu all show the same colour.**
Three things to check, in order:

1. **Do the workspaces actually have distinct `themeId`s?** Open the
   Edit Workspace dialog on each one. If they're all showing the
   Default theme, the rotation hasn't kicked in yet for them — only
   workspaces created via "+ New workspace" after the rotation was
   wired auto-pick a theme. Edit each one and pick a non-default
   theme, or delete + recreate via the menu.
2. **The avatar attribute needs `data-bento-theme={w.themeId ??
DEFAULT_THEME_ID}` explicitly** — without the fallback, undefined
   `themeId` workspaces inherit the document root's theme. Both the
   sidebar trigger
   ([WorkspaceSwitcher.tsx](../extensions/bento-shell/src/components/WorkspaceSwitcher/WorkspaceSwitcher.tsx))
   and the overlay menu
   ([workspace-layers/SwitcherLayer.tsx](../extensions/bento-shell/src/workspace-layers/SwitcherLayer.tsx))
   do this — verify if you've cloned the pattern elsewhere.
3. **The `[data-bento-theme]` re-link rule in
   [bento-tokens.css](../extensions/bento-shell/src/theme/bento-tokens.css)
   must be present.** It re-declares `--bento-workspace-accent(-fg)` and
   `--bento-brand-bg` at every themed element so the cascade
   substitutes locally. Without it, custom-property inheritance
   carries the document-root theme's already-resolved values past
   per-element overrides — see "The per-element re-link rule" above.

**My theme's `--brand-60` is missing from the parser output.**
The script's `--brand-60` regex requires a `#hex` value (3-, 6-, or
8-digit). If Scale emitted a non-hex (`hsl()`, `oklch()`), the parser
won't find the swatch hex. Use a CSS converter to convert the value
to hex and re-import.

## Reference

- Source input: a static Scale-compatible CSS export passed to
  [`scripts/import-theme.mjs`](../scripts/import-theme.mjs)
- Theme converter script:
  [`scripts/import-theme.mjs`](../scripts/import-theme.mjs)
- Shipped theme source: `@muxui/react/themes`
- Theme artifact generator:
  [`scripts/sync-theme-presets.mjs`](../scripts/sync-theme-presets.mjs)
- Theme presets registry:
  [`extensions/bento-shell/src/theme/presets/index.ts`](../extensions/bento-shell/src/theme/presets/index.ts)
- Shell hook:
  [`extensions/bento-shell/src/theme/useWorkspaceTheme.ts`](../extensions/bento-shell/src/theme/useWorkspaceTheme.ts)
- Shell theme sheet loader:
  [`extensions/bento-shell/src/theme/themeSheets.ts`](../extensions/bento-shell/src/theme/themeSheets.ts)
- Chrome-tokens generator (shared tokens and Default into the base chrome
  stylesheet, every other preset into its own sheet):
  [`scripts/generate-chrome-tokens.mjs`](../scripts/generate-chrome-tokens.mjs)
- Chrome title-IPC handler: search
  [`src/browser/base/content/bento-shell-mount.js`](../src/browser/base/content/bento-shell-mount.js)
  for `applyChromeThemeToDocument`.
