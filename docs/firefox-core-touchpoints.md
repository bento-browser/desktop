# Firefox Core Touchpoints

This file records vanilla Firefox core surfaces Bento modifies or relies on for
core browser functionality. Keep it current so future Firefox security and
feature updates can review the affected upstream surfaces deliberately.

## Policy

- Prefer `bento-shell`, `bento-tools`, and existing `bentoChrome.*` bridge APIs
  over new Firefox core edits.
- Touch Firefox core only when Bento functionality cannot be implemented through
  the extension and bridge layers.
- Update this file in the same change as any Firefox core touchpoint is added,
  removed, or materially changed.
- During a Firefox version update, review every active touchpoint below against
  upstream changes. Call out and fix regressions before treating the update as
  complete.
- Every upstream-private or upstream-internal Firefox member a touchpoint
  relies on (underscore and `on_*` methods, prototype patches, lazy chrome
  globals, module URLs, chrome DOM ids, event and markup contracts) has an
  entry in the firefox-compat registry. The table under
  [Private And Internal Firefox Members](#private-and-internal-firefox-members)
  is generated from it and is the source of truth for those members; the
  touchpoint entries below describe behavior and regression checks.

## What Counts As Firefox Core

Record changes or dependencies involving:

- `src/browser/**` and other `src/**` Firefox source files.
- `patches/**` files applied to Firefox source.
- `prefs/**`, `bento.json`, build config, or branding files when they alter
  Firefox behavior or core integration.
- Chrome XHTML/CSS/JS hooks that depend on Firefox internals such as `gBrowser`,
  `tabpanels`, split view, SessionStore, browser chrome events, key actors, or
  window tracking.

Do not record routine extension-only changes under `extensions/bento-shell` or
`extensions/bento-tools` unless they require a matching Firefox core behavior
change or depend on a Firefox core hook.

## Entry Template

Use this shape for new or changed touchpoints:

```md
### Short Name

- Status: Active | Removed | Needs review
- Last updated: YYYY-MM-DD
- Files or patches:
- Bento functionality:
- Vanilla Firefox surface touched or depended on:
- Why this cannot stay extension-only:
- Firefox update risk:
- Regression checks for future updates:
- Rollback or migration notes:
```

## Current Touchpoints

### Firefox 161.0 Upgrade Review (2026-11-29)

- Impact: broad review (10,814 upstream files; 24 patch paths and the tabbrowser
  split-view files changed). Firefox 161.0 (2026-11-24) fixes 110 CVEs, 59 rated
  high, none critical ([MFSA 2026-131](https://www.mozilla.org/en-US/security/advisories/mfsa2026-131/)).
  No CVE is in Tabbed Browser, Session Restore, Sidebar, DevTools, Preferences,
  Password Manager, Migration, Theme or Search; the nearest are Address Bar and
  Site Identity spoofing and a UI Events focus use-after-free. The verified
  160.0.1 and 161.0 bases were compared across every patch path, overlay
  destination (none changed), branding (`browser/branding/` unchanged),
  build/update integration, registry definitions and the split-view
  implementation.
- Patch stack: all 30 patches target the verified 161.0 base and every payload is
  unchanged after excluding generated headers and hunk context. Two needed merges:
  - core-ui/13 (about:logins): upstream renamed `top: 0` to
    `inset-block-start: 0` beside the patched `box-shadow`; resolved by keeping
    both.
  - core-ui/19 (theme-only input): `CaptureNewState` gains an upstream
    first-fragment early return (`IsFirstContinuationOrIBSplitSibling`) inside
    the patched loop; Git's three-way merge keeps `nativeThemeRoot` computed
    before the loop and the contract check after the duplicate-name check.
    Upstream also captures fragmented inline elements now
    (`HasNonInlineBoxFragments`); the root element is always a first fragment, so
    the old-capture latch on the root style frame still holds.
  Other upstream changes in patched files are context only: physical-to-logical
  property renames in `preferences.css` (core-ui/12) and the megalist and
  about:logins sheets, `resource_marker` wrappers in `mach_initialize.py` and
  `processhandler.py` changes (experiments/01; the shared `poll()` now asks the
  process again when its cached `returncode` is `None`, and `kill()`/`wait()`
  handling changes, while the patched `wait(timeout=30)`, `close_fds` and reader
  join lines are untouched), a test-crate path in
  `rust_commands.py` (experiments/02), and the last-tab window close moving into
  `#closeWindowForLastTabs`, which window-sync/03 keeps defaulting to false.
- Firefox-compat registry: 357 members. `gBrowser.discardBrowser` changed shape
  (see Chrome Panel Shell Mount); its pattern now matches the options object.
  `BASELINE` is 161.0 and 131 `at` lines moved.
- Decisions (maintainer, 2026-11-29): keep two upstream changes unpatched.
  - `browser.tabs.groups.alternateMenu` now defaults to true on release, so the
    native app menu the sidebar footer opens shows a "Tab groups" row (always,
    even with no groups) that opens Firefox's native tab-group list, and tab-group
    feature callouts anchor to the app menu button. Bento creates no native
    groups, so the list is normally empty; a group restored from a Firefox
    session would open as native-grouped tabs.
  - Profile import: `FirefoxProfileMigrator` now also copies `autofill.db` (saved
    addresses and cards) and sets the source's Rust autofill storage prefs; the
    Zen migrator in core-ui/09 inherits it. Chrome history import brings up to 5
    visits per URL (`browser.migrate.chrome.history.visit.limit`).
- Other upstream changes Bento does not override: `toolkit.profiles.machineID`
  (a salted hash of the Mac's platform UUID) is written to prefs at every startup
  for the profile-downgrade file, behind `MOZ_BLOCK_PROFILE_DOWNGRADE`; it stays
  local. `browser.fireButton.enabled` stays false, and its sanitizer now keeps
  pinned tabs. `brandings.ftl` adds `-firefox-enterprise-brand-name`, used only on
  the More from Mozilla pane. Copy tab URL and undo-close-tab commands are added
  with no default key. The native Bookmarks menu lists at most 500 entries per
  folder, and an overflowing query submenu renders 101 results (root queries are
  exempt), with a "show more in sidebar" item.
- macOS menu bar: `nsMenuBarX.mm` `performKeyEquivalent` no longer dispatches
  built-in shortcuts while a Gecko window has focus (the window's `<key>`
  elements handle them), and a shortcut assigned to a menu item in System
  Settings now runs from the menu without reaching Gecko or content
  (`nsMenuGroupOwnerX` marks such keys `data-has-system-shortcut`). Regression
  checks: Cmd+S (core-ui/07), Cmd+Shift+A (core-ui/22), Cmd+W and panel cycling
  from chrome and content, in a displayed window with trusted input.
- Native fullscreen: `browser-fullScreenAndPointerLock.js` adds
  `_onWindowMouseOut`, which hides the fullscreen toolbox when the pointer leaves
  the window, and `nsCocoaWindow.mm` waits for the window to become visible
  after a native fullscreen transition (`mIsWaitingForFullscreenVisibility`)
  before reporting it unoccluded, dispatching an occlusion event when that wait
  ends. The occlusion state feeds `document.hidden` and so
  `gBrowser.on_visibilitychange`, which the mount script overrides to keep
  split-view panels active. Regression checks: enter native fullscreen with
  several panels open, switch applications during the transition, and move the
  pointer from the toolbar onto another display; panels must stay painted and
  the toolbox must reveal.
- Build: `jar.mn` files are now expanded into ordinary installs by the mozbuild
  emitter (`MOZ_JAR_MAKER_FILE_FORMAT` is gone); the built-in add-on directory
  layout, symlink sync and `check-import-output` are unchanged. Rust minimum
  rises to 1.95.0, which `rust-toolchain.toml` already pins; Clang, the macOS SDK
  (26.5) and the 11.0 deployment target are unchanged. Packaging still needs the
  Clang 22 `llvm-strip` (same `macosx64-aarch64-clang-22` alias, 22.1.8).

Built-app evidence (macOS arm64 dev, 2026-11-29, BuildID 20261129164042 after the
post-package rebuild): bundled headless smoke and the panel suite pass, with
browsing context ids unchanged across the main-tab switch;
`BentoFirefoxCompat.check()` reports 99 probed, 0 missing, 1 deferred. The about:
page token map test passes against the 161.0 source. The dev `.mac.tar` package
passes `artifacts:check`: bundle id `app.bentobrowser.bento`, both built-in add-on
manifests in `browser/omni.ja`, a byte-identical uBlock XPI, `precomplete`, no
updater and no symlink into a checkout. Configure has `--disable-release`,
`--disable-updater` and `--enable-macos-target=11.0`; `MOZ_UPDATER` is absent,
`MOZ_UPDATE_CHANNEL` is `bento`, the binary is `minos 11.0`. Not run: the release build, signing, notarization, the macOS menu-bar
shortcut checks above, slept-tab close succession, last-tab close, native
transitions, DOM fullscreen, the Bookmarks menu, and the first-run import round
trip.

| Touchpoint | 161.0 source finding and required validation |
| --- | --- |
| Chrome Panel Shell Mount | Split-view review in its entry: no split-view body changed; `discardBrowser` options and the slept-tab `[discarded]` attribute. Panel suite passes. |
| Core UI/Window Sync | window-sync/03 keeps Bento's last-tab default through `#closeWindowForLastTabs`; window-sync/04 applies to the restructured tab context menu. Check closing the last tab by hand. |
| Native Theme-Only Input | core-ui/19 merge above. Trusted input not established. |
| Native No-Scroll Root Capture | `nsDisplayViewTransitionCapture` gains a root no-merge rule and WebRender reference frames move to `DefineReferenceFrame`; the patched viewport block is unchanged. Displayed capture not established. |
| Native Preferences Layout | The sheet the centering patch edits changes by logical-property renames; elsewhere upstream drops the solo-AI logo styling and changes Nova container-icon fill and background (inert while `browser.nova.enabled` is false). core-ui/12 payload unchanged. `browser.settings-redesign.enabled` is now locked true. |
| About Logins/Passwords theming | core-ui/13 merge above; core-ui/14 context only. |
| First-Run Profile Import | `autofill.db` copy and Chrome visit counts kept (decision above); `MigrationWizardParent` takes an `entrypoint` Bento's host does not send (telemetry only). Import round trip not run. |
| Hidden Tabs/Titlebar | Menu-bar key dispatch and native fullscreen changes above; Add-ons shortcut patch applies. |
| SessionStore | Per-tab restore errors no longer abort a window; a pending tab now restores when a history entry is added; tabs naming a missing native group restore ungrouped. Registry anchors resolve. |
| Prefs/Branding/Build | Source/version/candidate/patch/branding base align at 161.0; branding unchanged; jar.mn emitter change above. |
| Configure/Updater | `update-programs.configure` and `updater/moz.build` unchanged. |

### Firefox 160.0.1 Upgrade Review (2026-11-22)

- Impact: low-risk fast path. Firefox 160.0.1 (2026-11-17) fixes two high CVEs
  ([MFSA 2026-130](https://www.mozilla.org/en-US/security/advisories/mfsa2026-130/)):
  an Android-only WebGL boundary bug and a use-after-free in media playback
  (both bugs restricted). Its seven listed fixes are in printing, Canvas2D/WebGL,
  CSS invalidation, layout selection ranges, HTTP/3 datagrams and APZ panning.
- Source comparison (verified 160.0 and 160.0.1 bases, 561 files, mostly Android
  strings and Remote Settings dumps): no file touched by the 30 patches, no
  overlay destination, and nothing under `browser/branding/`, `browser/installer`,
  `browser/components/tabbrowser/`, `toolkit/content/widgets/tabbox.js`,
  `browser/app/profile/firefox.js`, `build/` or `python/` changes. Under
  `toolkit/mozapps/update` only tests change. Desktop chrome changes:
  `tabs.css` repositions the vertical-tab collapsed close button (Bento hides
  native tabs), `IPProtectionPanel.sys.mjs` narrows one error mapping, and
  `StaticPrefList.yaml` adds `webgl.workarounds.finish-before-blitframebuffer-with-multiple-attachments`.
- Patch stack: rebased with no conflicts; all 30 payloads are unchanged apart
  from index hashes, mail hashes and the version footer.
- Firefox-compat registry: 357 of 357 members found; `BASELINE` is 160.0.1 and
  no `at` line moved (the one registry file upstream changed,
  `StaticPrefList.yaml`, gains lines after the `layout.css.devPixelsPerPx` entry).
- The 160.0 touchpoint findings and validation table below still apply unchanged.

Built-app evidence (macOS arm64 dev, 2026-11-22, BuildID 20261122010931 after the
post-package rebuild): bundled headless smoke and the panel suite pass, with
browsing context ids unchanged across the main-tab switch;
`BentoFirefoxCompat.check()` reports 99 probed, 0 missing, 1 deferred. The dev
`.mac.tar` package (Clang 22 `llvm-strip`, see
[build tooling](build-tooling.md#firefox-159-macos-strip-tool-apple-silicon))
passes `artifacts:check`: bundle id `app.bentobrowser.bento`, both built-in add-on
manifests in `browser/omni.ja`, a byte-identical uBlock XPI, `precomplete`, no
updater and no symlink into a checkout. Configure has `--disable-release`,
`--disable-updater` and `--enable-macos-target=11.0`; `MOZ_UPDATER` is absent,
`MOZ_UPDATE_CHANNEL` is `bento`, the binary is `minos 11.0`. Not run: the release
build, signing, notarization, and the manual displayed-browser checks the 160.0
review lists as not established.

### Firefox 160.0 Upgrade Review (2026-11-14)

- Impact: targeted review. Firefox 160.0 fixes 99 CVEs, 58 rated high, including
  navigation privilege escalation and sandbox escapes
  ([MFSA 2026-125](https://www.mozilla.org/en-US/security/advisories/mfsa2026-125/)).
  The advisory names no tab, split-view, SessionStore or DevTools fix; it lists a
  moderate WebExtensions mitigation bypass and a low Add-ons Manager one without
  detail. The verified 159.0.1 and 160.0 source bases were compared across all
  57 patch paths, overlay destinations (all 13 overlays are Bento-only files),
  branding (`browser/branding/unofficial` is byte-identical), build/update
  integration, registry definitions and the complete split-view implementation.
- Patch stack: all 30 patches target the verified 160.0 base. Four rebase
  conflicts and one compile failure needed ports:
  - core-ui/12 (preferences): upstream added scrollbar-inset lines to
    `.dialogBox` and deleted the dark dialog canvas rule this patch recoloured.
    Both are kept; the patch also maps Firefox 160's new `--dialog-*` tokens to
    the 159 Bento values (see Native Preferences Layout).
  - core-ui/14 (megalist): upstream added a transparent `:root` rule and dropped
    the `body` toolbar colours. Upstream rule kept ahead of Bento's `!important`
    overrides; the payload is unchanged.
  - experiments/01 (mach hang guards): upstream now catches telemetry init errors
    and always sets the event. The patch keeps only its `wait(timeout=30)` in
    `main.py` and drops its own try/except, which upstream supersedes.
  - core-ui/19 (theme-only input): adjacent ViewTransition additions kept; the
    latch also excludes Firefox 160's new outbound cross-document transitions.
  - core-ui/18 (no-scroll root capture): `nsDisplayList` lost its builder
    constructor, so `capturedList(aBuilder)` becomes `capturedList`, as upstream
    did in the same file.
  The other 25 payloads are unchanged after excluding generated headers and hunk
  context.
- Firefox-compat registry: 335 members. Only the SessionSaver module entry needed
  a new pattern: `SessionSaver.sys.mjs` now exports
  `const SessionSaver = new _SessionSaver()` (a class instance) instead of a
  frozen `var`; `run()` keeps its shutdown log and immediate save, so
  `saveSessionAfterHandover` is unchanged. `TabStateFlusher` likewise became a
  class with static methods; the `flush(aFromBrowser).then` source entry still
  matches. `BASELINE` is 160.0 and 141 `at` lines moved.
- Sidebar: Firefox 160 moves the revamp sidebar's panel header (title, switcher,
  close) out of each panel document into one chrome-level
  `<html:sidebar-panel-header id="sidebar-panel-header">` in `#sidebar-box`.
  Its module loads only when `sidebar.revamp` is true, which Bento keeps false,
  so the element stays undefined and 0x0 (runtime below). The legacy
  `#sidebar-title` header Bento styles is unchanged. The
  `#bookmarksPanel #sidebar-panel-header > [data-l10n-id='sidebar-menu-bookmarks-2']`
  selector in `bento-chrome-theme.css` now matches nothing, because
  `bookmarksSidebar.xhtml` no longer has that header.
- SessionStore encryption: Firefox 160 adds `browser.sessionstore.encryption.available`
  and `.enabled` (both false; SessionStartup locks `available` at startup) and
  `IOUtils` `encrypt`/`decrypt` keyed by `lockstore.keys.sqlite`. SessionWriter
  encrypts only when both prefs are true, so stock 160 never encrypts, and Bento's
  profile does not (runtime below). `FirefoxProfileMigrator` copies the lockstore
  keys and the `.enabled` pref only inside its session resource, which runs when
  `MOZ_RESET_PROFILE_SESSION=1` (a profile reset); Bento's first-run import does
  not set it, so the copy is not on that path. Bento's `bento-external-sessions`
  experiment reads Firefox/Zen snapshots with
  `IOUtils.readJSON(..., { decompress: true })` and no `decrypt` option, so it
  cannot read an encrypted source file. It used to try the next, older snapshot on
  any failure; it now checks a failed snapshot for the `mozEnc` header
  (`IOUtils::Encryption::MAGIC_NUMBER` in the registry) and reports the source as
  "Encrypted session, not supported" instead of importing older tabs. Bento's Zen
  first-run session resource (`core-ui/09`) reads `zen-sessions.jsonlz4` the same
  way and logs a failed resource on an encrypted file without a fallback.
  Regression checks for future updates: run `pnpm run firefox:compat:engine` (the
  header entry), check `SessionWriter` still requires both prefs and the
  `firefox.js` defaults, and feed the reader a `mozEnc`-prefixed
  `recovery.jsonlz4` beside a plaintext `previous.jsonlz4`; the merge palette must
  show the encrypted reason, not the older tabs.
- New upstream defaults that Bento already overrides: `browser.mini-window.enabled`
  becomes true upstream; `prefs/bento.js` keeps it false, so the new mini-window
  context-menu items, SessionStore mini-window tracking and `PresShell` viewport
  overrides stay inert. `browser.fireButton.enabled`, the new highlight-to-search
  Search action (behind `browser.highlightToSearch.featureGate`, false) and
  `browser.smartwindow.aitab.menus` (false outside Nightly) default off.
- Build: dev build only. Packaging still needs the Clang 22 `llvm-strip`
  ([build tooling](build-tooling.md#firefox-159-macos-strip-tool-apple-silicon)).
  The release build, signing and notarization were not run.

Built-app evidence (macOS arm64 dev, 2026-11-14, BuildID 20261114134845 after the
post-package rebuild): bundled headless smoke and the panel suite pass (two
panels through the add-panel path, main-tab switch with unchanged browsing
context ids, both panels closed, pixels and geometry; source hash check passes).
A Marionette run on a fresh profile: the shell frame loads from its
`moz-extension://` URL; the command palette opens through
`BENTO_OPEN_PALETTE` with its results; the address bar overlay opens through
`BENTO_OPEN_ADDRBAR` and reports `BENTO_ADDRBAR_READY`; the Browser Console logs
`[bento-compat] probed 97 members on Firefox 160.0: 0 missing, 3 deferred` and
`... 98 members ...: 0 missing, 2 deferred` and no `[bento-compat] missing` line.
`about:preferences` resolves `--dialog-background-color` to the same value as
`--background-color-box`, `--dialog-border-color` transparent,
`--dialog-border-radius` 0.5rem and `--dialog-padding` 1.5rem; the updates
setting-group is hidden and hidden from search. Built-in shell (0.0.5) and tools
(0.1.16) are active; distribution uBlock Origin 1.75.0 is active and
uninstallable. `AppConstants.MOZ_UPDATE_CHANNEL` is `bento` and `MOZ_UPDATER` false.
The dev `.mac.tar` package passes `artifacts:check`; its Bento.app has bundle id
`app.bentobrowser.bento`, application.ini BuildID bound to the artifact metadata,
both built-in add-on manifests in `browser/omni.ja`, a byte-identical uBlock XPI,
`precomplete`, no updater and no symlink into a checkout. Not established by these
runs: displayed native transitions and trusted input, native popup interaction,
DOM fullscreen, drag/titlebar controls, the sidebar Bookmarks/History panels by
hand, Settings subdialogs in dark mode, and the first-run import round trip.

| Touchpoint | 160.0 source finding and required validation |
| --- | --- |
| Chrome Panel Shell Mount | Full split-view review in its entry: no change to selection, activation, insertion, adoption or `docShellIsActive`; panels gain an `ariaLabelledByElements` label. Panel suite passes. |
| Lazy Overlay Documents | `browser-custom-element.mjs` only adds type annotations and awaits `drawSnapshot`; JSActor service gains null checks on unregister. Overlay frames load and report ready at runtime. |
| Add-Panel Grant | Tab creation and identity paths unchanged; panel suite adds two panels through the grant. |
| Shell Bus Relay | Actor registration contracts unchanged; new upstream actors only (AI window, AboutStudies). |
| Settings Palette Overlay | Native tab insertion and title relay unchanged; not opened in this run. |
| Bookmarks View Host | Places changes are internal (Bookmarks.sys.mjs 45 lines, PlacesUtils 4); the in-document sidebar panel header is gone (see Sidebar above). Check the Bookmarks view and the native Bookmarks sidebar by hand. |
| Bookmark Popup/Toolbar | No change to the bookmark popup, PanelMultiView or bookmarkPage hooks in the patch paths; native pointer/keyboard interaction still needs a displayed-browser check. |
| Search Engine Icons | `IconHandler.sys.mjs` unchanged; SearchService filters deprecated config engines and renames partner-code fields. The address bar shows the default engine icon at runtime. |
| Privacy Prefs | Sanitizer gains dialog entry points and an aborted-close notification for the fire button (off); shutdown clearing paths unchanged. |
| Page Error State | `Tabbrowser.isTab` and SessionStore restore events unchanged. |
| Interface Scale | No change to full-zoom or the preference contract. |
| Core UI/Window Sync | Five ported payloads above. SessionStore adds mini-window exclusion (inert) and removes `userTypedClear`; adopt, flush and custom-value transfer are unchanged. |
| Shared Native Mode Presentation | Presenter payload unchanged; displayed transitions not established headless. |
| Native No-Scroll Root Capture | `nsDisplayList` constructor port above; `PaintInternal` now also builds a display list for `PaintCompositeOffscreen` captures. Displayed capture not established. |
| Native Theme-Only Input | Outbound cross-document exclusion added; see its entry. Trusted input not established. |
| Chrome Theme Sheets | jar.mn registration unchanged; the dead bookmarks-sidebar header selector noted above. |
| Chrome Layout Stylesheet | Fullscreen toolbar shift now translates `#vertical-tabs` instead of setting `--fullscreen-menubar-shift`; Bento reads neither, and `#vertical-tabs` sits in the hidden `#sidebar-container`. Native painting needs pixel evidence. |
| Native Preferences Layout | Dialog token mapping added; see its entry. Runtime tokens match. |
| Hidden Tabs/Titlebar | Add-ons shortcut patch applies unchanged; no keyset change upstream. The Help menu moves About after the referral item (macOS hides that item). |
| First-Run Profile Import | Migrator copies session encryption keys (profile reset only) and the Glean client id; wizard selector uses a popover target only outside XUL documents; new macOS file-picker string. Import round trip not run. |
| Prefs/Branding/Build | Source/version/candidate/patch/branding base align at 160.0; unofficial branding byte-identical. `rust_commands.py` adds cargo config keys only; the thin-LTO test passes. |
| macOS Release Signing | Not exercised; no change to signing entry points in the patch paths. |
| Configure/Updater | `update-programs.configure` drops two unused return values; updater `moz.build` adds `SOURCE_HEADERS` only. Dev configure has `--disable-release`, `--disable-updater`, `--enable-macos-target=11.0`; `MOZ_UPDATER` absent, `DEVELOPER_OPTIONS` set, both binaries `minos 11.0`. Release-mode checks not run. |
| About Updates Group | Payload unchanged; group hidden and hidden from search at runtime. |
| Built-In Extensions | Registration paths unchanged; repeat import is idempotent and the package carries both manifests. |
| Distribution uBlock Origin | Folder and install contract unchanged; active and removable at runtime. |

### Firefox 159.0.1 Upgrade Review (2026-11-10)

- Impact: feature-impact review for the new tab-search command; targeted review
  for the mechanical source/build ports. The official 159 release includes navigation
  same-origin/sandbox and memory-safety fixes; 159.0.1 includes a high-impact
  Layout boundary fix ([MFSA 2026-118](https://www.mozilla.org/en-US/security/advisories/mfsa2026-118/),
  [MFSA 2026-123](https://www.mozilla.org/en-US/security/advisories/mfsa2026-123/)).
  Verified 158.0 and 159.0.1 source bases were compared across all patch paths,
  overlay destinations, branding/build/update integration, registry definitions
  and the complete split-view implementation. This includes the intervening
  158.0.1 SVG/certificate changes ([MFSA 2026-111](https://www.mozilla.org/en-US/security/advisories/mfsa2026-111/)).
- All 30 patches target the verified 159.0.1 base. The additional compatibility
  patch restores the 158 Add-ons shortcut and omits unsupported native tab search.
  Three rebase conflicts required
  mechanical ports: window-sync/02 uses `Tabbrowser.#endRemoveArgs.get` while
  retaining the `bentoCloseOther` guard; window-sync/04 moves the native alt-click
  suppression to `tab.mjs`; experiments/02 moves Rust LTO flag generation into
  Python. A fourth payload change updates the Zen migrator module URI. The other
  25 payloads are unchanged after excluding generated headers and hunk context.
- DevTools global WebConsole evaluation now allows let/const redeclaration
  across separate evaluations, while duplicates in one expression remain parser
  errors. Frame evaluation and the inner-bindings path do not receive that option.
  This is upstream console behavior; Bento's panel-targeting patches are unchanged.
- Sidebar Passwords adds `sidebar.newTool.migration.passwords` to the existing
  contextual-manager registration. Bento keeps `sidebar.revamp` false; the native
  passwords page and its theme patch still need an explicit runtime probe.
- The compatibility baseline and all vanilla-source line references are
  regenerated for 159.0.1 (335 members). A definition check establishes presence;
  focused runtime evidence is recorded separately below.
- Validation tooling: [Firefox 159 removes `--remote-allow-system-access`](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/159#general).
  `RemoteAgent.sys.mjs` reads `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS` at startup and grants
  access only for the value `1`. The panel suite sets it in its isolated browser
  child's environment. It is not added to product preferences or ordinary launches.

Pre-repair built-app evidence (macOS arm64 dev, 2026-11-11): native build, bundled
headless smoke and the panel suite pass. The suite verifies both panel and
window pixels, geometry, activity, main-tab switching and complete teardown;
its source hash check passes. The standalone compatibility probe reports 100
members on Firefox 159.0.1 with 0 missing and 0 deferred. Search initializes with
DuckDuckGo default / Google app default, all six visible engines return non-empty
data-image icons, and submission produces an HTTPS URL. Shell/welcome actors
attach; lazy page-error reads do not materialize a tab. Native preferences have
Bento tokens and hide the updates group from display/search. Built-in shell and
tools are active; distribution uBlock Origin is active, removable and has its
private-window grant. WebConsole successive let/const redeclarations work and a
same-input duplicate remains a SyntaxError. Chrome Bookmarks + AccountBookmarks
fixtures import all URLs into one merged folder without mutating input arrays.
Native sidebar passwords loads the themed megalist while sidebar.revamp stays
false. Closing a second window preserves the browsing-context id, custom tab
value and history; the old loader flushes once and a write-complete event plus
recovery-file contents prove the immediate survivor save.

Shortcut compatibility repair (2026-11-11): the verified 158 base binds
Cmd/Ctrl+Shift+A to Add-ons on all platforms. Firefox 159 reassigns it to
native tab search and moves Add-ons to Cmd+Shift+E / Ctrl+Shift+F. That native
search enters a hidden URL bar without visible results in Bento. The ordered
`core-ui/22-preserve-addons-shortcut.patch` restores the localized
`addons-shortcut` key and removes the new native tab-search command, dispatch,
key and History menu entry. Add-ons menu entries retain `key_openAddons`, so
their accelerator follows the restored key. Bento's existing sidebar Search
tabs behavior and ordinary address entry are unchanged. No new runtime Firefox
dependency is introduced.

Repair runtime evidence: after the rebuild and wrapper package, built and
extracted packaged applications pass smoke and panel checks. The localized key
formats as `⇧⌘A`; direct Add-ons command and synthesized Cmd+Shift+A open
`about:addons` with no native search mode. The unsupported native search command,
key and History entry are absent. Sidebar Search tabs returns its fixture. Each
standalone compatibility probe logs 100 probed members with 0 missing and 0
deferred. Physical shortcuts and native menu painting remain unverified.

Two optional diagnostics do not establish upgrade regressions:

- The unused legacy `bentoCloseOther=false` twin-swap path fails on swap back
  on 159. Its 158 algorithm is unchanged and no tracked caller uses it, but no
  158 runtime comparison establishes onset. Normal window-close handover and
  the required panel suite pass. Do not broaden this upgrade repair.
- A second direct page-error subscriber can miss the clear notification because
  the experiment shares deduplication state. In-memory execution reproduces this
  on both versions; a single subscriber receives clear and the snapshot removes
  the tab. The experiment's listener/deduplication behavior is unchanged.

Packaging requires the target's corrected strip tool: Firefox's new macOS
AuthenticationServices framework path adds LC_DYLD_ENVIRONMENT, which cached
LLVM 21 rejects. Mozilla's Clang 22 artifact includes the exact upstream
llvm-objcopy fix. Selecting that tool through configure's STRIP override retains
stripping and the new load command; no source patch or release gate is changed.
The dev TAR and en-US locale package pass `artifacts:check` and archive
inspection: Bento bundle identity/version, application.ini App BuildID bound to
artifact metadata, both built-in add-on manifests inside browser/omni.ja,
byte-identical distribution uBlock XPI, Bento en-US brand strings, compiled
Bento update channel with MOZ_UPDATER false, precomplete present, no updater/MAR/
update XML and no symlinks to this checkout or the primary checkout. The preview
security gate passes; public/signing settings remain disabled. The locale step
rebuilds dev outputs after reconfiguration, so refresh the native build receipt
and rerun runtime gates against the final binary after that step.
Displayed native transitions/capture, trusted wheel/touch/APZ, drag/titlebar
controls, native popup keyboard/pointer interaction, DOM fullscreen and the OS
default-browser authentication round trip are not established by these headless
probes. No full release build, signing or notarization is requested.

The source review covered every active touchpoint:

| Touchpoint | 159.0.1 source finding and required validation |
| --- | --- |
| Chrome Panel Shell Mount | Full split-view review below; selection, activation, adoption, insertion and teardown need panel runtime checks. |
| Lazy Overlay Documents | Browser custom element, XULFrameElement and actor registration/remote eligibility are unchanged. WindowGlobal title propagation retains its chrome-only event despite new initial-document/history metadata. Probe actor attachment and chrome-derived identity. |
| Add-Panel Grant | Native tab creation, permanent keys and chrome window/tab identity remain available; new native adoption event metadata does not change Bento grants. |
| Shell Bus Relay | Actor eligibility and MessagePort transfer contracts remain; no permission or remote-type broadening. |
| Settings Palette Overlay | Native tab insertion and title relay remain; inspect the mounted overlay in the built app. |
| Bookmarks View Host | Places and browser-frame contracts remain. Chrome profile import changes are covered below. |
| Bookmark Popup/Toolbar | PanelMultiView synthesizes mouseup for keyboard activation. PopupNotifications changes only telemetry comments. Native pointer/keyboard popup interaction still needs a displayed-browser check. |
| Search Engine Icons | Production SearchService, SearchEngine and IconHandler modules are byte-identical. Retain system-scope blob fetch and data-image conversion; probe init, lookup, submission and icon bytes. |
| Privacy Prefs | Sanitizer and search implementation are unchanged. Native Settings adds highlight-to-search preferences; ML and AI defaults stay off. |
| Page Error State | `isTab` becomes static on `Tabbrowser`; the experiment imports the canonical moz-src module and calls `Tabbrowser.isTab`. `SSTabRestored` now uses initEvent; event semantics remain. Existing protocol fixtures follow both refactors. |
| Interface Scale | Preference and full-zoom contracts remain; native display-scale pixels need separate validation. |
| Core UI/Window Sync | Four mechanical payload ports above. SessionStore moves internal window ids to a WeakMap and aliases event detail locally; adopted-tab custom values still transfer. TabStateFlusher, requestTabStateFlush and SessionSaver.run retain flush/immediate-save contracts. No Bento caller uses removed __SS window fields. |
| Shared Native Mode Presentation | Presenter payload and windowUtils layer-tree receipt fence remain. Headless panel pixels do not establish displayed transitions or native input. |
| Native No-Scroll Root Capture | ViewportFrame and native ViewTransition bodies are unchanged. PresShell/SVG display-list changes lie outside scoped capture/suppression branches. Compilation and displayed capture are distinct checks. |
| Native Theme-Only Input | TouchManager and ViewTransition bodies are unchanged; patch payload remains. Trusted wheel/touch input cannot be established by synthetic events. |
| Chrome Theme Sheets | jar.mn and native style registration remain compatible; no asset or palette redesign. |
| Chrome Layout Stylesheet | Existing overlay destinations have no conflicting content changes. Tabbrowser refactors are covered below; native painting needs pixel evidence. |
| Native Preferences Layout | Centering payload is unchanged. New highlight-to-search UI retains native pane/search contracts; probe real pane roots and non-empty search tokens. |
| Hidden Tabs/Titlebar | Restore baseline Cmd/Ctrl+Shift+A to Add-ons through the ordered compatibility patch; omit native tab-search command/key/History item because its URL bar is hidden. Verify localized menu accelerators, synthesized key and command, and unchanged sidebar search. |
| First-Run Profile Import | MigrationUtils/FirefoxProfileMigrator move to canonical moz-src URLs; chrome imports, probes and Zen registration move together. Firefox/Zen/selectable keys and embedded wizard remain. Chrome now merges Bookmarks and AccountBookmarks. macOS auth-session handling is release-enabled; OS default-browser round trip remains unverified without changing system settings. |
| Prefs/Branding/Build | Source/version/candidate/patch/branding base align at 159.0.1. Upstream unofficial branding is byte-identical; retain Bento assets/notices. AI-tab pref moves to StaticPrefList and stays false. Rust CI remains 1.95.0, minimum 1.90.0; LTO port below. |
| macOS Release Signing | Signing entry points/entitlement selection remain; public/signing gates stay disabled. No full release build/signing/notarization is requested. |
| Configure/Updater | Host/certificate/channel patches and update/MAR trust paths are unchanged. Deployment-target defaults remain. Inspect actual dev configure state/package with updater disabled. |
| About Updates Group | Hiding payload unchanged; inspect actual no-updater About pane. |
| Built-In Extensions | Registration/package paths retain contracts. Verify repeat imports and built/packaged application. |
| Distribution uBlock Origin | Folder/install-source/private-permission contracts remain; payload unchanged. Probe active removable distribution add-on and its scoped private grant. |

### Chrome Panel Shell Mount

- Status: Active
- Last updated: 2026-11-18
- BentoKey in untrusted content processes (2026-11-18): `registerContentKeyActor()`
  passes `safeForUntrustedWebProcess: true` to `ChromeUtils.registerWindowActor`
  (`dom/chrome-webidl/JSActor.webidl`; Firefox's own uses are in
  `browser/components/DesktopActorRegistry.sys.mjs`). It depends on the
  `dom.jsipc.check_safeForUntrustedWebProcess` pref (true by default): with the pref
  true and no flag, `RemoteTypeMatches` in `dom/ipc/jsactor/JSActorService.cpp`
  refuses the actor in `web`, `webIsolated=` and `file` processes, and
  `Cmd/Ctrl+Shift+ArrowLeft/Right` did nothing from `http(s)`, `about:blank` and
  `file://` pages. A compromised content process can now send `BentoKey:Cycle` at any
  time and can make chrome focus match it without user input (`PBrowser::RequestFocus`,
  `framefocusrequested`, window raise), so a cycle is tied to a real key press: the
  mount script's capture keydown listener on the chrome window (`noteContentKeyPress`)
  records each trusted Cmd/Ctrl+Shift+ArrowLeft/Right whose target is a `<browser>`
  and that is not a content reply (`isReplyEventFromRemoteContent`; a compromised
  process can return a held `BrowserParent::RecvReplyKeyEvent` reply as a trusted
  keydown later), and the `BentoKey:Cycle` listener cycles only by consuming one such press for the
  sender's `<browser>` in the same direction, no older than 1500 ms
  (`takeContentKeyPress`). This depends on chrome seeing a keydown aimed at a focused
  remote `<browser>` first, with that `<browser>` as the target
  (`EventStateManager::PostHandleKeyboardEvent`, registry entry
  `EventStateManager.PostHandleKeyboardEvent`). `BentoKeyParent.sys.mjs` passes on only
  a Cycle of `1` or `-1` from a current global whose top-level `<browser>` is a
  `gBrowser` tab of the same window or a Bento chrome frame showing a
  `bento-shell@bento.app` page, and names that `<browser>` in the event; it depends on
  `JSWindowActorParent.manager`, `WindowGlobalParent.isCurrentGlobal`,
  `documentPrincipal.addonId`, `BrowsingContext.embedderElement` and
  `gBrowser.getTabForBrowser`. The actor no longer carries `PanelHistory` or
  `AddrbarOpen`: chrome's keybindings take Cmd/Ctrl+Left/Right and Cmd/Ctrl+L/E/T
  before content, and no such message was ever sent in the runs below.
  `BentoKeyChild.sys.mjs` tests editable targets by `localName`, so an XHTML page's
  lowercase `tagName` no longer lets Cmd+Shift+Arrow cycle from a field. Residual: a
  compromised process hosting a document (top or iframe) in the `<browser>` the user
  pressed the chord in can spend that one press within 1500 ms, for example cycling
  from an editable field the child would skip.
  Runtime on a 160.0 dev build clone (chrome-context Marionette key actions, fresh
  profile, `http://127.0.0.1` pages with a same-site `127.0.0.1:8872` and a cross-site
  `localhost:8872` iframe, and a `file://` page, in the main slot and a side panel):
  `getActor('BentoKey')` threw "doesn't match remote type" in every one of those
  documents before the flag and returns an actor after; Cmd+Shift+Arrow moved focus to
  the other slot from each document after and did nothing before, with
  keydown-to-`BentoKey:Cycle` times of 1.7 to 5 ms. Cmd+ArrowLeft/Right history,
  Cmd+L/E/T (one address entry open each; Cmd+T submits into one new tab) and
  Cmd+Shift+Arrow text selection in inputs, textareas, contenteditables and XHTML
  fields work. With the press tokens, a `BentoKey:Cycle` sent through the real child
  actor of a background tab, an unfocused panel, an unfocused iframe, the focused main
  slot with no press, a background tab under a simulated forged focus (the actors'
  shared `Services.focus` swapped for a proxy), and a side panel given chrome focus by
  script (as `RequestFocus` would) moved nothing; a real Cmd+Shift+Left from that panel
  then cycled once, and replaying the message after it moved nothing. Before the
  tokens, the focused main slot's and the script-focused panel's own messages cycled
  without a press.
  Regression check for Firefox updates: run the `getActor` check in the traversal
  pitfalls of [panel-traversal-focus.md](technical/panel-traversal-focus.md) on an
  `http://` page with a cross-site iframe and on a `file://` page; check that
  Cmd+Shift+ArrowRight from the main slot and from an iframe in it focuses the next
  panel, which also proves the chrome window still sees the keydown with the
  `<browser>` as target before content; and confirm that the pref still exists with
  the same meaning and that `safeForUntrustedWebProcess` is still a
  `WindowActorOptions` member.
- Preference dialogs in the browser window (2026-11-14): Clear recent history
  (`Sanitizer.showUI` through `gDialogBox`) links `preferences.css` itself, so
  patch core-ui/12's token block maps its Firefox tokens onto Bento aliases that
  its document did not define, and its radios, checkboxes, select and buttons had
  no border or fill (found on 159.0.1 and 160.0). The mount script's
  `bridgePreferenceDialog` gives such a dialog what `about:preferences` gives its
  own subdialogs: on `DOMFrameContentLoaded` (capture, on the window; SubDialog
  injects its sheets on the same event) for a `.dialogFrame` of this document
  whose document has `preferences.css` among its sheets, it inserts
  `bento-chrome-tokens.css` before that sheet's link and sets
  `data-bento-theme="default"` and the window's `data-color-mode` on the dialog
  root; `writeGrantedChromeMode` runs it again for every `.dialogFrame` on each
  mode write, inside the presenter's settle, so the dialog flips with the window.
  A dialog that does not load `preferences.css` is not touched. Depends on the
  `window-modal-dialog-template` markup and `DOMFrameContentLoaded` (registry).
- Firefox 161.0 split-view review (2026-11-29): read the full diff of
  `browser/components/tabbrowser/`, `toolkit/content/widgets/tabbox.js` and both
  split-view pref spellings (`tabbox.js`, `AsyncTabSwitcher.sys.mjs` and both
  prefs are unchanged). `showSplitViewPanels`, `activeSplitView`, the split
  activate/deactivate handlers, `on_visibilitychange`, `warmupTab`,
  `insertBrowser` and `adoptTab` keep their bodies. Changes that reach Bento's
  surfaces: `discardBrowser` takes `{ forceDiscard, renderDiscarded, skipOnClose }`
  (Bento's restored-pinned-tab unload passes none, so nothing changes there), and
  `browser.tabs.discard` now marks slept tabs `[discarded]` but not the new
  `discarded-skip-on-close`, which is what `_findTabToBlurTo` now filters on, so
  close succession is unchanged; the last-tab window close moves into
  `#closeWindowForLastTabs` (its new SessionStore call runs off macOS only), which
  window-sync/03 keeps defaulting to false; `#insertTabAtIndex` and session
  restore change only native tab-group paths; tab modules import their globals
  through module `lazy` objects. No Bento change was required; validate main-tab
  close succession with a slept tab by hand.
- Firefox 160.0.1 split-view review (2026-11-22): `browser/components/tabbrowser/`,
  `toolkit/content/widgets/tabbox.js` and `browser/app/profile/firefox.js` are
  unchanged from 160.0, so split view behaves as in the 160.0 review below; no
  effect on Bento.
- Firefox 160.0 split-view review (2026-11-14): read the full diff of
  `browser/components/tabbrowser/`, `toolkit/content/widgets/tabbox.js` and both
  split-view pref spellings (neither pref changes). Tab selection, activation,
  closing, insertion, adoption, warmup and `docShellIsActive` handling in
  `Tabbrowser.sys.mjs` are unchanged; `showSplitViewPanels`, `activeSplitView`,
  `splitViewPanels`, `removeTabsFromSplitview` and the split activate/deactivate
  handlers keep their bodies. Changes that reach Bento's surfaces: the
  per-tab `_notselectedsinceload` field moves into a `TabProgressListener` static
  WeakSet cleared on every `TabSelect` (Bento reads neither); `userTypedClear`
  leaves the lazy-browser property list and SessionStore's lazy tab state; the
  `MozTab.linkedPanel` setter (and `MozTabs.updatePanelLabels` for toolkit tabs)
  now sets `ariaLabelledByElements` on the linked panel, deferring to a microtask
  when the panel is not inserted yet, so Bento's panel tabpanels carry a label
  pointing at their tab; `tabpanels` and `TabsBase` drop the
  `nsIDOMXULRelatedElement` XPCOM interface while keeping the JS
  `getRelatedElement` method (Bento calls neither); `tab.mjs`, `tabs.mjs` and
  `tabsplitview.mjs` move their lazy pref getters (`_closeTabByDblclick`,
  `_showTabHoverPreview`, `_hasUsedSplitView`) to module `lazy` objects and
  `MozTabSplitViewWrapper.tabs` filters with `Tabbrowser.isTab`. The window-sync/04
  alt-click suppression in `tab.mjs` applies unchanged. No Bento change was
  required; validate geometry/pixels/activity, main-tab switching, panel
  adoption and complete teardown on the built binary (panel suite).
- Firefox 159.0.1 split-view review (2026-11-10): read the full diff of
  `browser/components/tabbrowser/`, `toolkit/content/widgets/tabbox.js` and both
  split-view pref spellings. `tab.js` became `tab.mjs`; `isEmpty` and `splitview`
  getters retain their contracts. Tab-owned progress listeners, browser params,
  successors, close arguments and other bookkeeping moved into static WeakMaps
  and Sets. Panel ids are now process-global `tabpanel-N`; Bento reads each tab's
  `linkedPanel` and retains the empty-id teardown guard. `TabSelect` adds
  `previousTabInAdoptedSplitView` and `TabMove` adds `adoptingSplitView`; Bento
  consumes neither field and retains its own split markers. Native removeTabs
  forwards multiselection explicitly; SessionStore reads closedInGroup from
  event detail. Bento uses the public removal path. Selection, insertion,
  adoption, warmup, visibility handling and docShellIsActive were compared in
  full: showSplitViewPanels, activeSplitView, selectedBrowsers and split
  activation/deactivation retain the contracts Bento drives. tabbox.js is
  byte-identical; neither split-view preference changes. The native alt-click
  suppression moves to tab.mjs. Validate geometry/pixels/activity, main-tab
  switching, panel adoption and complete teardown on the built binary.
- Firefox 158.0 review (2026-10-14): `pnpm run firefox:compat:engine` found all
  202 registry members of that date in the vanilla and in the patched tree; 60 `at`
  lines moved and `BASELINE` is 158.0. Re-run 2026-10-17 after the window-handover
  and native-preferences entries landed: 217 of 217 members found in the
  patched tree. Upstream changes read against this entry:
  `Tabbrowser.sys.mjs` no longer re-assigns `docShellIsActive` after it inserts
  or adopts a browser (that self-assignment existed only to send the
  `MozLayerTreeReady` and `MozLayerTreeCleared` events the tab switcher uses; the
  mount sets `docShellIsActive` on panel browsers itself), `TabMultiSelect` is
  dispatched on `tabContainer` instead of the tabbrowser (the mount does not
  listen for it), `_findTabToBlurTo` drops explicitly unloaded tabs when others
  remain (the wrapper still removes panel and other-workspace tabs first),
  `AppWindow` gained `FullscreenChangeFailed` (failure path only), per-window idle
  tasks moved from `gBrowserInit` into the `browser-window-idle-tasks` category
  (the mount reads none of `gSync`, `gGestureSupport`, `gBrowserThumbnails`,
  `gHistorySwipeAnimation`, `gGfxUtils` or `gProfiles`), and mini-window hooks
  (`MiniWindowManager`, the `mini-window` root attribute in `TabBarVisibility`,
  `BrowserWindowTracker` and `gBrowserInit`) stay inert while
  `browser.mini-window.enabled` is false. Runtime on 158.0 (headless harness, fresh
  profile): the Browser Console logs
  `[bento-compat] probed 86 members on Firefox 158.0: 0 missing, 1 deferred` for the
  first window, and `BentoFirefoxCompat.check()` later reports 87 probed, 0 missing,
  0 deferred; the smoke (add, select, remove a tab) adds no console errors; three
  extra windows open in 0.6 to 0.9 s, close, and leave 0 ghost windows and 0
  detached-window bytes. Panels created through the add-panel grant flow render
  side by side (`bento-split-active` and `bento-flat-panel-layout` on the
  tabpanels, the add trailer after the last panel, `docShellIsActive` true and
  `renderLayers` true on every split-view panel), and `drawSnapshot` of each
  panel returns the background of the `data:` page loaded in it. A
  `gBrowser.replaceTabWithWindow` call on a panel tab opens a mounted window with
  exactly that tab (same BrowsingContext id) and drops it from the source.
  `removeTabs` on every tab of a window does not take Firefox's `close-last-tab`
  short-circuit (`window.closeWindow` is not called) by default or with
  `closeWindowWithLastTab: false`, and calls `closeWindow(..., "close-last-tab")`
  synchronously with `closeWindowWithLastTab: true`; the window still closes in
  both default cases because the bento-tools `tabs.onRemoved` handler closes it when
  its last workspace empties. Console noise: four `loadURI failed` warnings per
  window for the eager frames, the `TelemetryUtils.sys.mjs` `getFullYear` error,
  the Roboto Mono `glyf` warning, the `Tabbrowser.destroy` progress-listener error
  on window close, and `UrlbarValueFormatter.sys.mjs` `nsIEditor.rootElement`
  errors after tabs or windows are added (not compared against a 157.0.1 run, which
  was not available). Not covered headless: panel traversal keys, native popups,
  DOM fullscreen, and drag tear-out. Found on the 158.0 build and present in the
  157.0.1 source (`JSActorService.cpp` and the
  `dom.jsipc.check_safeForUntrustedWebProcess` default are identical in both): the
  `BentoKey` actor is registered without `safeForUntrustedWebProcess`, and with that
  pref true Firefox refuses it in `web` and `webIsolated=` processes.
  `getActor('BentoKey')` throws "doesn't match remote type 'web'" for `about:blank`
  in a web process and succeeds for `about:newtab` (`privilegedabout`). Panel
  cycling therefore reached chrome only from privileged pages; fixed on
  2026-11-18 (see "BentoKey in untrusted content processes" below).
- Main-only split-view teardown (2026-11-02): both teardown paths in the mount script
  (the reconcile tear-down for a workspace with no panels and
  `forceMainOnlyChromeState`) passed `tabpanels.removeTabsFromSplitview` only the tabs
  still in `gBrowser.tabs`. That method (`toolkit/content/widgets/tabbox.js`) splices
  out just the ids it is given and then calls `setSplitViewActive(!!list.length)`, so
  the id of a panel whose tab had already closed stayed in `splitViewPanels` and kept
  `tabpanels`' `[splitview]` attribute set at main only. `clearSplitViewPanels` now
  also assigns `tabpanels.splitViewPanels = []` when an id remains (the setter calls
  `setSplitViewActive(false)`). No new Firefox member: `splitViewPanels` and
  `removeTabsFromSplitview()` are already registry entries. Regression check: the
  panel suite's "back to main only" state; by hand, close the last panel and read
  `gBrowser.tabpanels.splitViewPanels` and `hasAttribute('splitview')` in the Browser
  Toolbox Console. A Firefox update that changes either tabbox member must re-check it.
- Window close handover (2026-10-14): closing a window destroyed every tab it
  hosted, so the tabs of a workspace that a second window had claimed (and the
  hidden tabs of other workspaces) lost their page state and were recreated from
  URLs on the next activation. `attachWindowCloseHandover` in the mount script
  adds a `close` listener (the OS close button; `AppWindow::RequestWindowClose`
  destroys the window synchronously after it, so it runs after
  `window.onclose = WindowIsClosing` has answered the prompts and sees
  `defaultPrevented`) and a capture-phase `DOMWindowClose` listener
  (`nsGlobalWindowOuter::CloseOuter` dispatches it after `CanClose` for
  `window.close()`, `windows.remove` and Cmd+Shift+W, and `FinalClose` follows
  unconditionally; `ForceClose` dispatches it on a quit). When another regular
  Bento window exists it tears the split view down, adds a selected `about:blank`
  tab to the closing window and adopts each tab worth keeping with
  `gBrowser.adoptTab` in the same task, then appends a hop to the
  `bento.handover` tab value on the returned tab for bento-tools. The blank tab
  keeps every adoption off the window's last-tab path, where `adoptTab` closes the
  window itself and returns before `TabClose` (the DevTools toolbox transfer). Tabs
  that `swapBrowsersAndCloseOther` would refuse (non-remote, closing) and survivors
  in another Fission mode are ruled out first; the source tabbrowser's private
  `#windowIsClosing` is only set once the last tab is already closing, never by the
  OS close button or a script `window.close()`. No
  patch and no hold, timer or message: nothing runs between the listeners and the
  teardown that could cancel the close. Depended-on surfaces: `Tabbrowser.adoptTab`
  (returns the new tab or null, after removing the empty twin it made; the live
  browsing context moves into a new `<browser>` element and the tab id is kept by
  `ext-browser.js` `adopt()`), `swapBrowsersAndCloseOther` (closes the window from
  inside `adoptTab` when the last tab leaves, and restores a pending tab by state),
  SessionStore (moves a tab's custom values to the twin on `TabOpen` with
  `adoptedTab`, so a refused adoption takes them away; `#restoreTab` deletes a
  pending tab's values when the state has no `extData`; on `TabClose` with
  `adoptedBy` it copies the old browser's cached state, session history included, to
  the twin once `TabStateFlusher.flush` settles, and that flush promise comes from
  `frameLoader.requestTabStateFlush()` and belongs to the closing window, so
  `adoptTabInto` shadows that method on the old frame loader for the call with one
  that returns a promise of the surviving window; SessionStore's own write comes 2 to
  15 s after a close (`SessionStore` `#onClose` to `SessionSaver.runDelayed`: not
  sooner than 2 s nor than the last write plus `browser.sessionstore.interval`), and a
  tab's history reaches the parent cache up to one interval after it changes, so a
  crash right after a handover would lose every adopted tab that no earlier write
  held, which the previous parking of the tabs' URLs used to cover),
  `SessionSaver.run()` (`moz-src:///browser/components/sessionstore/SessionSaver.sys.mjs`:
  writes the session at once, also during shutdown), `browser.getInPermitUnload`
  and `gDialogBox.isOpen` (a window in a close prompt neither hands over nor takes
  tabs), `BrowserElementParent` (a tab's `window.close()` reaches the window as a
  non-cancelable `DOMWindowClose` from the browser element), the `window.onclose`
  handler `WindowIsClosing`, and the public `Services.startup.attemptingQuit`
  (`nsAppStartup::Quit` sets it before `CloseAllWindows`; `shuttingDown` is still
  false then). After the loop, when at least one tab was adopted, the closing window
  calls `window.__bentoSaveSessionAfterHandover(flushes)` on the survivor
  (`saveSessionAfterHandover`, defined by the survivor's own mount instance), with
  the survivor promises `adoptTabInto` collected. The survivor seals the batch in a
  timer task of its own (requests that arrive before it, also from promise reactions,
  share the write), waits for the flushes (at most 2 s), then one task for
  SessionStore's copy, then calls `SessionSaver.run()` unless the window closed or a
  quit has started. If the cap won, it writes then, and each flush that settles later
  gets a write of its own one timer task after it settles (flushes that settle before
  that task share it; same guards), because `run()` cancels SessionStore's pending
  delayed save and resets its interval; a flush that never settles arms nothing and
  holds back no other tab. Fire and forget: the close never waits for it. Nothing that must run may belong to the
  closing window: promise reactions and timers of a window that is being destroyed
  never run, which is also why the flush promises are the survivor's. Registry
  entries: `gBrowser.adoptTab`, `gDialogBox.isOpen` and
  `MozBrowser.prototype.getInPermitUnload` (runtime probes), `gFissionBrowser`,
  `swapBrowsersAndCloseOther closeWindow`, `SessionStore adoptedTab custom values`,
  `TabStateFlusher.flush requestTabStateFlush`, `SessionStore onMoveToNewWindow flush`,
  `DOMWindowClose`, `BrowserElementParent DOMWindowClose` and
  `window.onclose WindowIsClosing`, `SessionSaver.run` (engine only), plus
  `FrameLoader.prototype.requestTabStateFlush` and the `SessionSaver.sys.mjs` module
  (runtime probes). `windowUtils.isInModalState()` was
  checked and not used: it covers content windows opened modal and the debugger
  start, not the window-modal closing-tabs warning (shown through `gDialogBox`) or
  the content-modal beforeunload prompts. Firefox update
  risk: if `DOMWindowClose` stops reaching the window's own listeners, or
  `window.onclose` stops being the single OS close handler, windows close at once
  again (tabs parked as URLs, the previous behavior) and nothing breaks; if
  `adoptTab` stops keeping the tab id or the tab values of a live tab, handed-over
  tabs lose their workspace (the `bento.handover` value would be missing or the
  tab released as a drag); if a window with another open tab stops counting as
  "not the last tab" in `#isLastTabInWindow`, the last adoption closes the window
  itself again (re-entering the handler and skipping `TabClose`); if SessionStore's
  move handler stops reading `frameLoader.requestTabStateFlush()` (or copies the
  state some other way), the shadow is harmless but inert and adopted tabs lose their
  session history again, with no error: check
  `JSON.parse(SessionStore.getTabState(tab)).entries.length` of a handed-over tab
  against its history; if `SessionSaver.run` is renamed or stops writing at once, the
  save logs `session save after a window handover failed` (or writes nothing) and a
  crash within 2 to 15 s of a handover loses the tabs again: check
  `sessionstore-backups/recovery.jsonlz4` right after a close. Individual
  adoption does not keep native tab-group membership or a multiselection, which
  Bento does not use. Regression checks: with two workspaces, give a tab of the
  second workspace unique state (form text), open a second window so it claims that
  workspace, close it with Cmd+Shift+W, the close button and `window.close()`: the
  tab keeps its tab id, its BrowsingContext id and its text in the remaining window,
  stays in its workspace (hidden from that window's sidebar), the panel layout is
  intact when the workspace is shown again, the tabs keep their order, a DevTools
  toolbox open on the window's selected tab follows it, and no blank tab remains.
  After 15 s, dragging a handed-over tab out of the window that received it and
  back releases its workspace like any drag (the expired hop no longer matches;
  tools never deletes the `bento.handover` value and chrome prunes expired hops
  only when it appends the next). Close two windows in a row with a
  third open: workspace, folder and panels survive both hops. From a page opened by
  `window.open()` call `window.close()` with two windows open: only that tab closes.
  Press Cmd+Q right after closing a window: the session restores both windows' tabs,
  the handed-over ones with their history. Open or navigate tabs in a second window,
  close it, and `kill -9` Bento 0.3 s and 3 s later (a test profile only): the next
  launch restores every handed-over tab once, with its history, workspace, folder and
  pin; `recovery.jsonlz4` is written about 50 ms after the close for a few tabs
  (about 300 ms for 48), before any natural write.
  A tab with a beforeunload prompt answered "Stay" on the close leaves the window
  untouched, and closing it again while the prompt is up hands nothing over.
- Firefox 157.0.1 review (2026-10-12): `tabbrowser.js` is now the ES module
  `Tabbrowser.sys.mjs` and its tab-closing method is the private
  `#beginRemoveTab`, so Bento no longer wraps it. Closing the selected tab runs
  Firefox's `#blurTab` (TabSelect and the tabpanels `select` event) before it
  sets `tab.closing`, with no await between them. Every selection signal
  therefore queues one microtask (`reconcile` and `runReconcile`) that reads the
  final `selectedTab` and `tab.closing` after `#beginRemoveTab` returns; no
  Firefox patch is needed. `insertBrowser` is public (was `_insertBrowser`),
  `UrlbarUtils.sanitizeTextFromClipboard` moved to `UrlbarShared`, the
  SessionStore import uses the `moz-src:///browser/components/sessionstore/`
  URL, `_getTabProgressFilter` is gone, so the progress filter re-attach is
  removed, and the megalist hand-rolled search rules are gone. In-process
  `about:` pages (Settings) deliver `resize` events to the chrome window's
  bubbling `resize` listener, so `attachWindowResizePerfMode` ignores events
  whose target is not the chrome window; without that guard the Settings
  freeze and thaw cycle re-triggered itself every 300 ms and closed open
  Settings dropdowns. Added regression checks: close the selected tab, a
  multi-selection, and the last tab and confirm no ghost strip panel appears
  (reconcile after `TabClose` lists no closing tab); with a Settings tab open,
  confirm no `bento-settings-about-live-resize-frozen` mutations while idle and
  that a Settings `moz-select` opens by mouse and keyboard.
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.js`
  - `src/browser/base/content/bento-shell-mount.css` (see Chrome Layout Stylesheet)
  - `src/browser/base/content/bento-chrome-theme.css`
  - `src/browser/base/content/bento-chrome-tokens.css`
  - `src/browser/base/content/bento-chrome-themes/*.css` (see Chrome Theme Sheets)
  - `engine/browser/base/content/browser-fullScreenAndPointerLock.js`
  - `engine/toolkit/content/widgets/infobar.css`
  - `patches/core-ui/10-bento-infobar-accent-token.patch`
  - `patches/core-ui/11-dom-fullscreen-splitview-browser.patch`
  - `patches/chrome-layout/**`
- Bento functionality: mounts the Bento chrome shell, coordinates panel browser
  visibility and geometry, renders chrome-side menu overlays for sidebar and
  panel actions, hands focus back to the sidebar frame for chrome-originated
  shell UI actions such as inline tab/folder rename, routes `Cmd/Ctrl+T`,
  sidebar `New tab`, and native top-urlbar fallback opens to the centered
  address/search overlay, routes `Cmd/Ctrl+L`, `Cmd/Ctrl+E` and direct
  expanded-sidebar URL row activation to the same overlay anchored over the row
  (the palette's top-left corner is the row's, its header is the row grown, and it
  grows from the row's box on the `reveal` spring pair), asks the row for its rect
  over the sidebar address frame-script channel (an `open-request` message scoped by
  window id and bridge token, answered through the existing `BENTO_OPEN_ADDRBAR`
  title signal; a 120 ms timer, a sidebar that is collapsed, hidden or pushing, and a
  row that is not laid out all open the centered overlay; Esc, an outside click or
  another overlay cancels a request still waiting), tells the row over the same channel
  when the anchored palette is shown over it and when it starts to hide (a
  `palette-over-row` message with the same scope; the row fades its border out
  meanwhile; a new sidebar document announces itself with the
  `BENTO_SIDEBAR_ADDRESS_READY` title, on which chrome forgets what it last sent the row
  and sends it again), routes submitted
  address/search text through Firefox URI fixup, resolves one-shot
  address-palette non-default search-engine submissions through Firefox
  `SearchService` without changing the default engine, handles `Cmd/Ctrl+S`
  sidebar minimization according to Bento Settings, opens privileged
  new-tab address submissions such as `about:preferences` through
  `gBrowser.addTrustedTab` when WebExtension tab creation would reject them,
  reveals the main content slot after committed address/search submissions,
  updates panel focus rings, navigator active markers, and strip reveal from
  chrome `focusin` plus a reconciled `.browserContainer` / `<browser>` click
  fallback for privileged `about:*` documents that do not reliably emit
  chrome-side focus,
  rejects script-like address schemes and performs content loads with
  `LOAD_FLAGS_DISALLOW_INHERIT_PRINCIPAL` plus an explicit triggering
  principal,
  emits scoped sidebar address
  snapshots for active URL/title/loading/security/bookmark state, opens
  Firefox's native identity popup from the sidebar security button, toggles
  regular Firefox bookmarks from the sidebar address star with stale
  tab/URL/snapshot guards, copies the current sidebar URL through Firefox's
  native clipboard helper with the same stale tab/URL/snapshot guards, lets
  direct sidebar URL row editing overhang the sidebar without resizing the
  sidebar frame or moving content, caps the sidebar-anchored address overlay
  below the centered overlay size,
  keeps the collapsed sidebar host width at one collapsed control plus
  symmetric collapsed-sidebar inline padding through the generated chrome token
  and has no host width transition (collapse and expand slide the host and the
  page as one strip, see Chrome Layout Stylesheet),
  leaves the collapsed workspace-switcher section unpadded so its centered
  avatar trigger remains the same square size as the other collapsed rail
  controls,
  hides the native top URL/search field under a Bento
  chrome attribute while keeping toolbar and window controls visible on the
  sidebar-matched background in no-panel view, and on the sidebar-matched
  background on the sidebar side of the divider plus neutral-14 on the
  main-content side when panels are visible (the same neutral-14 on both sides while the
  sidebar is the collapsed rail), and without Firefox's toolbox
  bottom separator,
  extends the sidebar right divider through the native top toolbar,
  aligns Firefox's native Back/Forward/Reload control cluster with the Bento
  sidebar's right edge as the sidebar is resized, mounts a shared modal
  toolbar scrim as a top-layer manual popover so native toolbar/urlbar controls
  do not paint above Bento modal scrims, leaves that toolbar scrim disabled for
  the floating address bar and the command palette, keeps the address palette
  on an opaque neutral CommandPalette surface without content scrim or chrome-side frost capture,
  reads global clipboard text for empty new-tab address opens, only while
  Firefox's `browser.urlbar.suggest.clipboard` pref is true, and forwards only
  validated `http`/`https` clipboard URL specs into the extension frame,
  keeps the floating address bar below the workspace manager, suppresses
  address-bar autofocus when an empty workspace created from that manager
  triggers native urlbar focus, opens the manual browser-session merge palette from the sidebar
  footer in a persistent
  chrome-hosted overlay frame, delivers open/close lifecycle nonces into that
  extension frame, opens Firefox's native app menu from a sidebar footer button
  by anchoring `PanelUI.panel` to a temporary chrome-side element with left-edge
  footer alignment and temporary native panel animation suppression, adds a
  "Bento Settings" `toolbarbutton.subviewbutton` directly above Firefox's
  Settings item in the app menu main view (inserted on the panel's bubbling
  `ViewShowing` for `#appMenu-mainView`, so any way of opening the menu gets it
  exactly once; its command calls `showSettingsPalette` and Firefox's panel close
  listeners hide the menu), opens the manual merge palette from the command
  palette overlay's title signal and from a `BentoOpenMergePalette` event that
  the native Bento Settings page dispatches on its top chrome window, opens
  Firefox's native downloads panel from a sidebar footer button by anchoring
  `DownloadsPanel.panel` to a temporary chrome-side element with the same
  left-edge footer alignment and animation suppression, patches
  `DownloadsButton.getAnchor()`/`releaseAnchor()` so automatic native downloads
  panel opens use a sidebar fallback anchor placed from the Downloads button's
  edges that the shell reports (`BENTO_DOWNLOADS_ANCHOR`), hides the stock toolbar
  `#PanelUI-button`, `#downloads-button`, and `#fxa-toolbar-menu-button`,
  collapses native nav-bar `toolbarspring` gaps while Bento's sidebar
  addressbar mode is active, and right-aligns the browser extension toolbar
  buttons with a marked first extension child while hiding the native post-tabs
  titlebar spacer, and aligns Firefox's native bookmarks toolbar with Bento's
  panel-strip start edge without pushing Bento or Firefox-native sidebar content
  down, maps Firefox's native Customize Toolbar screen surfaces, buttons, links,
  palette items, and overflow-panel preview through the same generated Mux UI/Bento
  chrome tokens, themes Firefox's Passwords `about:logins` documents, the sidebar
  megalist and the other in-scope about: pages with the window's workspace theme and UI
  mode (see About: Page Theming below; patches 13 and 14 keep only shapes and elevation),
  opens Firefox DevTools toolboxes in trusted Bento panels from content
  context-menu inspect commands, renders panel-scoped
  Back/Forward session-history popups from panel headers, preserves DOM
  fullscreen by hiding Bento-owned chrome, panel headers/loading overlays, flat
  panel controls, and focus-ring pseudo-elements while removing rounded panel
  clipping when Firefox's `inDOMFullscreen` attribute is set, permits visible
  split-view panel browsers to request DOM fullscreen through Firefox's
  active-browser check and pre-marks the exact requesting browser before
  fullscreen CSS applies, overrides Firefox's visual hiding of non-`.deck-selected`
  split-view panels for that requester, and exposes the chrome-side container
  behavior that extension code cannot perform directly.
- Vanilla Firefox surface touched or depended on: browser chrome DOM,
  `gBrowser`, `gBrowser.tabpanels`, browser panel elements, split-view markers,
  `gBrowser.selectedBrowsers`, `FullScreen.enterDomFullscreen`, chrome window
  events, native `#urlbar-input` pointer/focus events,
  `#urlbar-container` and `#search-container` chrome CSS,
  `#nav-bar`, `#navigator-toolbox`, `#nav-bar-customization-target`,
  `#PersonalToolbar`, `#customization-container`,
  `#customization-palette`, `#customization-footer`,
  `#customization-panelWrapper`, `#bento-strip-container`, native `#sidebar-title`,
  native `#sidebar-box`, native `#sidebar-splitter`, native Bookmarks sidebar
  `moz-input-search`, native History and Synced Tabs sidebar component shadow
  roots and `moz-input-search` fields, Passwords `about:logins` documents,
  shared component stylesheets, and `chrome://global/content/megalist` sidebar
  document/component stylesheet,
  `#unified-extensions-button`, `#fxa-toolbar-menu-button`, native toolbar
  springs, extension browser-action toolbar children, `#back-button`,
  `#forward-button`, `#stop-reload-button`, toolbar geometry,
  `#bento-sidebar-chrome-divider`, and chrome `ResizeObserver`,
  `#bento-shell-frame` geometry for anchored address-overlay placement,
  native identity
  chrome (`gIdentityHandler`, `#identity-box`, `#identity-icon-box`,
  `#identity-popup`, `PanelMultiView.openPopup`), Firefox app-menu chrome
  (`PanelUI`, `#appMenu-popup`, the template-created `#appMenu-mainView` and
  its `#appMenu-settings-button`, the bubbling `ViewShowing` event,
  `CustomizableUI.maybeAutoHidePanel`, `#PanelUI-button`), Places bookmark APIs and
  Places observer events, `gURLBar.view.close()`, the `browser.urlbar.suggest.clipboard`
  pref (default true in `browser/app/profile/firefox.js`), frame focus, title/actor messaging paths,
  process-wide listener registries that outlive a chrome window and must be
  released on the window `unload` event:
  `AddonManager.addAddonListener` / `removeAddonListener` (a strong `Set` in
  `AddonManager.sys.mjs`), `PlacesUtils.observers` (`PlacesObservers`)
  `addListener` / `removeListener` (strong JS listener list; removal matches the
  same callback and event-type list), and the `Services.obs` observer service
  (`enumerateObservers` / `addObserver` for the ExtensionsUI permission-prompt
  topics, added once per process for the shared ExtensionsUI singleton, never
  per window),
  the chrome-only, bubbling `pagetitlechanged` event that
  `WindowGlobalParent::RecvUpdateDocumentTitle` (`dom/ipc/WindowGlobalParent.cpp`)
  dispatches on a top-level document's embedding `<browser>`, and the
  `<browser>.contentTitle` and `<browser>.currentURI` getters
  (`toolkit/content/widgets/browser-custom-element.mjs`),
  which the mount script's one delegated `window` listener uses to receive every
  `BENTO_*` title-IPC sentinel from the shell and overlay frames (the same event
  and getter `Tabbrowser.sys.mjs` uses for tab labels),
  chrome-hosted extension frame lifecycle messaging through `messageManager`,
  split-view `.browserContainer` click events and `<browser>` focus/click
  events,
  chrome `<browser>.loadURI()` with system principals for Bento extension-frame
  entries,
  `SearchService.sys.mjs`, `SearchService.promiseInitialized`,
  `SearchService.getEngineById`, search-engine `getSubmission().uri.spec`,
  `gBrowser.addTrustedTab` for privileged address-entry new-tab submissions
  and DevTools panel tabs,
  `browsingContext.sessionHistory`, `SessionStore.getSessionHistory`,
  browser `gotoIndex()`,
  `DevToolsShim.on/off('toolbox-ready')`,
  `DevToolsShim.getToolboxes()`, the
  `about:devtools-toolbox?type=tab&id=<browserId>&tool=<tool>` URL contract,
  `gContextMenu.targetIdentifier`, `toolbox.commands.descriptorFront.browserId`,
  `toolbox.selectTool`, inspector front
  `getNodeActorFromContentDomReference`, inspector selection `setNodeFront`,
  accessibility-panel `selectAccessibleForNode`, Tabbrowser's per-tab progress
  filter (the private `#tabFilters` map in `Tabbrowser.sys.mjs`, which Firefox
  157 no longer exposes through an accessor, so Bento cannot re-attach it),
  `BrowsingContextWebProgress` (which reports an already-attached listener as
  `NS_ERROR_FAILURE`), `Element.moveBefore`
  (`ParentNode.webidl`, no pref) for the startup `#tabbrowser-tabbox` and
  `#bento-side-panel-host` relocations, the frameloader preservation
  `XULFrameElement` (`BindToTree` / `UnbindFromTree` `IsMove()`) and
  `MozBrowser.connectedMoveCallback` provide on a move (an
  `insertBefore` / `appendChild` move recreates it), the duplicate
  `ChromeUtils.registerWindowActor` `NotSupportedError` from `JSActorService`,
  and injected side-panel header/restore-handle chrome elements.
- Why this cannot stay extension-only: privileged extension UI cannot directly
  reparent, size, or reconcile Firefox browser panels inside the chrome document
  without a small chrome-side mount and bridge.
- Firefox update risk: upstream changes to `browser.xhtml`, tabbrowser panel
  structure, split-view implementation, browser actor messaging, URI fixup, or
  chrome event ordering can break panel layout, focus, inline sidebar rename,
  title-IPC delivery (if `pagetitlechanged` is renamed, stops firing for
  extension-process or in-process `<browser>` elements, stops being dispatched
  synchronously with an updated `contentTitle`, or stops bubbling to the chrome
  window, every shell and overlay message is lost because nothing polls; if
  `currentURI` lags the first title event of a new document or stops matching
  the extension host, the document check ignores legitimate titles; the shell's
  `sendChromeTitle` writer also assumes the content process reports a title from
  a runnable queued by the first write (`Document::NotifyPossibleTitleChange` and
  `DoNotifyPossibleTitleChange` in `dom/base/Document.cpp`) and that a
  `MessagePort` message posted afterwards (`MessagePort::Dispatch`,
  `dom/messagechannel/MessagePort.cpp`) runs after it, both being Normal-priority
  main-thread dispatches ordered by creation (`ThreadEventTarget::Dispatch` in
  `xpcom/threads/ThreadEventTarget.cpp`, `Task::PriorityCompare` in
  `xpcom/threads/TaskController.h`). If either runnable gains a different
  priority or event queue, or the report starts reading the title earlier, a sent
  title is lost again. Timers cannot replace the port because
  `TimeoutManager::RunTimeout` (`dom/base/TimeoutManager.cpp`) batches every
  expired timeout into one task. Rerun the sidebar-reload check in
  `docs/technical/shell-chrome-bridge.md` ("Title IPC pitfalls") on a profile
  with `welcomeSeen` false after any change to document title reporting),
  overlay shortcuts, merge-palette lifecycle dispatch, address/search
  navigation, one-shot search-engine resolution, panel focus detection on
  privileged `about:*` pages, sidebar address scoping,
  native identity/app-menu popup anchoring, bookmark state, native URL-bar and
  toolbar app-menu hiding, native toolbar surface/separator/sidebar-divider styling,
  native Customize Toolbar markup and token variable names, Passwords
  `about:logins` and megalist stylesheet load order, native navigation-button
  alignment, or visibility (the about: pages' colour tokens and root attributes are
  covered under About: Page Theming). A rename or
  semantic change to AddonManager listener removal, `PlacesObservers.removeListener`,
  or the chrome window `unload` event silently brings back per-window leaks:
  closed Bento windows stay alive until quit. If `moveBefore` stops preserving a
  `<browser>`'s frameloader (`XULFrameElement` move handling or
  `MozBrowser.connectedMoveCallback` changes), the first tab silently gets a new
  BrowsingContext on every window open and, with no re-attach since Firefox 157,
  the first tab loses its progress events for good while `Tabbrowser.destroy()`
  throws on window close. If a future Tabbrowser exposes its filters again, a
  re-attach safety net can return. If `PanelMultiView` stops bubbling
  `ViewShowing` from `#appMenu-mainView` to `#appMenu-popup`, or renames
  `#appMenu-mainView` or `#appMenu-settings-button`, the Bento Settings item
  silently disappears (a missing Settings button logs
  `appMenu-settings-button missing` in the Browser Console); if
  `CustomizableUI.maybeAutoHidePanel` stops hiding the panel after a
  `subviewbutton` command, the item opens Settings but leaves the menu open. Hooks guarded by `typeof` skip silently when a private member is renamed; the
  firefox-compat registry lists those members and reports the missing ones
  (below).
- Regression checks for future updates: run `pnpm run firefox:compat:engine`
  against the target source before anything else and fix or remove every hook it
  reports missing, open Clear recent history from the browser window in light
  and dark mode and confirm its controls have Bento borders and fills, confirm the Browser Console shows
  `[bento-compat] probed N members` with no `[bento-compat] missing` errors in a
  built app, run `pnpm run test:panels -- --app <built app>` (the panel suite: it
  builds two panels through the add-panel path, switches the main tab and closes both
  headless, and checks split-view state, activity flags, geometry and each panel's
  pixels, including `splitViewPanels` empty and `[splitview]` clear at main only, see
  [chrome-panel-rendering.md](technical/chrome-panel-rendering.md#panel-suite)), run
  the flat panels manual checklist in
  `plans/flat-panels-browser-verification-checklist.md`, verify a workspace
  with no side panels clips page content inside the rounded main content frame
  corners during normal browsing without a square tabbox/tabpanels backing
  corner showing behind the rounded clip, uses neutral-5 behind the main slot,
  hides the sidebar right border and top-toolbar divider, keeps live window,
  Bento sidebar, and panel-splitter resize smooth when `about:preferences` or
  `about:settings` is open in any foreground or background tab, while chrome
  resize observers are deferred, every settings about-page browser is
  held at its pre-gesture viewport geometry, layer-preserved, and docshell-paused
  only for the live gesture then restored to its previous inline geometry and
  active state, panel-view and no-side-panels main frames keep their full
  configured shadows throughout the live gesture without a resize-only outline
  override, run
  `pnpm run chrome:resize-check` after chrome token changes, and removes that
  frame during DOM fullscreen,
  verify sidebar context menus still dispatch tab, folder, and
  workspace actions including moving a
  folder to another workspace, verify `Cmd/Ctrl+L` and
  `Cmd/Ctrl+E` open the address/search overlay anchored over the expanded-sidebar
  URL row (its top-left corner on the row's, the current address selected) from
  chrome focus and from web content focus, and open it centered with the sidebar
  collapsed or hidden, verify `Cmd/Ctrl+T` opens the centered overlay in new-tab
  mode, verify Esc or an outside click right after `Cmd/Ctrl+L` leaves no palette
  behind, verify collapsing or hiding the sidebar right after `Cmd/Ctrl+L` opens it
  centered, verify clicking the expanded-sidebar URL row opens the address/search
  overlay anchored over that row (no new Firefox internal is read: the row rect comes
  from the shell, and the placement from `#browser` and `#bento-shell-frame`
  geometry already listed here),
  verify clicking or programmatic focus into Firefox's hidden native top address
  input opens Bento's centered address entry and does not leave the native urlbar
  suggestions dropdown open, verify the native top URL/search field, stock
  toolbar app-menu button, stock toolbar downloads button, and stock toolbar
  Account menu are hidden while
  the sidebar footer Firefox-menu button opens the native app menu with
  submenus, Settings, More Tools, Help, update/sign-in banners, and keyboard
  shortcuts intact and grows rightward from the trigger when space allows,
  without sliding in from the top or bottom, verify the app menu lists
  "Bento Settings" directly above Settings with the same styling, hover and
  focus ring in light and dark modes, only once after repeated opens and in a
  second window, that arrow keys reach it, and that Enter or a click closes the
  menu and opens the Settings palette, verify the sidebar footer is the same five buttons (no
  Settings, merge or progress button) in the expanded and collapsed rail while a
  merge runs, and that a running merge shows as a card over the bottom of the tab
  list, verify the command palette's Merge browser session
  command and the Settings palette's Merge browser session row open the merge
  palette, verify the
  sidebar footer Downloads
  button opens Firefox's native downloads panel with recent download actions and
  download history intact while using the same footer-side alignment and no
  top/bottom slide, verify that when Firefox opens its own downloads panel (a
  started download, or `DownloadsPanel.showPanel()`) it attaches to the Downloads
  button in the expanded footer and the collapsed rail, with and without a merge
  card showing, verify the native top toolbar matches the sidebar
  background with no divider in no-panel view, matches the sidebar background
  on the sidebar side of the divider in panel view, switches to the panel-strip
  neutral-14 backdrop on the main-content side across `#navigator-toolbox`,
  `#TabsToolbar`, and `#nav-bar` when panels are present, uses neutral-5 behind
  the main content with no panels, and matches neutral-14 behind the panel strip
  when panels are present, including clipped/native-titlebar fallback pixels from `body`,
  `body::after`, and `#browser`, and the
  `#bento-toolbar-main-backdrop` layer behind the panel navigator/extension
  buttons, with split-view panel frame backplates resolving to the same
  neutral-14 value rather than neutral-5, and has no bottom separator line,
  verify the sidebar right divider
  reaches the top of the window, verify the native Back/Forward/Reload control
  group stays on the sidebar side of that divider and moves continuously while
  dragging the sidebar splitter without width-transition smoothing or XUL/native
  splitter competition, using pointer capture and cached drag geometry instead
  of live rect reads while still animating collapsed/expanded sidebar state,
  verify the panel navigator sits flush with the sidebar divider after the
  native Reload/Stop control, verify browser extension toolbar buttons align to
  the right side of the top bar without a post-tabs spacer gap, and verify that
  the native bookmarks toolbar starts at the panel-strip edge and tracks
  sidebar resize/collapse without creating a gap above Bento's sidebar address
  field or Firefox's native Bookmarks sidebar search field, verify Cmd+Shift+B
  show/hide does not visibly push sidebar contents before correcting (and, for
  the Bento bookmarks toolbar strip, that the panels shrink with it in one
  motion while the sidebar stays still, and that its edges line up with the
  workspace switcher and the panels), and verify
  that the native Bookmarks sidebar can be resized from its own right edge
  independently of the Bento sidebar handle, and that the navigator follows the
  sidebar divider continuously during
  sidebar-handle drag instead of jumping on mouseup while extensions remain
  right-aligned,
  verify dragging a side-panel favicon button reorders panels rather than
  moving the window, while dragging unused top-bar space still moves the
  window, verify rapid clicks on the panel navigator's previous/next controls
  cycle panels without maximizing or restoring the window, and verify hovering
  each navigator button opens its Mux UI tooltip at that button without
  blocking clicks or drag reorder, with the main slot showing the selected
  page title,
  verify Customize Toolbar mode uses Mux UI/Bento token surfaces for the main
  palette, bottom footer, Restore Defaults/Done buttons, Manage Themes link,
  and overflow-menu preview in light and dark modes,
  verify the expanded sidebar cannot be dragged narrower than the
  width where Back/Forward/Reload stop moving left so the divider never appears
  behind those buttons, while the panel-strip scrollbar remains in the bottom
  inset of the panel strip with splitter-matched thickness and equal top/bottom
  clearance, verify remaining toolbar buttons, extension buttons, toolbar
  customization, titlebar controls, and window dragging still work, verify two
  Bento windows do not leak sidebar address URL/title/security/bookmark
  snapshots across windows, verify clicking the sidebar
  security control opens Firefox's native identity popup with native content,
  verify the expanded-sidebar address overlay can extend over the panel
  strip/main content while editing, stays smaller than the centered
  overlay, and closes after Escape, submit, and outside
  click,
  verify the native Bookmarks sidebar title uses Mux UI `label-l` typography,
  its icon/title/chevron are vertically centered, and its search field matches
  the Bento sidebar address field in light and dark modes, verify History and
  Synced Tabs sidebar search fields use the same search field colors and that
  the sidebar switcher dropdown text is consistent across Bookmarks, History,
  Synced Tabs, and Passwords, verify the Passwords sidebar megalist search
  field, cards, actions, alerts, and the full-page Passwords page/import report
  resolve through forced light neutral Mux UI token colors instead of OS
  dark/native defaults,
  verify regular bookmarks outside the "Saved panels" folder fill the sidebar
  star while saved-panel-only bookmarks do not, verify rapid navigation or tab
  switching during a sidebar star toggle does not mutate the stale page, verify
  the sidebar Copy URL button writes the current selected main-tab URL to the
  global clipboard and shows a `Copied` tooltip after the write succeeds, verify
  `Cmd/Ctrl+ArrowLeft` and `Cmd/Ctrl+ArrowRight` inside side-panel content
  navigate that panel's own history without moving panel focus (inside an
  editable field of a web page they also step history, or are swallowed with no
  history, instead of moving the caret: chrome takes them before content, an open
  issue in [panel-traversal-focus.md](technical/panel-traversal-focus.md)), verify
  `Cmd/Ctrl+Shift+ArrowLeft` and `Cmd/Ctrl+Shift+ArrowRight` cycle panels with
  focus in an `http(s)` page, an iframe inside it, a `file://` page and
  `about:newtab` while plain Left/Right arrows still reach side-panel content
  such as videos, verify
  `Cmd/Ctrl+S` follows Bento Settings by either collapsing the sidebar to the
  rail or hiding it from layout, verify left-edge hover reveals the collapsed
  rail over content without pushing content, and verify pressing the shortcut
  again restores it, verify
  `Cmd/Ctrl+W` from a focused side panel showing `about:preferences` or
  `about:settings` closes that panel rather than the main content tab, verify
  right-clicking a side
  panel or sub-panel header Back or Forward button shows that panel's own
  previous, current, and next session-history entries and selecting an entry
  navigates that panel rather than the main tab, verify
  `FIXUP_FLAG_ALLOW_KEYWORD_LOOKUP` still resolves default search-engine
  submissions, verify selecting a non-default engine in the floating address
  palette sends only that submitted non-URL search to the selected engine,
  verify URL-like input ignores the selected one-shot engine, verify the picker
  resets to Firefox's current default on the next open and does not mutate Bento
  Settings/default search, verify engine lookup/submission failures fall back to
  URI fixup, verify submitting `about:preferences` from both current-tab and
  new-tab address-entry mode opens the native preferences page, verify
  submitting a floating-address search while the panel strip
  is scrolled to side panels reveals the main content slot, verify clicking into
  `about:preferences` and `about:addons` in the main content slot also updates
  the focus ring/navigator marker and scrolls the strip back to main without
  stealing focus from clicked controls, verify Shift-wheel cycling from the
  first side panel back to main clears the side-panel focus ring and keeps the
  main-slot ring visible, verify tabbing through controls inside those
  `about:*` main-slot pages keeps the main-slot focus ring visible, verify native URL bar
  inset controls and the
  search-mode switcher popup inherit Bento token colors in light and dark modes,
  verify notification bars such as the popup-blocked banner inherit Bento token
  colors in light and dark modes,
  verify manual browser-session merge, edit-workspace, confirm,
  and first-run welcome scrims cover the full chrome window including the address
  bar, verify the command palette does not dim the native toolbar/address bar, verify the sidebar merge card opens the merge palette, refreshes
  sources on every open, closes on Esc or close action, and never leaves the
  command palette and merge palette visible at the same time, verify the rail
  merge card's tooltip (`BENTO_RAIL_TOOLTIP`, shown in the panel navigator tooltip
  overlay beside the ring on hover and keyboard focus, hidden on leave, blur,
  rail expand and merge palette open), verify the floating
  address bar does not dim the native toolbar/address bar, sidebar, or page
  content and opens as an opaque neutral CommandPalette surface without waiting
  for a frost snapshot, verify copying `https://example.com/` and pressing
  `Cmd/Ctrl+T` shows the clipboard URL as the first new-tab address result and
  that setting `browser.urlbar.suggest.clipboard` to false removes the row
  without reading the clipboard (the pref must still exist and keep its
  boolean type in `browser/app/profile/firefox.js`; Bento reads a missing pref
  as true and a non-boolean pref as off),
  verify creating a workspace from the workspace manager
  keeps that manager above and focused if the address palette opens underneath,
  verify sidebar tab and folder
  `Rename` context-menu actions focus the inline field and select its text for
  immediate typing, verify side-panel and
  sub-panel headers stay on their neutral-5 surface and header
  hiding/restoration still works from the panel header menu and the restore
  handle while main-panel headers stay unavailable, verify video
  fullscreen from the main content slot and from a side panel hides the sidebar,
  panel navigator, strip scrollbar, panel trailer, panel header/loading overlay,
  non-requesting side-panel slots, rounded panel framing, and Bento focus rings
  in both side-panel and no-side-panel workspaces, and does not show a neutral
  chrome background in place of the side-panel video, verify
  `Inspect in Panel` and `Inspect Accessibility Properties in Panel` appear only
  when the corresponding stock Firefox context-menu item appears, open a
  page-hosted DevTools toolbox in an adjacent Bento panel, select the clicked
  node, coexist with the stock docked toolbox, reuse the existing pair for the
  same caller and inspected tab, replace the single main-content pair when a
  different main tab is inspected, verify a DevTools panel paired with a
  subdivided side panel shows a horizontal connector centered on that sub-panel
  while the full-height boundary remains draggable, verify dragging the DevTools
  panel beside a subdivided panel only offers root-level placement and does not
  leave the panel stuck, verify focusing a sibling panel in the same subdivision
  does not show the DevTools focus indicator for the linked sub-panel, verify
  DevTools panels cannot persist in the pinned panels rail after close or restart
  while normal pinned panels still can, verify dragging a pinned panel favicon
  reorders the global sidebar rail with the same dimmed source, accent insertion
  marker, and settle animation as the top panel navigator while a normal click
  still opens the pin, and close ephemeral toolbox tabs on
  caller removal, inspected-tab closure, and restart, verify process-wide
  listeners are released on window close (wrap `AddonManager.addAddonListener` /
  `removeAddonListener` and `PlacesUtils.observers.addListener` / `removeListener`
  from the Browser Toolbox Console, open a second Bento window, close it, and
  confirm the live Bento listener count returns to its prior value), verify the
  first tab keeps its frameloader and progress filter through the startup
  re-parenting (a `browsing-context-attached` / `-discarded` observer shows one
  attach and no discard for a new window's first tab, and its
  `browsingContext.id` is unchanged), then open several
  windows, navigate the first tab and confirm `onLocationChange` /
  `onStateChange` reach the tab label, urlbar, and sidebar address, then close
  each window with the Browser Toolbox Console open: no `Tabbrowser.destroy` or
  `removeProgressListener` error, no `'BentoKey' actor is already registered`
  warning, no `setSplitViewPanelActive` message), run
  `node --check src/browser/base/content/bento-shell-mount.js`, and the relevant
  extension typecheck/lint/build commands after any rebase, and verify title-IPC
  delivery after any Firefox update that touches `WindowGlobalParent.cpp`,
  `browser-custom-element.mjs`, or `Tabbrowser.sys.mjs` title handling: confirm
  `RecvUpdateDocumentTitle` still dispatches `pagetitlechanged` with
  `CanBubble::eYes` and `ChromeOnlyDispatch::eYes` on the embedder element and
  that `currentURI` already reflects the new document when its title event
  arrives (the Browser Console must not show `ignoring title from unexpected
document`), then in a built app open the command palette, address bar, a sidebar context menu,
  the workspace switcher, a confirm dialog, and the welcome flow and confirm each
  opens and closes (those paths cross the shell, overlay, menu, and panel-trailer
  frames), and confirm a `BENTO_PANELS` change such as toggling Auto/Light/Dark
  or adding a panel reaches chrome in the same paint as the sidebar. Idle CPU
  wakeups with all overlays hidden must stay near zero (no title timers or
  `requestAnimationFrame` loop).
- Rollback or migration notes: keep fallback behavior extension-driven where
  possible. If upstream Firefox grows a supported API for the needed panel
  operation, prefer migrating to that API and shrinking this mount. If
  `pagetitlechanged` is removed or changes semantics, the previous receiver was
  per-frame `setInterval` (60 ms and 200 ms) and shell-frame
  `requestAnimationFrame` loops reading `contentTitle` (see git history of
  `attachPaletteCloseListener`).

### Lazy Overlay Documents

- Status: Active
- Last updated: 2026-11-18
- Workspace layers document (2026-11-14): the workspace switcher, edit-workspace and
  confirm overlays are one document (`workspace-layers.html`) in one host,
  `#bento-workspace-layers-host` with `#bento-workspace-layers-frame`, both created by
  the mount (`ensureOverlayHost`, `createOverlayFrame`) at window startup. Patch
  `chrome-layout/01-bento-shell-mount.patch` no longer declares
  `#bento-confirm-host` and `#bento-confirm-frame` (exported through the patch-stack
  workflow; the other patches changed only in their commit ids and the `index` line of
  `chrome-layout/02`, whose hunk moved up 8 lines). The host's z-index follows the
  layer it shows (switcher 99995, edit 99997, confirm 99998), it is created before the
  welcome and embedded import hosts so document order breaks z-index ties as before,
  it stays `display: flex` and never resizes (the switcher's `window.screenLeft`
  math), it appears at once (`[data-bento-layer]` has no transition) and fades out
  on the modal role from `bento-shell-mount.css` with a generated twin. The host
  presentation query carries the shown layer and the request id of its open (`layer`
  and `requestId`, written by `BentoShellBusChild` as `data-bento-host-layer` and
  `data-bento-host-request`); the layer open titles carry that id
  (`<prefix>:<uuid>:<ts>`), and chrome rejects one without a valid id. The actor also
  writes the generation (`data-bento-host-generation`), and the host takes pointer input
  only after the document's `BENTO_LAYER_RENDERED:<uuid>:<generation>` report matches the
  current presentation. Titles from the frame are
  `BENTO_LAYER:<layer>:<title>`. The chrome Esc handler now picks the top-most open
  overlay by z-index and document order (`topEscapeOverlay`) for every overlay; it
  uses `Node.compareDocumentPosition` on the hosts, no Firefox-private member.
  Regression checks: after `pnpm run build`, `BentoOverlayStats.created` starts
  with `workspace-layers` (`eager`, `readyBy: 'signal'`) and lists no `confirm`,
  `edit-workspace` or `workspace-switcher`; `document.getElementById('bento-confirm-host')`
  is null; open the switcher from the sidebar (anchored to its trigger, also with
  the rail collapsed), then Edit this workspace and Delete from it (the host stays
  up, its z-index becomes 99997 and 99998, the frame keeps the focus), Edit all
  workspaces (the workspace palette opens, the layers host fades out), Delete from
  the workspace palette (the confirmation opens over it and the palette stays);
  `Cmd+Alt+P` with the confirmation open shows the command palette above it, and
  Esc closes the palette first (its document closes it; the confirmation stays);
  a click outside the edit dialog closes it, a click outside the confirmation does not; repeat in a private window and a second
  window, and switch the colour mode with each layer open.
- Host presentation gate (2026-10-31): `setFrameSrc` merges a hosted-overlay hint
  into the existing hash; hidden shell overlays default to unpresented before
  module initialization. After readiness, the manager queries the current
  `BentoShellBusChild` through `WindowGlobalParent.getActor` / `JSActor.sendQuery`
  and waits for its synchronous root-state update/event acknowledgement before
  revealing or focusing. The child validates the own-shell policy and hint and
  uses `JSWindowActorChild.document`, rejecting destroyed or navigation-mismatched
  actors. Parent and child generations reject stale opens, hides, and replies;
  reloads replay the current open before reveal. False follows completed native
  exit opacity, or immediate menu/tooltip hide. Workspace-switcher layout remains
  retained while its final hidden commit now waits for opacity completion.
  This gates shell colour preparation without changing docshell activity,
  rendering priority, motion timing, or native compositor policy. Ordinary pages,
  sidebar, and panel trailers retain existing behavior. Live hidden-document
  suppression and whole-window timing remain pending. Regression checks:
  initial/prewarmed closed overlays process
  mode flips without catch-all transitions; opens wait for actor acknowledgement;
  hide-start keeps exits visible; completed/reduced-motion hides settle the latest
  mode; rapid reopen and reload cannot apply stale state. Check palette, Settings,
  workspace switcher, address bar, menu, and tooltip on regular/private windows.
  Rollback removes the presentation query, hash hint, and controller gate together;
  do not substitute `docShellIsActive` or a global compositor preference.
- Motion tokens change (2026-10-17): the palette, merge palette and confirm hosts
  declared in `browser-box.inc.xhtml` no longer carry the inline
  `transition: opacity 0.18s ease` (patch `chrome-layout/01-bento-shell-mount.patch`;
  the `index` blob ids of that patch and of `chrome-layout/02-bento-side-panel.patch`
  were recomputed, and both apply to the pristine 158.0 files). Their fade now comes
  from `bento-shell-mount.css` (`#bento-palette-host`, `#bento-merge-palette-host`,
  `#bento-confirm-host`: `opacity var(--muxui-semantic-motion-modal-transition)`);
  the hosts the mount script creates carry the same value inline. The `hide*`
  functions no longer wait a fixed 180 ms: `hideOverlayHostAfterFade` reads the host's
  computed opacity transition (`measureMotion`) and commits `display: none` on the
  `transitionend` or after the measured time, and every reveal calls
  `cancelMotion(host, 'hide')`. With no transition (reduced motion) the host hides at
  once. Needs `pnpm run build` (the patch changed).
- Firefox 158.0 review (2026-10-14): no private Firefox member in this entry
  moved. Runtime on 158.0 (first window, fresh profile): `BentoOverlayStats` lists
  `confirm`, `edit-workspace`, `workspace-switcher` (eager) and `addrbar`,
  `palette`, `menu` (idle) as `ready` with `readyBy: 'signal'` and none stalled;
  `welcome` is `ready` while the welcome flow shows; `workspace-palette`,
  `merge-palette`, `embedded-import` and `panel-navigator-tooltip` stay `absent`.
  The `loadURI failed` warning appears four times per window.
- Firefox 157.0.1 review (2026-10-12): nothing in this entry uses a private
  Firefox member that moved, and the compat probe stays at 0 missing. Runtime on
  157.0.1 with the merged tree: a first window lists `confirm`, `edit-workspace`,
  `workspace-switcher` (eager, `startup`), then `addrbar`, `palette`, `menu`
  (`idle`), each `readyBy: 'signal'`, none stalled; a window with the welcome
  open also lists `welcome` (`show`). Dist documents per window: 7, or 8 while
  the welcome is open. A cold palette
  (`Cmd+Alt+P` in a new window, before its idle creation) goes `absent` to
  `loading` with `pendingOpen: true` to `ready` by signal (first open wait 266
  ms), and `Esc` before it is ready cancels the pending open without showing the
  overlay. A cold address bar opens through `Cmd+L` (first open wait 157 ms) and
  accepts typed text. A confirm opened for window A leaves window B's confirm
  host hidden and its dialog without A's payload; cancelling in A deletes
  nothing. The `loadURI failed ... this.webNavigation is undefined` warning,
  recorded for the frames the mount navigates at startup, dropped from 11 to 4
  per window (the eager frames) because the lazy overlays are not created until
  needed; the warning itself is unchanged and also appears on 154.
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.js` (`createOverlayManager`, the
    `overlays` table, `createOverlayFrame`, `openOverlay`, `isOverlayOpen`, the
    `BentoAddrbarOpen` and `BentoMergePaletteLifecycle` frame scripts)
  - `patches/chrome-layout/01-bento-shell-mount.patch` (the palette,
    merge-palette, and menu `<browser>` elements it declares stay
    in the window; they are navigated on first use or at idle; the fading hosts
    lost their inline `transition`, see above; the confirm host left the patch on
    2026-11-14)
  - `extensions/bento-shell/src/bridge/overlayReady.ts` (shell side of the
    handshake) and `windowId.ts` (the window id every overlay bus is scoped by)
  - No new Firefox patch.
- Bento functionality: the sidebar shell, the panel trailer, and the workspace
  layers overlay (switcher, edit workspace, confirm) load at window startup.
  The address bar, command palette, and menu are created at idle after the launch
  veil lifts. The workspace palette, merge palette, welcome, embedded import,
  panel navigator tooltip, and (regular windows with the Bookmarks manager on) the
  bookmark popup are created on first use. Chrome reveals an overlay, and
  sends it anything, only after the document's `BENTO_OVERLAY_READY` title; a
  document that does not announce within 5 s is logged once and its open stays
  pending (no reveal). A pending open counts as open for Esc, the toggles, and
  outside click. Every overlay bus message names the chrome window it is for.
  `window.BentoOverlayStats` reports what exists and when.
- Vanilla Firefox surface touched or depended on:
  `document.createXULElement('browser')` creating a `type="content"`,
  `remote="true"`, `remoteType="extension"` `<browser>` in an already loaded
  `browser.xhtml` and appending it to a host that is `display: none` (the same
  attributes and hosts as before, only later in the window's life);
  `<browser>.loadURI()` with a system principal on such a new element (the
  existing `navigateChromeFrame` path); `<browser>` elements declared without a
  `src` staying inert until navigated; `window.requestIdleCallback`;
  `<browser>.messageManager.sendAsyncMessage` and `loadFrameScript` reaching a
  document that is still loading (they do not queue, which is why chrome waits for
  the announcement before it sends); `windowTracker.getId(window)` from
  `Extension.sys.mjs` for the window id stamped on the bus messages (already used
  for the frame URL hash); the `pagetitlechanged` event for a frame created after
  startup. No private member is used, so the firefox-compat registry has no new
  entry.
- Why this cannot stay extension-only: the overlay `<browser>` elements live in
  the chrome document and only chrome can create them.
- Firefox update risk: if a `<browser>` created after window load stops
  inheriting the extension process, or `loadURI` with the system principal is
  rejected for it, the first open of an idle or on-demand overlay stays pending
  with no visible effect and the 5 s stall error fires
  (`[bento-shell-mount] overlay <id> did not announce readiness`). If a remote
  `<browser>` without a `src` starts costing a document or process, the patch-declared
  frames cost memory at startup again; moving them out of the patch into
  `createOverlayFrame` is the fix. If `requestIdleCallback` is removed from chrome
  windows, the manager falls back to `setTimeout(0)`. If `windowTracker.getId`
  stops resolving, window ids are null and receivers accept every message (the
  old unscoped behavior), so cross-window isolation is lost until it is fixed.
- Regression checks for future updates: run `pnpm run build`, launch with
  `--jsdebugger`, and in the Browser Toolbox Console read
  `window.BentoOverlayStats`: right after startup `created` lists
  `workspace-layers`, and within a few seconds `addrbar`, `palette`, `menu`. Open the workspace palette, merge palette, and a delete
  confirmation once each and confirm every entry reports `readyBy: 'signal'` and
  `stalled: false`. On a profile with `welcomeSeen` false confirm the welcome
  overlay appears on first run. Hover a panel navigator button and confirm the
  tooltip follows the workspace theme and color mode after changing both in
  Settings. Then, in the Bento window: press the palette shortcut on a fresh
  profile and Esc at once (nothing may appear later); press the palette shortcut
  and the merge palette trigger back to back (only the merge palette may end up
  open, whichever loads first); open menus, the address bar, the merge palette,
  and a delete confirmation in two windows at the same time (each window keeps its
  own, and confirming deletes only that window's workspace); and open a menu in
  the first second of a new window (it appears once its document is up, with the
  items of the last request). After the motion tokens change: in the Browser
  Toolbox Console `getComputedStyle(document.getElementById('bento-palette-host'))`
  reports `transitionProperty: 'opacity'` and the modal duration (`0.18s` with the
  default Mux tokens) for the palette and merge palette hosts before
  their first show; open and close each overlay, the address bar and the welcome
  screen (the fade must not clip, and no host may stay at opacity 0 over the page
  and block input), reopen one during its fade-out (it stays open), and repeat
  with macOS Reduce motion on (nothing may hang at opacity 0).
- Rollback or migration notes: restoring the previous behavior is calling every
  `setBento*Src()` at startup again, as the end of `bento-shell-mount.js` did
  before this change.

### Add-Panel Grant (Chrome Tab Record)

- Status: Active
- Last updated: 2026-10-14
- Firefox 158.0 review (2026-10-14): `gBrowser.addTab` still returns the native tab
  synchronously and the tab keeps its `bentoAddPanelGrant` property. Runtime on
  158.0: two grants created with `windowTracker.getId(window)` were each consumed
  by `bento-tools` (the grant was gone and the tab appeared as a panel in the
  expected slot). No change needed.
- Firefox 157.0.1 review (2026-10-12): `tab.documentGlobal` is unchanged;
  `addTab` stays synchronous. No change needed.
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.js` (`addNewPanel`)
  - `extensions/bento-tools/experiments/bento-privacy/api.js`
    (`consumeAddPanelGrant`) and `schema.json`
  - `extensions/bento-tools/src/panels/AddPanelGrant.ts`
  - No Firefox patch.
- Bento functionality: the Add panel button, the Enter key on the focused
  trailer, and the splitter "Insert panel here" menu create a tab that bento-tools
  adopts as a side panel. Chrome creates the tab at
  `about:blank?bento_add_as_panel=<uuid>` and stores a one-time grant
  `{ token, windowId, source, expiresAt, acknowledge }` as the
  `bentoAddPanelGrant` property on the native XUL tab element. bento-tools adds
  the tab as a panel only when `browser.bentoPrivacy.consumeAddPanelGrant(tabId,
token)` finds a live grant for that exact tab and token, deletes it, and
  returns its window and insertion source. A web page that navigates to a
  marker-shaped URL, replays a consumed URL, or uses another tab's token has no
  grant and is ignored.
- Vanilla Firefox surface touched or depended on: `gBrowser.addTab` returning
  the native tab element synchronously, the native tab element accepting a
  chrome-side expando property that a different system-principal compartment
  (the extension experiment) can read and delete, the WebExtension
  `tabManager.get(tabId, null).nativeTab` and `.windowId` lookup in
  `browser/components/extensions/parent/ext-browser.js`, and
  `windowTracker.getId(window)` (via the mount's `getChromeWindowId`) matching
  the extension window id.
- Why this cannot stay extension-only: only chrome can mint authority that web
  content cannot forge. The grant lives on a chrome-owned tab element and the
  experiment is the privileged reader.
- Firefox update risk: a tabbrowser change that makes `addTab` asynchronous, a
  rename of the native tab's window accessor (`documentGlobal` in 154 and 157), or
  Xray wrappers between chrome compartments would make every grant lookup miss
  and silently disable the Add panel button.
- Regression checks for future updates: click Add panel, press Enter on the
  focused trailer, and use "Insert panel here" on a splitter and confirm each
  creates a panel in the expected slot; in a content tab run
  `location.hash = 'bento_add_as_panel=1'` and navigate a tab to
  `about:blank?bento_add_as_panel=3f1c2a4e-9b7d-4c1a-8e5f-0a1b2c3d4e5f` and
  confirm neither becomes a panel; confirm the Browser Console logs
  `add-as-panel: no matching grant` for the second case.
- Rollback or migration notes: the old `bento_add_as_panel=1` URL marker is no
  longer accepted by current builds.

### Shell Bus Relay (BentoShellBus Actor)

- Status: Active
- Last updated: 2026-10-22
- Files or patches:
  - `src/browser/actors/BentoShellBusChild.sys.mjs` and
    `BentoShellBusParent.sys.mjs`
  - `patches/chrome-layout/04-bento-key-actors.patch` (a second
    `FINAL_TARGET_FILES.actors` block in `browser/actors/moz.build` that lists the
    bus actors beside the sorted list)
  - `src/browser/base/content/bento-shell-mount.js` (`registerShellBusActor`,
    `postShellActionThroughBusHub`, the `bentoPrivate` hash flag in `setFrameSrc`)
  - `extensions/bento-shell/src/experiments/chrome-bridge/` and the tracked
    `extensions/bento-shell/experiments/chrome-bridge/` (`bentoChrome.onBusMessage`,
    `bentoChrome.postToDocument`), `extensions/bento-shell/manifest.json` (version
    0.0.5)
- Document registry removal (2026-10-22): `BentoShellDocumentRegistry.sys.mjs` is
  gone, with the experiment's `bindBackground`, `listDocuments`, `getRebindProofs`,
  `ackRebindGeneration`, `noteLifecycle`, `invalidateDocument` and `onDocument*`
  events, the shell background's `shell-client/*` handshake and targeted per-document
  channel, `GraphPublicationCoordinator` and the sidebar's `useGraphStore`. The mount
  imported the registry as `resource://app/actors/...` while the experiment imported
  `resource:///actors/...`, so they held two module instances: documents registered
  in one and the experiment read the other, which was always empty, so no document
  was ever attached or delivered to. Imports and restores still ran the publication
  bookkeeping for zero recipients: a tab read and three `bento.graphPublication.v1`
  writes, which a crash mid-publish could leave behind. Measured on the 158.0 dev build with a throwaway profile:
  the `resource://app/` instance listed the sidebar, the `resource:///` instance
  listed none and held the only background binding. The shell manifest version was
  bumped because the experiment schema lost functions and events.
- Bento functionality: shell documents in a private window reach the shell
  background through a JSWindowActor pair and a parent-process hub, because
  `BroadcastChannel` is partitioned by `privateBrowsingId`. The actor attaches to
  every bento-shell extension frame in every window; only private-window
  documents use it for the bus (regular windows keep `BroadcastChannel`), and the
  Settings palette overlay uses it for its requests in every window. The parent derives the document's
  window id and privacy from the hosting chrome window; the page supplies only a
  JSON string. Chrome posts a private window's tools-bound actions straight into the
  hub. The hub also mints one session id (`Services.uuid`, when the parent-process
  module loads) and stamps it on every upward record as `sessionId`; Settings scopes a
  window's durable operations to it, so they survive a reload of the extensions and
  not a browser restart. The child actor forwards an upward message of up to 22 MiB
  (`MAX_MESSAGE_CHARS`, equal to `RELAY_UP_MAX_CHARS` in
  `extensions/bento-shell/src/settings-palette/relayLimit.ts`): it counts the serialized message,
  in which JSON escaping doubles a 10 MiB backup import. The hub's backlog (records that
  arrive before the shell background listens) is bounded by count (128) and by 24 Mi
  characters of document messages, so one maximal import fits and several large ones
  cannot pile up. `scripts/shell-bus-actors.test.mjs` runs both actor modules against stubs.
- Vanilla Firefox surface touched or depended on: `ChromeUtils.registerWindowActor`
  with `allFrames`, `matches: moz-extension://*/*` and a `wantUntrusted` DOM event;
  `JSWindowActorParent.manager.documentURI` and
  `browsingContext.top.topChromeWindow`; `WebExtensionPolicy.getByID(...)
.mozExtensionHostname`; `Management.global.windowTracker.getId` and
  `PrivateBrowsingUtils.isWindowPrivate`; the `resource:///actors/` mapping of
  `FINAL_TARGET_FILES.actors` (the mount, the experiment and the registration must
  use this exact spelling, since `resource://app/actors/` loads a second module
  instance, which is how the removed document registry split in two); `BroadcastChannel`'s `privateBrowsingId` partition (the reason for the
  relay, observed on 158.0).
- Why this cannot stay extension-only: an extension page has no way to reach a
  background in another privacy partition, and the overlay documents have no
  `browser` API. A privileged actor with chrome-derived identity is the smallest
  surface that carries messages across.
- Firefox update risk: a change that attaches `topChromeWindow` differently, makes
  `BroadcastChannel` share one partition (the relay then becomes unnecessary but
  harmless), a rename of `documentURI` on `WindowGlobalParent`, or a different
  default for `wantUntrusted` events would leave private windows at "connecting...".
- Regression checks for future updates: open a private window and confirm its
  sidebar shows the "Private" workspace and its tabs, the palette lists them, and a
  regular window's workspace list never shows "Private"; in the Browser Toolbox
  Console import `resource:///actors/BentoShellBusParent.sys.mjs`, attach
  `BentoShellBusHub.onUp`, and confirm each private document's hello reports
  `isPrivate: true` and its window id; confirm no `[BentoShellBus]` warning appears and every record carries the same
  `sessionId`; import a backup of about 10 MiB that is mostly quotes and newlines in the
  Settings palette (the request message is then about 20 MiB) and confirm it reaches the
  preview step.
- Rollback or migration notes: removing the actor leaves private windows without a
  working shell (the pre-existing state); the patch hunk is independent of the key
  actors. The shell manifest version was bumped because the experiment API gained
  functions.

### Settings Palette Overlay (mount script)

- Status: Active
- Last updated: 2026-10-23
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.js` (`settings-palette` overlay
    entry, `ensureOverlayHost` for `bento-settings-palette-host`,
    `showSettingsPalette` / `hideSettingsPalette` / `dismissSettingsPalette`,
    `dispatchSettingsPaletteShow` and its `SETTINGS_PALETTE_SHOW_FRAME_SCRIPT_URL`,
    `openFirefoxSearchSettings`, `handleSettingsTargetTitle`, the
    `bento-settings-palette-frame` title handler)
  - `scripts/firefox-compat-registry.mjs` (new sites on `gBrowser.addTrustedTab` and
    `MessageManager.loadFrameScript`; no new Firefox member), the regenerated table
    below
  - `scripts/overlay-surfaces.test.mjs`, `scripts/overlay-manager.test.mjs`
- Bento functionality: Bento Settings is a quick-pick overlay over the browser
  window instead of a Settings tab. The app menu item, the command palette's two
  commands and the welcome Open Settings button open it (`BENTO_OPEN_SETTINGS_`,
  `BENTO_OPEN_SETTINGS_PRIVACY_`), and so does a Settings row in the command
  palette's results (`BENTO_OPEN_SETTING:<row id>:<ts>`; the palette holds only a
  static label index, no settings state, and chrome accepts only an id of
  letters, digits, colon, dash and underscore up to 64 characters); chrome sends the document its show with a frame
  script (`BentoSettingsPaletteShow`, the same `loadFrameScript` and
  `sendAsyncMessage` the merge palette uses) that dispatches a DOM event carrying
  `{target, origin}` (a row id or null, and `'palette'` when the command palette opened it
  so the document can offer a way back; the document's back button writes
  `BENTO_SETTINGS_BACK_TO_PALETTE_<ts>`, which shows the command palette again), so no channel is involved; hiding the overlay sends
  the same way a `BentoSettingsPaletteHide` message that dispatches a
  `bento-settings-hide` event, so the document can put back an unfinished live edit
  and stop its timer at once. Show and Hide share a generation counter in the mount
  script: a retry of an older message is dropped once a newer one was sent, so a delayed
  Hide cannot land after a later Show. The overlay opens
  Firefox's own search settings (`about:preferences#search`, through
  `gBrowser.addTrustedTab` or the open Settings tab) for adding engines. Firefox's
  own Settings page has no Bento category any more (the native pane and its patch
  were removed 2026-10-22).
- Esc depends on one Firefox behavior, not a member: the parent process receives the key
  events of a remote `<browser>` before its document, with the `<browser>` as
  `event.target`. The capturing Esc listener (`attachPaletteEscListener`) therefore returns
  for a key whose target is `bento-settings-palette-frame` and lets the document step back,
  and consumes it only for an open waiting for its document or with focus elsewhere in the
  window. The command palette (`bento-palette-frame`) follows the same rule, so its document
  closes an open row actions menu before the palette. If a Firefox update delivers such
  keys differently (a different target, or only after the document), Esc would close Settings from every stage again or never reach
  chrome. The registry entry `remote <browser> key events reach the parent first` checks
  that `EventStateManager::HandleCrossProcessEvent` still forwards keyboard events with
  `SendRealKeyEvent`; the order itself is only visible at runtime, so after a Firefox bump
  send Esc from the parent (see the test note in palettes-and-address-bar.md) with the
  Settings frame focused.
- Vanilla Firefox surface touched or depended on: `gBrowser.addTrustedTab`,
  `messageManager.loadFrameScript`/`sendAsyncMessage` (both already logged), the
  overlay manager and `afterMotion` of the mount script, and the BentoShellBus relay
  (entry above) for requests.
- Why this cannot stay extension-only: the overlay must cover the window, including
  the toolbar, which only a chrome-hosted `<browser>` can do; opening Firefox's own
  search settings needs a privileged tab.
- Firefox update risk: a `loadFrameScript` data: URL restriction or a change to
  `addTrustedTab` would break the show message and the search settings link; the
  overlay would then open at its first list and the link would do nothing.
- Regression checks for future updates: open Settings from the app menu, the command
  palette (Open Settings and Privacy, and a Settings result such as typing
  "radius") and the welcome Open Settings button, in a regular and a private
  window; confirm Esc (sent from the parent, for example Marionette key actions in the chrome
  context, not from inside the page) steps back one list and closes from the first, also when
  the command palette opened Settings, and that Back from the first list returns to the
  command palette with its query; start a number edit, open the command palette without finishing it and
  confirm the setting returns to its old value at once (hide message); confirm "Manage search engines" opens `about:preferences#search`; confirm
  the merge palette and the command palette close the Settings palette and the
  reverse.
- Rollback or migration notes: none; the native pane and the rollback builds were
  retired with this surface.

### Bookmarks View Host (mount script, stylesheet)

- Status: Active
- Last updated: 2026-12-10
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.js` (`bookmarks` overlay entry,
    `ensureOverlayHost` for `bento-bookmarks-host`, `showBookmarksView` /
    `hideBookmarksView` / `toggleBookmarksView`, `restoreBookmarksViewFocus`,
    `isOverlayAboveBookmarksViewShown`, `shownBrowsers`, `isTabDialogShowing`,
    `isPageContainerShown`, `attachBookmarksViewDialogListener`, `closeBookmarksViewForDialog`
    and `closeBookmarksViewForShownDialog`,
    `retargetLibraryKeyToBookmarksView`, `restoreLibraryKey`,
    `applyChromeBookmarksEnabled`, `dispatchBookmarksViewShow` / `Hide`,
    `sendBookmarksViewMessage` and their
    `BOOKMARKS_VIEW_FRAME_SCRIPT_URL`, the `bento-bookmarks-frame` title handler (the
    `BENTO_CLOSE_BOOKMARKS` route) and the
    `BENTO_OPEN_BOOKMARKS` routes of the sidebar and command palette frames, the Esc early
    return in `attachPaletteEscListener`, `canAnchorAddrbarToSidebarRow`)
  - `src/browser/base/content/bento-shell-mount.css` (the `:root[bento-bookmarks-view]`
    block next to the `:root[inDOMFullscreen]` rules, and the host's `transition: none` rule)
    and the host rule's generated twin in `bento-chrome-theme.css`
  - `scripts/firefox-compat-registry.mjs` (new entries `manBookmarkKb`,
    `titlebar-buttonbox-container`, `DOMWillOpenModalDialog`, `dialogopen`,
    `TabDialogBox._containerFor`, `tabDialogShowing` and `TabSplitViewActivate`, and on
    2026-12-10 `SubDialogManager._topLevelPrevActiveElement` and
    `nsSubDocumentFrame.PropagateIsUnderHiddenEmbedderElement`;
    `gBrowser.selectedBrowsers` and `TabSelect` gain a site; the top-bar motion site that
    `nav-bar-customization-target`, `back-button`, `forward-button` and `stop-reload-button`
    gained was removed on 2026-12-07 with that motion), the regenerated table below. `PlacesCommandHook.showPlacesOrganizer` and
    `PlacesOrganizer.selectLeftPaneBuiltIn` (the view's former Library item, 2026-11-08) were
    removed on 2026-12-07 with the item, since the view's own menu now imports, exports, backs up
    and restores; the mount's compact probe list dropped `showPlacesOrganizer()` with them
  - `extensions/bento-shell/src/bridge/overlayReady.ts` (`bookmarks` in `OverlayName`)
  - `scripts/overlay-surfaces.test.mjs`, `scripts/overlay-manager.test.mjs`
  - No Firefox patch.
- Bento functionality: the Bookmarks view is a full-window view over the browser. While it
  is open the sidebar, panels, splitters, panel navigator, trailer and the toolbar's
  contents are hidden; the toolbar row stays as a strip that carries Firefox's own window
  controls. The sidebar and the command palette open it, and so does `Cmd/Ctrl+Shift+O`,
  which was Firefox's Library shortcut. Not opened in private windows. The Bookmarks manager is
  off by default and turned on in Settings (`BentoSettings.bookmarksEnabled`, carried to chrome
  by `BENTO_PANELS`; a window assumes off until the first payload): while it is off the view
  refuses to open, and the Library shortcut is Firefox's; turning it off closes an open view.
  Import, export, backups and the migration wizard run from the view's own menu through the
  `bento-places` experiment (see the Bookmarks manager entry), so the view no longer hands off to
  the Library. Only the view's own frame is heard for the close.
- Vanilla Firefox surface touched or depended on:
  - `#nav-bar` and its `.titlebar-buttonbox-container` child (the nav-bar copy of
    `titlebar-items.inc.xhtml`): every other child of `#nav-bar` is hidden with
    `visibility`, `#PersonalToolbar` with `display: none`, and the toolbar gradient's custom
    property stop `--bento-toolbar-left-bg` is overridden on `#navigator-toolbox`,
    `#TabsToolbar` and `#nav-bar`. The button box, `#nav-bar` and `#navigator-toolbox` are
    never hidden, faded or transformed, and no ancestor gets opacity, a transform or a filter.
  - The direct children of `#nav-bar-customization-target` (`#back-button`, `#forward-button`,
    `#stop-reload-button`, the extension buttons, and Bento's own `#bento-panel-nav`) are hidden
    with the rest of `#nav-bar`'s children, at once (no transition) when the view opens, and
    shown at once when it closes. The view and the chrome it hides change in one frame both ways.
  - A root attribute, `bento-bookmarks-view` on `documentElement` (Bento's own, no Firefox
    meaning).
  - The `manBookmarkKb` key in `mainKeyset` (`browser-sets.inc.xhtml`): the mount removes its
    `command` attribute at window load (keeping the value in `data-bento-library-command`) and
    listens for the `command` event a key without one
    raises on itself (the `mainKeyset` handler in `browser-sets.js` already relies on that for
    keys such as `viewBookmarksSidebarKb`). With the Bookmarks manager off in Settings,
    `restoreLibraryKey` sets the saved value back as `command` and removes the listener, so the
    key is as `browser-sets.inc.xhtml` declares it (the attribute is read when the key fires,
    so no restart is needed); turning it on retargets the key again. The `Browser:ShowAllBookmarks` command, the
    `bookmarksShowAll` menu item, `panelMenu_showAllBookmarks` and the bookmarks toolbar
    button menus are untouched, so the Library stays reachable from the menus; they still show
    the key's accelerator text.
  - Tab-modal prompts and tab dialogs: Firefox draws them in the page's
    `.browserSidebarContainer` (`TabDialogBox._containerFor`, `browser.js`), which the view
    hides. The mount listens on the window, in the capture phase, for `DOMWillOpenModalDialog`
    (`PromptParent.sys.mjs`, `openPromptWithTabDialogBox`: fired through
    `PromptUtils.fireDialogEvent` on the prompting `<browser>`, or on its window for a prompt in
    this process, before the dialog exists; the Leave/Stay prompt of a tab or window close is
    one) and for `dialogopen` (`SubDialog.sys.mjs`, dispatched on the dialog overlay once the
    dialog is shown, for every tab dialog). It acts only when the event's browser or overlay
    has a `.browserSidebarContainer` ancestor that is the page area of a browser the window
    shows (`gBrowser.selectedBrowsers`), and closes the view at once, with no fade. A dialog of
    a background tab is left alone. The order Firefox gives a Leave/Stay prompt of a background
    tab is relied on only loosely: `Tabbrowser.sys.mjs` registers its own capture listener for
    `DOMWillOpenModalDialog` on the tabbrowser (after the window's), which selects the tab
    (`selectedTab = tabForEvent`, firing `TabSelect`) before `PromptParent` opens the dialog
    box, and `TabDialogBox._onFirstDialogOpen` sets `tabDialogShowing` before the dialog
    loads. Whichever signal first finds the tab shown with the attribute set closes the view:
    the look after the event, `TabSelect` (for a dialog that already exists) or `dialogopen`.
  - The `tabDialogShowing` attribute on a `<browser>` (`browser.js`, `TabDialogBox`
    `_onFirstDialogOpen` / `_onLastDialogClose`): the view refuses to open, and cancels a
    pending open at its reveal, while any browser in `gBrowser.selectedBrowsers` has it, and an
    open view closes on `TabSelect` (`Tabbrowser.sys.mjs`, `updateCurrentBrowser` sets the
    selected browser before it fires the event) and `TabSplitViewActivate` (Tabbrowser's window
    listener stores the split view; Bento's panel reconcile dispatches the event too) when a
    browser that is now shown has it. Firefox focuses an existing dialog on tab selection and
    fires no dialog event for it, so the selection is the only signal.
    Firefox reads the attribute for the selected browser itself (`shouldSuppressPopupNotifications`
    in `browser.js`, `_adjustFocusAfterTabSwitch` in `Tabbrowser.sys.mjs`).
  - The focus a tab dialog gives back (`SubDialogManager.open` and `_onDialogClose` in
    `toolkit/modules/SubDialog.sys.mjs`): the manager records `document.activeElement` when its
    first dialog opens and focuses it when the last one closes. When the view closes for
    `DOMWillOpenModalDialog` (before that record) with the focus still on `bento-bookmarks-frame`,
    the mount gives the focus back first (the opener or the selected tab), since the hidden frame
    cannot take it back and the focus would end on nothing. `dialogopen` comes after the record,
    so a dialog without the first event (print preview) still returns the focus to the hidden
    frame when it closes.
  - The closed host's `hidden` attribute (`:where([hidden]) { display: none !important }` in
    `toolkit/themes/shared/global-shared.css`) and the hidden-embedder state of the frame's
    browsing context (`BrowsingContext.isUnderHiddenEmbedderElement`, set while the frame has no
    layout box and cleared by `nsSubDocumentFrame::Init`; `nsIFrame::IsVisibleConsideringAncestors`
    makes the frame's elements unfocusable while it is set). The reveal lays the host out
    (`getBoundingClientRect`) before it sends the show, so the cleared state reaches the view's
    process first and its search field can take the focus.
- Why this cannot stay extension-only: the view must cover the window including the area of
  the toolbox, which only chrome can hide or lay out, and Firefox's key and the chrome DOM are
  not reachable from an extension document.
- Firefox update risk: a rename of `.titlebar-buttonbox-container` would make the strip rule
  hide the window controls (the `titlebar-buttonbox-container` registry entry checks it); on
  macOS the traffic lights leave the window if the button box, `#nav-bar` or
  `#navigator-toolbox` is hidden, or an ancestor gets an effect (Gecko registers the window
  button rects from the display items of the laid-out, visible button frames in
  `.titlebar-buttonbox`, `DealWithWindowsAppearanceHacks` and `SetWindowButtonRect` in
  `layout/painting/nsDisplayList.cpp`; an empty rect places the lights above the window,
  `widget/cocoa/nsCocoaWindow.mm`). A change of how a `<key>` without a `command`
  attribute dispatches (`dom/events/KeyEventHandler.cpp`, `DispatchXULKeyCommand`) would stop
  the shortcut, which then does nothing in a regular window. If Firefox stops firing
  `DOMWillOpenModalDialog` or `dialogopen` for a prompt, or draws page prompts outside
  `.browserSidebarContainer`, a Leave/Stay prompt opens under the view and waits invisibly. If
  `TabDialogBox` stops setting `tabDialogShowing`, the view opens over a prompt that already
  waits, and stays over one that existed in a tab selected afterwards. If Firefox stops
  selecting the tab of a Leave/Stay prompt, or fires `TabSelect` after the attribute is set
  instead of before, the checks above still cover it (each order has its own signal). A new
  top-layer popover in the toolbar would show over the hidden strip (the native urlbar is one
  today and is hidden). A Firefox `visibility` transition on a child of `#nav-bar` or on the
  hidden page area would delay its hide past the frame the view appears in (none today; the
  findbar's is 0 s).
- Regression checks for future updates: on macOS, open the Bookmarks view from the sidebar and
  with `Cmd+Shift+O` in a regular window: the traffic lights stay visible, in place and
  clickable, the empty strip drags the window, the Library window does not open, and
  Bookmarks > Manage Bookmarks still does. Close it: the chrome returns without a shift.
  Repeat in light and dark, with the sidebar collapsed, hidden and expanded. In a private
  window the shortcut still opens the Library. With the view open and the focus in it, close a
  tab of a page that has an unsaved form (`beforeunload`), and also press `Cmd+P`: the view
  closes at once and the Leave/Stay prompt or print preview is visible and focused. With a
  prompt left open in the selected tab, `Cmd+Shift+O` and the sidebar button do nothing. With a
  `beforeunload` prompt left open in a background tab, open the view and select that tab from the
  command palette: the view closes at once and the prompt is focused. With the view open, an
  `alert()` of a background tab leaves it open, and closing a background tab that has a
  `beforeunload` handler closes it and shows the Leave/Stay prompt. With the
  command palette open over the view, `Cmd+Shift+O` closes the view and the palette keeps the
  focus. Open the view, switch to another tab (or open a new one), and open it again: the cursor is
  in its search field each time. With the view open, let the page `alert()` (from a timer) and press
  Enter: the alert closes and the focus is on the page (Tab moves through the page). Choose the
  view's Library item: the view closes at once and the Library window opens on
  All Bookmarks; with a Library window already open on another item it comes forward and selects
  All Bookmarks; with the manager turned off meanwhile it still opens. Open and close the view and watch the strip: Back, Forward, Reload, the panel navigator
  and the extension buttons are gone at once and back at once, with no fade or slide; the
  traffic lights stay visible and in place throughout, and nothing in the strip takes focus or a
  click while the view is open. On a fresh profile (the manager is off) press `Cmd+Shift+O` in a regular window: the
  Library opens and the view does not; turn the manager on in Settings (Workspaces) and the
  shortcut opens the view; with the view open, turning it off closes the view. Run
  `pnpm run firefox:compat:engine` and confirm `manBookmarkKb`,
  `titlebar-buttonbox-container`, `DOMWillOpenModalDialog`, `dialogopen`,
  `TabDialogBox._containerFor`, `tabDialogShowing`, `TabSplitViewActivate`,
  `SubDialogManager._topLevelPrevActiveElement` and
  `nsSubDocumentFrame.PropagateIsUnderHiddenEmbedderElement` are found.
- Rollback or migration notes: removing the surface is deleting the `bookmarks` overlay
  entry, host, handlers and the stylesheet block; `retargetLibraryKeyToBookmarksView` and
  `restoreLibraryKey` leave no persistent change (the key is edited in the window's DOM only).

### Bookmark Popup, Bookmarks Toolbar And bookmarkPage Patch (mount script, stylesheet)

- Status: Active
- Last updated: 2026-12-07 (the popup frame's `BENTO_OPEN_CONFIRM` route, for a folder menu's
  Open all in panels at Firefox's warning count; verify it in a build: with
  `browser.tabs.maxOpenBeforeWarn` at 3, choose Open all in panels on a toolbar folder of three
  bookmarks and see the confirmation, then Open)
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.js` (the `bookmarks-popup` overlay entry
    with `canCreate` and `ensureOverlayHost` for `bento-bookmarks-popup-host`;
    `showBookmarkPopup`, `hideBookmarkPopup`, `handleBookmarkPopupOpenTitle`,
    `handleBookmarkPopupCloseTitle`, `handleBookmarkedTabsTitle`, `requestBookmarkPopup`,
    `openBookmarkPopupForSelectedTab`, `getSelectedPanelBookmarkAnchor`,
    `openBookmarkPopupFromPanelHeader`, `refreshPanelHeaderBookmarkButtons`,
    `drawPanelBookmarkButton`, `canShowBookmarkPopup`, `isSelectedTabBookmarkTarget`,
    `isBentoSavableUrlSpec`, `readBookmarkPopupRequest`, `isBookmarkGuid`,
    `attachBookmarkPopupListeners`, `patchBookmarkPageCommand`;
    `applyBookmarksToolbar`,
    `createBookmarksToolbarHostWhenShown`, `createBookmarksToolbarHost`,
    `removeBookmarksToolbarHost`; the popup and toolbar frames' title handlers, the Esc
    branch, `openOverlay` and `showAddrbar` closing the popup, `focusReturnTarget` and
    `returnFocusAfterOverlay` shared with the Bookmarks view, the panel header star in
    `createPanelHeader`, and the `ui/bookmarkPopup/` exception in the `BentoShellAction` frame
    script)
  - `src/browser/base/content/bento-shell-mount.css` (`:root[bento-bookmarks-toolbar]` rules next
    to the `#PersonalToolbar` alignment rules: the floating rounded strip, its reserve on
    `#bento-strip-container`, the `#navigator-toolbox` z-index, and the show and hide motion)
  - `extensions/bento-shell/src/theme/bento-tokens.css` (`--bento-sidebar-top-inset`, the
    sidebar's first row's inset the strip's top aligns to; shell-sized, so chrome reads it pinned
    in px)
  - `scripts/firefox-compat-registry.mjs` (new entries `PlacesCommandHook.bookmarkPage`,
    `Browser:AddBookmarkAs`, `personal-bookmarks`, `personal-toolbar-empty`,
    `skipintoolbarset`, `:root[sessionrestored]` and `:root[inFullscreen]`; `PersonalToolbar`
    gains sites), the regenerated table below, and the
    `PlacesCommandHook` line of the mount's compact probe list
  - `scripts/overlay-surfaces.test.mjs`, `scripts/overlay-manager.test.mjs`,
    `scripts/check-firefox-compat.test.mjs` (the native-note list)
  - No Firefox patch.
- Bento functionality: in a regular window with the Bookmarks manager on, the sidebar star,
  `Cmd/Ctrl+D` (and Firefox's menu items and star that run the same command) and each panel's
  header star open one popup document (the save/edit popover, plus the folder and overflow menus
  of the Bookmarks toolbar) anchored to the star or toolbar button; the data is Firefox's own
  bookmarks (Places), read and written by `bento-tools` (see Places Bookmarks below), so the
  native star panel and the Library show the same bookmark. The Bookmarks toolbar is a shell
  document shown in `#PersonalToolbar` instead of Firefox's bookmark items; it shows the
  Bookmarks Toolbar folder: bookmarks as buttons, folders as menus, separators as hairlines,
  an overflow menu when the items do not fit, and a button that opens the Bookmarks view. The
  toolbar host and the `bento-bookmarks-toolbar` root attribute are as before. Private windows and
  a window with the manager off keep Firefox's toolbar untouched; their `Cmd+D` adds the page
  through the address row star's Places path (changed 2026-12-11, see below).
- Vanilla Firefox surface touched or depended on:
  - `PlacesCommandHook.bookmarkPage` (`browser-places.js`): replaced once per window, at the
    mount script's evaluation. `global-scripts.js` loads `browser-places.js` before
    `browser-main.js` and before the body (where `browser-box.inc.xhtml` includes the mount
    script), so the global exists; if it is missing the patch waits for `load` and then warns.
    The replacement never calls Firefox's original. Whenever the window is private or the
    manager is off (read at each call) it adds the selected page through the address row star's
    Places path (`addPlacesBookmarkForSelectedPage`: Other Bookmarks, the page title, nothing on
    a page that cannot be bookmarked or already has a bookmark outside Saved panels) and returns
    that promise, which never rejects; otherwise it asks for the popup and returns a resolved
    promise. Until 2026-12-11 it called the original there, which throws
    `PageActions: No anchor node for bookmark` because its edit panel anchors to the address-bar
    star Bento hides, so `Cmd+D` did nothing. Firefox's callers pass no arguments. Every entry
    point calls it through the global object at call time:
    `Browser:AddBookmarkAs` (`browser-sets.js`: `Cmd/Ctrl+D`, the Bookmarks and app menus, the
    page context menu) and `BookmarkingUI.onStarCommand` (Firefox's own star).
    `bentoCompatNoteNative` records the original before it is replaced.
  - `#PersonalToolbar` (`navigator-toolbox.inc.xhtml`): Bento appends
    `#bento-bookmarks-toolbar-host` (an `hbox` with `skipintoolbarset="true"`,
    `removable="false"`, `flex="1"`, holding a remote `<browser>`) as its last child, the first
    time the toolbar shows (its `collapsed`/`hidden` attribute is observed, or at once when it
    already shows). CustomizableUI skips `skipintoolbarset` children when it builds and saves
    placements, so it does not treat the host as a widget. The toolbar keeps its place in the
    toolbox, its visibility pref (`browser.toolbars.bookmarks.visibility`, `never` in
    `prefs/bento.js`) and `Cmd+Shift+B`. While the root carries `bento-bookmarks-toolbar` the
    stylesheet overrides its layout: `position: absolute` at the bottom of `#navigator-toolbox`
    (which it raises to `z-index: 1` so `#browser`, a positioned sibling that paints after it, does
    not cover the strip), `overflow: clip`, the panels' radius, no padding, and a `height` and
    `margin-block-start` transition (the reveal spring pair) against Firefox's own `max-height` and
    `min-height` slide, `[collapsed] { max-height: 0 }` and `visibility` rules; Firefox's
    `[collapsed]` attribute still drives it. `#bento-strip-container` reserves the strip's room
    with a top margin while it shows (`:root:has(#PersonalToolbar:not([collapsed], [hidden]))`), so
    the sidebar's row never contains it and the height compensation of
    `attachBookmarksToolbarAlignment` is 0 for it (it still applies to Firefox's own toolbar).
    The strip's edges follow the panels' gutters and the sidebar's first row (see
    [address-entry.md](technical/address-entry.md#bookmarks-toolbar-strip)). Firefox sets
    `:root[sessionrestored]` after the windows are restored (the motion waits for it, as Firefox's
    own slide does) and `:root[inFullscreen]` (the room is not reserved: Firefox pulls the toolbox
    off screen with a negative margin). Regression checks for a Firefox update: the toolbar
    still animates `max-height` under a `[collapsed]` rule that the Bento rules override, the
    `sessionrestored` and `inFullscreen` attributes still exist, and the toolbar is still a child of
    `#navigator-toolbox` after `#nav-bar`.
  - `#personal-bookmarks`, `#personal-toolbar-empty` and `#import-button` (Firefox puts its
    Import bookmarks button on this toolbar until Places has bookmarks): hidden with `display: none` under the
    root attribute `bento-bookmarks-toolbar` (Bento's own, no Firefox meaning), which the mount
    sets only in a regular window after the first `BENTO_PANELS` payload says the manager is on
    and removes when it is off, which also removes the host. Items a user placed in the toolbar
    through customization stay visible beside the host.
  - Chrome-side geometry: the popup host is a child of the chrome root (like the panel
    navigator tooltip's), `position: absolute`, full window, transparent, `z-index: 99993`: above
    the Bookmarks view (99000), below every other overlay (the lowest is 99994). It paints and
    hides nothing, and never touches `#navigator-toolbox`, `#nav-bar` or the window button box,
    so the macOS traffic lights are unaffected. It appears and goes at once, with no transition
    (the document animates the popover), so it needs no colour-mode twin.
  - Window events: `TabSelect`, `DOMWillOpenModalDialog` and `dialogopen` (capture) and the
    window's own `resize` close the popup, as does a change of the root attributes
    `bento-sidebar-push`, `bento-sidebar-rail` and `bento-sidebar-hidden` (a mutation observer),
    because its anchor is on geometry that moves. A tab dialog showing in a shown browser
    (`tabDialogShowing`), the Bookmarks view being open, or an overlay above the popup being on
    screen or loading keeps it from opening (checked again in the reveal). Every dismissal also
    ends a `Cmd+D` still waiting for the sidebar star. Chrome opens it only for pages the
    manager saves (http, https, file; `isBentoSavableUrlSpec` is kept in step by hand with the
    shell's `isSavableUrl`); the panel header star is drawn `disabled` on other pages.
  - Request kinds (`BENTO_BOOKMARK_POPUP_OPEN`, validated by `readBookmarkPopupRequest`, which
    keeps only the fields of the kind and refuses any other kind): `edit` (`tabId`, `url`,
    `title`, `anchor`; the only kind that answers a `Cmd+D` request, and dropped unless it names
    the selected tab's page), `folder` (`guid`, `anchor`: the menu of a Bookmarks toolbar folder)
    and `overflow` (`guids`, `anchor`: the toolbar items that do not fit). A GUID is 12
    base64url characters (the `PlacesUtils.isValidGuid` shape). `folder` and `overflow` reach
    the document unchanged as `ui/bookmarkPopup/open`. The prototype's `group` and `spaces` kinds
    are gone and are refused.
  - The `BentoShellAction` frame script (`content.focus()` for `ui/*` actions, for the sidebar's
    rename and select-all) now skips `ui/bookmarkPopup/`, so the open message does not take the
    focus from the popup frame.
- Why this cannot stay extension-only: `PlacesCommandHook.bookmarkPage` and the toolbar row are
  Firefox chrome; the popup must cover the toolbar strip; the panel header star is chrome-drawn.
  The documents themselves are extension pages.
- Firefox update risk: if `PlacesCommandHook.bookmarkPage` is renamed or an entry point stops
  calling it through the object, that entry point reaches Firefox's own star panel again, which
  has no anchor in Bento and throws (the
  `[bento-compat] missing PlacesCommandHook.bookmarkPage` probe and the engine check for
  `Browser:AddBookmarkAs` catch both). The data behind the popup and the toolbar is the
  bento-places experiment, so its update risks apply to them. If `skipintoolbarset` stops being honoured, CustomizableUI
  can remove the host, and the toolbar row is then empty (Firefox's items stay hidden by the
  stylesheet) until the next `BENTO_PANELS` payload creates it again. If `#personal-bookmarks` or `#personal-toolbar-empty` is renamed, the
  Firefox items show beside the Bento toolbar. If Firefox starts setting `collapsed` before the
  first `BENTO_PANELS` payload differently, the frame can be created for a toolbar nobody sees
  (one unused document, no visible effect). A new top-layer popover in the toolbar would sit
  above the popup host, as it does above every overlay.
- Regression checks for future updates: on macOS, in a regular window, press `Cmd+D` on a
  saved and an unsaved page with the sidebar expanded, collapsed and hidden: the popup anchors to
  the sidebar star (expanded) or to the selected panel's header star (otherwise), once, and
  Firefox's own panel never shows; use the Bookmarks menu item and the app menu item too. Click
  the sidebar star and a panel header star: the popup opens at the button, and a header star of a
  saved page is filled. Esc with the popup focused closes it and returns the focus; click
  anywhere, including the empty top strip, to close it; the traffic lights stay visible and
  clickable while it is open. Select another tab, resize the window, toggle the sidebar and open
  the command palette with the popup open: it closes each time. With the Bookmarks view open
  `Cmd+D` does nothing; the popup's Open in Bookmarks opens the view. Press `Cmd+D` on
  `about:config` and on a `data:` page: nothing opens and the panel header star is disabled.
  Press `Cmd+D` and, within a moment, `Cmd+L` or Esc, or switch tabs: no popup follows. Press
  `Cmd+Shift+B` with the
  manager on: the Bento toolbar shows in the toolbar row and Firefox's bookmark items do not,
  with the Bookmarks Toolbar folder's bookmarks as buttons, its folders as menus (click one: the
  `folder` popup opens at the button) and an overflow menu when the window is narrow (the
  `overflow` popup); a bookmark added to that folder in the Library appears at once;
  the sidebar and splitters keep their compensation (no gap above the sidebar address field);
  drag the sidebar splitter and toggle the sidebar with the toolbar open and watch the toolbar's
  left edge follow the strip. Turn the manager off in Settings: Firefox's
  toolbar returns without a restart, and `Cmd+D`, the Bookmarks menu item and the page context
  menu item add an unsaved page to Other Bookmarks with no panel (the sidebar star fills) and
  change nothing on a saved one, with no `No anchor node for bookmark` in the Browser Console;
  turn it on again: the Bento ones. In a private window the toolbar is Firefox's and `Cmd+D`
  adds the page the same way. Run `pnpm run firefox:compat:engine` and
  confirm `PlacesCommandHook.bookmarkPage`, `Browser:AddBookmarkAs`, `personal-bookmarks`,
  `personal-toolbar-empty` and `skipintoolbarset` are found, and watch the Browser Console for
  `[bento-compat] missing`.
- Rollback or migration notes: removing the surface is deleting the `bookmarks-popup` overlay
  entry and host, the bookmarks toolbar functions and stylesheet block, and the
  `patchBookmarkPageCommand` call (the original function is untouched; the patch lives on the
  window object only). Nothing persists outside Places and the Bookmarks settings.

### Places Bookmarks (bento-places Experiment)

- Status: Active
- Last updated: 2026-12-07 (cut, copy and paste; Import and Backup; review fixes: keywords through
  create and undo, removal undo ids, a burst of additions, tag targets, case-only tag renames, the
  undo stack after a restore; second review: a restore file is checked before anything is erased,
  backups keep every keyword, URL changes that would delete keywords and keywords beyond Latin-1
  are refused, removal records last as long as their undo step, tag spellings and saved searches,
  a cut is cleared only after it moved, file dialogs over the asking window)
- Firefox 161.0 review (2026-12-07): read from source only; every member listed below resolves in
  the 161 tree (`node scripts/check-firefox-compat.mjs --engine engine`). The PlacesTransactions,
  visits, charset and Mobile pref paths have not run in a built app yet. Run the checks
  below on the first build.
- Files or patches:
  - `extensions/bento-tools/experiments/bento-places/api.js` and `schema.json`
    (`browser.bentoPlaces`: `getTree`, `fetchTags`, `getVisits`, `create`, `createBookmarks`,
    `edit`, `remove`, `move`, `sortByName`, `setTags`, `tag`, `untag`, `renameTag`, `setKeyword`,
    `undo`, `redo`, `getUndoState`, `fetchUrlMeta`, `getOpenOptions`, `getDefaultFolder`,
    `setDefaultFolder`, `getFavicons`, `copy`, `paste`, `canPaste`, `exportHtml`, `importHtml`,
    `backup`, `chooseRestoreFile`, `restore`, `listBackups`, `openMigrationWizard` and the
    `onChanged` event; the file methods and the wizard take the asking window's id)
  - `extensions/bento-tools/manifest.json` (the `bentoPlaces` experiment; version bumped because
    the experiment schema is cached by version)
  - `extensions/bento-tools/src/places/` (the store that mirrors the tree; `global.d.ts` types the
    API) and `src/messaging/protocol-handler.ts` (new window and private window openers)
  - `scripts/firefox-compat-registry.mjs` (the `PlacesUtils`, `Bookmarks`, `PlacesTransactions`,
    tagging, favicon, history, `PlacesEvent`, schema and pref entries, and the
    `PlacesUtils.sys.mjs` and `ExtensionUtils.sys.mjs` module entries; those two modules are also
    in the mount's compact probe list, while `PlacesTransactions.sys.mjs`, which the experiment
    loads lazily, is an engine-only source entry; the clipboard and file entries: `PlacesUIUtils`
    `handleTransferItems` and `promptLocalization`, the Library's Fluent ids, `PlacesUtils`
    `wrapNode`, `unwrapNodes`, `getFolderContents`, `instanceId`, `endl` and the URL, HTML, text
    and action flavours, the controller's action and empty-flavour contract, `BookmarkHTMLUtils`,
    `BookmarkJSONUtils`, `PlacesBackups` and `MigrationUtils.MIGRATION_ENTRYPOINTS.PLACES`, all
    engine-only; from the second review: the backup format `BookmarkJSONUtils` imports,
    `keywords.reassign` on a URL change, RenameTag's saved-search query,
    `PrivateBrowsingUtils.isWindowPrivate` and `extension.windowManager.get`), the regenerated
    table below
  - No Firefox patch and no mount script change for the experiment itself (the Library title is
    under Bookmarks View Host).
- Bento functionality: the Bookmarks manager (the view, the save popover and the toolbar) shows and
  edits Firefox's own bookmarks, not a store of its own. What a user does in the Library, the
  native star panel, Sync, an HTML import or a restore appears in the view, and what they do in the
  view appears in the Library and the native UI: the same folders and order, tags, every keyword,
  charsets and default save folder. Every edit goes on Firefox's shared undo stack, so Undo and
  Redo in the Library undo and redo the manager's edits and the other way round. The experiment
  supplies what the WebExtension `bookmarks` API cannot: tags, keywords, charsets, favicons as data
  URLs, visit counts, undoable edits, the default save folder, the Mobile Bookmarks pref, the
  open-many prompt prefs, and the changes that API does not report. Structure
  changes (create, remove, move, title, url) are taken by bento-tools from `browser.bookmarks`,
  not from here.
- Vanilla Firefox surface touched or depended on (all in the parent process; each is a registry
  entry):
  - Reading the tree: `PlacesUtils.promiseBookmarksTree('root________')` (items carry `tags` as one
    comma-separated string, the URL's first `keyword`, `charset`, dates in microseconds and a
    `TYPE_X_MOZ_PLACE*` type), `PlacesUtils.TYPE_X_MOZ_PLACE`, `_CONTAINER` and `_SEPARATOR`,
    `PlacesUtils.bookmarks.userContentRoots`, `getLocalizedTitle` (root titles are stored as
    "toolbar", "menu") and the fixed GUIDs `rootGuid`, `menuGuid`, `toolbarGuid`, `unfiledGuid`,
    `mobileGuid` and `tagsGuid` (the tags root is left out of the tree).
  - Writes: `PlacesTransactions` (`PlacesTransactions.sys.mjs`), the undo manager the Library, the
    sidebar and the star panel share. `NewBookmark`, `NewFolder`, `NewSeparator`, `Move`,
    `EditTitle`, `EditUrl`, `EditKeyword`, `SortByName`, `Remove`, `Tag`, `Untag` and `RenameTag`,
    each by its input property names; several transactions that make one edit (title and URL, a
    bookmark with its keyword, saved tabs, a tag diff) go in one `batch`, which is one history
    entry. `undo` and `redo` act on the top entry; `topUndoEntry` and `topRedoEntry` are the
    history arrays themselves, which keep their identity while they move between the undo and
    redo sides, so bento-places numbers them to name a step (`undo(expectId)` only undoes that
    step). `remove` and `paste` read the top entry straight after their transaction and return its
    id only when it is a new entry: a batch whose first member fails adds the rest to the entry
    below (`TransactionsHistory.add` with `forceNewEntry` false), so the same entry means no step
    of its own. A finished restore calls `clearTransactionsHistory()`. Places chooses every new GUID (no transaction takes one), and nothing reports a change
    of the stack: tools reads `getUndoState` after its writes and after each delta. A batch logs a
    failed member and goes on. `PlacesUtils.isValidGuid` checks every GUID; `PlacesUtils.bookmarks`
    is a Proxy over `Bookmarks.sys.mjs` (`fetch` resolves the default folder and an added item's
    `lastModified`).
  - Tags: `PlacesUtils.tagging.getTagsForURI` (the diff `setTags` makes) and
    `PlacesUtils.bookmarks.fetchTags`. Tags belong to a URL, so every bookmark of the URL shares
    them; tagging with other casing renames an existing tag. `PT.Tag` makes a bookmark in Other
    Bookmarks for a URL without one, so tools refuses unbookmarked URLs. The tagging service finds
    a tag case-blind while `PT.Tag` counts new tags case-sensitively (its undo would untag), so a
    change of case only is an `EditTitle` of the tag's folder under the tags root (found with
    `promiseBookmarksTree(tagsGuid)`): `Bookmarks.update` treats a tag folder's title change as a
    tag rename and reports `bookmark-tags-changed` for every bookmark with the tag. This holds for
    a rename and for the inspector's tag edit. A tag added to a URL takes the spelling `fetchTags`
    has for it (so `Tag`'s undo leaves a URL's existing tag alone), and a rename into another
    tag's name takes that tag's spelling. `RenameTag` rewrites only the saved searches (`place:`
    queries) that name the old tag's exact spelling, and a change of case rewrites none, so
    bento-places finds them with `RenameTag`'s own query and points every one naming the tag in
    any case at the new name (`EditUrl`) in the same step. The tags root and a folder in it are
    refused as the parent of a create, a move or the default folder.
  - Keywords: `PlacesUtils.keywords.fetch` lists every keyword of a URL (one per POST data) from
    the in-memory cache, in insertion order; `EditKeyword` replaces `oldKeyword` on the URL that
    keyword names, keeping its POST data, so `setKeyword` checks that `previous` belongs to the
    bookmark's URL first. `keywords.insert` keeps one keyword per URL and POST data (a new one
    deletes the other) and moves a keyword another URL holds: `create` passes the URL's keyword
    without POST data as `oldKeyword` so the undo restores it, and after an undo of Bento's removal
    the experiment re-inserts each remembered keyword that no URL holds and whose POST data the URL
    has no keyword for (`PT.Remove`'s undo, `createItemsFromBookmarksTree`, restores only the
    first). That record lives as long as the removal's undo step (a `FinalizationRegistry` on the
    history entry), so every undo after a redo puts the keywords back too, and a restore drops it.
    `fetchUrlMeta` reads a URL's tags, keywords and charset after a bookmark's URL changed:
    `Bookmarks.update` awaits `keywords.reassign`, which moves the old URL's keywords to the new
    one and deletes the keywords the new URL had (no undo brings those back), and reports the
    moved keyword before `bookmark-url-changed`; `edit` refuses a change between two URLs that
    both have keywords. A new keyword must be Latin-1: `PlacesBookmarkKeyword.keyword` is a
    `ByteString`, and the event is built after the keyword was written, so a wider character
    threw with the change made and no undo step.
  - Charset: a page annotation (`PlacesUtils.CHARSET_ANNO`), read with `PlacesUtils.history.fetch`
    (`includeAnnotations`). Removing a bookmark keeps its page row until expiration drops the
    orphan, and `PT.Remove`'s undo ignores charsets, so `remove` remembers the charsets (and
    keywords) of what it removes (from `promiseBookmarksTree`) and `bookmark-added` puts one back
    with `PlacesUtils.history.update` when an undo finds the page without it.
  - Visits: one query on `PlacesUtils.promiseDBConnection()` over `moz_places.visit_count`,
    `last_visit_date` and `url_hash` and `moz_bookmarks.type` and `fk`, with `hash()` and
    `carray()` for a URL list as `History.fetchMany` does; then `page-visited` (`PlacesVisit.url`,
    `visitTime`, `visitCount`), `page-removed` and `history-cleared`, and the `visitCount` and
    `lastVisitDate` of `PlacesBookmarkAddition`. These are the Library's Visit Count and Most
    Recent Visit columns.
  - Favicons: `PlacesUtils.favicons.getFaviconForPage(uri, width)` resolving to an `nsIFavicon`
    whose `dataURI` is read. The shell cannot load `page-icon:` URLs, so the parent hands over data
    URLs; the experiment drops one longer than 128 KB.
  - Events: `PlacesUtils.observers.addListener` and `removeListener` (the `PlacesObservers`
    namespace) for `bookmark-added`, `bookmark-guid-changed`, `bookmark-tags-changed`,
    `bookmark-keyword-changed`, `favicon-changed`, `bookmark-time-changed`, `page-visited`,
    `page-removed` and `history-cleared`, with the event fields `type`, `guid`, `url`,
    `itemType`, `isTagging`, `lastModified`, `tags`, `dateAdded`, `visitCount`, `lastVisitDate`
    and `visitTime`. Events for the bookmarks Places keeps under the tags root (`isTagging`) are
    dropped. `bookmark-added` carries Sync's tags (its merge sends no tags or keyword event) and is
    the cue to read an added item's keywords, charset and `lastModified` (an undo restores the old
    one; `onCreated` has only `dateAdded`); no lookups are made between the restore topics, nor past
    50 additions within 500 ms counted across notifications (`createItemsFromBookmarksTree` inserts
    one item per `Bookmarks.insert`, so an undo of a large removal notifies one at a time), which
    send one `resync` until additions pause.
    `bookmark-keyword-changed` is the cue to read the URL's keywords again.
    `bookmark-guid-changed` (Sync deduplication) becomes a `resync`, after which tools reads the
    whole tree. The listeners exist only while the extension listens to `onChanged`.
  - Restore: the observer topics `bookmarks-restore-begin`, `bookmarks-restore-success` and
    `bookmarks-restore-failed` (`Services.obs`), which bracket an HTML or JSON import and a
    restore and are forwarded as `restore` phases.
  - Prefs: `browser.bookmarks.defaultLocation` with the meaning of
    `PlacesUIUtils.defaultParentGuid` (empty is the toolbar; `toolbar`, `menu` and `unfiled` name
    those roots; any other value is a GUID that must exist, else the toolbar; Bento writes a GUID);
    `browser.bookmarks.showMobileBookmarks` (set by `PlacesSyncUtils`, observed), which shows
    Mobile Bookmarks; `browser.tabs.warnOnOpen` and `browser.tabs.maxOpenBeforeWarn`, the
    Library's prompt before opening many tabs.
  - `ExtensionError` from `ExtensionUtils.sys.mjs`: the only error an experiment method can throw
    whose message reaches the extension.
  - Cut, copy and paste (added 2026-12-07), the Library controller's
    (`browser/components/places/content/controller.js`) behaviour reproduced so the two paste
    each other's nodes: copy opens each parent folder with `PlacesUtils.getFolderContents(guid,
    false, false)` (closed afterwards) and serializes the result nodes with `PlacesUtils.wrapNode`
    into `text/x-moz-place` (JSON joined by commas, with `itemGuid`, `parentGuid` and
    `instanceId`), `text/x-moz-url`, `text/html` and `text/plain` (joined by `PlacesUtils.endl`),
    then `text/x-moz-place-action` last as `copy,<profile>` or `cut,<profile>` (the `ProfD`
    folder's leaf name), through `nsITransferable` and `Services.clipboard.setData`; a cut passes
    an `nsIClipboardOwner` whose `LosingOwnership` becomes the `clipboard` change. Paste reads the
    Places, URL and text flavours with `getAnyTransferData`, parses them with
    `PlacesUtils.unwrapNodes`, rebuilds each item from the known fields (type, URL that parses,
    title, GUIDs that are valid, `instanceId`) and drops the rest, then calls
    `PlacesUIUtils.handleTransferItems(items, { isTag: false, guid, getIndex }, doCopy, null)`,
    one `PlacesTransactions` batch. A cut of this profile moves and is followed by the
    controller's `text/x-moz-place-empty` placeholder, so it pastes once; the placeholder is set
    only when the paste moved something and the action and Places flavours are still the cut's
    (a copy made during a slow paste stays). `canPaste` is
    `hasDataMatchingFlavors` over the Places, URL and text flavours, the controller's own test.
  - Import and Backup (added 2026-12-07), the Library's menu (`places.js`): an `nsIFilePicker`
    over the window that asked (its WebExtension id mapped with `extension.windowManager.get`;
    a private window is refused with `PrivateBrowsingUtils.isWindowPrivate`) with the Library's
    titles
    (`PlacesUIUtils.promptLocalization`, `places-bookmarks-*` in `browser/placesPrompts.ftl`),
    filters and default names; `BookmarkHTMLUtils.exportToFile` and `importFromURL`,
    `PlacesBackups.saveBookmarksToJSONFile`, `getBackupFiles`, `getDateForFile`,
    `getBookmarkCountForFile` and `getFilenameForDate`, and `BookmarkJSONUtils.importFromFile(path,
    { replace: true })` for a restore, which the experiment refuses unless `confirmed` is true; a
    named backup is looked up among `getBackupFiles()` by file name, and a restore file must end in
    `json` or `jsonlz4` as in the Library. A picked restore file is checked first
    (`chooseRestoreFile`) and again just before the restore: read with `IOUtils.readUTF8`
    (decompressed only for the exact `jsonlz4` ending, as `importFromFile` decides), it must hold
    at least one user root as `BookmarkJSONUtils.import` resolves them (GUID, `root` name or the
    mobile annotation; `tagsFolder` dropped) and only folders, separators and bookmarks with a URL
    under them. `import` erases everything first and skips what it does not know, so any other
    JSON file erased the collection and imported nothing. The picked path stays in the experiment
    behind a one-use token for the window that picked it. A backup is
    `PlacesBackups.saveBookmarksToJSONFile`'s file with `bento.keywords` added on the root object
    (every keyword of a URL that has more than one; the tree carries the first); `import` reads
    only the root's children, so plain Firefox restores it, and a Bento restore puts the extra
    keywords back on URLs it bookmarked. `IOUtils.stat` caps an import at 256 MB. Import from
    another browser calls `MigrationUtils.showMigrationWizard` with the Library's `PLACES`
    entrypoint, over the asking window.
- Why this cannot stay extension-only: in 161 `browser.bookmarks` has no tags, keyword,
  `lastModified`, favicon, visit or change `source`, and its writes are not undoable from the
  Library; `update` takes only a title and a URL; the extension glue (`ext-bookmarks.js`,
  `handlePlacesEvents`) handles only the added, removed, moved, title and URL events, so tag,
  keyword and favicon changes never arrive, and `onChildrenReordered`, `onImportBegan` and
  `onImportEnded` never fire. Places and its undo manager are reachable only from the parent
  process, which is what an experiment is.
- Firefox update risk: `promiseBookmarksTree` is the likeliest to drift (item field names, the
  CSV `tags`, microsecond dates), and a changed shape would make `getTree` return empty or wrong
  nodes without an error. A renamed transaction input property makes its constructor throw and
  the edit fail (logged); a `TransactionsHistory` that copies entries instead of returning them
  makes `bookmarks/undo` with a `requestId` refuse every step (plain Undo still works). A changed
  `moz_places` column or `carray()` binding makes `getVisits` reject: the manager still loads
  (the failure is logged) and the Visits columns stay empty. The `PlacesEvent` classes are next (a
  renamed field makes a change arrive without its payload, so the view goes stale until the next
  reload). If Sync starts sending tags or keyword events for new bookmarks, or stops putting tags
  on `bookmark-added`, that path is redundant or blind. If `getFaviconForPage` stops resolving to
  a data URI, rows show no icons. If the restore topics change, an import is not noticed as one
  event and the view follows it change by change, or not at all. If the default-location pref
  changes meaning, the popup saves to a different folder than the native star. A renamed module
  URL fails the experiment at load. If `wrapNode`'s JSON or the action flavour's
  `action,profile` form changes, cut and paste between the Library and Bento stop moving (a cut
  pastes as a copy) or stop pasting; a `handleTransferItems` signature or insertion point change
  makes every paste fail (logged). If the importers stop sending the restore topics, tools still
  reads the tree after an import or restore it ran itself, but not after one the Library ran.
- Regression checks for future updates: run `pnpm run firefox:compat:engine`; watch the Browser
  Console for `[bento-compat] missing`. In a built app, with the manager on:
  - `getTree` shape: in the Browser Toolbox `await browser.bentoPlaces.getTree()` (from the
    bento-tools background context) lists nodes with `guid`, `parentGuid`, `index`, `type`,
    `title`, `dateAdded` and `lastModified` in milliseconds; the four roots have localized titles;
    the tags root is absent; a bookmark carries `url`, `tags`, `keyword`, `keywords` and `charset`
    where it has them; `defaultFolderGuid` names a folder; `showMobileRoot` follows the pref.
  - Shared undo: rename, move, delete (a folder with children), tag several bookmarks, save
    several tabs and sort a folder in the view, then press Cmd+Z in the Library after each: each
    edit is undone in one step and the view follows. Edit in the Library and undo and redo from
    the view. Delete in the view, edit in the Library, then press the delete toast's Undo: nothing
    is undone (the delete is no longer the top step).
  - Tag and keyword round trip: set tags in the view and see them in the Library's Tags view and in
    the native star panel; rename a tag to another tag's name and see them merged; add a tag in the
    Library and see it in the view; a second bookmark of the same URL shows the same tags. Set a
    keyword in the view and type it in the address bar (it opens the URL); remove it and confirm it
    stops; give a URL two keywords with different POST data in the Browser Toolbox and see both
    in `keywords` while editing the first leaves the second.
  - Charset: set a bookmark's page to a legacy encoding (Text Encoding menu), delete the bookmark
    in the view, clear recent history, undo: `PlacesUtils.history.fetch(url, { includeAnnotations:
    true })` still has the charset.
  - Visits: visit a bookmarked page and see its count and date change; clear history and see them
    drop.
  - Opening: open a folder in a new window and a private window; with exactly
    `browser.tabs.maxOpenBeforeWarn` bookmarks, the view and the toolbar folder menu's "Open all
    in panels" ask first (`prepareOpen` returns the number as `warnAt`), and an unconfirmed
    `bookmarks/openAll` sent from the Browser Toolbox opens nothing. A bookmarklet and a `place:`
    query are shown and editable but not opened.
  - Favicons: bookmark a page with an icon, a page with none and a `data:` page: the first row
    shows the icon and the other two the default glyph. A site icon change reaches the view.
  - Keywords through create and undo: give a URL keyword `w`, then create another bookmark of it
    with keyword `wiki` (`browser.bentoPlaces.create` from the bento-tools background context; no
    view control sends a keyword at creation) and press Cmd+Z: `w` is back. Give a URL two keywords with
    different POST data, delete its only bookmark in the view and press the toast's Undo: both
    keywords are back.
  - Case-only tag rename: rename tag `foo` to `Foo` in the view: every bookmark keeps it, the
    Library shows `Foo`; Cmd+Z in the Library brings `foo` back on every bookmark. With a saved
    search on `foo` (Library, Organize > Save search on a tag), rename `foo` to `Foo` and then to
    `Bar`: the search shows the bookmarks tagged `Bar`. In the inspector, change only the case of
    a bookmark's tag and press Cmd+Z: the bookmark keeps the tag.
  - Keywords: delete a bookmark whose URL has two keywords, Undo, Redo, Undo: both keywords are
    back. Change a keyworded bookmark's address to another keyworded bookmark's address: the view
    refuses it with a reason. Type a CJK keyword in the inspector: refused with a reason, nothing
    changes. Back up with a URL holding two keywords, restore the file: both are back; restore the
    same file in plain Firefox: it restores with the first keyword.
  - Large undo: delete a folder of 200 bookmarks in the view and press the toast's Undo: the view
    reloads once (one `resync`) and shows the folder.
  - Restore and undo: edit a bookmark, restore a backup from the view: Undo is disabled in the
    view and the Library.
  - Cut, copy and paste: cut in the view, copy text in another app, then paste in the view: the
    copied text is still on the clipboard afterwards.
    Copy a bookmark and a folder in the view and paste them in the Library,
    the bookmarks toolbar and a text editor (URLs and titles); copy in the Library and paste in
    the view; cut in the view and paste in the Library, then paste again (nothing is pasted); cut
    in the Library and paste in the view (it moves, and the Library's cut items stop looking cut);
    copy plain text with two URLs and a word from another app and paste in the view (two
    bookmarks, the word reported); each paste is one Cmd+Z in the Library. Paste stays offered
    after copying in another app and returning to the window.
  - Import and Backup: from the view export to HTML and import the file into a fresh profile;
    back up to JSON; restore from that file (picked first; the question names it and opens with
    Cancel focused) and from an automatic backup (the question names its date) and see the view
    reload after; pick a .html file for a restore (unsupported file type) and a JSON file that is
    not a backup, such as a `package.json` (refused, every bookmark and the undo history stay);
    cancel each dialog; open the migration wizard. With two windows, start a backup from the back
    one: the dialog opens over that window. The file dialogs show the Library's titles.
  - Restore topics: import an HTML bookmarks file and restore a JSON backup from the Library with
    the view open: the view reloads when the restore ends and shows the new tree, and a failed
    restore (a corrupt file) leaves it showing the tree Places holds, with no stuck loading state.
  - Default-location pref: with the pref empty, `menu`, `unfiled` and a folder GUID in turn, the
    popup's folder and the native star panel's folder agree; a deleted GUID falls back to the
    toolbar; choosing a folder in the popup changes what the native star panel shows.
  - Sync (needs a Firefox account): a bookmark with tags and a keyword added on another device
    shows them in the view after a sync; a deduplicated bookmark leaves no stale copy; with mobile
    bookmarks on the account, Mobile Bookmarks shows even when empty.
  - Private window: the view and the popup are refused; the native star and Library work.
- Rollback or migration notes: removing the experiment removes the manager's data source: the
  store reports `loadFailed` and the view shows its retry state. Nothing is stored by the
  experiment; the only write outside bookmarks and their undo history is the default-location
  pref, which is Firefox's own, and a charset put back on a page an undo restored.

### Native Sidebar Context Menu (mount script)

- Status: Active
- Last updated: 2026-12-07
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.js` (`showNativeSidebarMenu`,
    `appendNativeMenuItems`, `clearNativeSidebarMenu`, and the placement branch at the end of
    `handleSidebarContextMenuTitle`)
  - `src/browser/base/content/bento-shell-mount.js` command handler: `review-duplicates`
    dispatches `{ type: 'ui/reviewDuplicates', tabId }` and `also-open-in:<tab id>` dispatches
    `{ type: 'tab/goToCopy', sourceId, copyId }` (the menu's tab and the item's tab), both
    through `dispatchShellAction` (2026-12-07, tab dedupe)
  - `extensions/bento-shell/src/App.tsx` (the `icon` field of the menu payload, the Also open
    in submenu and the Review duplicates item) and
    `extensions/bento-shell/src/menu/workspaceMenuIcons.ts` (the 32px workspace icons)
  - `scripts/firefox-compat-registry.mjs` (new entries `menu and menuitem image attribute
    (.menu-icon srcset)`, `NativeMenu icon from the first <img> child` and `NativeMenuMac
    appearance from the popup color-scheme`; `mainPopupSet` gains a site), the regenerated
    table below
  - No Firefox patch.
- Bento functionality: the sidebar's right-click menus (tab, folder, pinned panel, empty
  sidebar) are macOS native menus. Chrome builds a XUL `menupopup` from the
  `BENTO_SIDEBAR_CONTEXT_MENU` items in `#mainPopupSet` and opens it with
  `openPopupAtScreen`. The menu follows Bento's Light/Dark mode, not the system appearance,
  and the "Move to workspace" and "Move folder to workspace" rows show each workspace's emoji
  or initial. The New button's dropdown (`placement: 'bottom start'`) stays on the Mux menu
  overlay (`showChromeMenu`). The tab menu also carries "Also open in" (a submenu of the
  other workspaces holding the tab's exact address, item ids `also-open-in:<tab id>`, each
  with the workspace icon) and "Review duplicates" (`review-duplicates`). The second is a
  document-local `ui/*` shell action: `dispatchShellAction` sends it to the sidebar frame's
  `BentoShellAction` frame script, which focuses the sidebar content (`content.focus()` for
  `ui/*`) and posts it on the `bento-shell-bus` BroadcastChannel stamped with the window id,
  in private windows too (`isDocumentLocalShellAction` keeps it off the bus hub). The sidebar
  opens its duplicates view; the background ignores `ui/*`. Chrome does not turn the id in
  `also-open-in:<tab id>` into an activation: tools goes to that tab only if it still has the
  menu tab's exact address and is a regular sidebar tab of a regular window, and refuses a
  private window's request.
- Vanilla Firefox surface touched or depended on:
  - `XULPopupElement.openPopupAtScreen` with `isContextMenu`, which macOS turns into an
    `NSMenu` while `widget.macos.native-context-menus` is on (the Firefox default). With the
    pref off the same popup renders as a XUL menu and works the same.
  - `toolkit/content/widgets/menu.js`: the `image` attribute of a `menuitem`/`menu` is copied
    to the `srcset` of its `.menu-icon` `<html:img>`, the first child of the item's markup;
    `menuitem-iconic`/`menu-iconic` show it in the XUL rendering.
  - `widget/NativeMenu.cpp` `NativeMenu::GetIcon`: the native menu takes an item's icon from
    its first `<img>` child and draws it at 16x16.
  - `widget/cocoa/NativeMenuMac.mm` `NativeAppearanceForContent`: the `NSMenu` appearance
    comes from the popup frame's `color-scheme`. Bento sets `popup.style.colorScheme` from the
    root `data-color-mode`.
  - `command` events from a native menu item and the `popuphidden` that follows: their order
    is not guaranteed, so the popup is removed at the next open, not on `popuphidden`.
- Why this cannot stay extension-only: an extension page cannot open a native menu with
  custom items at a point; only a chrome `menupopup` becomes an `NSMenu`.
- Firefox update risk: if `menu.js` stops mapping `image` onto the first-child `<img>`, or
  `GetIcon` reads the icon elsewhere, the workspace rows lose their icons (the menu still
  works). If `NativeAppearanceForContent` stops reading the frame's `color-scheme`, the menu
  follows the macOS appearance instead of Bento's mode. If native context menus are removed or
  turned off, the menu renders as a Firefox-styled XUL popup.
- Regression checks for future updates: with two or more workspaces, right-click a tab and
  confirm a native menu opens with "Move to workspace" listing every other workspace with its
  emoji or initial, and the current workspace absent; choose one and confirm the tab moves.
  Right-click a folder and do the same with "Move folder to workspace". With one workspace,
  confirm neither submenu item appears. Set Bento to Light with macOS in Dark mode and
  confirm the menu is light, then Bento Dark and confirm it is dark. Choose Rename tab and
  confirm the inline field takes the focus. Open the New button's menu and confirm it is still
  the Mux menu. With a tab's address open in another workspace, right-click it and confirm
  "Also open in" lists that workspace with its icon and choosing it switches to that copy;
  with that workspace shown in a second window, choosing it raises that window with the copy
  selected; after the listed copy navigates to another address, choosing it does nothing;
  with the address open twice in this workspace, choose "Review duplicates" and confirm the
  sidebar shows the duplicates view at that address, in a regular and a private window.
- Rollback or migration notes: send every placement to `showChromeMenu` again (the Mux menu
  then ignores `icon`).

### Duplicate Close And Undo (tabs and sessions APIs)

- Status: Active
- Last updated: 2026-12-07
- Files or patches: none in Firefox. `extensions/bento-tools/src/messaging/protocol-handler.ts`
  (`closeReviewedDuplicates`, `removeAndAttributeDuplicates`, `undoCloseDuplicateTabs`,
  `newestClosedFirst`) and `extensions/_shared/tab-duplicates.ts` (`withinUndoLimit`,
  `canRecreateClosedDuplicate`, `NON_WEB_CLOSE_LIMIT`, which the duplicates view's button also
  counts by).
- Bento functionality: closing a workspace's duplicate tabs, and one Undo that brings back
  every tab it closed.
- Vanilla Firefox surface touched or depended on: public WebExtension APIs whose behavior the
  undo guarantee rests on. `tabs.create` refuses `file:` and other non-web addresses, so those
  tabs come back only from SessionStore's closed-tab entries; the window keeps
  `browser.sessionstore.max_tabs_undo` of them (25), which Bento assumes equals
  `sessions.MAX_SESSION_RESULTS` (25, hard-coded as `NON_WEB_CLOSE_LIMIT`) when it caps how
  many such tabs one close may close.
  `Tabbrowser.removeTabs` (behind `tabs.remove`) closes tabs with a `beforeunload` listener and
  the selected tab after the others, so Bento closes the web copies in one awaited call and the
  others in a second one to make theirs the newest entries. `sessions.getRecentlyClosed` sorts
  by `closedAt`, newest first, but lists tabs closed in the same millisecond oldest first
  (`SessionStore.#saveClosedTabData`), so Undo orders entries by `sessionId`, which
  `Tab.convertFromSessionStoreClosedData` takes from SessionStore's increasing `closedId`.
  Session values set with `sessions.setTabValue` travel in the closed-tab entry to the
  restored tab.
- Why this cannot stay extension-only: it is extension-only; logged because a Firefox change to
  any of the behaviors above silently breaks the undo guarantee.
- Firefox update risk: low. A different `max_tabs_undo` default or a Bento pref below 25 would
  let a close drop tabs Undo cannot bring back.
- Regression checks for future updates: open one `file://` page 36 times in a workspace
  (35 duplicates), close its duplicates and Undo: the notice counts 25, ten copies stay open,
  and all 25 return at their places.
  Repeat with an `https` address 30 times: 29 close and all return.
- Rollback or migration notes: none.

### Search Engine Icons (bento-privacy Experiment)

- Status: Active
- Last updated: 2026-10-21
- Firefox 158.0 review (2026-10-21): `SearchEngine.getIconURL()` returns
  `blob:system/<uuid>` for every configured engine (Google, Bing, DuckDuckGo,
  Perplexity and Wikipedia on a fresh profile). Those blobs come from
  `IconHandler.createIconURL` (`URL.createObjectURL` in a system module), and a
  system-scope `fetch` of one returns the icon bytes with their MIME type. The
  experiment scope had no `fetch`, `AbortController`, `TextDecoder`, `btoa` or
  timers, so before this change no engine had an `iconUrl` at all.
- Files or patches:
  - `extensions/bento-tools/experiments/bento-privacy/api.js`
    (`getSearchEngines`, `getEngineIconUrl`, `iconUrlToDataUrl`,
    `SYSTEM_BLOB_ICON_URL`) and `search-icons/`
  - `scripts/bento-privacy-security.test.mjs`
  - `scripts/firefox-compat-registry.mjs` (`SearchEngine.getIconURL`,
    `IconHandler.createIconURL`, `resource://gre/modules/Timer.sys.mjs`,
    `Timer.clearTimeout`) and the `Timer.sys.mjs` line of the probe list in
    `src/browser/base/content/bento-shell-mount.js`
  - No Firefox patch.
- Bento functionality: `browser.bentoPrivacy.getSearchEngines()` returns each
  visible engine with a `data:image/` `iconUrl` (size limits per URL form:
  `docs/technical/privacy-search.md`), which the
  onboarding Search step and the address bar's engine picker draw. An engine
  without one shows a search glyph.
- Vanilla Firefox surface touched or depended on: `SearchEngine.getIconURL()` and
  the URL it returns (`blob:system/<uuid>` for configured engines; `data:` or
  `moz-extension:` for user-added and add-on engines),
  `SearchUtils.fetchIcon` for `chrome:`, `resource:` and `moz-icon:`, the
  `Cu.importGlobalProperties` and `resource://gre/modules/Timer.sys.mjs`
  facilities an experiment scope offers, and a system-scope `fetch` of a system
  blob URL.
- Why this cannot stay extension-only: engine icons live in Firefox's search
  service and its remote-settings attachments; only the parent process can read
  them, and extension pages cannot fetch a system blob URL.
- Firefox update risk: a different icon URL scheme or blob origin from
  `getIconURL()`, a changed scope for experiment scripts (a global the file uses
  is no longer provided, or `Cu.importGlobalProperties` is removed), or a
  `SearchUtils.fetchIcon` signature change. All of them fail silently as "no icon"
  because the pipeline swallows its errors.
- Regression checks for future updates: run
  `node scripts/check-firefox-compat.mjs --engine <tree>` and
  `node --test scripts/bento-privacy-security.test.mjs`, and confirm the Browser
  Console shows no `[bento-compat] missing resource://gre/modules/Timer.sys.mjs`
  (a missing export leaves every search icon empty). In a dev build on a fresh
  profile, call `browser.bentoPrivacy.getSearchEngines()` (the Marionette recipe
  in `docs/technical/privacy-search.md`) and confirm every configured engine has
  a `data:image/` `iconUrl`; then open onboarding's Search step in light and dark
  and confirm each engine shows its own icon, not the glyph, and that the address
  bar's engine picker shows the default engine's.
- Rollback or migration notes: none. Removing the experiment's icon code only
  returns the glyph fallback.

### Privacy Prefs (bento-privacy Experiment): Shutdown Clearing, HTTPS-Only, Referrer

- Status: Active
- Last updated: 2026-10-23
- Firefox 158.0 review (2026-10-23, runtime-checked in a Bento dev build on a
  fresh profile): `privacy.sanitize.sanitizeOnShutdown` plus the
  `privacy.clearOnShutdown_v2.*` item prefs are the only shutdown-clearing prefs
  Firefox reads; the `privacy.sanitize.clearOnShutdown.{cache,cookies,offlineApps}`
  prefs Bento used to write do not exist. With only the master pref on, a quit
  cleared history, form history, cookies, local storage, IndexedDB and the HTTP
  cache. `Sanitizer.maybeMigratePrefs("clearOnShutdown")` runs at every shutdown
  until `privacy.sanitize.clearOnShutdown.hasMigratedToNewPrefs3` is true, even
  with the master pref off, and rewrites the v2 prefs from the legacy
  `privacy.clearOnShutdown.*` defaults (history, form data, cookies, cache on).
  `browser.privacy.network.httpsOnlyMode.set()` returns false without changing
  anything (the setting is `readOnly`), so the single-switch path had no effect.
- Files or patches:
  - `extensions/_shared/privacy-levels.ts` (`SHUTDOWN_CLEAR_PREFS`,
    `HTTPS_ONLY_MODE_PREFS`, the preset pref maps)
  - `extensions/bento-tools/src/privacy/ProtectionLevels.ts`
    (`applyAdvancedSetting`) and
    `extensions/bento-tools/experiments/bento-privacy/api.js` (`ALLOWED_PREFS`)
  - `scripts/bento-privacy-security.test.mjs` (allowlist covers every preset pref)
  - No Firefox patch and no firefox-compat registry entry (the registry lists
    members, not prefs read by name).
- Bento functionality: the "Clear cookies and cache on shutdown" switch and
  Hardened set `sanitizeOnShutdown`, `clearOnShutdown_v2.cookiesAndStorage` and
  `.cache` on, `browsingHistoryAndDownloads`, `formdata` and `siteSettings` off,
  and `hasMigratedToNewPrefs3` true. Turning the switch off, or choosing
  Standard or Enhanced, sets only `sanitizeOnShutdown` false. The HTTPS-only
  switch writes `dom.security.https_only_mode` and `dom.security.https_only_mode_pbm`
  directly, as the presets do. Hardened also sets
  `network.http.referer.XOriginPolicy` 2 and
  `dom.security.https_only_mode_send_http_background_request` false; Standard and
  Enhanced write Firefox's defaults (0 and true) so stepping down undoes them.
  The switch and the HTTPS-only choice read back every pref they wrote (a write
  to a locked pref neither throws nor changes the effective value) and, on any
  mismatch or later failure, restore the effective values captured before the
  write instead of replaying the old boolean or mode. A fresh profile gets
  Standard applied on its first launch (`WorkspaceStore` found no persisted
  workspaces), because Firefox's own
  prefs plus `prefs/bento.js` are not Standard (tracking protection only in
  private windows, Discovery Stream on, `privacy.resistFingerprinting.letterboxing`
  absent in 158).
- Vanilla Firefox surface touched or depended on:
  `browser/modules/Sanitizer.sys.mjs` (`PREF_SANITIZE_ON_SHUTDOWN`,
  `PREF_SHUTDOWN_BRANCH`, `maybeMigratePrefs`, `getItemsToClearFromPrefBranch`,
  `sanitizeOnShutdown`), the default values in `browser/app/profile/firefox.js`
  and `modules/libpref/init/StaticPrefList.yaml`, and
  `toolkit/components/extensions/parent/ext-privacy.js` (`network.httpsOnlyMode`
  read-only, its `getCallback`).
- Why this cannot stay extension-only: the prefs are read by Firefox's sanitizer
  and network stack; extensions cannot write them, and the experiment is the
  allowlisted writer.
- Firefox update risk: a renamed or re-purposed item pref, a new item name in
  `Sanitizer.items`, a new migration version (a `hasMigratedToNewPrefs4` would
  rewrite the v2 prefs again on the first shutdown after the update), or
  `network.httpsOnlyMode` becoming writable or changing its read mapping.
- Regression checks for future updates: grep the new tree for
  `PREF_SHUTDOWN_BRANCH`, `hasMigratedToNewPrefs`, and the `privacy.clearOnShutdown_v2.`
  defaults. In a dev build on a fresh profile apply Hardened, add a cookie,
  local storage, a history visit and a cached page, quit, relaunch: cookies,
  site data and cache are gone and history and form history remain.
  `browser.privacy.network.httpsOnlyMode.get({})` must read `never` after both
  HTTPS-only prefs are false and `always` after both are true. On a fresh
  profile (`user_pref("remote.prefs.recommended", false);`, since Marionette turns
  Safe Browsing off) the Settings palette must mark Standard before onboarding
  finishes and `PrivacySettings.protectionLevel` must read `standard`; change an
  Advanced switch, relaunch, and it must stay changed.
- Rollback or migration notes: there is no repair for profiles that turned the
  switch on under the old build. They keep Firefox's broader clearing (history,
  downloads, form data) until the switch is turned off and on once. Profiles on
  Hardened get the bundle from the boot re-apply of the stored level. The dead
  `privacy.sanitize.clearOnShutdown.{cache,cookies,offlineApps}` user prefs stay
  in old profiles and are ignored.

### Page Error State (bento-tab-state Experiment)

- Status: Active
- Last updated: 2026-11-10
- Firefox 158.0 review (2026-11-01): read from source only; not yet run against a built
  app. Run the checks below on the first build.
- Files or patches:
  - `extensions/bento-tools/experiments/bento-tab-state/api.js` and `schema.json`
    (`browser.bentoTabState.getPageErrors`, `onPageErrorChanged`)
  - `extensions/bento-tools/manifest.json` (the `bentoTabState` experiment; version
    bumped because the experiment schema is cached by version)
  - `extensions/bento-tools/src/tabs/TabRegistry.ts` (`pageError` on snapshots and deltas)
  - No Firefox patch and no mount script change.
- Bento functionality: the sidebar shows a state icon and tint on a tab whose top-level
  document is the crashed-tab page or an error page (unreachable site, certificate warning,
  blocked site). `TabSnapshot.pageError` is `crashed`, `unavailable`, `certificate-warning` or
  `blocked` while Firefox shows the matching page. The mapping is in
  [shell-chrome-bridge.md](technical/shell-chrome-bridge.md#page-error-signal-chrome-to-tools).
- Vanilla Firefox surface touched or depended on:
  - The document a tab shows: `browser.documentURI` (for a remote browser the URI saved by
    `updateForLocationChange`, for a non-remote one the live document) and the error pages it
    names, `about:tabcrashed`, `about:restartrequired`, `about:certerror`, `about:blocked`,
    `about:restricted`, `about:httpsonlyerror` and `about:neterror` with its `e` parameter
    (`nssBadCert`, `nssFailure2`, `blockedByPolicy`). The docshell builds these URLs in
    `nsDocShell::LoadErrorPage`; on an error page the tab URL is the failed address and
    `document.documentURI` is the about: page (`nsIWebProgressListener.idl`).
  - `gBrowser.addTabsProgressListener` / `removeTabsProgressListener` and the tabs-listener
    `onLocationChange(browser, webProgress, request, location, flags)` that `TabProgressListener`
    forwards for every tab, per window.
  - The `crashed` attribute on the `<tab>` element, set by `TabCrashHandler.sendToTabCrashedPage`
    (and `sendToRestartRequiredPage`) and removed by `SessionStore.reviveCrashedTab`, the tab's
    progress listener when a load starts, and `updateBrowserRemoteness`; a `MutationObserver` on
    `gBrowser.tabContainer` (subtree, attribute filter `crashed`) per window.
  - The lazy tab contract: a tab without `linkedPanel` (discarded by `discardBrowser`, or restored
    lazily) holds a stand-in browser whose `documentURI` getter inserts the real browser and wakes
    the tab (`#browserBindingProperties`, `#createLazyBrowser`). The experiment reads
    `documentURI` only when `linkedPanel` is set.
  - `EveryWindow.registerCallback` / `readyWindows`, `gBrowser.getTabForBrowser` / `isTab`, and
    `extension.tabManager.getWrapper(nativeTab).id` for the WebExtension tab id.
  - The WebExtension tabs API has no page-error field. The `crashed` attribute fires no tab event
    (no `TabAttrModified`), so neither `tabs.onUpdated` nor `oop-browser-crashed` (which comes
    before the page and says nothing about the clear) can replace the observer, and the favicon
    and URL cannot identify an error page: a website can declare any `chrome://global/skin/`
    favicon (`global` is a content-accessible package, `FaviconLoader.sys.mjs` accepts it), and
    `about:restricted` keeps the website URL with the `warning.svg` favicon.
- Why this cannot stay extension-only: the document and the attribute live on chrome objects
  that only parent-process code can read. It needs no Firefox patch: an experiment in the
  existing `bento-tools` experiment surface is the reader.
- Firefox update risk: a lazy browser stand-in that no longer inserts on `documentURI`, or a
  lazy tab that keeps a `linkedPanel`, changes what the guard protects; a `documentURI` that stops
  being lazy-safe is the dangerous direction to miss, because the experiment would wake every
  discarded tab. `documentURI` renamed or no longer set before the listeners run, or an
  error page renamed or moved to another about: name, makes the state stay empty (a quiet
  failure, not an error); `addTabsProgressListener` removed or its argument order changed stops
  the clears; `tab.setAttribute("crashed", ...)` replaced by a tab event misses the moment the
  crashed page is requested (the location change still catches it); the observer seeing the
  attribute on tab children (a tab copies it onto `.tab-icon-stack`, `.tab-icon-image`,
  `.tab-icon-overlay` and `.tab-audio-button` by attribute inheritance) would give those
  elements tab ids if the `Tabbrowser.isTab` filter were dropped; `EveryWindow` removed or
  changed would leave windows unobserved; a new error page (or a new `e` value that Firefox
  treats as a certificate or block case) needs a row in `ABOUT_PAGE_ERRORS` or the `e` sets in
  `api.js` and a registry entry.
- Regression checks for future updates: run `pnpm run firefox:compat:engine`; in a built app
  (run in a regular and a private window, and a split-view panel where noted):
  - Crash: open `about:crashcontent` in a tab (never `about:crashparent`), confirm the tab shows
    the crashed page and its sidebar row shows Crashed; click Restore Tab and confirm the row
    clears when the page reloads. Crash a background tab, select it, and confirm the row flips
    when the crashed page appears.
  - Moved crash: with a crashed tab showing, move it to another window (drag it, and use "Move to
    New Window"); the crashed page is still shown and the row keeps Crashed, with at most a
    brief gap in the new-window case.
  - Error pages: load a name that does not resolve (Unavailable), `https://expired.badssl.com/`
    (Certificate warning) and a site with an HTTPS-Only failure (Unavailable); a Safe Browsing
    test page such as `https://itisatrap.org/firefox/its-an-attack.html` with Safe Browsing on
    (Blocked); navigate each tab to a normal page and confirm the row clears.
  - A website with a favicon of `chrome://global/skin/icons/warning.svg` (a local page with
    `<link rel="icon" href="chrome://global/skin/icons/warning.svg">`) must show its favicon, not
    a certificate warning.
  - `about:restricted?e=restrictedcontent` typed by hand shows Blocked. The real path is a page with
    `<meta name="rating" content="adult">` in a browsing context with OS parental controls on
    (`Document::ProcessMETATag` then `nsDocShell::DisplayRestrictedContentError`), which keeps the
    website URL on the tab; it is not reproducible without those controls.
  - Lazy tabs: with a restored session and a discarded tab in the sidebar (sleeping), restart and
    confirm every sleeping row stays sleeping; run `await browser.bentoTabState.getPageErrors()`,
    move another tab to a new window (which triggers `onAttached`), and confirm the sleeping rows
    and `await browser.tabs.query({ discarded: true })` are unchanged.
  - Private window: leave an error page for a normal site, and for a site with no favicon, and
    confirm the tint and the info favicon both clear.
  - In the bento-tools background console run `await browser.bentoTabState.getPageErrors()` and
    confirm it lists exactly the tabs showing such a page.
- Rollback or migration notes: removing the experiment makes `TabRegistry` log
  `page-error events unavailable` once and report no page errors; nothing else depends on it.
  The experiment replaced an earlier `crashed` boolean API (manifest 0.1.13) before release.

### Tab Creation Kind (bento-tab-state Experiment)

- Status: Active
- Last updated: 2026-11-16
- Files or patches:
  - `extensions/bento-tools/experiments/bento-tab-state/api.js` and `schema.json`
    (`browser.bentoTabState.getCreationKind`)
  - `extensions/bento-tools/manifest.json` (version 0.1.18: the experiment schema changed)
  - `extensions/bento-tools/src/tabs/CreatedTab.ts`, `src/background.ts` (the caller)
  - No Firefox patch and no mount script change.
- Bento functionality: a tab opened from a link, a middle-click or a shortcut appears in the
  sidebar at once instead of about 1.1 s later. bento-tools used to read every created tab's
  SessionStore values for up to ~1 s before filing it in a workspace; it now skips that wait
  for a tab the experiment calls `new`. See
  [workspaces.md](technical/workspaces.md#new-tab-placement).
- Vanilla Firefox surface touched or depended on:
  - `TabOpen` on `gBrowser.tabContainer`, dispatched synchronously by `addTab` /
    `createTabsForSessionRestore` (`#fireTabOpen`), so the listener's synchronous stack
    (`Components.stack` and its `caller` chain) includes the code that created the tab.
  - The SessionStore module URL `moz-src:///browser/components/sessionstore/SessionStore.sys.mjs`
    as a stack frame filename: every SessionStore path that creates a tab (`undoCloseTab`,
    `duplicateTab`, `#restoreWindow` through `createTabsForSessionRestore`) calls into
    Tabbrowser itself.
  - The `pending` attribute SessionStore sets on a tab it restores into (`#restoreTab`).
  - `ext-browser.js` `TabTracker` emitting `tabs.onCreated` one microtask after `TabOpen`; the
    synchronous restores attach the tab's custom values (`TAB_CUSTOM_VALUES` in `#restoreTab`)
    in the same run, so they are readable by then.
  - `SessionStore.duplicateTab`, which creates the tab synchronously but attaches the values
    only after `TabStateFlusher.flush` resolves (after `tabs.onCreated`).
  - `EveryWindow.registerCallback` and `extension.tabManager.get(tabId, null).nativeTab`.
- Why this cannot stay extension-only: `tabs.onCreated` says nothing about who created the
  tab, and the values a restore attaches can arrive after it. Only a parent-process listener
  on `TabOpen` sees the creating stack. It needs no Firefox patch.
- Firefox update risk: a SessionStore module URL change (`moz-src` to `resource`, a rename or a
  split of SessionStore into several modules) or a path that creates a restored tab from an
  async callback (a microtask or later, so SessionStore is not on the `TabOpen` stack) makes a
  restored tab look `new`: it would join the window's workspace at once and a restored panel
  would show as a sidebar tab, because the retries are skipped. The reverse (a new tab reported
  `restoring`) only brings the old delay back. `TabOpen` dispatched asynchronously after
  `addTab`, or `tabs.onCreated` emitted before `TabOpen`, makes every tab `unknown` (the old
  delay).
- Regression checks for future updates: run `pnpm run firefox:compat:engine`; then, in a built
  app on a temporary profile, the creation-kind probe. In the Browser Toolbox Console paste:

  ```js
  const ssUrl = 'moz-src:///browser/components/sessionstore/SessionStore.sys.mjs';
  gBrowser.tabContainer.addEventListener('TabOpen', (e) => {
    let onStack = false;
    for (let f = Components.stack; f; f = f.caller) if (f.filename === ssUrl) onStack = true;
    const tab = e.target;
    const values = () => SessionStore.getCustomTabValue(tab, 'bento.probe');
    const atOpen = values();
    Promise.resolve().then(() => console.log('[bento-probe]', { onStack, pending: tab.hasAttribute('pending'), atOpen, atMicrotask: values() }));
  });
  SessionStore.setCustomTabValue(gBrowser.selectedTab, 'bento.probe', 'tagged');
  ```

  Then in the Bento window: click a `target=_blank` link, middle-click a link, press Cmd+T and
  open an address, close the tagged tab and press Cmd+Shift+T, and duplicate the reopened tab.
  Expected: `onStack` false for the first three and true for the last two; the reopened tab
  has `atMicrotask: 'tagged'`, the duplicate has it only later. A local Marionette harness for
  the same check was used on 2026-11-16 (`plans/new-tab-delay/runtime/probe_creation_kind.py`,
  and `probe_experiment.py`, which runs the experiment's own `getCreationKind`; `plans/` is
  untracked). By hand: open a link in a new tab and confirm its sidebar row appears with no
  visible delay; close a panel, press Cmd+Shift+T and confirm it returns as a panel; duplicate
  a tab and confirm the copy shows in the original's workspace.
- Rollback or migration notes: without `getCreationKind` every tab takes the retry path (the
  ~1 s delay) and nothing else changes.

### Imported Tab Icons (bento-external-sessions Experiment)

- Status: Active
- Last updated: 2026-12-07
- Read from source only; not yet run against a built app. Run the checks below on the first
  build.
- Files or patches:
  - `extensions/bento-tools/experiments/bento-external-sessions/api.js` and `schema.json`
    (`browser.bentoExternalSessions.applyImportedFavicons`)
  - `extensions/bento-tools/manifest.json` (version 0.1.19: the experiment schema changed)
  - `extensions/bento-tools/src/externalMerge/ExternalMergeExecutor.ts` (the caller)
  - No Firefox patch and no mount script change.
- Bento functionality: tabs added by the manual browser session merge show the icon the source
  browser stored for each page while they are still asleep, instead of the default icon. See
  [session-merge-backups.md](technical/session-merge-backups.md#imported-tab-icons).
- Vanilla Firefox surface touched or depended on:
  - `gBrowser.setIcon(tab, dataURI)` on a lazy tab, as SessionStore does for a pending tab. It
    accepts only `chrome:`, `about:`, `resource:` and `data:` URLs, and writes
    `browser.mIconURL`, which is not one of the lazy browser's bound properties
    (`#browserBindingProperties`), so the tab is not woken. With
    `browser.tabs.remoteSVGIconDecoding` it reads `browser.browsingContext`, null on a lazy
    browser. `TabAttrModified` (`image`) reaches `tabs.onUpdated` as `favIconUrl`
    (`ext-browser.js` `_favIconUrl` reads `getIcon`).
  - SessionStore's tab state cache: `tabs.create({ discarded })` calls `SessionStore.setTabState`,
    whose `#restoreTab` caches `image: ""`; `TabState.collect` saves that instead of
    `getIcon(tab)` while it is cached, and `#updateTabLabelAndIcon` would set it when the tab
    wakes. The experiment clears it with `TabStateCache.update(browser.permanentKey,
    { image: null })` (`moz-src:///browser/components/sessionstore/TabStateCache.sys.mjs`).
  - `extension.tabManager.get(tabId).nativeTab` and the tab's `linkedPanel` (empty on a lazy
    tab), `documentGlobal.gBrowser`. Registry entries: `gBrowser.setIcon`,
    `TabStateCache.update`, `SessionStore caches a restored tab image`,
    `TabState.collect saves getIcon`, `tabs.onUpdated favIconUrl from TabAttrModified image`,
    `Node.documentGlobal`, `MozBrowser.permanentKey`, `MozTabbrowserTab.linkedPanel`,
    `Sqlite.openConnection`, `Timer.sys.mjs`, `Places favicons.sqlite schema`.
  - `Sqlite.openConnection` (read-write, so a copied hot journal can roll back) on a private
    temp copy of the source store, with `onRow` streaming and `interrupt()` at a 10 s
    deadline (timers from `Timer.sys.mjs`); the Places `favicons.sqlite` schema (`moz_pages_w_icons`, `moz_icons_to_pages`, `moz_icons`) of a
    Firefox or Zen source profile. Chromium's `Favicons` schema (`icon_mapping`,
    `favicon_bitmaps`) is not Firefox's and has no registry entry.
- Why this cannot stay extension-only: the WebExtension tabs API cannot set a tab's icon, and
  extension code cannot read another browser's files. It needs no Firefox patch: the existing
  `bento-external-sessions` experiment reads the stores and sets the icon.
- Firefox update risk: `setIcon` refusing `data:` URIs or starting to insert a lazy browser (for
  example by reading a bound property) would leave merged tabs without icons or wake every
  merged tab, the dangerous direction; a `TabStateCache` move, or `#restoreTab` no longer caching
  `image`, changes whether the cache clear is still needed (with no clear, icons are lost on
  restart); a Places schema change makes Firefox and Zen lookups find nothing (default icons, no
  error).
- Regression checks for future updates: run `pnpm run firefox:compat:engine`; in a built app:
  - Merge a Chrome profile and a Firefox profile from the command palette's Merge browser
    session. Confirm the imported rows show their sites' icons, faded, and that every imported
    tab stays asleep (`await browser.tabs.query({ discarded: true })` in the bento-tools
    background console lists them all).
  - In the Browser Toolbox Console confirm no `Attempt to set a remote URL` error and no
    `[bug 1345098] Lazy browser prematurely inserted` message from the merge.
  - Quit and relaunch: the imported rows keep their icons before they load. Select one: the
    icon stays until the page supplies its own.
  - With Chrome running during the merge, icons still appear; with no `Favicons` file (rename
    it) the merge succeeds with default icons.
- Rollback or migration notes: removing `applyImportedFavicons` leaves merged tabs with the
  default icon; the executor skips the call when the experiment does not offer it.

### Interface Scale (bento-privacy Experiment)

- Status: Active
- Last updated: 2026-10-31
- Files or patches:
  - `extensions/bento-tools/experiments/bento-privacy/api.js` (`applyUiScale`,
    `syncUiScalePref`, `displayRatioOf`, the watcher) and `schema.json`
  - `extensions/bento-tools/src/background.ts` (`applyUiScale`),
    `extensions/_shared/ui-scale.ts`
  - `scripts/bento-privacy-security.test.mjs` (the scale tests)
  - `scripts/firefox-compat-registry.mjs` (`layout.css.devPixelsPerPx`,
    `nsPresContext devPixelsPerPx change`, `Window.desktopToDeviceScale`,
    `ScreenHelperCocoa default CSS scale`, `activate window event`,
    `MozUpdateWindowPos window root event`, `Window.windowRoot`,
    `nsCocoaWindow windowDidChangeScreen reports a move`,
    `screen-information-changed observer topic`,
    `browser-delayed-startup-finished observer topic`)
  - No Firefox patch and no mount script change. The `bento-tools` manifest version was
    bumped (0.1.15) because the experiment schema gained a function.
- Bento functionality: Settings, Appearance, Interface scale (1.00x, 1.25x, 1.50x, 1.75x,
  2.00x) scales the whole window (chrome, shell documents and web content) live, in every
  window, and the choice persists. `bento-tools` stores `uiScale` and calls
  `browser.bentoPrivacy.applyUiScale(factor)`; the experiment writes the pref (below).
  Details and pitfalls: `docs/technical/theming.md`, "Interface scale".
- Vanilla Firefox surface touched or depended on: the pref `layout.css.devPixelsPerPx`
  (`modules/libpref/init/StaticPrefList.yaml`, an `AtomicFloat`, default `-1.0`). It is
  absolute device pixels per CSS pixel and a value of 0 or less follows the display, so
  Bento writes the chosen factor times the display's own ratio as a string pref and clears
  the pref at a factor of 1. `nsPresContext::PreferenceChanged` re-reads it in every
  presentation context, which is why a change is live. The display's own ratio is
  `Window.desktopToDeviceScale` of the most recently used browser window (the screen's
  `contentsScaleFactor`, which ignores the pref); on macOS that is the screen's default CSS
  scale (`ScreenHelperCocoa`). The experiment re-reads it on the chrome window event `activate`
  (`nsFocusManager`), on `MozUpdateWindowPos` at `Window.windowRoot` (`AppWindow::WindowMoved`;
  macOS reports a change of screen as a move in `windowDidChangeScreen:`), on the
  `screen-information-changed` topic (`ScreenManager`) and on `browser-delayed-startup-finished`
  (`browser-init.js`).
- Why this cannot stay extension-only: no WebExtension API sets Firefox's UI scale
  (`tabs.setZoom` scales one page), so the experiment writes the pref from the parent process.
- Firefox update risk: `layout.css.devPixelsPerPx` renamed, retyped or given other
  semantics; `nsPresContext` no longer reacting to it (a change then needs a restart);
  `desktopToDeviceScale` removed or made to include the pref (the experiment would then
  compound the scale on every re-read); the macOS default CSS scale no longer equal to the
  contents scale; the two observer topics, `activate` or `MozUpdateWindowPos` renamed or moved to
  another target (a drag to another display would then keep the old scale until the next
  activation); macOS no longer reporting a move after a change of screen. Non-macOS platforms are
  not supported: there `contentsScaleFactor` is 1 while the display's CSS ratio is higher.
- Regression checks for future updates: run
  `node scripts/check-firefox-compat.mjs --engine <tree>` and
  `node --test scripts/bento-privacy-security.test.mjs`. In a dev build, pick each scale in
  Settings and read `Services.prefs.getStringPref('layout.css.devPixelsPerPx')` in the
  Browser Toolbox Console (the factor times the display's ratio, for example `2.5` for 1.25x
  at 2); pick 1.00x and confirm `Services.prefs.prefHasUserValue(...)` is false; set the pref
  by hand in about:config, relaunch, and confirm the stored scale replaces it (cleared at
  1.00x); with two windows, confirm both resize; drag the active window from a display of
  ratio 2 to one of ratio 1 with 1.25x picked and confirm the pref goes from `2.5` to `1.25`
  without activating anything.
- Rollback or migration notes: removing the setting and the experiment method leaves a
  `layout.css.devPixelsPerPx` user pref in profiles that used it, which Firefox keeps honouring
  until it is cleared in about:config.

### Core UI And Window Sync Patch Stack

- Status: Active
- Last updated: 2026-12-05
- Token names (2026-12-05): Bento's short-name token bridge (`--neutral-*`,
  `--color-*`, `--space-*`, `--radius-*`, `--shadow-*` and the rest) was removed.
  The `+` lines of core-ui/12, core-ui/13 and core-ui/14 now read the public Mux
  token each name pointed at (`--radius-s` became
  `--muxui-reference-dimension-radius-s`, `--shadow-l` became
  `--muxui-reference-effect-shadow-l`, `--neutral-10` became
  `--muxui-semantic-color-neutral-10`), with the same computed values. Firefox's own
  design tokens that Bento overrides keep their names (`--font-size-root`,
  `--font-size-small`, `--space-large`, `--space-medium`, `--space-small`,
  `--space-xsmall`, `--space-xxsmall`, `--text-color`, `--popup-border-color`):
  `scripts/generate-chrome-tokens.mjs` writes them as their own unlayered block
  (`FIREFOX_TOKEN_OVERRIDES`). Patch 12's `+` lines declare and read `--text-color`;
  `--space-large` and `--space-medium` appear only in its context lines, Firefox's own
  CSS. Firefox 161 reads `--popup-shadow` only in `aboutReader.css`, which declares its
  own value and does not link the sheet, so Bento no longer overrides it. Accepted
  change: Firefox 161's `restore-from-backup.css` reads
  `var(--label-font-weight, normal)`, which the bridge filled with Mux's label weight; it
  now falls back to `normal`, so the restore-from-backup password label in
  about:preferences uses Firefox's normal weight. Bento adds no override for it. Also
  accepted: the link preview card (`genai/content/link-preview-card.css`, in the browser
  window) reads `var(--space-xs)` for its key points gap, which the bridge filled; it now
  gets no gap, as in stock Firefox (key points need ML, which `prefs/bento.js` turns off).
  A check of every removed name against Firefox 161 found no other reader in a document
  that links the sheet. One intended change: patch 12's `--background-color-overlay` reads
  `--muxui-semantic-effect-scrim` (neutral-100 at 48%) in place of the removed
  `--scrim-strong` (72%), so the about:preferences overlay is lighter. A document that
  links `bento-chrome-tokens.css` without the root theme attributes now gets Mux's
  unscoped values for the tokens these patches map, where the bridge names computed to
  nothing before. Regression check: `about:preferences`, `about:logins` and the
  Passwords sidebar look as before in light and dark (only the preferences overlay is
  lighter, and the restore-from-backup password label uses Firefox's normal weight),
  and the checks under Native Preferences Layout pass.
- About: page theming (2026-11-15): core-ui/13 and core-ui/14 lose their colour
  blocks, `color-scheme: light`, the `<meta name="color-scheme" content="light">`
  changes and the static `data-bento-theme`/`data-color-mode`/`data-theme` root
  attributes (see About: Page Theming). What stays: the `bento-chrome-tokens.css` link in
  `aboutLogins.html`, `aboutLoginsImportReport.html` and `megalist.html`, a `:root,
  :host` block of shape and elevation tokens (`--border-radius-*`, `--border-width`,
  and in about:logins `--box-shadow-level-2` and `--popup-box-shadow`), and
  `login-message-popup.css`'s `box-shadow: var(--muxui-reference-effect-shadow-l)`. The unused
  `--input-text-*` lines are gone (no Firefox 160 file reads them). chrome-layout/01
  adds the sheet's `jar.mn` line and chrome-layout/04 the actor; core-ui/20's index
  line follows the new `moz.build` blob. The series replays on the 160.0 base
  (`replaySeries`, 30 patches) and every touched blob matches its patch's index line.
- Native no-scroll root capture (2026-10-31): patch 18 adds the scoped
  ViewTransition producer documented below. Patch 19 adds the explicit native
  theme-only capture-stage input contract; 26 patches are in the series.
- Shared mode presenter (2026-11-01): patch 20 packages its native module;
  redundant background-compositor patch 17 is removed. The series has 26 patches.
- Patch removal (2026-10-22): `core-ui/15-bento-native-preferences.patch` is gone
  (see Native Bento Preferences (removed)); 23 patches remain. Its only shared
  file with a later patch was `browser/actors/moz.build`, which
  `chrome-layout/04` now edits alone (a second `FINAL_TARGET_FILES.actors` block
  that lists the shell bus actors); `core-ui/12` precedes it
  and is unchanged. The series applied in order with `git apply
--ignore-space-change --ignore-whitespace` to the pristine 158.0 files it
  touches; the source-import CI job and `pnpm run firefox:patches:check` replay the
  full stack.
- Firefox 158.0 review (2026-10-14): all 24 patches apply to 158.0. The rebase
  (`pnpm run firefox:patches:rebase` from the 157.0.1 base) stopped on three
  patches, each resolved in the stack worktree: core-ui/09 (see First-Run Browser
  Profile Import), window-sync/03 (`removeTabs` gained a `closeWindowWithLastTab`
  option that it also passes to `removeTab`; the patch now replaces the pref
  default with `false` and still honors an explicit caller value), and
  experiments/02 (see the prefs entry). window-sync/02 merged without a conflict:
  `replaceTabWithWindow(aTab, { replaceLastTab = false, ...features })` renamed the
  options argument, and the patch's `args.appendElement(aTab.splitview ?? aTab)`
  hunk is unchanged. The other 20 patches differ from their 157.0.1 form only in
  hunk offsets, `index` lines and mail hashes (compared after stripping those),
  including core-ui/12 and 15 as changed by the Settings fixes on `main`. Upstream
  changes to patched files that did not need a port: `infobar.css` (new
  `--message-bar-*` variables and an `.icon-container` margin; the accent-token
  hunk applies and the infobars keep the Bento accent), `preferences.js` and
  `preferences.xhtml` (the legacy Home pane, `home.js` and `home.inc.xhtml`, is
  gone; `customHomepage` is always registered), `nsContextMenu.sys.mjs` and
  `tab-context-menu.js` (mini-window and AI items behind their prefs), and
  `nsAppRunner.cpp` (`MOZ_CAN_RUN_SCRIPT` annotations, a web-auth profile-dialog
  skip, `GeckoProcessTypes.inc`).
- Firefox 157.0.1 review (2026-10-12): all 24 patches apply. Offset or context
  only (hunk bodies unchanged): chrome-layout/02 and 04, core-ui/03, 04, 05, 07,
  08, 10, 11, 12, 13, 15, window-sync/01 and 04, experiments/01. chrome-layout/01
  drops `class="chrome-block"` from its `#sidebar-container` context line
  (upstream removed the class); core-ui/16 follows the settings test's
  `controlEl` change; experiments/02 follows the `rustflags_sancov` to
  `RUST_SANCOV_FLAGS` rename. Ported: core-ui/02 retargets to
  `tab-bar-visibility.js` (`TabBarVisibility` left `tabbrowser.js`);
  core-ui/06, window-sync/02 and 03 move their `tabbrowser.js` hunks into
  `Tabbrowser.sys.mjs` (module scope, `this.documentGlobal`, the private
  `#beginRemoveTab`); core-ui/09 uses the moz-src SessionStore URL; core-ui/14
  drops the hand-rolled megalist search rules because 157 renders
  `moz-input-search` itself. Firefox 157 defaults `browser.nova.enabled` and
  `sidebar.revamp` to true; Bento ships both false (see the prefs entry).
- Files or patches:
  - `patches/core-ui/**`
  - `patches/window-sync/**`
- Bento functionality: hides or adapts Firefox native tab UI, reserves Bento key
  handling, makes focus and inspection panel-aware, and keeps browser window/tab
  state synchronized for Bento's shell and tools extensions.
- Vanilla Firefox surface touched or depended on: tabbrowser behavior, native
  toolbar and tab strip UI, BrowserWindowTracker, split-view behavior, key actors,
  frame focus handling, and DevTools inspection behavior.
- Why this cannot stay extension-only: these behaviors affect Firefox chrome
  ownership, native tab/window state, or privileged event routing before the
  extension shell can fully mediate them.
- Firefox update risk: upstream tabbrowser, toolbar, BrowserWindowTracker,
  DevTools, focus, or key actor changes can cause duplicated UI, broken shortcuts,
  stale window state, or incorrect panel focus.
- Regression checks for future updates: run `pnpm run build`, verify native tabs
  remain hidden, verify Bento shortcuts still win where reserved, verify focus
  traversal skips or enters panel browsers correctly, and verify Browser Toolbox
  inspection works for panel browsers.
- Rollback or migration notes: keep each patch small and independently skippable;
  if a Firefox update makes a patch unnecessary, remove the patch and record the
  removal here.

### Shared Native Mode Presentation

- Status: Compiled on Firefox 159.0.1; displayed dev/dev:mux/release validation pending
- Files: `src/browser/actors/BentoModePresentation.sys.mjs`, both shell-bus actors,
  mount/theme overlays, and `patches/core-ui/20-native-mode-presenter-resource.patch`.
- Purpose: one root-only old UI image presents exact colour commits across native
  chrome and hosted shell documents. Actual native browser quads and rounded
  clip owners exclude live webpages and docked DevTools; public opaque shell
  surfaces and native focus rings restore UI over those holes. Unknown geometry
  settles instantly, with no full stale-page image fallback.
- Native dependencies: current WindowGlobal/actor identity, ChromeOnly box quads
  with `ignoreTransforms`, and `windowUtils.updateLayerTree`/`syncFlushCompositor`.
  Child submission waits for transaction receipt before ACK; one parent flush
  follows all current child ACKs. No per-frame fence or page DOM read.
- Ownership: native reads bind actual window/privacy/session and the current
  background registration; regular state is an atomic settings/stamp snapshot,
  private state comes from its per-window in-memory owner. Hosted writers request
  before any mutation, including same-mode and fallback notices.
- Upgrade checks: run focused actor/presenter/geometry/theme tests; verify the
  current native submission fence semantics and ChromeOnly geometry options;
  compile and prove actual displayed old pixels, fully live page holes/input,
  nested theme scopes, rounded-edge fidelity, reversal and dismissal in dev,
  dev:mux and a genuine production build. Node mocks are not pixel/input proof.
- Rollback: remove the product coordinator/resource patch together, restore a
  separately validated presentation strategy and rebuild. The former patch 17
  background-colour compositor opt-out is removed, not retained as extra policy;
  patches 18/19 remain narrowly scoped native capabilities. Global preferences,
  docShell activity and ordinary webpage eligibility are unchanged.


### Native No-Scroll Root ViewTransition Capture

- Status: Compiled on Firefox 159.0.1; displayed-pixel validation pending
- Last updated: 2026-10-31
- Files or patches:
  - `patches/core-ui/18-native-root-view-transition-capture.patch`
  - `layout/generic/ViewportFrame.cpp`
- Bento functionality: supplies the missing WebRender root snapshot producer
  for the main browser document when its viewport has no root scroll container.
  This is capture plumbing; no product coordinator or transition is started by
  the patch.
- Vanilla Firefox surface touched or depended on: only the existing no-scroll
  branch of `ViewportFrame::BuildDisplayList`. The fallback requires a painting
  list (excluding printing), the document's own system principal and root
  `windowtype="navigator:browser"`, and
  `NS_FRAME_CAPTURED_IN_VIEW_TRANSITION` on the actual root style frame returned
  by `nsCSSFrameConstructor::GetRootElementStyleFrame`. Root scroll-container
  documents retain their existing producer. Other privileged documents and
  ordinary webpages do not enter the fallback; event-delivery lists retain the
  original path.
- Why this cannot stay extension-only: the browser root is HTML with
  `scrolling="false"`, so frame construction omits its root scroll container.
  Firefox's existing root producer lives in `ScrollContainerFrame`; the generic
  frame producer deliberately excludes root style. The viewport previously
  emitted ordinary content and ViewTransition pseudo-elements without a root
  capture item, leaving no root image keys for the pseudo-image to display.
  An API `ready` result and running pseudo-element animation therefore did not
  establish a visible captured old image. CSS or an extension cannot supply the
  missing display-list producer.
- Paint/list ownership: ordinary viewport content and the content-accessible
  top layer are built within `AutoEnterViewTransitionCapture`, with a null ASR
  and cleared clip matching the existing scroller capture convention. The six
  collection lists are consumed once through `SerializeWithCorrectZOrder`,
  using the actual document root for content order, then wrapped once in
  `nsDisplayViewTransitionCapture` with `aIsRoot=true`. The existing wrapper
  resolves the actual root style image key and snapshot-containing-block
  coordinates. Builder ASR/clip/capture state is restored before the separate
  ViewTransition/anonymous-content top layer is appended above and outside the
  captured children. The existing opaque content-top-layer culling remains.
- Firefox update risk: changes to viewport/root-frame construction, root
  capture state, list serialization, image-key ownership, capture coordinates,
  or top-layer ordering can invalidate this fallback. Check whether upstream
  gained its own no-scroll producer before rebasing, to avoid double capture.
- Regression checks for future updates: replay the stack and compile. In the
  rebuilt native browser, hold an opaque old magenta probe while its live DOM
  becomes blue; require actual displayed old magenta pixels, then a new-only
  phase showing blue. Check live webpage holes and input through the existing
  event path, content top-layer ordering without recursive ViewTransition
  capture, and a normal HTML scroll-root control. Confirm scope with ordinary
  web and other privileged documents. Current build configuration disables
  native tests; the existing ViewTransition browser test checks lifecycle only.
  Source/compat checks and `drawSnapshot` are not displayed-old-image proof.
- Rollback or migration notes: remove patch 18 and its manifest/registry entries,
  then re-import and rebuild. Keep policy 17 independent. Do not flip the browser
  root's `scrolling` attribute or introduce a preference/input exception. Product
  masking and the fully live webpage contract remain separate coordinator work.

### Native Theme-Only Capture-Stage Input

- Status: Compiled on Firefox 160.0; trusted/physical input validation pending
- Last updated: 2026-11-14
- Firefox 160.0 review (2026-11-14): upstream adds outbound cross-document view
  transitions (`CreateOutboundCrossDocument`, `CaptureOldStateForCrossDocument`,
  `mIsOutboundCrossDocument`). An outbound transition also has no update callback
  and runs `CaptureOldState`, so the latch condition now excludes it explicitly
  (`!mIsCrossDocument && !mIsOutboundCrossDocument && !mUpdateCallback`) in
  addition to the inbound factory. The rebase conflicts in `ViewTransition.{h,cpp}`
  were adjacent additions (both member sets and both new methods kept).
  `CaptureOldState` now paints from the display root frame instead of the
  in-process subtree root document; for the top-level chrome document both are
  its own root frame. The new `SkipTransitionReason::NavigationAborted` sits
  beside `NativeThemeContractViolation` in the same switch. `PresShell` and
  `TouchManager` retarget branches are unchanged.
- Files or patches:
  - `patches/core-ui/19-native-mode-transition-input.patch`
  - `dom/view-transitions/ViewTransition.{h,cpp}`
  - `layout/base/PresShell.cpp`, `layout/base/TouchManager.cpp`
- Bento functionality: preserves normal native hit testing during the rendering
  suppression stage of an explicitly owned, root-only theme presentation. The
  future controller must call `startViewTransition()` without an update callback,
  keep all non-root elements unnamed, defer colour commits until `ready`, and
  preserve geometry or abort. This patch does not implement that controller.
- Vanilla Firefox surface: a false-by-default internal transition latch is set
  only after successful old capture collection for a same-document transition
  with no update callback, its own system-principal `navigator:browser` root,
  `data-bento-mode-presentation="theme"`, and exactly one captured frame matching
  the actual document root style frame. The inbound cross-document factory is
  explicitly marked and outbound transitions carry their own flag; neither null
  callback can opt in. Marker removal does not revoke a valid
  latched transaction.
- Input and phase scope: only the existing rendering-suppressed retarget checks
  in `PresShell::EventHandler::GetFrameToHandleNonTouchEvent` and
  `TouchManager::SetupTarget` consult the existing document's active transition.
  Its accessor is limited to capture/update phases and current ownership. Skip,
  replacement, cleanup and activation cannot leave an effective exemption.
  Rendering suppression, event display lists, named-element targeting, existing
  touch capture and APZ are unchanged. No new WebIDL, Document API or preference
  is added. New capture membership is revalidated before animation; missing,
  renamed or non-root membership in an opted-in transition causes an
  `InvalidStateError` skip through existing cleanup.
- Why this cannot stay extension-only: Firefox retargets suppressed input to the
  document root before normal hit testing. Disabling pseudo-element pointer
  events cannot change that early branch. The bounded native latch allows the
  existing input path only for this owned theme transaction; ordinary webpages
  and other privileged documents retain the upstream suppression behavior.
- Regression source: the patch adds a browser-chrome test under
  `dom/view-transitions/test/browser`. It advances the refresh synchronously,
  then calls ChromeOnly `synthesizeMouseEvent` with `toWindow:true` and synchronous
  dispatch before yielding to the queued update task. The mandatory missing-marker
  control targets `documentElement`; an eligible transaction must hit the owned
  native probe. Tests also cover wrong marker/identity, update callback,
  additional old/new capture, missing new root, marker removal, skip/replacement
  and an ordinary page spoofing the attributes. Every path skips its transition
  and restores normal refresh in `finally`.
- Validation limits and upgrade checks: current native tests are disabled, so
  parser/source checks do not claim trusted engine targeting was executed. Run
  the browser-chrome test in a test-enabled rebuild, then the equivalent compiled
  app diagnostic. That establishes trusted PresShell targeting separately from
  physical OS/APZ input. Recheck cross-document construction, capture arrays,
  phase changes, skip cleanup and both retarget branches on Firefox upgrades.
- Rollback: remove patch 19 and its manifest/registry entries, then import and
  rebuild. Patches 17/18 stay independent. No broad rendering/input preference or
  webpage-transition fallback should replace this contract.

### Chrome Theme Sheets

- Status: Active
- Last updated: 2026-11-18
- History sidebar search field (2026-11-18, found on 159.0.1 and 160.0): the
  legacy History sidebar (`historySidebar.xhtml`) keeps Firefox's
  `<moz-input-search>`, whose shadow sheets `moz-input-text.css` and
  `moz-input-search.css` read `--input-background-color`, `--input-border`,
  `--input-border-radius`, `--input-search-border-radius`, `--input-min-height`,
  `--input-icon-size` and `--input-search-icon-size`. `bento-chrome-theme.css`
  still set the `--input-text-*` names those sheets no longer read, and it does not
  reach that shadow root, so the field took Firefox's
  `light-dark(#ffffff, #42414d)` under the document's `color-scheme: normal` and
  showed `#42414d` in light mode while the sidebar document preferred dark. The
  host rule now sets the current names from the `--bento-sidebar-field-*` values. The
  Bookmarks sidebar was not affected because the mount script replaces its
  `moz-input-search` with a plain input styled directly. The variable contract has a
  firefox-compat entry (`moz-input-text --input-background-color`).
- Firefox 158.0 review (2026-10-14): no change. The `jar.mn` hunk in
  chrome-layout/01 applies with an offset; `document.styleSheets` of the chrome
  window ends with `bento-chrome-tokens.css`, `bento-chrome-theme.css` and
  `bento-shell-mount.css`.
- Firefox 157.0.1 review (2026-10-12): no change. The `jar.mn` hunk only moved
  by one line. `about:logins` and the megalist sidebar render with the generated
  tokens; the megalist search field matches 154 apart from slightly tighter
  spacing.
- Files or patches:
  - `patches/chrome-layout/01-bento-shell-mount.patch` (one `browser/base/jar.mn`
    line: `content/browser/bento-chrome-themes/ (content/bento-chrome-themes/*.css)`)
  - `src/browser/base/content/bento-chrome-themes/*.css` (generated, ignored)
  - `src/browser/base/content/bento-shell-mount.js`
    (`applyChromeThemeToDocument`, `syncChromeThemeAttributes`)
  - `scripts/generate-chrome-tokens.mjs`,
    `scripts/sync-builtin-addon-symlinks.sh`
- Bento functionality: each non-Default workspace theme is its own native
  stylesheet, so a chrome window parses the shared tokens plus only the theme it
  shows instead of every theme (the base sheet fell from 664 kB to 284 kB). The
  mount script attaches the active theme's sheet to the chrome root and to the
  native sidebar and Places documents, and sets `data-bento-theme` once the sheet
  has loaded.
- Vanilla Firefox surface touched or depended on: `browser.jar` content
  registration through `browser/base/jar.mn` (wildcard entries are expanded by
  `python/mozbuild/mozbuild/jar.py` at build time, so only files present at build
  time are listed), the `chrome://browser/content/` package, `<link
rel="stylesheet">` load and error events on chrome documents, and the
  `chrome://browser/content/sidebar/` and `places/` documents the mount script
  already themes.
- Why this cannot stay extension-only: chrome and the native sidebar and Places
  documents already take their tokens from jar-registered
  `chrome://browser/content/` files, and Bento has no extension-served stylesheet
  path into those documents, so the per-theme files follow the base sheet's
  jar.mn route. Loading `moz-extension://` styles into chrome documents was not
  tried.
- Firefox update risk: low. The jar.mn line sits in the hunk that already adds
  the other Bento chrome files; a change to the surrounding upstream lines is the
  only likely conflict. A change to jar wildcard handling would drop the sheets
  and leave non-Default workspaces on the base palette.
- Regression checks for future updates: `pnpm run firefox:patches:check`;
  `pnpm run import` and confirm
  `engine/browser/base/content/bento-chrome-themes/` holds 15 sheets; after a
  build, `chrome/browser/content/browser/bento-chrome-themes/` in the app
  resources lists the same files. In a running build set a non-Default workspace
  theme, then check the window root's `data-bento-theme`, one
  `link[data-bento-chrome-theme-sheet]` on the root and in the native sidebar
  document, a clean switch between two themes (no unthemed frame, no duplicate
  links), and light and dark. After a Firefox bump also run
  `git apply --check` of the jar.mn hunk against the new `browser/base/jar.mn`.
  Open the native History and Bookmarks sidebars in light and dark (with the OS in
  the other appearance) and on a non-Default theme: the History search field's
  shadow `#input` must compute the same background, text colour, border colour
  and radius as the Bookmarks search field. Grep the new
  `toolkit/content/widgets/moz-input-text/moz-input-text.css` and
  `moz-input-search.css` for the `var(--input-*)` names they read and compare
  them with the `moz-input-search` host rule in `bento-chrome-theme.css`.
- Rollback or migration notes: removing the wildcard line and the mount
  function, and folding the theme sheets back into the base sheet in
  `generate-chrome-tokens.mjs`, restores the single-sheet layout.

### About: Page Theming

- Status: Active
- Last updated: 2026-11-15
- Files or patches:
  - `scripts/about-page-themes.mjs` (the page list and the Firefox-token map, in Mux
    token terms) and `scripts/token-resolver.mjs`
  - `scripts/generate-chrome-tokens.mjs` (writes
    `src/browser/base/content/bento-about-themes.css`, generated and ignored)
  - `src/browser/actors/BentoAboutThemeChild.sys.mjs`
  - `src/browser/base/content/bento-shell-mount.js` (`registerAboutThemes`,
    `publishAboutTheme`, `releaseAboutThemeIds`, `syncAboutThemeSidebar`,
    `attachAboutThemePublisher`)
  - `patches/chrome-layout/01-bento-shell-mount.patch` (one `browser/base/jar.mn` line:
    `content/browser/bento-about-themes.css`) and
    `patches/chrome-layout/04-bento-key-actors.patch` (`BentoAboutThemeChild.sys.mjs` in
    the second `FINAL_TARGET_FILES.actors` block)
  - `patches/core-ui/13-theme-about-logins.patch` and
    `patches/core-ui/14-theme-megalist-passwords.patch` (shapes and elevation only)
  - `scripts/sync-builtin-addon-symlinks.sh` (`copy_content_files`)
- Bento functionality: `about:logins`, `about:loginsimportreport`, the Passwords
  sidebar (megalist), `about:addons`, the error pages (`about:neterror`,
  `about:certerror`, `about:httpsonlyerror`), `about:privatebrowsing`,
  `about:downloads`, `about:config`, `about:support`, `about:profiles`,
  `about:processes` and `about:policies` show the workspace theme and UI mode of the
  window they are in, with neutral surfaces and the theme colour on accents only
  (primary buttons, the selected nav item, links, focus, toggles). Settings is not one
  of them: patch 12 themes it. One USER sheet holds every theme and mode as literal
  values inside `@-moz-document` (exact URLs plus their `?` and `#` forms, and prefixes
  for the error pages) and `@media not ((forced-colors) or (prefers-contrast: more))`,
  so Firefox's high-contrast styling stays under macOS Increase Contrast too. The mount
  script registers it once per process and publishes `{ [browserId]: [theme, mode] }`
  through `Services.ppmm.sharedData` on theme show, mode write, `TabOpen`,
  `TabBrowserInserted` and `SwapDocShells`, removing entries on `TabBrowserDiscarded`,
  `TabClose` and window unload (it keeps the last id per browser, since a discarded
  browser reads id 0). The child-only `BentoAboutTheme` actor sets `data-bento-theme` and
  `data-color-mode` on the page root at `DOMDocElementInserted`, before the first style
  flush, and again on every shared-map change. The megalist is a chrome document in the
  sidebar's chrome `<browser>`, which the actor does not reach (window actors with
  `messageManagerGroups` match content browsers only), so the mount script sets its
  root from the window on the same `DOMDocElementInserted` (it reaches the chrome
  window in capture) and on each publish.
- Vanilla Firefox surface touched or depended on: `nsIStyleSheetService` USER sheets
  (registered in the parent, sent to every content process, and applied in shadow
  trees, which AUTHOR sheets are not); `@-moz-document` in a USER sheet; USER
  `!important` winning over the pages' own author tokens; the design-system token
  names in `toolkit/themes/shared/design-system/dist/tokens-*.css`, the component
  token files `moz-page-nav.tokens.css` and `moz-toggle.tokens.css` (they redeclare on
  `:host`, so the sheet also sets them on `moz-page-nav` and `moz-toggle`),
  `browser/components/sidebar/sidebar.css` and the page rules under
  `prefers-color-scheme` that follow the content mode instead of the UI mode
  (`aboutNetError.css` `--warning-color`, `aboutaddons.css` badge borders,
  `aboutSupport.css` `--codec-bg-header`, `progressmeter.css`, `login-item.css`
  `:host`), and the private window's surfaces and search field tokens in
  `browser/themes/shared/privatebrowsing/aboutPrivateBrowsing.css`, all listed in
  `scripts/about-page-themes.mjs`; that file's `.wordmark` `fill: currentColor` with
  `-moz-context-properties: fill`, which colours Bento's
  `branding/bento/content/firefox-wordmark.svg` (`context-fill #ffffff`); `Services.ppmm.sharedData`
  `set`/`flush` and `Services.cpmm.sharedData` `change` events;
  `ChromeUtils.registerWindowActor` with `allFrames`, `safeForUntrustedWebProcess`
  (the error pages load in web processes) and about: `matches` with `?*` and `#*`
  patterns; `JSWindowActorChild.browsingContext.top.browserId`; the
  `DOMDocElementInserted` chrome event (`dom/base/nsContentSink.cpp`); `TabClose`
  `detail.adoptedBy` and `SwapDocShells` for tabs Bento's close handover moves;
  `TabBrowserDiscarded` and `browserId` reading 0 without a frame loader; the
  megalist URL `chrome://global/content/megalist/megalist.html` and the `#sidebar`
  `<browser>`.
- Why this cannot stay extension-only: extension code cannot style privileged about:
  pages or Firefox's chrome sidebar, and the pages need the theme before their first
  paint, which only a process-wide sheet and an actor event can give.
- Firefox update risk: a renamed design-system or component token silently drops that
  colour back to Firefox's; a new `:host` redeclaration in a component token file
  stops the root value from reaching that component; a new `prefers-color-scheme`
  page rule shows the content mode's colour on a UI-mode page; a change to the
  `DOMDocElementInserted` timing or to USER sheets in shadow trees shows Firefox's look
  on first paint or inside the shadow trees. The sheet never reaches a web page or
  Settings (exact URLs; measured below).
- Regression checks for future updates: with the new tree in the primary checkout's
  `engine/` (or `BENTO_FIREFOX_SOURCE=<tree>`), `node --test
  scripts/theme-sheets.test.mjs` checks every mapped token and page rule against its
  owner file (`every Firefox token the about: page map sets still exists`; CI's
  source-import job runs it against its Firefox source); grep the
  in-scope pages' CSS for new `prefers-color-scheme` rules and component token files
  for `:host` redeclarations of mapped tokens. In a running build, two windows on
  different themes and modes: open each in-scope page and the Passwords sidebar in
  both, switch theme and mode in one, and check `data-bento-theme`/`data-color-mode`
  on the page root and `--background-color-canvas`; `about:blank`, a web page and
  `about:preferences` must compute no `--bento-about-*` variable. In `about:logins`
  and `about:addons`, the mapped tokens must compute the same in shadow trees as on
  the root, apart from `login-list` and its search field (the list's own surface, with
  the field on the page's box) and the remove-logins dialogs (their primary button is
  destructive).
- Measured (2026-11-15, headless primary-checkout `obj-bento` built from main, with
  this branch's sheet, actor and publisher loaded through a `resource://` mapping and
  patches 13 and 14 stood in for by chrome overrides): first paint themed on all 26
  page loads (13 pages in two windows on Default light and Violet Dusk dark; parent,
  privilegedabout, web and webIsolated processes), live switches in every process type
  with no stale paint, the megalist themed at `DOMDocElementInserted`, `about:blank`
  and `https://example.com` empty of `--bento-about-*` even with the attributes set by
  the page, an unknown theme id showing Default, moved tabs following the adopting
  window, and no mapped-token mismatch in `about:addons` shadow trees.
- Rollback or migration notes: unregistering the sheet and actor and restoring the
  colour blocks of patches 13 and 14 returns the password pages to the forced-light
  Default look; the other pages fall back to Firefox's own.

### Chrome Layout Stylesheet

- Status: Active
- Last updated: 2026-10-26
- Mode flip fade (2026-10-25, reworked 2026-10-26): `applyChromeColorMode` prepares the flip in the
  next animation frame: it sets the transient root attribute `data-bento-mode-fade` with
  `data-color-mode` and the registered delay `--bento-mode-fade-delay` (the time left until the
  flip's deadline), announces the mode at the deadline, and removes the attribute and the delay after
  the motion. One `!important` `transition` rule at the end of `bento-chrome-theme.css`, in
  `@layer bento.chrome-theme.fade` (with the exclusion below in `bento.chrome-theme.fade-exclusion`,
  ordered first) so it out-ranks every unlayered `transition: none !important` (Bento's own and
  Firefox's ID-selector ones) and every important transition of `bento.chrome-theme` itself (the
  Customize Toolbar buttons), fades every colour property of every chrome
  element (Firefox's own toolbar, urlbar and button elements included) on the Mux `state`
  pair. A generated region of the same layer (`fade-twins:begin` to `fade-twins:end`, written by
  `node scripts/fade-twins.mjs` from `bento-shell-mount.css`) repeats every Bento rule that declares
  a non-colour transition with its own entries first and the shared colour list after, so a
  running opacity or transform motion (a workspace switch) is not cancelled by a flip; the
  `.browserSidebarContainer` and `.bento-panel-header` twins list the colours without `color`,
  because Firefox's `showSplitViewPanels` rewrites the panels' classes in the panel reconcile and
  cancelled an own `color` transition there. It leaves out the native tab strip (`#tabbrowser-tabs`)
  and the panel containers of background tabs (`#tabbrowser-tabpanels > .browserSidebarContainer`
  that are not selected, split or `.split-view-panel-active`), which paint nothing but hold most of
  the elements of a window with many tabs; these are Firefox ids and classes the rule names, so a
  Firefox change to them is a regression to check (they have registry entries:
  `#navigator-toolbox[tabs-hidden]`, `.browserSidebarContainer panel container`,
  `tabpanels .deck-selected class`, `tabpanels split-view-panel classes`). No new Firefox surface
  for the chrome window except one id: with the native tab strip shown, its overflow arrows are
  toolbarbuttons inside `#tabbrowser-arrowscrollbox`'s shadow tree, which a selector does not reach.
  Bento sets the inherited `--toolbarbutton-icon-fill` on the arrowscrollbox from the registered
  `<color>` carrier `--bento-arrow-fill` (`bento-chrome-theme.css`; registered in
  `bento-shell-mount.css`), so the shadow content follows the animated value (registry entry
  `#tabbrowser-arrowscrollbox`). The window's other shadow roots with colours of their own are the
  other arrowscrollbox elements of the native strip (such as `#pinned-tabs-container`), which were
  measured only while the strip is hidden, where they paint nothing.
  About   `about:preferences`: patch 12 now also fades the page (see the patch 12 entry below).
  The colour change also reaches chrome directly: the `bentoPrivacy.notifyUiColorMode`
  experiment method fires a `bento-ui-color-mode-set` window event at each
  `navigator:browser` window (`Services.wm.getEnumerator`, `dispatchEvent`; public APIs, no new
  registry entry) and the mount script applies it, with `BENTO_PANELS` as the backstop (a later
  request for the mode the waiting flip already shows joins it). The
  stamp the event carries includes `flipAt`, the time the change should show (a plain
  `Date.now()` epoch value from bento-tools): the mount script turns it into a deadline on the
  window's monotonic clock on receipt and announces the mode on the `bento-ui-color-mode`
  topic at that deadline, so the window flips with the shell documents; no new Firefox member is
  used. A window that hides during a prepared or running fade drops the attribute and the delay
  at once.
  After a Firefox update, flip
  the mode in a running build and check in the Browser Toolbox Console that
  `document.getAnimations().filter(a => 'transitionProperty' in a)` is non-empty in the
  first frames and every entry has a 120 ms `ease` effect and the same
  `startTime + effect.getTiming().delay` (the attribute timestamps are the prepare, up to the
  120 ms lead earlier, not the visible start); a chrome element that snaps
  has a `transition: ... !important` of higher specificity upstream or an unregistered
  custom property inside a gradient (see theming.md, "Mode flip fade"). With the native tab
  strip shown (`bento.chrome.hideNativeTabs` false) and enough tabs for the strip to overflow,
  check that `getComputedStyle(document.getElementById('tabbrowser-arrowscrollbox')).getPropertyValue('--toolbarbutton-icon-fill')`
  animates through the flip and that the arrow icons (`#scrollbutton-up` in the shadow root)
  follow it.
- Last updated before that: 2026-10-17
- Motion tokens (2026-10-17): the transitions and animations in
  `bento-shell-mount.css` and `bento-chrome-theme.css` read the Mux
  `--muxui-semantic-motion-*` tokens that `bento-chrome-tokens.css` carries, instead
  of the removed `--bento-duration-*` and `--bento-easing-*` tokens and literal
  times; `--drag-drop-transition-duration` (Firefox's customize-mode property, set
  in `bento-chrome-theme.css`) is the Mux reveal duration. `pnpm run lint:motion`
  checks both sheets for raw times and easings. After a build, in the Browser
  Toolbox Console
  `getComputedStyle(document.documentElement).getPropertyValue('--muxui-semantic-motion-reveal-transition-duration')`
  is `200ms` with the default tokens.
- Sidebar push (2026-10-17, hide added 2026-10-19, shell frame still and `show` added
  2026-10-22): Cmd+S collapse and expand no longer transition the host width, and hide
  mode's hide slides the same way (`:root[bento-sidebar-push='hide']`,
  `.bento-sidebar-hidden` lands when the slide ends; `'show'` is the expand out of the
  hidden state; no new Firefox surface). `applyChromeSidebarCollapsed` in the mount script
  slides the host and the in-flow children of `#browser` right of it as one strip
  with `transform` and `opacity` (`:root[bento-sidebar-push]`,
  `.bento-sidebar-push-page`, the `bento-sidebar-push-*` keyframes in this sheet),
  on the Mux reveal role's spring pair (400 ms, no overshoot; the hidden-sidebar
  edge-hover slide-over uses the same pair), and `#nav-bar::before` is used while it
  runs. The strip does not fade. Collapse and expand also keep the shell document still: the host
  `#bento-shell-host` (a XUL `vbox`) takes `overflow: clip`, the remote
  `<browser id="bento-shell-frame">` inside it gets an opposite `transform` animation on
  the host's timing (`bento-sidebar-push-frame-collapse` and `-frame-expand`), and a
  `#bento-shell-host::after` 1px line marks the visible right edge. Firefox surface
  depended on: a `transform` animation on a remote `<browser>` element running on the
  compositor, the `overflow: clip` of its XUL `vbox` parent clipping that remote
  content, and `::after` rendering on a XUL `vbox`; the
  children of `#browser` are laid out as flex items in document order with
  `#bento-shell-host` first (`browser-box.inc.xhtml`), the page group is found by
  computed style (`display`, `position`), not by id, and `#nav-bar`,
  `#nav-bar-customization-target`, `#PersonalToolbar` and the native
  Back/Forward/Reload ids keep their roles (all already used by the toolbar
  alignment code). No private Firefox member is added, so the firefox-compat
  registry has no new entry. Regression checks for future updates: in a build,
  collapse and expand with Cmd+S and check that the sidebar, page, toolbar
  controls and the toolbar's sidebar-coloured segment move together with no jump at
  either end, that the panels are aligned after each toggle, and that
  `document.documentElement.hasAttribute('bento-sidebar-push')` is false afterwards;
  in hide mode, check the same for hide and show (no jump of the page at the start of
  a hide, the divider entering with the strip on a show). For the remote-frame
  transform and clip: with side panels open, raise
  `--muxui-semantic-motion-reveal-transition-spring-duration` on the chrome root (30 s),
  collapse, and in the Browser Toolbox Console check that `document.getAnimations()`
  lists the host's and `#bento-shell-frame`'s slide, both with `isRunningOnCompositor`
  true, that their `getComputedStyle(...).transform` translations sum to 0 at several
  `currentTime` values, that the sidebar's pixels (screenshot) do not move while its
  right edge does, that the content right of the edge is clipped and a 1px line in the
  sidebar divider colour sits at the edge (and is absent with no side panels); repeat for
  expand, and confirm hide and show have no frame animation, clip or line. If the remote
  frame ignores the transform or the clip (content drawn outside the host, or moving with
  the host), the counter-translation fails and the sidebar shows the host's slide only;
  after a Firefox bump,
  re-read `browser-box.inc.xhtml` for added in-flow children of `#browser` and for
  any `::before` or `::after` rule on `#nav-bar`. Stacking (2026-10-24, issue #85): the
  host is `z-index: 5` for the slide and `#bento-strip-container` is `z-index: 6`, so the
  main frame's and panel frames' drop shadow keeps painting over the host's area; with
  side panels and with none, check in recorded frames of a collapse, expand, hide and show
  that the shadow beside the card keeps the same width and darkness as the settled
  state (about 40 px, not cut to the gutter and not snapping at the end).
- Fluid sidebar push (2026-10-25): with no side panels (`bento-no-side-panels`), Cmd+S
  collapse and expand resize the main container with the host's edge every frame instead of
  sliding a finished layout (`:root[bento-sidebar-push-fluid]`, latched by
  `startSidebarPush`; windows with side panels, hide and show keep the transform slide above).
  Firefox surface depended on: a registered, non-inherited `<number>` custom property
  (`@property --bento-sidebar-push-progress`) animated by a CSS animation on
  `#bento-shell-host`, `#bento-shell-frame`, `#PersonalToolbar`, the native
  Back/Forward/Reload ids, `#bento-panel-nav` and the generated `#nav-bar::before`, read by
  `transform`, `margin-right` and `margin-inline-start` declarations on the same element
  (main thread, so layout and every moving part are sampled in one restyle; no compositor
  animation); `round()` in `calc()` for the whole-pixel edge; the flex layout of `#browser`
  (`#bento-shell-host`, the splitter, `#bento-strip-container`) re-laying out the
  container when the host's negative right margin changes, and the remote `<browser>` in
  the main panel receiving a resize every frame; `animationend` firing on the host for an
  animation that animates only a custom property (it ends the push through `afterMotion`).
  No private Firefox member is added, so the firefox-compat registry has no new entry.
  Regression checks for future updates: with no side panels, in the Browser Toolbox Console
  during a collapse and an expand (raise the spring duration token to see it slowly),
  `#bento-shell-host`'s right edge and `#bento-strip-container`'s left edge from
  `getBoundingClientRect()` are equal on every frame and the strip's right edge is the window's;
  the content window's `innerWidth` changes every frame; `document.getAnimations()` lists
  only `bento-sidebar-push-progress` animations for the push, with one `startTime` and
  `isRunningOnCompositor` false; the last animated frame equals the settled layout; with a
  side panel open the same toggle still lists the transform animations; the same with the
  sidebar's inline width set to a fractional value (`host.style.width = '300.25px'`): the
  first frame equals the pre-push layout and the last the settled one. After a Firefox bump,
  confirm registered custom property animations still run and fire `animationend`
  (`getComputedStyle($0).getPropertyValue('--bento-sidebar-push-progress')` mid-push).
- Rail colour (2026-10-22): the collapsed rail takes the toolbar's main colour (the shell's
  rail look; chrome's `:root[bento-sidebar-rail]`, set by `applyChromeSidebarCollapsed`),
  with no right edge line, and the colour fades with a collapse or expand. Firefox surface
  depended on: a registered, non-inherited `<color>` custom property
  (`@property --bento-toolbar-left-bg`) transitioning on `#navigator-toolbox`,
  `#TabsToolbar` and `#nav-bar` and read by their gradients, `inherit` of it by the
  generated `#nav-bar::before` (the band), `background-color` and opacity animation on the
  `#bento-shell-host` XUL `vbox` and its `::after`, and the layered
  `bento.chrome-theme` `#bento-shell-host { background-color: ... !important }` rule in
  this sheet following the one in `bento-chrome-theme.css`. The push's `transition` on
  `#navigator-toolbox`, `#TabsToolbar` and `#nav-bar` replaces whatever transition list
  Firefox gives them for the 400 ms (an extension theme's `transition:
var(--ext-theme-background-transition)` on `#nav-bar` only matters if a theme changes
  during a push, and the `.browser-titlebar` inactive-window opacity fade on `#nav-bar`
  only if the window loses or gains focus during one), so it skips `#navigator-toolbox[fullscreenShouldAnimate]`: upstream's
  `transition: 0.8s margin-top ease-out` on that attribute (`browser-shared.css`, set by
  `browser-fullScreenAndPointerLock.js`) is the fullscreen reveal, and replacing it
  cancelled the animation and snapped the toolbox. That attribute selector is the one new
  upstream dependency, recorded in the firefox-compat registry (engine-only entry). No
  private Firefox member is added. Regression checks for future
  updates: with side panels open, collapse and expand with Cmd+S (and raise the spring
  duration token as above) and check that the toolbar segment left of the split, the
  host's background, the divider line and the host's edge line all reach the main colour
  or the sidebar colour together, with no snap at the settle; that the window controls
  and the rail are one surface in the rail; with no side panels, that nothing changes
  colour; that hide, show and a theme change switch at once; and that the toolbox's
  fullscreen transition survives a push (enter fullscreen, press Cmd+S while the toolbox
  slides: its `margin-top` animation keeps running to the end). After a Firefox bump,
  confirm `@property` transitions still animate on these toolbar elements (check
  `getComputedStyle($0).getPropertyValue('--bento-toolbar-left-bg')` mid-push), and
  re-read any new `transition` or background rule on `#navigator-toolbox`, `#nav-bar` or
  `#TabsToolbar` in the Firefox toolbar stylesheets.
- Firefox 158.0 review (2026-10-14): `Loader::LoadStyleLink`,
  `LinkStyle::GetSheetForBindings` and `AppWindow::OnChromeLoaded` still exist;
  `Loader.cpp` changed only the stylesheet MIME-type diagnostic (`MimeNotCss`,
  now keyed by a final-URI same-origin flag) and the `mRecordErrors`
  initialization. Runtime on 158.0: the first window shows
  `__bentoSheetGate = { pending: 3, releasedBy: 'load', heldMs: 121 }` and the
  sheets load in the order tokens, theme, layout.
- Firefox 157.0.1 review (2026-10-12): the `jar.mn` line is carried by the 157
  rebase of `patches/chrome-layout/01-bento-shell-mount.patch` (it was added
  through the patch stack worktree, not by editing patch text; the hunk moved by
  one line). The branches the gate relies on are unchanged between 154.0 and
  157.0.1: `Loader::LoadStyleLink` still inserts a sheet that is already complete
  in the shared cache synchronously (only inline-sheet parsing changed), and
  `LinkStyle::GetSheetForBindings` and `AppWindow::OnChromeLoaded` exist.
  Runtime on 157.0.1: `document.styleSheets` ends with the tokens, theme, and
  `bento-shell-mount.css` sheets in that order. The first window shows
  `__bentoSheetGate = { pending: 3, releasedBy: 'load', heldMs: 192 }`. Windows
  opened later show `undefined`, with one exception: the first extra window
  opened right after a GC and cycle-collection pass (the `windows-cycle`
  harness) was gated for 9 ms and released by `'load'`, which the technical
  companion allows; treat `releasedBy: 'load'` in a second window as healthy
  and `'timeout'` or `null` as the failures.
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.css`
  - `src/browser/base/content/bento-shell-mount.js` (`injectChromeStyles`,
    `gateFirstPaintOnSheets`)
  - `patches/chrome-layout/01-bento-shell-mount.patch` (one `browser/base/jar.mn`
    line: `content/browser/bento-shell-mount.css (content/bento-shell-mount.css)`)
  - `scripts/mount-sheet-gate.test.mjs`, `scripts/check-chrome-resize-guard.mjs`,
    `scripts/check-import-output.mjs`, `scripts/sync-builtin-addon-symlinks.sh`
- Bento functionality: the chrome layout rules (panel strip, splitters,
  navigator, overlays, startup veil, fullscreen overrides; about 2,500 lines and
  100 kB) are a static chrome stylesheet instead of a template literal in the
  mount script. `injectChromeStyles()` appends one `<link rel="stylesheet">` to
  the window root at the point where the former inline `<style>` was appended, so
  the rules, their order, and their place in the cascade are unchanged. Because
  Gecko does not hold initial layout for script-inserted links, a paint gate
  keeps the chrome root invisible while the tokens, theme, or layout link has no
  complete sheet yet (see below). The mount script lost 114 kB (866,038 to
  751,825 bytes). The link is a document sheet, so the sheet is parsed once per
  process and cloned from the shared sheet cache in later windows, as the inline
  sheet was, and DevTools lists it.
- Vanilla Firefox surface touched or depended on: `browser.jar` content
  registration through `browser/base/jar.mn`; the `chrome://browser/content/`
  package; the CSS loader's handling of a script-inserted stylesheet link in a
  chrome document (`layout/style/Loader.cpp`: the sheet is inserted by document
  order of its owner node, so a link keeps the place the `<style>` held; the
  load joins the document load group and blocks the load event, and the link's
  `load` or `error` event is itself load-blocking; a sheet already complete in
  the shared sheet cache is inserted synchronously); `LinkStyle.sheet`, which
  is null until the sheet is complete (`LinkStyle::GetSheetForBindings`); and the
  startup behavior the gate compensates for: `PrototypeDocumentContentSink`
  counts only parser-created links and `<?xml-stylesheet?>` instructions as
  pending sheets before initial layout, `PresShell` paint suppression ends after
  `nglayout.initialpaint.delay` (5 ms), and `AppWindow` shows a normal window only
  after its document finishes loading (`xpfe/appshell/AppWindow.cpp`) while the
  early blank window (`browser.startup.blankWindow`,
  `BrowserGlue._earlyBlankFirstPaint`, `BrowserContentHandler.replaceStartupWindow`)
  is visible before `browser.xhtml` loads. No private Firefox member is used, so
  the firefox-compat registry has no entry for it.
- What holds back first paint, by startup path:
  - Normal first window: the window is hidden until the document load event; the
    links and their load events block it, so the gate is released before the
    window is shown and adds no delay.
  - Early blank window (Windows by default; Linux in Nightly or with the pref
    on; needs a persisted window size and the default theme): the window is
    already visible, script-inserted links do not hold back initial layout, and
    paint is unsuppressed after 5 ms. The gate hides the root until every
    pending link has fired `load` or `error` (2 s timeout), so the tokens,
    theme, and layout sheets are all present at first paint. This also covers
    the tokens and theme links, which had the same exposure before.
  - Later windows: all three sheets come from the shared cache and are complete
    when inserted, so the gate does not engage.
- Why this cannot stay extension-only: the rules style Firefox's own chrome
  elements (`#browser`, `#tabbrowser-tabpanels`, `.browserContainer`,
  `:root[inDOMFullscreen]`), and Bento has no extension-served stylesheet path
  into the browser window. It follows the jar.mn route of `bento-chrome-theme.css`.
- Firefox update risk: low. The jar.mn line sits in the hunk that already adds
  the other Bento chrome files. Upstream would have to change how chrome
  documents order, block on, or cache script-inserted stylesheet links to affect
  it. The gate hides the root with an inline `visibility` declaration; Firefox
  chrome and the mount write no other inline `visibility` on the root.
- Regression checks for future updates: `pnpm run firefox:patches:check`;
  `node --test scripts/mount-sheet-gate.test.mjs`; `pnpm run import` then
  `node scripts/check-import-output.mjs` (fails when any
  `src/browser/base/content` file is missing from the engine or from
  `browser/base/jar.mn`); after a build,
  `chrome/browser/content/browser/bento-shell-mount.css` exists in the app
  resources. In a running build, in the Browser Toolbox Console,
  `[...document.styleSheets].map((s) => s.href)` lists the tokens, theme, and
  layout sheets in that order ahead of any `bento-chrome-themes/` sheet, the
  Style Editor lists `bento-shell-mount.css`, and `window.__bentoSheetGate` is
  `undefined` or has `releasedBy` set to `'load'` (never `'timeout'`, never
  null after startup). Cold-start the first window and open a second one:
  styled at first paint, and the second window's `__bentoSheetGate` is
  `undefined` (never hidden). Blank-window cold start: on Windows with a
  persisted window size and the default theme, and on Linux with
  `browser.startup.blankWindow` set to true, record the launch and check the
  first frames after the blank window navigates to the browser: no frame with
  unstyled chrome or startup veil, and the root is shown again (`releasedBy`
  `'load'`). After a Firefox bump also re-read `Loader::LoadStyleLink`,
  `LinkStyle::GetSheetForBindings`, `PrototypeDocumentContentSink::CloseElement`,
  and `AppWindow::OnChromeLoaded`, and run `git apply --check` on the jar.mn
  hunk against the new `browser/base/jar.mn`.
- Rollback or migration notes: restoring the sheet as a template literal inside
  `injectChromeStyles()` and dropping the jar.mn line returns to the inline
  `<style>`; the gate then has nothing to wait for on the layout link, and its
  call can stay for the tokens and theme links.

### Native Preferences Layout

- Status: Active
- Last updated: 2026-11-18
- Settings search fields (2026-11-18, 160.0): the token block and the
  `#searchInput` rule set `--input-text-background-color`,
  `--input-text-border-color` and `--input-text-border-radius`, which Firefox
  160's `moz-input-text.css` and `moz-input-search.css` do not read. The Settings
  search field and the Site Data dialog's search field therefore showed Firefox's
  `light-dark(#ffffff, #42414d)` fill and 8px radius: white in light mode and
  `#42414d` in dark (runtime). The patch now sets `--input-background-color`,
  `--input-background-color-disabled`, `--input-border-color-disabled`,
  `--input-border-radius` and `--input-search-border-radius` instead. After the
  change, both fields compute `--neutral-10`, `--neutral-24` and `--radius-s` (6px).
  Plain `html:input` fields were unchanged, because they take
  `--background-color-box` and an 8px radius from `common-shared.css`. Same
  contract as the History sidebar field under Chrome Theme Sheets.
- Settings subdialogs (2026-11-14, found on 160.0 and 159.0.1): in Connection
  Settings, Delete browsing data and every other `gSubDialog` dialog, radios,
  checkboxes, text fields, the select and the Cancel/OK buttons had no border or
  fill. The dialog document loads `preferences.css` (SubDialog injects it, or the
  dialog links it), so this patch's token block points Firefox tokens such as
  `--border-color` and `--button-background-color` at Bento aliases, but the
  dialog document had neither `bento-chrome-tokens.css` nor the root attributes
  it needs, so those tokens computed empty (runtime: `--border-color`,
  `--input-border-color`, `--neutral-20` empty in the dialog, non-empty on the
  page). Fix in this patch: `gSubDialog`'s `dialogOptions.styleSheets` lists
  `bento-chrome-tokens.css` (SubDialog appends it after links the dialog
  already has, so it can follow `preferences.css`; the tokens resolve either
  way because they are custom properties read at computed-value time),
  `preferences.js` copies the page root's `data-bento-theme` and
  `data-color-mode` onto each `.dialogFrame` document root on
  `DOMFrameContentLoaded` (the event SubDialog injects its sheets on) and on
  every mode change, and the `color-scheme` rule matches `:root` instead of
  `#preferences-root`. The Delete button's pink fill was Firefox's
  `--button-background-color-destructive`, which `sanitizeDialog_v2.css` maps
  the primary button onto; the token block now maps the destructive background,
  hover, active and text tokens to `--muxui-semantic-action-danger-background`
  (`-hover`, `-pressed`) and `--muxui-semantic-color-error-60-fg`, each with
  Firefox's own destructive value as the `var()` fallback, so a document that
  still lacks the Bento tokens keeps Firefox's red. A mode change with a dialog
  open switches the dialog content without the page's fade. A dialog in the
  browser window that links `preferences.css` itself (Clear recent history,
  `Sanitizer.showUI` through `gDialogBox`) is bridged by the mount script
  instead: see Chrome Panel Shell Mount, "Preference dialogs in the browser
  window".
- Firefox 160.0 review (2026-11-14): upstream moved `html|dialog` and
  `.dialogBox` onto new `--dialog-background-color`, `--dialog-border-color`,
  `--dialog-border-radius`, `--dialog-box-shadow` and `--dialog-padding` tokens
  (popup colours and radius by default), deleted its dark-mode
  `--background-color-canvas: #42414d` dialog rule that this patch recoloured,
  and dropped the `:root[dialogroot]` dark canvas rule from `common-shared.css`.
  The rebase conflict in `preferences.css` keeps the upstream scrollbar-inset lines
  and re-adds Bento's dark dialog canvas (`--neutral-12`) as its own block. The
  patch's token block now also maps the five dialog tokens to the 159 values
  (`--background-color-box`, transparent border, `--border-radius-medium`,
  `--popup-box-shadow`, `--space-xlarge`), so dialogs keep the Bento box surface
  instead of Firefox's popup colour. Subdialog documents no longer get Firefox's
  gray-80 dark canvas from `:root[dialogroot]`; they now show Bento's
  `--background-color-canvas`. Check a Settings subdialog (for example
  Connection Settings) and an in-page `<dialog>` in light and dark mode by hand.
- Firefox 158.0 review (2026-10-14): the patch applies with offsets. Upstream
  deleted the legacy Home pane (`#homepageGroup` and `#homeContentsGroup` rules in
  `preferences.css`, `home.js`, `home.inc.xhtml`) and changed the
  `#blockAiGroup` and `#aiBlockedMessage` rules; neither is in this patch's
  hunks. Runtime on 158.0 (`about:preferences` in a panel): the root carries
  `data-bento-theme="default"` and a `data-color-mode` equal to the host window's
  (`light`), `color-scheme` is `light`, and `--background-color-box`,
  `--border-radius-circle`, `--space-large` and `--neutral-5` are all non-empty.
  The wide-window centering, narrow-window clipping, dark mode and window-move
  checks below were not repeated headless.
- Firefox 157.0.1 review (2026-10-12): patch applies with offsets only. Settings
  layout is centered as on 154. Known on 154 and 157: on `about:preferences` the
  Firefox design tokens `--background-color-box`, `--border-radius-circle` and
  `--space-large` computed empty and cards rendered flat. Cause: the page links
  `bento-chrome-tokens.css`, which declares the legacy aliases (`--neutral-*`,
  `--radius-*`, `--space-2xs`) only for elements with `data-bento-theme` or
  `data-color-mode`, and the preferences root carried neither, so every token
  this patch maps onto an alias, and the sheet's own `:root` `--space-large`
  family, was invalid. Fixed in this patch: the root has
  `data-bento-theme="default"`, `preferences.js` copies the hosting window's
  `data-color-mode`, and `preferences.css` sets `color-scheme` from it.
- Files or patches:
  - `engine/browser/components/preferences/preferences.xhtml`
  - `engine/browser/components/preferences/preferences.js`
  - `engine/browser/themes/shared/preferences/preferences.css`
  - `src/browser/base/content/bento-chrome-tokens.css`
  - `src/browser/base/content/bento-shell-mount.js` (`applyChromeColorMode`)
  - depends on `toolkit/modules/SubDialog.sys.mjs` (`dialogOptions.styleSheets`,
    `DOMFrameContentLoaded`) and the `.dialogFrame` template in
    `preferences.xhtml`
- Bento functionality: centers Firefox's native `about:preferences` content pane
  and category navigation as one unit in the available browser content area, so
  the settings controls do not sit flush against the side nav on wide windows.
  The native preferences page also loads Bento's generated Mux UI token sheet
  and maps Firefox in-content semantic variables for surfaces, text, borders,
  buttons, fields, panels, and focus rings onto Mux UI/Bento tokens while
  rendering preferences cards and box groups as borderless neutral-5 tiles. The
  document root carries `data-bento-theme="default"` and a `data-color-mode`
  that `preferences.js` copies from the root of the window hosting the page,
  because the token sheet's Mux tokens and mode blocks apply only to elements with
  those attributes; `color-scheme` follows the same attribute so Firefox's
  `light-dark()` tokens agree. Settings subdialogs load `preferences.css` too:
  `gSubDialog` injects the token sheet into them and `preferences.js` copies
  both root attributes onto each dialog root when it loads and on every mode
  change. The mount script's `applyChromeColorMode`
  announces each change on the `bento-ui-color-mode` observer topic, and the
  page looks its host window up again each time (`topChromeWindow`), because a
  Settings tab moved to another window keeps its document. A move into a window
  whose mode already differs announces nothing, so the page also re-reads on
  `visibilitychange` (when visible) and window `focus`. A change after the first copy also
  fades the page's own colours (2026-10-25): `preferences.js` adopts a small stylesheet into
  the document, sets `data-bento-mode-fade` on the root while the colours change and removes
  it after the root's computed `transition-duration` (a timer, not frames, so a page that is hidden
  during the fade still loses the attribute); moz-* shadow DOM is out of reach. The page follows the
  `bento-ui-color-mode` notification, which the window announces at the flip's deadline, so the page
  starts its fade with the other documents (its re-read on `focus` or `visibilitychange` reads the
  window's attribute, which changes at the prepare, up to the lead earlier). Under
  reduced motion or in a hidden page the change does not fade and ends a running fade (the same
  gate as the window and the shell). The addition is one block of about 28 lines in the same
  hunk (the hunk is 68 added lines in all), checked with `git apply --check`
  against a synthetic file and `pnpm run firefox:patches:test`; it has not run in a real
  build (no engine here), so the first build after the merge must check it.
- Vanilla Firefox surface touched or depended on: the native preferences XHTML
  layout and in-content theme cascade, including `#categories`,
  `.main-content`, `.pane-container`, `chrome://global/skin/in-content/common.css`,
  the generated `chrome://browser/content/bento-chrome-tokens.css`, and
  `window.browsingContext.topChromeWindow` (read by `preferences.js` to mirror the
  window's color mode, as `main.js` and `sync.js` already do).
- Why this cannot stay extension-only: `about:preferences` is a privileged
  built-in Firefox page; extension CSS cannot reliably restyle its chrome-loaded
  layout or define its in-content semantic theme variables.
- Firefox update risk: upstream preferences markup, XUL box alignment behavior,
  settings redesign layout changes, in-content variable names, or preferences
  widget token dependencies can reintroduce left alignment, alter the content
  pane width, or disconnect preferences controls from Bento's Mux UI palette.
- Regression checks for future updates: in light and dark, read the computed
  `background-color` and `border-radius` of the shadow `#input` of
  `#searchInput` on `about:preferences`, and of `#searchBox` in the Site Data
  dialog (`gSubDialog.open('chrome://browser/content/preferences/dialogs/siteDataSettings.xhtml')`).
  They must equal `--muxui-semantic-color-neutral-10` and
  `--muxui-reference-dimension-radius-s`, not `#ffffff`/`#42414d`, and
  the `var(--input-*)` names in the new `moz-input-text.css` and
  `moz-input-search.css` must still be the ones this patch sets. Open Clear recent history from the
  browser window (`Sanitizer.showUI(window)`) in light and dark mode and flip the
  mode with it open: its root carries `data-bento-theme="default"` and the
  window's `data-color-mode`, `bento-chrome-tokens.css` precedes
  `preferences.css` in its sheets, and its controls and Delete button match the
  Settings copy. On `about:preferences` read the computed
  `--background-color-box`, `--border-radius-circle`, `--space-large` and
  `--neutral-default-5` on the root (all must be non-empty; `--neutral-default-5` is
  declared only under `[data-bento-theme='default']`), confirm
  `data-color-mode` follows the sidebar color mode control in both directions
  (the page's own `prefers-color-scheme` does not), also after moving the
  Settings tab to a new window (`gBrowser.replaceTabWithWindow`) and closing the
  first one, after moving it into a window whose mode differs from the one it
  left (with no toggle afterwards it must adopt the destination's mode), that
  flipping the mode with the page open fades its colours (its root carries
  `data-bento-mode-fade` for the duration of the `state` transition, then loses it, and
  the first load in dark mode does not fade), and that
  a card has a fill and a radius. Open `about:preferences` in a wide
  Bento window and confirm the search field and settings pane are centered in
  the area beside the category nav; narrow the window and confirm the pane still
  fits without horizontal clipping, category navigation works, and the main
  preferences area still scrolls. Check light and dark appearances for the
  neutral-10 page background, borderless neutral-5 cards/tiles without box
  shadows, search field, switches, buttons, selected category, links, dialogs,
  warning/info boxes, and QR/AI promo surfaces; confirm forced colors still
  follows Firefox/system colors. Open Connection Settings and Delete browsing
  data in light and dark mode: the dialog root carries the page's
  `data-bento-theme` and `data-color-mode`, `--border-color` and `--neutral-default-20`
  are non-empty in the dialog document, radios, checkboxes, fields, the select
  and Cancel show borders or fills, the Delete button uses the Bento danger
  fill, and flipping the mode with a dialog open updates the dialog.
- Rollback or migration notes: remove the `pack="center"` XHTML override and
  the `.main-content` width bound if upstream Firefox adopts a centered
  preferences layout. Remove the `bento-chrome-tokens.css` link and preferences
  semantic-token bridge if this customization conflicts with a future redesign
  or Firefox exposes a supported shared theme-token hook for in-content pages.

### Native Bento Preferences (removed)

- Status: Removed (2026-10-22)
- Last updated: 2026-10-22
- Files or patches: none remain. Removed with the Settings palette work:
  `patches/core-ui/15-bento-native-preferences.patch` (the Bento category and
  panes of `about:preferences` and `about:settings`, their config module,
  custom elements, protocol copies, Fluent file, stylesheet, mochitests, and the
  `moz-select` and `test_moz_select_panel.html` edits),
  `extensions/_shared/native-preferences-contract.json` with its generated
  copies, and `extensions/bento-tools/experiments/bento-native-preferences/**`.
  Kept: `patches/core-ui/12-center-native-preferences.patch` (entry above). The
  parent-process document registry that survived this removal was itself removed
  later the same day (see the Shell Bus Relay entry); bento-tools numbers its own
  run for durable-operation ownership.
- Bento functionality: none; Bento's settings live in the Settings palette
  (entry above). `bento-tools` keeps `bento.nativeOperations.v1`, the durable
  operation records the palette still uses. The `BentoOpenMergePalette` window
  listener of the mount script was removed with the pane's Merge button.
- Vanilla Firefox surface no longer touched: config-backed preferences panes
  (`Preferences.mjs`, `AsyncSetting`, `SettingGroupManager`, `CONFIG_PANES`,
  `gotoPref`), `moz-select`, `moz-slider`, `moz-input-number`, `moz-button`,
  `moz-input-search`, `moz-box-group`, `moz-box-item`, preferences jar and
  locales, and `extension.windowManager.getWrapper`. The 21 registry members for
  them were removed from `scripts/firefox-compat-registry.mjs`. Still used:
  `CanonicalBrowsingContext.topChromeWindow` (patch 12 and the shell bus relay)
  and `FINAL_TARGET_FILES.actors`.
- Why this exists: the Settings palette replaced the pane, and the pane's
  observer bridge and the rollback builds that guarded its removal were retired
  together.
- Firefox update risk: none from the pane.
- Regression checks for future updates: patch replay passes with the pane patch
  absent; `about:preferences` shows no Bento category; the Browser Console shows
  no `[bento-compat] missing` line and no error from
  `resource:///actors/BentoShellBusParent.sys.mjs`; the Settings palette
  opens and applies a change in a regular and a private window.
- Rollback or migration notes: the rollback builds (`rollback/legacy-source`,
  `scripts/build-rollback-variant.mjs`) were removed with the pane. Restoring the
  pane means restoring the patch from version control and the experiment with it.

### Dead Chrome Paths, Selectors, Prefs, And Experiment Method (removed)

- Status: Removed (2026-11-15)
- Last updated: 2026-11-15
- Files or patches: `src/browser/base/content/bento-shell-mount.js`,
  `bento-shell-mount.css`, `bento-chrome-theme.css`, `prefs/bento.js`,
  `extensions/bento-tools/experiments/bento-privacy/{api.js,schema.json}`,
  `extensions/bento-tools/manifest.json` (0.1.16 to 0.1.17). No patch changed.
- Bento functionality: none changed. Removed from the mount script: the
  `BENTO_COLOR_MODE:` and `BENTO_THEME:` title receivers (colour mode arrives
  through the `bento-ui-color-mode-set` event and the `BENTO_PANELS` payload,
  the workspace theme through the payload's `themeId`), the
  `BENTO_SIDEBAR_ADDRESS_SUBMIT:` receiver (no shell sender), the unused
  `bento-mode-presentation-phase` window event (the presenter's `onPhase` seam
  stays), `toggleMergePalette`, a shadowed duplicate `getBrowserCurrentSpec`,
  the DevTools pair lookups with no caller, `getPanelElementsForLayoutGroup`,
  the write-only `data-bento-panel-layout-status` attribute, and the reads of
  `data-bento-nav-leaving`, which nothing writes. The tokens, theme and layout
  links now share one `appendChromeStylesheet(href)` helper (same order, same
  returned links for the first-paint sheet gate), and the two context menu
  installers share one `findSourcePanel`. Removed selectors that match nothing
  in Firefox 160: `#appcontent` (the element no longer exists; `#browser`
  still carries the split gradient and neutral-5), `#urlbar-background` (Firefox
  creates `div.urlbar-background`, whose focused rule stays), and
  `.bento-panel-nav__icon--leaving` (the `--entering` rule stays). Removed prefs
  that no Firefox 160 or Bento code reads: `extensions.pocket.enabled`,
  `browser.contentblocking.report.vpn.enabled`,
  `browser.contentblocking.report.proxy.enabled`,
  `toolkit.telemetry.coverage.opt-out`, `toolkit.coverage.opt-out` and
  `toolkit.coverage.endpoint.base` (Firefox 160 has no coverage ping),
  `datareporting.sessions.current.clean`,
  `network.allow-experiments`, `bento.workspace.default`,
  `bento.panels.minWidth`, `bento.tabs.sleep.afterMinutes`, and
  `bento.commandPalette.enabled`. Removed `bentoPrivacy.clearPrefs`, which had no
  caller; `getPrefs` and `setPrefs` keep the same allowlist.
- Vanilla Firefox surface no longer touched: the `#appcontent` and
  `#urlbar-background` ids, and the default-pref entries above.
- Why this cannot stay extension-only: not applicable; this is a removal.
- Firefox update risk: none added. A future Firefox that brings back an
  `#appcontent` wrapper behind the panel strip would paint its own background
  there, so the panel-strip and titlebar fallback checks below cover it.
- Regression checks for future updates: in light and dark, with and without
  panels and with the sidebar address bar on, the window behind the panel
  strip and the titlebar fallback pixels match the toolbar split (no
  neutral-5 strip); the focused URL bar background still uses the focus field
  colour; the panel navigator adds icons with the enter fade and removes them
  without a stale button; switching workspace themes and colour modes still
  updates chrome; "Open in new panel" and "Inspect in Panel" still appear on a
  link or page context menu inside a panel; the Browser Console shows no
  `[bento-compat] missing` line and no `bentoPrivacy` schema error at startup.
- Rollback or migration notes: restore from version control. Built-in add-on
  metadata is cached by version, so the bento-tools version bump is what drops
  the cached `clearPrefs` schema entry from existing profiles. Profiles keep any
  user value they had set for a removed pref; Firefox ignores it.

### Hidden Native Tabs And Titlebar Controls

- Status: Active
- Last updated: 2026-11-11
- Firefox 159.0.1 repair (2026-11-11): preserve the verified 158 Add-ons
  Cmd/Ctrl+Shift+A binding. The localized `addons-shortcut` key and existing
  Add-ons menus remain linked through `key_openAddons`. Omit the new native
  tab-search command, dispatch, key and History menu entry, which target Bento's
  hidden native URL bar. Sidebar Search tabs remains extension-owned.
- Firefox 158.0 review (2026-10-14): `TabBarVisibility.update()` now also treats a
  window with the `mini-window` root attribute as a single-tab window; the patch's
  condition is unchanged and the attribute is never set while
  `browser.mini-window.enabled` is false. Runtime on 158.0: `#TabsToolbar` computes
  `visibility: collapse` with a 1 by 0 px box, `bento.chrome.hideNativeTabs` is
  true, and `browser.nova.enabled` and `sidebar.revamp` read false. Window
  controls, dragging and fullscreen were not checked headless.
- Firefox 157.0.1 review (2026-10-12): `TabBarVisibility` moved to
  `browser/components/tabbrowser/content/tab-bar-visibility.js`; the patch
  retargets there with the same condition. Verified the native tab strip stays
  hidden.
- Files or patches:
  - `patches/core-ui/02-hide-native-tabs.patch`
  - `patches/core-ui/22-preserve-addons-shortcut.patch`
  - `browser/base/content/browser-sets.inc.xhtml`
  - `browser/base/content/browser-sets.js`
  - `browser/base/content/browser-menubar.inc.xhtml`
  - `browser/locales/en-US/browser/browserSets.ftl`
  - `browser/components/tabbrowser/content/tab-bar-visibility.js`
  - `browser/components/preferences/config/tabs-browsing.mjs`
  - `browser/components/preferences/tests/browser_appearance_pane.js`
  - `browser/base/content/navigator-toolbox.inc.xhtml`
  - `browser/base/content/titlebar-items.inc.xhtml`
  - `browser/themes/shared/browser-shared.css`
  - `prefs/bento.js`
- Bento functionality: hides Firefox's native horizontal tab strip while keeping
  the operating system's native window controls visible in the top chrome. The
  visible tab UI remains owned by `bento-shell`. Firefox's Browser layout group
  and native sidebar toggle are hidden from Settings and Settings search. While
  Bento's sidebar address bar is active, the native revamp launcher rail and its
  generic toolbar toggle also stay hidden even if Firefox restores a visible
  launcher from profile state; explicit native sidebar panels remain supported.
- Vanilla Firefox surface touched or depended on: `TabBarVisibility.update()`,
  `#navigator-toolbox[tabs-hidden]`, `#nav-bar.browser-titlebar`, the nav-bar
  titlebar spacer/buttonbox copy, the native titlebar commands in
  `titlebar-items.inc.xhtml`, and the config-backed `browserLayout` preferences
  group, plus `#sidebar-container`, `#sidebar-launcher-splitter`, `#sidebar-button`,
  and `#wrapper-sidebar-button`.
- Why this cannot stay extension-only: only Firefox chrome can collapse
  `#TabsToolbar`, mark the toolbox `tabs-hidden`, and promote the nav bar into
  Firefox's native titlebar/window-control state before the shell extension
  renders. The native localized key/command/menu bindings must also be repaired
  before startup; an extension cannot restore their localized accelerator contract.
- Firefox update risk: upstream changes to `TabBarVisibility.update()`,
  titlebar-control markup, titlebar CSS, nav-bar drag-region behavior, or the
  Tabs and browsing group id can re-expose native tab/sidebar choices, re-expose
  the native tab strip, hide the native window controls, or make toolbar
  controls draggable/clickable in the wrong places.
- Regression checks for future updates: verify Cmd/Ctrl+Shift+A opens
  `about:addons`, Add-ons menus display that accelerator, and no native tab-search
  command/key/History entry is exposed; keep sidebar Search tabs working. Verify native window controls are
  visible and clickable, Firefox's native horizontal tab strip stays hidden,
  `sidebar.verticalTabs` remains false and no native Firefox vertical-tabs/sidebar
  launcher UI or generic sidebar toolbar button appears after persisted profile
  state is restored, explicit native sidebar panels still open without the
  launcher rail, the Browser layout group does not appear in Tabs and browsing
  or Settings search, popup windows keep Firefox's existing single-tab popup
  behavior, fullscreen/maximized/restored states swap native controls correctly,
  empty titlebar/nav-bar space drags the window, and URL bar or toolbar button
  interaction does not drag the window.
- Rollback or migration notes: removing the shortcut compatibility patch restores
  upstream's hidden-URL-bar failure; retain it until a supported native tab-search
  surface is explicitly chosen. For one profile, set
  `bento.chrome.hideNativeTabs` to `false` and relaunch. For source rollback,
  remove the default pref from `prefs/bento.js`, revert the Bento-specific
  `TabBarVisibility.update()` condition in the existing patch-stack commit, then
  export, check, import, and build. If restoring the old hidden-tab behavior
  instead of removing native-tab hiding entirely, restore the old
  `#TabsToolbar { visibility: collapse !important; }` rule in
  `patches/core-ui/02-hide-native-tabs.patch` and revalidate native controls.

### First-Run Browser Profile Import

- Status: Active
- Last updated: 2026-11-10
- Firefox 158.0 review (2026-10-14): `FirefoxProfileMigrator.key` now returns
  `AppConstants.MOZ_APP_NAME`, its display-name string is
  `migration-wizard-migrator-display-name-self`, and `MigrationUtils` keys
  `APP_DESC_TO_KEY` and the default-browser fallback by `MOZ_APP_BASENAME` and
  `MOZ_APP_NAME`. For Bento, `MOZ_APP_NAME` is `bento`, which would have made the
  migrator list Bento itself and miss Mozilla Firefox. core-ui/09 therefore keeps
  `key` at `"firefox"` and the display name at the `-firefox` string ("Firefox")
  when `MOZ_APP_NAME` is `bento`, restores the `Firefox` and `Nightly` entries of
  `APP_DESC_TO_KEY` and the `startsWith("Firefox")` fallback, and adds back the
  `-firefox` string in `migrationWizard.ftl` next to upstream's `-self` string.
  Two more keys changed in 158 and must agree with `nsAppRunner.cpp`, which still
  requests the literal `firefox-selectable-profile` when a selectable profile is
  reset (`--reset-profile --migration`, `SelectProfile` migration branch):
  `FirefoxSelectableProfileMigrator.key` and `FIREFOX_REFRESH_MIGRATOR_KEYS` (the
  set that picks the `fxrefresh` telemetry entrypoint) are built from
  `MOZ_APP_NAME` upstream. For Bento that registered `bento-selectable-profile`,
  so `MigrationUtils.asyncStartupMigration` threw "asked to open auto-migrate from
  a non-existent source" after the replacement profile existed and no data
  migrated. core-ui/09 therefore keeps the firefox keys there too: the
  selectable-profile migrator is `firefox-selectable-profile` and the refresh set
  is `firefox` plus `firefox-selectable-profile`, the 157 values. The C++ stays
  untouched. The plain-profile reset branch of `nsAppRunner.cpp` requests
  `MOZ_APP_NAME` (`bento`), which no migrator registers; that mismatch predates
  158 (the 157.0.1 source has the same line and the Firefox migrator was already
  keyed `firefox`), it is left as it is, and its migrator would read Mozilla
  Firefox profiles rather than the old Bento profile. The refresh UI is gated
  the same way: `ResetProfile.resetSupported` requires
  `MigrationUtils.migratorExists(MOZ_APP_NAME)`, so Refresh Bento is unavailable,
  for selectable profiles too, until Bento has a migrator for its own profiles.
  Aliasing `bento` to the Firefox importer would pick the wrong source. Bento's first-run flow
  (`BENTO_RESTART_TO_MIGRATION`) passes no key. After a Firefox update re-read
  the `aKey = ...` lines in `nsAppRunner.cpp` (the compat registry entry
  `nsAppRunner selectable-profile reset key` fails if the literal changes) and
  confirm in a running build that `MigrationUtils.migratorExists` is true for the
  key the selectable-profile branch requests.
  Regression check: in the welcome flow's import step and in the startup wizard
  the Firefox source reads "Firefox", and the default-browser preselection still
  resolves to Firefox when Firefox is the system default. Runtime on 158.0
  (headless, fresh profile): `FirefoxProfileMigrator.key` is `firefox` and its
  display-name id is `migration-wizard-migrator-display-name-firefox`, which
  localizes to "Firefox" (the `-zen` string to "Zen Browser");
  `MigrationUtils.availableMigratorKeys` lists `firefox`, `zen` and
  `firefox-selectable-profile`; `getMigrator("firefox")` returned null because
  `FirefoxProfileMigrator` is startup-only (`isSourceAvailable()` is false outside
  a startup migration). Driving `MigrationUtils.asyncStartupMigration` with the
  key `nsAppRunner.cpp` requests (wizard window stubbed, source discovery faked,
  no profile read) resolves `FirefoxSelectableProfileMigrator` and reaches the
  wizard with entrypoint `fxrefresh` and `skipSourceSelection` true; `bento` and
  `bento-selectable-profile` throw the non-existent source error. The reset itself
  (`--reset-profile --migration` on a selectable profile) was not run: macOS
  ignores `HOME`, so a named profile with a store ID would live in the real
  `~/Library/Application Support/Bento`, and the startup wizard needs a click
  before Marionette is available. The welcome overlay is `ready` on a fresh
  profile. The import wizard itself and the default-browser preselection were not
  exercised.
- Firefox 157.0.1 review (2026-10-12): the SessionStore import uses
  `moz-src:///browser/components/sessionstore/SessionStore.sys.mjs`. The welcome
  flow shows on a fresh profile.
- Files or patches:
  - `src/browser/base/content/bento-shell-mount.js`
  - `src/browser/base/content/bento-migration-host.{html,css,js}`
  - `src/browser/base/content/bento-migration-wizard-bridge.css`
  - `patches/core-ui/09-bento-firefox-profile-first-run-import.patch`
- Bento functionality: the multi-step Bento onboarding overlay includes a
  browser-data import state. When the user chooses it, chrome code opens an
  embedded Bento chrome host that renders Firefox's reusable migration wizard for
  ordinary in-window imports and injects Bento/Mux styling into its open shadow
  root. The card opens at the onboarding dialog's rectangle and reshapes into the
  wizard (and back on Cancel or Done), so the dialog and the wizard read as one
  card; the host reports ready when the wizard's `#wizard-deck` leaves
  `page-loading`. Full Mozilla Firefox or macOS Zen Browser profile imports remain an
  explicit startup handoff because those migrators copy profile databases before
  the new Bento profile is initialized. When the user takes that explicit
  Firefox/Zen action, chrome sets the `BENTO_MIGRATION_SCOPE=firefox-zen`
  environment variable alongside `BENTO_RESTART_TO_MIGRATION` and carries the
  welcome resume step through `BENTO_WELCOME_STEP` before restarting;
  `MigrationWizardParent.#getMigratorAndProfiles` reads it (only while
  `MigrationUtils.isStartupMigration` is true) and returns null for any migrator
  key other than `firefox`/`zen`, so the post-restart startup wizard is scoped
  to Firefox/Zen and lands preselected on them instead of defaulting to Chrome
  and re-listing the runtime browsers. The generic fallback path (embedded
  runtime wizard unavailable) sets the scope empty so the startup wizard still
  offers every browser. Zen session conversion excludes tabs and selected
  history entries marked private, incognito, or private-window state so those
  URLs are not copied into Bento's normal profile. The Ready step's Open Settings
  button ends onboarding and sends `BENTO_OPEN_SETTINGS_<ts>` from the welcome
  frame; the mount script's `bento-welcome-frame` title handler answers with
  `hideWelcome()` and then `showSettingsPalette()`, the same helper the app
  menu's Bento Settings item and the command palette use, so it adds no Firefox
  member and no compat-registry entry (Start browsing sends the close title and
  only hides the overlay). The handler acts only while the welcome host is showing
  (`isWelcomeShowing`: visible and opacity not `0`), because `hideWelcome()` fades the
  host out and a second Open Settings title made during the fade would open the Settings
  palette twice (it added a second Settings tab before the palette). The guard reads
  the host's style, not page state, so onboarding shown again in the same window
  (after Reset Bento settings) finishes normally.
- Vanilla Firefox surface touched or depended on:
  `toolkit/xre/nsAppRunner.cpp`,
  `browser/components/migration/FirefoxProfileMigrator.sys.mjs`,
  `browser/components/migration/MigrationUtils.sys.mjs`,
  `browser/components/migration/MigrationWizardParent.sys.mjs`,
  `browser/locales/en-US/browser/migrationWizard.ftl`, and the native
  `ProfileMigrator` / `MigrationUtils` startup and in-window migration paths. The host
  and bridge sheets also depend on these Firefox styling surfaces (token names and
  rules, no registry entries, like the other design tokens the host maps):
  `toolkit/themes/shared/in-content/common-shared.css` (`--button-*` tokens and the
  `html|button:enabled:hover`, `:hover:active` and `button:focus-visible` rules),
  `toolkit/themes/shared/popup.css` (`--panel-background-color`, `--panel-text-color`,
  `--panel-border-color`, `--panel-border-radius`, `--panel-padding`, and the macOS
  native `appearance` and `color-scheme`), `toolkit/content/widgets/panel-list/`
  (`panel-item.css` and its `--button-background-color-menu-*` tokens, the `part="button"`
  and `part="label"` parts), and `browser/themes/shared/migration/migration-wizard.css`
  (`panel { --panel-padding }`, `panel-item.selected`), plus the wizard's XUL `<panel>`
  around its `<panel-list>` (`#ensureSelectionDropdown`).
- Why this cannot stay extension-only: Firefox's Firefox-profile migrator is
  startup-only and copies profile databases before normal profile initialization;
  Bento's extension welcome overlay can offer the action, but chrome must restart
  into startup migration to safely perform that profile-copy migration. The
  embedded in-window wizard also needs Firefox's `MigrationWizard` JSWindowActor
  allowlist to include Bento's chrome host URL.
- Firefox update risk: upstream startup profile selection, `gDoMigration`
  handling, migration wizard actor matches, migration wizard options, Fluent
  string requirements, startup-only migrator filtering, the
  `#getMigratorAndProfiles` filtering structure (where the Bento scope check is
  inserted), the `firefox`/`zen` migrator key strings, or Firefox/Zen profile
  path conventions, the wizard's `#wizard-deck` `selected-view` attribute and its
  `page-loading` initial value (the morph waits on it, and falls back to the plain
  fade after a ceiling), the Import step's tiles (the migrators' `static key` and
  `brandImage` getters, the `MigrationUtils.getMigrator` result, `enabled`,
  `hasPermissions`, `canGetPermissions` and `getSourceProfiles` that decide whether
  the wizard lists a browser, `FirefoxProfileMigrator.getAllProfiles`, and the
  wizard's `setState`, the selection state's `migrators` and `migratorKey`,
  `MigrationWizardChild.setComponentState` waiving Xrays, and
  `MigrationWizardConstants.PAGES.SELECTION`, which the preselecting hook
  depends on), chrome restart environment propagation, the welcome-frame
  hash URL convention, macOS app bundle locations, `moz-icon://` icon behavior,
  `zen-sessions.jsonlz4` structure, Firefox SessionStore JSON structure, or
  WebExtension sessions extData key encoding can stop the onboarding import
  action from opening migration, break the Firefox/Zen scoping, restart the
  welcome flow at the first step after import, make the Firefox-family migrators
  enumerate Bento profiles, use Bento's icon for source apps, or make Zen
  spaces/tabs restore without Bento workspace/panel ownership. A rename of the
  `--button-*` or `--panel-*` tokens above, a change to the specificity of the
  in-content button rules, the wizard dropping its XUL `<panel>` for a `popover` panel-list
  (then the `--panel-list-*` tokens and the panel-list shadow apply instead), or
  `panel-item.selected` changing its fill turns the import host's buttons grey on hover
  or the selector dropdown back into the native OS-scheme menu.
- Regression checks for future updates: launch Bento with no existing Bento
  profile while Mozilla Firefox and/or macOS Zen `profiles.ini` files exist,
  confirm Bento onboarding appears first, advance to the import state, click
  import, confirm the embedded import host appears without closing the Bento
  window as one card reshaping from the dialog (no second dialog visible, the
  scrim unchanged) and that Cancel returns on Privacy the same way, confirm
  non-startup migrators can populate in the embedded wizard, then
  use the Firefox/Zen action and confirm Bento restarts into the native startup
  migration wizard scoped to ONLY Firefox/Zen profiles (Chrome/Safari/CSV/HTML
  absent) and preselected on a Firefox/Zen entry rather than Chrome. Confirm
  empty Firefox/Zen registry entries with no migratable files are not offered as
  disabled picker choices. Import a disposable Zen profile with at least two
  spaces, one regular tab in each space, one pinned tab, and one essential tab;
  confirm onboarding resumes on the post-import privacy step, the picker shows
  installed Firefox/Zen app icons rather than Bento's icon or a blank icon, the
  success view includes the session resource without a warning icon, and clicking
  Done immediately shows the restored Zen tabs without requiring another restart.
  Confirm the Import step shows a tile (with its logo) for each browser the wizard
  lists, no more and no fewer: open Other sources and compare the wizard's
  selector list with the tiles. If `MigrationUtils.getMigrator` now awaits
  `canGetPermissions()` the detection's extra test is redundant but harmless; if the
  wizard's list rule changes, change `wizardListsMigrator` to match. Click a tile
  other than the wizard's first entry and confirm the selector shows that browser.
  Confirm the Firefox or Zen tile appears only when a Firefox or Zen profile is
  registered, and that it restarts into the startup wizard scoped to Firefox/Zen.
  In the open wizard, in Light and Dark with macOS set to either appearance, hover and
  press Import Firefox or Zen (release the pointer away from it) and confirm the fill
  stays the accent colour, then open the browser selector and confirm the popup uses
  Bento's surface, border and text colours (not the native menu), the hovered, arrow-key
  focused and selected rows are readable, and the popup is as wide as the selector.
  Confirm Bento creates
  matching workspaces, the Zen pinned tab appears as a pinned Bento tab, and the
  Zen essential tab appears as a pinned Bento panel. Also confirm copied
  bookmarks/history/password resources are present in the new
  Bento profile. On the Ready step click Open Settings (and, in a second pass,
  double-click it): the overlay and its toolbar scrim are gone once the fade ends
  and the Settings palette opens with focus in its search field; a second click while
  the dialog fades out is ignored; Start browsing still only closes the overlay. Then use Reset Bento settings in the same window
  and confirm onboarding shows again and both Ready buttons work.
- Rollback or migration notes: removing the patch reverts Bento to vanilla
  Firefox behavior for this migration surface, where the Bento chrome host
  cannot drive the migration actor and startup migration cannot be entered from
  Bento onboarding. The
  confirmed 2026-06-09 Zen import fix depends on keeping all of these pieces
  together: profile rows are filtered through `getMigrateData(profile)`, app
  icons use quoted `moz-icon://` CSS URLs built from installed macOS bundles,
  Zen session state is written with compressed `IOUtils.writeJSON()` instead of
  the non-exported `SessionMigration.writeState()`, and Bento Tools consumes the
  restored workspace/panel session markers after live `SessionStore` restore.
  Essential-tab pinning is part of the panel marker (`pinnedPanel: true`) and
  must also work from the boot-time marker scan, not only from `tabs.onCreated`,
  because imported tabs can already exist before the background listener is
  registered. The boot-time scan must retry marker reads in batches, not one tab
  at a time; serialized per-tab retries block the Bento Tools `bootReady`
  handshake and leave the sidebar at `Connecting...` on large Zen imports. The
  welcome resume fix is also part of this touchpoint: keep
  `BENTO_IMPORT_BROWSER_DATA_<nextStep>_<ts>`, `BENTO_WELCOME_STEP`, and
  `#bentoWelcomeStep=<nextStep>` together. `browser.storage.local` is not enough
  for the native startup-migration path because profile import can invalidate
  extension-origin storage before the post-import welcome frame reloads.

### Bento Prefs, Branding, And Build Integration

- Status: Active
- Last updated: 2026-11-15
- Web console paste guard (2026-11-15): `branding/bento/pref/firefox-branding.js`
  sets `devtools.selfxss.count` to 0, as every Firefox branding does. The
  console's paste handler (`onPaste` in `devtools/client/webconsole/components/App.js`)
  reads it with `getIntPref` and no default (`usageCount` in
  `devtools/client/webconsole/utils.js`). Bento removed the pref in July 2026
  because it had been 5, which turns the guard off, but with no pref the read
  threw `NS_ERROR_UNEXPECTED` before `preventDefault`, so pastes went through
  with no warning. `pnpm run security:check` requires the 0 line, rejects a
  nonzero value there, and rejects the pref in `prefs/bento.js`. Regression
  check after a Firefox update: confirm the console still reads this pref, then
  paste into a fresh profile's web console and expect the "allow pasting"
  warning, with no `getIntPref` error in the terminal.
- Firefox 159.0.1 build review (2026-11-10): Cargo flag generation moved to
  `python/mozbuild/mozbuild/rust_commands.py`. The ThinLTO patch adds
  `BENTO_RUST_LTO` to CARGO_CONFIG_KEYS and changes only the eligible target-library
  LTO branch. Six evaluations of the real target Cargo function confirm default
  fat LTO, opt-in thin LTO and unchanged dev, no-LTO, program and host-library
  cases. No second full release build is in scope.
- Pinned tabs on demand (2026-10-18): `prefs/bento.js` sets
  `browser.sessionstore.restore_pinned_tabs_on_demand` to true. Firefox defaults
  it to false (`browser/app/profile/firefox.js`), and with it false `TabRestoreQueue`
  in `SessionStore.sys.mjs` restores every pinned tab at startup even though
  `browser.sessionstore.restore_on_demand` (default true) leaves other tabs
  pending: `TabRestoreQueue.add` buckets by `tab.pinned` before `tab.hidden`, and
  `shift()` and `willRestoreSoon()` drain that priority bucket unless both prefs
  are true. Bento's pinned sidebar tabs are native pinned tabs, so each launch
  loaded all of them, in every workspace. With the pref true they stay pending
  until first selected; the tab selected at shutdown still loads because Firefox
  always restores it. The pref only takes effect while `restore_on_demand` stays
  true, which Bento does not pin. The backing tabs of pinned panels are native
  pinned tabs too: those in a workspace the window is not showing now stay
  pending, while panels of the shown workspace load at startup because
  `materializePanelTab` in the mount script inserts their browsers to render the
  strip (they are unloaded with the other pending pinned tabs first, below, and
  `materializePanelTab` reloads them). The prefs are read by name, so they have no
  firefox-compat registry entry; the `TabRestoreQueue` condition they feed does.
- Pinned tabs created non-lazily (2026-10-18): `createTabsForSessionRestore` in
  `Tabbrowser.sys.mjs` builds a restored tab with a lazy browser only when
  `createLazyBrowser = restoreTabsLazily && !select && !tabData.pinned` holds, so a
  restored pinned tab always gets a real browser, even while pending. The
  WebExtension `tabs.Tab.discarded` getter (`!nativeTab.linkedPanel` in
  `ext-browser.js`) therefore reports it as `discarded: false`, and no WebExtension
  field tells it from a loaded tab: SessionStore sets the saved address before any
  load (`#restoreHistory` calls `SessionStoreUtils.restoreDocShellState`, which
  calls `SetCurrentURIForSessionStore` in `SessionStoreUtils.cpp`), so
  `tabs.Tab.url` shows the real address. Only the `pending` attribute that
  `SessionStore.#restoreTab` sets (and `#markTabAsRestoring` clears) marks it.
- Pinned tabs unloaded from chrome (2026-10-18): the mount script
  (`src/browser/base/content/bento-shell-mount.js`: `attachRestoredPinnedTabUnload`,
  `shouldUnloadRestoredPinnedTab`, `shouldLoadRestoredPinnedPanel`,
  `pinnedRestoreOnDemand`) listens for
  `SSTabRestoring` on its window. For a pinned target it waits one task
  (`setTimeout(..., 0)`), checks again, and calls `gBrowser.discardBrowser(tab)`
  without force when the tab is `pinned`, has the `pending` attribute, is not
  `selected`, is neither `soundplaying` nor `sharing` (nor a panel the window already
  renders), so the pending real browser becomes a lazy one and the tab reports
  `discarded: true`. A pending pinned tab the window already renders as a panel (and
  that has its `linkedPanel`) is loaded instead with `tab.linkedBrowser.reload()`,
  whichever prefs are set: its saved address is already set, so
  `materializePanelTab` does not reload it, and nothing else would load it.
  `onResolve` in `#restoreHistory` registers `#listenForNavigations` right before
  `#restoreHistoryComplete` dispatches the event, and that listener's
  `onHistoryReload` calls `#restoreTabContentForBrowser`, which for a load
  SessionStore did not start in a `TAB_STATE_NEEDS_RESTORE` tab calls
  `#markTabAsRestoring` (clearing `pending`) and loads the history entry. A reload
  before `onResolve` is not intercepted (`nsDocShell::Reload` finds no history
  listener to veto it). `SessionStore.#restoreHistoryComplete` dispatches
  `SSTabRestoring` on the tab as the last step of `#restoreHistory`, after the
  `SessionStoreUtils.restoreDocShellState` promise resolves. That is why the unload
  cannot run earlier, for example on `SSWindowRestored`, which fires before the
  promise resolves: the promise's `onResolve` calls `#listenForNavigations` on the
  browser, and on a lazy browser that touches its default getter (the "[bug 1345098]
  Lazy browser prematurely inserted" path in `Tabbrowser.sys.mjs`), which runs
  `#insertBrowser` and brings the browser back, loaded, within seconds. The extra
  task lets loads that start inside the dispatch clear `pending` first (a lazy
  browser's `reload` waits for the same event). The unload acts only while
  `browser.sessionstore.restore_on_demand` and `restore_pinned_tabs_on_demand` are
  both true, the condition under which `TabRestoreQueue.shift` and `willRestoreSoon`
  leave pinned tabs pending; with either false the queue loads them, and discarding
  one that is still queued would remove it from the queue (`#cleanUpRemovedBrowser`
  ends in `#resetLocalTabRestoringState`). Every restore of a tab with a real browser
  goes through `#restoreTab` and `#restoreHistory`, so the event covers a startup,
  a reopened closed window (`undoCloseWindow` → `#restoreWindows` →
  `#restoreWindowsFeaturesAndTabs` → `#restoreWindow` → `#restoreTabs`), "Restore
  previous session" and `setBrowserState`/`setWindowState`. It also covers the
  restore `onBeforeBrowserWindowShown` does for a macOS app whose last window was
  closed (`#restoreLastWindow` in `#initializeWindow`), which calls `#restoreWindow`
  directly and notifies only the `sessionstore-single-window-restored` observer,
  never `SSWindowRestored` (derived from the source, not run in Bento). The unload
  lands a few hundred milliseconds after `SSWindowRestored` at a startup, so the
  extension's first `tabs.query` can still see a tab as loaded and then receives
  the `discarded` change through `tabs.onUpdated` (`TabBrowserDiscarded`,
  `ext-tabs.js`). `Tabbrowser.#mayDiscardBrowser` refuses a selected or closing tab,
  a tab with an open dialog or a vetoing `beforeunload`, and one that is already
  lazy, but not an audible or sharing one, so those two checks are Bento's. A pinned
  panel tab is unloaded unless the window already renders it
  (`currentPanelTabIds`; it is loaded then, above), and `materializePanelTab`
  inserts and reloads one it finds unloaded. The sidebar's "Unload tab" item makes the same `discardBrowser` call
  through `browser.tabs.discard` (`ext-tabs.js`). If Firefox starts creating pinned
  tabs lazily, they report `discarded: true` on their own and the unload picks
  nothing (`discardBrowser` returns false for a lazy tab); the pref must still
  exist. Registry entries: `gBrowser.discardBrowser` (probed at runtime),
  `SSTabRestoring`, `tab [pending] attribute`, `tab [soundplaying] attribute`,
  `tab [sharing] attribute`, `TabRestoreQueue pinned on-demand gate` and
  `SessionStore pending-tab reload restore` (checked against the engine source).
  Upgrade regression check: restart with both prefs
  true; the pinned tabs that are not selected stay discarded (no `linkedPanel` in the
  Browser Toolbox Console) 20 seconds after launch, not only right after the
  restore, and their sidebar rows are dimmed; a pinned panel shows its page without
  a click after a startup, after a reopened closed window and in a second window
  (`tab.hasAttribute('pending')` is false for it afterwards), and
  `#listenForNavigations` still registers in `onResolve` before
  `#restoreHistoryComplete` with an `onHistoryReload` that calls
  `#restoreTabContentForBrowser`.
- Firefox 158.0 review (2026-10-14): Firefox 158.0 was released on 2026-10-13
  (security advisory MFSA 2026-106); its source digest is the row for
  `source/firefox-158.0.source.tar.xz` in `releases/158.0/SHA256SUMS`.
  `browser.nova.enabled` and `sidebar.revamp` still default to true and
  `ProfileDataUpgrader` still writes no user value for either, so the two false
  defaults stay. New prefs, both defaulting to false in `browser/app/profile/firefox.js`
  and both pinned false in `prefs/bento.js`:
  - `browser.smartwindow.aitab.enabled` follows the precedent that hides remote
    and AI browser surfaces (`browser.ml.enable`, `browser.ml.chat.enabled`). It
    gates Smart Window's AI-generated tab: `about:smartpage` in `AboutRedirector.cpp`
    (`chrome://browser/content/aiwindow/aitab.html`), the `context-create-aitab`
    and `context_createAITab` menu items, and a tab-group menu option.
  - `browser.mini-window.enabled` is not a remote or AI feature. It lets a tab, or
    a cropped region of one, pop into a separate always-on-top window.
    `MiniWindowManager` returns the popped tabs to their origin window when that
    window closes or the application quits, and `maybeMoveOldestMiniWindow` in
    `Tabbrowser.sys.mjs` moves one back when the origin window's last tab closes.
    That moves tabs between windows outside the workspace and panel layout that
    Bento's shell and tools own, so Bento keeps it off. Its entry points are the
    `context-use-mini-window` and `context_openTabInMiniWindow` context-menu items,
    a screenshots selection mode, the `mini-window-button` toolbar widget, and the
    `mini-window` root attribute handled in `TabBarVisibility` and
    `BrowserWindowTracker`.
    The Smart Window master pref `browser.smartwindow.enabled` also defaults to
    false and is not pinned: `smartformfill.enabled` and `agent.toolbar.enabled`
    flipped to true in 158, but the smart-form-fill actor registers only while
    `browser.smartwindow.enabled` is true. Rust stays at 1.95.0: Mozilla's 158 CI
    still builds with 1.95.0 (`taskcluster/kinds/toolchain/rust.yml`) and the
    minimum Firefox 158 accepts is 1.90.0 (`mozboot/util.py`). Firefox 158 moved Rust
    LTO selection into configure (`RUST_LTO_ELIGIBLE`) and the per-library
    `RUST_LIBRARY_LTO` flag in `config/makefiles/rust.mk`; experiments/02 now wraps
    that file's single `-Clto` line (Firefox's `-Clto` stays the default and
    `-Clto=thin` applies only with `BENTO_RUST_LTO=thin`) and drops its former
    `check_binary` hunk, because the binary check now keys on `RUST_LIBRARY_LTO`
    too. `scripts/rust-thin-lto.test.mjs` asserts that line. `branding/bento` was
    compared with `browser/branding/unofficial`: only the four `firefox-wordmark.svg`
    files changed upstream (a dark-mode fill for the wordmark); Bento keeps its own
    white wordmark and `branding.nsi` is unchanged. The Windows installer defines
    moved; see the Build Configure Flags entry. Runtime on 158.0: the four
    pinned or defaulted prefs above, `browser.ml.enable`, `browser.ml.chat.enabled`,
    `browser.nova.enabled` and `sidebar.revamp` all read false with no user value.
- Firefox 157.0.1 review (2026-10-12): `browser.nova.enabled` and
  `sidebar.revamp` default to true in 157; `prefs/bento.js` sets both false to
  keep the 154 chrome (Bento's shell owns the sidebar and tab strip). Firefox's
  `ProfileDataUpgrader` migrations (178 to 183) never write a user value for
  either pref (183 only clears `sidebar.revamp`), so plain defaults suffice and
  no `lockPref` is used. `browser.promo.focus.enabled` and
  `messaging-system.rsexperimentloader.enabled` no longer exist in the source and
  were removed. `browser.search.separatePrivateDefault` became
  `browser.search.separatePrivateDefault.enabled` (read by the `bento-privacy`
  experiment). `rust-toolchain.toml` moved from 1.94.1 to 1.95.0 afterwards to
  match Mozilla's CI for 157 (`taskcluster/kinds/toolchain/rust.yml`; the
  minimum Firefox 157 accepts is 1.90.0).
- Files or patches:
  - `prefs/bento.js`
  - `engine/services/settings/dumps/main/search-config-v2.json`
  - `engine/third_party/application-services/components/remote_settings/dumps/main/search-config-v2.json`
  - `bento.json`
  - `branding/bento/**`
  - `configs/**`
  - `rust-toolchain.toml`
  - `scripts/check-rust-toolchain.mjs`
  - `scripts/install-branding.mjs`
  - `scripts/firefox-patch-stack.mjs`
  - `patches/experiments/**`
- Bento functionality: applies Bento defaults, Firefox-visible search options
  for Bento onboarding and Settings, branding,
  build configuration, and temporary Firefox-source build guards. Privacy defaults include strict
  tracking protection, tracker-cookie partitioning, Global Privacy Control,
  query stripping, speculative networking off, remote search suggestions off,
  local Safe Browsing on, HTTPS-only mode on, remote Safe Browsing download
  checks off by default but independently user-toggleable, DoH disabled, and
  AI/remote suggestion surfaces disabled. Release builds pin Firefox's official
  Rust 1.95.0 toolchain and use a Bento-namespaced ThinLTO opt-in on Linux and
  Windows (which CI no longer builds) to keep final Rust linking within
  standard hosted-runner memory limits; macOS retains upstream's default fat
  LTO.
- Vanilla Firefox surface touched or depended on: Firefox profile defaults,
  search service Remote Settings dumps (read, not changed: `search-config-v2.json`
  `globalDefault` is `google` and its `ddg` engine identifier is the id the boot
  seed below applies), branding import paths, Firefox
  configure's `browser/moz.configure` environment-to-config export,
  `python/mozbuild/mozbuild/rust_commands.py` release Rust flags, and patched build/runtime
  behavior covered by `patches/experiments`.
- Why this cannot stay extension-only: prefs, branding, and build behavior are
  consumed before or outside the privileged extension runtime. Default search is
  not one of them: no pref, patch, or search-config change sets it, so Firefox
  stays on its own default (`google`) until bento-tools applies one. Fresh-profile
  DuckDuckGo comes only from `applyBootDefaultSearchEngine`
  (`extensions/bento-tools/src/privacy/BootSearchDefault.ts`), which calls
  `SearchService.setDefault` through the `bento-privacy` experiment at boot while
  onboarding is unfinished and no engine override is stored.
- Firefox update risk: upstream pref renames, search config schema changes,
  branding layout changes, build system or Rust flag changes, or obsolete
  temporary patches can silently stop applying or block security update rebases.
  A renamed `ddg` engine identifier makes the boot seed log a warning and leave
  Firefox's default.
- Regression checks for future updates: run `pnpm run build`, confirm
  `scripts/append-prefs.sh` still appends `prefs/bento.js`, inspect branding in
  the built app, confirm a fresh profile's `SearchService.defaultEngine.id` is `ddg`
  while `SearchService.appDefaultEngine.id` is Firefox's own default (`google`),
  that the Search onboarding step preselects DuckDuckGo, and that a profile with
  `welcomeSeen` true and no engine override stays on its saved default after a
  relaunch (Browser Toolbox Console, parent process), inspect
  `about:config` for the Standard privacy defaults, confirm Firefox-visible
  search engines can be selected as default search in onboarding and Settings,
  confirm an HTTP-only destination still offers Firefox's exception UI, confirm
  remote download reputation can be toggled without changing the detected
  privacy preset, confirm `browser.sessionstore.restore_pinned_tabs_on_demand`
  still exists in `browser/app/profile/firefox.js` and `TabRestoreQueue` still
  skips the priority bucket when it and `restore_on_demand` are true (pin two
  tabs in different workspaces, quit, relaunch: only the selected tab loads and
  each pinned tab loads when first selected), confirm `createTabsForSessionRestore`
  still excludes pinned tabs from the lazy browser, `SessionStore` still sets the
  `pending` attribute in `#restoreTab` and dispatches `SSTabRestoring` from
  `#restoreHistoryComplete` after the history restore resolves
  (`pnpm run firefox:compat:engine` greps the event, the attribute, the queue
  condition and the `onHistoryReload` listener), `Tabbrowser.discardBrowser`
  still takes the tab and an optional force flag, and the `tabs.Tab.discarded`
  getter is still `!linkedPanel` (after the same relaunch the pending pinned tabs
  are dimmed in the sidebar and still unloaded 20 seconds after launch,
  `tab.hasAttribute('pending')` is true and `tab.linkedPanel` is empty for them in
  the Browser Toolbox Console, and
  `tabs.query({ pinned: true })` reports `discarded: true`; an Alt+Shift+R reload
  and a relaunch with `restore_pinned_tabs_on_demand` false unload none), confirm
  `runtime.onStartup` still fires only at app startup once the background page has
  loaded (`ext-runtime.js`, `ext-backgroundPage.js`), which bento-tools' parked tab
  list gate relies on (an Alt+Shift+R reload must not drop the lists),
  and re-evaluate whether each experiment patch is still needed. Run
  `pnpm run firefox:patches:test`, `pnpm run firefox:patches:check`,
  `node --test scripts/rust-thin-lto.test.mjs`, and
  `node scripts/check-rust-toolchain.mjs`. Confirm a local macOS release build
  still uses the upstream default LTO path. If Linux or Windows builds return,
  build them locally and inspect the release logs for configure exporting
  `BENTO_RUST_LTO=thin`, serialized Cargo configuration and Rust flags containing `-Clto=thin`, and
  successful final linking.
- Rollback or migration notes: remove the ThinLTO export from the Linux and
  Windows mozconfigs and the associated experiment patch together, then export,
  check, and import. Keep the Rust pin and release verification aligned with the
  Firefox release's official toolchain.

### macOS Release Signing

- Status: Active
- Last updated: 2026-11-02
- Bento code: `scripts/macos-sign-release.mjs` (the signing step of
  `scripts/build-release.sh`) and `scripts/check-macos-signing.mjs`.
- Firefox surfaces: `mach macos-sign` (`tools/signing/macos/mach_commands.py`),
  its `mac-signing` entitlement map in `taskcluster/config.yml`, and the
  entitlement files under `security/mac/hardenedruntime/`.
- Facts (Firefox 158.0, 2026-11-02): the channel auto-detection accepts only
  Mozilla bundle ids, so Bento passes `-c release`; the command rejects the
  symlinked objdir app, so Bento signs a `ditto` copy of `dist/bento/Bento.app`;
  without `-s` it signs ad-hoc and then accepts only `-e developer`; it does not
  pass `--timestamp`. `mach repackage dmg` cannot run on macOS because its DMG
  tools are Linux toolchains, so Bento builds the DMG with `hdiutil create -fs
  HFS+ -format UDBZ`. Images from `hdiutil makehybrid`, which `mach package`
  uses, give every file `com.apple.FinderInfo`, and `codesign --verify --strict`
  rejects the app inside them.
- Regression checks for each Firefox upgrade: re-read `mach_commands.py` for
  changed arguments, channel detection or timestamp handling; run an ad-hoc
  `mach macos-sign -a <copy> -c release -e developer` on a copy of the packaged
  app and confirm `codesign --verify --deep --strict` passes; confirm the
  entitlement map still covers every nested executable Bento ships, including
  `updater.app` once the updater is on.

### Build Configure Flags And Updater

- Status: Active
- Last updated: 2026-11-10
- Update trust anchors and host (2026-11-02): `patches/experiments/03` and `04` and
  the certificates in `branding/bento/update-certificates/` are in place, with
  `updates.enabled` still `false`. The series, including both patches, replays onto
  the pristine 158.0 base (`git read-tree` plus `git apply --cached` in a scratch
  index).
- Updater-on release build (2026-11-02, Firefox 158.0, macOS arm64): with
  `updates.enabled` set to `true` in a working copy only, the extension build,
  import, `bento-env.sh build` and `package` ran in release mode into
  `BENTO_OBJDIR=obj-bento-release`, and `artifacts:check` passed.
  `build-release.sh` cannot run this check while the committed default is `false`,
  because its gate runs `release-security.test.mjs`, which pins that default.
  `config.status.json` has `MOZ_UPDATER=1`,
  `MOZ_APPUPDATE_HOST=updates.bentobrowser.app`, `MOZ_UPDATE_CHANNEL=bento` and
  `ACCEPTED_MAR_CHANNEL_IDS=bento`. `dist/bin/application.ini` `[AppUpdate] URL`
  starts with `https://updates.bentobrowser.app/update/6/`, and the shipped
  `Contents/MacOS/bento` contains that prefix and no `aus5.mozilla.org`. Both
  Bento DER files are inside `org.mozilla.updater`, and Mozilla's `dep1.der`,
  `dep2.der` and `release_primary.der` are not. `UpdateSettings.framework` has its
  `UpdateSettings` executable. `dist/bin/signmar` and `dist/host/bin/mar` exist.
  The complete MAR is 86,382,968 bytes against the 524,288,000-byte limit, with
  product information channel `bento`, version 0.0.1 and no signature.
- Firefox 158.0 review (2026-10-14): the dev-mode checks below pass on macOS arm64:
  `engine/mozconfig` holds `--disable-release`, `--disable-updater` and
  `--enable-macos-target=11.0`; `config.status.json` has no `MOZ_UPDATER`,
  `DEVELOPER_OPTIONS` is `1`, `MOZ_UPDATE_CHANNEL` is `bento`; `bento` and `XUL`
  report `minos 11.0`; `toolchain.configure` still defaults `--enable-macos-target`
  to 11.0 only on arm64 without developer options and to 10.15 otherwise. The
  release-mode checks pass too (`pnpm run build:release` in a separate object
  directory, `BENTO_OBJDIR=obj-release`): `engine/mozconfig` holds
  `--enable-release` and `--disable-updater`, `config.status.json` has no
  `MOZ_UPDATER` and no `DEVELOPER_OPTIONS`, `XUL` reports `minos 11.0`, the
  package has no `updater.app`, `update-settings.ini` or MAR, `precomplete` is at
  `Contents/Resources`, and `artifacts:check` accepts the `.dmg`; `application.ini`
  `BuildID` matches `dist/bento-artifacts.json` and differs from `platform.ini`.
  The ThinLTO opt-in (`BENTO_RUST_LTO=thin`) was not run. New in 158:
  `MOZ_PKG_FORMAT` (`toolkit/moz.configure`) defaults to `TAR` on macOS when
  developer options are on and automation is off, so a dev or debug
  `pnpm run package` writes `bento-<version>.en-US.mac.tar` instead of a `.dmg`;
  `scripts/validate-bento-artifacts.mjs` accepts that package, and release builds
  still make the `.dmg`. A release build with `BENTO_OBJDIR` set also needs
  `pnpm run import` to run first without it: `import.sh`'s symlink sync fails when
  `BENTO_OBJDIR` differs from the object directory `engine/mozconfig` names and the
  new one does not exist yet (use `BENTO_RELEASE_PREPARED=1` for the release script
  after a release-mode `ext:build` and `import`). Windows packaging changed in 158: the NSIS
  build moved from `browser/installer/windows/Makefile.in` and `moz.build`
  `DEFINES` into `browser/moz.configure`, which now sets `NSIS_INSTALLER_FILES`,
  `NSIS_BRANDING_FILES`, `NSIS_SFX_MODULE` and `NSIS_INSTALLER_DEFINES`, and stages
  and builds the installer through `nsis_stage.py` and `nsis_build.py` from a
  `GeneratedFile` in `browser/installer/windows/moz.build` unless
  `--enable-makefile-installer-build` (`MOZ_USE_MAKEFILE_INSTALLER_BUILD`) selects
  the old Make path, which reads the same `NSIS_*` variables. Bento sets neither
  switch, so Windows uses the new path. Bento's inputs are unchanged and reach the
  new defines: `ac_add_options --with-app-name=bento` (`MOZ_APP_NAME`),
  `branding/bento/configure.sh` (`MOZ_APP_DISPLAYNAME="Bento"`) and
  `browser/config/version.txt` (`APP_VERSION`, which the build driver writes from
  `bento.json` `displayVersion`, `0.0.1`). `NSIS_INSTALLER_DEFINES` on Windows
  should therefore
  read `-DAPP_VERSION=0.0.1 -DMOZ_APP_NAME=bento -DMOZ_TOAST_APP_NAME=Bento
-DMOZ_APP_DISPLAYNAME=Bento -DMOZ_DEFAULT_BROWSER_AGENT=1
-DMOZ_PUSH_NOTIFICATION_HELPER=1`, and `NSIS_BRANDING_FILES` are all present in
  `branding/bento` (`branding.nsi`, `firefox64.ico`, the three `stubinstaller/`
  files, three `.bmp` files). `branding.nsi` is unchanged upstream, so Bento's copy
  needs no edit. New in 158 on Windows: the push notification helper
  (`--enable-push-notification-helper` defaults on for Windows browser builds,
  `--disable-push-notification-helper` turns it off). It adds the Rust crate
  `toolkit/mozapps/pushnotificationhelper`, `notification-helper.exe` in the
  package, and installer stop and start calls; it runs only while both
  `app.backgroundNotifications.helper.available` and `.enabled` are true, and both
  default false. Bento keeps the default. If Windows builds return (CI builds no
  application), a Windows build must confirm: configure succeeds; `config.status.json` carries the `NSIS_INSTALLER_DEFINES` value above
  (no `None`, no `Firefox`); `instgen/defines.nsi` has `AppVersion "0.0.1"`,
  `FileMainEXE "bento.exe"`, `BrandShortName "Bento"` and
  `ToastAumidPrefix "BentoToast-"`; `helper.exe`, `setup.exe` and the stub
  installer build; `notification-helper.exe` compiles and is packaged; and
  `pnpm run artifacts:check` finds exactly one `bento-<version>*.installer.exe`.
- Files or patches:
  - `patches/experiments/03-appupdate-host-configure.patch`
    (`build/moz.configure/update-programs.configure`: the `MOZ_APPUPDATE_HOST`
    option and config key)
  - `patches/experiments/04-updater-bento-certificates.patch`
    (`toolkit/mozapps/update/updater/moz.build`: a `bento` channel branch ahead of
    Mozilla's that selects the Bento certificates)
  - `branding/bento/update-certificates/` (`primary.der`, `secondary.der`, and a
    README with subjects and fingerprints), copied into
    `engine/browser/branding/bento/` by `pnpm run import`
  - `configs/common/mozconfig` and `configs/{linux,macos,windows}/mozconfig`
  - `scripts/bento-build.mjs` (the options appended to the generated
    `engine/mozconfig` per build mode, the update host export and its validation,
    and the updater switch)
  - `bento.json` (`updates.enabled`, `updates.channel`, `updates.hostname`,
    `brands.bento.release.platforms`)
  - `config/release-security.json` (`updateService` fingerprints, signing
    nickname and round-trip record)
  - `scripts/update-readiness.mjs`, `scripts/check-release-security.mjs`
  - `scripts/validate-bento-artifacts.mjs`, `scripts/build-release.sh`
- Bento functionality: `dev` and `debug` builds compile with
  `--disable-release` (plus `--enable-macos-target=11.0` on macOS) so they skip
  the final-crate Rust LTO link and can build Rust incrementally; `release`
  builds keep `--enable-release`, `--enable-optimize`, and `--enable-rust-simd`.
  Dev and debug builds always compile with `--disable-updater`, and a release
  build does too while `bento.json` `updates.enabled` is `false` (it is, because
  Bento does not yet sign MARs): `effectiveUpdaterState(config, mode)` in
  `scripts/update-readiness.mjs` decides for the mozconfig writer, `package`, the
  `updates-*` commands and `artifacts:check`. The `bento` channel
  (`--enable-update-channel=bento`), the MAR channel exports and `MOZ_APPUPDATE_HOST`
  are written in every mode, so enabling the updater later needs no other configure
  change; with patch 03 configure now consumes the host, so the mozconfig writer
  validates `updates.hostname` and refuses fragments that set it.
- Vanilla Firefox surface touched or depended on (paths recorded from the
  2026-10-12 audit; re-verify them in the target tree):
  - `--enable-release` / `--disable-release`: `moz.configure` (`developer_options`
    follows it), whose default is on for a release-milestone source tarball, which
    is why dev builds need the explicit `--disable-release`.
  - What developer options change: `python/mozbuild/mozbuild/rust_commands.py` (final-crate LTO and
    `-C codegen-units=1` only when `DEVELOPER_OPTIONS` is unset),
    `build/moz.configure/rust.configure` (cargo incremental only with developer
    options), `build/moz.configure/flags.configure` (function sections and
    identical-code folding only for release), and `build/moz.configure/toolchain.configure`
    (the `--enable-macos-target` default is 11.0 normally and 10.15 under developer
    options).
  - `--disable-updater` and `MOZ_UPDATER` (`build/moz.configure/update-programs.configure`)
    and what the packager derives from it (the updater binary). The option is
    `--enable-updater` with `--with`, `--disable` and `--without` spellings
    (`python/mozbuild/mozbuild/configure/options.py`); configure keys arguments by
    name, so the last occurrence in `engine/mozconfig` wins. `MOZ_UPDATE_CHANNEL`
    is lowercased in `build/moz.configure/init.configure` before
    `toolkit/mozapps/update/updater/moz.build` compares it. Configure records the
    result as `MOZ_UPDATER` in the object directory's `config.status.json`
    (`configure.py`) beside `MOZ_UPDATE_CHANNEL`; `package` and `artifacts:check`
    read both and require the channel to be `bento.json` `updates.channel`. The
    same file defines `--enable-unverified-updates`, which sets
    `MOZ_VERIFY_MAR_SIGNATURE` off. Bento's mozconfig fragments are rejected if
    they mention the updater, unverified updates, `update-channel`,
    `MAR_CHANNEL_ID` or `ACCEPTED_MAR_CHANNEL_IDS`, so a rename of any of these
    needs `overridesUpdateSettings` in `scripts/update-readiness.mjs` updated.
  - `precomplete` is not tied to the updater: `toolkit/mozapps/installer/packager.py`
    calls `generate_precomplete` unconditionally after copying the package,
    `python/mozbuild/mozpack/packager/l10n.py` regenerates it for repacked locales,
    and `config/createprecomplete.py` writes `precomplete` (or
    `Contents/Resources/precomplete` inside a macOS bundle). The Windows installer
    and uninstaller read it (`RemovePrecompleteEntries` in
    `toolkit/mozapps/installer/windows/nsis/common.nsh`, called from
    `browser/installer/windows/nsis/installer.nsi`, `uninstaller.nsi` and
    `stub.nsh`). `artifacts:check` requires it with the updater on or off.
  - Update trust: `toolkit/mozapps/update/updater/moz.build` selects compiled-in
    certificates by `MOZ_UPDATE_CHANNEL` (Mozilla's release certificate for
    release, beta, and esr, its nightly certificates for nightly and aurora names,
    and `dep1.der` and `dep2.der` for any other channel). Patch 04 adds a `bento`
    branch ahead of those, so the `bento` channel compiles
    `/browser/branding/bento/update-certificates/primary.der` and `secondary.der`
    (a topsrcdir-relative input; moz.build requires it to exist when the file is
    read, which happens only when `MOZ_UPDATER` is set, through
    `toolkit/moz.build`). `gen_cert_header.py:create_header` embeds the raw bytes of
    each input as the `primaryCertData` and `secondaryCertData` arrays. The updater
    tries the primary and then the secondary certificate, one per attempt, and
    libmar requires every signature on a MAR to verify (`mar_verify_signatures`
    needs `numVerified == signatureCount` with one key), so a MAR carries exactly
    one signature, from the active key. Any other channel name still selects
    Mozilla's certificates, which is why the gate requires exactly `bento`. The
    `updater-dep` and `updater-xpcshell` programs (`DEP_UPDATER`, `TEST_UPDATER`)
    keep Mozilla's `dep1.der`, `dep2.der` and test certificate, but build into
    `_tests` and are not packaged.
  - Update host: `build/moz.build` substitutes `CONFIG["MOZ_APPUPDATE_HOST"]` into
    `build/application.ini.in`, whose `[AppUpdate] URL` is compiled into the
    application data (`build/appini_header.py`, `browser/app/ApplicationData.cpp`,
    so into the main binary; the packaged `application.ini` is not what the
    running app reads). Stock Firefox never defines the key, so the default is
    `aus5.mozilla.org`; patch 03 defines it as a configure option and config key.
    Only the host is substitutable.
- Why this cannot stay extension-only: these are compile-time configure options
  that decide what Firefox builds and whether it contains an updater.
- Firefox update risk: a renamed or removed configure option fails configure for
  every mode; a changed developer-options default silently changes dev codegen or
  the macOS deployment target; a new minimum macOS target above 11.0 breaks dev
  and debug configure until `MACOS_DEPLOYMENT_TARGET` in `scripts/bento-build.mjs`
  is raised; a changed packaging rule for `precomplete` or the updater breaks
  `package` and `artifacts:check`; a moved or renamed `MOZ_UPDATER` key in
  `config.status.json`, or a changed rule for lowercasing the update channel,
  breaks the updater-state and channel checks in `scripts/update-readiness.mjs`.
  A moved `MOZ_APPUPDATE_HOST` consumer or `[AppUpdate]` template makes an
  updater-enabled build ask Mozilla; a reordered channel branch in the updater
  `moz.build` makes it trust Mozilla's certificates; a changed `create_header`
  breaks the byte check in `artifacts:check`. Patches 03 and 04 are small and
  isolated, but each Firefox update must replay them.
- Regression checks for future updates:
  1. Run `node --test scripts/bento-build.test.mjs scripts/release-security.test.mjs scripts/validate-bento-artifacts.test.mjs`.
  2. Run `pnpm run build` in `dev` mode, then confirm `engine/mozconfig` holds
     `ac_add_options --disable-release`, `--disable-updater`, and on macOS
     `--enable-macos-target=11.0`, and that configure printed no unknown-option or
     conflicting-option error.
  3. In the object directory's `config.status.json`, confirm the updater is off
     (`MOZ_UPDATER` is absent; `package` and `artifacts:check` fail otherwise) and
     developer options are on (`DEVELOPER_OPTIONS` set) for `dev` and `debug` and
     unset for `release`. On macOS confirm the 11.0 target in every mode:
     `-mmacosx-version-min=11.0` is in the compiler flags (`substs` `CC`, `CXX`,
     `CC_BASE_FLAGS`), and the `bento` and `XUL` binaries under
     `engine/obj-bento/dist/Bento.app/Contents/MacOS/` report `minos 11.0`
     (`otool -l <binary> | grep -A4 LC_BUILD_VERSION`, or `vtool -show-build <binary>`).
     `MACOSX_DEPLOYMENT_TARGET` is not a `config.status.json` key. If a name
     moved, find its new home in the new tree.
  4. Compare `toolchain.configure` `--enable-macos-target`: its default and minimum
     must still allow 11.0.
  5. Run `BENTO_BUILD_MODE=release pnpm run build` and
     `pnpm run package`; confirm the package has no updater, that `precomplete` is
     still present in the application (root, or `Contents/Resources` on macOS), and
     that `pnpm run artifacts:check` passes with no MAR or update XML.
     Re-confirm that `packager.py` still generates `precomplete` unconditionally.
     Also run `pnpm run package` and `pnpm run artifacts:check` after a dev build:
     a macOS dev package is a `.tar` (Firefox 158 and later), a release package a
     `.dmg`.
  6. Re-read the update-trust paths above. If the updater is enabled in the target
     state, re-check cert selection and the update URL before trusting it.
  7. For each Firefox upgrade, confirm the `MOZ_APPUPDATE_HOST` configure option
     still reaches `build/moz.build` and `application.ini.in`; the `bento` branch in
     `updater/moz.build` still precedes the Mozilla channels and
     `gen_cert_header.py` still embeds DER bytes; MAR verification is still RSA
     PKCS#1 v1.5 with SHA-384, the updater still accepts either embedded
     certificate, and the 524,288,000-byte limit is unchanged;
     `UpdateSettings.framework` is still the accepted-channel source on macOS and
     still in the `add-if-not` list; `updateIsAtLeastAsOldAs` semantics are
     unchanged (the update service depends on them); `mach macos-sign`'s
     entitlement map still covers `updater.app` and both frameworks; the
     `AppUpdateURL` policy is still honored in release builds and still loads from
     `NSUserDefaults`. A dev build must still emit no update artifacts and hide the
     Settings group. A release build must pass `artifacts:check` (compiled host in
     the binary, both certificates in the updater binary, signed MAR verified
     against the committed certificate) and, after the upgrade, repeat the isolated
     round trip before the first publish.
- Reused object directories: reconfiguring an `obj-bento` that was built with the
  updater keeps updater leftovers. The dev tree's `chrome.manifest` keeps a
  `nsUpdateService.manifest` line (an info-level "Could not read chrome manifest"
  console message) and `dist/Bento.app/Contents/MacOS/updater.app` stays. The
  packaged app has neither, so judge the updater's absence from the packaged app or
  a fresh `BENTO_OBJDIR`, not from a reused dev tree.
- Rollback or migration notes: to restore release policy in dev builds, move
  `--enable-release` back into `configs/common/mozconfig` and drop the
  `--disable-release` branch in `modeOptions`; invalidate the native object cache.
  To ship the updater, follow "Enabling the updater" in
  [build-tooling.md](build-tooling.md#enabling-the-updater) and add the new
  surfaces (MAR signing, the unwritable-install fallback patch) to this entry.

### About Pane Updates Group

- Status: Active
- Last updated: 2026-10-14
- Firefox 158.0 review (2026-10-14): neither `about-firefox.mjs` nor the upstream
  test changed between 157.0.1 and 158.0; the patch applies with offsets. Runtime
  on 158.0 (dev build, no updater): `about:preferences#about` shows only the
  `support` group; the `updates` group has `data-hidden-from-search="true"` and
  computes `display: none`. The Settings search checks were not repeated.
- Firefox 157.0.1 review (2026-10-12): the patch applies with offsets; its test
  hunk follows the upstream `controlEl` change.
- Files or patches:
  - `patches/core-ui/16-hide-updates-group-without-updater.patch`
    (`browser/components/preferences/config/about-firefox.mjs`, and the
    upstream test `browser/components/preferences/tests/browser_updates_managed_by_os.js`)
- Bento functionality: builds without the updater (`--disable-updater` while
  `bento.json` `updates.enabled` is `false`) show no Updates group in the About
  pane: no heading, description, or "Updates are managed by your operating
  system" message bar, and Settings search finds nothing in it. That message is
  false for Bento. With the updater built in, the group behaves as upstream,
  including the packaged-app message.
- Vanilla Firefox surface touched or depended on: `about-firefox.mjs` registers
  the `updates` setting group with `SettingGroupManager`; the patch adds
  `hidden: !AppConstants.MOZ_UPDATER` and `hiddenFromSearch: !AppConstants.MOZ_UPDATER`
  to that config, the group-level idiom other config files use (`tabs-browsing.mjs`
  sets both on `browserLayout`). It depends on
  `widgets/setting-group/setting-group.mjs` applying `config.hidden` as
  `data-hidden-by-setting-group` (`display: none !important` in
  `setting-group.css`) and `config.hiddenFromSearch` as `data-hidden-from-search`,
  and skipping `handleVisibilityChange` for a hidden group. `hidden` alone does not
  stop Settings search: `findInPage.js` skips such a group in its per-group pass
  (`BASE_SELECTOR`), but its whole-pane fallback (`searchWithinNode` on the
  setting-pane, via `searchChildNodeIfVisible`) only checks `.hidden` and the
  parent's `data-hidden-from-search`, so only `data-hidden-from-search` keeps the
  group's text out of that fallback. The top-level `paneGeneral` copy in
  `main.inc.xhtml` is excluded from search by the same attribute (the
  `#mainPrefPane > *:not([data-hidden-from-search] ...)` query). The patch also
  depends on `AppConstants.MOZ_UPDATER` mirroring the configure option. Upstream
  shows `updatesManagedByOS` whenever `!UpdatesHelpers.showUpdatesSettings`, which
  includes every build without an updater. The patch also changes the upstream
  test `browser_updates_managed_by_os.js` to expect the group hidden and carrying
  `data-hidden-from-search="true"` in that case.
- Why this cannot stay extension-only: the group is registered and rendered by
  Firefox's own Settings module, and Bento's `bento.mjs` is not loaded for the
  About pane, so reaching into another module's registered config would depend on
  load order.
- Firefox update risk: a renamed or reshaped `updates` group, a changed meaning of
  `hidden` or `hiddenFromSearch` in `SettingGroup` or in `findInPage.js`, or a
  moved `updatesManagedByOS` setting makes the patch fail to apply or silently
  bring back the false message or the search result. The version line
  (`updateAppInfo`) lives inside the group's `updateApp` box, which upstream already
  hides without an updater, so the About pane shows no version in these builds.
- Regression checks for future updates:
  1. `pnpm run firefox:patches:check` replays the patch on the new base.
  2. In a dev build, open `about:preferences#about` and confirm the page shows
     only the support group: no "Updates" heading, description, or message bar. Search
     Settings for "update" and for "managed by your operating system" and confirm
     neither surfaces Updates text. In the regular DevTools console of that page
     (Cmd+Opt+I), confirm
     `document.querySelector('setting-group[groupid="updates"]').getAttribute("data-hidden-from-search")`
     returns `"true"`.
  3. Re-read `setting-group.mjs` (`willUpdate`, `handleVisibilityChange`),
     `findInPage.js` (the per-group `BASE_SELECTOR` pass, the whole-pane fallback,
     `searchChildNodeIfVisible`) and `about-firefox.mjs` (`updatesManagedByOS`,
     `updateApp`, the `updates` group) for changes to `hidden` or
     `hiddenFromSearch` handling or to which settings the group renders.
  4. Mochitests are not built (`--disable-tests`). In a test-enabled build, run
     `browser_updates_managed_by_os.js` (listed in `browser-srd.toml`) with the
     updater off and on.
- Rollback or migration notes: drop the patch and its `series.json` entry to
  restore upstream behavior. Enabling the updater needs no change here: the
  condition follows `AppConstants.MOZ_UPDATER`.

### Built-In Extension Copy Surface

- Status: Active
- Last updated: 2026-10-14
- Firefox 158.0 review (2026-10-14): `pnpm run import` twice more on the built
  tree is idempotent (identical `snapshot-import-output` digest, then
  `check-import-output` passes with 3 add-ons and 24 patches). Runtime on 158.0:
  `AddonManager` lists Bento Shell 0.0.3, Bento Tools 0.1.11 and uBlock Origin
  1.75.0, all active. The release-mode checks below were not run on 158.0.
- Files or patches:
  - `scripts/install-builtin-addons.mjs`
  - `scripts/install-builtin-addons.test.mjs`
  - `scripts/dev-reload.mjs`
  - `scripts/dev-reload.test.mjs`
  - `scripts/build-mode.mjs`
  - `package.json`
  - `pnpm-lock.yaml`
  - `scripts/import.sh`
  - `scripts/build-bento.sh`
  - `scripts/sync-builtin-addon-symlinks.sh`
  - `extensions/bento-tools/experiments/bento-privacy/**`
  - `extensions/bento-tools/experiments/bento-external-sessions/**`
  - `extensions/bento-shell/experiments/chrome-bridge/**`
- Bento functionality: Bento's independent installer packages its privileged
  built-in extensions into Firefox's `builtin-addons/` runtime location. The copy
  step lets an extension declare a per-extension runtime entry list without
  broadening the copy surface of Bento's own source-based extensions. (uBlock
  Origin is not copied this way any more; see Distribution Add-On below.) Release builds keep
  `MOZ_REQUIRE_SIGNING=1`; Bento-owned privileged add-ons use Firefox's built-in
  location rather than weakening ordinary XPI signature enforcement. Release
  imports copy manifests without the shell's dev-only `dev-reload` command, so
  an imported release manifest differs from its source.
- Vanilla Firefox surface touched or depended on: Firefox built-in add-on
  loading from `browser/extensions`, generated `jar.mn`, generated per-extension
  `moz.build`, and `browser/extensions/moz.build` registration.
- Why this cannot stay extension-only: built-in add-ons must be copied into
  Firefox's source tree before the Firefox build packages them; normal runtime
  WebExtension installation cannot provide Bento's bundled default add-ons.
- Firefox update risk: upstream changes to built-in add-on packaging, jar
  manifest handling, add-on manifest validation, or Firefox's extension
  bootstrap rules can stop bento-tools or bento-shell from loading.
- Regression checks for future updates: run `pnpm run ext:build` and
  `pnpm run import`, confirm `engine/browser/extensions/bento-tools/jar.mn`
  includes the tools experiments and the shell jar includes the chrome bridge, confirm
  launch a fresh build and verify `AddonManager` lists Bento Tools and Bento Shell as
  built-in. Run
  `BENTO_RELEASE=1 pnpm run ext:build && BENTO_RELEASE=1 pnpm run import` and
  confirm `pnpm run release:security-check:shell` passes (no `dev-reload` in the
  imported shell manifest or bundle). A release `pnpm run package` also scans the
  shell add-on in the object directory (`dist/bin/browser` and, on macOS, the app
  bundle, following symlinks); after a Firefox update that changes where `mach
build` installs built-in add-ons, confirm that scan still finds the add-on
  (it fails when it finds none). Running only the source
  overlay helper does not prove this surface is valid because it bypasses
  Bento's branding, built-in add-on installer, patch, and symlink steps.
- Rollback or migration notes: keep the installer in Bento while Bento bundles
  privileged built-in extensions.

### Distribution Add-On (uBlock Origin)

- Status: Active
- Last updated: 2026-11-04
- Files or patches:
  - `extensions/ublock-origin/uBlock0@raymondhill.net.xpi` (the AMO-signed file,
    unmodified) and `extensions/ublock-origin/README.md`
  - `scripts/distribution-addons.mjs`, `scripts/install-builtin-addons.mjs`,
    `scripts/bento-build.mjs`, `scripts/native-build-state.mjs`,
    `scripts/check-import-output.mjs`, `scripts/check-security-invariants.mjs`,
    `scripts/xpi-manifest.mjs`, `scripts/shipped-ublock.mjs`,
    `scripts/validate-bento-artifacts.mjs`, `scripts/check-macos-signing.mjs`
  - `patches/core-ui/21-package-distribution-extensions.patch` (`browser/installer/package-manifest.in`)
  - `extensions/bento-tools/experiments/bento-privacy/api.js` and `schema.json`
    (`grantUBlockPrivateAccess`), `extensions/bento-tools/src/background.ts`;
    the `bento-tools` manifest version was bumped (0.1.16) because the experiment
    schema gained a function
  - `scripts/firefox-compat-registry.mjs` (`extensions.installDistroAddons`,
    `XPIProvider.installDistributionAddons scan`, `XRE_APP_DISTRIBUTION_DIR`,
    `browser/app/distribution moz.build`, `package-manifest distribution folder`,
    `extensions.installedDistroAddon.<id>`, `installDistributionAddon install source`,
    `resource://gre/modules/AddonManager.sys.mjs`,
    `resource://gre/modules/ExtensionPermissions.sys.mjs`, `AddonManager.getAddonByID`,
    `AddonWrapper.reload`, `ExtensionPermissions.get`, `ExtensionPermissions.add`,
    `internal:privateBrowsingAllowed`), and the two module entries' lines in the probe
    list of `src/browser/base/content/bento-shell-mount.js` (the only mount script change)
- Bento functionality: uBlock Origin is installed automatically and the user can
  remove it. Firefox gives built-in add-ons no uninstall permission, so it ships as
  a distribution add-on instead: the import copies the signed XPI into
  `engine/browser/extensions/ublock-origin/` with a generated `moz.build` that puts
  it in the app's `distribution/extensions/` (macOS:
  `Bento.app/Contents/Resources/distribution/extensions/`), and Firefox installs it
  into the profile at startup. Once removed it is not installed again. It updates
  itself from addons.mozilla.org. `bento-tools` allows it in private windows once.
- Vanilla Firefox surface touched or depended on: the `XREAppDist` folder and
  `XPIProvider.installDistributionAddons` / `XPIInstall.installDistributionAddon`
  (the `extensions.installDistroAddons` and `extensions.installedDistroAddon.<id>`
  prefs), the `browser/app/distribution/moz.build` layout, `package-manifest.in`
  (one `#else` branch), and `ExtensionPermissions` with the
  `internal:privateBrowsingAllowed` permission. The build keeps
  `MOZ_REQUIRE_SIGNING=1`, so the add-on must stay signed. No Mozilla official
  build flag is set: `--built-by-mozilla` would install `distribution.ini`, which
  names the build Mozilla official.
- Why this cannot stay extension-only: only a file in the app's distribution folder
  is installed by Firefox without a prompt and with the uninstall permission, and
  that folder must be built and packaged. The private window access needs the
  stored permission, which an experiment can write and an ordinary extension cannot.
- Firefox update risk: a change to where Firefox looks for distribution add-ons, to
  the install-once rule, to how a distribution install is recorded, to
  `ExtensionPermissions`, or to what `package-manifest.in` packages can leave uBlock
  Origin uninstalled, reinstalled after removal, or without private window access.
- Regression checks for future updates: run
  `node scripts/check-firefox-compat.mjs --engine engine` and read the entries above.
  After `pnpm run import`, `check-import-output` compares the engine XPI with the
  repository file. In a built app, confirm
  `Contents/Resources/distribution/extensions/uBlock0@raymondhill.net.xpi` exists.
  Launch a fresh profile (not Marionette, or with `remote.prefs.recommended` false):
  `AddonManager.getAddonByID('uBlock0@raymondhill.net')` is active, not built-in,
  not hidden, and its permissions include uninstall; it is allowed in private
  windows. Uninstall it, relaunch twice: it stays removed. Run the packager
  (`pnpm run package`), then `node scripts/validate-bento-artifacts.mjs`: it fails unless
  the staged app holds `distribution/extensions/uBlock0@raymondhill.net.xpi` with the
  README's SHA-256 (the collected DMG gets the same check in `check-macos-signing.mjs`).
- Rollback or migration notes: to make it a built-in add-on again, restore an
  unpacked `extensions/ublock-origin/` with a `manifest.json`, delete the XPI and
  the patch, and remove the grant. A profile that already installed the distribution
  copy keeps its own `<profile>/extensions/uBlock0@raymondhill.net.xpi`, so a
  rollback needs a profile migration. Likewise a downgrade to a build that bundles it
  registers the built-in copy again, which can bring back one the user removed.

## Private And Internal Firefox Members

The firefox-compat registry lists every Firefox member Bento depends on that is
private or internal upstream: underscore and `on_*` methods, private-field
accessors, prototype patches, lazy chrome globals, module URLs, chrome DOM ids,
the events Firefox dispatches that Bento listens to, and markup contracts. It
also lists the members that code added by a patch calls elsewhere in Firefox. It
lives in `scripts/firefox-compat-registry.mjs`,
a repo-only module that is never shipped, so no browser window parses it. Each
entry records the member, what Bento does with it, where Bento uses it, how it
is detected (probe `R` or engine-only `E`), and where vanilla Firefox
defines it (the version is `BASELINE`, shown in the table header). The table
below is generated; edit the registry, then run
`node scripts/check-firefox-compat.mjs --write-docs`.

- Runtime. The `@bento-firefox-compat` section of
  `src/browser/base/content/bento-shell-mount.js` carries only a compact list
  (ids and a presence check) of the entries marked runtime, plus the probe
  runner, under 10 KB with no call-site, use, or locator text. After Firefox's
  delayed startup, each window probes the list once and logs one
  `console.error('[bento-compat] missing <id>')` per absent member plus one
  `[bento-compat] probed N members on Firefox <platform version>: M missing, D deferred`
  line, where the version is `Services.appinfo.platformVersion` (the Gecko
  version such as `158.0`), not Bento's own app version. It never throws and
  changes no behavior; the guarded hooks keep skipping silently.
  The probe is passive. It reads every property through
  `Object.getOwnPropertyDescriptor` along the prototype chain and never calls
  an accessor, so a lazy window global (`gURLBar`, `PopupNotifications`,
  `PanelUI`, `PanelMultiView`, `DownloadsPanel`, `PlacesUIUtils`, and the rest
  Firefox defines with `defineLazyGetter`, `defineLazyScriptGetter`, or
  `defineESModuleGetters`) stays unloaded. It imports a module only after
  `Cu.isESModuleLoaded(url)` is true. The selected tab and a `<browser>` come
  from native DOM calls (`.tabbrowser-tab[selected]`, `browser`,
  `customElements.get('browser')`), not from the `gBrowser.selectedTab` getter.
  A member whose descriptor exists anywhere on the prototype chain, data or
  accessor, is present: passive means never invoking an accessor, not ignoring
  one (`tab.linkedPanel` is a get/set pair on the `MozTab` prototype). A method
  found as a data property must be a function; one found as an accessor counts
  as present because it cannot be call-checked without running the getter.
  Each entry ends in one of three outcomes: present; missing (the owner or the
  member is absent, including a lazy global with no property at all); or
  deferred (the owner, or a step on the way to it, is still an untriggered
  accessor, a module is not loaded yet, `PrivateDownloadsSubview` before the
  downloads script loads, or the window has not finished delayed startup).
  Deferred is not an error: the entry is probed by a later check once the owner
  has loaded. `window.BentoFirefoxCompat.check()` re-runs it from the Browser
  Toolbox and returns `{ probed, present, missing, deferred }`, the last three
  as id lists. Entries marked engine only have no runtime probe (events,
  markup, fields assigned late, elements that stay inside an `<html:template>`
  until their owner expands them, such as `identity-popup`, members of other
  documents). Look up a logged id in the table below for what Bento does with
  it.
- Replaced members. Bento wraps or shadows some Firefox members, which would
  satisfy a presence probe by themselves. Each patch site calls
  `bentoCompatNoteNative(id, original)` before replacing (registry
  `native: 'note'`) and the probe judges that recorded original, so a missing
  `PopupNotifications._isActiveBrowser` is reported even though Bento's wrapper
  exists. Members Bento only assigns or shadows on instances
  (`tabpanels.splitViewPanels`, the per-tab `splitview` getter) are looked up on
  the prototype instead (`native: 'proto'`).
- Upgrade validation. `pnpm run firefox:compat:engine` greps the `engine/` tree
  for each entry's definition and exits non-zero listing the members that are
  gone, plus modules that are no longer registered. Run it against the target
  source before rebasing patches and again after `pnpm run import`. Add
  `--verbose` for the line each member now has. After an upgrade, update the
  `at` lines and `BASELINE` in the registry module, then regenerate this table.
- Consistency. `pnpm run firefox:compat:check` (also run by
  `scripts/check-firefox-compat.test.mjs` in CI) fails when an entry is
  malformed, a call site named by an entry no longer exists, the mount probe
  list differs from the registry's `R` entries (ids, kinds, module exports), a
  wrapped or overridden runtime entry has no
  `bentoCompatNoteNative` call or prototype lookup, the mount script reaches an
  underscore or `on_*`
  member of a known Firefox global that has no entry, or this table is stale.
  The member scan follows direct access (`gBrowser._x`, `window.gBrowser._x`)
  and a local alias declared as `const gb = window.gBrowser;` (also `let`,
  `var`, or a trailing `??` / `||`) until its block ends by indentation. It does
  not follow destructuring, function parameters, bracket access, or values
  returned by helpers, so give such a use its entry by hand.
- Adding a hook. Add its entry to `scripts/firefox-compat-registry.mjs` in the
  same change, add its id to the mount probe list when its probe is `R`, call
  `bentoCompatNoteNative` before replacing a Firefox member, and regenerate
  this table. A new `addEventListener` for an event Firefox
  dispatches, a new underscore member a patch calls, or a new query parameter
  Bento sends to a Firefox page gets an engine-only entry located at the
  dispatch, definition, or parsing site.
- Not listed. Stable platform APIs (`Services.*`, `PlacesUtils`, `SessionStore`
  calls, `<browser>` navigation such as `loadURI`, XPCOM interface constants
  such as `Ci.nsIWebProgress.NOTIFY_ALL`, the WebExtension API), prefs
  read by name, and the CSS selectors in `bento-shell-mount.css`. Patches are
  covered by `pnpm run firefox:patches:check`; members that code added by a
  patch calls elsewhere in Firefox are listed here.

<!-- prettier-ignore-start -->
<!-- firefox-compat:begin -->

| Member | Kind | Bento use | Used in | Firefox 161.0 source |
| --- | --- | --- | --- | --- |
| `delayedStartupPromise` | member (runtime) | Schedules the compat probes after Firefox finishes delayed startup. | `scheduleBentoFirefoxCompatChecks` | `browser/base/content/browser-init.js:6` |
| `gBrowser.on_visibilitychange` | method (runtime) | No-ops while split view is active so Firefox does not deactivate panel docShells. | `attachTabSelectListener` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:9556` |
| `gBrowser._findTabToBlurTo` | method (runtime) | Excludes panel and other-workspace tabs when Firefox picks the next selected tab. | `attachTabSelectListener` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:7285` |
| `gBrowser.insertBrowser` | method (runtime) | Materializes restored pending panel tabs without selecting them (public since 157; _insertBrowser before). | `materializePanelTab` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3398` |
| `gBrowser.discardBrowser` | method (runtime) | Unloads a pinned tab Firefox restored pending (a real browser, not a lazy one), without force: its own guard refuses the selected, closing, dialog and beforeunload cases. The tab keeps its session state and loads when selected. Since 161 the second argument is an options object ({ forceDiscard = false, renderDiscarded, skipOnClose }, the last two defaulting to forceDiscard); Bento passes none, so the tab gets neither the discarded nor the discarded-skip-on-close attribute, as before. | `attachRestoredPinnedTabUnload` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3568` |
| `MozTabbrowserTab.isEmpty` | member (runtime) | Prototype getter wrapped so a panel browser with no browsingContext reads as not empty. | `attachTabSelectListener` | `browser/components/tabbrowser/content/tab.mjs:348` |
| `MozTabbrowserTab.splitview` | member (runtime) | Prototype getter shadowed per tab with Object.defineProperty to carry the Bento split marker. | `reconcilePanelsSplitView`, `makeSplitViewMarker` | `browser/components/tabbrowser/content/tab.mjs:470` |
| `MozBrowser.prototype.removeProgressListener` | method (runtime) | Swallows NS_ERROR_FAILURE from removing a listener on a browser that is being torn down. | `attachTabSelectListener`, `isStaleWebProgressRemoveError` | `toolkit/content/widgets/browser-custom-element.mjs:997` |
| `gBrowser.showSplitViewPanels` | method (runtime) | Lays the main tab and panel tabs into tabpanels as split-view panels. | `reconcilePanelsSplitView` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:4272` |
| `gBrowser.activeSplitView` | member (runtime) | Getter over the private #activeSplitView field; lists browsers that count as visible. | `patchPopupNotificationsForSplitView` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:540` |
| `gBrowser.on_TabSplitViewActivate` | method (runtime) | Bento dispatches TabSplitViewActivate so Firefox stores its marker in #activeSplitView. | `reconcilePanelsSplitView` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:9625` |
| `gBrowser.on_TabSplitViewDeactivate` | method (runtime) | Bento dispatches TabSplitViewDeactivate with the same marker object (identity check) to clear it. | `reconcilePanelsSplitView`, `forceMainOnlyChromeState` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:9630` |
| `gBrowser.warmupTab` | method (runtime) | Recreates the AsyncTabSwitcher that destroys itself after each tab switch. | `reconcilePanelsSplitView` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:9327` |
| `gBrowser.tabpanels.splitViewPanels` | member (runtime) | Setter marks panel ids as split-view panels (class, column attribute, [splitview], listeners). | `reconcilePanelsSplitView`, `forceMainOnlyChromeState` | `toolkit/content/widgets/tabbox.js:533` |
| `gBrowser.tabpanels.removeTabsFromSplitview` | method (runtime) | Removes departing tabs from the split view and strips their split-view panel classes. | `reconcilePanelsSplitView`, `forceMainOnlyChromeState` | `toolkit/content/widgets/tabbox.js:560` |
| `gBrowser.tabpanels.handleEvent` | method (runtime) | Bento removes tabpanels itself as the click/focus listener Firefox registers on each panel's browser container (removeEventListener with the tabpanels object, which dispatches to handleEvent). | `reconcilePanelsSplitView` | `toolkit/content/widgets/tabbox.js:543` |
| `tabpanels split-view-panel classes` | source (engine only) | Bento styles and cleans .split-view-panel, .split-view-panel-active and the column attribute. | `reconcilePanelsSplitView`, `forceMainOnlyChromeState` | `toolkit/content/widgets/tabbox.js:536` |
| `tabpanels [splitview] attribute` | source (engine only) | setSplitViewActive toggles [splitview]; Bento CSS and on_visibilitychange read it. | `forceMainOnlyChromeState`, `attachTabSelectListener` | `toolkit/content/widgets/tabbox.js:610` |
| `split-view-footer element` | source (engine only) | showSplitViewPanels inserts a footer into each panel; Bento hides it with a mount stylesheet rule. | `src/browser/base/content/bento-shell-mount.css#split-view-footer` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:4298` |
| `#navigator-toolbox[fullscreenShouldAnimate]` | source (engine only) | The sidebar push's colour transition on the toolbar surfaces replaces their transition list, so it skips #navigator-toolbox while Firefox's fullscreen reveal (`transition: 0.8s margin-top` on this attribute, set by browser-fullScreenAndPointerLock.js) runs. | `src/browser/base/content/bento-shell-mount.css#fullscreenShouldAnimate` | `browser/themes/shared/browser-shared.css:221` |
| `:root[sessionrestored]` | source (engine only) | The Bento bookmarks toolbar's show and hide motion waits for it, as Firefox's own toolbar slide does, so a toolbar that is already open at startup, and the swap from Firefox's toolbar when the manager turns on, land without motion. browser-init.js sets it once every window has been restored. | `src/browser/base/content/bento-shell-mount.css#sessionrestored` | `browser/base/content/browser-init.js:742` |
| `:root[inFullscreen]` | source (engine only) | The Bento bookmarks toolbar floats over the panel column and #bento-strip-container reserves its room; in a fullscreen window Firefox pulls the whole toolbox off screen with a negative margin and the content takes the window, so the stylesheet reserves nothing while the root carries it. | `src/browser/base/content/bento-shell-mount.css#inFullscreen` | `browser/base/content/browser-fullScreenAndPointerLock.js:442` |
| `#navigator-toolbox[tabs-hidden]` | source (engine only) | The mode flip fade skips the native tab strip (#tabbrowser-tabs) only while Firefox marks the toolbox tabs-hidden, which TabBarVisibility.update() sets from the hidden-tabs state Bento turns on; a profile that shows the strip keeps the fade there. | `src/browser/base/content/bento-chrome-theme.css#tabs-hidden` | `browser/components/tabbrowser/content/tab-bar-visibility.js:36` |
| `.browserSidebarContainer panel container` | source (engine only) | Every tab keeps a .browserSidebarContainer in #tabbrowser-tabpanels; the mode flip fade gives the ones that are neither selected nor split no transitions (hundreds of invisible elements with many tabs). | `src/browser/base/content/bento-chrome-theme.css#browserSidebarContainer` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3277` |
| `tabpanels .deck-selected class` | source (engine only) | The tabpanels deck marks the selected panel container .deck-selected; the mode flip fade keeps the selected container (and .split-view-panel and .split-view-panel-active ones) out of its exclusion. | `src/browser/base/content/bento-chrome-theme.css#deck-selected` | `toolkit/content/widgets/tabbox.js:226` |
| `#tabbrowser-arrowscrollbox` | source (engine only) | The native tab strip's arrowscrollbox, whose shadow-tree overflow arrows take their icon fill from the inherited --toolbarbutton-icon-fill. Bento sets that property from the registered --bento-arrow-fill on this element so the arrows fade with the mode flip (a profile that shows the strip). | `src/browser/base/content/bento-chrome-theme.css#tabbrowser-arrowscrollbox` | `browser/base/content/navigator-toolbox.inc.xhtml:60` |
| `.browserContainer panel structure` | source (engine only) | Bento finds a panel browser as :scope > .browserContainer browser inside the tab panel. | `reconcilePanelsSplitView`, `getLivePanelBrowser` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3274` |
| `gBrowser.tabpanels` | member (runtime) | The #tabbrowser-tabpanels element hosting every panel; attachTabSelectListener waits for it. | `attachTabSelectListener`, `reconcilePanelsSplitView` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:244` |
| `gBrowser.tabContainer` | member (runtime) | Receives TabSelect/TabOpen listeners; attachTabSelectListener waits for it. bento-tab-state observes its subtree for the crashed attribute and listens to its TabOpen to record each tab's creation kind. | `attachTabSelectListener`, `extensions/bento-tools/experiments/bento-tab-state/api.js#tabContainer` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:240` |
| `MozTabbrowserTab.linkedPanel` | member (runtime) | Id of the tab panel (a get/set accessor on the MozTab prototype); Bento resolves it with getElementById to reach the panel DOM. It is empty on a lazy (discarded or not yet restored) tab, which bento-tab-state tests before it reads the tab browser, as Firefox's tabs API does for `discarded`, and which the session merge requires before it sets an imported icon (a tab that has a panel shows its own page's icon). | `reconcilePanelsSplitView`, `getLivePanelBrowser`, `extensions/bento-tools/experiments/bento-tab-state/api.js#linkedPanel`, `extensions/bento-tools/experiments/bento-external-sessions/api.js#linkedPanel` | `toolkit/content/widgets/tabbox.js:851` |
| `Element.prototype.moveBefore` | method (runtime) | Re-parents #tabbrowser-tabbox and #bento-side-panel-host at startup without recreating the frameloader of the first tab browser (no pref gate in 154); insertBefore is the fallback. | `moveNodeBefore` | `dom/webidl/ParentNode.webidl:34` |
| `MozBrowser.connectedMoveCallback` | source (engine only) | moveBefore on a browser element ends in this no-op callback instead of destruct() and construct(). | `moveNodeBefore` | `toolkit/content/widgets/browser-custom-element.mjs:438` |
| `XULFrameElement UnbindFromTree IsMove` | source (engine only) | UnbindFromTree keeps the frameloader when the unbind is a move; insertBefore and appendChild destroy it. | `moveNodeBefore` | `dom/xul/XULFrameElement.cpp:165` |
| `gBrowser.addTrustedTab` | method (runtime) | Opens privileged URLs (about:preferences, devtools toolbox) that tabs.create rejects; the window handover opens the blank tab that holds a closing window open (null when the tab cannot be made). | `openTrustedAddrbarNewTab`, `openDevtoolsPanelFor`, `handOverTabsBeforeClose`, `openFirefoxSearchSettings` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3743` |
| `gBrowser.addTab` | method (runtime) | Creates the tab behind a new panel with the add-as-panel marker URL. | `addNewPanel` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3866` |
| `gBrowser.getTabForBrowser` | method (runtime) | Maps a panel browser to its tab; patch 04 uses it to inspect the right-clicked panel, a page's window.close() uses it to name the tab that asked, bento-tab-state names the tab a location change belongs to, and BentoKeyParent accepts a key message only from a tab of its window. | `getTabForPanelHistoryBrowser`, `installInspectInPanelMenuItems`, `notePageClose`, `patches/core-ui/04-inspect-panel-browser.patch#getTabForBrowser`, `extensions/bento-tools/experiments/bento-tab-state/api.js#getTabForBrowser`, `src/browser/actors/BentoKeyParent.sys.mjs#getTabForBrowser` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:1475` |
| `gBrowser.selectedBrowsers` | member (runtime) | Patch 11 lets DOM fullscreen requests come from any browser active in the split. shownBrowsers hands the Bookmarks view the browsers the window shows (the selected browser alone outside a split view): isTabDialogShowing checks each for a showing tab dialog, and isPageContainerShown tells a dialog of a shown tab from one of a background tab. | `patches/core-ui/11-dom-fullscreen-splitview-browser.patch#selectedBrowsers`, `shownBrowsers` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:695` |
| `gBrowser.moveTabBefore` | method (runtime) | Sidebar drag-reorder; skips the moveTabTo path that reads element.splitview. | `handleTabMoveTitle` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:8253` |
| `gBrowser.moveTabAfter` | method (runtime) | Sidebar drag-reorder; skips the moveTabTo path that reads element.splitview. | `handleTabMoveTitle` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:8276` |
| `gBrowser.replaceTabWithWindow` | method (runtime) | Hides Bento's split-view markers while Firefox picks the element it hands a torn-out window (aTab.splitview ?? aTab). | `hideBentoSplitViewMarkers` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:7939` |
| `gBrowser.replaceTabsWithWindow` | method (runtime) | Same as replaceTabWithWindow for the context-menu and multi-select tear-out (contextTab.splitview ?? contextTab). | `hideBentoSplitViewMarkers` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:7980` |
| `getTabToAdopt XULElement` | source (engine only) | The new window adopts its first tab only when the window argument is a XUL element, so a Bento marker object makes the adoption silently fail. | `hideBentoSplitViewMarkers` | `browser/base/content/browser-init.js:88` |
| `gBrowser.adoptTab` | method (runtime) | Moves a closing window's live tabs into a window that stays open (the docShell swap behind tabs.move; the tab id is kept). Returns the new tab, or null when the swap is refused, after removing the empty twin it made (the tab's id and custom values went to the twin). | `handOverTabsBeforeClose` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:8687` |
| `swapBrowsersAndCloseOther closeWindow` | source (engine only) | Adopting the last tab of a window closes that window from inside adoptTab (window.close(), so DOMWindowClose again) and returns before TabClose, which a DevTools toolbox moves with. The handover keeps a blank selected tab in the closing window so no adoption is its last tab. A pending tab is moved by state, which drops its custom tab values. It returns false for a private or Fission mismatch, a non-remote source tab (the twin is remote), a closing source tab, or a source tabbrowser whose window is closing; the handover rules out all but the last, which is only set once the last tab is already gone. | `handOverTabsBeforeClose` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:7603` |
| `SessionStore adoptedTab custom values` | source (engine only) | SessionStore moves a tab's custom values to the adopting twin on TabOpen, so the handover value is written after adoptTab and a refused adoption (which removes the twin) takes them away. Restoring a pending tab's state without extData deletes them, so the mount copies them back. | `handOverTabsBeforeClose` | `browser/components/sessionstore/SessionStore.sys.mjs:1617` |
| `FrameLoader.prototype.requestTabStateFlush` | method (runtime) | adoptTab makes SessionStore flush the old browser and copy its cached state to the twin, and the flush promise belongs to the closing window, so the copy never ran. For the adoptTab call the old frame loader shadows this method with one that returns a promise of the surviving window settling with the original, and the shadow is deleted afterwards (the prototype's method is not touched). | `adoptTabInto` | `dom/chrome-webidl/FrameLoader.webidl:70` |
| `TabStateFlusher.flush requestTabStateFlush` | source (engine only) | TabStateFlusher.flush(browser) takes the promise from browser.frameLoader.requestTabStateFlush() and races it, which is why handing out a promise of another window from there reaches SessionStore's move handler. | `adoptTabInto` | `browser/components/sessionstore/TabStateFlusher.sys.mjs:43` |
| `SessionStore onMoveToNewWindow flush` | source (engine only) | On TabClose with adoptedBy, SessionStore flushes the old browser and, in the promise's then, copies its cached tab state (session history) to the adopting twin. A flush that never settles leaves the adopted tab without history in SessionStore until it navigates. | `adoptTabInto` | `browser/components/sessionstore/SessionStore.sys.mjs:3246` |
| `moz-src:///browser/components/sessionstore/SessionSaver.sys.mjs` | module (runtime) | The write behind a handover: SessionSaver.run() saves the session at once (SessionStore itself waits 2 to 15 s after a close). | `getSessionSaver` | `browser/components/sessionstore/SessionSaver.sys.mjs:384` |
| `SessionSaver.run` | source (engine only) | The only call that writes the session now. After a window handover the surviving window calls it once SessionStore has copied the adopted tabs state, so a crash seconds after the close does not lose tabs that no earlier write held. Called during shutdown it still writes, so Bento skips it once a quit has started. | `saveSessionAfterHandover` | `browser/components/sessionstore/SessionSaver.sys.mjs:133` |
| `DOMWindowClose` | source (engine only) | Chrome-only event the window receives before a script close (window.close(), windows.remove, Cmd+Shift+W after WindowIsClosing) tears it down, and on a quit. Nothing after it can cancel the close once it passes, so the window's live tabs are handed to a window that stays here. | `attachWindowCloseHandover`, `handOverTabsBeforeClose` | `dom/base/nsGlobalWindowOuter.cpp:6123` |
| `BrowserElementParent DOMWindowClose` | source (engine only) | A tab's window.close() reaches the chrome window as a DOMWindowClose that bubbles from the browser element and is not cancelable. Bento acts only on one targeted at the window; notePageClose records the tab that asked, which is not handed over when the tabbrowser then closes the window for it (the window's only tab). | `notePageClose`, `handOverTabsBeforeClose` | `toolkit/actors/BrowserElementParent.sys.mjs:25` |
| `window.onclose WindowIsClosing` | source (engine only) | The OS close button dispatches a cancelable close event, answered by window.onclose = WindowIsClosing (closing-tabs warning, beforeunload prompts). Bento adds its own listener after that handler and acts only when the event is not already cancelled. | `attachWindowCloseHandover`, `handOverTabsBeforeClose` | `browser/base/content/browser-main.js:44` |
| `remote <browser> key events reach the parent first` | source (engine only) | The chrome process sees a key event for a remote <browser> before that browser's document does: EventStateManager dispatches it in the parent, with the <browser> element as event.target, and only then forwards it to the child with SendRealKeyEvent. The capture-phase Esc listener relies on this to skip an Esc aimed at the Settings or command palette frame (event.target.id) and leave it to that document; if the order changed, it would either miss the frame or consume Esc for every stage. | `attachPaletteEscListener` | `dom/events/EventStateManager.cpp:2314` |
| `DOMWillOpenModalDialog` | source (engine only) | Chrome-only bubbling event that PromptParent fires on the prompting <browser> (on its Window for a prompt in this process) just before a prompt opens, the Leave page prompt of a tab or window close included. Tab-modal prompts are drawn inside the page's .browserSidebarContainer, which the Bookmarks view hides, so the window listens in the capture phase and, for a browser the window shows, closes the view at once (no fade) and cancels a pending open; the event comes before the dialog exists, so a focus still in the view goes back to the opener before the dialog records the focused element (SubDialogManager._topLevelPrevActiveElement). A prompt of a background tab is left alone and looked at again after the event: tabbrowser's own capture listener for it (Tabbrowser.sys.mjs) selects the tab of a Leave page prompt right after Bento's, firing TabSelect before TabDialogBox sets tabDialogShowing, so by the second look that tab is shown and has the attribute. | `attachBookmarksViewDialogListener`, `closeBookmarksViewForDialog` | `browser/actors/PromptParent.sys.mjs:207` |
| `dialogopen` | source (engine only) | Bubbling event SubDialog dispatches on a dialog's overlay once it is sized and shown, after TabDialogBox set tabDialogShowing. Every tab dialog fires it, also those that fire no DOMWillOpenModalDialog (print preview, share, screenshots), so the Bookmarks view closes for any dialog whose overlay sits in the .browserSidebarContainer of a browser the window shows. A window-level dialog (gDialogBox) is outside that container and leaves the view open, and so does a dialog of a background tab. | `attachBookmarksViewDialogListener`, `closeBookmarksViewForDialog` | `toolkit/modules/SubDialog.sys.mjs:539` |
| `SubDialogManager._topLevelPrevActiveElement` | source (engine only) | SubDialogManager.open records document.activeElement when its first dialog opens and focuses it again when the last one closes. The Bookmarks view closes for DOMWillOpenModalDialog before that record, and gives a focus still in its frame back to the opener first: the frame is display:none by then, and a record of it would leave the focus on nothing once the prompt is answered. If Firefox records the element later or elsewhere, check that answering an alert() that closed the view leaves the focus on the page. | `hideBookmarksView`, `closeBookmarksViewForDialog` | `toolkit/modules/SubDialog.sys.mjs:1074` |
| `nsSubDocumentFrame.PropagateIsUnderHiddenEmbedderElement` | source (engine only) | A frame whose embedder has no layout box (display:none) has BrowsingContext.isUnderHiddenEmbedderElement set, and nsIFrame::IsVisibleConsideringAncestors makes its elements unfocusable; nsSubDocumentFrame::Init clears it when the embedder is laid out again. The Bookmarks view's reveal reads the host's layout (getBoundingClientRect) before it sends the show, so the cleared state reaches the view's process ahead of the show and its search field can take the focus. If the clearing moves out of frame construction, the field can stay blank on open. | `showBookmarksView` | `layout/generic/nsSubDocumentFrame.cpp:183` |
| `tabDialogShowing` | source (engine only) | Attribute on a <browser> while its TabDialogBox has a dialog open, tab-modal prompts and content prompts included: _onFirstDialogOpen sets it when the first dialog opens and _onLastDialogClose removes it with the last. Firefox reads it for the selected browser the same way (popup notification suppression, tab-switch focus). The Bookmarks view refuses to open while a browser the window shows has it, cancels a pending open at its reveal, and closes when a tab that has it is selected (TabSelect) or joins the split view, because the prompt is drawn in the .browserSidebarContainer that the view hides. Firefox focuses an existing dialog on selection and fires no dialog event for it. | `isTabDialogShowing` | `browser/base/content/browser.js:4607` |
| `TabDialogBox._containerFor` | source (engine only) | Where a tab dialog is drawn: appended to browser.closest('.browserSidebarContainer, .webextension-popup-stack, .sidebar-browser-stack'). The Bookmarks view hides every .browserSidebarContainer under its host, so a dialog there is invisible; closeBookmarksViewForDialog tells that container from a window-level dialog by the same selector, and isPageContainerShown compares it with the container of each browser the window shows. If Firefox draws page prompts elsewhere, the view would stay open over them or close for dialogs it does not hide. | `closeBookmarksViewForDialog`, `isPageContainerShown` | `browser/base/content/browser.js:4475` |
| `gFissionBrowser` | source (engine only) | A window runs with Fission or without; swapBrowsersAndCloseOther refuses to swap a tab between the two, so a window in another mode is not chosen to take tabs. | `findHandoverSurvivor` | `browser/base/content/browser.js:691` |
| `gDialogBox.isOpen` | member (runtime) | A window-modal dialog is up in the candidate window (the closing-tabs warning is one): the window may be about to close, so it takes no tabs. | `findHandoverSurvivor` | `browser/base/content/browser.js:4783` |
| `MozBrowser.prototype.docShellIsActive` | member (runtime) | Bento forces panel docShells active after Firefox deactivates them. | `reconcilePanelsSplitView` | `toolkit/content/widgets/browser-custom-element.mjs:533` |
| `MozBrowser.prototype.renderLayers` | member (runtime) | Bento re-enables layer rendering for panel browsers after a failed split-view layout. | `reconcilePanelsSplitView` | `toolkit/content/widgets/browser-custom-element.mjs:550` |
| `MozBrowser.prototype.preserveLayers` | method (runtime) | Called before deactivating a panel docShell so it repaints without a blank frame. | `reconcilePanelsSplitView` | `toolkit/content/widgets/browser-custom-element.mjs:961` |
| `MozBrowser.prototype.messageManager` | member (runtime) | Loads Bento frame scripts into extension and panel browsers. | `installPanelNavigatorTooltipFrameScript`, `ensurePanelScrollFrameScript`, `postToWelcomePage` | `toolkit/content/widgets/browser-custom-element.mjs:591` |
| `MozBrowser.prototype.contentTitle` | member (runtime) | The title-IPC handler reads frame.contentTitle after pagetitlechanged. | `attachPaletteCloseListener` | `toolkit/content/widgets/browser-custom-element.mjs:684` |
| `MozBrowser.prototype.getInPermitUnload` | method (runtime) | Says synchronously whether a tab is answering a beforeunload check. permitUnload throws when asked again, so a close repeated meanwhile hands nothing over and such a window takes no tabs. | `isCheckingUnload` | `toolkit/content/widgets/browser-custom-element.mjs:1728` |
| `MozBrowser.mIconURL` | member (runtime) | Panel header favicon fallback reads the browser mIconURL field. | `createPanelHeader` | `toolkit/content/widgets/browser-custom-element.mjs:144` |
| `MessageManager.loadFrameScript` | source (engine only) | Bento injects data: URL frame scripts into its own extension frames and panel browsers. | `ensurePanelScrollFrameScript`, `installPanelNavigatorTooltipFrameScript`, `SHELL_ACTION_FRAME_SCRIPT_URL`, `SETTINGS_PALETTE_SHOW_FRAME_SCRIPT_URL`, `WELCOME_HANDOFF_FRAME_SCRIPT_URL` | `dom/chrome-webidl/MessageManager.webidl:368` |
| `pagetitlechanged` | source (engine only) | Chrome-only bubbling event on the embedding <browser>; the title-IPC control plane. | `attachPaletteCloseListener` | `dom/ipc/WindowGlobalParent.cpp:585` |
| `PopupNotifications._isActiveBrowser` | method (runtime) | Also accepts browsers of split-view panel tabs so panel-originated popups show. | `patchPopupNotificationsForSplitView` | `toolkit/modules/PopupNotifications.sys.mjs:1666` |
| `PanelUI.ensureReady` | method (runtime) | Builds the app menu before Bento anchors it to a sidebar footer button. | `openNativeAppMenuFromSidebar` | `browser/components/customizableui/content/panelUI.js:560` |
| `PanelUI.panel` | member (runtime) | The app menu popup element, created from kElements during PanelUI.init. | `openNativeAppMenuFromSidebar` | `browser/components/customizableui/content/panelUI.js:112` |
| `PanelUI.show` | method (runtime) | Fallback that opens the app menu when no sidebar anchor can be built. | `openNativeAppMenuFromSidebar` | `browser/components/customizableui/content/panelUI.js:351` |
| `PanelUI.hide` | method (runtime) | Toggles the app menu closed when its sidebar button is clicked again. | `openNativeAppMenuFromSidebar` | `browser/components/customizableui/content/panelUI.js:386` |
| `PanelUI._ensureShortcutsShown` | method (runtime) | Refreshes keyboard-shortcut labels before the app menu opens (optional call). | `openNativeAppMenuFromSidebar` | `browser/components/customizableui/content/panelUI.js:1403` |
| `PanelMultiView.openPopup` | method (runtime) | Opens native panels (app menu, downloads, identity) at a sidebar anchor. | `openNativeAppMenuFromSidebar`, `openNativeDownloadsPanelFromSidebar`, `openNativeIdentityPopupForSidebar` | `browser/components/customizableui/PanelMultiView.sys.mjs:393` |
| `PanelMultiView.hidePopup` | method (runtime) | Closes other open panels before the identity popup opens. | `openNativeIdentityPopupForSidebar` | `browser/components/customizableui/PanelMultiView.sys.mjs:417` |
| `DownloadsButton.getAnchor` | method (runtime) | Automatic downloads panel opens anchor to a sidebar fallback element placed over the Downloads footer button from the edges the shell reports. | `patchDownloadsButtonAnchorForSidebar` | `browser/components/downloads/content/indicator.js:100` |
| `DownloadsButton.releaseAnchor` | method (runtime) | Removes the sidebar fallback anchor when Firefox releases the downloads anchor. | `patchDownloadsButtonAnchorForSidebar` | `browser/components/downloads/content/indicator.js:113` |
| `DownloadsPanel.initialize` | method (runtime) | Initializes the downloads panel before Bento opens it from the sidebar. | `openNativeDownloadsPanelFromSidebar` | `browser/components/downloads/content/downloads.js:79` |
| `DownloadsPanel.panel` | member (runtime) | The downloads popup element Bento anchors to the sidebar. | `openNativeDownloadsPanelFromSidebar` | `browser/components/downloads/content/downloads.js:174` |
| `DownloadsPanel.isPanelShowing` | member (runtime) | Detects an already open downloads panel to focus it instead of reopening. | `openNativeDownloadsPanelFromSidebar` | `browser/components/downloads/content/downloads.js:234` |
| `DownloadsPanel.showPanel` | method (runtime) | Fallback that opens the downloads panel natively when no sidebar anchor exists. | `openNativeDownloadsPanelFromSidebar` | `browser/components/downloads/content/downloads.js:185` |
| `DownloadsPanel._focusPanel` | method (runtime) | Focuses the downloads panel after it opens (optional call). | `openNativeDownloadsPanelFromSidebar` | `browser/components/downloads/content/downloads.js:569` |
| `DownloadsPanel._openedManually` | source (engine only) | Field set before initialize() to mimic a manual open; showPanel assigns it, so no runtime probe. | `openNativeDownloadsPanelFromSidebar` | `browser/components/downloads/content/downloads.js:190` |
| `DownloadsPanel._preventFocusRing` | source (engine only) | Field set before initialize() to suppress the focus ring; showPanel assigns it, so no runtime probe. | `openNativeDownloadsPanelFromSidebar` | `browser/components/downloads/content/downloads.js:191` |
| `DownloadsView.loading` | member (runtime) | Bento waits for the downloads view to finish loading before opening the panel. | `waitForDownloadsViewReady` | `browser/components/downloads/content/downloads.js:756` |
| `DownloadsView._visibleViewItems` | member (runtime) | Map of visible download items; Bento refreshes each before showing the panel. | `openNativeDownloadsPanelFromSidebar` | `browser/components/downloads/content/downloads.js:771` |
| `PrivateDownloadsSubview.openWhenReady` | method (runtime) | Shows the private-downloads choice subview when the sidebar opens the panel. | `openPrivateDownloadsChoiceIfNeeded` | `browser/components/downloads/content/downloads.js:1838` |
| `gIdentityHandler._initializePopup` | method (runtime) | Builds the identity popup before Bento anchors it to the sidebar (optional call). | `openNativeIdentityPopupForSidebar` | `browser/base/content/browser-siteIdentity.js:206` |
| `gIdentityHandler._identityPopup` | member (runtime) | The identity popup element (falls back to getElementById when absent). | `openNativeIdentityPopupForSidebar` | `browser/base/content/browser-siteIdentity.js:254` |
| `gIdentityHandler.refreshIdentityPopup` | method (runtime) | Refreshes the identity popup contents for the selected tab (optional call). | `openNativeIdentityPopupForSidebar` | `browser/base/content/browser-siteIdentity.js:1037` |
| `gURLBar.view` | member (runtime) | Bento closes the native urlbar results view when its own address bar opens. | `closeNativeUrlbarPopup` | `browser/components/urlbar/content/UrlbarInputBase.mjs:476` |
| `gURLBar.view.close` | method (runtime) | Closes the native urlbar results view (optional call). | `closeNativeUrlbarPopup` | `browser/components/urlbar/content/UrlbarView.mjs:699` |
| `gURLBar.untrimmedValue` | member (runtime) | Sidebar address row shows the urlbar display value for the selected tab. | `readSidebarAddressDisplayUrl` | `browser/components/urlbar/content/UrlbarInputBase.mjs:3160` |
| `gURLBar.value` | member (runtime) | Fallback display value for the sidebar address row. | `readSidebarAddressDisplayUrl` | `browser/components/urlbar/content/UrlbarInputBase.mjs:3152` |
| `OpenBrowserWindow` | method (runtime) | Opens an unsynced window; the options bag reaches BrowserWindowTracker.openWindow (patch window-sync/01). | `bentoSyncedWindow` | `browser/base/content/browser.js:1756` |
| `gContextMenu.linkURL` | source (engine only) | Open in New Panel reads the right-clicked link from the global context menu object. | `installOpenInNewPanelMenuItem` | `browser/base/content/nsContextMenu.sys.mjs:250` |
| `gContextMenu.onLink` | source (engine only) | Open in New Panel shows only for link targets. | `installOpenInNewPanelMenuItem` | `browser/base/content/nsContextMenu.sys.mjs:261` |
| `gContextMenu.browser` | source (engine only) | Resolves the panel container the context menu opened in; patch 04 resolves its tab. | `installOpenInNewPanelMenuItem`, `installInspectInPanelMenuItems` | `browser/base/content/nsContextMenu.sys.mjs:300` |
| `gContextMenu.targetIdentifier` | source (engine only) | Content DOM reference passed to the devtools inspector for Inspect in Panel. | `installInspectInPanelMenuItems` | `browser/base/content/nsContextMenu.sys.mjs:275` |
| `PlacesUIUtils.lastContextMenuTriggerNode` | member (runtime) | Trigger node of the Places context menu, used to read managed-bookmark URLs. | `installOpenInNewPanelBookmarkMenuItem` | `browser/components/places/PlacesUIUtils.sys.mjs:358` |
| `placesContext._view` | source (engine only) | placesContextShowing stashes the resolved view on the menupopup; Bento reads its selectedNode. | `installOpenInNewPanelBookmarkMenuItem` | `browser/components/places/PlacesUIUtils.sys.mjs:1497` |
| `searchBookmarks` | source (engine only) | Bento injects a search box into the native bookmarks sidebar and calls its filter function. | `runNativeBookmarksSearch` | `browser/components/places/content/bookmarksSidebar.js:140` |
| `bookmarks-view` | source (engine only) | Tree of the native bookmarks sidebar document that Bento re-queries. | `runNativeBookmarksSearch` | `browser/components/places/content/bookmarksSidebar.xhtml:58` |
| `sidebar-search-container` | source (engine only) | Container in the bookmarks sidebar document that receives Bento’s search box. | `runNativeBookmarksSearch` | `browser/components/places/content/bookmarksSidebar.xhtml:51` |
| `search-box` | source (engine only) | Native bookmarks sidebar search input that Bento replaces. | `runNativeBookmarksSearch` | `browser/components/places/content/bookmarksSidebar.xhtml:52` |
| `moz-input-text --input-background-color` | source (engine only) | The History sidebar's moz-input-search fills its shadow input from --input-background-color (with --input-border, --input-border-radius, --input-search-border-radius, --input-min-height and the icon sizes); Bento's sheet cannot reach that shadow root, so it sets these names on the host. The 160 sheets do not read the --input-text-* names Bento set before (the release that dropped them is unknown; the field was already dark on 159.0.1), which left the field dark grey in light mode. Patch core-ui/12 sets the same names in preferences.css for the Settings and Site Data search fields. | `src/browser/base/content/bento-chrome-theme.css#--input-background-color`, `patches/core-ui/12-center-native-preferences.patch#--input-search-border-radius` | `toolkit/content/widgets/moz-input-text/moz-input-text.css:13` |
| `browser` | element (runtime) | Root hbox that holds the Bento host elements added by patch chrome-layout/01. | `attachSidebarChromeDivider` | `browser/base/content/browser-box.inc.xhtml:5` |
| `tabbrowser-tabbox` | element (runtime) | Tabbox that holds tabpanels; Bento tags it as the main panel when no side panels exist. | `unifyMainWithStrip`, `configureSidePanelOnce` | `browser/base/content/browser-box.inc.xhtml:29` |
| `sidebar` | element (runtime) | Native sidebar <browser>; Bento themes the documents loaded in it. | `syncNativeSidebarChromeTheme`, `attachNativeSidebarChromeThemeSync`, `syncAboutThemeSidebar` | `browser/base/content/browser-box.inc.xhtml:25` |
| `sidebar-box` | element (runtime) | Native Bookmarks/History sidebar container; Bento drives its width, persistence and splitter feedback. | `attachNativeSidebarSplitterFeedback` | `browser/base/content/browser-box.inc.xhtml:12` |
| `sidebar-splitter` | element (runtime) | Native sidebar splitter whose resize behavior Bento replaces. | `attachNativeSidebarSplitterFeedback` | `browser/base/content/browser-box.inc.xhtml:28` |
| `navigator-toolbox` | element (runtime) | Native toolbox whose separators and offsets Bento adjusts. | `attachSidebarChromeDivider` | `browser/base/content/navigator-toolbox.inc.xhtml:5` |
| `nav-bar` | element (runtime) | Native navigation toolbar; Bento aligns its controls with the Bento sidebar. While the Bookmarks view is open it stays laid out, visible and effect-free as the strip that carries the window controls, and every child but the button box is hidden with visibility, at once (no transition). | `attachToolbarNavigationAlignment`, `getPanelNavigatorToolbarTarget`, `src/browser/base/content/bento-shell-mount.css#bento-bookmarks-view` | `browser/base/content/navigator-toolbox.inc.xhtml:109` |
| `titlebar-buttonbox-container` | source (engine only) | The window controls inside #nav-bar (the nav-bar copy of titlebar-items.inc.xhtml). The Bookmarks view hides every other child of #nav-bar and keeps this one visible and effect-free: macOS draws the traffic lights itself and Gecko positions them from the rects of the window buttons in the .titlebar-buttonbox inside, so hiding or fading this box, #nav-bar or #navigator-toolbox, or giving an ancestor opacity, a transform, a translate or a filter, makes them leave the window. If Firefox renames the class, the view would hide the controls. | `src/browser/base/content/bento-shell-mount.css#titlebar-buttonbox-container` | `browser/base/content/titlebar-items.inc.xhtml:5` |
| `nav-bar-customization-target` | element (runtime) | Toolbar item container observed for placement changes. | `attachToolbarNavigationAlignment`, `getPanelNavigatorToolbarTarget` | `browser/base/content/navigator-toolbox.inc.xhtml:127` |
| `urlbar` | element (runtime) | Native urlbar; Bento intercepts pointer and focus events on it and opens its own address overlay. | `attachTopUrlbarModalListener` | `browser/base/content/navigator-toolbox.inc.xhtml:165` |
| `urlbar-input` | source (engine only) | Native urlbar text input; Bento blurs it and opens its own address overlay instead. | `attachTopUrlbarModalListener` | `browser/components/urlbar/content/UrlbarInputBase.mjs:458` |
| `stop-reload-button` | source (engine only) | Native toolbar button positioned with the back/forward cluster; user-customizable, so no runtime probe. | `attachToolbarNavigationAlignment` | `browser/base/content/navigator-toolbox.inc.xhtml:142` |
| `back-button` | source (engine only) | Native back button aligned with the Bento sidebar edge; user-customizable, so no runtime probe. | `attachToolbarNavigationAlignment` | `browser/base/content/navigator-toolbox.inc.xhtml:128` |
| `forward-button` | source (engine only) | Native forward button aligned with the Bento sidebar edge; user-customizable, so no runtime probe. | `attachToolbarNavigationAlignment` | `browser/base/content/navigator-toolbox.inc.xhtml:135` |
| `identity-box` | element (runtime) | Native identity box that Bento reads for security state. | `readSidebarAddressSecurity` | `browser/base/content/navigator-toolbox.inc.xhtml:216` |
| `identity-icon` | element (runtime) | Native identity icon read for the sidebar security button. | `readSidebarAddressSecurity` | `browser/base/content/navigator-toolbox.inc.xhtml:230` |
| `identity-icon-label` | element (runtime) | Native identity label read for the sidebar security button. | `readSidebarAddressSecurity` | `browser/base/content/navigator-toolbox.inc.xhtml:231` |
| `identity-popup` | source (engine only) | Native identity panel that Bento opens at a sidebar anchor. It sits inside template-identity-popup until gIdentityHandler._initializePopup() expands it, which Bento calls first. | `openNativeIdentityPopupForSidebar` | `browser/components/controlcenter/content/identityPanel.inc.xhtml:5` |
| `PersonalToolbar` | element (runtime) | Native bookmarks toolbar aligned with the panel strip start edge. The Bookmarks view removes it (display: none) so the toolbar strip is one row. While the Bookmarks manager is on in a regular window it also holds the Bento bookmarks toolbar: Bento appends #bento-bookmarks-toolbar-host as its last child (skipintoolbarset), watches its collapsed and hidden attributes to create that host when the toolbar first shows, and bento-shell-mount.css hides its bookmark items, takes the toolbar out of flow as a rounded strip over the panel column (its room reserved on #bento-strip-container) and animates its [collapsed] state, against Firefox's own max-height slide. attachBookmarksToolbarAlignment offsets the sidebar by the measured height of Firefox's toolbar and by 0 for the Bento strip. | `attachBookmarksToolbarAlignment`, `createBookmarksToolbarHostWhenShown`, `createBookmarksToolbarHost` | `browser/base/content/navigator-toolbox.inc.xhtml:546` |
| `personal-bookmarks` | source (engine only) | Firefox bookmark items of the bookmarks toolbar (the Places toolbar; a customizable toolbar item, so no runtime probe). While the Bookmarks manager is on in a regular window the stylesheet hides it (display: none) in favour of the Bento toolbar frame. If the id changes, both toolbars show side by side. | `src/browser/base/content/bento-shell-mount.css#personal-bookmarks` | `browser/base/content/navigator-toolbox.inc.xhtml:562` |
| `personal-toolbar-empty` | source (engine only) | Firefox hint shown on an empty bookmarks toolbar. The stylesheet hides it (display: none) while the Bento toolbar frame is in use. If the id changes, an empty Firefox profile shows the hint under the Bento frame. | `src/browser/base/content/bento-shell-mount.css#personal-toolbar-empty` | `browser/base/content/navigator-toolbox.inc.xhtml:555` |
| `skipintoolbarset` | source (engine only) | Attribute on #bento-bookmarks-toolbar-host. CustomizableUI skips such children of a customizable toolbar when it builds placements, saves them and resets, so the host is not mistaken for a widget and removed. | `createBookmarksToolbarHost` | `browser/components/customizableui/CustomizableUI.sys.mjs:1553` |
| `PlacesCommandHook.bookmarkPage` | method (runtime) | The one function behind Cmd+D, the Bookmarks menu and app menu items, the page context menu and Firefox star. Bento replaces it once per window, at script start (browser-places.js loads before the mount script): in a regular window with the Bookmarks manager on it requests the bookmark popup; in a private window or with the manager off it adds the page to Other Bookmarks as the address row star does, and leaves a bookmarked page as it is. The original is never called: its edit panel anchors to the address-bar star Bento hides. | `patchBookmarkPageCommand` | `browser/base/content/browser-places.js:410` |
| `Browser:AddBookmarkAs` | source (engine only) | The command Cmd+D and the Bookmarks menu run. Its handler in browser-sets.js calls PlacesCommandHook.bookmarkPage(), which is where Bento intercepts it. If the handler stops calling it, Cmd+D bypasses Bento (the popup, or the direct add with the manager off) and reaches the Firefox panel, which has no anchor in Bento. | `patchBookmarkPageCommand` | `browser/base/content/browser-sets.js:166` |
| `manBookmarkKb` | element (runtime) | Firefox's Show All Bookmarks (Library) key in mainKeyset. Bento removes its command attribute (keeping the value on the key in data-bento-library-command) and listens for the command event the key then raises on itself, to toggle the Bookmarks view. Turning the Bookmarks manager off in Settings puts the command attribute back, so the key opens the Library again. The menu items and toolbar buttons keep Browser:ShowAllBookmarks, so the Library stays reachable. A private window keeps the stock key. | `retargetLibraryKeyToBookmarksView`, `restoreLibraryKey` | `browser/base/content/browser-sets.inc.xhtml:292` |
| `mainPopupSet` | element (runtime) | Popup set that hosts the Bento chrome menus: the panel history popup and the native sidebar right-click menu. | `ensurePanelHistoryPopup`, `showNativeSidebarMenu` | `browser/base/content/main-popupset.inc.xhtml:5` |
| `menu and menuitem image attribute (.menu-icon srcset)` | source (engine only) | The sidebar menu's workspace rows set image (a data: URL) on a menuitem-iconic or menu-iconic item; menu.js copies it to the srcset of the item's .menu-icon <html:img>, the first child of the item's markup. | `appendNativeMenuItems` | `toolkit/content/widgets/menu.js:196` |
| `NativeMenu icon from the first <img> child` | source (engine only) | The native macOS menu draws an item's icon from the item's first element child when it is an <img> (menu.js's .menu-icon), at 16x16; the shell sends 32px images for Retina. Without it the workspace rows lose their icons. | `appendNativeMenuItems` | `widget/NativeMenu.cpp:54` |
| `NativeMenuMac appearance from the popup color-scheme` | source (engine only) | The native menu is drawn light or dark from the popup frame's used color-scheme (NativeAppearanceForContent), not the system appearance. Bento sets the popup's color-scheme from the root data-color-mode so the sidebar menu follows Bento's Light/Dark mode. | `showNativeSidebarMenu` | `widget/cocoa/NativeMenuMac.mm:236` |
| `contentAreaContextMenu` | element (runtime) | Content context menu that receives the Open in New Panel and Inspect in Panel items. | `installOpenInNewPanelMenuItem`, `installInspectInPanelMenuItems` | `browser/base/content/main-popupset.inc.xhtml:794` |
| `placesContext` | element (runtime) | Places context menu that receives Open in New Panel. | `installOpenInNewPanelBookmarkMenuItem` | `browser/components/places/content/placesContextMenu.inc.xhtml:5` |
| `appMenu-popup` | source (engine only) | App menu panel, looked up by id at load. Bento listens on it for ViewShowing, so the Bento Settings item is added whichever way the menu opens. PanelUI.panel is the same element and is probed at runtime. | `installBentoSettingsAppMenuItem` | `browser/components/customizableui/content/panelUI.inc.xhtml:274` |
| `appMenu-mainView` | source (engine only) | The app menu main view, created lazily from the appMenu-viewCache template. Bento adds its Settings item when this view reports ViewShowing, matching the view by id. | `installBentoSettingsAppMenuItem` | `browser/base/content/appmenu-viewcache.inc.xhtml:6` |
| `appMenu-settings-button` | source (engine only) | Firefox's Settings item in the app menu main view. Bento inserts Bento Settings directly above it, as a toolbarbutton with the same subviewbutton class so it takes the menu's look, hover and arrow-key navigation. | `installBentoSettingsAppMenuItem` | `browser/base/content/appmenu-viewcache.inc.xhtml:205` |
| `CustomizableUI.maybeAutoHidePanel` | source (engine only) | Hides the app menu after a click or Enter on any subviewbutton without closemenu="none". Bento Settings relies on it to close the menu and does not hide the panel itself. | `installBentoSettingsAppMenuItem` | `browser/components/customizableui/CustomizableUI.sys.mjs:3243` |
| `context-openlink` | source (engine only) | Anchor item after which Open in New Panel is inserted. | `installOpenInNewPanelMenuItem` | `browser/base/content/browser-context.inc.xhtml:104` |
| `context-openlinkincurrent` | source (engine only) | Fallback anchor item for Open in New Panel. | `installOpenInNewPanelMenuItem` | `browser/base/content/browser-context.inc.xhtml:75` |
| `context-inspect` | source (engine only) | Native Inspect item that Bento clones as Inspect in Panel. | `installInspectInPanelMenuItems` | `browser/base/content/browser-context.inc.xhtml:483` |
| `context-inspect-a11y` | source (engine only) | Native accessibility Inspect item that Bento clones as Inspect in Panel. | `installInspectInPanelMenuItems` | `browser/base/content/browser-context.inc.xhtml:478` |
| `placesContext_open:newcontainertab` | source (engine only) | Preferred anchor for the Places Open in New Panel item. | `installOpenInNewPanelBookmarkMenuItem` | `browser/components/places/content/placesContextMenu.inc.xhtml:28` |
| `placesContext_openContainer:tabs` | source (engine only) | Fallback anchor for the Places Open in New Panel item. | `installOpenInNewPanelBookmarkMenuItem` | `browser/components/places/content/placesContextMenu.inc.xhtml:36` |
| `placesContext_openLinks:tabs` | source (engine only) | Fallback anchor for the Places Open in New Panel item. | `installOpenInNewPanelBookmarkMenuItem` | `browser/components/places/content/placesContextMenu.inc.xhtml:41` |
| `placesContext_open:newwindow` | source (engine only) | Fallback anchor for the Places Open in New Panel item. | `installOpenInNewPanelBookmarkMenuItem` | `browser/components/places/content/placesContextMenu.inc.xhtml:46` |
| `placesContext_openSeparator` | source (engine only) | Last-resort anchor for the Places Open in New Panel item. | `installOpenInNewPanelBookmarkMenuItem` | `browser/components/places/content/placesContextMenu.inc.xhtml:73` |
| `moz-src:///browser/components/urlbar/UrlbarUtils.sys.mjs` | module (runtime) | Supplies URI fixup primitives for sanitizing clipboard text in the new-tab address suggestion. | `getAddrbarUrlbarUtils` | `browser/components/urlbar/UrlbarUtils.sys.mjs:81` |
| `UrlbarUtils.getFixupPrimitives` | source (engine only) | Parent-only URI fixup info that the clipboard sanitizer takes as its second argument. | `sanitizeClipboardUrlText` | `browser/components/urlbar/UrlbarUtils.sys.mjs:532` |
| `chrome://browser/content/urlbar/UrlbarShared.mjs` | module (runtime) | Home of the clipboard sanitizer since 157 (UrlbarUtils.sanitizeTextFromClipboard before). | `getAddrbarUrlbarShared` | `browser/components/urlbar/content/UrlbarShared.mjs:90` |
| `UrlbarShared.sanitizeTextFromClipboard` | source (engine only) | Clipboard sanitizer; Bento falls back to stripping line breaks when it is absent. | `sanitizeClipboardUrlText` | `browser/components/urlbar/content/UrlbarShared.mjs:1015` |
| `moz-src:///toolkit/components/search/SearchService.sys.mjs` | module (runtime) | Search engine lookup for one-shot address-bar searches and the search settings API. | `getAddrbarSearchService`, `extensions/bento-tools/experiments/bento-privacy/api.js#SearchService` | `toolkit/components/search/SearchService.sys.mjs:97` |
| `SearchService.promiseInitialized` | source (engine only) | Awaited before any engine lookup. | `getAddrbarSearchService`, `extensions/bento-tools/experiments/bento-privacy/api.js#ensureSearchReady` | `toolkit/components/search/SearchService.sys.mjs:297` |
| `SearchService.getEngineById` | source (engine only) | Resolves a search engine by id. | `getAddrbarSearchService`, `extensions/bento-tools/experiments/bento-privacy/api.js#getEngine` | `toolkit/components/search/SearchService.sys.mjs:403` |
| `SearchService.getDefault` | source (engine only) | Reads the default engine for the search settings. | `extensions/bento-tools/experiments/bento-privacy/api.js#getDefaultSearchEngine` | `toolkit/components/search/SearchService.sys.mjs:184` |
| `SearchService.getVisibleEngines` | source (engine only) | Lists engines for the search settings. | `extensions/bento-tools/experiments/bento-privacy/api.js#getSearchEngines` | `toolkit/components/search/SearchService.sys.mjs:450` |
| `SearchService.setDefault` | source (engine only) | Changes the default engine from the search settings. | `extensions/bento-tools/experiments/bento-privacy/api.js#setDefaultSearchEngine` | `toolkit/components/search/SearchService.sys.mjs:198` |
| `SearchService.setDefaultPrivate` | source (engine only) | Mirrors the default engine into private windows when they share one. | `extensions/bento-tools/experiments/bento-privacy/api.js#setDefaultSearchEngine` | `toolkit/components/search/SearchService.sys.mjs:222` |
| `SearchService.CHANGE_REASON` | source (engine only) | Reason constant passed to setDefault and setDefaultPrivate. | `extensions/bento-tools/experiments/bento-privacy/api.js#setDefaultSearchEngine` | `toolkit/components/search/SearchService.sys.mjs:109` |
| `moz-src:///toolkit/components/search/SearchUtils.sys.mjs` | module (runtime) | Fetches engine icons for the search settings. | `extensions/bento-tools/experiments/bento-privacy/api.js#SearchUtils` | `toolkit/components/search/SearchUtils.sys.mjs:152` |
| `SearchUtils.fetchIcon` | source (engine only) | Fetches an engine icon over a privileged channel. | `extensions/bento-tools/experiments/bento-privacy/api.js#iconUrlToDataUrl` | `toolkit/components/search/SearchUtils.sys.mjs:602` |
| `SearchEngine.getIconURL` | source (engine only) | Reads an engine icon URL (optional call). Configured engines return blob:system/<uuid>, which the experiment fetches; user-added and add-on engines return data: or moz-extension: URLs. | `extensions/bento-tools/experiments/bento-privacy/api.js#getEngineIconUrl` | `toolkit/components/search/SearchEngine.sys.mjs:1677` |
| `resource://gre/modules/Timer.sys.mjs` | module (runtime) | Timers for the search icon fetch timeout and the session merge icon store deadline. An experiment scope has no setTimeout or clearTimeout; a missing export leaves every search icon empty and every merged tab without an icon. | `extensions/bento-tools/experiments/bento-privacy/api.js#setTimeout`, `extensions/bento-tools/experiments/bento-external-sessions/api.js#TIMER_URL` | `toolkit/modules/Timer.sys.mjs:96` |
| `Timer.clearTimeout` | source (engine only) | Cancels the search icon fetch timer once the icon has been read. | `extensions/bento-tools/experiments/bento-privacy/api.js#clearTimeout` | `toolkit/modules/Timer.sys.mjs:161` |
| `IconHandler.createIconURL` | source (engine only) | Makes the blob:system/<uuid> object URLs that getIconURL returns for configured engines. The experiment fetches only that form; a change of origin or scheme leaves the search icons empty. | `extensions/bento-tools/experiments/bento-privacy/api.js#SYSTEM_BLOB_ICON_URL` | `toolkit/components/search/ConfigSearchEngine.sys.mjs:154` |
| `layout.css.devPixelsPerPx` | source (engine only) | The interface scale. An absolute float, device pixels per CSS pixel, whose default -1 follows the display, so Bento writes the chosen factor times the display's own ratio (a string pref, which is how a float static pref is stored) and clears the pref at a factor of 1. A change of type, default or meaning breaks every scale. | `extensions/bento-tools/experiments/bento-privacy/api.js#UI_SCALE_PREF` | `modules/libpref/init/StaticPrefList.yaml:11266` |
| `nsPresContext devPixelsPerPx change` | source (engine only) | Every presentation context re-reads layout.css.devPixelsPerPx when the pref changes, which is what makes a scale change reach the chrome, the shell documents and web content of every open window with no reload. | `extensions/bento-tools/experiments/bento-privacy/api.js#UI_SCALE_PREF` | `layout/base/nsPresContext.cpp:539` |
| `Window.desktopToDeviceScale` | source (engine only) | Device pixels per desktop pixel of the screen a browser window is on, the display ratio the interface scale multiplies. Unlike devicePixelRatio and nsIScreen.defaultCSSScaleFactor it ignores layout.css.devPixelsPerPx, so it reads the same before and after Bento writes the pref. It answers 1 for a document with no presentation yet, so the experiment reads only a window that has finished loading. | `extensions/bento-tools/experiments/bento-privacy/api.js#desktopToDeviceScale` | `dom/webidl/Window.webidl:501` |
| `ScreenHelperCocoa default CSS scale` | source (engine only) | On macOS a screen's default CSS scale is its backing scale, which is also its contentsScaleFactor, so Window.desktopToDeviceScale is the display's own CSS ratio there. On Windows and GTK/X11 the two differ (contents scale 1, CSS scale higher), so the interface scale is correct on macOS only. | `extensions/bento-tools/experiments/bento-privacy/api.js#desktopToDeviceScale` | `widget/cocoa/ScreenHelperCocoa.mm:83` |
| `activate window event` | source (engine only) | Chrome-only event, bubbling, that a browser window receives when it becomes the active window. The interface scale reads the display ratio again then, since the pref it wrote is absolute and the window now in use may be on a display of another density. | `extensions/bento-tools/experiments/bento-privacy/api.js#activate` | `dom/base/nsFocusManager.cpp:1658` |
| `MozUpdateWindowPos window root event` | source (engine only) | Dispatched at the window root (not the window, and it does not bubble) each time the widget reports a move; a drag fires it for every step. The interface scale reads the display ratio again, which is how a window dragged to a display of another density is noticed. The listener goes on Window.windowRoot. | `extensions/bento-tools/experiments/bento-privacy/api.js#MozUpdateWindowPos` | `xpfe/appshell/AppWindow.cpp:2507` |
| `Window.windowRoot` | source (engine only) | The event target MozUpdateWindowPos is dispatched at, so the interface scale listens there. | `extensions/bento-tools/experiments/bento-privacy/api.js#windowRoot` | `dom/webidl/Window.webidl:579` |
| `nsCocoaWindow windowDidChangeScreen reports a move` | source (engine only) | On macOS a window that changes screen updates its backing scale and then reports a move, so MozUpdateWindowPos follows a drag to a display of another density and Window.desktopToDeviceScale already answers for the new screen. If the move report went away, the scale would stay at the old display until the next activation. | `extensions/bento-tools/experiments/bento-privacy/api.js#MozUpdateWindowPos` | `widget/cocoa/nsCocoaWindow.mm:8005` |
| `screen-information-changed observer topic` | source (engine only) | Notified when the display setup changes (a monitor added or removed, a resolution or arrangement change). The experiment reads the display ratio again, because the pref it wrote for the old setup is absolute. | `extensions/bento-tools/experiments/bento-privacy/api.js#screen-information-changed` | `widget/ScreenManager.cpp:71` |
| `browser-delayed-startup-finished observer topic` | source (engine only) | Notified with a browser window once it has finished starting. The experiment adds its activate and MozUpdateWindowPos listeners to that window and applies the interface scale if no earlier window could. | `extensions/bento-tools/experiments/bento-privacy/api.js#browser-delayed-startup-finished` | `browser/base/content/browser-init.js:749` |
| `moz-src:///browser/components/migration/MigrationUtils.sys.mjs` | module (runtime) | Opens the migration wizard from the welcome flow, and from the Bookmarks manager's Import from Another Browser (bento-places). | `showEmbeddedBrowserImportFromWelcome`, `restartToBrowserImportFromWelcome`, `extensions/bento-tools/experiments/bento-places/api.js#MigrationUtils.sys.mjs` | `browser/components/migration/MigrationUtils.sys.mjs:1279` |
| `MigrationUtils.showMigrationWizard` | source (engine only) | Shows the migration wizard: with the NEWTAB entrypoint from the welcome flow, and with the PLACES entrypoint (the Library's own) for the Bookmarks manager's Import from Another Browser. | `restartToBrowserImportFromWelcome`, `extensions/bento-tools/experiments/bento-places/api.js#showMigrationWizard(` | `browser/components/migration/MigrationUtils.sys.mjs:616` |
| `MigrationUtils.showMigrationWizard tabModal` | source (engine only) | The Bookmarks manager's Import from Another Browser opens the wizard as a dialog over the asking window's selected tab; without tabModal it opens about:preferences in the most recent window, which can be a private one. | `extensions/bento-tools/experiments/bento-places/api.js#tabModal: true` | `browser/components/migration/MigrationUtils.sys.mjs:687` |
| `ExtensionCommon SchemaAPIManager._createExtGlobal (experiment sandbox globals)` | source (engine only) | The globals an experiment API script has: ChromeUtils, the listed XPCOM and extension names, and no web globals (URL, TextDecoder, fetch). experimentSandbox.ts copies the list; the experiment tests fail on any other global. | `extensions/bento-tools/src/experimentSandbox.ts#_createExtGlobal` | `toolkit/components/extensions/ExtensionCommon.sys.mjs:1823` |
| `MigrationUtils.MIGRATION_ENTRYPOINTS.PLACES` | source (engine only) | The entrypoint the Library passes to the migration wizard; bento-places passes the same one. | `extensions/bento-tools/experiments/bento-places/api.js#MIGRATION_ENTRYPOINTS.PLACES` | `browser/components/migration/MigrationUtils.sys.mjs:1205` |
| `resource:///modules/ExtensionsUI.sys.mjs` | module (runtime) | Bento re-subscribes ExtensionsUI to the permission-prompt topics when startup missed them. | `ensureExtensionsUIObservers` | `browser/modules/ExtensionsUI.sys.mjs:65` |
| `ExtensionsUI observer topics` | source (engine only) | The four webextension-*-prompt topics ExtensionsUI observes; Bento adds the observer for each if missing. | `ensureExtensionsUIObservers` | `browser/modules/ExtensionsUI.sys.mjs:73` |
| `moz-src:///browser/components/sessionstore/SessionStore.sys.mjs` | module (runtime) | Workspace assignment is stored as a custom tab value. | `getSessionStore` | `browser/components/sessionstore/SessionStore.sys.mjs:9517` |
| `resource://gre/modules/Extension.sys.mjs` | module (runtime) | Management.global.windowTracker resolves the WebExtension window id of a chrome window. | `getChromeWindowId`, `src/browser/actors/BentoShellBusParent.sys.mjs#windowTracker` | `toolkit/components/extensions/Extension.sys.mjs:171` |
| `resource://gre/modules/ExtensionParent.sys.mjs` | module (runtime) | ExtensionParent.apiManager.global.tabTracker maps WebExtension tab ids to tab elements. | `getTabTracker`, `getBentoTabTracker` | `toolkit/components/extensions/ExtensionParent.sys.mjs:2572` |
| `apiManager.global.{tabTracker,windowTracker}` | source (engine only) | ext-browser.js publishes the trackers on the extension API global; Bento reads them from there. | `getTabTracker`, `getBentoTabTracker`, `getChromeWindowId` | `browser/components/extensions/parent/ext-browser.js:788` |
| `tabTracker.getTab` | source (engine only) | Resolves a WebExtension tab id to a chrome tab element. | `getTrackedTabById`, `getBentoTabTracker` | `browser/components/extensions/parent/ext-browser.js:471` |
| `tabTracker.getId` | source (engine only) | Resolves a chrome tab element to its WebExtension tab id. | `getTrackedTabById`, `getBentoTabId` | `browser/components/extensions/parent/ext-browser.js:365` |
| `windowTracker.getId` | source (engine only) | Resolves a chrome window to its WebExtension window id. | `getChromeWindowId`, `src/browser/actors/BentoShellBusParent.sys.mjs#windowTracker` | `toolkit/components/extensions/parent/ext-tabs-base.js:1817` |
| `extension.tabManager.getWrapper` | source (engine only) | Maps a chrome tab element to the WebExtension tab wrapper (its id), and to nothing for a tab the extension may not see, so bento-tab-state reports page errors by tab id. | `extensions/bento-tools/experiments/bento-tab-state/api.js#getWrapper` | `toolkit/components/extensions/parent/ext-tabs-base.js:2269` |
| `EveryWindow.registerCallback` | source (engine only) | Runs the page-error observer and progress listener, and the creation-kind TabOpen listener, in every browser window once its startup is done, including windows opened later, and removes them when a window closes or the listener (or the extension context) goes away. A tab opened before its window finished delayed startup has no creation kind ("unknown"). | `extensions/bento-tools/experiments/bento-tab-state/api.js#registerCallback` | `browser/modules/EveryWindow.sys.mjs:60` |
| `EveryWindow.readyWindows` | source (engine only) | Lists the browser windows whose startup is done when bento-tab-state reads which tabs show a failure page. | `extensions/bento-tools/experiments/bento-tab-state/api.js#readyWindows` | `browser/modules/EveryWindow.sys.mjs:43` |
| `extension.tabManager.get` | source (engine only) | Resolves a WebExtension tab id to its tab element for getCreationKind and for the icons applyImportedFavicons sets on merged tabs; it throws for a tab the extension may not see (or one that closed), which bento-tab-state answers with "unknown" and the merge skips. | `extensions/bento-tools/experiments/bento-tab-state/api.js#getCreationKind`, `extensions/bento-tools/experiments/bento-external-sessions/api.js#tabManager` | `browser/components/extensions/parent/ext-browser.js:1279` |
| `TabOpen fires synchronously inside addTab` | source (engine only) | Tabbrowser dispatches TabOpen from addTab (and createTabsForSessionRestore) on the caller's stack, so the synchronous frames of a TabOpen listener (Components.stack and its caller chain) include whoever created the tab. bento-tab-state reads that stack. | `extensions/bento-tools/experiments/bento-tab-state/api.js#onTabOpen` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:4074` |
| `tabs.onCreated a microtask after TabOpen` | source (engine only) | TabTracker emits tabs.onCreated one microtask after TabOpen, so the creation kind is recorded before bento-tools can ask for it, and the custom values a synchronous SessionStore restore attaches after TabOpen (undoCloseTab, window restores) are present by the time bento-tools reads them. | `extensions/bento-tools/src/tabs/CreatedTab.ts#getCreationKind` | `browser/components/extensions/parent/ext-browser.js:554` |
| `SessionStore module URL on the TabOpen stack` | source (engine only) | bento-tab-state calls a tab "restoring" when a frame of its TabOpen stack has this filename. A module URL change (moz-src to resource, a rename or a split of SessionStore) would make every restored tab look new and take the no-wait path; rerun the creation-kind probe (Tab Creation Kind in docs/firefox-core-touchpoints.md). | `extensions/bento-tools/experiments/bento-tab-state/api.js#SESSION_STORE_URL` | `browser/base/content/browser.js:93` |
| `SessionStore.undoCloseTab restores in the same run` | source (engine only) | undoCloseTab creates the tab with addTrustedTab and calls #restoreTab (which attaches its custom values) before returning, so the tab is "restoring" by its stack and its values are readable at tabs.onCreated. | `extensions/bento-tools/experiments/bento-tab-state/api.js#sessionStoreOnStack` | `browser/components/sessionstore/SessionStore.sys.mjs:4637` |
| `SessionStore.duplicateTab restores after a flush` | source (engine only) | duplicateTab creates the tab synchronously (SessionStore on the TabOpen stack) but attaches its custom values only after TabStateFlusher.flush resolves, after tabs.onCreated. This is why the stack, not the presence of values, decides "restoring"; bento-tools keeps its retries for such a tab. | `extensions/bento-tools/experiments/bento-tab-state/api.js#sessionStoreOnStack` | `browser/components/sessionstore/SessionStore.sys.mjs:4102` |
| `tab[pending] at TabOpen` | source (engine only) | SessionStore marks a tab it restores into with the pending attribute (#restoreTab); bento-tab-state counts a tab that already has it at TabOpen as "restoring". | `extensions/bento-tools/experiments/bento-tab-state/api.js#pending` | `browser/components/sessionstore/SessionStore.sys.mjs:6872` |
| `moz-src:///browser/components/tabbrowser/Tabbrowser.sys.mjs` | module (runtime) | Supplies the static isTab classifier for crashed-attribute records; Firefox 159 moved it off the gBrowser instance. | `extensions/bento-tools/experiments/bento-tab-state/api.js#Tabbrowser.sys.mjs` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:214` |
| `Tabbrowser.isTab` | source (engine only) | Keeps only <tab> elements from the crashed-attribute records: a tab copies the attribute onto its icon children, which would otherwise be given tab ids. | `extensions/bento-tools/experiments/bento-tab-state/api.js#isTab` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:8090` |
| `tab[crashed] set` | source (engine only) | TabCrashHandler.sendToTabCrashedPage sets the crashed attribute on a tab element while its crashed-tab page shows (no tab event fires), before the page document exists; bento-tab-state reports it as pageError crashed. The attribute is not copied to the tab element an adopted tab gets, so the document counts first. | `extensions/bento-tools/experiments/bento-tab-state/api.js#CRASHED_ATTRIBUTE` | `browser/modules/ContentCrashHandlers.sys.mjs:554` |
| `tab[crashed] cleared by a new load` | source (engine only) | TabProgressListener removes the crashed attribute when the tab starts a load; updateBrowserRemoteness removes it when the tab gets a new content process. bento-tab-state re-reads the tab on the attribute change. | `extensions/bento-tools/experiments/bento-tab-state/api.js#CRASHED_ATTRIBUTE` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:10716` |
| `tab[crashed] cleared by a revive` | source (engine only) | SessionStore.reviveCrashedTab (the crashed page buttons, Restore All, a background crash) removes the crashed attribute; bento-tab-state re-reads the tab on the attribute change. | `extensions/bento-tools/experiments/bento-tab-state/api.js#CRASHED_ATTRIBUTE` | `browser/components/sessionstore/SessionStore.sys.mjs:5653` |
| `lazy browser documentURI inserts the browser` | source (engine only) | A lazy tab's stand-in browser lists documentURI among the properties whose getter inserts the real browser (Tabbrowser #browserBindingProperties, #createLazyBrowser default branch), which gives the tab a panel and wakes it. bento-tab-state therefore reads documentURI only when the tab has a linkedPanel. | `extensions/bento-tools/experiments/bento-tab-state/api.js#documentURI` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:449` |
| `discarded tab drops its linkedpanel` | source (engine only) | discardBrowser removes the linkedpanel attribute and installs a lazy browser; a tab restored by the session store starts lazy the same way. No linkedPanel is how bento-tab-state recognises a tab whose document it must not read. | `extensions/bento-tools/experiments/bento-tab-state/api.js#linkedPanel` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3650` |
| `MozBrowser.documentURI` | source (engine only) | The URI of the document a tab's browser shows: the about: page of an error or of the crashed-tab page, where the tab URL stays the failed address. A remote browser holds it from its last location change; a non-remote one reads it live. bento-tab-state derives pageError from it. | `extensions/bento-tools/experiments/bento-tab-state/api.js#documentURI` | `toolkit/content/widgets/browser-custom-element.mjs:485` |
| `gBrowser.addTabsProgressListener` | source (engine only) | Registers a plain-object listener that hears every tab, selected or not, so bento-tab-state notices a tab show or leave an error page. | `extensions/bento-tools/experiments/bento-tab-state/api.js#addTabsProgressListener` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:7795` |
| `gBrowser.removeTabsProgressListener` | source (engine only) | Removes that listener when its window closes or the experiment shuts down. | `extensions/bento-tools/experiments/bento-tab-state/api.js#removeTabsProgressListener` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:7805` |
| `tabsProgressListener.onLocationChange` | source (engine only) | TabProgressListener forwards a tab's onLocationChange to tabs listeners as (browser, webProgress, request, location, flags), after the remote browser has updated its documentURI. bento-tab-state reads the new document there. Firefox withholds it only while the tab's listener still treats the tab as its initial about:blank; the first request of a crashed-tab page or an error page ends that. | `extensions/bento-tools/experiments/bento-tab-state/api.js#onLocationChange` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:11033` |
| `error page documentURI` | source (engine only) | On an error page the location change carries the failed address while document.documentURI is the redirected about: page, whose path names the page and whose `e` query parameter names a net error. | `extensions/bento-tools/experiments/bento-tab-state/api.js#aboutPageError` | `uriloader/base/nsIWebProgressListener.idl:496` |
| `about:tabcrashed` | source (engine only) | The crashed-tab page; the document of a crashed tab, also after the tab moves to another window. | `extensions/bento-tools/experiments/bento-tab-state/api.js#tabcrashed` | `browser/components/about/AboutRedirector.cpp:155` |
| `about:restartrequired` | source (engine only) | Shown in place of the crashed-tab page after a build-ID mismatch; it sets the same crashed attribute, so it counts as crashed. | `extensions/bento-tools/experiments/bento-tab-state/api.js#restartrequired` | `browser/components/about/AboutRedirector.cpp:125` |
| `about:certerror` | source (engine only) | The page for a bad certificate (nsDocShell sends NS_ERROR class BAD_CERT here); reported as certificate-warning. | `extensions/bento-tools/experiments/bento-tab-state/api.js#certerror` | `browser/components/about/AboutRedirector.cpp:63` |
| `about:blocked` | source (engine only) | The Safe Browsing page (urlclassifier.alternate_error_page defaults to blocked); reported as blocked. | `extensions/bento-tools/experiments/bento-tab-state/api.js#blocked` | `browser/components/about/AboutRedirector.cpp:59` |
| `about:neterror` | source (engine only) | The page for every other load failure, with the error name in its `e` parameter; reported as unavailable unless that name is listed below. | `extensions/bento-tools/experiments/bento-tab-state/api.js#neterror` | `docshell/base/nsAboutRedirector.cpp:162` |
| `about:neterror e=nssBadCert` | source (engine only) | aboutNetErrorHelpers treats this error name as a certificate error (gIsCertError) and the page uses the warning favicon for it; reported as certificate-warning. | `extensions/bento-tools/experiments/bento-tab-state/api.js#nssBadCert` | `toolkit/content/aboutNetErrorHelpers.mjs:34` |
| `about:neterror e=nssFailure2` | source (engine only) | A TLS failure that is not a bad certificate; the page and the identity panel (_isCertErrorPage) treat it like one, so it is reported as certificate-warning. | `extensions/bento-tools/experiments/bento-tab-state/api.js#nssFailure2` | `toolkit/content/aboutNetError.mjs:88` |
| `about:neterror e=blockedByPolicy` | source (engine only) | A site an enterprise policy blocks; the page is titled Blocked Page, so it is reported as blocked. | `extensions/bento-tools/experiments/bento-tab-state/api.js#blockedByPolicy` | `docshell/base/nsDocShell.cpp:3792` |
| `about:httpsonlyerror` | source (engine only) | The HTTPS-Only Mode failure page; reported as unavailable. | `extensions/bento-tools/experiments/bento-tab-state/api.js#httpsonlyerror` | `docshell/base/nsAboutRedirector.cpp:133` |
| `about:restricted` | source (engine only) | The parental-controls block page (NS_ERROR_RESTRICTED_CONTENT). The tab keeps the website address and the page borrows the warning favicon, which is why the document, not the favicon, decides; reported as blocked. | `extensions/bento-tools/experiments/bento-tab-state/api.js#restricted` | `docshell/base/nsAboutRedirector.cpp:181` |
| `chrome://devtools-startup/content/DevToolsShim.sys.mjs` | module (runtime) | Entry point to the devtools toolbox list for Inspect in Panel. | `getDevToolsShim` | `devtools/startup/DevToolsShim.sys.mjs:41` |
| `DevToolsShim.getToolboxes` | source (engine only) | Finds the page-hosted toolbox already inspecting a panel browser. | `matchingLivePageToolbox` | `devtools/startup/DevToolsShim.sys.mjs:88` |
| `DevToolsShim.on` | source (engine only) | Waits for the toolbox-ready event of the toolbox opened in a panel. | `openDevtoolsPanelFor` | `devtools/startup/DevToolsShim.sys.mjs:137` |
| `DevToolsShim.off` | source (engine only) | Removes the toolbox-ready listener. | `openDevtoolsPanelFor` | `devtools/startup/DevToolsShim.sys.mjs:152` |
| `about:devtools-toolbox` | source (engine only) | Page Bento opens in a panel tab to host the toolbox. | `openDevtoolsPanelFor` | `devtools/startup/AboutDevToolsToolboxRegistration.sys.mjs:13` |
| `about:devtools-toolbox type parameter` | source (engine only) | Bento sends type=tab; commandsFromURL reads it and rejects a missing one. | `openDevtoolsPanelFor` | `devtools/client/framework/commands-from-url.js:61` |
| `about:devtools-toolbox type=tab branch` | source (engine only) | The tab type resolves the id parameter to a remote tab through CommandsFactory.forRemoteTab. | `openDevtoolsPanelFor` | `devtools/client/framework/commands-from-url.js:92` |
| `about:devtools-toolbox id parameter` | source (engine only) | Bento sends the panel browser's browserId as id; commandsFromURL parses it as the tab to debug. | `openDevtoolsPanelFor` | `devtools/client/framework/commands-from-url.js:60` |
| `about:devtools-toolbox tool parameter` | source (engine only) | The tool query parameter selects the initial devtools tool. | `openDevtoolsPanelFor` | `devtools/client/framework/toolbox-init.js:95` |
| `Toolbox.hostType` | source (engine only) | Identifies the page-hosted toolbox. | `matchingLivePageToolbox`, `openDevtoolsPanelFor` | `devtools/client/framework/toolbox.js:602` |
| `Toolbox.isDestroying` | source (engine only) | Skips half-destroyed toolboxes. | `matchingLivePageToolbox` | `devtools/client/framework/toolbox.js:4377` |
| `Toolbox.commands` | source (engine only) | Reaches descriptorFront.browserId, the root client and the target front. | `matchingLivePageToolbox`, `selectNodeInToolbox` | `devtools/client/framework/toolbox.js:342` |
| `Toolbox.selectTool` | source (engine only) | Switches the toolbox to the inspector or accessibility tool. | `selectNodeInToolbox` | `devtools/client/framework/toolbox.js:3104` |
| `Toolbox.getCurrentPanel` | source (engine only) | Reads the accessibility panel to select the inspected node. | `selectNodeInToolbox` | `devtools/client/framework/toolbox.js:580` |
| `inspectorFront.getNodeActorFromContentDomReference` | source (engine only) | Turns the context-menu DOM reference into a node front (same call Firefox makes). | `selectNodeInToolbox` | `devtools/client/framework/devtools.js:918` |
| `Selection.setNodeFront` | source (engine only) | Selects the inspected node in the inspector. | `selectNodeInToolbox` | `devtools/client/framework/selection.js:190` |
| `AccessibilityPanel.selectAccessibleForNode` | source (engine only) | Selects the inspected node in the accessibility panel. | `selectNodeInToolbox` | `devtools/client/accessibility/panel.js:255` |
| `ViewShowing` | source (engine only) | Bubbling event PanelMultiView dispatches on a panelview once it is in the panel and before it is measured. Bento listens on the app menu panel and adds its Settings item when the main view shows, which covers every way the menu can open. | `installBentoSettingsAppMenuItem` | `browser/components/customizableui/PanelMultiView.sys.mjs:1057` |
| `TabSelect` | source (engine only) | Reconciles panels, refreshes the panel navigator, and snapshots the sidebar address when the selected tab changes. The Bookmarks view also closes if the tab now selected has a showing dialog: updateCurrentBrowser sets the selected browser before it fires the event, and Firefox focuses that dialog right after. | `attachTabSelectListener`, `setupPanelNavigator`, `attachSidebarAddressSnapshotListeners`, `attachBookmarksViewDialogListener` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:2165` |
| `TabSplitViewActivate` | source (engine only) | Window event that Bento's panel reconcile and Firefox's split view both dispatch when a split view becomes the shown one; Tabbrowser's own window listener (on_TabSplitViewActivate) stores it, which is what gBrowser.selectedBrowsers lists. The Bookmarks view looks for a showing tab dialog among the new browsers (on a timer, so the order of the listeners does not matter). | `attachBookmarksViewDialogListener` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:269` |
| `TabOpen` | source (engine only) | Reconciles panels when a tab opens (new-tab flows where TabSelect does not reach the listener). | `attachTabSelectListener` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:5719` |
| `TabBrowserInserted` | source (engine only) | Publishes the window's about: page theme for a browser inserted after its tab opened (a lazy tab), before that browser's first load reads it. | `attachAboutThemePublisher` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3504` |
| `TabBrowserDiscarded` | source (engine only) | Removes a discarded tab's about: page theme entry: discarding destroys the browser's frame loader, so its browserId reads 0 until a restore inserts it with a new id. | `attachAboutThemePublisher` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3656` |
| `TabClose detail.adoptedBy` | source (engine only) | Removes a closed browser's about: page theme entry, but keeps the entry of a tab another window adopted (detail.adoptedBy, as in Bento's close handover); that window republishes it. | `attachAboutThemePublisher` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:6922` |
| `SwapDocShells` | source (engine only) | Republishes the about: page theme after a tab moves into this window: the adopting browser carries the moved browser id once the docshell swap is done. | `attachAboutThemePublisher` | `toolkit/content/widgets/browser-custom-element.mjs:1650` |
| `EventStateManager.PostHandleKeyboardEvent` | source (engine only) | A keydown aimed at a focused remote <browser> is dispatched in the chrome window first, with that <browser> as its target, and forwarded to content only afterwards (PostHandleKeyboardEvent, IsWaitingReplyFromRemoteProcess). The mount script records each trusted Cmd/Ctrl+Shift+Left/Right seen there as a press, and a BentoKey:Cycle from content cycles panels only by consuming one for its <browser>. | `noteContentKeyPress`, `takeContentKeyPress` | `dom/events/EventStateManager.cpp:3996` |
| `DOMDocElementInserted` | source (engine only) | Chrome-only event the content sink fires when a document's root element is inserted, before the first style flush. The BentoAboutTheme actor sets data-bento-theme and data-color-mode on in-scope about: pages then, and the mount script does the same for the Passwords sidebar (it reaches the chrome window in capture), so their first paint is themed. | `attachAboutThemePublisher`, `registerAboutThemes`, `src/browser/actors/BentoAboutThemeChild.sys.mjs#DOMDocElementInserted` | `dom/base/nsContentSink.cpp:805` |
| `chrome://global/content/megalist/megalist.html` | source (engine only) | The Passwords sidebar document. The about: page sheet scopes to this URL and syncAboutThemeSidebar puts the window's theme and mode on its root. | `BENTO_ABOUT_THEME_CHROME_DOCUMENTS`, `scripts/about-page-themes.mjs#megalist` | `toolkit/components/satchel/jar.mn:8` |
| `TabAttrModified` | source (engine only) | Refreshes the panel navigator and the sidebar address snapshot when a tab attribute (title, busy, image) changes. | `setupPanelNavigator`, `attachSidebarAddressSnapshotListeners` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:2472` |
| `SSTabRestored` | source (engine only) | Refreshes the sidebar address snapshot after session restore fills a tab. | `attachSidebarAddressSnapshotListeners` | `browser/components/sessionstore/SessionStore.sys.mjs:8433` |
| `SSTabRestoring` | source (engine only) | Fires on a restored tab as the last step of SessionStore's history restore (#restoreHistoryComplete), also in a window restored without SSWindowRestored. A browser discarded before it is re-inserted by that restore, so Bento unloads a pending pinned tab one task after its event, or loads it when the window renders it as a panel. | `attachRestoredPinnedTabUnload` | `browser/components/sessionstore/SessionStore.sys.mjs:8957` |
| `SessionStore pending-tab reload restore` | source (engine only) | Bento loads a pending pinned tab that is a rendered panel with linkedBrowser.reload() in its SSTabRestoring handler. The history restore registers #listenForNavigations just before it dispatches that event, and the listener's onHistoryReload starts the content restore (#restoreTabContentForBrowser, which marks the pending tab as restoring and clears 'pending'). A reload before the listener exists is not intercepted. | `attachRestoredPinnedTabUnload` | `browser/components/sessionstore/SessionStore.sys.mjs:8801` |
| `tab [pending] attribute` | source (engine only) | SessionStore sets it on every restored tab that has not loaded yet and clears it when the content restore starts; it is the only sign of a pending tab (the saved address is already the browser URL). Bento selects pinned tabs to unload by it, reloads a pending pinned panel tab the window renders, reloads a pending panel tab it materializes, and copies the custom values of a pending tab it adopts. | `shouldUnloadRestoredPinnedTab`, `shouldLoadRestoredPinnedPanel`, `materializePanelTab`, `adoptTabInto` | `browser/components/sessionstore/SessionStore.sys.mjs:6872` |
| `tab [soundplaying] attribute` | source (engine only) | A tab playing audio is never unloaded as a pending pinned tab, and the panel navigator shows the playing state of the main tab by it. | `shouldUnloadRestoredPinnedTab`, `isMainTabAudioPlaying` | `browser/components/tabbrowser/content/tab.mjs:933` |
| `tab [sharing] attribute` | source (engine only) | A tab sharing the camera, microphone or screen is never unloaded as a pending pinned tab. | `shouldUnloadRestoredPinnedTab` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:2514` |
| `TabRestoreQueue pinned on-demand gate` | source (engine only) | Pinned tabs stay pending only while restore_on_demand and restore_pinned_tabs_on_demand are both true; otherwise the queue loads them in turn. Bento unloads pending pinned tabs only under the same condition, so it never unloads a tab the queue is about to load. | `pinnedRestoreOnDemand` | `browser/components/sessionstore/SessionStore.sys.mjs:9618` |
| `MozDOMFullscreen:Entered` | source (engine only) | Marks the panel whose page requested DOM fullscreen. | `attachBentoDomFullscreenRequesterTracking`, `markBentoDomFullscreenRequester` | `dom/base/Document.cpp:17311` |
| `MozDOMFullscreen:Exited` | source (engine only) | Clears the DOM fullscreen requester mark. | `attachBentoDomFullscreenRequesterTracking`, `clearBentoDomFullscreenRequester` | `dom/base/Document.cpp:16290` |
| `aftercustomization` | source (engine only) | Re-aligns toolbar navigation buttons and the bookmarks toolbar, and re-mounts the panel navigator, after the user customizes the toolbar. | `attachToolbarNavigationAlignment`, `attachBookmarksToolbarAlignment`, `watchPanelNavigatorToolbarPlacement` | `browser/components/customizableui/CustomizeMode.sys.mjs:690` |
| `gBrowser._endRemoveTab` | method (runtime) | Finishes closing the source tab after a window-to-window browser swap (patch window-sync/02). | `patches/window-sync/02-tabbrowser-bento-sync.patch#_endRemoveTab` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:6998` |
| `Tabbrowser.#endRemoveArgs` | source (engine only) | Reads the [closeWindow, newTab] arguments #beginRemoveTab stores in the class-private WeakMap when a browser swap closes the source tab (patch window-sync/02). | `patches/window-sync/02-tabbrowser-bento-sync.patch#endRemoveArgs` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:6851` |
| `OpenBrowserWindow options` | source (engine only) | OpenBrowserWindow forwards its whole options object to BrowserWindowTracker.openWindow, which carries Bento's bentoSyncedWindow flag (patch window-sync/01). | `bentoSyncedWindow` | `browser/base/content/browser.js:1761` |
| `browser.xhtml navigator:browser windowtype` | source (engine only) | The native no-scroll capture and theme-input policies check the document's own root windowtype together with its system principal; ancestor browser identity never opts a document in. | `patches/core-ui/18-native-root-view-transition-capture.patch#navigator:browser`, `patches/core-ui/19-native-mode-transition-input.patch#navigator:browser` | `browser/base/content/browser.xhtml:13` |
| `ViewportFrame.BuildDisplayList` | source (engine only) | Supplies the missing root capture producer only for a painted system-principal main browser document without a root scroll container, while its actual root style frame is captured. | `patches/core-ui/18-native-root-view-transition-capture.patch#ViewportFrame` | `layout/generic/ViewportFrame.cpp:69` |
| `nsCSSFrameConstructor.GetRootElementStyleFrame` | source (engine only) | Uses the actual document root style frame to test capture state; the existing root capture wrapper resolves its image key through the same frame. | `patches/core-ui/18-native-root-view-transition-capture.patch#GetRootElementStyleFrame`, `patches/core-ui/19-native-mode-transition-input.patch#GetRootElementStyleFrame` | `layout/base/nsCSSFrameConstructor.h:341` |
| `NS_FRAME_CAPTURED_IN_VIEW_TRANSITION` | source (engine only) | Restricts the no-scroll native root fallback to the actual root frame captured by the active view transition. | `patches/core-ui/18-native-root-view-transition-capture.patch#NS_FRAME_CAPTURED_IN_VIEW_TRANSITION` | `layout/generic/nsFrameStateBits.h:80` |
| `nsDisplayViewTransitionCapture.CreateWebRenderCommands` | source (engine only) | Reuses the root snapshot image-key and snapshot-containing-block coordinate path with aIsRoot=true; ViewTransition/NAC top-layer items remain outside its children. | `patches/core-ui/18-native-root-view-transition-capture.patch#nsDisplayViewTransitionCapture` | `layout/painting/nsDisplayList.cpp:5641` |
| `ViewTransition.CaptureOldState` | source (engine only) | Latches the explicit native theme-input contract only after successful old capture collection: same document, no callback, own system browser root and exactly its actual root style frame. | `patches/core-ui/19-native-mode-transition-input.patch#CaptureOldState` | `dom/view-transitions/ViewTransition.cpp:1562` |
| `ViewTransition.CaptureNewState` | source (engine only) | Rejects an opted-in transaction before animation if new capture membership is missing, renamed or includes a non-root frame; ordinary transitions retain upstream membership behavior. | `patches/core-ui/19-native-mode-transition-input.patch#CaptureNewState` | `dom/view-transitions/ViewTransition.cpp:1670` |
| `ViewTransition.CreateCrossDocument` | source (engine only) | Marks cross-document transitions explicitly so the null update callback used by that factory cannot satisfy the same-document native input contract. | `patches/core-ui/19-native-mode-transition-input.patch#CreateCrossDocument` | `dom/view-transitions/ViewTransition.cpp:333` |
| `Document.GetActiveViewTransition` | source (engine only) | Uses the existing active transition to scope the internal input latch to its capture/update phase, without adding a Document or WebIDL API. | `patches/core-ui/19-native-mode-transition-input.patch#GetActiveViewTransition` | `dom/base/Document.h:4383` |
| `PresShell.EventHandler.GetFrameToHandleNonTouchEvent` | source (engine only) | Consults the active native theme latch only inside rendering-suppressed input retargeting; eligible native input continues through existing hit testing. | `patches/core-ui/19-native-mode-transition-input.patch#GetFrameToHandleNonTouchEvent` | `layout/base/PresShell.cpp:8099` |
| `TouchManager.SetupTarget` | source (engine only) | Applies the same native theme latch only to the existing suppressed touchstart retarget check; captured touch sessions and normal targeting remain upstream. | `patches/core-ui/19-native-mode-transition-input.patch#TouchManager::SetupTarget` | `layout/base/TouchManager.cpp:110` |
| `FirefoxProfileMigrator._getFileObject` | source (engine only) | Locates the external browser session files inside a profile directory (patch core-ui/09). | `patches/core-ui/09-bento-firefox-profile-first-run-import.patch#_getFileObject` | `browser/components/migration/FirefoxProfileMigrator.sys.mjs:102` |
| `FirefoxProfileMigrator.startupOnlyMigrator` | source (engine only) | Decides whether the Firefox profile migrator is offered only at startup (patch core-ui/09). | `patches/core-ui/09-bento-firefox-profile-first-run-import.patch#startupOnlyMigrator` | `browser/components/migration/FirefoxProfileMigrator.sys.mjs:589` |
| `MigrationUtils.isStartupMigration` | source (engine only) | Tells the first-run import apart from a later import (patch core-ui/09). | `patches/core-ui/09-bento-firefox-profile-first-run-import.patch#isStartupMigration` | `browser/components/migration/MigrationUtils.sys.mjs:568` |
| `MigrationUtils.profileStartup` | source (engine only) | Reads the running profile's directory so the import skips it (patch core-ui/09). | `patches/core-ui/09-bento-firefox-profile-first-run-import.patch#profileStartup` | `browser/components/migration/MigrationUtils.sys.mjs:579` |
| `MigrationUtils.resourceTypes` | source (engine only) | Resource type constants the first-run import selects (patch core-ui/09). | `patches/core-ui/09-bento-firefox-profile-first-run-import.patch#resourceTypes` | `browser/components/migration/MigrationUtils.sys.mjs:218` |
| `nsAppRunner selectable-profile reset key` | source (engine only) | The migrator key nsAppRunner.cpp requests when a selectable profile is reset; the selectable-profile migrator and the refresh key set keep it (patch core-ui/09). | `patches/core-ui/09-bento-firefox-profile-first-run-import.patch#firefox-selectable-profile` | `toolkit/xre/nsAppRunner.cpp:6406` |
| `FirefoxSelectableProfileMigrator.key` | source (engine only) | Registers the selectable-profile migrator under the firefox-keyed name nsAppRunner.cpp requests (patch core-ui/09). | `patches/core-ui/09-bento-firefox-profile-first-run-import.patch#FirefoxSelectableProfileMigrator` | `browser/components/migration/FirefoxSelectableProfileMigrator.sys.mjs:27` |
| `MigrationUtils.FIREFOX_REFRESH_MIGRATOR_KEYS` | source (engine only) | Keys that count as a Firefox profile refresh; Bento keeps the firefox-keyed names (patch core-ui/09). | `patches/core-ui/09-bento-firefox-profile-first-run-import.patch#FIREFOX_REFRESH_MIGRATOR_KEYS` | `browser/components/migration/MigrationUtils.sys.mjs:47` |
| `MigrationWizard:Close` | source (engine only) | Tells the embedded import host the wizard finished so it can close. | `src/browser/base/content/bento-migration-host.js#MigrationWizard:Close` | `browser/components/migration/content/migration-wizard.mjs:1488` |
| `migration-wizard.requestState` | source (engine only) | Asks the embedded migration wizard to render its initial state. | `src/browser/base/content/bento-migration-host.js#requestState` | `browser/components/migration/content/migration-wizard.mjs:419` |
| `migration-wizard element` | source (engine only) | Custom element the import host waits for before bridging styles. | `src/browser/base/content/bento-migration-host.js#whenDefined('migration-wizard')` | `browser/components/migration/content/migration-wizard.mjs:1630` |
| `migration-wizard #wizard-deck` | source (engine only) | Deck inside the wizard whose selected-view leaves page-loading once the wizard shows its first state; the import host reports ready then. | `src/browser/base/content/bento-migration-host.js#wizard-deck` | `browser/components/migration/content/migration-wizard.mjs:39` |
| `moz-src:///browser/components/migration/FirefoxProfileMigrator.sys.mjs` | module (runtime) | Finds a Mozilla Firefox or Zen profile for the onboarding Import step's Firefox or Zen tile. ZenProfileMigrator, the other export it reads, comes from Bento's patch core-ui/09. | `hasFirefoxZenProfile` | `browser/components/migration/FirefoxProfileMigrator.sys.mjs:36` |
| `FirefoxProfileMigrator.getAllProfiles` | source (engine only) | Lists the Firefox and Zen profile registries for the Import step's Firefox or Zen tile. getSourceProfiles reads MigrationUtils.profileStartup, which only a startup migration has. | `getAllProfiles` | `browser/components/migration/FirefoxProfileMigrator.sys.mjs:61` |
| `MigrationUtils.getMigrator` | source (engine only) | Gets a browser's migrator for the Import step's tiles. It does not await canGetPermissions(), so it also returns Chromium browsers whose data folder has no readable Local State; detection applies the wizard's own test as well. | `getMigrator` | `browser/components/migration/MigrationUtils.sys.mjs:467` |
| `MigratorBase.enabled` | source (engine only) | The wizard lists only enabled migrators (browser.migrate.<key>.enabled); the Import step applies the same test. | `migrator?.enabled` | `browser/components/migration/MigratorBase.sys.mjs:223` |
| `MigratorBase.hasPermissions` | source (engine only) | Part of the wizard's test for listing a migrator, applied by the Import step. | `hasPermissions` | `browser/components/migration/MigratorBase.sys.mjs:236` |
| `MigratorBase.canGetPermissions` | source (engine only) | Part of the wizard's test for listing a migrator without permissions (Safari asks after the user picks it), applied by the Import step. | `canGetPermissions` | `browser/components/migration/MigratorBase.sys.mjs:264` |
| `MigratorBase.getSourceProfiles` | source (engine only) | Part of the wizard's test for listing a migrator: an array must be non-empty, null is a source without a profile list. | `getSourceProfiles` | `browser/components/migration/MigratorBase.sys.mjs:122` |
| `MigratorBase.brandImage` | source (engine only) | The chrome:// logo of a migrator; chrome re-encodes it as a data URL for the onboarding page, which cannot load chrome:// images. | `brandImage` | `browser/components/migration/MigratorBase.sys.mjs:100` |
| `migrator key chrome` | source (engine only) | Key of the Chrome migrator: the onboarding Import step reports availability under it and the wizard preselects it. | `'chrome'` | `browser/components/migration/ChromeProfileMigrator.sys.mjs:127` |
| `migrator key safari` | source (engine only) | Key of the Safari migrator: the onboarding Import step reports availability under it and the wizard preselects it. | `'safari'` | `browser/components/migration/SafariProfileMigrator.sys.mjs:564` |
| `migrator key chromium-edge` | source (engine only) | Key of the Edge migrator: the onboarding Import step reports availability under it and the wizard preselects it. | `'chromium-edge'` | `browser/components/migration/ChromeProfileMigrator.sys.mjs:1247` |
| `migrator key brave` | source (engine only) | Key of the Brave migrator: the onboarding Import step reports availability under it and the wizard preselects it. | `'brave'` | `browser/components/migration/ChromeProfileMigrator.sys.mjs:1226` |
| `migrator key vivaldi` | source (engine only) | Key of the Vivaldi migrator: the onboarding Import step reports availability under it and the wizard preselects it. | `'vivaldi'` | `browser/components/migration/ChromeProfileMigrator.sys.mjs:1367` |
| `migrator key opera` | source (engine only) | Key of the Opera migrator: the onboarding Import step reports availability under it and the wizard preselects it. | `'opera'` | `browser/components/migration/ChromeProfileMigrator.sys.mjs:1310` |
| `migration-wizard.setState` | source (engine only) | The import host wraps the wizard element's setState once to add state.migratorKey to the first selection state, so an onboarding tile opens the wizard with its browser selected. | `src/browser/base/content/bento-migration-host.js#wizard.setState` | `browser/components/migration/content/migration-wizard.mjs:446` |
| `MigrationWizardChild.setComponentState` | source (engine only) | The wizard actor delivers every state through the element's own setState (Cu.waiveXrays(el).setState), which is what lets the host's wrapper see it. | `src/browser/base/content/bento-migration-host.js#setComponentState` | `browser/components/migration/MigrationWizardChild.sys.mjs:454` |
| `migration-wizard selection state migratorKey` | source (engine only) | Key of the migrator the selection page selects. A key the page does not list throws and leaves the wizard on its loading page, so the host adds it only when listed. | `src/browser/base/content/bento-migration-host.js#state.migratorKey` | `browser/components/migration/content/migration-wizard.mjs:726` |
| `migration-wizard selection state migrators` | source (engine only) | Entries (each with a key) the selection page lists; the host checks the chosen key against them. | `src/browser/base/content/bento-migration-host.js#state.migrators` | `browser/components/migration/content/migration-wizard.mjs:682` |
| `MigrationWizardConstants.PAGES.SELECTION` | source (engine only) | Page id of the wizard's selection state, which the host imports from chrome://browser/content/migration/migration-wizard-constants.mjs. | `src/browser/base/content/bento-migration-host.js#migration-wizard-constants.mjs` | `browser/components/migration/content/migration-wizard-constants.mjs:18` |
| `migration-wizard #browser-profile-selector` | source (engine only) | Profile selector button inside the wizard's shadow root; the host restyles it. | `src/browser/base/content/bento-migration-host.js#browser-profile-selector` | `browser/components/migration/content/migration-wizard.mjs:56` |
| `migration-wizard .resource-selection-details` | source (engine only) | Resource list details block the host restyles. | `src/browser/base/content/bento-migration-host.js#resource-selection-details` | `browser/components/migration/content/migration-wizard.mjs:83` |
| `migration-wizard #resource-selection-summary` | source (engine only) | Summary line of the resource list the host restyles. | `src/browser/base/content/bento-migration-host.js#resource-selection-summary` | `browser/components/migration/content/migration-wizard.mjs:84` |
| `migration-wizard #resource-type-list` | source (engine only) | Resource checkbox list the host restyles. | `src/browser/base/content/bento-migration-host.js#resource-type-list` | `browser/components/migration/content/migration-wizard.mjs:89` |
| `migration-wizard .resource-progress` | source (engine only) | Progress list the host restyles. | `src/browser/base/content/bento-migration-host.js#resource-progress` | `browser/components/migration/content/migration-wizard.mjs:129` |
| `migration-wizard .resource-progress-group` | source (engine only) | Progress rows the host restyles. | `src/browser/base/content/bento-migration-host.js#resource-progress-group` | `browser/components/migration/content/migration-wizard.mjs:130` |
| `IOUtils::Encryption::MAGIC_NUMBER` | source (engine only) | The header IOUtils writes before an encrypted file. SessionWriter encrypts session files only when browser.sessionstore.encryption.available and .enabled are both true. The session merge reader reads no keys, so when a snapshot fails to decode and starts with 'mozEnc' it reports the source as encrypted instead of importing an older plaintext backup. A changed header makes it fall back silently again. | `extensions/bento-tools/experiments/bento-external-sessions/api.js#ENCRYPTED_SESSION_MAGIC` | `xpcom/ioutils/IOUtils.h:820` |
| `gBrowser.setIcon` | source (engine only) | Sets a merged tab's icon while the tab is still lazy (no linkedPanel), as SessionStore does for a pending tab (#updateTabLabelAndIcon). It accepts only chrome:, about:, resource: and data: URLs (a remote URL is refused and logged); Bento passes only a data:image URI built from sniffed bytes. It stores the URL as browser.mIconURL, which is not one of the lazy browser's bound properties, so it does not insert the browser and the tab stays asleep. TabAttrModified(image) then reaches tabs.onUpdated as favIconUrl (ext-browser _favIconUrl reads getIcon). The tab is reached through its documentGlobal. | `extensions/bento-tools/experiments/bento-external-sessions/api.js#setUnloadedTabIcon` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:1652` |
| `Node.documentGlobal` | source (engine only) | The chrome window of a tab element (the name Firefox now uses for ownerGlobal); the session merge reaches the tab's gBrowser through it to set an imported icon. | `extensions/bento-tools/experiments/bento-external-sessions/api.js#documentGlobal` | `dom/webidl/Node.webidl:117` |
| `tabs.onUpdated favIconUrl from TabAttrModified image` | source (engine only) | A tab's icon change (setIcon fires TabAttrModified with image) reaches tabs.onUpdated as favIconUrl, whose value is gBrowser.getIcon(tab) (ext-browser _favIconUrl). This is how an icon the session merge sets on a sleeping tab reaches TabRegistry and the sidebar. | `extensions/bento-tools/src/tabs/TabRegistry.ts#favIconUrl` | `browser/components/extensions/parent/ext-tabs.js:362` |
| `Sqlite.openConnection` | source (engine only) | Opens the session merge's private copy of a source browser's icon database (resource://gre/modules/Sqlite.sys.mjs, export Sqlite; read-write, because a read-only pager fails with SQLITE_READONLY_ROLLBACK on a copied hot journal), runs its SELECTs with positional parameters and an onRow callback so rows are not buffered, interrupts them at a deadline (interrupt) and closes the connection; a BLOB column comes back as an array of byte values. | `extensions/bento-tools/experiments/bento-external-sessions/api.js#SQLITE_URL` | `toolkit/modules/Sqlite.sys.mjs:1408` |
| `MozBrowser.permanentKey` | source (engine only) | The key SessionStore's caches use for a tab's browser, a plain object Tabbrowser assigns when it creates the browser (a lazy tab's stand-in has it too, and reading it does not insert the browser). The session merge passes it to TabStateCache.update. | `extensions/bento-tools/experiments/bento-external-sessions/api.js#permanentKey` | `browser/components/tabbrowser/Tabbrowser.sys.mjs:3188` |
| `TabStateCache.update` | source (engine only) | SessionStore's per-browser cache of tab state (moz-src:///browser/components/sessionstore/TabStateCache.sys.mjs, export TabStateCache). update merges fields by permanentKey; a null value deletes the field. The merge passes { image: null } so the saved session reads the icon from the tab (see the two entries below). | `extensions/bento-tools/experiments/bento-external-sessions/api.js#setUnloadedTabIcon`, `extensions/bento-tools/experiments/bento-external-sessions/api.js#TAB_STATE_CACHE_URL` | `browser/components/sessionstore/TabStateCache.sys.mjs:110` |
| `SessionStore caches a restored tab image` | source (engine only) | tabs.create({ discarded }) ends in SessionStore.setTabState, whose #restoreTab caches image: "" for a tab state without an icon. Left there, that empty image is what the session saves (and what #updateTabLabelAndIcon sets when the tab wakes), so a merged tab would lose its icon on restart. | `extensions/bento-tools/experiments/bento-external-sessions/api.js#setUnloadedTabIcon` | `browser/components/sessionstore/SessionStore.sys.mjs:6903` |
| `TabState.collect saves getIcon` | source (engine only) | With no image in the tab's cached state, TabState.collect saves gBrowser.getIcon(tab), which is how a merged tab's icon reaches Bento's own session and comes back after a restart. | `extensions/bento-tools/experiments/bento-external-sessions/api.js#setUnloadedTabIcon` | `browser/components/sessionstore/TabState.sys.mjs:232` |
| `Places favicons.sqlite schema` | source (engine only) | The session merge reads a Firefox or Zen profile's favicons.sqlite (a private copy) for merged tabs' icons: moz_pages_w_icons.page_url joined through moz_icons_to_pages to moz_icons (width, data), and moz_icons by icon_url for a session icon URL or a site's root /favicon.ico. Places records an SVG's width as 65535. A renamed table or column makes the query fail and the tabs keep the default icon; the source profile may come from another Firefox version, so this tracks the current schema only. | `extensions/bento-tools/experiments/bento-external-sessions/api.js#firefoxIcons` | `toolkit/components/places/nsPlacesTables.h:227` |
| `FINAL_TARGET_FILES.actors` | source (engine only) | Bento actors ship through browser/actors/moz.build and load from resource:///actors/. The shell bus relay actors (BentoShellBus) sit in a second FINAL_TARGET_FILES.actors block beside the sorted list; the parent module is imported by the chrome-bridge experiment and the actor registration under the same resource:///actors/ URL, because resource:// and resource://app/ spellings load separate module instances. | `registerContentKeyActor`, `registerShellBusActor`, `patches/chrome-layout/04-bento-key-actors.patch#BentoKeyChild`, `patches/chrome-layout/04-bento-key-actors.patch#BentoShellBusChild`, `registerAboutThemes`, `patches/chrome-layout/04-bento-key-actors.patch#BentoAboutThemeChild` | `browser/actors/moz.build:92` |
| `Animatable.getAnimations pseudoElement option` | source (engine only) | Selects only the owned native panel ::after animations so preparation can finish its running border-color CSSTransitions before mask collection, without scanning descendants or finishing other motion. | `src/browser/actors/BentoModePresentation.sys.mjs#settleNativeFocusRings` | `dom/webidl/Animatable.webidl:27` |
| `Window.windowUtils` | source (engine only) | Submits current native/child style state through privileged window utilities before releasing the shared opaque UI hold. | `src/browser/actors/BentoModePresentation.sys.mjs#windowUtils`, `src/browser/actors/BentoShellBusChild.sys.mjs#windowUtils` | `dom/webidl/Window.webidl:602` |
| `nsIDOMWindowUtils.updateLayerTree` | source (engine only) | Each child submits once before its actor ACK; the parent submits after those ACKs. Upgrades must preserve synchronous display-list receipt fencing. | `src/browser/actors/BentoModePresentation.sys.mjs#updateLayerTree`, `src/browser/actors/BentoShellBusChild.sys.mjs#updateLayerTree` | `dom/interfaces/base/nsIDOMWindowUtils.idl:116` |
| `nsDOMWindowUtils.UpdateLayerTree receipt fence` | source (engine only) | The child ACK follows WaitOnTransactionProcessed; the final parent compositor flush can therefore fence the shared scene-builder after all child display lists arrive. | `src/browser/actors/BentoShellBusChild.sys.mjs#submitModeDocument` | `dom/base/nsDOMWindowUtils.cpp:433` |
| `nsIDOMWindowUtils.syncFlushCompositor` | source (engine only) | One parent compositor fence follows current child submissions before old-root opacity playback. No per-frame flush. | `src/browser/actors/BentoModePresentation.sys.mjs#syncFlushCompositor` | `dom/interfaces/base/nsIDOMWindowUtils.idl:2186` |
| `GeometryUtils BoxQuadOptions.ignoreTransforms` | source (engine only) | ChromeOnly untransformed quads preserve exact local radii when fractional page clips and public opaque shell surfaces map through native hosts. | `src/browser/actors/BentoModePresentation.sys.mjs#ignoreTransforms`, `src/browser/actors/BentoShellBusChild.sys.mjs#ignoreTransforms` | `dom/webidl/GeometryUtils.webidl:25` |
| `BrowsingContext.currentWindowGlobal` | source (engine only) | Mode participant queries and overlay reveals bind to the actual current WindowGlobal and reject navigation-stale replies. | `src/browser/actors/BentoShellBusParent.sys.mjs#currentWindowGlobal`, `src/browser/base/content/bento-shell-mount.js#setOverlayPresentation` | `dom/chrome-webidl/BrowsingContext.webidl:353` |
| `WindowGlobalParent.getActor` | source (engine only) | Gets the current overlay document actor for an acknowledged native-host presentation update before reveal. | `src/browser/base/content/bento-shell-mount.js#setOverlayPresentation` | `dom/chrome-webidl/WindowGlobalActors.webidl:209` |
| `JSActor.sendQuery` | source (engine only) | Waits for the overlay actor to apply parent-owned presentation state synchronously before native reveal or focus. | `src/browser/base/content/bento-shell-mount.js#setOverlayPresentation`, `src/browser/actors/BentoShellBusParent.sys.mjs#sendQuery`, `src/browser/actors/BentoShellBusChild.sys.mjs#sendQuery` | `dom/chrome-webidl/JSActor.webidl:16` |
| `JSWindowActorChild.document` | source (engine only) | Binds presentation updates to the actor document; a WindowProxy may already refer to a replacement page during navigation. | `src/browser/actors/BentoShellBusChild.sys.mjs#this.document` | `dom/chrome-webidl/JSWindowActor.webidl:60` |
| `CanonicalBrowsingContext.topChromeWindow` | source (engine only) | The BentoShellBus parent actor reads it to find the browser window that hosts a shell frame, and takes the document's window id and privacy from it (embedderElement.ownerGlobal is null for these frames). preferences.js reads the window that hosts about:preferences to copy its Bento color mode onto the page root. It reads it again on every 'bento-ui-color-mode' notification, on visibilitychange and on focus, because a tab moved to another window keeps the document. | `patches/core-ui/12-center-native-preferences.patch#topChromeWindow`, `src/browser/actors/BentoShellBusParent.sys.mjs#topChromeWindow` | `dom/chrome-webidl/BrowsingContext.webidl:355` |
| `DOMFrameContentLoaded` | source (engine only) | Chrome-only event fired on a top window, capture phase, when a frame's document has parsed; SubDialog injects its sheets on the same event. On the about:preferences window gSubDialog's dialogOptions.styleSheets carries bento-chrome-tokens.css and preferences.js copies the page root's data-bento-theme and data-color-mode onto a .dialogFrame document's root. On the browser window the mount script does the same for a .dialogFrame whose document links preferences.css (Clear recent history through gDialogBox): it inserts the token sheet before preferences.css and sets the Default theme and the window's mode. Either way the token sheet's Mux tokens resolve in the dialog from its first paint. | `patches/core-ui/12-center-native-preferences.patch#DOMFrameContentLoaded`, `bridgePreferenceDialog` | `toolkit/modules/SubDialog.sys.mjs:857` |
| `dialogFrame` | source (engine only) | Class of the <browser> in the about:preferences dialog template that SubDialog clones into #dialogStack for each Settings subdialog. preferences.js matches it on DOMFrameContentLoaded and queries #dialogStack .dialogFrame on each color mode change to copy the mode onto open subdialog roots. | `patches/core-ui/12-center-native-preferences.patch#dialogFrame` | `browser/components/preferences/preferences.xhtml:279` |
| `window-modal-dialog-template` | source (engine only) | The browser window's gDialogBox clones this template's <browser class="dialogFrame"> into #window-modal-dialog for each window-modal dialog (Clear recent history among them). The mount script matches .dialogFrame on DOMFrameContentLoaded and queries every .dialogFrame in the window on each color mode write (writeGrantedChromeMode), bridging only those whose document links preferences.css; tab-modal frames from #dialogStackTemplate carry the same class. | `bridgePreferenceDialog` | `browser/base/content/browser.xhtml:142` |
| `JSWindowActorParent.manager` | source (engine only) | The BentoShellBus parent actor reads its WindowGlobalParent to check which document a relayed message comes from. | `src/browser/actors/BentoShellBusParent.sys.mjs#manager` | `dom/chrome-webidl/JSWindowActor.webidl:26` |
| `WindowGlobalParent.documentURI` | source (engine only) | The BentoShellBus parent actor accepts a message only from a document of the bento-shell extension: it reads the loaded document scheme and host here, and a null or foreign URI is refused, so a web page that reached the actor cannot speak for a window. | `src/browser/actors/BentoShellBusParent.sys.mjs#documentURI`, `src/browser/base/content/bento-shell-mount.js#setOverlayPresentation` | `dom/chrome-webidl/WindowGlobalActors.webidl:159` |
| `WebExtensionPolicy.getByID` | source (engine only) | The BentoShellBus parent actor looks up the bento-shell policy by add-on id to learn the moz-extension host that its documents have. | `src/browser/actors/BentoShellBusParent.sys.mjs#getByID`, `src/browser/actors/BentoShellBusChild.sys.mjs#getByID` | `dom/chrome-webidl/WebExtensionPolicy.webidl:294` |
| `WebExtensionPolicy.mozExtensionHostname` | source (engine only) | The host of the bento-shell policy is the identity check for the BentoShellBus actor: a document whose moz-extension host differs is not a shell document, and its messages are dropped. | `src/browser/actors/BentoShellBusParent.sys.mjs#mozExtensionHostname`, `src/browser/actors/BentoShellBusChild.sys.mjs#mozExtensionHostname` | `dom/chrome-webidl/WebExtensionPolicy.webidl:31` |
| `build/moz.build MOZ_APPUPDATE_HOST consumer` | source (engine only) | build/moz.build substitutes CONFIG["MOZ_APPUPDATE_HOST"] into the application.ini [AppUpdate] URL, whose default is aus5.mozilla.org. Stock configure never defines the key; patches/experiments/03 adds the option, and the generated mozconfig exports bento.json updates.hostname. If the consumer moved, an updater-enabled build would ask Mozilla. | `patches/experiments/03-appupdate-host-configure.patch#MOZ_APPUPDATE_HOST`, `scripts/bento-build.mjs#MOZ_APPUPDATE_HOST` | `build/moz.build:97` |
| `application.ini [AppUpdate] URL template` | source (engine only) | The URL of the update client comes from this template, compiled into the application data (build/appini_header.py) and read at runtime; only the host is substitutable. artifacts:check requires the Bento host prefix in the generated and packaged application.ini and as a literal in the main binary. | `scripts/validate-bento-artifacts.mjs#AppUpdate` | `build/application.ini.in:55` |
| `updater/moz.build update certificate channel selection` | source (engine only) | GENERATED_FILES primaryCert.h and secondaryCert.h take their inputs from a MOZ_UPDATE_CHANNEL branch: Mozilla certificates for release, beta, esr and the nightly names, dep1.der and dep2.der for anything else. patches/experiments/04 adds a bento branch ahead of them that selects branding/bento/update-certificates. The updater verifies MARs only against these two. | `patches/experiments/04-updater-bento-certificates.patch#MOZ_UPDATE_CHANNEL`, `scripts/update-readiness.mjs#BENTO_CHANNEL` | `toolkit/mozapps/update/updater/moz.build:110` |
| `gen_cert_header.create_header` | source (engine only) | The generated certificate headers embed the raw bytes of each input DER file as a uint8_t array; artifacts:check finds Bento's two committed DER files inside the shipped updater binary. | `patches/experiments/04-updater-bento-certificates.patch#update-certificates` | `toolkit/mozapps/update/updater/gen_cert_header.py:19` |
| `UpdateSettings.mm accepted MAR channels` | source (engine only) | On macOS the accepted MAR channels live in updater.app/Contents/Frameworks/UpdateSettings.framework, built from ACCEPTED_MAR_CHANNEL_IDS through this format string. artifacts:check requires the framework and config.status.json ACCEPTED_MAR_CHANNEL_IDS; the wrong-channel round-trip fixture proves the runtime behavior. | `scripts/validate-bento-artifacts.mjs#UpdateSettings.framework` | `toolkit/mozapps/update/updater/macos-frameworks/UpdateSettings/UpdateSettings.mm:9` |
| `update-packaging add-if-not list` | source (engine only) | make_full_update.sh adds UpdateSettings.framework and ChannelPrefs.framework with add-if-not, so an update keeps the installed copies and the accepted channel is never replaced by a MAR. The signing identity must therefore stay stable across releases. | `scripts/bento-build.mjs#make_full_update.sh` | `tools/update-packaging/common.sh:98` |
| `UpdateService updateIsAtLeastAsOldAs` | source (engine only) | The update client skips an offered update whose version is lower, or equal with the same BuildID. Bento publishes only strictly higher versions and the update service orders by version alone, so this comparison must keep its semantics. | `docs/build-tooling.md#updateIsAtLeastAsOldAs` | `toolkit/mozapps/update/UpdateService.sys.mjs:1955` |
| `UpdateService getCanApplyUpdates` | source (engine only) | Decides whether an install can take updates; on macOS a stock build assumes the privileged helper can elevate when the install is not writable. Bento defers elevated updates and plans a patch that returns false there, so this function is where a manual-update fallback hooks in. | `docs/build-tooling.md#getCanApplyUpdates` | `toolkit/mozapps/update/UpdateService.sys.mjs:702` |
| `UpdateService AppUpdateURL policy` | source (engine only) | CheckerService.getUpdateURL replaces the compiled update URL with the AppUpdateURL enterprise policy when one is active. The isolated round trip points a release build at the test update host this way, through the macOS preferences reader, so no test hostname is compiled in. | `docs/build-tooling.md#AppUpdateURL` | `toolkit/mozapps/update/UpdateService.sys.mjs:5507` |
| `mach macos-sign command` | source (engine only) | Release signing runs mach macos-sign for the nested signing order and entitlement map. Its channel auto-detection accepts only org.mozilla bundle ids, so Bento passes the channel explicitly, and it cannot sign the symlinked objdir app. | `docs/build-tooling.md#macos-sign` | `tools/signing/macos/mach_commands.py:24` |
| `extensions.installDistroAddons` | source (engine only) | Bento sets nothing: the default (true) makes Firefox look in distribution/extensions on every startup and install what it finds. uBlock Origin reaches the profile this way, so a build or profile that turns the pref off installs no uBlock Origin. | `scripts/distribution-addons.mjs#distribution` | `toolkit/mozapps/extensions/internal/XPIProvider.sys.mjs:76` |
| `XPIProvider.installDistributionAddons scan` | source (engine only) | Installs each <id>.xpi in XREAppDist/extensions (Contents/Resources/distribution/extensions on macOS) into the profile at startup and ignores any file that is not named after a valid add-on id, which is why the repository file is named <id>.xpi. | `scripts/distribution-addons.mjs#FINAL_TARGET_FILES.distribution.extensions` | `toolkit/mozapps/extensions/internal/XPIProvider.sys.mjs:3201` |
| `XRE_APP_DISTRIBUTION_DIR` | source (engine only) | XREAppDist is <GreD>/distribution, the app resources folder and not browser/. The generated moz.build clears DIST_SUBDIR for that reason. A move of this folder leaves the XPI where Firefox no longer looks and uBlock Origin is not installed. | `scripts/distribution-addons.mjs#DIST_SUBDIR` | `toolkit/xre/nsXREDirProvider.cpp:481` |
| `browser/app/distribution moz.build` | source (engine only) | The model for the generated moz.build: DIST_SUBDIR = "" and FINAL_TARGET_FILES.distribution put a file in the app-level distribution folder. Bento uses the same two lines for the uBlock Origin XPI. | `scripts/distribution-addons.mjs#DIST_SUBDIR` | `browser/app/distribution/moz.build:5` |
| `package-manifest distribution folder` | source (engine only) | Upstream packages distribution/ only when BUILT_BY_MOZILLA is set, and Bento is not built by Mozilla (that flag also installs distribution.ini, which names the build Mozilla official). The patch adds distribution/extensions to the packaged files, so a packaged Bento carries the uBlock Origin XPI. | `patches/core-ui/21-package-distribution-extensions.patch#distribution/extensions` | `browser/installer/package-manifest.in:473` |
| `extensions.installedDistroAddon.<id>` | source (engine only) | Firefox sets it to true when it installs a distribution add-on and does not install one again while it is true and the add-on has no state. That is what keeps a removed uBlock Origin removed, across restarts and app updates. Bento never clears or sets it. | `scripts/distribution-addons.mjs#distribution` | `toolkit/mozapps/extensions/internal/XPIInstall.sys.mjs:4395` |
| `installDistributionAddon install source` | source (engine only) | A distribution install records installTelemetryInfo.source as "distribution". The private window grant runs only for an add-on with that source, so a uBlock Origin the user installed from addons.mozilla.org is never granted anything. | `extensions/bento-tools/experiments/bento-privacy/api.js#installTelemetryInfo` | `toolkit/mozapps/extensions/internal/XPIInstall.sys.mjs:4359` |
| `resource://gre/modules/AddonManager.sys.mjs` | module (runtime) | The private window grant looks uBlock Origin up by id here. A moved module or export leaves the grant failing at every start, after it has spent its one chance. | `extensions/bento-tools/experiments/bento-privacy/api.js#AddonManager` | `toolkit/mozapps/extensions/AddonManager.sys.mjs:4088` |
| `resource://gre/modules/ExtensionPermissions.sys.mjs` | module (runtime) | The private window grant reads and stores the add-on permission through this module. A moved module or export leaves uBlock Origin without private window access. | `extensions/bento-tools/experiments/bento-privacy/api.js#ExtensionPermissions` | `toolkit/components/extensions/ExtensionPermissions.sys.mjs:317` |
| `AddonManager.getAddonByID` | source (engine only) | Resolves the installed uBlock Origin to an addon wrapper (installTelemetryInfo, isActive, reload). It answers null when the add-on is not installed, which the grant treats as nothing to do. | `extensions/bento-tools/experiments/bento-privacy/api.js#getAddonByID` | `toolkit/mozapps/extensions/AddonManager.sys.mjs:4416` |
| `AddonWrapper.reload` | source (engine only) | Restarts the add-on after its private window permission is stored, because an extension reads that permission only at startup. Without the reload the grant takes effect on the next browser start. | `extensions/bento-tools/experiments/bento-privacy/api.js#addon.reload` | `toolkit/mozapps/extensions/internal/XPIDatabase.sys.mjs:1511` |
| `ExtensionPermissions.get` | source (engine only) | Reads the permissions stored for an add-on id (module resource://gre/modules/ExtensionPermissions.sys.mjs). The private window grant skips an add-on whose stored permissions already include private browsing, such as the old built-in uBlock Origin in an existing profile. | `extensions/bento-tools/experiments/bento-privacy/api.js#ExtensionPermissions.get` | `toolkit/components/extensions/ExtensionPermissions.sys.mjs:351` |
| `ExtensionPermissions.add` | source (engine only) | Stores a permission for an add-on id. The private window grant calls it with internal:privateBrowsingAllowed, as the about:addons toggle does, and then reloads the add-on because an extension reads the permission only at startup. | `extensions/bento-tools/experiments/bento-privacy/api.js#ExtensionPermissions.add` | `toolkit/components/extensions/ExtensionPermissions.sys.mjs:431` |
| `internal:privateBrowsingAllowed` | source (engine only) | The stored permission that lets an add-on run in private windows. Only a privileged add-on gets it automatically, and an addons.mozilla.org add-on is not privileged, so Bento stores it once for uBlock Origin. A renamed permission makes the grant do nothing. | `extensions/bento-tools/experiments/bento-privacy/api.js#PRIVATE_BROWSING_PERMISSION` | `toolkit/components/extensions/Extension.sys.mjs:177` |
| `resource://gre/modules/PlacesUtils.sys.mjs` | module (runtime) | The Places API. The Bookmarks view and popup read and write bookmarks through bento-places, and the mount script reads bookmark state for the panel header star. | `getPlacesUtils`, `extensions/bento-tools/experiments/bento-places/api.js#PlacesUtils.sys.mjs` | `toolkit/components/places/PlacesUtils.sys.mjs:416` |
| `resource://gre/modules/ExtensionUtils.sys.mjs` | module (runtime) | ExtensionError is the only error an experiment method can throw that its caller sees; a plain Error reaches the extension with a hidden message. | `extensions/bento-tools/experiments/bento-places/api.js#ExtensionUtils.sys.mjs` | `toolkit/components/extensions/ExtensionUtils.sys.mjs:44` |
| `PlacesUtils.bookmarks` | source (engine only) | A lazy getter that returns a frozen Proxy over Bookmarks.sys.mjs, falling back to nsINavBookmarksService. Every PlacesUtils.bookmarks member below is looked up in Bookmarks.sys.mjs. | `extensions/bento-tools/experiments/bento-places/api.js#PlacesUtils.bookmarks` | `toolkit/components/places/PlacesUtils.sys.mjs:3038` |
| `PlacesUtils.promiseBookmarksTree` | source (engine only) | getTree reads the whole bookmarks tree in one call: each item carries tags as one comma-separated string, the URL's first keyword, the page charset, dates in microseconds, and the type as a TYPE_X_MOZ_PLACE* string. remove reads each removed subtree first to remember its charsets and keywords. renameTag reads the tags root's children (the tag folders, titled with the tag) to find the folder a change of case retitles. | `extensions/bento-tools/experiments/bento-places/api.js#promiseBookmarksTree` | `toolkit/components/places/PlacesUtils.sys.mjs:1736` |
| `PlacesUtils.isValidGuid` | source (engine only) | Checks every GUID an experiment method receives before it reaches Places. | `extensions/bento-tools/experiments/bento-places/api.js#isValidGuid` | `toolkit/components/places/PlacesUtils.sys.mjs:505` |
| `PlacesUtils.{TYPE_X_MOZ_PLACE,TYPE_X_MOZ_PLACE_CONTAINER,TYPE_X_MOZ_PLACE_SEPARATOR}` | source (engine only) | The type strings promiseBookmarksTree puts on its items; getTree maps them to bookmark, folder and separator. | `extensions/bento-tools/experiments/bento-places/api.js#TYPE_X_MOZ_PLACE]`, `extensions/bento-tools/experiments/bento-places/api.js#TYPE_X_MOZ_PLACE_CONTAINER`, `extensions/bento-tools/experiments/bento-places/api.js#TYPE_X_MOZ_PLACE_SEPARATOR` | `toolkit/components/places/PlacesUtils.sys.mjs:418` |
| `PlacesUtils.keywords.fetch` | source (engine only) | Lists every keyword of a URL (onResult sees each, in cache insertion order) for getTree, keyword events, added bookmarks and fetchUrlMeta, from Places' in-memory keyword cache. setKeyword fetches `previous` by keyword (a string) to check it belongs to the URL before EditKeyword replaces it. | `extensions/bento-tools/experiments/bento-places/api.js#keywords.fetch` | `toolkit/components/places/PlacesUtils.sys.mjs:2439` |
| `PlacesUtils.keywords.insert` | source (engine only) | Puts back a keyword an undo of Bento's removal left out (the undo restores only the URL's first). Places keeps one keyword per URL and POST data and moves a keyword another URL holds, so bento-places inserts only a keyword no URL holds, for POST data the URL has no keyword for. | `extensions/bento-tools/experiments/bento-places/api.js#keywords.insert(` | `toolkit/components/places/PlacesUtils.sys.mjs:2521` |
| `PlacesUtils.tagging` | source (engine only) | A lazy service getter for @mozilla.org/browser/tagging-service;1. Tags belong to a URL, not to one bookmark. | `extensions/bento-tools/experiments/bento-places/api.js#tagging` | `toolkit/components/places/PlacesUtils.sys.mjs:3051` |
| `PlacesUtils.favicons` | source (engine only) | A lazy service getter for @mozilla.org/browser/favicon-service;1. | `extensions/bento-tools/experiments/bento-places/api.js#favicons` | `toolkit/components/places/PlacesUtils.sys.mjs:3027` |
| `PlacesUtils.observers` | source (engine only) | The PlacesObservers namespace. bento-places listens for bookmark additions, GUID changes and tag, keyword, favicon and time changes only while the extension listens. | `extensions/bento-tools/experiments/bento-places/api.js#observers.addListener`, `extensions/bento-tools/experiments/bento-places/api.js#observers.removeListener` | `toolkit/components/places/PlacesUtils.sys.mjs:464` |
| `PlacesObservers.addListener` | source (engine only) | Registers one callback for a list of event types; it receives batches of events. | `extensions/bento-tools/experiments/bento-places/api.js#observers.addListener` | `dom/chrome-webidl/PlacesObservers.webidl:23` |
| `PlacesObservers.removeListener` | source (engine only) | Removes the callback addListener registered, with the same type list. | `extensions/bento-tools/experiments/bento-places/api.js#observers.removeListener` | `dom/chrome-webidl/PlacesObservers.webidl:29` |
| `bookmarks-restore-{begin,success,failed}` | source (engine only) | Observer topics (Services.obs) that bracket an HTML or JSON import and a restore. bento-places forwards them as restore phases; tools reloads the whole tree when a restore succeeds, because the individual changes are not all reported. | `extensions/bento-tools/experiments/bento-places/api.js#'bookmarks-restore-begin'`, `extensions/bento-tools/experiments/bento-places/api.js#'bookmarks-restore-success'`, `extensions/bento-tools/experiments/bento-places/api.js#'bookmarks-restore-failed'` | `toolkit/components/places/PlacesUtils.sys.mjs:460` |
| `PlacesUtils.bookmarks.fetch` | source (engine only) | Resolves the default save folder (a GUID must name an existing item) and reads a new or restored item's lastModified (a Date) for bookmark-added, which does not carry it. | `extensions/bento-tools/experiments/bento-places/api.js#bookmarks.fetch(` | `toolkit/components/places/Bookmarks.sys.mjs:1560` |
| `PlacesUtils.bookmarks.fetchTags` | source (engine only) | Lists every tag with the number of bookmarks that have it, for the tag suggestions and the Tags list. | `extensions/bento-tools/experiments/bento-places/api.js#bookmarks.fetchTags()` | `toolkit/components/places/Bookmarks.sys.mjs:1760` |
| `PlacesUtils.bookmarks.getLocalizedTitle` | source (engine only) | The localized name of a root folder (the database holds "toolbar", "menu"). It throws for an item that is not a user root, which getTree guards against. | `extensions/bento-tools/experiments/bento-places/api.js#getLocalizedTitle` | `toolkit/components/places/Bookmarks.sys.mjs:229` |
| `PlacesUtils.bookmarks.userContentRoots` | source (engine only) | The four user roots (toolbar, menu, unfiled, mobile), whose titles are localized. | `extensions/bento-tools/experiments/bento-places/api.js#userContentRoots` | `toolkit/components/places/Bookmarks.sys.mjs:136` |
| `PlacesUtils.bookmarks.{rootGuid,menuGuid,toolbarGuid,unfiledGuid,mobileGuid}` | source (engine only) | The fixed GUIDs of the root and the four user roots: the tree starts at the root, and the default save folder falls back to the toolbar. | `extensions/bento-tools/experiments/bento-places/api.js#rootGuid`, `extensions/bento-tools/experiments/bento-places/api.js#toolbarGuid`, `extensions/bento-tools/experiments/bento-places/api.js#['toolbar', 'menu', 'unfiled']`, `extensions/bento-tools/experiments/bento-places/api.js#mobileGuid` | `toolkit/components/places/Bookmarks.sys.mjs:122` |
| `PlacesUtils.bookmarks.tagsGuid` | source (engine only) | The tags root, which holds the tag folders and is never a place to save to. getTree leaves it out. | `extensions/bento-tools/experiments/bento-places/api.js#tagsGuid` | `toolkit/components/places/Bookmarks.sys.mjs:130` |
| `PlacesUtils.bookmarks.{TYPE_BOOKMARK,TYPE_FOLDER,TYPE_SEPARATOR}` | source (engine only) | The numeric item types: bookmark-added itemType is compared with TYPE_BOOKMARK, and the default folder must be TYPE_FOLDER. | `extensions/bento-tools/experiments/bento-places/api.js#TYPE_BOOKMARK`, `extensions/bento-tools/experiments/bento-places/api.js#TYPE_FOLDER` | `toolkit/components/places/Bookmarks.sys.mjs:79` |
| `PlacesUtils.tagging.getTagsForURI` | source (engine only) | Reads a URL's current tags so setTags untags and tags only the difference, and for fetchUrlMeta after a bookmark's URL changed. | `extensions/bento-tools/experiments/bento-places/api.js#tagging.getTagsForURI` | `toolkit/components/places/TaggingService.sys.mjs:271` |
| `PlacesUtils.favicons.getFaviconForPage` | source (engine only) | Resolves a page's icon, at a preferred width, to an nsIFavicon or null. The shell cannot load page-icon: URLs, so the parent hands over data URLs. | `extensions/bento-tools/experiments/bento-places/api.js#favicons.getFaviconForPage` | `toolkit/components/places/nsIFaviconService.idl:137` |
| `nsIFavicon.dataURI` | source (engine only) | The icon as a data: URL; bento-places drops one longer than 128 KB. | `extensions/bento-tools/experiments/bento-places/api.js#dataURI` | `toolkit/components/places/nsIFaviconService.idl:184` |
| `PlacesEventType.{bookmark-tags-changed,bookmark-keyword-changed,favicon-changed,bookmark-time-changed}` | source (engine only) | The Places event types bento-places subscribes to for what browser.bookmarks does not report. favicon-changed fires for every page, not only bookmarked ones. | `extensions/bento-tools/experiments/bento-places/api.js#'bookmark-tags-changed'`, `extensions/bento-tools/experiments/bento-places/api.js#'bookmark-keyword-changed'`, `extensions/bento-tools/experiments/bento-places/api.js#'favicon-changed'`, `extensions/bento-tools/experiments/bento-places/api.js#'bookmark-time-changed'` | `dom/chrome-webidl/PlacesEvent.webidl:34` |
| `PlacesEventType.{bookmark-added,bookmark-guid-changed}` | source (engine only) | bookmark-added is read for what a new or restored item carries beyond browser.bookmarks' onCreated: Sync's tags (its merge sends no tags or keyword event), the URL's keywords, the page charset (put back when an undo finds it gone), the visits and the modified time; tools takes the creation itself from browser.bookmarks. bookmark-guid-changed (Sync deduplication gives an item a new GUID, which browser.bookmarks does not report) makes tools read the whole tree again. | `extensions/bento-tools/experiments/bento-places/api.js#'bookmark-added'`, `extensions/bento-tools/experiments/bento-places/api.js#'bookmark-guid-changed'` | `dom/chrome-webidl/PlacesEvent.webidl:16` |
| `PlacesBookmark.itemType` | source (engine only) | Tells a bookmark from a folder or separator on bookmark-added; only a bookmark has tags, keywords, a charset or visits. | `extensions/bento-tools/experiments/bento-places/api.js#event.itemType` | `dom/chrome-webidl/PlacesEvent.webidl:171` |
| `PlacesBookmarkAddition.tags` | source (engine only) | A new bookmark's tags as one comma-separated string. Sync's merge reports a new bookmark's tags only here, so bento-places forwards them as a tags change. | `extensions/bento-tools/experiments/bento-places/api.js#splitTags(event.tags)` | `dom/chrome-webidl/PlacesEvent.webidl:240` |
| `PlacesEvent.type` | source (engine only) | Tells the four event types apart in one listener. | `extensions/bento-tools/experiments/bento-places/api.js#event.type` | `dom/chrome-webidl/PlacesEvent.webidl:89` |
| `PlacesBookmark.{guid,url,isTagging}` | source (engine only) | The bookmark an event is about: its GUID and URL, and isTagging for the bookmarks Places keeps under the tags root, which bento-places drops. | `extensions/bento-tools/experiments/bento-places/api.js#event.guid`, `extensions/bento-tools/experiments/bento-places/api.js#event.url`, `extensions/bento-tools/experiments/bento-places/api.js#event.isTagging` | `dom/chrome-webidl/PlacesEvent.webidl:176` |
| `PlacesBookmarkChanged.lastModified` | source (engine only) | The new modified time (milliseconds) on tag and time events. | `extensions/bento-tools/experiments/bento-places/api.js#event.lastModified` | `dom/chrome-webidl/PlacesEvent.webidl:400` |
| `PlacesBookmarkTags.tags` | source (engine only) | The tags a bookmark has after a bookmark-tags-changed event (a sequence, copied with Array.from). It fires once per bookmark that shares the URL. | `extensions/bento-tools/experiments/bento-places/api.js#event.tags` | `dom/chrome-webidl/PlacesEvent.webidl:462` |
| `PlacesBookmarkTime.dateAdded` | source (engine only) | The added time (milliseconds) after bookmark-time-changed, which fires only when dateAdded or lastModified is set through the Bookmarks API. | `extensions/bento-tools/experiments/bento-places/api.js#event.dateAdded` | `dom/chrome-webidl/PlacesEvent.webidl:484` |
| `PlacesFavicon.url` | source (engine only) | The page whose icon changed, so tools can drop its cached data URL. | `extensions/bento-tools/experiments/bento-places/api.js#event.url` | `dom/chrome-webidl/PlacesEvent.webidl:538` |
| `resource://gre/modules/PlacesTransactions.sys.mjs` | source (engine only) | Firefox's bookmark undo manager, shared with the Library, the sidebar and the star panel: every bento-places write is one of its transactions or one batch of them, so Undo in either place undoes the other's edits. Loaded lazily by the experiment, so it is not in the runtime probe list. | `extensions/bento-tools/experiments/bento-places/api.js#PlacesTransactions.sys.mjs` | `toolkit/components/places/PlacesTransactions.sys.mjs:307` |
| `PlacesTransactions.{batch,undo,redo,topUndoEntry,topRedoEntry}` | source (engine only) | A batch is one history entry; a failed member is logged and skipped (its result undefined). undo and redo act on the top entry and resolve when done. topUndoEntry and topRedoEntry return the history arrays themselves, which keep their identity while they move between the undo and redo sides, so bento-places numbers them (a WeakMap) to name one step. Places reports no change of the stack, so tools reads it again after each write and delta. | `extensions/bento-tools/experiments/bento-places/api.js#PT().batch(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().undo()`, `extensions/bento-tools/experiments/bento-places/api.js#PT().redo()`, `extensions/bento-tools/experiments/bento-places/api.js#topUndoEntry`, `extensions/bento-tools/experiments/bento-places/api.js#topRedoEntry` | `toolkit/components/places/PlacesTransactions.sys.mjs:314` |
| `PlacesTransactions.clearTransactionsHistory` | source (engine only) | Clears the shared undo stack (the Library's too) after a restore: every step on it names nodes the restore replaced. | `extensions/bento-tools/experiments/bento-places/api.js#clearTransactionsHistory()` | `toolkit/components/places/PlacesTransactions.sys.mjs:401` |
| `Bookmarks.update (title of a tag folder)` | source (engine only) | A tag's change of case (a rename, or the inspector's tag edit) retitles its folder under the tags root (EditTitle, whose undo restores the old title), with the saved searches that name the tag in the same step. Places treats a tag folder's title change as a tag rename: it reports bookmark-tags-changed for every bookmark with the tag, which tools applies, and the tagging service follows the new title. | `extensions/bento-tools/experiments/bento-places/api.js#recaseTransactions` | `toolkit/components/places/Bookmarks.sys.mjs:953` |
| `PlacesTransactions.{NewBookmark,NewFolder,NewSeparator}` | source (engine only) | Create nodes; each resolves to the GUID Places chose (none can be given), which tools hands back as BookmarksChange.created. NewBookmark takes the tags too; a keyword is an EditKeyword in the same batch. The input property names are part of the contract. | `extensions/bento-tools/experiments/bento-places/api.js#PT().NewBookmark(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().NewFolder(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().NewSeparator(` | `toolkit/components/places/PlacesTransactions.sys.mjs:1070` |
| `PlacesTransactions.{Move,EditTitle,EditUrl,EditKeyword,SortByName,Remove}` | source (engine only) | The edits. Move's newIndex is the drop slot before the move (-1 appends). EditTitle on a tag folder renames the tag (a change of case only: RenameTag's Tag and Untag match a tag case-blind, and Tag's undo would untag). EditUrl moves the old URL's tags to the new one. EditKeyword replaces oldKeyword (keeping its POST data) on the URL that keyword names, '' removes it; its undo puts oldKeyword back, so a keyword given at creation names the URL's keyword without POST data it replaces. SortByName sorts each run between separators, folders first. Remove's undo puts subtrees back with their GUIDs, dates, tags and the URL's first keyword, but not the page charset or the other keywords. | `extensions/bento-tools/experiments/bento-places/api.js#.Move({ guids`, `extensions/bento-tools/experiments/bento-places/api.js#PT().EditTitle(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().EditUrl(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().EditKeyword(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().SortByName(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().Remove(` | `toolkit/components/places/PlacesTransactions.sys.mjs:1206` |
| `PlacesTransactions.{Tag,Untag,RenameTag}` | source (engine only) | Tag and untag several URLs in one step, and rename a tag (a name another tag has merges them; place: queries naming the tag follow). Tag makes a bookmark in Other Bookmarks for a URL that has none, so tools refuses unbookmarked URLs. | `extensions/bento-tools/experiments/bento-places/api.js#PT().Tag(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().Untag(`, `extensions/bento-tools/experiments/bento-places/api.js#PT().RenameTag(` | `toolkit/components/places/PlacesTransactions.sys.mjs:1509` |
| `PlacesUtils.promiseDBConnection` | source (engine only) | The read-only Places connection getVisits queries with executeCached. | `extensions/bento-tools/experiments/bento-places/api.js#promiseDBConnection` | `toolkit/components/places/PlacesUtils.sys.mjs:1579` |
| `moz_places.{url,visit_count,last_visit_date,url_hash}, moz_bookmarks.{type,fk}` | source (engine only) | getVisits reads the visit count and last visit (microseconds) of every bookmarked page in one query, or of listed URLs through url_hash, hash() and carray() as History.fetchMany does. The Library's Visit Count and Most Recent Visit columns show the same two columns. | `extensions/bento-tools/experiments/bento-places/api.js#VISITS_SQL` | `toolkit/components/places/nsPlacesTables.h:10` |
| `History.fetchMany url_hash and carray` | source (engine only) | The SQL shape getVisits copies for a list of URLs: Places' hash() and the carray() binding of a JS array. | `extensions/bento-tools/experiments/bento-places/api.js#carray(:urls)` | `toolkit/components/places/History.sys.mjs:1157` |
| `PlacesUtils.history.{fetch,update}, PlacesUtils.CHARSET_ANNO` | source (engine only) | A page charset is a page annotation: fetch with includeAnnotations reads it (fetchUrlMeta, bookmark-added), and update with an annotations Map puts back the one a removal remembered when an undo finds the orphaned page expired. | `extensions/bento-tools/experiments/bento-places/api.js#history.fetch(`, `extensions/bento-tools/experiments/bento-places/api.js#history.update(`, `extensions/bento-tools/experiments/bento-places/api.js#CHARSET_ANNO` | `toolkit/components/places/PlacesUtils.sys.mjs:440` |
| `History.{fetch includeAnnotations,update annotations}` | source (engine only) | fetch's includeAnnotations option gives the page's annotations as a Map (pageInfo.annotations); update with an annotations Map writes them. The charset is read and put back through these. | `extensions/bento-tools/experiments/bento-places/api.js#includeAnnotations: true`, `extensions/bento-tools/experiments/bento-places/api.js#annotations: new Map(` | `toolkit/components/places/History.sys.mjs:158` |
| `OpenedConnection.executeCached` | source (engine only) | Runs the visits query on the read-only Places connection; resolves to rows read with getResultByName. | `extensions/bento-tools/experiments/bento-places/api.js#executeCached(` | `toolkit/modules/Sqlite.sys.mjs:700` |
| `PlacesEventType.{page-visited,page-removed,history-cleared}` | source (engine only) | Keep the visit count and last visit of bookmarked pages current: page-visited carries both, page-removed and history-cleared make tools read them again. page-visited fires for every page. | `extensions/bento-tools/experiments/bento-places/api.js#'page-visited'`, `extensions/bento-tools/experiments/bento-places/api.js#'page-removed'`, `extensions/bento-tools/experiments/bento-places/api.js#'history-cleared'` | `dom/chrome-webidl/PlacesEvent.webidl:11` |
| `PlacesVisit.{url,visitTime,visitCount}` | source (engine only) | A visit's page, time (milliseconds) and the page's visit count after it. | `extensions/bento-tools/experiments/bento-places/api.js#event.visitTime`, `extensions/bento-tools/experiments/bento-places/api.js#event.visitCount` | `dom/chrome-webidl/PlacesEvent.webidl:97` |
| `PlacesBookmarkAddition.{dateAdded,visitCount,lastVisitDate}` | source (engine only) | A new or restored bookmark's added time and its page's visits, sent with the bookmark-added payload. | `extensions/bento-tools/experiments/bento-places/api.js#event.lastVisitDate` | `dom/chrome-webidl/PlacesEvent.webidl:250` |
| `browser.bookmarks.showMobileBookmarks` | source (engine only) | Sync sets it when the account has mobile bookmarks; Firefox then shows Mobile Bookmarks in the Library and sidebar. bento-places reads and observes it, and the manager shows the root while it is true or the root has children. | `extensions/bento-tools/experiments/bento-places/api.js#MOBILE_PREF` | `toolkit/components/places/PlacesSyncUtils.sys.mjs:28` |
| `browser.tabs.{warnOnOpen,maxOpenBeforeWarn}` | source (engine only) | The prefs behind the Library's prompt before opening many bookmarks in tabs. bookmarks/prepareOpen answers them so the view asks first the same way. | `extensions/bento-tools/experiments/bento-places/api.js#WARN_ON_OPEN_PREF`, `extensions/bento-tools/experiments/bento-places/api.js#MAX_OPEN_PREF` | `browser/app/profile/firefox.js:1159` |
| `moz-src:///browser/components/places/PlacesUIUtils.sys.mjs` | source (engine only) | The Library's UI helpers. bento-places pastes through them and reads the Library's dialog titles. Loaded lazily by the experiment, so it is not in the runtime probe list. | `extensions/bento-tools/experiments/bento-places/api.js#PlacesUIUtils.sys.mjs` | `browser/components/places/PlacesUIUtils.sys.mjs:353` |
| `PlacesUIUtils.handleTransferItems` | source (engine only) | The Library's paste and drop: copies Places nodes of this session by GUID (PT.Copy), moves them for a cut of this profile (PT.Move), and makes new bookmarks from URL and text items, all in one PlacesTransactions batch (one undo step). bento-places passes a duck-typed insertion point { isTag: false, guid, getIndex() } and a null view (no result batching). An item whose type is not a supported flavour, or a container from another session, makes it throw, so bento-places drops those first. | `extensions/bento-tools/experiments/bento-places/api.js#handleTransferItems(` | `browser/components/places/PlacesUIUtils.sys.mjs:1172` |
| `PlacesUIUtils.promptLocalization` | source (engine only) | The Library's prompt strings (browser/placesPrompts.ftl), so the file dialogs bento-places opens carry the same localized titles and filter name. | `extensions/bento-tools/experiments/bento-places/api.js#promptLocalization.formatValueSync` | `browser/components/places/PlacesUIUtils.sys.mjs:1890` |
| `places-bookmarks-{import,export,backup-title,restore-title,restore-filter-name}` | source (engine only) | The Fluent ids of the Library's Import, Export, Backup and Restore dialog titles and the JSON filter name. A missing id leaves a dialog without a title. | `extensions/bento-tools/experiments/bento-places/api.js#'places-bookmarks-import'`, `extensions/bento-tools/experiments/bento-places/api.js#'places-bookmarks-export'`, `extensions/bento-tools/experiments/bento-places/api.js#'places-bookmarks-backup-title'`, `extensions/bento-tools/experiments/bento-places/api.js#'places-bookmarks-restore-title'`, `extensions/bento-tools/experiments/bento-places/api.js#'places-bookmarks-restore-filter-name'` | `browser/locales/en-US/browser/placesPrompts.ftl:11` |
| `PlacesUtils.{wrapNode,unwrapNodes,getFolderContents,instanceId,endl}` | source (engine only) | Copy serializes history result nodes (from getFolderContents with items included, closed afterwards) with wrapNode, as the Library's controller does: Places JSON carries itemGuid, parentGuid and instanceId, the session id paste compares to copy or move by GUID. Text flavours are joined by endl. Paste parses the clipboard with unwrapNodes (JSON for Places flavours, URL and title pairs, one URL per text line, place: skipped, unparsable addresses listed as invalid). | `extensions/bento-tools/experiments/bento-places/api.js#PU.wrapNode(`, `extensions/bento-tools/experiments/bento-places/api.js#PU.unwrapNodes(`, `extensions/bento-tools/experiments/bento-places/api.js#getFolderContents(`, `extensions/bento-tools/experiments/bento-places/api.js#PU.instanceId`, `extensions/bento-tools/experiments/bento-places/api.js#PU.endl` | `toolkit/components/places/PlacesUtils.sys.mjs:485` |
| `PlacesUtils.{TYPE_X_MOZ_URL,TYPE_HTML,TYPE_PLAINTEXT}` | source (engine only) | The clipboard flavours after Places JSON, in the Library's order: URL and title pairs, HTML, plain text. | `extensions/bento-tools/experiments/bento-places/api.js#PU.TYPE_X_MOZ_URL`, `extensions/bento-tools/experiments/bento-places/api.js#PU.TYPE_HTML`, `extensions/bento-tools/experiments/bento-places/api.js#PU.TYPE_PLAINTEXT` | `toolkit/components/places/PlacesUtils.sys.mjs:429` |
| `text/x-moz-place-action and text/x-moz-place-empty (Library cut and paste)` | source (engine only) | The clipboard contract between the Library and bento-places: the action flavour, last, is "copy,<profile>" or "cut,<profile>" with the profile folder's leaf name; a cut pastes as a move only in the same profile; after a cut is pasted the clipboard holds only text/x-moz-place-empty, so a second paste finds nothing. A change here breaks cut and paste between the two. | `extensions/bento-tools/experiments/bento-places/api.js#ACTION_FLAVOR`, `extensions/bento-tools/experiments/bento-places/api.js#EMPTY_FLAVOR`, `extensions/bento-tools/experiments/bento-places/api.js#'ProfD'` | `browser/components/places/content/controller.js:75` |
| `PlacesUtils.TYPE_X_MOZ_PLACE_ACTION` | source (engine only) | The action flavour's name, which bento-places spells out. | `extensions/bento-tools/experiments/bento-places/api.js#'text/x-moz-place-action'` | `toolkit/components/places/PlacesUtils.sys.mjs:435` |
| `resource://gre/modules/{BookmarkHTMLUtils,BookmarkJSONUtils,PlacesBackups}.sys.mjs` | source (engine only) | The modules behind the Library's Import and Backup menu, loaded lazily by bento-places. | `extensions/bento-tools/experiments/bento-places/api.js#BookmarkHTMLUtils.sys.mjs`, `extensions/bento-tools/experiments/bento-places/api.js#BookmarkJSONUtils.sys.mjs`, `extensions/bento-tools/experiments/bento-places/api.js#PlacesBackups.sys.mjs` | `toolkit/components/places/moz.build:79` |
| `BookmarkHTMLUtils.{exportToFile,importFromURL}` | source (engine only) | Export to and import from an HTML file, as the Library's menu does. The import adds to the bookmarks (replace defaults to false) and brackets itself with the bookmarks-restore topics. | `extensions/bento-tools/experiments/bento-places/api.js#BookmarkHTMLUtils.exportToFile(`, `extensions/bento-tools/experiments/bento-places/api.js#BookmarkHTMLUtils.importFromURL(` | `toolkit/components/places/BookmarkHTMLUtils.sys.mjs:106` |
| `PlacesTransactions.RenameTag saved searches (place: queries naming a tag)` | source (engine only) | RenameTag points the saved searches (place: queries) naming the old tag at the new one, but only those naming its exact spelling, and a change of case is a retitle that edits none. bento-places finds them with RenameTag's own query (the place: url_hash range, url LIKE '%tag=%'), reads the tag parameters from the query (by hand: the experiment's global has no URLSearchParams; %XX decoded as Places' query parser (NS_UnescapeURL) decodes it, and the new name written with encodeURIComponent, where RenameTag writes a space as +, which that parser keeps), and points every one naming the tag in any case at the new name (EditUrl, and EditTitle for one titled with the tag) in the same step, before RenameTag, which then finds none. | `extensions/bento-tools/experiments/bento-places/api.js#TAG_QUERIES_SQL`, `extensions/bento-tools/experiments/bento-places/api.js#queryRetags` | `toolkit/components/places/PlacesTransactions.sys.mjs:1646` |
| `PlacesUtils.keywords.reassign (a bookmark changes URL)` | source (engine only) | A bookmark's new URL (Bookmarks.update, so EditUrl) moves every keyword of the old URL to the new one and first deletes the keywords the new URL had; EditUrl's undo moves the moved ones back but cannot restore the deleted ones. bento-places refuses a change between two URLs that both have keywords, and the view says why before sending it. | `extensions/bento-tools/experiments/bento-places/api.js#requireKeywordsKept` | `toolkit/components/places/PlacesUtils.sys.mjs:2709` |
| `BookmarkJSONUtils backup format and import` | source (engine only) | What a restore accepts. import() erases every bookmark, drops a top-level node rooted at tagsFolder, resolves a root without a GUID by its `root` name (or the mobile annotation) and skips any root that is not a user root, so a JSON file of another shape erased the collection and imported nothing. bento-places checks the file the same way first (at least one user root, and under the roots only folders, separators and bookmarks with a URL) and refuses anything else. import() reads only the root object's children, so the extra keywords Bento keeps in `bento.keywords` on the root are ignored by plain Firefox. | `extensions/bento-tools/experiments/bento-places/api.js#backupBookmarkCount`, `extensions/bento-tools/experiments/bento-places/api.js#BACKUP_ROOT_NAMES`, `extensions/bento-tools/experiments/bento-places/api.js#MOBILE_ROOT_ANNO` | `toolkit/components/places/BookmarkJSONUtils.sys.mjs:258` |
| `PrivateBrowsingUtils.isWindowPrivate (bento-places)` | source (engine only) | A file dialog or the migration wizard opens only over the regular window that asked; a private one is refused. | `extensions/bento-tools/experiments/bento-places/api.js#PrivateBrowsingUtils.sys.mjs`, `extensions/bento-tools/experiments/bento-places/api.js#isWindowPrivate(` | `toolkit/modules/PrivateBrowsingUtils.sys.mjs:18` |
| `extension.windowManager.get` | source (engine only) | bento-places maps the WebExtension window id tools passes (the window that sent the action) to its browser window, so a file dialog and the migration wizard open over that window and never over whichever is in front. get throws for an id the extension cannot see; the wrapper's window is the chrome window. | `extensions/bento-tools/experiments/bento-places/api.js#windowManager.get(` | `browser/components/extensions/parent/ext-browser.js:1353` |
| `BookmarkJSONUtils.importFromFile` | source (engine only) | Restore from a .json or .jsonlz4 backup with replace: true, which removes every bookmark first; bracketed by the bookmarks-restore topics. bento-places calls it only with a confirmed request, on a staged copy of the bytes it checked, and again on its safety backup when the import throws or brings back no bookmark (it skips entries it cannot insert, such as a numeric title, and returns the count). | `extensions/bento-tools/experiments/bento-places/api.js#BookmarkJSONUtils.importFromFile(` | `toolkit/components/places/BookmarkJSONUtils.sys.mjs:97` |
| `BookmarkJSONUtils.exportToFile` | source (engine only) | Writes the safety backup bento-places takes before a restore erases anything, as plain JSON and without touching the automatic backups folder (saveBookmarksToJSONFile would). | `extensions/bento-tools/experiments/bento-places/api.js#BookmarkJSONUtils.exportToFile(` | `toolkit/components/places/BookmarkJSONUtils.sys.mjs:156` |
| `PlacesUtils.keywords.remove` | source (engine only) | Removes a keyword beyond Latin-1 that a keyword edit replaces, outside the undo step: its removal notifies an empty keyword, while EditKeyword's undo would put it back and throw, clearing the undo history. | `extensions/bento-tools/experiments/bento-places/api.js#keywords.remove(` | `toolkit/components/places/PlacesUtils.sys.mjs:2645` |
| `PlacesBackups.{getBackupFiles,getDateForFile,getBookmarkCountForFile,getFilenameForDate,saveBookmarksToJSONFile}` | source (engine only) | The automatic backups the Library's Restore menu lists (paths newest first; the date and the bookmark count come from the file name, the count as a string or null), the default backup file name, and a JSON backup to a chosen file. | `extensions/bento-tools/experiments/bento-places/api.js#PlacesBackups.getBackupFiles()`, `extensions/bento-tools/experiments/bento-places/api.js#PlacesBackups.getDateForFile(`, `extensions/bento-tools/experiments/bento-places/api.js#PlacesBackups.getBookmarkCountForFile(`, `extensions/bento-tools/experiments/bento-places/api.js#PlacesBackups.getFilenameForDate()`, `extensions/bento-tools/experiments/bento-places/api.js#PlacesBackups.saveBookmarksToJSONFile(` | `toolkit/components/places/PlacesBackups.sys.mjs:166` |
| `browser.bookmarks.defaultLocation` | source (engine only) | The pref behind PlacesUIUtils.defaultParentGuid, which the native star panel and the Library use as the default save folder. bento-places reads and writes it with the same meaning: empty is the toolbar; "toolbar", "menu" and "unfiled" name those roots; any other value is a GUID that must exist, else the toolbar. | `extensions/bento-tools/experiments/bento-places/api.js#DEFAULT_LOCATION_PREF` | `browser/components/places/PlacesUIUtils.sys.mjs:1903` |

<!-- firefox-compat:end -->
<!-- prettier-ignore-end -->
