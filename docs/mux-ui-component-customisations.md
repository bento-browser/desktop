# Mux UI and Bento component customisations

This guide records the reusable rules for Bento's migrated UI. It complements
[CLAUDE.md](../CLAUDE.md), which owns the contributor guardrails.

## Sources

- `node_modules/@muxui/react/README.md` and its generated public declarations
  define the Mux component API.
- `extensions/bento-shell/src/components/primitives/` owns shared Bento
  layout, icon, and browser-specific adapters.
- [bento-tokens.css](../extensions/bento-shell/src/theme/bento-tokens.css)
  owns Bento-specific values (`--bento-*`).
- [themes.md](themes.md) covers workspace theme persistence and presentation
  scope resolution.
- [chrome-tokens.md](chrome-tokens.md) covers the native token projection.

Use the public Mux root export or a documented public subpath. Do not import
private generated files, copy package registries, or call React Aria
Components directly from a Bento composite. Mux owns its internal React Aria wiring. The primitives layer owns Bento
icon/layout adaptation.

## Consumer migration status

Bento consumes the exact published `@muxui/react@0.1.0-rc.7` npm release in
the single frozen dependency graph. All React documents, the Settings palette included,
use public Mux controls, the shared stylesheet boundary, and Bento layout/icon
primitives. Native chrome and the remaining Firefox pages consume the generated
Mux token projection.

Mux states use `data-muxui-state-*`, variants `data-muxui-variant`, and sizes
`data-muxui-size`; its public part classes use `__` (Button's label is
`.muxui-button__label`). The old state and part selectors have no aliases.
Bento-owned attributes on native elements keep their names. The Mux CSS reader
extracts root/mode tokens from `muxui.tokens` and the compatibility closure from
`muxui.components`; generated theme sheets retain Bento's lower-precedence `muxui` boundary.

Text uses the public `xs`, `sm`, `md`, and `lg` size values. There is no
Bento compatibility wrapper for the old Text API. React Aria is an internal Mux
dependency; shared Vite aliases and graph overrides preserve one menu context
identity. Vite no longer forces React Aria into one `react-aria` chunk: Rollup
already places each module in one chunk, and the forced chunk made every
overlay download the whole package. `module-identity-guard.ts` fails the build
instead when a context-bearing package (React, React Aria, `@internationalized`)
is bundled from two install paths, which is how the original
`SubmenuTriggerContext` defect arose. Release SBOM validation binds the exact
published version and npm integrity and retains the approved shell runtime
dependency policy.

The rc.6 release build measures shell cold-start JavaScript at 310.37 KB gzipped,
the command palette at 257.32 KB, and shell CSS at 94.47 KB. The size baseline records
the rc.4 to rc.6 upgrade with seven explicit growth entries (address bar, workspace
layers, welcome, workspace palette, Settings palette, panel trailer and shell CSS, each
2.6 to 4.2 KB); the other entries grew within the ratchet's tolerance, and advisory
ceilings remain unchanged.

For the prior RC1 migration, on 2026-10-05 isolated Node 24.21 validation passed both frozen installs,
normal shell typecheck/lint/build, the Settings Ladle build and
provider/config typecheck, 64 shell tests, 154 tools tests, six release-security tests, and four
theme-selector tests. Theme regeneration is deterministic and chrome tokens were generated to a
scratch path. The production dependency audit reported zero known
vulnerabilities, and the release SBOM contains 709 components with the npm Mux
integrity digest. These results cover the published RC; prior alpha test counts
and screenshots are not evidence for it.

The size checker covers the 12 normal JavaScript entries, `style.css`, and the
plain `panel-newtab.css`. Existing advisory ceilings remain unchanged.
An unchanged alpha baseline built in a separate source copy measured shell
JavaScript at 386.09 KB gzipped and CSS at 91.41 KB. The RC measures 364.64 KB and
107.41 KB respectively: JavaScript decreases 21.45 KB, while CSS increases
16.00 KB. The ceilings are still exceeded; passing builds are not a claim
that those budgets pass. Public Mux styles alone are 79.92 KB gzipped, with
public themes at 30.83 KB and Bento's generated aliases (since removed) at 17.54 KB; combined
compression means these source sizes do not add directly to the bundle size.
Full public component/theme coverage is retained.

On 2026-10-12 the shell build dropped the forced React Aria chunk, the
modulepreload polyfill, and the contrast `more` CSS, and `panel-newtab` became a
plain page. The summed gzip closure of the 12 JavaScript entries fell from
3,959 KB to 3,233 KB (-18.4%), and palette, confirm, merge-palette, and
panel-navigator-tooltip now fit their 200 KB ceilings while the other overlays
still exceed them. `style.css` fell from 107.37 KB to 103.13 KB gzipped (1.45 MB
to 1.08 MB raw); gzip had already collapsed most of the repeated contrast
blocks. `panel-newtab` now loads a 17.92 KB gzipped sheet instead of the shared
sheet (its heading still loads the Inter file). The generated chrome token sheet
fell from 1,045 kB to 664 kB.

On 2026-10-12 the shell CSS and fonts were split and pruned. Themes became
per-theme sheets (the shared `style.css` carries Default only), the Mux CSS for
components Bento never renders was pruned, and the six fonts became WOFF2.
`style.css` fell from 103.13 KB to 63.01 KB gzipped (1.08 MB to 0.60 MB raw), the
theme sheets are 28 kB each (3 kB gzipped; a document loads one, or all of them
where it previews them), the fonts fell from 2.74 MB to 1.22 MB, and the generated
chrome token sheet from 664 kB to 284 kB (60 kB to 33 kB gzipped). The 40 KB
ceiling for `style.css` is still exceeded.

Firefox validation uses a disposable app/profile and legitimate protocol fixtures
to activate the entries. Entry coverage
through those fixture/bridge-contract scenarios is separate from representative
real `moz-extension` host evidence: the populated sidebar, sidebar theme/collapse
bridge updates, the address editor, and a confirm overlay. This does not claim that every normal
overlay flow was individually exercised in the native extension host.

The virtualized tab/folder composite is browser-specific structure. Its Bento
`Row` host retains drag, multi-selection, context-menu, and middle-click events;
its inner generic controls use Mux. Semantic headings/sections, host roots,
favicon images, skeletons, and native `SelectNative` options remain ordinary
HTML. ESLint enforces public imports in all shell source and Ladle. It does not claim to ban every intrinsic JSX element.

Tab and folder labels use the row's center alignment with single-line leading.
Keep them free of relative vertical offsets: the former `top: 2px` adjustment
put Mux text below the centered favicon and folder count.

The sidebar action bar's New and Search `Button`s (ghost, `sm`; Search was an
`IconButton` before it gained a peek label) are hovered by a sliding
highlight behind them, so they paint no hover fill of their own. Mux paints `:hover` and `[data-muxui-state-hovered]` from
`--muxui-button-background-hover` (the ghost variant sets it to a 10%
`surface-contrast` mix) and `:active`/`[data-muxui-state-pressed]` from
`--muxui-button-background-pressed`. Bento sets only the hover property to
`transparent` on `.bento-tab-list__new-action-button` and
`.bento-tab-list__search-button`, in unlayered CSS after the `muxui` layer, so
the pressed feedback and the focus ring stay Mux's. Do not restyle the `:hover`
or `[data-muxui-state-hovered]` selectors for this. After a Mux upgrade, recheck that the
ghost variant still reads `--muxui-button-background-hover` for both states, or
the buttons stack a second fill over the highlight (about twice a hovered
row's darkening).

The Search `Button` is a 2rem square at rest and widens leftward on hover or
keyboard focus to reveal its label (motion and field:
[technical/palettes-and-address-bar.md](technical/palettes-and-address-bar.md#search-trigger-and-field-motion)).
Its `.bento-tab-list__search-button` rule is unlayered, like New's, and sets
`width: 100%` of its `span.bento-tab-list__search-trigger` (the span owns the
animated width), `min-height: 0`, `padding-block: 0`, `overflow: clip` with
`overflow-clip-margin: content-box` and an inline padding of
`--bento-tab-list-search-trigger-inset`, which keeps the icon where it was
centered in the square. The label is always opaque; the clip reveals it. The
content-box clip edge sits at the inline padding, not the border, so the label
(it starts 29.2px in, past the 24px content edge) shows nothing in the square's
right padding at rest, and it is uncovered as the button widens. The button's own
painting is not clipped by its own overflow (the focus ring is a `box-shadow`, the
pressed fill is its background). `padding-block: 0` keeps the content box the full
row height: Mux's block padding (about 9.35px) would shrink it below the 1rem icon
and clip the icon top and bottom. The published package lays the icon and
label out inline in `.muxui-button__label`, which is not a flex container, so
the gap between them is a `margin-inline-start` on the label, not a `gap`. A newer
Mux's wrapper (`.muxui-button__label`) is an inline-flex with `gap: inherit`, so
the Search `Button` sets its own `gap: 0` (the wrapper inherits it) and the margin is
the only spacing in both. Do not target the wrapper by class name: it has been
renamed between Mux versions, and a missed selector adds the Button's gap to the
margin, which pushes the label 5.2px right and cuts its end at the peek's clip
edge ("Searc"). The New `Button` has no label margin, so it shows whatever spacing its Mux gives:
the published package sits "New" flush against the plus (no gap), a newer Mux puts
the Button's gap between them. The peeked state uses native `:focus-visible` (the selector Mux's own ring uses);
Mux also sets `data-muxui-state-focus-visible` on the button.

In the search field, Bento sets `opacity` and its transition on the public
`Input.Input` leaf (replacing Mux's 0.15s outline, shadow and background
transitions, which the borderless transparent input never shows) and wraps the
clear `IconButton` in `.bento-tab-list-search__clear`, which fades and scales
instead of the button, so Mux's own button transitions stay intact.

While the New menu is up in the chrome overlay, `TabList` sets
`data-bento-menu-open='true'` and `aria-expanded` on the New `Button`, and the
unlayered `[data-bento-menu-open='true']` rule paints `--bento-surface-active`
over the highlight (see
[overlay-documents.md](technical/overlay-documents.md#menu-open-state-of-the-sidebar-new-button)).
Mux already drops its pressed fill under `aria-expanded='true'`, so the open fill
is the only one on the button. Do not add a second open-state selector.

Tab and folder rows paint their own hover fill, instantly on enter and leave: a
`background-image` layer of `--bento-surface-hover` over the row's
`background-color`, so a status or selected tint stays under it and hover
changes no transitioned property (see
[workspaces.md](technical/workspaces.md)). List rows stack flush: a row fills its
virtual slot, `--bento-tab-row-slot-height` (`--bento-tab-row-height` plus
`--bento-tab-row-padding-block` above and below, 0 today), so adjacent rows' hover
fills meet with no gap. Space between rows belongs in that padding token, never in a
gap or margin between rows. A tab row's hover actions are Mux
`sm` ghost `IconButton`s over the title and paint no backstop: the title is
masked out under them. The actions' `opacity` and the title's `mask-image` are
not transitioned, and every `.muxui-icon-button` in a tab row sets
`transition: none` (in `bento.components`, above the `muxui` layer), so Mux's
`interaction` fade does not delay the buttons' own hover fill; Mux paints that
fill from `:hover`. After a Mux upgrade, recheck that a row's icon buttons gained
no new transition. The mask width is `--bento-tab-row-actions-inset` plus
the visible button count (two, or one on the active row) times
`--bento-tab-row-action-size`, which is `--muxui-control-size-sm`, with
`--bento-tab-row-actions-fade` as the fade. After a Mux upgrade that changes the
`sm` control size or IconButton padding, recheck the mask against the real
actions width. The label foreground rules (default, selected, sleeping, active)
stay unlayered because Mux text utilities are unlayered. A sleeping (discarded)
label uses `--muxui-semantic-color-neutral-60`; keep any dark-mode value at or
above 4.5:1 against the sidebar. A sleeping row's favicon (or the default state
icon when it has none) is at `--bento-tab-row-sleeping-favicon-opacity` with
`filter: grayscale(1)`; the other state icons keep their colour.
A tab row's status tint (`data-tab-state`, set only for the failure and settings states)
is a `color-mix` of one Mux color token (`--muxui-semantic-color-neutral-60`,
`--muxui-semantic-status-warning`, `--muxui-reference-color-error-60` or
`--muxui-reference-color-teal-60`) at `--bento-tab-row-state-tint`, 10% in light mode
and 14% in dark. It keeps one-class specificity so the active and selected fills that
follow it win. State icons are `<img>` files, not Mux parts.

`components/WorkspaceMark` is the one workspace square (search results and the
duplicates view): the workspace's icon or initial in `--muxui-semantic-color-neutral-5` on
its theme's `brand60`, passed inline as `--bento-workspace-mark-color` over a declared
default of `--bento-workspace-accent`. It is decorative (`aria-hidden`); the control around it
names the workspace.

The duplicates view (`components/DuplicatesView`) builds its rows from Mux `sm` ghost
`Button`s whose label is the same three-column grid as a tab row (favicon or mark column,
text, right edge), so marks, text, Keep/Close and counts align across groups. Their hover
fill is `background-color: var(--bento-surface-hover)` (nothing is tinted under them) and
they set `transition: none`, like the tab rows. The This space / All spaces switch is two
ghost `Button`s with `aria-pressed`, plain text whose pressed state is the title colour.
Single-choice copy rows are `role="radio"` buttons in a `radiogroup` with roving tabindex;
next to a pinned copy they are `aria-pressed` toggles. The close button is the Mux `primary`
`Button`. The notice after a close is a `bento-sidebar-card` in `SidebarCards` with the
inverted scope (see "Inverted scope for floating cards"), its Undo a ghost `Button` in
`--muxui-semantic-content-link`.

Single-line sidebar text that ellipsizes (`overflow: hidden`) at `line-height: 1`
(tab and folder titles, search result titles, the switcher's name, the New label)
clips its descenders: Inter's g, j, p, q and y reach 0.4 to 1px below the line box
the clip is cut at. Each such rule adds `padding-block-end:
var(--bento-text-descender-room)` and the equal negative `margin-block-end`
(`--bento-text-descender-room` is `0.25em`, in `bento-tokens.css`). The clip box
grows downward and the margin box does not, so the text's place in its row, its
centering and its baseline are unchanged, and `text-overflow: ellipsis` and the
title's hover `mask-image` (which covers the border box) work as before. Do not
change the line-height instead (a taller box changes the size of content-sized
columns such as the search result's title and domain), and do not use
`overflow-y: visible`: the hover mask would cut the descenders again. A new clipping text box at `line-height: 1` takes the same pair.

Public ClearButton and Close parts occupy separate positions in the search row
in the command palette, merge, and the Settings palette. The scoped static Close position prevents
the sticky search row's Input/Clear/Refresh from covering the button. A native Input Escape
handler closes the controlled dialog, since the RC SearchField can otherwise
consume Escape while the controlled leaf query remains unchanged. Preserve IME
composition before handling that key.

The command palette (`components/CommandPalette`) uses the public palette props and parts
as published: `Backdrop dismissable` without `scrim`, the default opaque `Popup` (`translucent` blurred nothing over the page, see [palettes-and-address-bar.md](technical/palettes-and-address-bar.md#scrimless-and-opaque)),
`Content autoFocusFirst` (the first row is focused at rest and after each query change, so
the focused row is the one Enter runs), root size md, `ItemAction` on every row (the action label and Enter cap Mux shows on the focused row in
place of `ItemMeta`), and a `Footer` of `<span>Label <Shortcut keys /></span>` hints
(`['↵']`, `['⌘', 'K']`; Shortcut shows key text as given, so keys are macOS caps, not
`Mod`). Bento adds:

- The popup's size, scoped through its dialog
  (`.muxui-command-palette__popup:has(> .bento-command-palette__dialog)`, unlayered so it
  beats the merge palette's unscoped popup rule): width `--bento-command-palette-width`,
  `height: auto` up to `--bento-command-palette-height` and the max tokens.
- Row marks in `ItemIcon`: the `Favicon` primitive (`components/primitives/Favicon.tsx`,
  shared with the Bookmarks view, which passes its own block class) sized to Mux's
  `--muxui-command-palette-icon-size`, and a Mux `Avatar` for a workspace, in the
  workspace's theme scope with the workspace switcher's `color-60` pair (neutral for an
  emoji) at `--muxui-command-palette-icon-box`.
- A leading search icon: a `BentoIcon` in a span inside `SearchField`, the address bar's
  pattern, in a `--muxui-command-palette-icon-box` box, with the field's start padding
  set to twice `inset-small` so the icon sits in the rows' icon column.
- A "Pinned" heading above the tiles: the public `SectionHeader` part outside the
  `ListBox` (React Aria's `Header` renders outside a collection), `aria-hidden` because
  the toolbar has its own label, with the list's inset as its margin.
- Pinned tiles: a public Mux `Toolbar` of ghost `Button`s with the toolbar's surface,
  border and padding reset, and the tile's column stacking on the Button's public
  `__label` part, which wraps its children. Tile geometry is
  `--bento-command-palette-tile-width`, `-tile-size` and `-tile-favicon-size`.
- The Cmd+K actions menu: a public Mux `Menu` with controlled `open` and `anchorRef`
  (the footer's Actions hint), rendered inside the `Popup` so it nests in the dialog.
- `data-command-id` on each `Item` (React Aria passes `data-*` through) to map the
  focused option back to its command for the footer, and `data-tile-id` on each tile
  `Button` for the focused tile the footer names.
- A `key` on `CommandPalette.ListBox` that `close()` changes, so the next show starts on
  a new list (first row, hover gate closed).

The Settings palette (`components/SettingsPalette`) is a staged quick pick on the same
CommandPalette parts and adds these customisations. Its unfiltered root contains category
openers, reusing the existing title, described second line and chevron composition, with
no values or group headers. Category control lists also omit repeated group headings;
only global search groups results by area. Small categories keep the same hidden-field
rule as other lists. The shortcuts category opens its existing reference directly.
Its popup is a sibling of the Root,
so its size rule finds it through the dialog
(`.muxui-command-palette__popup:has(> .bento-settings-palette__dialog)`) and reads the
command palette's `--bento-command-palette-width`, `-height` and the two max tokens: the
same size, fixed height, on every list. Above the search field a nav row holds a Mux
`IconButton` (Back, `ghost`, `sm`), the path and `CommandPalette.Close`; the path is a `nav`
with an `ol` of Mux `Button`s (`ghost`, `sm`, one per ancestor) and a plain `span`
(`aria-current="page"`) for the current page. Mux `Breadcrumbs` is not used because it
makes a link only of an item that has an `href`, and these levels are actions. Close sits in
the nav row, outside the SearchField, which gives every button inside it `tabindex="-1"`;
Clear stays in the field and opts back into the tab order and keyboard use (exception below). A row is a Mux `Item` with a title, an optional note beside it
(`.bento-settings-palette__note`: Current, Min, Default, Max), a spacer, then an `ItemMeta`
value or a switch, and a trailing icon; its state is carried by data attributes (`data-info`
for a static row, `data-tone` for danger, muted or warning, `data-pending` for a write in
flight, `data-switch` for a row that shows a switch, `data-separated`, `data-detail`,
`data-current` for the preset that matches the typed number) so the rules stay scoped to
`.bento-settings-palette__item`. The switch is Mux `SwitchField` (`Root`, `Button`,
`Thumb`, `size="sm"`) in an `aria-hidden`, `inert` wrapper: a picture of the state, the row
is the control, and the row keeps On or Off in its text value. The root `Switch` was tried and
dropped: it lives in the `fields` chunk, which added about 45 KB gzip to the Settings entry,
where `SwitchField` bundles into the Settings entry itself. Since rc.6 `SwitchField.Button`
also carries Switch's `.muxui-switch` class, so the track width the palette reads is
`--muxui-component-switch-track-width` and the hover tint it carries is Switch's rule. Static rows
are `disabled` items, which keyboard navigation skips, restyled so they read as text.
A list of four rows or fewer has no visible field row: the `SearchField` keeps `data-hidden`
(`position: absolute`, 1px, `clip-path: inset(50%)`, the usual visually-hidden recipe) and the
`Input` is `readOnly`, because the Autocomplete input is what drives the list's virtual focus.
A page description is `CommandPalette.Description` between the nav row and the field
(`.bento-settings-palette__page-description`: no Mux margins, a bottom rule like the nav
row), outside the list so it does not scroll. An option's second line is
`CommandPalette.ItemDescription` placed in the item (not in `ItemContent`, so it can take
the full row width under the note and value): a row with a description or a detail
(`[data-described]`, `[data-detail]`) wraps (`flex-wrap`, `row-gap` the micro gap), the line
is `flex: 1 0 100%` with Mux's muted colour (one step lighter on the focused and hovered
row) and wrapping instead of Mux's one-line ellipsis, and it is indented past the leading
mark by `--bento-settings-palette-lead-size` (the 1.25rem Mux gives `.muxui-command-palette__item-icon`)
plus the row gap. A protection level carries its benefits and caveats inside the item and
shows them in two columns under `[data-muxui-state-focused]`. The search field is the command palette's stock one: no
leading icon, and the Input keeps Mux's own padding in every stage. A number stage gives it one fixed width,
`--bento-settings-palette-number-input-width` (the longest `NUMBER_SPECS` bound in digits,
half a digit for the caret, and Mux's inline padding; `ch` resolves against the input's own
font where it is used), so the box never changes with what is typed. A longer value scrolls
inside it, and the unit and bounds after it in the field do not move.
A number with a range of at most 50 (`usesSlider`) is a page of its own kind: a slider in place of
the field row and the preset list. It is not the Mux `Slider`; see the recorded exception below.
The page keeps the Back, path and Close nav row and the description. Above the track is the value
in `neutral-90` at the control weight with its unit in `neutral-60` (an `aria-hidden` `p`, since the
input announces the value and unit itself through `aria-valuetext`, "12 px"). Under the track is a
plain `p` in `neutral-60`, left aligned: "Default N unit" and "min to max unit". The stage is a flex
column that takes the rest of the dialog, so the footer stays at the bottom as on a list page.
Danger text uses `--muxui-semantic-action-danger-foreground`, invalid text
`--muxui-semantic-feedback-invalid-content` and the warning mark
`--muxui-semantic-status-warning`; a pending row dims and ends in an ellipsis rather than
animating (a switch row shows its target state instead). A stage change slides the list in
from the side it came from with one keyframe animation on the `reveal` pair
(`bento-settings-stage-forward` and `-back`, a `--muxui-semantic-layout-inset-large` offset;
none under reduced motion). The Settings palette, command palette and address bar share
one row highlight (`components/primitives/useRowHighlight.ts`, `RowHighlight.css`): the rows paint
no fill (focused, hovered, pressed and selected rows are transparent under
`.bento-row-highlight`) and one slab, the list's `::before`, moves to the focused row. Its
box is written into `--bento-row-highlight-*` properties by the hook; it transitions
`transform`, block and inline size at half the Mux `state` duration with the same spring
easing (125 ms in rc.7). Colour and opacity retain the full state pair (250 ms in rc.7),
including during coordinated mode fades. First placement and a stage change are instant,
and reduced motion disables the transition. Its colour is
`--bento-palette-highlight-bg` in `bento-tokens.css`: Mux's palette focus fill
(`--muxui-item-focus-bg`, neutral-16) in both modes, pressed
`--bento-palette-highlight-pressed-bg` at neutral-20 (Mux's press step). Semantic neutral
steps darken light mode and lighten dark mode, so one step reads in both. The tokens resolve at each explicit theme
scope to use its local palette. The hook observes the attribute its selector names
(`data-muxui-state-focused`, or `data-muxui-state-current` for the number editor), and row transparency and pressed fill use the same public
state names. Selecting only the former React Aria attributes hides the slab and leaves
Mux's own pale row fill visible. Verify real rendered palette rows when upgrading Mux.

Recorded exceptions to the public-API rule. Each reaches React Aria only because the Mux
part forwards its props to it, is passed as a plain props object (the declarations do not
list it), is permanent (Bento does not wait on a Mux prop for it) and is replaced only if a
pinned Mux version documents the prop:

- `autoFocus: 'first'` on `CommandPalette.ListBox` (`FOCUS_FIRST_ROW` in
  `SettingsPalette.tsx`): each stage opens with its first row focused.
- `selectionMode: 'single'` with `selectedKeys` on that list for one frame (`StageList`):
  React Aria focuses the first selected row when the list mounts, which is how a stage opens
  on the row that opened it or on the current choice. The selection is dropped at once; a
  list left in single selection would not run `onAction` on press.
- `aria-describedby` on a Settings option (`describeOptions` in `SettingsPalette.tsx`, a
  `MutationObserver` on the list that writes the attribute on the rendered options): a Mux
  `Item` forwards no `aria-describedby` to React Aria (its item props keep only `id` and
  `data-*`; setting it from a `ref` on the item did not take effect in the built app), and Mux's plain `ItemDescription`
  span registers no description slot. The observer links each option to its own description
  line (and the protection detail), and the row is named by `aria-label` (label, note, value)
  so the line is read once, as the description. Replaced if Mux registers the slot from
  `ItemDescription`.
- `shouldFocusOnHover: true` on `CommandPalette.ListBox` in the command palette, address bar
  and Settings palette
  (`FOCUS_ON_HOVER` in `useRowHighlight.ts`): pointer hover moves the virtual focus, so
  the keyboard and the pointer share the one highlight. React Aria only does this once its
  last input was the pointer, which it learns from `pointermove`; the hook dispatches one
  from a capturing `pointerover` and `pointerout` listener so the first row entered after a key
  press takes the focus too, and keeps hover from a list that appears under a stationary pointer
  until the pointer really moves (see the highlight pitfalls in
  [palettes-and-address-bar.md](technical/palettes-and-address-bar.md#row-highlight)).
- `IN_TAB_ORDER` (`components/primitives/inTabOrder.ts`) on `CommandPalette.ClearButton` in
  the command and Settings palettes, the address bar's Clear `Button`, and
  `CommandPalette.Close` in the command palette, the buttons that sit inside the
  SearchField: `excludeFromTabOrder: false`, because the SearchField's button
  context makes every button in it `tabindex="-1"`; and an `onPressStart` that takes the focus
  back for a key press, because the context's press-start focuses the input, which moved the
  focus off the button before its key-up and left Enter and Space doing nothing.

The address bar (`components/AddressBar`) is the same CommandPalette recipe, with one
anchored variant: opened from the sidebar address row it is that row grown (design and
motion in [address-entry.md](technical/address-entry.md#anchored-popup-is-the-row-grown)).
Its customisations: the popup (a `position: fixed` Mux popup, so unlayered rules with a
`:has(.bento-address-bar__popup--anchored)` scope) takes the row's border colour,
`opacity: 1 !important` (Mux's one-time entry fade would hide the first open's start frame),
`max-height: none` (Mux caps the popup at `min(84vh, 45rem)`, which in a short window is
below the placement's height that the shadow is sized from) with a width and height from
`--bento-address-bar-fit-width` and `-height`, the one size the popup and its shadow share
(chrome's placement capped by the room left in the window, with
`--bento-address-bar-anchor-margin` at the right and bottom, equal to chrome's
`ADDRBAR_ANCHOR_MARGIN_PX`), and no `box-shadow` of its own, because the grow's `clip-path`
would cut it; a `bento-address-bar__shadow` sibling draws the elevation and scales from the
row's box with the clip, both from the popup's measured size. The centered new-tab open
(Cmd+T) adds `bento-address-bar__popup--instant`; its popup (unlayered,
`:has(.bento-address-bar__popup--instant)` scope) takes `opacity: 1 !important` and
`transition: none`, so Mux's one-time entry fade does not run there and the open shows at once.
Its radius is not overridden: it keeps Mux's `shape-overlay-radius`, the same as
the command palette and the centered address popup, and the shadow sibling sets the same
token. The row's `--bento-sidebar-address-field-radius` reaches the popup only as the registered
`<length>` `--bento-address-bar-grow-from-radius`, which the grow reads as px for its
start-frame clip. The header
(`bento-address-bar__toolbar--anchored`) repeats the row's height, padding, gap, icon slot
and input typography with the `CommandPalette.Input` field outline off. The row's input and
this header's input both set `padding-inline-start: 0` (the end padding stays Mux's field
padding), so the space right of the icon equals the space left of it. The header also sizes
the `Button` Clear and the `Select` engine trigger to `--bento-sidebar-address-button-size`. Script sets `data-bento-grow` and an inline
`clip-path` on the popup, and `data-bento-grow`, an inline `transform` and `will-change` on
the shadow (`useAddressBarGrow.ts`), since `CommandPalette.Popup` takes no `style` for its
outer element. The sidebar row it grows from (`SidebarAddressBar.css`) has one extra state,
`[data-palette-over='true']`, set while chrome shows the anchored palette over it: its
`border-color` goes `transparent`, so the row's 6px border does not show in the crescent
outside the popup's rounder 12px corner. The row transitions `border-color` on the `modal`
pair, the same as chrome's host fade, so the two borders cross-fade
([address-entry.md](technical/address-entry.md#row-border-fade)).

The address engine `Select.Root` is a React sibling of `CommandPalette.Content`
inside `CommandPalette.Popup`. Content wraps its children in Autocomplete;
nesting another collection there shares its listbox ref, ID and virtual focus,
breaking engine keyboard selection. A public React `createPortal` mounts the
Select into the toolbar's stable `bento-address-bar__engine-slot`. The slot uses
`display: contents` so the Select keeps its existing flex geometry. Search and
results stay inside Content; controlled Select callbacks, non-modal popup and
the palette's pointer-capture guards stay unchanged. A portal preserves React
context and event ancestry, so the Select must originate outside Content, while
still under Popup for dialog focus and dismissal. Do not compensate with manual
key handlers, focus timers or generated-ID overrides.

The picker's compact geometry uses its own `bento-address-bar__engine-*`
classes, without Mux part-class prerequisites: npm and local Mux use different
Select part names. The trigger keeps `width: auto`, `min-width: 0`, compact
padding/gap and centered contents; the anchored header sets its height. The
selected name stays in the screen-reader-only `Select.Value`, and the popup
keeps Mux's menu sizing and Bento's neutral surface. The Bento chevron rotates
on `aria-expanded='true'` using Mux's `reveal` transition. Anchored resting fill
and outline are transparent only outside hover, native `:focus-visible`,
either Mux focus-visible attribute, and the expanded state, preserving Mux's
interactive feedback across both builds.

Recorded exception to the layering rule: the Settings slider is a native `<input type="range">`
(`components/SettingsPalette/RangeSlider.tsx`), not the Mux `Slider`. Why: Mux's `Slider` lives in
the `collections` module that most entries share, and building the page with it cost about 109 KB
gzip on the Settings entry (which did not load that chunk before) and about 16 KB on the shell and
most overlays; a lazy import does not help, because Rollup keeps one module in one chunk. The
native control gives the same behaviour at no JavaScript cost: arrows, Page keys (a tenth of the
range, 4 on 0 to 36), Home and End, focus, pointer drag and track click are the browser's (Gecko
steps one on Shift+arrow, so nothing is added for it), and `aria-valuetext` carries the unit, which
the Mux slider could not (it has no `formatOptions`). Enter is the only key Bento handles on it
(keep), on the input's `keydown`. The accessible name is `aria-label` (the setting's label) and
`aria-describedby` the page description. The page focuses the input with a ref, and the ring shows
whenever the input has the focus (`:has(input:focus)`), not only after a key press, because the page
opens by programmatic focus and a click on the row that opened it is as common as Enter.

Because a native thumb cannot be transitioned, the input is full size and invisible
(`opacity: 0`, `appearance: none`, transparent `::-moz-range-*` and `::-webkit-slider-*` parts;
its thumb is the drawn thumb's size and its track the slider's height, so the hit area is the
drawn thumb and a press anywhere on the row lands on the input) over a track, fill and thumb drawn
as elements of our own, in the Mux slider's tokens (`surface-track`, `selection-track`,
`border-indicator`, `border-dragging`, `surface-canvas`, `elevation-indicator`, `shape-pill-radius`,
and the focus ring `--muxui-focus-ring-inner` and `-outer`) and sized by the
`--bento-settings-palette-range-*` tokens in `bento-tokens.css`, which copy the Mux slider's
dimensions (control 1.25rem, track 0.25rem, thumb 1.125rem plus a 2px border, ring 2px and 4px).
`RangeSlider` sets one custom property on the wrapper, `--bento-slider-ratio` (0 to 1, from the
value), and the thumb and the fill move only by `transform` from it. The thumb is
`translateX(calc(var(--bento-slider-direction) * (100cqw - thumb) * var(--bento-slider-ratio)))`
and the fill, which is as wide as the track and parked one width behind its start, is
`translateX(calc(var(--bento-slider-direction) * (-100% + thumb / 2 + (100cqw - thumb) * var(--bento-slider-ratio))))`
(`thumb` is `--bento-settings-palette-range-thumb-size`), with the wrapper as the
`container-type: inline-size` that gives `cqw`. `--bento-slider-direction` is 1, and -1 under
`:dir(rtl)`: Gecko inverts a native range in RTL (the thumb travels from the right edge and the
value grows leftward), so the drawn thumb anchors at the inline start and the fill grows from it,
and both stay on the native thumb's centre in either direction. The movement transitions on the
`state` motion pair (`--muxui-semantic-motion-state-transition-duration` and `-easing`, 120 ms,
the speed of the palettes' row highlight fade) for key presses and track clicks, so the thumb glides
between steps instead of jumping a step's width, and not while the handle is dragged: a
transition per step would leave the drawn thumb behind the native one, which is what the pointer
hits (a fast sweep trailed by tens of pixels, and a quick re-grab could set the value backward).
`RangeSlider` marks a drag with `data-dragging` once the pointer that pressed the input travels
more than a few pixels (the slop, tracked by `dragTracker.ts` from window listeners, since the
input keeps the pointer; another pointer's release or movement does not touch it, and a second
press does not replace an active drag), so a single click on the track still glides; the mark ends
at that pointer's release. The transition is on only after the slider has settled
(`data-settled`, set a frame after mount, so a page opening on its value does not slide in), and
`prefers-reduced-motion: reduce` turns it off. The wrapper must stay a container with a definite
inline size, and the drawn thumb must keep the native thumb's size and travel (centre from half a
thumb to the width less half a thumb, from the inline start), or the drawn thumb and the hit area
part.

Each React HTML entry point imports `theme/muxui.css` once. That Bento-owned boundary
places the public Mux component styles in the low-precedence `muxui` layer and
declares the `bento` sublayer order (`bento.mode-fade`, `bento.tokens`, `bento.fonts`,
`bento.components`, `bento.app`; later wins, except for `!important` declarations, where the
earliest layer wins, which is why the light/dark flip's transition rule is in the first one)
before any other Bento stylesheet.
Then the entry point loads Bento tokens, generated preset layers, and
`theme/document-base.css`, the shared `html`/`body` defaults. Theme and mode
attributes belong on the same scope element. `themeScope.ts` resolves aliases
and unknown ids for presentation while `bento-tools` keeps persisted ids
unchanged.

The preset palettes (`@muxui/react/themes-apca.css`, the same presets as
`themes.css` with text colours chosen by APCA) are not part of that import. Each
document loads only the themes it shows, from per-theme sheets:

- `scripts/sync-theme-presets.mjs` splits the public `themes-apca.css` into
  `extensions/bento-shell/public/themes/<id>.css` (one canonical sheet per theme
  that `@muxui/react/themes` exports, each `@layer muxui { ... }`, standard
  contrast only) plus one sheet per repo-local
  custom theme. `theme/presets/index.css` keeps the Default theme, which every
  document needs for its first paint and as the unknown-id fallback. The sheets
  are tracked generated files; `pnpm run theme:sync` rewrites them and drops sheets
  of removed themes.
- `theme/themeSheets.ts` attaches a sheet as a `<link href="./themes/<id>.css">`
  (no inline style or script, so the extension CSP is unchanged). `useWorkspaceTheme`
  requests the active workspace theme and writes the scope attributes after the
  sheet has loaded, and only for its latest request (a superseded one changes
  nothing). So that a new window does not wait for the workspace snapshot before
  starting that request, `public/boot.js` inserts the sheet of the last applied
  theme (localStorage `workspace-theme`) before any CSS loads, and `themeSheets.ts`
  adopts that link instead of creating a second one. `useThemeSheet(id)` and `useThemeSheets(ids)` keep sheets for nested
  scopes, called by the component that renders the scope: `PinnedPanels` (a pin
  uses its own workspace's theme), `WorkspaceSwitcher`, `WorkspaceThemePicker` (all
  16), the `workspace-switcher` overlay, and the Ladle provider. A new component
  that renders another workspace's theme must call one of them, or its nested
  scope paints the unscoped Mux palette; `themeScopeSheets.test.ts` enforces it.
- Layer order is unaffected: `theme/muxui.css` still declares
  `@layer muxui, bento;` first, and a sheet's `muxui` rules append to that layer
  after the package styles, as the preset stylesheet would if it were imported. A sheet
  that boot.js inserted sits before the shared stylesheet in document order, which
  changes nothing: `muxui` is the first layer either way, and a theme rule
  (three attribute selectors) outranks the `:root` and `[data-muxui-color-scheme]`
  rules of the shared sheet that set the same properties, so source order never
  decides between them.

The shell build keeps `cssCodeSplit: false`, so every entry shares one
`style.css`. `public/panel-newtab.html` is the exception: a plain page with no
script and no Mux stylesheet. The `panelNewtabCss` Vite plugin
(`extensions/bento-shell/panel-newtab-css.ts`) bundles `src/panel-newtab/panel-newtab.css` (tokens, presets, document
base, page rules) into `assets/panel-newtab.css` with esbuild and the page links
only that file.
It uses `--bento-panel-newtab-*` and `--bento-font-system` tokens. Because Mux
is absent, the page restates the Mux foundation defaults it relied on (body
line height, heading color). Its heading keeps Inter through a page-local
`@font-face`, limited to weight 650, that points by relative URL at the Inter
file the shell build already emits into `assets/` from the Mux font-face
(`Inter_opsz_wght_.woff2`, after `woff2-fonts.ts` converts it). The Vite plugin
fails the build if that file name stops existing, since it derives from the Mux
package path.

Fonts are served as WOFF2. The Mux package ships TrueType only, so
`extensions/bento-shell/woff2-fonts.ts` converts each emitted `.ttf` at build
time (a Brotli container that keeps every table byte for byte), renames the
asset, and rewrites the `@font-face` source in the stylesheet; it fails the
build if a `.ttf` reference survives. The six files go from 2.74 MB to 1.22 MB and
stay local files in `assets/`. Fonts were checked by decoding each file with
fontTools and Google's reference decoder, and by rendering in Firefox.

The floating sidebar cards (`SidebarCards`, and the merge progress card in them) are
one raised surface per card, styled only with public Mux semantic tokens:
`--muxui-semantic-surface-raised`, `border-default` (hover `border-indicator`),
`elevation-overlay` (hover `elevation-modal`) and `shape-container-radius`, plus
`--bento-sidebar-card-*` and `--bento-merge-card-*` tokens for the sizes. Hover
moves the border and shadow on the `state` role; a card enters on `reveal` and leaves
on `dismiss`. Each card is drawn in the opposite colour scheme to the sidebar, in its
own theme scope (see "Inverted scope for floating cards" below), so the raised surface
is dark on a light sidebar and light on a dark one. The merge card's primary control is
a Mux `Button` filling
the surface, with its content part (`.muxui-button__label`) as the flex row; the
dismiss `IconButton` is its sibling. Text lines are Mux `Text`: the title is the
default role, the detail and the hostname `color="muted"` (the faint role is 4.3:1 on
the light card). The ring is `ProgressCircle` with a
value: the track is sized by token (Mux's `sm` track is 2rem), the percentage is
`ProgressCircle.Value` stacked over the track in a one-cell grid and shown only while
the ring is partial (four characters do not fit it), and the indicator stroke follows
the card's `data-kind`. Mux paints a complete ring in its success color; the card
keeps the accent for a finished import (its check in `content-strong`, which the
accent ring alone left faint in dark mode), mutes a cancelled one and tints a failed one
with `--muxui-semantic-status-warning` (Mux has no danger status). A Mux `Tooltip`
cannot show in the 52 px rail frame, and Mux `Button` does not forward `title`, so the
rail card's title and detail show in the chrome-side tooltip overlay beside it (see
"Tooltip document" in [technical/overlay-documents.md](technical/overlay-documents.md)),
which stays in the page's colour mode.

### Inverted scope for floating cards

An element can show a theme in the opposite colour scheme to its page by carrying its
own scope attributes. `useInvertedThemeScope()` (`theme/useInvertedThemeScope.ts`)
returns `getThemeScopeAttributes(<active workspace theme>, <opposite of
useResolvedColorScheme()>)` and registers the theme's sheet; spread the result on the
element (workspace avatars and pins use the same pattern with their own theme). The
three attributes `data-muxui-theme`, `data-muxui-color-scheme` and
`data-muxui-contrast` stay together on that one element, and the scheme follows the
document's resolved mode, so it flips live, Auto included. A component that is not
connected to the store (a Ladle story of the pure view) takes the attributes as a prop.

What follows the scope and what does not:

- Mux semantic tokens (`--muxui-semantic-*`) and the component tokens Mux re-declares
  per scheme resolve on the scoped element, so Mux components and any rule reading a
  semantic token render in the inverted scheme. Mux's scoped focus-ring variables
  follow too.
- The `[data-bento-theme]` re-link rule in `bento-tokens.css` re-declares
  `--bento-workspace-accent(-fg)` and `--bento-brand-bg` on every element that carries
  `data-bento-theme`, which the scope attributes include, so those follow as well. A new
  `--bento-*` token declared on `:root` from a theme colour and read inside a
  `[data-bento-theme]` element must be added there, or it inherits the value resolved at
  the document root.
- A token declared on `:root` that reads a colour is computed at the root and inherits
  as that value, so it keeps the page's mode inside the scope (measured: a
  `:root { --x: var(--muxui-semantic-surface-raised) }` read inside the inverted card
  returns the page's surface). Do not declare a colour for a scoped component on
  `:root`: read the Mux semantic token in the component rule, or declare the
  component's own `--bento-*` colour on its scoped selector (`.bento-merge-card[data-kind]`
  does, for `--bento-merge-card-ring-color`). Lengths and durations are not affected.
- Values that must stay the page's are resolved on an ancestor that is in the page
  scope and inherited. The cards' shadows are: `--bento-sidebar-card-shadow` and
  `--bento-sidebar-card-shadow-hover` are declared on `.bento-sidebar-cards`, not on the
  card.

Rules live in `bento.components` with the component, as for any layer-2 component; the
scope attributes need no layer. To check an inversion, flip `<html>`'s mode with the
element's own attributes fixed and compare every computed colour inside it (rest,
hover, focus): a difference is a leak. Measured for the merge card in Ladle: 138
elements, five states, no difference between a light and a dark page. Contrast is
read from the computed colours, not the token names (the card's numbers are in
[technical/session-merge-backups.md](technical/session-merge-backups.md)).

### Inverted block without a scope

A block that must read as the opposite of the page (the Private band in a private
window's sidebar, `components/PrivateBand`) does not need the scope above when it is one
flat fill: `background-color: var(--muxui-semantic-color-neutral-90)` with
`color: var(--muxui-semantic-color-neutral-90-fg)` is light on a dark page and dark on a
light one, because the step and its paired foreground both follow the page's mode.
Mux `Text` sets its own colour, so the text parts reset it with `color: inherit`; the
Mux `Button` keeps its press state and keyboard activation while the rule drops its box,
radius and fill. The Button's focus ring is an outer `box-shadow`, which clips on a block
that spans its frame, so the rule redraws it inset from `--muxui-semantic-focus-inner`,
`--muxui-semantic-focus-ring` and `--bento-focus-ring-width`. A Mux `Popover` is a strong
(inverted) surface by default; a note that opens from such a block overrides it to the
raised surface and default content colour so the block stays the only inverted element.

### Welcome dialog and selectable tiles

The onboarding overlay (`extensions/bento-shell/src/welcome/`) is one controlled,
non-dismissable Mux `Dialog` that keeps its frame and footer across all eight
steps; only the step body changes. Its Bento rules sit in the `bento.components`
layer of `welcome.css`, with one exception: the `.muxui-dialog.bento-welcome`
override (`--bento-welcome-dialog-width` by `--bento-welcome-dialog-height`, 45rem
by 33rem, clamped to the viewport minus `--bento-welcome-viewport-gap`, with its
padding) stays unlayered. Every size local to the overlay is a `--bento-welcome-*`
token declared in `bento-tokens.css` (dialog, text measure, illustration, tour
image, preview, option list, dots); `welcome.css` only references them, and the narrow
window re-points `--bento-welcome-viewport-gap` at
`--bento-welcome-viewport-gap-compact`. Mux's dialog surface sizing is unlayered, so a
layered override would lose to it and the dialog would fall back to the default
30rem modal width. Keep that rule, and any new rule that must beat a Mux dialog
surface property, outside the layer next to the existing comment.

The override also keeps the plain `transform: translate(-50%, -50%)` positioning
instead of letting Mux's entry scale animation run. Mux measures a
`ToggleButtonGroup`'s selected fill once on mount, and measuring inside the
scaled dialog left the fill about 3% too small for its tile. Recheck this after a
Mux upgrade before restoring the entry scale.

Appearance, Privacy, and Search share one selectable surface, `WelcomeOptions`: a
Mux `ToggleButtonGroup` with `selectionMode='single'` and `disallowEmptySelection`
whose `ToggleButton` items Bento lays out as three tiles (Appearance), one column
of rows (Privacy), or a two-column grid in a capped-height list that scrolls when it is long (Search).
`RadioGroup` is not used because its rc.1 options carry no description. Mux owns
selection state, roles, and arrow-key navigation, and a selection is applied at
once. Bento sets the grid and the item content layout (preview, icon, label, tag,
description). Nothing slides in a Welcome group: Mux's hover layer for unselected items
(`.muxui-toggle-button-group__hover`) and its sliding selected fill
(`.muxui-toggle-button-group__motion-indicator`) are `display: none` in every Welcome
group (no public prop turns either off), and each item paints its own fills in place. An
unselected, enabled item's hover fill is `--bento-hover-overlay`, over the transparent one
Mux gives it while the hover layer is on; its outline (`neutral-22`, `neutral-28` on hover)
and text keep Mux's toggle button colours. The selected item's fill is
`--bento-selected-overlay`, and `--bento-selected-overlay-hover` while it is hovered; it
has no outline (the fill alone marks it), and its text stays `neutral-70`, the colour Mux
gives a selected item under its sliding fill. These selected rules sit in
`@media (forced-colors: none)`, so forced colours keep Mux's `Highlight`. All three tokens
(`bento-tokens.css`) mix `--muxui-semantic-surface-strong` with `transparent` like Mux's
toggle hover fill (8%), so hover, selected and selected-hover read as one ramp: 11% and 14%
in light, where muted item text would drop below 4.5:1 past 14%, and 14% and 20% in dark
(item text measured at 4.5:1 or more on Default and Blueprint, light and dark). Every fill
fades in place on the item's `background-color` transition, Mux's `interaction` pair,
which `.bento-welcome__option` restates (see the Welcome toggle group pitfalls in
[first-run-import.md](technical/first-run-import.md)); Mux's
`prefers-reduced-motion` rule still zeroes it. Mux's label copies
(`__motion-foreground`) are hidden: with its fill hidden the copies would paint the text
twice. Mux clones the selected item into its motion layer, so the
item rules use descendant selectors rather than child selectors. Do not rebuild
the tiles from clickable `div`s.

A Search item puts its `icon` slot, the label and the tag on one line. The icon is
the engine's favicon as a Mux `Image` with empty `alt` and `fit="contain"` (shown
as shipped, with no chip or background, though some ship white squares), or a
muted `BentoIcon` search glyph when Firefox has none, both in the
`--bento-welcome-source-logo` box so names stay aligned. The item's accessible
name stays the engine name.

Appearance thumbnails are small windows built from Bento markup. Each pane sets
`data-muxui-color-scheme` to `light` or `dark`, so the Light and Dark thumbnails
keep their colours whatever mode the dialog is in; the Auto thumbnail shows a
light and a dark pane side by side. The illustrations on Welcome and Ready are
Mux `Image` with empty `alt`, loading `./welcome/welcome.webp` and
`./welcome/ready.webp` relative to the entry document, since the welcome document
loads from `/dist/welcome.html`. Each tour tile does the same with
`./welcome/workspaces.webp`, `panels.webp` or `command-palette.webp` at
`--bento-welcome-tour-image`, standing directly on the card with no inset well
behind it; the tile's title and body carry the meaning. At the compact breakpoint
the tile switches to a grid template (`image`, `title`, `body`, `chips` areas) and
the illustration drops to `--bento-welcome-tour-image-compact`.

The Theme step does not use `WelcomeOptions`. Its swatches are two single-select
`ToggleButtonGroup`s (one per row, `ThemeChooser`), each `ToggleButton` holding the Mux
`ColorSwatch` the workspace theme picker draws (circle, `brand60` and `neutral20`, the
swatch's own theme scope attributes) at `--bento-welcome-swatch`. Keying is by theme id
rather than a colour picker's colour value, because Default and Harbour share their
colours. Bento clears the group border and clipping and the button fill, border and
hover background (the Bento layer outranks the Mux layer), so a swatch is just its
colour; the selected one gets a 2px outline ring in `--muxui-semantic-content-default`
and a hovered one `--muxui-semantic-border-strong`. Mux's sliding hover layer and
selected fill are hidden here as on the options, so the ring is the only hover and the
only selected mark. A swatch carries `data-theme-swatch`, and
the wrapper reads that from hover and focus to preview a theme without selecting it.

The preview above the swatches (`ThemePreview`) is one low-fidelity themed window made
of shapes with no text: its root carries the previewed theme's own
`getThemeScopeAttributes` (`data-muxui-theme` and `data-muxui-color-scheme`), so it is
coloured only from public Mux semantic tokens (`surface-canvas`, `surface-background`,
`surface-hover`, `surface-track` for the neutral bars, `border-default`,
`border-subtle`, `content-muted` for the heading bar and toolbar squares,
`action-background` for the button, and `color-color-60` with its `-fg` for the
workspace circle and active tab, as the real tab row uses `--muxui-semantic-color-color-60`), and its
theme's sheet must be attached: `ThemeChooser` keeps every theme's sheet loaded with
`useThemeSheets(ALL_THEME_IDS)` while the step shows. Its sizes are four small
tokens (`--bento-welcome-theme-preview-unit`, `-gap`, `-radius`, `-bar`) or `calc()` of
them, with only the skeleton bars' widths in percentages, and the selected swatch's ring
is `--bento-focus-ring-width`; the width is
`min(100%, --bento-welcome-theme-preview-width)` (22.5rem, centred) and the height
`--bento-welcome-theme-preview`, or `-compact` at 48rem and below, where the New row,
toolbar squares and a skeleton bar drop out. Panel and sidebar children are
`flex: none` so a tight preview clips instead of collapsing the bars.

`WelcomeSurfaces.stories.tsx` lays its fixed-width story frames out in the story-only
`WelcomeSurfaces.stories.css`; nothing in that file ships.

At 48rem and below the dialog goes compact: the option and tile grids lose
columns, the tour tiles become rows (illustration left, text beside it, shortcut
chips at the row end), and the footer reflows from three columns (Back, dots,
actions) to a wrapping flex row. The three columns need about 42rem of dialog on the Import step,
where Back, eight dots and the Skip and Import actions sit in two equal side
columns around the dots, so the footer uses the dialog's one existing compact
breakpoint rather than a second one. Compact puts the dots on their own row, then
Back and the actions on the next row, with the actions pushed to the end; when they
do not fit together (about 360px wide) Back takes the row above the actions.

The step dots are a presentational Bento element marked `aria-hidden`. The
visible "Step N of 7" text (steps 1 to 7) is the accessible progress; do not add
roles or labels to the dots.

Motion uses the Mux roles only. The step body enters on `reveal`
(`--muxui-semantic-motion-reveal-transition`) and replays on every step because it
remounts per step. The import source tiles and tour tiles also
stagger: each sets an inline `animationDelay` computed in JS as a
`calc()` of `--muxui-semantic-motion-reveal-transition-duration`, the index, and
a fixed fraction, so no script holds a duration. The delay is inline because a
CSS `calc()` over a per-item custom property failed the motion lint. The
option tiles do not stagger: Mux measures the toggle group's selected fill once on
mount, and animating each tile separately misplaced it, so they move with the
step body. The dots' width and colour use `state`. Under
`prefers-reduced-motion: reduce` the entry animation is opacity only, with no
transform.

The entry slide is a `translateY` of `--muxui-semantic-layout-inset-tiny`, and a
transformed box counts toward scrollable overflow, so the content column
(`overflow-y: auto`) reserves that same token as `padding-block-end`; without it a
scrollbar shows for the length of each step change. Reserve room, do not clip.

While the import wizard is up the dialog takes a `bento-welcome--<state>` modifier
class (`out`, `hidden`, `restoring`, `faded`; `welcome/importHandoff.ts`). Its
content fades out on `dismiss` and back in on `modal`, and the whole dialog
cross-fades on `modal` under reduced motion; the rules are in the same layer as the
rest of `welcome.css`, and the import card in `bento-migration-host.css` takes the
dialog's surface tokens at the dialog's rectangle so the two swap invisibly and then
travels on the `reveal` spring pair, with its content fade-in delayed 160 ms (see the
Motion roles below)
([first-run-import.md](technical/first-run-import.md#import-handoff)).

Import source tiles (`.bento-welcome__source`) are Mux `Button`s, `variant="ghost"`
(actions, not choices, so not a toggle group), with the Welcome options' outline and
states. The class sets `--muxui-button-border` to `--muxui-semantic-color-neutral-22`,
and `neutral-28` on `:hover` and `[data-muxui-state-hovered]` (not disabled), the
colours of Mux's toggle button outline; the Button's outline is already 1px at a -1px
offset like the toggle button's. It sets `--muxui-button-background-hover` to
`--bento-hover-overlay` (an option's hover fill) and
`--muxui-button-background-pressed` to `--bento-selected-overlay` (an option's
selected fill). These win over the variant's values because Bento's layer sits above
`muxui`. Everything fades on Mux's own `interaction` transition, like an option's
hover. The focus ring and corners stay Mux's. The
body is three spans (logo or glyph, name and sub-label, chevron) laid out as a grid
on `> .muxui-button__label`, with `padding-block: 0` and a `--bento-welcome-source-*`
height; `Row` and `Column` are not used inside it because they render divs, which
a button cannot contain. Logos are Mux `Image`s (`fit="contain"`), and a tile whose
logo could not be read shows a `BentoIcon` globe. The placeholder tiles use
`--muxui-semantic-action-neutral-background` (the neutral button fill), not
`surface-track`, which is far lighter than the dialog in dark mode.

### Import host: Firefox buttons and popups

The embedded import host (`bento-migration-host.css`, `bento-migration-wizard-bridge.css`)
is a chrome page around Firefox's `<migration-wizard>`, so it cannot render Mux
components. It maps Firefox's own design tokens onto Mux's public semantic tokens
instead, and the rules for doing it are in
[first-run-import.md](technical/first-run-import.md#host-styling-against-firefoxs-sheets):

- A host button variant (`.bento-button--primary`, `--neutral`) sets Firefox's
  `--button-background-color`, `-hover`, `-active` and `--button-text-color`, `-hover`,
  `-active` and reads them back, because Firefox's `html|button:enabled:hover` outranks
  a one-class hover rule. The primary values are the `--button-*-primary*` mapping in
  the host's `body` block (`--muxui-semantic-color-color-60`, `-50`, `-40` and their `-fg` pairs).
- A Firefox popup (the wizard's XUL `<panel>`) takes the Mux popover roles through
  Firefox's `--panel-*` tokens: surface `--muxui-semantic-surface-raised`, border
  `border-popup`, radius `control-radius`, text `content-default`. Rows use
  `surface-hover` with `content-strong` for hover and keyboard focus, `shape-option-radius`,
  `control-size-md` and `layout-inset-tight`/`-small` for geometry. The selected row takes
  `selection-background` (Mux's selected table-row and tree-item surface) with
  `content-link` text (Mux's `selection-track` is 4.1:1 on the dark surface); hover and
  focus on it stack a second `selection-background` and use `content-strong`. The shadow
  stays the native window shadow.
- Do not map Firefox tokens by guessing names: `--panel-background`, `--panel-color` and
  `--panel-shadow` are not read by Firefox, and the `--panel-list-*` tokens paint nothing
  inside a XUL panel. Read the computed value of the element Firefox paints.

### Bookmarks view

The Bookmarks view (`components/BookmarksView/`, see [technical/bookmarks.md](technical/bookmarks.md))
uses Mux `Button`, `IconButton`, `Text`, `SearchField`, `TextField`, `TagGroup`, `ToggleButton`,
`ToggleButtonGroup`, `Menu` (Root, Trigger, Popup, List, Item, Submenu, Separator), `Popover`,
`Tree` and `Input.Input`. Its conventions:

- **Layout in `bento.components`, Mux overrides unlayered.** Mux paints some control rules
  outside a layer, so the view's overrides for a Mux control (the Back button that left-aligns its
  content, the search input, a suggestion chip, a `TagGroup` tag, the tag input, the selected
  toggles) sit unlayered at the end of `BookmarksView.css`, scoped by a Bento class and the Mux class
  (`.bento-bookmarks__back.muxui-button`). Layout, surfaces and motion stay in the layer.
- **Container queries for the collapse order.** The root is an inline-size container
  (`bento-bookmarks`; a container query cannot read a token, so the widths are rem literals at the
  16 px root). As it narrows: at `80rem` (1,280 px) the open tabs drawer lifts out of the grid and
  overlays the content; at `68.75rem` (1,100 px) the inspector does too, the Info toggle appears and
  the Back, Grid, List and Sort labels hide; at `62.5rem` the list narrows its visit and date
  columns (Most recent visit, Visit count, Added, Modified, a search's Folder) to nothing and at
  `56rem` its Address column; at `50rem` inline tags keep their dots and drop their names. The tree keeps its width. The grid's
  `auto-fill` of `--bento-bookmarks-tile-min-width` tiles gives 5 columns at 1,600 px (4 with the
  drawer), 3 at 1,280, 2 at 1,101 and 3 at 900, where the inspector overlays. Tiles have no height
  token: a row is as tall as its tallest tile and the others stretch to it, content at the top.
- **The list's columns are track variables.** Which columns show is the user's (listColumns.ts), so
  the head and each row get an inline `grid-template-columns` of one `var(--bm-track-<column>)` per
  shown column, and `.bento-bookmarks__content` defines each track from a
  `--bento-bookmarks-col-*` token. A narrow container sets a track to `0` and hides its cells with
  `visibility: hidden` and no padding, rather than `display: none`, so the cells after it keep their
  tracks. The space between columns is each cell's start padding, not a grid gap, so a zero track
  leaves no gap. A heading is a ghost `Button` (`.bento-bookmarks__column-button.muxui-button`, its
  `.muxui-button__label` part made to truncate) pulled back by its own padding so its text lines up
  with the cells; the columns menu is an `EntryMenu` floated over the head's end.
- **The content is a native listbox, not Mux parts.** Tiles and rows are `div role="option"` inside one
  `role="listbox"` that holds the focus (`aria-activedescendant`): product-specific selection, drag
  and context handlers, the native HTML the layered design system allows. Icons are per-icon
  `lucide-react` through `BentoIcon`. A node's states are tints: `--bento-surface-hover` on hover,
  `--bento-surface-active` when selected or a drop target, the focus ring (`--bento-focus-ring-width`
  in the workspace accent) on the cursor node while the listbox has keyboard focus,
  `--bento-bookmarks-readonly-opacity` for a `place:` bookmark, `--bento-bookmarks-dragging-opacity`
  for the nodes being dragged and `--bento-bookmarks-cut-opacity` for nodes and tree rows cut to the
  clipboard and not pasted yet (`data-cut`). Hover eases in on the `state` role (the transition sits on
  `:hover:not([data-selected])`), so leaving a hover and every selection change, either way, are
  instant; tree rows do the same.
- **Folder tiles preview their bookmarks.** In the grid a folder's icon slot is a 2 by 2 mosaic of
  its first four bookmarks' favicons (`folderPreview` in `model.ts`; not `place:` queries) on
  `--bento-surface-hover`, and the folder glyph on the same tint when it holds no bookmark. Every
  grid tile shares one slot (`.bento-bookmarks__tile-icon`, `--bento-bookmarks-tile-slot-size`): a
  bookmark's 2rem favicon is centred in it and the mosaic fills it, so folder and bookmark text
  start on one line. Each cell carries `data-bm-url`, so the visible-favicon observer asks for at
  most four icons per folder on screen through the same batches and cache as bookmarks. The tree
  rows and the breadcrumb keep the plain folder glyph; the four roots each have their own
  (`folderIcon.ts`) in the tree and the inspector.
- **Tags have a hue, drawn as a dot.** Places gives a tag no colour, so `tagHue.ts` hashes the
  lowercased name onto the 17 hue families of Mux `TagGroupColor` (never neutral, brand or a
  status). The colour is display only: two tags can share a hue and a rename changes it. A tag the
  user acts on is a Mux `TagGroup` in its `dot` variant with the hue as the item `color`: the
  header's tag filter (one removable tag and its result count) and the inspector's tag field
  (removable). Never a fill: Mux's dot variant tints the pill in the hue, so an unlayered rule makes
  every tag in the view transparent at rest, hovered and pressed; the header filter alone gets a
  neutral hairline so it reads as a chip. Display-only tags are a bare dot and a `Text`: a tile's or
  row's tags (at most two, then a bare "+N", on one line) and the tag rail under the tree. A tile's
  tags give way without script: the box is one line (`1lh`) tall, wraps and clips; the second tag
  and its "+N" are one flex item with a `--bento-bookmarks-tag-rest-min` basis, so with less room
  they wrap onto the clipped line, and a fuller "+N" inside them, absolutely placed at the end and
  lifted one line, is then the one in view (it is clipped above the box otherwise). The first
  tag's name truncates to leave `--bento-bookmarks-tag-more-room` for it. A `TagGroup` per tile is a React Aria grid:
  with 600 tagged tiles it took the grid to list switch from about 120 to 650 ms in a dev build, and
  inside a listbox option it would need `inert` to keep its tags out of the tab order and the
  pointer. The bare dot is `.bento-bookmarks__tag-dot[data-hue]`, which reads Mux's public
  `--muxui-component-taggroup-<hue>-dot` token, one static rule per hue so `lint:tokens` can check
  each name.
- **Selection bar.** A selection of several in a narrow window, with the inspector closed, gets a
  floating bar at the foot of the content (count, Open, Move, Tag, Delete, clear) on
  `--muxui-semantic-surface-raised` with the floating elevation, like the other floating layers.
  It is built from `Button`, `IconButton`, `Text` and an `EntryMenu` (Mux has no selection
  toolbar), its actions are the menus' and the inspector's, and it enters on `reveal` and leaves on
  `dismiss` through `usePresence` and `afterMotion`.
- **One question is the toast's surface, not a `Dialog` or `AlertDialog`.** Opening more bookmarks
  than Firefox's warning count and a tag rename that merges ask first in `ConfirmBar`: the toast's
  surface centred at the foot of the view (`role="alertdialog"`, Cancel and the action as
  `Button`s, the action focused, Esc cancels), entering on the toast's `reveal` animation and
  leaving at once. The design brief rejects modals for these actions.
- **The folder picker is a `Popover` with a `Tree`.** "Move…" opens `FolderPicker.tsx`: a
  controlled Mux `Popover` holding a Mux `Tree` (single selection, controlled expansion) of the
  folders under the four roots, a `TextField` for New folder and the Move and Cancel `Button`s. A
  Popover needs a trigger, so the view places an invisible `Button`
  (`.bento-bookmarks__picker-anchor.muxui-button`) where the Move… button or the right-click menu
  was, as the save popover's `PopoverAnchor` does. An unscoped Popover paints Mux's strong
  (inverted) surface, so `.muxui-popover.bento-bookmarks__picker-popover` takes
  `--muxui-semantic-surface-raised` and the default content colour, like the save popover. Mux's
  `Tree` draws a parent's triangle in `.muxui-tree__item-content::before` and nothing for a leaf;
  scoped to `.bento-bookmarks__picker-tree`, every item's `::before` is a
  `--bento-bookmarks-chevron-size` box (empty for a leaf) so sibling names line up, item rows are
  `--bento-bookmarks-row-min-height` tall, and labels are the small text size. These read Tree's
  item parts, which the Mux README does not list yet; check them on a Mux upgrade.
- **Bookmarks toasts are a Bento composite, not Mux `Toast`.** `Toasts` is built on `IconButton`
  and `Text`. Mux Toast added about 7 KB gzip to the cold start of every overlay document, and the
  view needs one toast kind. It enters on `reveal`, leaves on `dismiss` through `afterMotion`, stays
  10 s, and its countdown (`dismissTimer.ts`) holds for the pointer over it and for the focus inside
  it as two separate holds, so leaving with the pointer does not expire a toast whose Dismiss is
  focused. A toast has no Undo button (a delete's toast says Cmd+Z undoes it), and a reason wraps
  (`wrap`) where a title would be cut to one line (`Text truncate`). Deleting needs no confirmation,
  so the view uses no `Dialog`. The same stack is the view's only notice surface (a delete, a file
  action's outcome, a paste's unreadable addresses, an action that failed), and it sits beside the folder tree (`--bento-bookmarks-tree-width` from the
  left) so it never covers the tree's "..." button. A question (a large open, a tag merge, a
  restore) is `ConfirmBar`, the one confirmation surface: the toast's look, centred over the
  content, with Cancel and the action.
- **No Mux drag.** Node and open-tab drag is a pointer hook (`useNodeDrag`) that begins in the capture
  phase, because Mux buttons stop `pointerdown` from bubbling. The ghost clone, insertion line and
  autoscroll draw imperatively from one `requestAnimationFrame` loop. A Mux `Button` fires
  `onActivate` from the click after the release (React Aria `usePress`), so a drag must never
  `stopPropagation` that click: the handlers ask `isSuppressed()` instead, which stays true from the
  start of the drag through the release, however the drag ended.
- **Menus use the public `Menu` parts, drawn from data.** The header's Sort and New menus, the
  list's column menu, the tree footer's "..." menu and the right-click menu are `Menu.Root`,
  `Trigger`, `Popup`, `List`, `Item`, `Separator` and, for the drawer's Save to, `Submenu`. An entry
  may carry a `hint`, a muted second line (`.bento-bookmarks__menu-hint`, sized not to widen the
  menu) saying why it is disabled.
  What each offers is a `MenuEntry` list built in `menuEntries.ts` and drawn by `EntryList.tsx`, so
  the buttons and the right-click menu never drift: add an action to the builder, not to a menu. A
  trigger is `EntryMenu`, a native `Menu.Trigger` button styled as a quiet button
  (`.bento-bookmarks__menu-button`, `.bento-bookmarks__more`, sized `--muxui-control-size-sm`). The
  popups stay modal (`modal={false}` stops them closing on an outside click), so an editor a menu item
  opens takes the focus through `focusWhenReady`, not `autoFocus`: the closing popup keeps the page
  inert. A disabled item is a disabled `Menu.Item`, and Mux skips it when arrowing.
- **A context menu is a controlled `Menu` at a point.** The Bookmarks view replaces the page's
  right-click menu with `ContextMenu.tsx`: `Menu.Root` with `open` and `onOpenChange`, no
  `Menu.Trigger`, and a `Menu.Popup` whose `anchorRef` is an empty, absolutely positioned
  `.bento-bookmarks__context-anchor` that the view moves to the pointer (the documented recipe for
  context coordinates). It is modal like the others and keeps drawing its last content while the
  popup plays its exit. Routing, not the component, decides what opens (`contextMenuModel.ts`): text
  fields keep the native menu, an element with actions gets its list, anything else gets nothing.
  Reuse this shape for another context menu in an extension page that fills its window; a popup that
  must leave the window goes through the chrome `menu` overlay instead.
- **Fields and tags.** The inspector's fields are Mux `TextField`s wrapped by `CommitField`, which
  changes nothing until Enter or blur. The tag field is a bordered box (`.bento-bookmarks__tag-box`)
  of a removable `TagGroup` (dot variant, see the tags above) and a bare `Input.Input`
  (`.bento-bookmarks__tag-input.muxui-input`, which drops Mux's own box so the tag box draws the
  field). Suggestions are small `ghost` `Button`s with a dashed outline: not a tag yet. The rename
  editor (`InlineEditor`) is a bare input styled like the sidebar's rename field
  (`.bento-bookmarks__field`). In a grid tile the editor is one title line tall (the Mux `label`
  font size times its line height) and the field, which keeps its frame, is centred on that line
  and overflows it evenly, so the tile keeps its height and the text its baseline.
- **Neutral fills on a surface are colour-mix tints; the base and floating surfaces stay opaque.**
  This holds for the view, the save popover's form and the toolbar. A tile, row, tree row, "..."
  trigger, button state, menu highlight, drop target, field and selected toggle paints a translucent
  `color-mix` of `--muxui-semantic-color-neutral-90` into `transparent` (`neutral-100` for the
  toggle's hover), never a solid neutral, so it reads through whatever is under it like the toolbar
  strip does. Nodes, tree rows, drawer rows and the drop target use `--bento-surface-hover` and
  `--bento-surface-active`; Mux `neutral` and `ghost` buttons and the menu's `.muxui-menu__focus`
  highlight are already tints of the neutral. The rest are
  `--bento-bookmarks-{field,toggle-selected,toggle-selected-hover}-fill` (and `-toolbar-fill` for the
  strip) in `bento-tokens.css`, each weighted so its tint over `--bento-brand-bg` matches the solid it
  replaced within about 3 RGB steps in light and dark (field: none, since the old fill was the page
  colour itself, so its outline alone marks it; toggle 90% and 92%). Mux's own defaults are overridden
  where Mux has a property (`--muxui-field-bg` on `.bento-bookmarks` and on the popover) and by a
  scoped rule where it has none (the selected `ToggleButton`, the `SearchField` input, whose dark rest
  fill ignores `--muxui-field-bg`). Opaque on purpose: the page (`--bento-brand-bg` on `html`, `body`,
  `#root` and `.bento-bookmarks`, which must cover the browser underneath), the inspector and the
  drawer where they overlay the content (below 1,100 px), and the floating layers whose content must
  not show what is behind them (menus, the popover, toasts, the drag ghost). Colour fills (the
  workspace accent, danger) are not neutral and stay solid. Check a change by reading
  `getComputedStyle(...).backgroundColor` (and `::before` and `::after`) of every element in the
  three components' Ladle stories at rest, hovered and pressed, in light and dark: no alpha-1 neutral
  should be left outside that list.
- **Tokens.** Dimensions come from `--bento-bookmarks-*` tokens in `bento-tokens.css`, shared by the
  view, the popover and the toolbar: `-tree-width`, `-inspector-width`, `-drawer-width`, `-bar-height`,
  `-search-width`, `-toast-width`, `-tile-min-width`, `-tile-icon-size`,
  `-tile-slot-size`, the list's column tracks `-col-{name,address,tags,date,count,folder}`,
  `-favicon-size`, `-row-min-height`, `-tag-input-min`, `-tag-dot-size`, `-tag-rest-min`,
  `-tag-more-room`, `-picker-width`, `-picker-tree-height`, `-chevron-size`, `-readonly-opacity` and
  `-dragging-opacity`, `-cut-opacity`. The track variables replaced the fixed column templates
  (`-list-columns*`), which are deleted. The prototype's space and group colours
  (`--bento-bookmark-color-*`) are gone, because Places has no colours. Tag colour came back only as
  the display-only hue dot above, read from Mux's TagGroup tokens rather than a Bento palette.
- **Reorder settle.** `[data-bm-flipping]` carries a `transform` transition on the `reveal`
  role; `flip.ts` ends it with `afterMotion({ properties: ['transform'] })` and skips it under
  reduced motion. This and the tree chevron's rotation and the drawer rows' save button have
  `[data-bento-mode-fade]` twins in `theme/document-base.css`, because their own transition lists
  would otherwise replace the document-wide colour fade.
- **Mux gradient residual.** A selected `ToggleButton` under the pointer (the Grid and List toggle,
  the Info toggle) tints with a gradient over an unregistered custom property, so it does not
  cross-fade with the theme; it is listed in `MUX_GRADIENT_RESIDUAL` in
  `scripts/mount-fade-css.test.mjs`.

### Bookmark popup and bookmarks toolbar

The save popover and the toolbar's menus (`components/BookmarkPopup/`, rendered by the
`bookmarks-popup` overlay document) and the toolbar row (`components/BookmarksToolbar/`, rendered by
the `bookmarks-toolbar` frame) use Mux `Popover`, `Menu` (Root, Popup, List, Item, Submenu,
Separator), `TextField`, `SelectNative`, `Button`, `IconButton`, `Text`, `Toolbar` and `Separator`.
Their conventions:

- **A popup anchors to an invisible trigger at the asking button's rect.** The overlay frame covers
  the window and is transparent, so the popup document gets the rect of the button that asked
  (already in window coordinates) and places a `Popover` `trigger` Button or a `Menu` anchor there
  (`.bento-bookmark-popup__anchor`: fixed, `opacity: 0`, `pointer-events: none`, and
  `min-block-size: 0` because a Button keeps a control-size minimum height, which would put the
  popover that much below the asking button). Mux then positions the popup against it. Popovers
  and menus stay modal, so a press anywhere outside lands on Mux's underlay in the popup document
  and dismisses it. The save popover's `offset` is the 4px sidebar menus keep from their trigger,
  plus the 4px the sidebar star sits inside the address row, plus the 1px Mux's Popover takes
  back from a bottom placement.
- **Esc runs before Mux and after it.** Mux closes a popup on Esc only while the focus is inside it
  and stops the event there. The save popover captures Esc on its content first, because Esc must
  drop an unsaved name before the close (Mux's close would otherwise commit it on the way out);
  `useEscape` in `parts.tsx` is the bubble-phase fallback for an Esc that nothing inside handled,
  such as the focus still being on the page behind the overlay.
- **Folder is a `SelectNative`.** The popover sits in a transparent overlay frame; the platform select
  keeps its own popup and its keyboard behaviour there, where a Mux `Select` would be a second popup
  layer inside one. Its options are every folder in tree order, indented with non-breaking spaces
  (a native option collapses ordinary leading spaces). Name is a `TextField` that commits on Enter or
  blur.
- **Tags are a `TextField` and plain tokens.** The popover's tag field is an input, the current tags as
  removable tokens (a `Text` and an `IconButton`, `.bento-bookmark-popup__token`; the view's own tag field is now a
  `TagGroup`) and up to five suggestion `Button`s. The rules (what adds, removes and suggests) are in
  `tagTokens.ts`, so the component only draws them.
- **The popover is a raised surface, not Mux's inverted one.** `.muxui-popover.bento-bookmark-popup__edit`
  repaints the surface, border and text colour as the Private band note does.
- **Its form text is text-xs, the sidebar's tab row and address field size.** Mux has no control
  size below `sm`, and at `sm` a `TextField` or `SelectNative` still sets its value in body size
  (16px). The popover sets `--muxui-field-font-size` to `text-xs-font-size`, and sets the labels
  (`.muxui-field-label`, which ignores `--muxui-field-label-font-size`, and
  `.muxui-select-native__label`) and the buttons to `label-xs-font-size`. Control heights stay the
  `sm` 32px, the address row's height.
- **Mux `Toolbar` as a bare row.** `Toolbar` brings a bordered, padded surface and restyles its
  direct `Button` children with a compact intent (`.muxui-toolbar > .muxui-button`: body-size
  text, a taller box). The toolbar overrides the surface (`border`, `border-radius`, padding,
  `background`) and puts the trailing "Bookmarks" button in a wrapper (`.bento-bookmarks-toolbar__end`)
  so every button is styled alike. Mux's own small button is taller than the 30px bookmarks row, so
  the buttons set `height` and `min-block-size` to `--bento-control-size-sm` (24px) with
  `padding-block: 0`. The document paints nothing: chrome draws the rounded strip behind and around it
  (the panels' corner radius, lined up with the panels; `bento-shell-mount.css`, "The Bento bookmarks
  toolbar") and clips the row, with Firefox's own padding on the toolbar zeroed, so the row's
  `padding-inline` (`--muxui-semantic-layout-inset-tight`) is the buttons' inset from the strip's
  rounded ends and the first icon clears the corner arc.
- **A separator is a Mux `Separator`.** A Places separator is a vertical hairline in the row
  (`.bento-bookmarks-toolbar__separator`) and a `Menu.Separator` in a menu.
- **Overflow is measured, not guessed.** The entries and the overflow button are always in the row.
  An entry that does not fit gets `data-bm-out`: absolutely positioned, `visibility: hidden`, out of
  the tab order, but still laid out, so its width can be measured again when the window grows.
  `model.ts` (`visibleEntryCount`) turns the measured widths into how many fit, a `ResizeObserver`
  on the row re-measures, `splitToolbar` moves a separator that would end the row out with the rest,
  and the overflow menu lists the entries that did not fit.
- **Pressed state follows the popup, not the click.** The popup document tells the other shell
  documents which popup is open on `bento-bookmark-popup-bus`, and a button shows
  `data-bm-pressed` (`--bento-surface-active`) and `aria-expanded` while its popup is up, so a
  refused open never leaves a button pressed.
- **States are colour-mix tints.** This is the fill rule of the Bookmarks view above, which also
  covers the popover's form fields (`--muxui-field-bg` set to `--bento-bookmarks-field-fill` on
  `.bento-bookmark-popup__edit`; the popover and the menus stay opaque, being floating). The strip's fill is a `color-mix` (`--bento-bookmarks-toolbar-fill`),
  so the toolbar's ghost buttons set Mux's `--muxui-button-background-hover` and
  `--muxui-button-background-pressed` to `--bento-surface-hover` and `--bento-surface-active`, both
  `color-mix` tints of `--muxui-semantic-color-neutral-90`, and the open and pressed states paint `--bento-surface-active`.
  Mux's own ghost press (5%) is lighter than its hover (10%) and mixes a different colour.
- **Tokens.** `--bento-bookmark-popup-width`, `--bento-bookmark-popup-menu-max-width` and
  `--bento-bookmarks-toolbar-button-max-width` in `bento-tokens.css` (and
  `--bento-sidebar-top-inset` there, the sidebar's first row's top inset, shell-sized, which chrome
  reads for the top of the strip); a page icon and the folder glyph reuse
  `--bento-bookmarks-favicon-size` (`.bento-bookmark-favicon`).

### Pruning Mux component CSS

The package has one stylesheet for all components. `mux-css-prune.ts` removes the
rules that need a class from a component family the finished bundle does not
name, using only the public `styles.css` and the built chunks and pages:

- A family in `MUX_UNUSED_COMPONENT_CLASSES` is pruned only when no JavaScript
  chunk or HTML page contains its class prefix. Mux writes a component's class
  names as literals in the component's own code, and Rollup keeps that code only
  when Bento can reach the component, so a literal in the bundle keeps the family.
  Bento's own hard-coded `muxui-*` classes count too. Adding a component to
  Bento therefore needs no change here.
- Selector lists are narrowed to the alternatives that do not need a pruned class.
  A class inside `:not()`, `:is()`, `:where()`, `:has()` or an attribute test, a
  rule with nested rules, and every other at-rule stay.
- After pruning, every `muxui-*` class (or built-name prefix such as
  `muxui-tree-`) that the scripts name must still have a rule, or the build fails
  and names the family to remove.

Do not list a family whose classes Mux composes only at runtime (`muxui-${name}`
and `muxui-text--${variant}-${size}`: grid-list, listbox, menu, text), or one whose
literal lives only in shared code: the literal check cannot see those. The
Calendar base class is built that way, but its parts (`muxui-calendar-grid`,
`-cell`, `-header`) are literal in the same code, which the prefix check sees.
Check an entry against the Mux source (`grep -n "muxui-<family>"
node_modules/@muxui/react/generated/*.mjs`) and keep it only if the component
writes its class names literally. The first 28 families listed cut the shipped
`style.css` by 118 kB raw and 12.6 kB gzipped. On 2026-11-15 the list grew to 47
(Activity, Button group, Code block, Color area, Color field, Color mode toggle, Color
picker, Color swatch picker, Data diff, Header nav, Input tags, Message, Payment input,
Prompt composer, Sidebar, Table, Tag group, Token field, Virtualizer), which cut a
further 119 kB raw and 13.1 kB gzipped from the `@muxui/react@0.1.0-rc.6` package
stylesheet (the shipped `style.css` went from 94.48 KB to 83.45 KB gzipped with the dead
shell CSS removed in the same change). Grid list stays off the list: its class is
composed at runtime. Text area stays off it too: the bookmarks inline editor renders
`TextArea`. The prefix match is whole-token, so `muxui-button-group` and
`muxui-color-swatch-picker` do not touch `muxui-button` or `muxui-color-swatch`. A rule
whose only Mux class sits inside `:where()` (for example `:where(.muxui-sidebar__nav-toggle)`)
is not pruned, because the pruner reads that class as optional. Unit tests check that every
entry matches the public stylesheet, so a Mux rename shows up as a failure.

## CSS and tokens

Component rules belong inside the owning CSS layer and use scoped component
selectors. The layer order is the `@layer` statement in `theme/muxui.css`; add a
new `bento.*` layer there, after `bento.mode-fade` (the flip fade's `!important` transition
rule wins by being first; a layer before it would let that layer's own `transition: none
!important` stop colours fading). No Bento rule out-ranks that rule. Mux's own `!important`
transition rules are in the `muxui` layer, which precedes every `bento.*` layer, so they win while
the fade is running (in a normal-motion session only the toggle button group's label, in Welcome;
its content is a descendant and fades). Keep global selectors away from semantic elements and overlay
internals. Use public Mux semantic roles for new theme decisions and Bento
tokens for product-specific behavior. Read the public Mux tokens directly: there
is no short-name alias layer.

```css
@layer bento.components {
  .my-component {
    color: var(--muxui-semantic-color-neutral-90);
    background: var(--muxui-semantic-color-neutral-5);
    border-radius: var(--muxui-reference-dimension-radius-s);
    box-shadow: var(--muxui-reference-effect-shadow-m);
  }
}
```

### Token names

Bento used to generate a bridge of short names (`--neutral-*`, `--color-*`,
`--space-*`, `--radius-*`, `--shadow-*`, about 700 of them) that pointed at the
public Mux tokens, with a cap on new uses. It was removed on 2026-12-05: Bento CSS,
chrome CSS, patches and the about: page generator now read the Mux token each name
pointed at (`--neutral-90` became `--muxui-semantic-color-neutral-90`, `--color-60`
became `--muxui-semantic-color-color-60`, `--space-s` became
`--muxui-reference-dimension-space-s`, `--shadow-l` became
`--muxui-reference-effect-shadow-l`). The removal was checked to change no computed
value: every read resolves to the same value in every theme and mode, and the Ladle
stories' computed styles are unchanged. Two changes: a chrome document whose root
lacks the theme attributes now gets Mux's unscoped values where the short names
computed to nothing, and, intended, patch core-ui/12's
about:preferences overlay reads `--muxui-semantic-effect-scrim` (48%) in place of
the 72% `--scrim-strong`.

Nine Firefox design tokens keep Firefox's names in chrome, because Firefox's own CSS
reads them (see [chrome-tokens.md](chrome-tokens.md)): `--font-size-root`,
`--font-size-small`, `--space-large`, `--space-medium`, `--space-small`,
`--space-xsmall`, `--space-xxsmall`, `--text-color` and `--popup-border-color`.
Shell CSS does not read them.

### Undefined token reads

`var(--x)` with no fallback is invalid at computed-value time when nothing declares
`--x`, so the property silently falls back to its initial value (a transparent
background, a square corner). `pnpm run lint:tokens` (CI, extensions-checks job) fails when
shell CSS reads such a name. Declared means any `--x:` in the shell CSS (generated
presets and `bento-tokens.css` included) or in the public `@muxui/react`
`styles.css` and `themes-apca.css`; a `var(--x, fallback)` read is allowed, which covers
properties components set from JS. Native chrome CSS under `src/browser` is not
scanned. The same command fails a `bento.*` cascade layer that the root-level
`@layer` statement in `theme/muxui.css` does not list, and layer CSS it cannot
read (see `docs/technical/theming.md`).

When a read names a step that does not exist (the neutral ladder is 5, 10, 12, ...,
100; the radius ladder is none, xs, s, m, l, xl, 2xl, full), take the nearest real
step and prefer its public semantic role. The former welcome
tray and privacy summary (replaced by the selectable tiles above) used
`--neutral-0`, `--neutral-6` and `--neutral-8`; they were moved to
`--muxui-semantic-surface-background` (neutral-5) and
`--muxui-semantic-surface-raised` (neutral-10), the same surfaces the Mux dialog
and its page use. PanelTrailer favicons used `--radius-2xs`; they now use
`--muxui-semantic-shape-radius-xs`, the smallest radius, as an earlier fix of the
same typo did (`ee95ebe5`).

Add a missing reusable value to `bento-tokens.css` before using it. Avoid raw
colors, durations, easings, or unexplained dimensions. Pair a tinted surface
with its foreground role. Keep the browser-standard root contract of
`1rem = 16px`.

Contrast is fixed to `standard` (`themeScope.ts`, `useFirefoxTheme.ts`,
`public/boot.js`), so Bento drops every rule that requires
`data-muxui-contrast='more'` instead of shipping unreachable CSS. The shell build
removes them with the `stripContrastMore` PostCSS plugin
(`extensions/bento-shell/contrast-more.mjs`), which only removes a selector that
tests the attribute at its top level; `:not(...)` forms and standard-contrast
rules stay. A rule with nested rules is never removed or rewritten, because a
nested `:not(&)` is still reachable and `&` takes its specificity from the whole
parent selector list. A `@layer name { }` block the plugin empties becomes
`@layer name;` so the layer keeps its place in the layer order. `scripts/sync-theme-presets.mjs` and
`scripts/generate-chrome-tokens.mjs` no longer emit those blocks. Mux keeps them
upstream, so adding a contrast setting later means removing the plugin and
restoring the generator selectors. Do not add `contrast='more'` styling in
Bento CSS while the plugin is active; it would be stripped.

Firefox-owned chrome cannot import React components. Map native variables in
`bento-chrome-theme.css` to the public Mux tokens from
`bento-chrome-tokens.css`; keep the existing `data-bento-theme` and
`data-color-mode` hook boundary. Chrome loads one theme sheet per document from
`bento-chrome-themes/` (see [chrome-tokens.md](chrome-tokens.md)).

The prior design-system customization notes were folded into this guide during
the Mux migration. New code follows the public Mux API and the Bento-owned
layers above.

### Motion

Bento defines no motion tokens. Every transition and animation Bento writes, in
shell CSS, chrome CSS (`src/browser/base/content`), inline style strings in the
mount script and React `style` objects, reads the Mux `--muxui-semantic-motion-*`
tokens, so the durations and curves live in one place and a Mux theme can change
them. `pnpm run lint:motion` (CI, extensions-checks job) fails on a raw time, an easing
keyword or function, or a retired `--bento-duration-*` / `--bento-easing-*` read in
those files (scope and limits are in the header of `scripts/check-motion-values.mjs`).
The one `var()` that is not a Mux token is `var(--bento-mode-fade-delay)`, the registered
`<time>` that holds a prepared mode flip's transitions until its time: the check accepts it as
`transition-delay` or as the delay of a `transition` item that already has its Mux duration
(`color var(--muxui-semantic-motion-state-transition) var(--bento-mode-fade-delay)`), and
rejects it as a duration, an easing, in an animation, or as a bare time in a `transition`
item. The other whole `transition` item it accepts is `var(--bento-mode-fade-colours)` (or
`--bento-mode-fade-colours-inherited`, the same list without `color`), the colour list the flip
fade's generated twins read after a rule's own non-colour entries (below); it is accepted only as
a complete item.

Mux paint that the mode flip must fade is re-expressed over a registered `<color>` carrier on the
element that paints it, because a gradient stop or a pseudo-element colour over an unregistered
custom property changes when the flip is prepared (Mux is not edited; the carriers are listed in
the fade rule of `theme/document-base.css`): `--bento-placeholder-fg` (every `input` and
`textarea` takes Mux's `--muxui-field-placeholder-color` into it in `bento.tokens`, and
`::placeholder` reads it; a Bento field with its own colour sets it on itself, and the
`::placeholder` rule must set `--bento-placeholder-fg: inherit` itself, because a pseudo-element
does not inherit a non-inherited registered property and would otherwise read `transparent`),
`--bento-switch-hover-tint` (the hovered, unchecked switch's tint in the Settings palette, same
selector and value as Mux's rule), `--bento-card-tint` (the workspace theme picker's `Card.Button`
hover and pressed tint, reproducing Mux's outlined rules over the carrier; the percentages are
compared with the installed Mux stylesheet by `scripts/mount-fade-css.test.mjs`),
`--bento-search-result-actions-bg` (`TabList.css`) and `--bento-row-hover-fill` (the sidebar tab
and folder rows' instant hover fill, registered in `TabRow.css` and set on each row from
`--bento-surface-hover` whether hovered or not). A new override of that kind needs a carrier,
an entry in the fade list and a test (`scripts/mount-motion.test.mjs` keeps a gradient scan and the
carrier list; `scripts/mount-fade-css.test.mjs` scans the installed Mux stylesheet for gradient
rules over unregistered custom properties, so a Mux upgrade that adds one on a component the shell
imports fails until it has a carrier or is recorded as residual). Residual in Mux components
(rendered, not carried): a selected standalone `ToggleButton` hovered (Welcome only) and the icon
picker's `Tabs` overflow edge buttons.

Transitions that Bento CSS declares for something other than colour (opacity, transform, width,
margin and so on) are kept during a mode flip by generated twins, not by hand. The flip fade's
catch-all would otherwise replace the element's whole `transition` list and cancel a running
motion. `node scripts/fade-twins.mjs` rewrites the generated regions of `theme/document-base.css`
and `bento-chrome-theme.css` (between `fade-twins:begin` and `fade-twins:end`) from every Bento
rule that declares a non-colour `transition`; run it after adding or changing one, and
`scripts/mount-fade-css.test.mjs` fails CI when a region is stale. The twins do not cover Mux
components' own non-colour transitions (popups, tooltips, backdrops, switch thumb, select arrow,
progress fills): a Mux popup that is entering or leaving at the moment of a flip jumps to its end
state.

Rules:

1. Reference only `--muxui-semantic-motion-*` tokens. No fallback inside the
   `var()`: an unset token makes the declaration invalid, which means no motion
   rather than a wrong one.
2. Use a role as a pair: the composite `--muxui-semantic-motion-<role>-transition`
   (a duration and its easing) as a `transition` or `animation` value, or the
   matching `<role>-transition-duration` and `<role>-transition-easing` for
   longhands. Never combine one role's duration with another role's easing.
   A role that ships a spring (`reveal` does) also has
   `<role>-transition-spring-duration` with `<role>-transition-spring-easing`, a
   sampled `linear()` spring (reveal: 400 ms, bounce 0). That same-role pair is
   allowed in place of the plain pair, for geometry that should settle like a
   physical object. Time the `state` fades that accompany it from
   `<role>-transition-spring-visual-duration` (reveal: 200 ms, when the spring has
   covered about 97% of the move), not from the 400 ms tail (the import card morph
   below is the deliberate exception). A hide or hand-off
   that must wait for the geometry to finish (a `visibility` step) runs the spring
   duration, tail included.
3. Pick from the roles below. Delays and staggers are `calc()` fractions of the
   token's duration (`calc(var(--muxui-semantic-motion-progress-sweep-duration) / 12)`).
4. Script never copies a duration as a number. Code that has to act when motion ends
   (hide a host after its fade, drop a row after its removal transition) calls
   `afterMotion` (`extensions/bento-shell/src/motion/afterMotion.ts` in the shell,
   `measureMotion`/`afterMotion` in `bento-shell-mount.js`, same contract), which reads
   the time from the element's computed style after the styles that start the motion
   are applied.

Roles (values are the installed Mux rc.7 defaults; they change with Mux, not in Bento):

| Role             | Use in Bento                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Default                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `state`          | Colour, border, shadow, opacity of controls and indicators (hover, focus ring, active marker, workspace fade, sidebar card hover); the anchored address bar's result list, which fades in after the grow's visual duration; the hosted light/dark mode presentation, which uses one native old-root opacity image on the computed state pair while underlying colours/carriers settle instantly (`data-bento-mode-fade="settle"`); generated twins preserve geometry and opacity motion, including the highlight's 125 ms geometry and 250 ms opacity; standalone previews keep the local colour fade (see [theming.md](technical/theming.md#mode-flip-fade)); the sidebar action bar highlight's fade; the palettes' one row highlight sliding between rows at half duration (`RowHighlight.css`) and the Settings slider's drawn thumb and fill for key presses and track clicks, not while dragging (`SettingsPalette.css`) | 250 ms spring; palette geometry 125 ms                                                   |
| `interaction`    | Not used by Bento CSS today (the palettes' row highlight moved to `state`); Mux's own components use it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 150 ms, `ease`                                                   |
| `reveal`         | Geometry and appearance that follows a layout change: sidebar collapse and expand slide, hidden-sidebar slide-over, panel enter and reorder settles, header collapse, pinned rail, workspace slide, sidebar card enter; its spring pair drives the sidebar Search peek and field, the sidebar collapse, expand and hide push, the hidden-sidebar edge-hover slide-over, the onboarding-to-import card morph and the address palette's grow from the sidebar row (`clip-path`, with its elevation's `transform` and `opacity`); the Bookmarks toolbar's show and hide (its strip's `height` and top margin, the strip container's top margin that the panels follow, on the spring pair, and the buttons sliding in on the plain pair, `bento-shell-mount.css`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 200 ms, `ease-out`; spring pair 400 ms (visual 200 ms), bounce 0 |
| `dismiss`        | Something leaving: tab row removal, panel close fade, startup veil, sidebar card exit, the Bookmarks toolbar's buttons sliding up and fading out on a hide                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 120 ms, `ease-in`                                                |
| `modal`          | Overlay hosts and scrims fading in and out, the address bar popup, and the sidebar address row's border fading with it (`SidebarAddressBar.css`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 180 ms, `cubic-bezier(0.16, 1, 0.3, 1)`                          |
| `modal-dismiss`  | Modal exit; Bento does not use it today (the overlay hosts fade in and out on `modal`, and the Bookmarks view host has no transition)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 120 ms, modal easing                                             |
| `content-resize` | Content that changes size; Bento does not use it today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 600 ms, `ease`                                                   |
| `progress`       | Progress updates; loops use `progress-spin-duration` (1000 ms), `progress-sweep-duration` (1200 ms) and `progress-travel-duration` (1500 ms) with `progress-easing` (`ease-in-out`) or `constant-easing` (`linear`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | per token                                                        |

Loops: the panel loading spinner (`spin` with `constant-easing`, dash arc with
`sweep` and `progress-easing`), the startup veil pulse and the tab list shimmer
(`sweep` and `progress-easing`, the second bar staggered by a `calc()` twelfth of
the duration), the audio note particles (`travel` with `constant-easing`; the
reduced-motion variant runs on `spin`).

Pairs that must stay in lockstep use the same role: every part of the sidebar push
(the host, the shell frame's counter-translation, the page group, the bookmarks
toolbar, the divider, Back/Forward/Reload and the band in `bento-shell-mount.css`, and
the hidden sidebar's edge-hover slide-over that follows it) is the `reveal` spring pair
(400 ms, no overshoot), and the strip itself never fades. With no side panels a collapse or
expand animates the registered number `--bento-sidebar-push-progress` on that same pair
instead of `transform` keyframes, so layout and every moving part share one main-thread
clock. The rail colour is the one
fade: in a collapse or expand the toolbar's sidebar-side colour (the registered
`--bento-toolbar-left-bg`), the host's background, the chrome divider line (to transparent)
and the host's edge line (opacity) run on the same pair, and the shell's rail-look
backgrounds (`railTransition.css`, only while `data-bento-rail-transition` is present) do
too; a hide, a show, boot, reduced motion and theme changes switch the colour at once (a light
or dark mode flip is separate: it fades every colour of every Bento document together on the
`state` pair, see Mode flip fade in [theming.md](technical/theming.md#mode-flip-fade)). The
footer fades the registered, inherited `<color>` property `--bento-footer-fill` (`app.css`)
rather than its `background-color`, because its backdrop pseudo-element paints the same
property and `background-color: inherit` on a pseudo-element does not follow a transition
through a real-time fade. The workspace slide
(`TabList.css`), the main panel width one-shot and the panel enter are `reveal` too.

The settled sidebar footer keeps a transparent 1 px top border for layout and paints
its separator with a pointer-transparent `::after` background over that border (`app.css`).
It reads the same `--bento-sidebar-divider-color` and takes the shared mode-fade transition;
a native footer border held and jumped in isolated window capture while this background
updated with the fill. During collapse and expand, hide that separator while the existing
choreography owns the separate `::before` rising backdrop and border. Keep these colour roles
separate so a concurrent mode fade cannot interpolate divider colour into the full backdrop.

The sidebar collapse and expand choreography (`extensions/bento-shell/src/sidebar/railTransition.css`,
the "Cascade" direction) runs inside that push while the shell document stays put and
the strip's edge wipes over it. It animates only `translate` and `opacity`, keyed on
`data-bento-rail-transition` on `<html>`:

- Moves (the workspace avatar, the list region and the scroller as it rises over the
  address bar, the New plus, each tab and folder row and its favicon or icon, the
  active row's retracting tail, the pinned panel rail and the main column's shift, the
  footer buttons, and the footer backdrop that rises with the divider) are the `reveal`
  spring pair at `calc()` 0.6 of its duration, so a staggered move still ends inside
  the slide. A collapse moves to the measured rail places and holds them until the
  rail layout replaces it; an expand starts at them and moves back. The exception is the
  Search square's across move (and the open search field's): it travels 150 to 250 px
  against 15 to 30 for the other items, so it takes the whole spring pair with no delay,
  like chrome's slide of the host, and keeps a constant 8 to 10 px gap to the strip's edge
  (its down move stays at 0.6, with the list region).
- Fades (the workspace name, the New label, row titles, the switcher's fill and ring,
  folder outlines, the pinned and folder band, the
  address bar's fold, pinned panels) are the `state` pair. Trailing controls (the
  switcher chevron, Search, row buttons and audio controls, an open search field,
  sidebar cards) leave on the `dismiss` pair in a collapse and return on `state` in an
  expand, after `calc()` 0.3 of the spring duration (titles after 0.15).
- The switcher trigger's ring is Mux's button shadow (`--muxui-button-shadow`: in a Mux
  that sets one, an inset 1px edge and a faint drop shadow on the neutral button; none in
  the npm rc.1). The trigger does not move during a phase, so its own shadow would stay at
  the expanded box and hang around the avatar's rail place until the settle, and appear at
  once in an expand. For the phase the trigger's `box-shadow` is `none` (except under
  `:focus-visible`, so Mux's keyboard focus ring survives) and its fading fill layer
  (`::before`, same box) paints `box-shadow: var(--muxui-button-shadow)`: the custom
  property is inherited, so the layer draws whatever shadow Mux sets for the trigger's
  state, and the ring fades with the fill on `state`. Do not copy the value into a Bento
  property; follow Mux's. In the settled rail the trigger has `box-shadow: none` too (the
  rule excludes `:focus-visible`, which is unlayered and would otherwise beat Mux's layered
  focus ring).
- A private window's band takes no part in the moves and fades: its glyph's start inset
  (rail width minus glyph size, halved, from tokens) is the same in both layouts, and its
  text keeps full opacity and starts at the rail's edge, so the strip's edge clips and
  reveals it. Only its slot's stacking is lifted for the phase.
- Staggers are `calc()` fractions of the spring duration in units of 1/32: the
  switcher 0, the address bar and the list 1, New 2, then the rows from 3 by their
  visible position (capped at 11, so the last collapse move ends by 0.95 of the
  spring), and the footer buttons one unit apart, the toggle first in a collapse and
  last in an expand. The header units are fixed in the stylesheet. The row and footer
  delays depend on the scroll position and the phase, and the motion check allows no
  `--bento-*` variable in an animation value, so `railLayout.ts` writes them at the
  phase start as inline `animation-delay: calc(var(--muxui-semantic-motion-reveal-transition-spring-duration) * <fraction>)`
  on each row wrapper, title and trailing group (a row's other parts take the wrapper's
  through `animation-delay: inherit`) and clears them at the end. That is the only
  script-written motion value; it names the Mux token and a literal fraction, never a
  time.
- The end of an expand is `afterMotion` on a timer-only `bento-rail-hold` animation of
  one spring duration on the app root; a collapse ends on the viewport snap, with the
  same animation at twice the spring duration as a fallback.
  The sidebar Search peek group is one `reveal` spring pair: the trigger's width, the
  action highlight's `left` and `width`, the closed field row's `margin-inline-start`
  and `padding-inline-start` (which is also the field's open and close growth) and the
  clear button's open `scale`; the New button follows through flex, and the closed
  overlay's `visibility` hide runs the same spring duration. The closed field row's
  fade waits the spring's visual duration; the other fades stay on `state`.
  The anchored address palette's grow (`AddressBar.css`, `useAddressBarGrow.ts`) is the
  `reveal` spring pair on the popup's `clip-path`, from the sidebar row's box to the full
  popup; the clip values are literal pixels written by script, since a `var()` inside a
  compositor value grades C-tier in MotionScore. The elevation sibling's `transform`
  (a scale from the row's box to full size, literal numbers) and `opacity` run on the same
  spring pair with no delay, so its box is the clip's visible box every frame; a delayed or
  full-size shadow leaves the page showing through the clip's spring tail. The results list
  fades on the `state` pair after `reveal-transition-spring-visual-duration`, and the
  chrome host fade (`modal`) stays the open and close. Reduced motion opens at full size.
  The onboarding-to-import card morph (`bento-migration-host.css`) is a `reveal` spring
  pair too: the card's `left`, `top`, `width`, `height`, `border-radius` and
  `border-color`, and its sheen layer's `opacity`, run on the spring duration and easing
  (400 ms, no overshoot). The wizard content fades in on `modal` after a delay of
  `calc()` 0.4 of the spring duration, 160 ms, and out on `dismiss` on the way back.
  The 160 ms delay is deliberately later than rule 2's advice to time accompanying fades
  from the 200 ms visual duration (0.4 of that is 80 ms, what the plain `reveal` pair
  gave before): it was picked from a side-by-side prototype and is kept.

A fraction of a role is `calc()` over its duration token, as a delay or a shorter
phase: the collapse choreography's 0.6 moves and 1/32 staggers above, the import
wizard's 0.4 delay. There is no Bento token for one, and the motion check allows no
`--bento-*` variable in a `transition` or `animation`.

Timing consequences of the default values worth knowing when comparing with an
older build: the workspace slide runs 200 ms (was 260 ms), the focus ring settles in
120 ms (was 350 ms), the sidebar footer cross-fade is gone (the footer buttons move into the rail's column instead), the pinned
rail's `all` transition is 200 ms (was 300 ms), the hidden-sidebar slide-over is
the 400 ms spring (was 200 ms, and 160 ms before that) and the skeleton shimmer is 1200 ms (was 1400 ms).

Chrome-only notes:

- The chrome sheet gets the Mux tokens through `bento-chrome-tokens.css`, so chrome
  CSS and the inline styles in the mount script use the same names. The three overlay
  hosts declared in `browser-box.inc.xhtml` (palette, merge palette, confirm) have no
  inline transition any more: `bento-shell-mount.css` gives them
  `opacity var(--muxui-semantic-motion-modal-transition)`. Hosts the mount script
  creates carry the same value inline.
- `--drag-drop-transition-duration` (a Firefox custom property used by customize
  mode) is set to `--muxui-semantic-motion-reveal-transition-duration`.
- Keep property names literal in inline strings: the drag code checks
  `style.transition.includes('transform')`.

### Address palette grouped recents

`AddressBar` uses public `CommandPalette.Section`, `SectionHeader`, `ItemContent`
and `ItemMeta` for its empty-input groups, with sentence-case group titles
("Recently closed", "Recent history", "Top sites"). Every row is Mux's one-line
palette row (40px, `--muxui-command-palette-item-size`); the recents-only list
modifier only removes the section margins and tightens the section headers. In
every address list the title is capped at half the row (`max-width: 50%`, no
shrink), so a long title ends in an ellipsis and the URL or action after it always
shows. Timestamp metadata uses tabular numerals and the existing sidebar-row
height for alignment; focused closed rows reveal their Reopen text. The shared
`useRowHighlight` still owns all hover/focus/pressed fills, and constrained lists
retain native scrolling.

The Settings and Merge palettes pass `scrim` on their `Backdrop`, because chrome
still dims the toolbar for them (`showOverlayToolbarScrim`); the command palette
and the address bar stay scrimless. Mux's `Footer` is a row of hints with no
`space-between`, so the Merge footer's Close takes the end with
`margin-inline-start: auto`.

The footer mode cycle and Settings mode preference rows carry Bento's
`data-bento-mode-control` marker. It preserves continuous shared-presentation
reversal during their own pointer/keyboard activity; ordinary control activity may
settle the cover. This marker adds no styling or Mux component behaviour.
