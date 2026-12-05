# Chrome design tokens

Bento's Firefox chrome and the `bento-shell` extension have separate document
trees. The native stylesheet therefore receives a generated copy of the
public Mux token surface, Bento's token layer and Default theme, and the Firefox
design tokens Bento overrides in chrome.

## Pipeline

1. The source is the pinned npm `@muxui/react` package consumed by
   `extensions/bento-shell`. The generator reads its public `styles.css`, the
   Bento token layer, the generated preset index, and the shell's per-theme
   sheets (`extensions/bento-shell/public/themes/<id>.css`, written by
   `pnpm run theme:sync` from the public `themes-apca.css`).
2. [scripts/generate-chrome-tokens.mjs](../scripts/generate-chrome-tokens.mjs)
   writes two outputs next to each other:
   - `src/browser/base/content/bento-chrome-tokens.css`,
     the shared tokens plus the Default theme;
   - `src/browser/base/content/bento-chrome-themes/<id>.css`, one native sheet
     per other theme (15 today, each about 28 kB, 3 kB gzipped);
   - `src/browser/base/content/bento-about-themes.css`, the about: page sheet
     (about 84 kB; see [About: page sheet](#about-page-sheet)).
     Use `--output <path>` for an isolated package or proof run; the theme sheets
     then go to a `bento-chrome-themes/` directory beside that path, or wherever
     `--themes-dir <path>` says, and the about: page sheet beside it. This is
     required for checks that must not write the engine source tree. Sheets for
     removed themes are deleted.
3. [scripts/import.sh](../scripts/import.sh) invokes the generator during the
   normal source import workflow. After writing the default path, the generator
   runs `scripts/sync-builtin-addon-symlinks.sh --content-files` to refresh the
   built app's copy of the base sheet; an `--output` run leaves the app alone,
   and a checkout with a borrowed `engine/` skips the copy with a notice.
4. The chrome layout patch registers the base sheet in `browser/base/jar.mn`,
   and the theme directory by wildcard
   (`content/browser/bento-chrome-themes/ (content/bento-chrome-themes/*.css)`).
   `scripts/sync-builtin-addon-symlinks.sh` links that directory into a dev app
   bundle, because the build lists wildcard files once. It copies the base sheet
   instead, as a real file in `dist/bin` and `Bento.app`, because `about:logins`
   reads it in a sandboxed content process that cannot follow a link back into
   the checkout. The about: page sheet and the `BentoAboutThemeChild` actor are
   copied the same way: every content process loads them. The theme sheets stay
   linked: only parent-process chrome documents attach them.
5. [src/browser/base/content/bento-shell-mount.js](../src/browser/base/content/bento-shell-mount.js)
   links the base sheet, `bento-chrome-theme.css`, and then the chrome layout
   sheet [bento-shell-mount.css](../src/browser/base/content/bento-shell-mount.css)
   (registered in `jar.mn` like the others), keeps the chrome root invisible
   while any of those links has no complete sheet yet (a paint gate; see
   `docs/technical/architecture.md`), keeps `data-color-mode` on the
   chrome root, and attaches the active theme's sheet before setting
   `data-bento-theme`. The layout sheet consumes these tokens; it is not
   generated.

## Generated content

The output includes the public Mux root, light and dark mode, standard
contrast, and attribute-closure blocks. Mux theme selectors are adapted from
`data-muxui-*` to the native `data-bento-theme`, `data-color-mode`, and
optional `data-bento-contrast` attributes.

Contrast is fixed to `standard` and nothing sets `data-bento-contrast`, so the
generator omits every rule that requires `contrast='more'`: the public base
block, the 30 `themes-apca.css` theme blocks, and the Bento preset projection. The
`:not([data-bento-contrast='more'])` theme selectors remain and always match.
Mux keeps the rules upstream, so they return by restoring `contrast='more'` to
the generator's mode selectors and the theme sync's filter if a contrast setting
is ever added. The shell build applies the same decision to its stylesheet with a
PostCSS step (`extensions/bento-shell/contrast-more.mjs`).

Themes are split so a window parses only the theme it shows. The base sheet
(about 284 kB, 33 kB gzipped; it was 664 kB / 60 kB with every theme) holds the
public Mux root, mode and closure blocks, the Bento token layer, the Default
theme, and the Firefox design tokens Bento overrides (below). Each theme sheet holds that theme's light and
dark blocks, adapted from the shell sheet (`data-muxui-*` to the native
attributes, the `muxui` layer wrapper removed because native chrome is
unlayered). Base plus all theme sheets contains exactly the rules the single
sheet used to. Documents that link `bento-chrome-tokens.css` statically
(preferences, about:logins, megalist, the migration host) need only the base
sheet: preferences and the migration host never carry a non-Default
`data-bento-theme`, and about:logins and megalist take only shapes and elevation
from it (their colours come from the about: page sheet).
Every such document must have `data-bento-theme` and `data-color-mode` on its
root: the mode, closure and Default theme blocks apply only to elements that carry
Bento attributes. Without them the Mux tokens keep Mux's unscoped `:root` values
(Mux's own light neutral ramp, for example neutral-5 `#f9f8f8` against Default's
`#fbfaf8`), not Default's Harbour ladders, so the page
renders in the wrong palette rather than visibly broken. `data-color-mode` alone is
not enough: the Default theme's ladders and APCA text colours select on
`data-bento-theme='default'`. To check a document, read `--neutral-default-5` on its
root: it is declared only under `[data-bento-theme='default']`, so it is empty when
the attributes are missing.
The migration host sets them from its query, about:preferences sets
`data-bento-theme` statically and copies its host window's `data-color-mode` in
`preferences.js` (on the mount script's `bento-ui-color-mode` notification, and when the
page becomes visible or focused), and about:logins, its import report and megalist
get the window's theme and mode at runtime (below), so their markup carries neither.

The Bento token layer supplies product-specific dimensions and surfaces. Bento CSS
and native chrome read the public Mux tokens (`--muxui-*`) directly; there is no
short-name alias layer.

The generator appends one more unlayered section, the Firefox design tokens Bento
overrides (`FIREFOX_TOKEN_OVERRIDES`): `--font-size-root` (16px), `--font-size-small`,
`--space-large`, `--space-medium`, `--space-small`, `--space-xsmall` and
`--space-xxsmall` (Mux text and space sizes), and `--text-color` and
`--popup-border-color` (Mux roles). They keep Firefox's names because Firefox's own
CSS in the chrome documents that link the sheet reads them (`--popup-border-color`
through Firefox's `--panel-border-color` and `--dialog-border-color`); Bento's own
chrome CSS and patches may read them under those names, the shell does not. The size
tokens are also declared on `:root`, so a document whose root carries no theme
attribute still gets them; the two role tokens are declared only on elements with
Bento attributes.

The generator omits package font-face rules because native chrome has no
package URL base. Extension entry points consume Mux's self-hosted font assets
through the package stylesheet. The native output contains no remote font or
stylesheet import.

Document and component styles are not copied into the native sheet. Chrome
continues to provide its own widget styling while sharing the token values.

## Shell-sized lengths

A rem token is a different length in the two documents: the shell's root font size
is 16px (`--font-size-root` in the chrome sheet) and chrome's is the system UI font (11px on macOS).
Most chrome layout is its own, tuned at chrome's rem. Geometry the shell lays
itself out inside is the exception. Two chrome hosts hold a shell document:

- `#bento-shell-host`, sized from `--bento-tab-strip-width-collapsed`
  (`calc(2rem + 2 * 0.61875rem)`). The shell's rail layout assumes the 16px
  reading, 51.8px, while chrome computed 35.6px.
- `#bento-add-panel-trailer`, sized from the `--bento-panel-trailer-*` tokens. The
  shell's trailer assumes a 256px select and 39.6px buttons, while chrome computed
  176px and 31.15px, so the select was clipped in the host.

One chrome rule lines up with shell geometry the same way: the Bento bookmarks toolbar strip sits
`--bento-sidebar-top-inset` below the top bar, the workspace switcher's top padding, so the
generator pins that token too.

Type is the same problem. Mux's typography tokens are rem tokens too
(`--muxui-semantic-typography-text-m-font-size` resolves to `1rem`), so used
directly in chrome `text-m` renders at 11px, 11/16 of its shell size, and `text-s`
at 9.1px. Two chrome rules want Mux's real size at the shell's scale, so each reads
a Bento token that the generator pins in px: the panel header URL field
(`.bento-panel-header-url`) reads `--bento-panel-url-font-size` (`text-s`, 13.3px), and
the panel navigator menu items (`.bento-panel-nav-menu__item`) read
`--bento-panel-nav-menu-font-size` (`text-s`, 13.3px). The same treatment applies to
any chrome rule that should show a Mux type size at the shell's scale.

The generator therefore appends an unlayered `:root` block after the token sheets
that pins each token in `SHELL_SIZED_TOKENS` in px: it follows the token's `var()`
references through the generated sheet, converts every rem to px at the sheet's
`--font-size-root`, and writes `calc(32px + 9.9px + 9.9px)`. The source stays the one
in `bento-tokens.css`, and a token that is missing, declared with different values, or
given a `var()` fallback stops the generator. The block sits after the layered
declaration, and unlayered rules win over layers. Pin the leaves a chrome
formula is built from, not every derived token: the trailer's grid and base widths
are px sums of the pinned button, gap, padding and select tokens, so chrome computes
them at the shell's size without being listed. Add a token to the list when chrome
sizes shell-laid-out geometry, or sets text at a Mux size, from a rem token, and
leave the mount stylesheet reading the token instead of restating the rem; px
tokens (the sidebar min and max) need nothing. `scripts/theme-sheets.test.mjs`
evaluates each pinned token at the shell's root font size from its rem form and in
chrome (11px root) from the pinned block, and requires the two lengths to match.

## Theme behavior

The chrome mount script writes the resolved light or dark mode to
`data-color-mode`, and the persisted presentation id to `data-bento-theme`
through `applyChromeThemeToDocument`. For a non-Default theme it appends
`<link href="chrome://browser/content/bento-chrome-themes/<id>.css">` to the
document root and sets the attribute from the link's `load` event, so the
previous theme stays up until the new one can paint. Default needs no sheet. An id
that is not lowercase kebab-case, or a sheet that fails to load, falls back to
Default. The previous theme's link is removed once the new one applies, and the
native sidebar and Places documents (which mirror the root's attributes) manage
their own link the same way. The theme sheet is not added to shadow roots:
custom properties inherit into them from the host document. The generated Mux
theme rules select the same canonical values as the extension. Bento's Default
preset is Harbour's warm ladder and APCA text colours under the `default` id
(see [docs/themes.md](themes.md)); the unscoped shell fallback can keep its cool
neutral family.

Theme sheets load after `bento-chrome-theme.css` and `bento-shell-mount.css`, so a
theme rule now follows rules it used to precede. That is safe because no property
is set by a theme rule and by another rule of equal or higher specificity (theme
selectors have specificity 0,3,0; the base blocks 0,1,0; `bento-chrome-theme.css`
is layered). Recheck this if a theme or base selector gains specificity.

Custom Scale imports remain supported by
[scripts/import-theme.mjs](../scripts/import-theme.mjs). The importer keeps
foreground overrides, renames them to their Mux names
(`--muxui-semantic-color-color-N-fg`), and rewrites their selectors to the Bento
theme and mode attributes.
Run the theme sync before generating an isolated chrome stylesheet.

## About: page sheet

`bento-about-themes.css` themes the in-scope Firefox about: pages (the password
pages and the Passwords sidebar, about:addons, the error pages, about:privatebrowsing,
about:downloads, about:config, about:support, about:profiles, about:processes and
about:policies; not Settings) with the workspace theme and UI mode of their window.
[scripts/about-page-themes.mjs](../scripts/about-page-themes.mjs) is its only source:
the page list, and the map from Firefox tokens to Mux tokens (look A, Neutral: neutral
surfaces, the theme colour on accents only, text on a fill from that fill's `*-fg` or
action-foreground token).

The generator resolves every Mux token the map references to a literal, for each
theme and mode, with the selector-aware resolver in
[scripts/token-resolver.mjs](../scripts/token-resolver.mjs): it applies the rules of
the base sheet plus that theme's sheet whose selectors match a root carrying
`data-bento-theme` and `data-color-mode` (no contrast attribute), in cascade order,
and follows `var()`, which is what a chrome window showing that theme computes. The
shell-sized lengths use the same module. The sheet then holds, inside one
`@-moz-document` (exact URLs plus their `?` and `#` forms, prefixes for the error
pages, and the megalist URL) and `@media not ((forced-colors) or (prefers-contrast:
more))`, so Firefox's own high-contrast styling stays under forced colours and under
macOS Increase Contrast, which turns on `prefers-contrast: more` without them:

- one block per theme and mode (32) of private `--bento-about-*` literals. Default's
  blocks come first and select any `data-bento-theme`, so an unknown theme id shows
  Default;
- `color-scheme` per mode, so the pages' own `light-dark()` tokens follow the UI mode;
- one map block on `:root[data-bento-theme][data-color-mode]` that points the Firefox
  tokens at those literals with `!important`, plus the same values on `moz-page-nav` and
  `moz-toggle`, whose shadow stylesheets redeclare their tokens on `:host`;
- page rules, each in its own `@-moz-document` for the pages that have it, including
  replacements for the pages' `prefers-color-scheme` rules, which follow the content
  mode rather than the UI mode, the sidebar surfaces (the about:logins list and the
  about:addons sidebar on neutral-12 with a neutral-20 edge), and neutral surfaces for
  about:privatebrowsing in a private window (with Nova off, Firefox paints it a purple
  gradient with purple panels and search field). A page rule sits under the themed
  root, except a `shadow` rule for an element in a shadow tree (the about:logins search
  field), whose selector stands alone and whose `--bento-about-*` values are invalid, so inherited,
  on an unthemed page.

It is a USER sheet so it reaches shadow trees and its `!important` wins over the
pages' own tokens; `@-moz-document` needs that origin too. Inheritance from `:root`
reaches the shadow content once nothing redeclares a token on `:host` (patch 13's old
`:root, :host` block did). See
[docs/technical/theming.md](technical/theming.md#about-pages) for the delivery.

## Focused verification

Use the repository Node 24.19 runtime (`.nvmrc`) and an isolated output path:

```sh
tmp_dir="$(mktemp -d)"
node scripts/sync-theme-presets.mjs
node scripts/generate-chrome-tokens.mjs --output "$tmp_dir/bento-chrome-tokens.css"
```

The base file should contain `--muxui-reference-effect-shadow-l`, `--font-size-root`, and
`[data-bento-theme='default']`, and no `@import`, remote font URL,
`data-muxui-*` selector, or theme other than Default. `$tmp_dir/bento-chrome-themes/`
should hold one file per other theme (for example `standard-harbour.css`), each
free of `@layer`, `data-muxui-*`, and any selector that requires
`[data-bento-contrast='more']` (only `:not(...)` negations). `node --test
scripts/theme-sheets.test.mjs` checks all of this, and the about: page sheet's
scope, its block for every theme and mode, that no `var()` is left unresolved and that
everything sits under the high-contrast wrapper. With a Firefox tree in `engine/` (or
`BENTO_FIREFOX_SOURCE=<tree>`), it also checks that every Firefox token the map sets
is still declared there. CI's source-import job runs that check against its Firefox
source with `BENTO_FIREFOX_SOURCE` set, where a missing tree fails instead of skipping.

In a running build, set a non-Default workspace theme and confirm the window root
has that `data-bento-theme` plus one `<link data-bento-chrome-theme-sheet>`;
switch workspaces and confirm the link is replaced, not duplicated.
