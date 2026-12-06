# Workspace implementation

Part of the [technical notes index](../core-functionality-technical.md).

Workspace metadata lives in `extensions/bento-tools/src/workspaces/WorkspaceStore.ts`.
Each workspace has an `id`, `name`, optional `themeId`, optional `icon`, and
`createdAt` timestamp.

The store tracks two active-workspace concepts:

- `#lastGlobalActiveId`: persisted fallback for legacy or not-yet-window-scoped
  callers.
- `#activeIdByWindow`: per-window active workspace map, persisted via
  `browser.sessions.setWindowValue`.

`workspace/activate` is scoped to the requesting window when the shell dispatch
has a `__windowId`. In the single-window case, the activation also refreshes
`#lastGlobalActiveId` so `pnpm run dev` relaunches can fall back to the
workspace that was visible when the browser quit, even if Firefox does not
restore that window's SessionStore value. When more than one window is tracked,
per-window activation does not change the global fallback. Bento currently
enforces one workspace per window. If another window already owns a workspace,
activation returns `conflict` and the handler focuses the owning window instead
of rendering the same workspace in two windows. `activateWorkspaceInWindow`
(`workspaces/activateInWindow.ts`) owns that activate-or-focus step for
`workspace/activate` and for the `workspace-1` to `workspace-9` keyboard commands
(`keyboard/bindings.ts`). A command resolves its window from the tab Firefox passes
to `commands.onCommand` (126+), else `windows.getLastFocused`, then reads it with
`windows.get`. It acts only on a `normal`, non-incognito window: a popup or private
window, or a position past the last workspace, does nothing. The
position is the index in `snapshot().workspaces` (creation order), the same order
the switcher and the palette's shortcut hints use.

Shell-side workspace state is mirrored in
`extensions/bento-shell/src/state/workspaces.ts`. Use
`selectActiveIdForWindow` or `useActiveWorkspaceIdForWindow`; do not assume the
global fallback is the active workspace for every window.
Single-workspace editing uses the edit-workspace layer of `workspace-layers.html`; all-workspace management
uses `workspace-palette.html`, opened from the workspace switcher through the
`useWorkspacePalette` title sentinel. Both surfaces use
`components/WorkspaceThemePicker/WorkspaceThemePicker.tsx`, which composes the
public Mux UI `Popover` and `SearchField` components over local
`BENTO_THEMES` metadata. `scripts/sync-theme-presets.mjs` generates that metadata
from Bento's repo-local Default theme plus the standard and monochromatic
themes exported by `@muxui/react/themes`; the count is whatever the pinned
package ships. The picker groups those
collections and renders compact interactive Mux UI `Card.Button` options with
the component's standard selected state. Each option exposes the package
description in a `Tooltip` on hover/focus. Standard ids use `standard-*`;
monochromatic ids use
`monochrome-*`, which keeps both Terracotta variants distinct. Legacy unprefixed
workspace ids resolve to the matching monochromatic theme. Theme selection
writes stable `Workspace.themeId` values:
The edit-workspace layer keeps the choice in draft state until Save dispatches
`workspace/update`, while `workspace-palette.html` dispatches
`workspace/update` immediately for the edited row. Theme search text stays local
to the picker and is not persisted or sent over the bridge. When the theme
popover opens, focus moves into its `SearchField`; that field uses `slot={null}`
to opt out of any surrounding input context so typing there stays local to the
picker.

The edit-workspace layer and `workspace-palette.html` re-icon workspaces with the
shared emoji picker in
`components/WorkspaceIconPicker/WorkspaceIconPicker.tsx`. The picker adapts
Mux UI's Emoji Picker recipe with `Popover`, `SearchField`, and `ListBox` over
`emojibase-data`'s English dataset. Vite emits `en/data.json` and
`en/messages.json` as local extension assets, and the picker fetches them only
when opened so the workspace editor cold-start JS budget does not absorb the
emoji collection. Bento flattens base emoji and skin-tone variants into the same
selectable grid, maps Emojibase categories to icon-only lucide tab buttons,
renders Emojibase subgroup sections inside the active category tab, and uses
the Emojibase group/subgroup messages for labels and search. The emoji grid and
category tab strip hide native scrollbars to prevent first-open
vertical/horizontal scrollbar flashes while preserving internal scrolling.
Selecting an icon from the picker or pressing the icon control's overlaid clear
button still writes `changes.icon`: the edit-workspace layer keeps the value in
draft state until Save dispatches `workspace/update`, while
`workspace-palette.html` dispatches `workspace/update` immediately for the
edited row. The shared `Workspace.icon` schema remains an optional string stored
in `bento.workspaces`.
Existing non-emoji strings are not migrated or rejected: the picker trigger
displays them as legacy custom icons, the overlaid clear button can clear them,
and the picker can replace them with an emoji. The emoji search field uses
`slot={null}`, and the popover contains Escape so the first Escape closes only
the icon picker before a second Escape can close the workspace editor dialog.
Workspace avatars that render emoji icons set `data-bento-emoji-icon="true"` in
the sidebar trigger and workspace switcher menu, then override the themed avatar
background to persistent white in both color modes. Initials and legacy custom
strings keep the workspace theme background. The sidebar workspace switcher
trigger keeps Mux UI's neutral button shape but overrides that variant's
background, border, and text colors with `--color-*` tokens so the control
follows the active workspace brand instead of the neutral palette. The trigger
is rendered as a fixed top sidebar section before the URL address field, so
workspace switching remains reachable after scrolling long tab lists.
`useWorkspaceHasPlayingAudio()` and `useWorkspaceIdsWithPlayingAudio()` derive
workspace-level audio state from the mirrored `TabSnapshot` map, including tabs
rendered as panels. `WorkspaceSwitcher` uses the first hook for its active
avatar and `workspace-layers/SwitcherLayer.tsx` uses the second for every menu row;
both render the shared `WorkspaceAudioParticles` layer only when a workspace has
an `audible && !muted` tab. The layer is positioned outside `Avatar.Root` so its
notes can float beyond the avatar's clipped bounds. It emits finite notes on the
same varied upward paths as panel navigator particles; an audio-off update stops
new emissions while existing notes complete their fade-out (each note removes
itself through `afterMotion` on its animation end, with a timer fallback sized from
the computed animation, so a note never outlives a changed duration). Menu particles use
`--muxui-semantic-color-neutral-30` so they contrast with the menu surface.

The workspace editor is a chrome-mounted `Dialog` frame that reads
`useWorkspacesStore`, dispatches `workspace/update`, `workspace/activate`,
`workspace/create`, and `workspace/delete`, and keeps non-empty delete
confirmation in the normal confirm overlay above the still-mounted manager.
The dialog title is visible as "Edit workspaces". The manager does not render a
custom corner close icon; it uses the default `Dialog.Close` affordance plus the
footer text Close button. The Add workspace action lives at the bottom of the
scrollable workspace list, after the existing workspace rows. Workspace rows
render the icon picker as the first column and do not duplicate that icon beside
the name input. Rows share the icon-column width as their control block size so
the name input, icon trigger, theme trigger, status button, and delete button
stay visually level.
Rows are unframed: no row padding, border, outline, shadow, or fill; the parent
list gap is the row separator.
Workspace name fields keep draft text in local `WorkspacePalette` state while
typing and only dispatch `workspace/update` from blur, with Enter blurring the
field.

Sidebar tab multi-selection lives in
`extensions/bento-shell/src/components/TabList/TabList.tsx`. Selection is UI
state scoped to the active rendered workspace: Cmd/Ctrl-click toggles a row,
Shift-click selects a contiguous range, plain click activates the tab and clears
selection, and workspace switches clear selection. The sidebar mirrors selected
tab ids through `BENTO_SELECTED_TABS` title IPC because Firefox's reserved
Cmd/Ctrl+W close command is handled by chrome before the sidebar iframe can
reliably intercept it; chrome closes the mirrored multi-selection before falling
back to single active-tab close behavior. Every multi-selection close (Cmd/Ctrl+W,
the context menu, Close tabs above/below/other) dispatches one `tabs/close`, which
tools runs as a single batch so all rows fade together; see the batched close
note under
[Chrome rendering pitfalls](chrome-panel-rendering.md#chrome-rendering-pitfalls).
The mirror must only emit when a
selection exists, or once to clear a previously mirrored selection; repeated
empty-selection title writes can stomp `BENTO_PANELS` before chrome reads it and
hide the panel strip. `TabRow` only receives a `selected` visual prop; tab
assignment remains tools-owned.
`TabList` also renders the visible `New tab` and `New panel` controls in a
non-scrolling action header at the top of each pane, above the virtualized
scroller and immediately below `SidebarAddressBar`. `New tab` calls
`signalAddrbarOpen('newTab')` from `App.tsx`
so the floating address/search bar opens and no blank tab is created until the
user commits. Indexed context-menu commands still dispatch `tab/create` with a
Firefox tab-strip `index` when a command needs a specific insertion point.
`New panel` dispatches `panel/openAt` with `about:newtab`,
`sourceTabId: null`, and `position: 'end'`. Tab and panel creation stay
tools-owned and use the same active-window and active-workspace assignment paths
as other entry points. Because the action header is a flex sibling of the
scroller rather than a virtual row, virtualization cannot unmount it and tab
scrolling cannot move it. Collapsed sidebar mode keeps the New control visible
as a square icon-only button with the Search trigger as a second square directly
under it (the sticky action area is two slots tall in the rail). The action row and each favicon-only tab row keep the
same `--bento-tab-row-height` as expanded mode so toggling the sidebar keeps row
geometry predictable. The collapsed host width is
`--bento-tab-strip-width-collapsed`, which reserves the favicon-only control
width plus symmetric `--bento-sidebar-collapsed-inline-padding`; that collapsed
padding is intentionally larger than the expanded section padding so active
favicon buttons do not sit tight against the rail edges.
The workspace switcher is the exception to applying that padding on the section
wrapper: in collapsed mode `.bento-shell-app__workspace-switcher` must keep
`padding-inline: 0`, while `.bento-workspace-switcher__trigger` is locked to the
same square `--bento-tab-row-height` width/min/max/height as tab-row controls.
The rail breathing room comes from the host width, not from shrinking the
switcher wrapper's content box; adding left/right padding there makes the active
workspace avatar background look squeezed instead of square.
Keep the chrome host pinned directly to this token rather than layering on a
second chrome-local `calc()`/`max()` fallback; live sidebar/window resize relies
on a single collapsed-width path. The token is rem-based and chrome's root font
size is not the shell's, so the chrome token sheet pins it in px (see
[Shell-sized lengths](../chrome-tokens.md#shell-sized-lengths)), and the mount sheet
rounds it to whole CSS pixels (`--bento-rail-width`, `round(..., 1px)`): the host is
52 px against the shell's 51.8 px reading, inside the rail switch's 1 px slack, and the
collapse choreography lays its rail read out at the rounded width. The host's width never transitions;
collapse and expand are the transform slide in
[Sidebar collapse and expand](#sidebar-collapse-and-expand).
Cmd/Ctrl+S is handled in `src/browser/base/content/bento-shell-mount.js` from a
capture-phase keydown listener because Firefox's `key_savePage` binding is
reserved for Bento. The handler reads `sidebarShortcutBehavior` from the latest
`BENTO_PANELS` payload. In `collapse` mode it toggles
`BentoSettings.sidebarCollapsed` and clears `sidebarHidden`; chrome shows the
change as the slide described below. In `hide` mode it
sets both `sidebarHidden=true` and `sidebarCollapsed=true`; the next shortcut
press clears both so the sidebar returns expanded. Both directions are the
slide described below; the hidden state itself is `.bento-sidebar-hidden` on
`#bento-shell-host`, `#bento-shell-splitter`, and
`#bento-shell-splitter-affordance`: it pins the host to the collapsed rail width,
cancels its hbox footprint with an equal negative right margin, translates the
rail off the left edge, and hides the splitter. A window capture
`pointermove`/`mousemove` handler (`attachHiddenSidebarHoverReveal`) toggles
`.bento-sidebar-hidden-revealed` while the pointer is within 12 px of the left edge or
over the host (host `pointerenter`/`pointerleave`, a short grace timer and window blur
hide it again), so the
collapsed rail slides over the content without changing the content layout. The slide
(`transform`, in and out through the one `.bento-sidebar-hidden` transition) runs on
the Mux `reveal` role's spring pair, 400 ms with no overshoot, like the push below;
there is no fade or delay, and `HIDE_GRACE_MS` (120 ms) is the pointer-leave grace
before the class goes, not a copy of a motion duration. A re-hover or a leave
mid-slide reverses the running transition from where it is.
While `sidebarHidden` is true, the divider, toolbar-navigation, and
bookmarks-toolbar alignment paths must treat the sidebar width as zero even
during hover reveal.
Expanded tab scrolling relies on the virtualizer's visible-range updates and
the native scrollbar. `TabListPane` reads the shell's rail visual state
(`useRailViewport`, the `data-bento-collapsed` attribute below) and skips its custom-scrollbar
pixel metrics, React state updates, and hide timer while expanded. Those updates
belong to the collapsed custom scrollbar, which remains responsible for thumb
position, hover visibility and pointer dragging. A layout effect synchronizes
current metrics when collapsing after an expanded scroll; the existing resize
observer keeps them current as the pane changes size. Expanding clears a pending
hide timer and scrolling visibility state. Keep the virtualizer, row slots,
active-tab reveal and folder anchoring independent of that pixel-only state.
Verify fine and large up/down direction changes, collapse at a nonzero scroll
position, thumb alignment/dragging, and return to expanded mode without a jump.

The end of the list can be covered by a floating sidebar card (the merge progress
card). `.bento-shell-app__list-region` holds `TabList` and the `SidebarCards`
container laid over its end; the container reports its reach (card height plus the
offset above the footer and the gap below the last row) to `useSidebarCardsStore`,
and `TabListPane` gives it to the virtualizer as `paddingEnd` and `scrollPaddingEnd`.
The padding is part of the virtualizer's total size, not CSS on the scroller, so
`getTotalSize()`, the viewport height, `scrollHeight` and the collapsed custom
scrollbar's metrics all include it; `scrollToIndex` for the active row
stops above the card. With no card the padding is 0. The search results list takes the
same inset as its end padding (`padding-block-end` on `.bento-tab-list-search__results`,
set inline from `useSidebarCardsStore`), and the cards sit above the pane's sticky bar
(`z-index` 4 against its 3), so a card stays visible and clickable over the results.
The results' `max-height` is the room from below the search field to the pane's bottom
edge: the pane is a size container (`container-type: size`, safe because `inset: 0`
fixes its size) and the rule reads `100cqh` minus what sits above the list. It was
`100vh` minus a row, which let the list run past the pane, whose `overflow: hidden`
clipped the last results (about 120 px at a 1004 px window) with or without a card.
Verify with a long list scrolled to its end, in the expanded sidebar and the
rail, that the last row clears the card, with the search open and a query matching
many tabs that the last result scrolls fully above it, and that the card appearing and
leaving moves no row it does not have to.

Tab rows remain fully paintable while mounted. Do not add
`content-visibility: auto` or intrinsic-size placeholders to these already
virtualized rows: Gecko can translate an existing row background into view
before its skipped label and favicon are painted. The virtualizer keeps a
bounded fifteen-row overscan on each side so native asynchronous scrolling
has painted adjacent rows while React updates its range. This adds twenty
mounted rows compared with the previous five-row buffer at an interior scroll
position, without mounting the entire list. Verify native six- and fourteen-row
wheel steps, rapid reversals, and collapsed scrolling; capture moving window
frames because settled DOM screenshots miss one-frame blanks. Check the first
native wheel separately from warmed scrolling.

Folder expand/collapse records the clicked folder row's offset inside the
virtualized scroller before dispatching `tabFolder/setCollapsed`, restores that
offset on the next row-model render, and suppresses the pane's one-shot
active-tab auto-scroll for that render. Without this anchor, collapsing a folder
that contains the active tab can move the active row to a peek slot and make the
sidebar jump away from the clicked folder.
The reveal and active-tab auto-scroll effects are keyed by the semantic display
row layout, not the `rows` array reference. Waking a discarded tab can emit
loading, discarded, title, and favicon metadata before its activation delta;
those metadata-only renders must not scroll to the previously active tab before
the activation render reveals the clicked tab. Structural changes such as pin,
folder, reorder, and collapsed-peek changes still produce a new layout key and
retain the folder-anchor suppression path above.
The active/current sidebar tab row is styled in
`extensions/bento-shell/src/components/TabRow/TabRow.css` with Mux UI
`--muxui-semantic-color-color-60` and its `-fg`, not neutral surface tokens, so the browser
current tab remains visually distinct from hover and multi-selection states.
The foreground override for active-row text and icons must stay unlayered
because Mux UI text, button, and icon utility styles are also unlayered; keeping
the override only inside `@layer bento.components` lets neutral utility colors
win.
Tab and folder label line boxes are centered by their row layout. The old
`top: 2px` text offset shifted Mux labels below the favicon center; keep that
offset removed and verify alignment in the isolated TabList Ladle story.
A tab that shows Firefox's crashed-tab page or an error page (unreachable site, certificate
warning, blocked site) reports `TabSnapshot.pageError`, set and cleared by `TabRegistry` from the
`bentoTabState` experiment, which reads the browser's actual document (the tabs API has no such
field, and the favicon and URL cannot tell). The mapping, what flips and clears it, and its
pitfalls are in
[shell-chrome-bridge.md](shell-chrome-bridge.md#page-error-signal-chrome-to-tools).
Sidebar audio controls are driven by `TabSnapshot.audible` and
`TabSnapshot.muted` from `extensions/bento-tools/src/tabs/TabRegistry.ts`.
`TabRow` renders the speaker button when either flag is true and dispatches
`tab/toggleMuted`; `extensions/bento-tools/src/messaging/protocol-handler.ts`
applies the mutation with `browser.tabs.update({ muted })`. Keep muted separate
from audible because muted media tabs must remain unmutable from the sidebar
even after Firefox stops reporting them as audible.
Panel-header audio controls use the same source state and action path. Tools
adds `audible` and `muted` to each `panels/sync` panel entry and re-emits
`panels/sync` when a panel tab's audio state changes; the shell forwards that
through `BENTO_PANELS`, and `bento-shell-mount.js` mirrors it in
`currentPanelAudioByTabId` for the chrome-injected header button beside Reload.
The top-toolbar panel navigator also consumes the same panel metadata. Normal and
grouped side-panel nav buttons toggle `.bento-panel-nav__icon--audible` and
their Lucide music-note particle overlay when any contained panel is
`audible && !muted`; the fixed main-slot button derives the equivalent state
from the selected Firefox tab's `soundplaying` and `muted` attributes. Both
paths must stay metadata updates on reused nav buttons, not navigator structural
signature input. The emitter must stop creating new notes when audio stops while
letting already-emitted finite particles finish their fade-out; do not remove the
particle layer abruptly for normal audio-off updates. The particle layer is
parented to `#bento-panel-nav`, not inside each favicon button or
`.bento-panel-nav__list`, because the favicon list is a horizontal scroll
container and clips child overflow.
`extensions/bento-shell/src/components/TabList/TabList.tsx` renders the New menu
and Search trigger in `bento-tab-list-pane__sticky-actions`, a fixed-height flex
sibling immediately before `bento-tab-list-pane__scroller`. The scroller alone
owns overflow and virtualization, so the action header stays immediately below
the persistent sidebar address row at every scroll offset. `displayRows.ts`
therefore contains only pinned tabs, folder/peek rows, and regular tabs; do not
reinsert creation controls into that virtual row model. `TabListPane` derives
the leading pinned/folder row count and exposes its height to `TabList.css` so
only that scrolling region receives the neutral-12 surface. When no pinned or
folder rows exist, the pseudo-element is omitted.

Manual verification must use a workspace long enough to scroll: record the
action header rectangle, scroll the pane substantially, and confirm its
rectangle is unchanged while the first visible tab changes. Repeat after
opening Search, and confirm the fixed row is replaced by the focused search
field and matching results without normal virtual rows remaining visible.

Tab and folder rows paint their own hover fill on `:hover`, and every part of a
row's hover switches instantly, on enter and on leave, in the same frame: the
fill, the hover actions and the title's mask. The fill is a `background-image`
layer (`linear-gradient` of `--bento-surface-hover`) rather than a
`background-color`, so it sits over a status tint or the selected accent instead
of replacing it, and hover changes no property in the row's `transition` list.
The tab row transitions only `opacity` and `transform` (its add and removal), so
the active, selected and status fills and the title colour also switch instantly,
in the same frame as the activation or selection change.
The row box already carries the folder indent and is the centered square of the
collapsed rail, so the fill needs no geometry of its own. There is no fill on the
active row (opaque, unchanged on hover), on a drag source (its `:hover` may stay
set during the drag; not verified in Gecko), on a folder drop target (its own `:hover` rule) or while
`data-bento-rail-transition` is set (rows move to the rail on their own). The
row's icon buttons (hover actions and the audio control) set `transition: none`,
so Mux's `interaction` fade does not delay their own hover fill. No script is
involved: hover is CSS `:hover` on the row.

List rows stack flush, with no gap, so the pointer moves from one row's hover straight
into the next and never crosses a strip that belongs to no row. The virtualizer's pitch
is one row slot, `--bento-tab-row-slot-height` (`bento-tokens.css`): the row height plus
`--bento-tab-row-padding-block` above and below, 0 today. `TabListPane` measures the
slot with one live probe; each virtual row wrapper is one slot tall and the tab or folder
row fills it, so its hover and active fill cover the whole slot. Setting
`--bento-tab-row-padding-block` to `calc(var(--muxui-reference-dimension-space-4xs) / 2)` gives each row the former
0.325rem between-rows gap back as padding, at the same pitch as before, with no script
change; the rail squares stay `--bento-tab-row-height` and centre in the taller slot. The
other spacing in the list (the scroller's start padding, New to Search, the search field
and its result cards) is the sidebar section gap, `--bento-tab-list-section-gap` in
`TabList.css`. Drag hit-testing reads the pointer against the viewport's rect (it carries
the scroll offset and sits below the scroller's start padding): the drop slot is the
nearest row boundary, the hovered row is `floor(y / slot)`, so the whole of a folder row
is its drop target and inserting above a folder is the lower half of the row above it.
The drop indicator sits on the boundary (`slot * pitch`), the pinned band is
`count * pitch` tall, and the rail choreography's row index (`readRows` in
`railLayout.ts`) divides by the row wrapper's height alone.

The New and Search buttons of the action bar (`.bento-tab-list__new-actions`)
get a sliding highlight with the same fill, which never leaves the bar.
`useHoverHighlight.ts` holds its engine (`useActionHoverHighlight`, a target
selector and a `place` function): a delegated `mouseover` on the bar finds the
button under the pointer and positions the highlight imperatively, so hover never
re-renders `TabListPane`. The action highlight is
`.bento-tab-list__action-highlight` (`aria-hidden`), the first child of the bar,
painted behind the positioned buttons. Its geometry is CSS's, not a measured
rect, because the Search trigger widens on hover and the New button shrinks with
it with a transition (see [palettes-and-address-bar.md](palettes-and-address-bar.md#sidebar-tab-and-panel-search)).
`place` sets `data-target` (`new` or `search`) and `TabList.css` gives each
target its final box from `--bento-tab-list-search-trigger-width`, the bar's
variable that holds the Search trigger's width right now: New is `left: 0` and
`100%` minus that width minus the bar gap; Search is at `100%` minus that width
with that width. The highlight transitions `left` and `width` with
`--muxui-semantic-motion-reveal-transition`, the same role the trigger, the
New button and the closed search field row use, so all of them land together.
A fresh show is
the one case that is not a pure CSS target: `place` writes the hovered button's
current box inline as the starting position (the trigger has only just begun to
widen), the hook flushes and sets `data-visible`, and `settleAction` removes the
inline `left` and `width` so CSS carries the highlight to the final box in step
with the button. Height, radius and fill come from CSS (`100%`,
`--muxui-semantic-shape-radius-s`, `--bento-surface-hover`). It is disabled
during a tab or folder drag, while the search field covers the buttons
(`searchOpen`), and while the New menu is open, so the button's open fill is not
stacked on the hover fill. In the collapsed rail the bar is two stacked squares,
New and the Search trigger: the highlight is one square (`left: 0`, `width: 100%`,
`height` the row height), `data-target` picks its `top` (`placeAction` writes the
fresh show's `top` inline like `left`), and it slides between the two on the reveal
spring; a target with no box hides the highlight. Both buttons paint no hover fill
of their own (the Mux button hover override in
[../mux-ui-component-customisations.md](../mux-ui-component-customisations.md)).
`.bento-tab-list__new-action-button[data-bento-menu-open='true']` keeps its
`--bento-surface-active` fill, which paints over the highlight.

A tab row's hover actions (Convert to panel, Close tab) paint no background, so
the hover fill, a selected tint or the active fill shows through the button area
and the button hover fills composite over it. `TabRow.css` hides the title under
the buttons with a mask instead of a backstop: while the actions are visible
(`.bento-tab-row:hover`, and the active row, where they are always shown) the
title's `mask-image` is transparent across the actions' width, ramping to opaque
over `--bento-tab-row-actions-fade` from the actions' left edge, which is the
fade the old gradient drew. The width is `--bento-tab-row-actions-inset` plus
`--bento-tab-row-action-count` (2, or 1 on the active row, which hides Convert)
times `--bento-tab-row-action-size`; the three `--bento-tab-row-*` tokens are in
`bento-tokens.css` and resolve to Mux tokens (`--muxui-control-size-sm`, the
size of an `IconButton size="sm"`, and the large and medium layout insets). The
actions' `padding-left` uses the same inset token. Short titles that end before
the buttons are unaffected. The mask is applied with the same selectors that set
the actions' `opacity: 1`, and neither is transitioned: the actions and the mask
switch together with `:hover`. The title transitions only `color` (the active
change). Activating a row also shows its actions at once.

Manual verification: use the TabList Ladle drag story (the only one that seeds
the workspace and panel readiness gates). Sweep the pointer down pinned, folder,
indented, selected, status-tinted and regular rows: each row's fill, actions and
title truncation appear and clear in the frame the pointer enters and leaves it,
with no trail. Set `data-bento-collapsed` on `<html>` (the fill is the centered
square), scroll a long list with the pointer still, close the hovered tab, and
drag a row (no fill on the source). For the action bar, hover New and Search and move between them (the
highlight glides, and once settled equals each button's box, including the
widened Search trigger), enter the bar directly over Search (the highlight
starts on the square trigger and widens with it, not already wide), leave the
bar, move from the bar into the first row (the bar highlight fades out, the row
fill appears at once), open
Search (the highlight stays hidden), and toggle `data-bento-collapsed` on
`<html>` with the pointer still over New. Real Bento (the shell in the sidebar frame) still needs a manual
hover, scroll and pointer-exit pass.

Sidebar drag handling in `TabListPane` classifies tab drops before falling back
to anchor-based reordering. A drop in slot `0` or within the current pinned run
dispatches `tab/setPinned` with `pinned: true`; dropping a pinned tab outside
that run dispatches `tab/setPinned` with `pinned: false`. `bento-tools` owns the
actual mutation in `extensions/bento-tools/src/messaging/protocol-handler.ts`,
where `tab/setPinned` calls `browser.tabs.update({ pinned })` and clears any
stale `bento.folderId` membership through `TabRegistry.setFolder`.

Restart keeps what Firefox restored. Firefox restores the windows, the tabs, their
order and each window's selected tab itself, and the session values Bento writes
bring back every tab's workspace, folder and custom title. Bento recreates,
moves and selects none of it. The one thing that used to undo this is the parked
tab lists: `parkTabsForClosingWindow` runs for every window a Cmd+Q closes and
parks the tabs of every workspace in it (`bento.parkedWorkspaceTabs`), so after a
restart the lists describe tabs Firefox has just restored. Replaying them opened
a second copy of every tab whose address Bento could not read yet, and selected
a restored tab. The rule: `bootReady` notes which windows came back from the
session with their workspace (`WorkspaceStore.restoreFromSession` returned an
id), and as soon as the restored tabs are hydrated (`hydrateWorkspaceIds`, then
`adoptionGate.settle()`) it drops the parked list of every workspace that has a
tab in one of those windows (`discardParkedTabsOfRestoredWorkspaces`, which asks
the pure `parkedWorkspacesToDiscard` in `panels/ParkedWorkspace.ts`), before the
boot backfill gives unassigned tabs a workspace. A workspace with no restored tab
(its window was closed and not restored) keeps its list, and the next activation
of it restores the tabs as before, at startup or later. A tab in a window that did
not come back from the session (the window a fresh start opens) does not count,
even when it already has a workspace. The decision uses workspace membership and
never `Tab.url`.

The drop happens only on a real browser start. `discardParkedTabsOfRestoredWorkspaces`
takes the `runtime.onStartup` signal (`createBrowserStartup().browserStarted()`,
`tabs/BrowserStartup.ts`; there is no second signal). Firefox fires that event right after the background
script's first run (`background-first-run`, `ext-backgroundPage.js`), so on a
real start it has long arrived when the decision runs after the settle wait. When
bento-tools reloads under a running browser (Alt+Shift+R, or an install or update
while the browser runs) it does not fire, and then nothing is dropped, as before
this change: the lists stay and replay on the next activation, which waits for the
hydrate and so sees loaded tabs. That case is the reason for the gate. An update
picked up during the browser's own startup can keep the `APP_STARTUP` reason (the
add-on manager starts bootstrapped add-ons with it unless they were newly
installed or enabled, `XPIProvider.sys.mjs`), so the event can fire there; that is
a real start, and dropping the lists of restored workspaces is right. A window
that closed earlier in the session hands the tabs it can move to a surviving
window and parks the one it cannot; after a tools reload the surviving window
counts as restored, and dropping the list would lose that parked tab. If
`onStartup` has not arrived by the decision point, nothing is dropped either,
which falls back to that same behaviour (a possible duplicate instead of a lost
tab). One case remains: a crash
restart is a real start, so when it restores only some windows, a workspace with
a tab in a restored window still loses its list, even when the list holds a tab
of a window that closed earlier in the session and was not restored. That tab is
not replayed. The WebExtension `Tab.url` is `browser.currentURI.spec`
(`ext-tabs-base.js`). A lazily restored tab reports its session address from the
start, because the lazy browser's `currentURI` reads it from the session state. A
restored tab with a real browser, which is the selected tab and every pinned tab
(`Tabbrowser` skips `createLazyBrowser` for them), reads `about:blank` only until
SessionStore has set its saved address (`#restoreHistory` calls
`SessionStoreUtils.restoreDocShellState`, which sets it on the docshell before any
load); after that it reports the real address even while it is pending. The old
failures came from ordering: the replay and the activation ran before the restored
tabs were hydrated, so matching parked entries by address found none of the tabs a
user notices first.

Ordering matters as much as the rule. `restoreFromSession` activates each
restored window's workspace before the settle wait and `hydrateWorkspaceIds`, and
the activation handler (`handleWorkspaceActivation`) ran one frame later. It saw
only the restored tabs whose workspace was already known, so it could not tell a
workspace with restored tabs from an empty one, and it could find no selected tab
among the workspace's tabs and select the first. The handler now waits on
`startupRestored`, which `bootReady` releases (`releaseStartupActivations`) after
it has hydrated the tabs, dropped the parked lists, restored panels from their
session markers and restored the global workspace's panels. An activation that
arrives during boot, including a fresh window's `assignAvailable`, waits at most
the boot time; one that arrives after the release is a later activation and
behaves as before (parked list replay, selection, empty-workspace tab). A failed
boot releases the wait too.

Selection at startup. With the parked replay gone for restored workspaces,
nothing selects a tab unless Firefox's selected tab is outside the workspace.
`handleWorkspaceActivation` chooses a tab only when no tab of the workspace in
that window is `active` in the registry, and the boot check in `bootReady`
(after the panel restore from markers, before the persisted panel restore) only
when no tab of the global fallback workspace is active in any window
(`hasSelectedWorkspaceTab`, `workspaces/ActivationGuard.ts`). A selected panel of
the workspace counts as a selected tab: it is the page the user was on, shown in
the strip, and neither path selects a sidebar tab over it. Both read hydrated
state now. They still fire, and then select the remembered tab or the first
sidebar tab (`wsTabs[0]`, lowest index, which can be a pinned tab), when the
window's selected tab belongs to another workspace, or when the global fallback
workspace is shown in no window and none of its tabs is selected.

A held activation can be superseded. Activations that arrive during boot all
resume together when `bootReady` releases `startupRestored`, so one for workspace
A can wait while its window switches to B, and then both run. Each activation
takes the next generation of its window when it is requested, before it waits
(`createActivationGenerations`, `workspaces/ActivationGuard.ts`; the global
fallback counts as a window of its own, and a closed window forgets its number).
The handler revalidates after the hold and after each await that precedes moving,
creating or selecting a tab (the cross-window move, the parked-list restore, the
adoption read, and the tab read inside `activateNonPanelTab`), and goes on only
while it still holds its window's latest generation and the window's workspace is
still the activation's (`isActivationCurrent`, which asks `getActiveId` for the
window, or the global fallback when there is no window). The generation is what
tells A, B, A apart: the workspace matches for both A's, and an empty A would get
one new tab from each. Otherwise it returns without touching tabs or panels, and
the activation that replaced it does the work. A skipped activation leaves its
workspace's persisted panels unrestored until its next activation, which is what
a lazy workspace does anyway.

The parked-list restore takes the list before it awaits, so a superseded restore
must not keep opening tabs from it (`restoreParkedEntries`,
`panels/ParkedRestore.ts`). It asks `stillCurrent` before each entry; once
superseded it opens and selects nothing more, and the entries it has not started
go back into the parked list (`returnParkedWorkspaceTabs`, ahead of anything
parked since) for the next activation of the workspace to restore in the window
that owns it by then. Tabs it opened earlier are already assigned to the
workspace. The one whose create was still in flight when the restore was
superseded is handed to the window that owns the workspace now
(`findOwningWindow`, then `moveWorkspaceTabsToWindow`): a window that claimed the
workspace in the meantime has already run its own stray-tab move, so nothing
else would collect that tab. With no owner it stays, like any tab of a workspace
its window switched away from, and the next activation of the workspace moves it.
That claiming window found the parked list empty (the superseded restore had
taken it) and may show a new tab for the workspace until the next activation
restores the rest.

Panels follow the same rule at startup: a panel tab Firefox restored with its
session marker keeps its slot and is never opened a second time by the persisted
URL fallback, whether or not its address is readable yet. The marker carries the
panel's layout key (`panelKey`), and each persisted entry binds to the restored
tab with its key before any address or position is considered, so a sidebar tab at
a pending panel's address cannot take the entry and two panels that share a marker
slot cannot swap (see "Panel session markers" in [panel-state.md](panel-state.md),
which also lists what a marker without a key loses on the first launch after an
upgrade).

Pinned tabs restore on demand after a restart. Firefox restores every pinned tab
at startup even with `browser.sessionstore.restore_on_demand` on, because
`TabRestoreQueue` (`SessionStore.sys.mjs`) puts pinned tabs, hidden or not, in a
priority bucket that it drains unless `browser.sessionstore.restore_pinned_tabs_on_demand`
is also true. `prefs/bento.js` sets that pref true (logged in
[firefox-core-touchpoints.md](../firefox-core-touchpoints.md)), so a pinned sidebar
tab stays pending until first selected. The tab selected at shutdown still loads,
because Firefox always restores it.

The pref alone leaves the sidebar showing pending pinned tabs as loaded.
`Tabbrowser.createTabsForSessionRestore` builds a restored tab lazily (no
browser, no `linkedPanel`) only when
`restoreTabsLazily && !select && !tabData.pinned`, so a pending pinned tab gets a
real browser, and the WebExtension `tabs.Tab.discarded` getter
(`!nativeTab.linkedPanel`, `ext-browser.js`) reports it as `discarded: false`.
The extension API has no other sign of it. `tabs.Tab` has no pending flag, and
SessionStore sets the saved address on the browser before any load:
`#restoreHistory` runs `SessionStoreUtils.restoreDocShellState`, which calls
`SetCurrentURIForSessionStore` and fires a location change, so within moments of
the restore `Tab.url` is the real address and `status` is `complete`, and before
then it reads `about:blank`: no value of either tells a pending tab from a loaded
one. Only chrome sees the `pending` attribute
(`SessionStore.#restoreTab` sets it, `#markTabAsRestoring` clears it when the
content restore starts), so the mount script unloads these tabs
(`attachRestoredPinnedTabUnload` and `shouldUnloadRestoredPinnedTab` in
`src/browser/base/content/bento-shell-mount.js`), with
`gBrowser.discardBrowser(tab)` and no force. That swaps the pending real browser
for a lazy one, the same call the sidebar's "Unload tab" makes through
`browser.tabs.discard`. The tab keeps its session state, so selecting it loads its
page and history as before.

The signal is `SSTabRestoring`, which SessionStore dispatches on a tab as the last
step of its history restore: `#restoreHistory` waits for
`SessionStoreUtils.restoreDocShellState`, `onResolve` then runs
`#listenForNavigations`, and `#restoreHistoryComplete` dispatches the event. It
bubbles, so the mount script listens on its window. For a pinned target it waits
one task (`setTimeout(..., 0)`), checks the tab again, and only then discards it
(under the pref gate below) or, for a panel the window renders, loads it. Two facts fix that timing. `SSWindowRestored` fires before each
pinned tab's `restoreDocShellState` promise resolves, and a browser discarded by
then comes back: `onResolve` calls `#listenForNavigations` on the now lazy browser,
whose default getter re-inserts it (`#insertBrowser`, the "[bug 1345098] Lazy
browser prematurely inserted" path in `Tabbrowser.sys.mjs`), loaded, within
seconds. And the extra task lets a load that starts inside the dispatch clear
`pending` first (a lazy browser's `reload` listens for the same event, and
`#restoreTabContentStarted` removes the attribute), so the re-check skips that tab.

The unload therefore lands a few hundred milliseconds after `SSWindowRestored`: in
one dev launch `SSWindowRestored` was at 1555 ms and 25 discards fell between
1703 ms and about 1930 ms, all still unloaded 20 seconds later. At a startup
`sessionstore-windows-restored` follows `SSWindowRestored` at once
(`#sendRestoreCompletedNotifications`) and starts the bento-tools background page
(`ExtensionParent.browserStartupPromise`, `ext-backgroundPage.js`), so bento-tools'
first `tabs.query` can still report a pinned tab as loaded. The discards then reach
it as `tabs.onUpdated` changes (`TabBrowserDiscarded` makes the `discarded`
property change in `ext-tabs.js`, and `TabRegistry` forwards the difference), and
the rows dim shortly after they first appear. No message to bento-tools, readiness
gate or wait is involved.

The scope is every restore of a tab with a real browser, in any window: a startup,
a reopened closed window (`undoCloseWindow`), "Restore previous session" and
`setBrowserState`/`setWindowState`, all through `#restoreWindows`, and the restore
of a macOS app whose last window was closed. That one runs in
`#initializeWindow` (`#restoreLastWindow`): it calls `#restoreWindow` directly and
only notifies the `sessionstore-single-window-restored` observer, so it never
dispatches `SSWindowRestored`, but each pinned tab it restores still goes through
`#restoreTab` and `#restoreHistory` and dispatches `SSTabRestoring` (derived from
the source, not run in Bento). A pending tab has not loaded in this launch, so
nothing the user was using is unloaded, and a selected tab is never touched.

`shouldUnloadRestoredPinnedTab` accepts a tab that is `pinned`, carries `pending`,
is not `selected`, and is neither `soundplaying` nor `sharing` (hidden tabs
included, so the pinned tabs of workspaces the window is not showing are unloaded
too). `Tabbrowser.#mayDiscardBrowser` (without force) also refuses a
selected or closing tab, a tab with an open dialog or a `beforeunload` handler
that vetoes, and a tab that is already lazy (its browser is not connected), but not
an audible or sharing one, so those two checks are Bento's. The unload acts only
while `browser.sessionstore.restore_on_demand` and
`browser.sessionstore.restore_pinned_tabs_on_demand` are both true
(`pinnedRestoreOnDemand`), the condition under which `TabRestoreQueue.shift` and
`willRestoreSoon` leave pinned tabs pending. With either pref false the queue
loads pinned tabs in turn, and the ones it has not reached yet are `pending` after
the restore too; discarding one removes it from the queue
(`#cleanUpRemovedBrowser` ends in `#resetLocalTabRestoringState`), so it would
never load at startup. With the gate,
turning the pref off unloads nothing. A failure logs
`[bento-shell-mount] restored pinned tab unload failed` and never throws.

Panels the window already renders are not unloaded; they are loaded
(`currentPanelTabIds`, the tab ids of the active workspace's panels from
`panels/sync`). At a startup bento-tools sends the panels after its boot, a few
hundred milliseconds after the restore, which is about when the pinned tabs' own
restores resolve, so a panel tab is found rendered only when `panels/sync` has
arrived by then. A pinned tab that backs a panel and was unloaded first is found by
the reconciler with no `linkedPanel`: `materializePanelTab` calls `insertBrowser`
and, because it had to materialize the tab, `reload()`, so the panel loads and
renders as before. Unloading first costs one extra reset of a tab that had not
loaded, so keep the reload on materialization (see
[chrome-panel-rendering.md](chrome-panel-rendering.md)).

A rendered panel that is still `pending` when its `SSTabRestoring` task runs is
loaded by the same handler, with `tab.linkedBrowser.reload()`
(`shouldLoadRestoredPinnedPanel`: pinned, `pending`, with a `linkedPanel`, and a
rendered panel). Nothing else would load it. `materializePanelTab` reloads a pending
tab only when it had to insert the browser or its address is still blank; a pinned
tab has a real browser and, once `restoreDocShellState` has set its saved address,
a real address, so a panel rendered between that and the discard task has both
conditions false, and the unload skips it because it is rendered. The panel would
stay blank. That is most likely in a window opened while the shell is already
running (a reopened closed window, a second window, the macOS last-window reopen),
where the panels are already known when the tabs restore. The reload works because
`onResolve` in `#restoreHistory` registers `#listenForNavigations` immediately
before `#restoreHistoryComplete` dispatches the event, and the listener's
`OnHistoryReload` calls `#restoreTabContentForBrowser`, which treats a load that
SessionStore did not start in a pending tab as the start of the restore, removes
`pending` and loads the saved history entry (derived from the source, not run in
Bento). A reload issued before `onResolve` (the `about:blank` branch of
`materializePanelTab`) finds no listener, so `NotifyOnHistoryReload` does not veto
it and the docshell reloads on its own; whether that loads the restored history
entry was not run. It can leave `pending` set (the listener only sees a load that
starts after `onResolve`), which is why the handler reloads a rendered panel that is
still `pending` instead of trusting an earlier reload. This
branch does not check the restore-on-demand prefs: a rendered panel must be loaded
whichever they are, and a tab the `TabRestoreQueue` has already started is no longer
`pending`. Only the discard waits for `pinnedRestoreOnDemand`.

An unloaded tab reports
`discarded: true` (`TabSnapshot.discarded`), the row shows in the sleeping style
(its favicon, or the default icon without one, at
`--bento-tab-row-sleeping-favicon-opacity` and in grayscale, and a dimmed title),
and `SleepPolicy` skips pinned and discarded tabs, so the idle sweep never puts a
woken pinned tab back to sleep.

Source of truth: SessionStore in the parent process; persistence path:
`sessionstore-backups/recovery.jsonlz4`; no Bento store reads or writes the pref
or the `pending` attribute. Pinned-panel backing tabs are native pinned tabs too.
Manual check: see [manual-regression-areas.md](manual-regression-areas.md).

The sidebar context menu is rendered by chrome through
`BENTO_SIDEBAR_CONTEXT_MENU` in
`src/browser/base/content/bento-shell-mount.js`. Every right-click menu (tab,
selected tabs, folder, pinned panel button, empty sidebar) is a native macOS
menu: `showNativeSidebarMenu` builds a XUL `menupopup` from the payload's items
in `#mainPopupSet`, keeps each item id in `data-bento-menu-id`, and opens it
with `openPopupAtScreen`, which Firefox turns into an `NSMenu`
(`widget.macos.native-context-menus`). Only the New button's dropdown
(`placement: 'bottom start'`) still goes to the Mux menu overlay
(`showChromeMenu`). Before opening, the native path applies the same stack rules
as a Mux menu open: it cancels a Cmd+L still waiting for the sidebar row, closes
the bookmark popup, and cancels a Mux menu still waiting for its document. The
palettes and a shown Mux menu cover the sidebar, so a right-click cannot reach
it while they are open. The popup's `color-scheme` is set from the chrome
root's resolved `data-color-mode`, so the menu follows Bento's mode. The
previous popup is removed at the next open, not on `popuphidden`.

"Move to workspace" and "Move folder to workspace" list every workspace except
the one that already holds every target tab, or the folder's own workspace; with
none left, the submenu item is not sent. Each row carries `icon`, a 32x32 PNG
data URL from `useWorkspaceMenuIcons` (`extensions/bento-shell/src/menu/workspaceMenuIcons.ts`),
which chrome sets as the item's `image` (with `menuitem-iconic`) and macOS draws
at 16x16. The icon is the workspace emoji, or its initial in the avatar colour,
with no disc, scaled and centred by its drawn pixels. The colour and font come
from a hidden copy of the switcher's Avatar markup in the workspace's theme
scope; the hook loads every workspace's theme sheet with `setThemeSheets`,
waits for it and `document.fonts.ready`, draws, and releases the sheets. It
redraws only when a workspace's id, name, icon or theme, or the resolved mode,
changes, and keeps the result in a ref the menu reads when it opens. Measured
2026-11-16: the icons are ready 45 to 60 ms after the workspace snapshot
reaches the sidebar (about 30 ms of that is loading the theme sheets); a
right-click in that window shows the rows without icons.

When a selected row is
right-clicked, the shell payload includes `tabIds`; chrome dispatches
`tabs/reload` for "Reload X tabs", `tabs/moveToNewWorkspace` for the "Move
selected tabs to new workspace" item, or `tabs/assignWorkspace` for batch moves
to an existing workspace.
All sidebar context menus include "Reopen closed tab". Chrome dispatches
`tab/reopenClosed`, and bento-tools calls `browser.sessions.restore()` with no
session id so Firefox restores the most recent closed session entry. Existing
TabRegistry and panel-marker listeners classify the restored tab or panel after
SessionStore recreates it.
All sidebar context menus also include "Select all tabs". Chrome dispatches the
bus-only `ui/selectAllTabs` action; `TabList` consumes it directly and selects
the current `visualTabOrder`, so selection remains transient shell UI state and
continues to mirror through `BENTO_SELECTED_TABS`.
Right-clicking an unselected row does not mutate sidebar selection, because
doing so emits `BENTO_SELECTED_TABS` and can overwrite the context-menu title IPC
before chrome reads it.
For single rows, the shell includes "New tab below" with the clicked row's
`TabSnapshot.index`, includes "Mute tab" or "Unmute tab" from
`TabSnapshot.muted`, includes "Unload tab" disabled when `TabSnapshot.active` or
`TabSnapshot.discarded` is true, includes a "Close multiple tabs" submenu,
includes "Close tab", and includes "Convert to panel" only when the target row
is not the active tab. `TabList` passes its current `visualTabOrder` into the
context menu payload so "Close tabs above" and "Close tabs below" match the
visible sidebar order. "Close other tabs" precomputes every non-pinned tab
except the clicked tab. Chrome dispatches `tab/create` with `index + 1`,
`tab/toggleMuted`, `tab/unload`, `tabs/close`, `tab/close`, or `panel/add` for
those items. Bento-tools passes a valid `tab/create.index` to
`browser.tabs.create` while preserving the same source-window and eager
workspace assignment used by other blank-tab creation paths. `tab/unload`
re-reads the live Firefox tab and calls `browser.tabs.discard` only if the tab is
still inactive and not already discarded; the resulting `discarded` delta flows
back through `TabRegistry`.

Tab folders are workspace-scoped metadata in
`extensions/bento-tools/src/tabFolders/TabFolderStore.ts`, persisted through
`extensions/bento-tools/src/tabFolders/Persistence.ts` under
`browser.storage.local` key `bento.tabFolders` with a single backup slot.
Membership is stored on tabs with the `bento.folderId` sessions key in
`TabRegistry`, so closing a tab removes its membership without mutating folder
metadata. The wire protocol adds `TabSnapshot.folderId`, `TabFolder`,
`tabFolders/snapshot`, `tabFolders/changed`, `tabFolder/*` actions, and
`tabs/setFolder`. `TabFolderStore.create()` defaults folders to expanded for
user-created folders but accepts an explicit initial `collapsed` value for
system-created folders such as browser-session merge imports. Moving a tab to
another workspace clears folder membership in the same tab delta as the
workspace change. Moving a whole folder uses `tabFolder/assignWorkspace`: tools
updates each member tab's workspace while preserving that folder id, then moves
the folder metadata to the target workspace at the end of that workspace's
folder order.

Folder drops use the same `tabs/setFolder` action as the context menu. The shell
marks folder rows as drop targets and dispatches the folder id when a tab is
dropped on a folder row or into that folder's visible block. Tools validates the
folder workspace, demotes pinned sources with `browser.tabs.update({ pinned: false })`,
then writes `bento.folderId` through `TabRegistry.setFolder`. Dropping a folder
member outside its folder block dispatches `tabs/setFolder` with `folderId: null`.

The shell mirrors folder metadata in
`extensions/bento-shell/src/state/tabFolders.ts`. `TabList` builds a single
virtualized display-row list with
`extensions/bento-shell/src/components/TabList/displayRows.ts`: pinned tabs,
folder rows and visible folder members, action rows, then regular tabs. Stale or
foreign `folderId` values render as regular tabs because the row builder only
honors folder ids present in the active workspace's folder set. Collapsed
folders hide members except for the active member peek row. Sidebar selection,
Shift-range selection, close-selected, and the `BENTO_SELECTED_TABS` mirror use
the flattened visible tab order so hidden folder members cannot be acted on.

Cmd/Ctrl+1 to 9 use a different order: `sidebarTabOrder()` in `displayRows.ts`
runs the same row builder with `expandAllFolders`, so members of collapsed
folders keep their folder position (pinned tabs, every folder's members in
folder order, then regular tabs). Its input is the panel-filtered
`useWorkspaceTabIds(activeWorkspaceId, windowId)` list, so side panels are
excluded. `TabList` mirrors it to chrome as
`BENTO_TAB_ORDER:<ts>:<base64-json { workspaceId, tabIds }>` through
`sendChromeTitle`, only when the encoded payload changes and not for the empty
list before hydration. In `bento-shell-mount.js`, `handleTabOrderTitle` keeps the
last order per window (`currentSidebarTabOrder`). When that order's `workspaceId`
equals `currentWorkspaceId`, `workspaceTabsInOrder()` maps its ids to this window's
live tabs (not hidden or closing, not in `currentPanelTabIds`) and uses them in that
order, then appends tabs whose `bento.workspaceId` session value matches but that
the order does not list yet. Without a matching order it falls back to the session
value filter in `gBrowser.tabs` order. The persistence path is
unchanged (no new stored state). Manual check: put a tab in the second folder
and collapse the first folder; Cmd/Ctrl+1 must select the first tab of the first
folder, not the second folder's tab.
`TabListPane` derives each folder-row count from its workspace's panel-filtered
tab IDs, so the count follows live folder membership and matches the tabs that
can appear in the sidebar.

Folder and tab rename context-menu requests are `ui/renameRequest` bus actions
consumed by `extensions/bento-shell/src/state/ui.ts`; they must not be
forwarded to bento-tools. The shell background therefore treats `menu/open` and
all `ui/*` actions as bus-only. Chrome receives tab and folder context menus via
`BENTO_SIDEBAR_CONTEXT_MENU` in
`src/browser/base/content/bento-shell-mount.js`. Folder-only menu items must be
handled before the `hasTabId` guard because folder menus intentionally carry no
tab id. Rename requests initiated from the native chrome context menu must also
move focus back into the sidebar frame before broadcasting on
`bento-shell-bus`; the `BentoShellAction` frame script
(`SHELL_ACTION_FRAME_SCRIPT_SRC`) calls `content.focus()` for `ui/*` actions so the shell's inline rename input can focus and select its text.
The folder row then retries `input.focus()`/`input.select()` briefly after
entering rename mode to cover React commit and browser focus timing.

Batch tab assignment is handled in
`extensions/bento-tools/src/messaging/protocol-handler.ts`. Tools creates the
new workspace through inactive `WorkspaceStore.create`, assigns each selected
tab through `TabRegistry.assignWorkspace`, activates the new workspace, removes
stale pinned-panel bindings, and runs the same empty-source-workspace cleanup
used by single-tab moves after the batch finishes. Creating the workspace
inactive prevents the activation orchestrator from seeing an empty workspace and
opening an unwanted blank tab before the moved tabs arrive.

## New tab placement

The shell lists only tabs whose `workspaceId` matches the window's workspace
(`extensions/bento-shell/src/state/tabs.ts`), so a tab is invisible in the sidebar until
bento-tools gives it one. Tabs Bento's own handlers open (`tab/create`, `tab/openUrl`, panel
adds, the panel restore's `openTabForUrl` in `background.ts`, the backup import's tabs,
panels and fallback tab in `backup/ImportExecutor.ts`, external merge, parked restore) are
assigned by the handler with `assignWorkspaceEagerly`, called right after `browser.tabs.create`
resolves and before any other await. Every other tab created after startup (a link
with `target=_blank`, a middle-click, a Firefox shortcut, Cmd+Shift+T, Duplicate Tab) is placed
by `createCreatedTabs` in `extensions/bento-tools/src/tabs/CreatedTab.ts`, which
`background.ts` drives from two places:

- `TabRegistry.onTabCreated` (called synchronously from the registry's own `tabs.onCreated`
  listener, right after it queues the `created` delta) calls `createdTabs.onCreated` before any
  await. It captures the workspace
  the tab's window shows at that moment (`WorkspaceStore.getActiveId(windowId)`) and starts the
  tab's one placement: `browser.bentoTabState.getCreationKind(tabId)` (the bento-tab-state
  experiment records, at `TabOpen`, `restoring` when SessionStore is on the synchronous stack
  or the tab is `[pending]`, else `new`; a tab it did not see is `unknown`). A `new` tab with
  no `bento.isPanel` marker and no `bento.workspaceId` value on one immediate read is fresh: it
  skips `restorePanelFromMarkerOnce` (the marker retries and `hydrateRestoredTab`). Any other
  tab runs that restore as before. Either way the panel-opener promotion
  (`maybePromotePanelOpenerTab`) runs next, so a link opened from a panel becomes a panel
  before anything can give it a sidebar row.
- The registry's `created` delta, for a regular tab still without a workspace, calls
  `createdTabs.placeUnassigned`, which waits for that same placement. A panel stops there. A
  fresh tab is assigned at once with `assignWorkspaceEagerly` (memory and delta first, the
  session value after) to the captured workspace, unless a handler assigned it meanwhile. Any
  other tab reads `bento.workspaceId` with retries (8 x 50 ms), keeps a value it finds in memory
  only (`setWorkspaceInMemory`), and otherwise joins the captured workspace through
  `assignWorkspace`. A null capture (a window opened before `shell/hello` gave it a workspace)
  is read again at assignment; if the window still shows none, even a fresh tab takes the
  retry path and reads the window's workspace after the waits.

Source of truth: `WorkspaceStore` for the captured workspace; SessionStore (parent process) for
`bento.workspaceId` and `bento.isPanel`; the experiment's per-window `WeakMap` for the creation
kind (lost with the tab element). Bridge: the `tabs` port deltas (`created`, then `updated`
with `workspaceId`). Persistence: `browser.sessions.setTabValue(..., 'bento.workspaceId')`.
Startup tabs (before the adoption gate settles) are not classified: startup hydrates them.
Firefox contract and the probe that checks it: Tab Creation Kind in
[firefox-core-touchpoints.md](../firefox-core-touchpoints.md). Manual check: open a link in a
new tab (its row appears at once), Cmd+Shift+T a closed panel (it comes back as a panel), and
duplicate a tab (the copy joins the original's workspace).

## Sidebar collapse and expand

State and bridge: tools owns `BentoSettings.sidebarCollapsed` and `sidebarHidden`;
the shell mirrors them and sends them back to chrome in the `BENTO_PANELS` title
payload; `applyChromeSidebarCollapsed` in `bento-shell-mount.js` receives them and
`bento-shell-mount.css` ("Sidebar push") animates. Nothing is persisted by the
slide. A toggle is the setting changing; every other payload repeats the same
value and does nothing.

A private window does not use the saved values: its collapsed and hidden state (and
its colour mode) are its own, held by the shell background and substituted into the
settings its documents receive, so the same payload path applies them to that window
only. See "Window-local sidebar state" in [shell-chrome-bridge.md](shell-chrome-bridge.md#private-windows-the-bentoshellbus-relay).

The slide ("push") makes the sidebar and the page one strip. Layout changes once
per toggle, only `transform` animates (the strip does not fade; the rail colour does,
see "Rail colour" below), and every slide (the host, the
shell frame, the page group, the bookmarks toolbar, the divider, Back/Forward/Reload and
the band) runs on the Mux `reveal` role's spring pair: `--muxui-semantic-motion-reveal-transition-spring-duration`
(400 ms) and `-spring-easing` (a sampled `linear()` curve, bounce 0, so no
overshoot), written as separate values in the `animation` shorthand. The keyframes
are `from`/`to` only, so the curve applies once over the whole move; Bento has no
motion tokens of its own. To go back to the plain `reveal` pair (200 ms, `ease-out`),
change the spring tokens in the `:root[bento-sidebar-push...]` block of
`bento-shell-mount.css` to `reveal-transition-duration` and `-easing`. `delta` is the
host's width (expanded, or the rail's for a hide from the rail)
minus the layout space the host holds at the narrow end (the rail, or 0 when the
sidebar was hidden or is being hidden).

The one exception to "layout changes once, only `transform` animates" is the fluid push
(collapse and expand in a window with no side panels, below): there the main container
follows the host's edge by layout every frame. The rest of this section describes the
transform slide, which windows with side panels, hide and show still use.

The root attribute `bento-sidebar-push` names the direction: `collapse` (expanded to
rail), `expand` (rail to expanded), `hide` (to hidden) and `show` (the expand out of the
hidden state, `delta` the whole expanded width). Every `expand` rule in the sheet also
names `show` except the shell-document ones below and the fluid-push ones, which are
collapse and expand only (a test keeps it that way).

- The host keeps its width for the whole slide and holds only the narrow
  end's layout space through `margin-right: -delta`, stacked over the page
  (`:root[bento-sidebar-push]`, `z-index: 5`). The page lays out once, at its final
  geometry. The one exception to "host over page" is `#bento-strip-container`
  (`:root[bento-sidebar-push] #bento-strip-container { z-index: 6 }`): it is the stacking
  context that holds the main frame, the panel frames and their drop shadows
  (`--bento-panel-frame-shadow`, about 40 px wide beside the card), and that shadow spills
  left into the host's area. Stacking the strip one level above the host keeps the shadow
  painting over the host exactly as it does outside a push (the strip's `z-index: 1` over
  the host's `auto`), so its width and darkness do not change during the slide or at the
  settle, in both the no-side-panels view and the panel view, and with the Panel shadows
  setting off nothing is added. The page group abuts the host's moving edge (same keyframe
  timing, opposite directions), so the strip's opaque background covers none of the host.
  The splitters and the affordance (pointer events off for the slide), the chrome divider
  line (`z-index: 3`) and the host with its `::after` edge line keep their levels; the
  hidden host's reveal (`z-index: 7`) is outside a push and unchanged; the overlay hosts
  (`z-index` 99994 and up) stay above everything.
- The page group is every in-flow child of `#browser` right of the host (the
  splitters, a native sidebar, the panel strip), found by computed style rather
  than a fixed id list, plus the splitter affordance and `#PersonalToolbar`
  (which starts at the strip's left edge). The overlay hosts and the hidden hover
  zone are absolute and stay put.
- Collapse: the host goes from `translateX(0)` to `translateX(-delta)` and the page
  group from `translateX(delta)` to 0, so nothing moves at the first frame. The host
  keeps its expanded width for the whole slide; when the slide ends, one style change
  snaps it to the rail (the collapsed class, margin and transforms gone). Expand
  mirrors it: the host is widened and margined at once, starts at `translateX(-delta)`
  while the page group goes from 0 to `delta`; the end drops the margin and transforms in
  one frame, so the page lays out once to its narrower geometry. The shell relies on
  both timings (the host is as wide as the expanded layout for the whole slide).
- Fluid push: a collapse or expand with no side panels (`startSidebarPush` latches
  `:root[bento-sidebar-push-fluid]` when `bento-no-side-panels` is `true` and the direction
  is `collapse` or `expand`; `settleSidebarPush` drops it). With one main container right of
  the host, the transform slide meant the container kept its final width through the slide
  (a collapse slid it in from the right at its wide size, an expand slid it right at its
  wide size with its right edge off the window) and its page reflowed once, in one frame, at
  the end, and the host and the page were separate compositor animations. The fluid push
  instead moves the container's left edge with the host's edge, pins its right edge to the
  window edge, and lets the width, and the remote page inside it, change every frame, like a
  live sidebar drag. Everything that moves with the edge runs off one clock:
  `--bento-sidebar-push-progress`, a registered, non-inherited `<number>` (`@property`) that a
  `bento-sidebar-push-progress` animation takes from 0 to 1 on the same spring pair. A custom
  property animation runs on the main thread, so every consumer reads the same value in the
  same restyle as the layout it drives. Compositor `transform` animations are sampled about a
  frame apart from layout, which at the spring's peak speed (about 2.4 px/ms for a 248 px
  collapse) is 20 px at 120 Hz and 40 px at 60 Hz of gap or overlap, so a fluid push has none
  on the host, the shell frame, the container, the bookmarks toolbar, the divider,
  Back/Forward/Reload and `#nav-bar::before`: each of those elements runs its own copy of that
  one animation (the property does not inherit, so only they restyle, and
  they all start in one style flush) and reads it in a plain declaration (a `transform` or a
  margin computed from it, not a keyframed one). `--bento-sidebar-push-shift` is how far the
  edge is from the wide end: `delta` times `--bento-sidebar-push-narrow` (0 at the wide end, 1
  at the narrow end: the progress for a collapse, what is left of it for an expand), rounded
  to a whole pixel (`round(..., 1px)`, so the main frame's origin stays whole mid-slide,
  [chrome-panel-rendering.md](chrome-panel-rendering.md#main-frame-origin)), plus
  `(delta - round(delta)) * narrow`, the part of a fractional `delta` the rounding drops,
  spread linearly (0 for a whole `delta`, so the whole-width push is whole pixels on every
  frame). Progress 0 and 1 are then exactly the pre-push and settled layouts for any width.
  The host's negative right margin and its own translation use the shift (so the splitter
  and the container reflow by themselves), the shell frame takes the opposite translation
  (the shell document still does not move, with no gap since both read one value), and the
  bookmarks toolbar's margin is its committed (narrow-end) offset plus `delta - shift`,
  rounded (offsets are whole pixels, so with a fractional width the toolbar can sit up to a
  quarter pixel off the strip's edge, as it does settled). The divider, Back/Forward/Reload and the band interpolate their from/to
  values from the commit with the progress. The page group class is put on nothing, and the
  strip keeps `z-index: 6`. At the first frame the layout is the pre-push one and at the last
  it is the settled one (collapse: narrow end; expand: wide end), so the settle changes
  nothing in the page: only the host's own box and the shell frame resize, under the clip.
  The animation that ends the push (`afterMotion`) is the host's progress animation.
  Chrome observers stay held off as in the transform slide; the container's content does
  reflow every frame (the page's `resize` events and layout run per frame), the shell and the
  toolbar band do not. Measured at 240 Hz with 50 tabs the chrome's frame cadence matched the
  transform slide (median 4.17 ms, p95 about 4.5 ms); a page with 2500 paragraphs reflowed at
  about half the frames (the content process, not chrome, is the limit), so the page's width
  lags the card's edge by a few frames on a very heavy page.
- The shell document stays still while the edge moves (collapse and expand only).
  `:root[bento-sidebar-push='collapse'|'expand'] #bento-shell-host` clips its content
  (`overflow: clip`, which works on the XUL vbox with the remote `<browser>` child), and
  `#bento-shell-host > #bento-shell-frame` animates the opposite translation on the same
  keyframe timing (`bento-sidebar-push-frame-collapse`: 0 to `delta`;
  `-frame-expand`: `delta` to 0). Host and frame run as two compositor animations with
  one start time, so their translations sum to 0 on every frame and the shell's pixels
  never move: a collapse clips the stationary document from the right as the strip
  narrows, an expand reveals it as the strip widens. While the document is wider than
  the visible strip, its own right border (`border-inline-end` of `.bento-shell-app`, 1px
  in `--bento-sidebar-divider-color`) is clipped away, so `#bento-shell-host::after`
  draws a 1px line in the same colour at the host's right edge for the slide
  (`:root:not([bento-no-side-panels='true'])`, since the shell's border is transparent
  without side panels). It is a pseudo-element on the host, so it moves with the host on
  the compositor, and it lands where the shell's border is at the settle frame (the last
  pixel column of the rail, or of the expanded host), so nothing changes then.
- Rail colour (collapse and expand only; hide and show switch at once). The rail is one
  surface with the window controls and the gap around the page when the window has side
  panels, so its colour is the toolbar's main colour (`--bento-toolbar-main-bg`, defined
  once in `bento-tokens.css`, neutral-5 with no side panels, where nothing changes). Chrome:
  `bento-sidebar-rail` on the root is the target state (the host is, or is sliding to, the
  rail). `applyChromeSidebarCollapsed` sets it from the collapsed target: in
  `startSidebarPush`, next to the `bento-sidebar-push` attribute and after the toolbar
  commit's layout reads (so one style change carries both and every colour starts from where
  it was), at the settle, and on the instant path. A hide leaves it for the settle, since the
  sidebar leaves. `:root[bento-sidebar-rail]` makes `--bento-toolbar-sidebar-bg` the main
  colour, which the window and `#browser` gradients read (they switch at once;
  the host covers them) and `#bento-shell-host`'s background follows (`transition:
background-color` on the spring pair while a collapse or expand runs). The toolbar
  surfaces (`#navigator-toolbox`, `#TabsToolbar`, `#nav-bar`) read a registered `<color>`
  property, `--bento-toolbar-left-bg` (`@property`, not inherited), because a gradient
  stop cannot transition: it is `--bento-toolbar-sidebar-bg` and is transitioned on the same
  pair, so the colour left of the split fades with the slide and only those elements
  restyle per frame. The `#nav-bar::before` band takes it with `inherit` (it is created at
  the push start, so a transition of its own would have nothing to start from) and follows
  the toolbar's value. The chrome divider line (`#bento-sidebar-chrome-divider`) fades to
  `transparent` in the rail look, and the host's edge line (`#bento-shell-host::after`)
  fades out with a collapse and in with an expand through opacity animations (the
  pseudo-element is created at the push start, so a transition could not start from the
  other colour); both end states then have no line, and the shell's own right border is
  transparent in the rail look (below), so nothing appears or vanishes at the settle.
  Shell: the rail look is `--bento-brand-bg` (and `--bento-surface-hover-solid`, its
  composite) re-pointed at `--bento-toolbar-main-bg` on `.bento-shell-app`, with the right
  border transparent, when the phase is `collapse`, or `data-bento-collapsed='true'` and
  the phase is not `expand` (app.css), so it follows the target like chrome (the shell
  starts a collapse about 30 ms before chrome and chrome an expand about 30 ms before the
  shell). The app, header, workspace switcher, list region (painted always, so it has a
  colour to leave) and footer paint `--bento-brand-bg`, and `railTransition.css` declares
  `transition: background-color` on the spring pair on them only while
  `data-bento-rail-transition` is present, `measure` included: an expand drops
  `data-bento-collapsed` in its measure step, and the colour must start leaving the rail in
  that flush. Theme changes happen without the attribute and stay instant; a mode flip has its
  own fade (`data-bento-mode-fade`, [theming.md](theming.md#mode-flip-fade)).
  The footer's fill is the registered, inherited `<color>` property `--bento-footer-fill`
  (`@property` in `app.css`, set to `--bento-brand-bg` on the footer), and the footer
  transitions that property instead of `background-color`; the footer backdrop (`::before`,
  created at the phase start) paints `var(--bento-footer-fill)`, so it fades with the
  footer. The tab list band moves to `--bento-rail-band-fill` (neutral-18 with side panels,
  reset in `.bento-shell-app--no-side-panels` to neutral-12, the old value), constant rather
  than following the look: the rail band (`::after` in a phase) is the rail's own part and
  must keep its colour while it fades out in an expand. The workspace avatar has no rail
  square (no fill, no ring, at rest, hovered or pressed; the trigger is a circle there):
  a square behind the round avatar showed its corners, and the phase only fades the
  expanded pill's fill and ring out. The ring is Mux's button shadow
  (`--muxui-button-shadow`; an inset 1px edge and a faint drop shadow in a local Mux or
  a later pin, none in the npm rc.1) and the trigger does not move in a phase, so the
  phase moves it to the fading `::before` fill layer: the trigger's `box-shadow` is
  `none` (not under `:focus-visible`, which keeps Mux's focus ring) and the layer paints
  `box-shadow: var(--muxui-button-shadow)` (railTransition.css), with the same box and
  radius; measured against the real shadow it differs by at most 3/255 per channel at
  both ends, and it is gone when the fill is. Left on the trigger, the ring stayed at the
  expanded box for the whole collapse, hung around the avatar and snapped off at the
  settle, and came in at once in an expand. The settled rail trigger has `box-shadow: none`
  (WorkspaceSwitcher.css, also `:not(:focus-visible)`: an unlayered `box-shadow` would
  beat Mux's layered focus ring).
- The sequence is `startSidebarPush` and `settleSidebarPush`; the end is
  `afterMotion` on the host's slide animation (`bento-sidebar-push-progress` for a fluid
  push; never a copied duration): it reads the
  animation's computed duration and delay, 400 ms with the default tokens, and waits
  for that animation's `animationend` or a timer 50 ms past it. It ignores the timing
  function, so the `linear()` spring changes nothing in script.
  `settleSidebarPush` is also the interruption: a toggle during a slide settles it at
  its final state first (margin, transforms, classes, root attribute and custom
  properties all gone), then starts the new slide from there.
  The first apply at boot, `prefers-reduced-motion: reduce`, an unmeasurable rail
  and any toggle that stays hidden switch instantly, as before. Under reduced motion
  the hidden rule's own transform transition is off too
  (`@media (prefers-reduced-motion: reduce)` after the hidden rules), so hide, show
  and the hover reveal are all instant.
- Hide is a collapse to a narrow end of 0 (`:root[bento-sidebar-push='hide']`, the
  same keyframes), and show is the matching expand (`'show'`, the expand keyframes).
  Hide and show move the host alone: no frame counter-translation, no clip, no edge line,
  no fade. Hide mode keeps `sidebarCollapsed` true, so a sidebar that is a
  rail already hides with no collapsed change: `applyChromeSidebarCollapsed` starts the
  slide for the toggle into the hidden state, not only for a collapsed change, and
  `applyChromeSidebarHidden`, which the payload runs next, leaves the host's class to
  the slide. The host keeps the width it has (expanded or rail) and the page lays out
  at its final geometry at the start; the splitter and its affordance take their hidden
  state at once for that reason. The host is completely out of the window at the far end
  (the end of a hide, the start of a show), so the switch between the shell's expanded
  and rail layouts is unseen there. `settleSidebarPush`
  puts `.bento-sidebar-hidden` and `.bento-sidebar-collapsed` on in the one style
  change that drops the transforms, with the hidden rule's transform transition held
  off for that change (an inline `transition: none`, restored after a layout flush),
  and hides the divider line. The end state is the one a boot into the hidden state
  has. The hover reveal and its own transform transition (the spring pair, as above) are
  unchanged, except that `reveal` ignores the pointer while a push runs, so a pointer at the left edge cannot
  leave the revealed class waiting for the class that lands at the end. Showing out
  of the hidden state is a `show` push with `delta` equal to the whole expanded width.
- The expanded width is computed (inline width inside the min and max the sheet
  pins), not measured: measuring would flush layout at the intermediate geometry
  and hand the page's browsers a size they never keep.
- The toolbar band follows the same edge. `commitToolbarForSidebarPush` commits its
  final geometry at the start through the hooks the sidebar splitter drag drives
  (divider, toolbar split, Back/Forward/Reload offset, bookmarks offset), and the
  CSS slides each from where it was: the divider line by transform; Back, Forward,
  Reload and the panel navigator by a transform from the old offset to the new one
  (the same transform mode a live drag uses, margin back at the end); the toolbar's
  sidebar-coloured segment, whose boundary is a gradient, by a `#nav-bar::before`
  that covers the difference between the old and new split. The backgrounds behind
  the host keep the wider split for the slide. The bookmarks toolbar is positioned
  by a margin and slides with the page group, whose layout is the final one on a
  collapse and the initial one on an expand, so a collapse commits its offset at
  the start while an expand keeps the initial offset and applies the final one in
  the frame the push settles. The hooks read the host through
  `sidebarHostLayoutBox`, which removes the host's own translation and measures the
  strip's inset from the host's margin box, so a push out of the hidden state
  (host parked at `translateX(-100%)`, margin-right `-rail`) prepares from the
  layout origin. A hide commits the hidden toolbar (hooks run with the hidden flag
  set: no navigation offset, bookmarks offset 0, split 0) and a push out of the hidden
  state a shown one. The divider line is 1 px just left of the strip's edge; where it
  is absent at one end it counts as at the edge of a strip at 0 (`-1`), so its shift
  is the whole delta in or out. A hide lays it out at `-1px`, shown, and
  `settleSidebarPush` hides it.
- While `bento-sidebar-push` is on the root, `isBentoChromeLiveResizing()` is true,
  so the divider, toolbar navigation, bookmarks alignment, affordance and strip
  scrollbar observers hold off. Their pending animation frames are cancelled when a
  push starts (a settle that interrupted the previous slide queued them) and each
  frame callback checks `isBentoSidebarPushing()` itself, since the scheduling
  guard only runs when the frame is queued. The bookmarks toolbar's mutation
  observer, which the push's own class change triggers and which bypasses that
  guard, skips the offset read while a push runs and still updates the height. The end runs one refresh: the settled event, the
  flat panel layout, splitters, overlays and strip scrollbar against the final
  untransformed geometry.
- Audit of reads that can run during the slide. Group-internal geometry
  (`syncInterPanelSplitters`, `computePanelLayoutGeometry`, `viewportRectForLayoutRect`)
  is translation-invariant: widths and `clientWidth` ignore transforms, and
  positions are differences between rects under the same transformed ancestor, so
  the flat layout the `#tabbrowser-tabpanels` observer computes at the first layout
  is already final. Reads that mix the group with the host, toolbar or window
  (`rectOverlapsBentoSidebar`, the toolbar updaters, popup anchoring from
  `getBoundingClientRect`) describe the painted geometry at that instant and are
  redone at the end; interactions during the 400 ms are not guarded.
- Shell: the rail layout is `data-bento-collapsed` on `<html>`, and it follows the
  width the shell is rendered at. `observeRailViewport`
  (`extensions/bento-shell/src/sidebar/railViewport.ts`) watches the app root with a
  `ResizeObserver` and sets the attribute in the same frame the viewport is at most
  `--bento-tab-strip-width-collapsed` (plus 1 px of slack for the frame's
  whole-device-pixel rounding) wide, so chrome's width snap alone switches the shell:
  at the end of a collapse, at the start of an expand. The setting only drives what is semantic: the footer toggle's label, icon
  and the tooltips. Components that need the state in script (`TabList`'s scroll
  metrics) read the attribute through `useRailViewport`. Hidden mode also renders at
  the rail width.

Shell choreography ("Cascade"). While chrome slides the host and counter-translates the
frame, the shell's contents move between their expanded and rail places, so the rail
appears by reorganising instead of fading. The shell's settings mirror receives a toggle
before chrome does (`App` dispatches `settings/update`; the same `BENTO_PANELS` payload
reaches chrome later), and the choreography persists nothing.

- The phase is its own state, separate from the setting and from the rail visual state:
  `data-bento-rail-transition` on `<html>` is `collapse` or `expand` while one runs, and
  `measure` around the synchronous reads and the settle (transitions off, no visuals).
  `createRailTransition` (`extensions/bento-shell/src/sidebar/railTransition.ts`) owns
  it; `App` feeds it the settings mirror from a layout effect (the first snapshot is the
  boot state and starts nothing) and gives it the `observeRailViewport` callback, so the
  controller also writes `data-bento-collapsed`. `createRailTransitionDom`
  (`railLayout.ts`) is its DOM side: reads, offsets, delays, the end wait.
- Collapse starts on the setting flip, before chrome moves (about 30 ms before the push
  in a build), unless the change enters or leaves the hidden state, reduced motion is on
  or the shell is already the rail. With transitions off it reads the expanded boxes,
  lays the shell out as the rail for one synchronous read (the app root at
  `measureRailWidth()` rounded to whole pixels, the host's settled rail width, with
  `data-bento-collapsed` set (which also drops the root's divider border width, so its
  content box is that whole width, as in the settled rail), then both restored, and the list's `scrollTop` put back if
  the shorter rail list clamped it), writes the offsets and the per-row delays, and sets
  the phase. The layout stays the expanded one; every element animates to its rail place
  and holds it. The phase ends in the resize-observer callback that sees the rail width
  (about 25 ms after chrome's settle): offsets and phase cleared and
  `data-bento-collapsed` set in one style change, with transitions held off until that
  style is flushed. The frozen end equals the rail, so the switch is not seen. If the
  viewport never narrows, a timer (`afterMotion` on a `bento-rail-hold` animation of
  twice the spring duration) settles at whatever width the viewport last reported.
- Expand records the rail boxes at the setting flip while the shell is still the rail,
  and starts in the resize-observer callback that sees the wide width (chrome widens the
  host at the start of its slide; the resize reaches the shell about 30 ms later):
  `data-bento-collapsed` cleared, expanded boxes read, offsets written and the phase
  set, all before paint, so the first frame is the rail. The scroll position the
  shorter expanded list may clamp (an expand from the bottom of the rail) is in the
  expanded read and carried by the list viewport's offset, so rows still start at their
  rail places. It ends with `afterMotion` on the hold animation (one spring duration).
- Interruption mirrors chrome: a toggle during a phase settles it at its end state and
  starts the new one. An expand during a collapse never gets a resize (chrome settles
  at the rail and widens in one go), so it starts at once from the rail boxes the
  collapse measured. A rail width reported during an expand (chrome's collapse ended
  after the shell's expand began) shows the rail and waits for the next widen.
- Offsets: positions are rounded to device pixels before differencing (a translated icon
  then lands on the pixel its settled layout snaps to; exact fractional offsets blurred
  it, see the pitfalls), and each offset
  is relative to the nearest moving ancestor (main column, list region, scroller,
  list viewport for the scroll change, row). Rows share geometry: one plain tab row, one
  folder child (indented) and one folder row are measured and their offsets go on the
  app root as inherited `--bento-rail-*` properties the row rules read; when the window
  holds only one kind of tab row, the other's offsets are derived from it and the
  `--bento-tab-folder-indent` width, which the rail drops. Single elements get inline
  `--bento-rail-x/-y`. The
  per-row and footer stagger delays are inline `animation-delay` values over the spring
  token (see the Motion section of `mux-ui-component-customisations.md`). Cost is one
  read of a few boxes plus one box per rendered row at the toggle; nothing runs per frame
  and nothing lays out during the slide. With 300 tabs at 60 Hz, shell frames during a
  phase were 16.7 ms (none over 20 ms); visible moves and fades run on the compositor
  except the list viewport (too tall for it, and still unless the scroll position
  changes) and rows in the overscan outside the scroller's clip.
- Rendering (`railTransition.css`): the list region rises over the address bar as one
  opaque layer above the header, with the New bar's own background off so the rising
  rows show under its lower padding; the footer stays above with a backdrop
  (`::before`, the rail footer's height, carrying the divider) that rises from the
  expanded footer; a private window's band slot (`.bento-shell-app__workspace-switcher--private`)
  is lifted to `z-index: 4` for the phase only, since the band keeps its solid fill and the
  rising list region and folding address bar would otherwise paint over its lower edge (the
  footer, also 4, comes later in the document); the switcher's fill and ring fade out (the avatar
  has no rail square); the active row draws a cap the size of the rail square over a tail that
  retracts under it, clipped by the row; folder outlines and the pinned and folder band
  cross-fade to the rail square; the action highlight is hidden and rows paint no hover
  fill (their `:hover` rule excludes the phase). The
  `transition: none` rule on the switcher trigger and tab rows keeps their background
  transitions from animating the phase's own background changes, and the list scroller
  has `overflow-anchor: none` for the phase.
- The sidebar search: the Search trigger is a measured part (`search`, moving between its
  expanded place and its rail slot like the New icon, except that its across move takes the
  whole reveal spring pair instead of 0.6 of it, so it keeps pace with chrome's host edge, and
  starts with the phase) and an open field shrinks onto the
  trigger and rides its offset (collapse), or rides it and unfolds (expand), as the moving
  `field` part (the trigger's own offset, plus seeds for a reversed phase). TabList closes the field and parks a typed query in the commit
  of the setting flip, before this read. Mechanism, timing and pitfalls:
  [palettes-and-address-bar.md](palettes-and-address-bar.md#rail-search-square).
- What React mounts in the list region during a phase (a workspace switch swaps the tab
  list pane; the virtualizer can add rows) is caught by a `MutationObserver` on the
  region that lives only for the phase: a new pane's scroller, viewport, New icon, Search
  trigger and search field row get the phase's offsets, and every phase animation in the added subtree is finished
  (`finishAdded` in `railLayout.ts`), so it holds the phase's end state (the rail places
  in a collapse, the expanded ones in an expand) instead of starting late and still
  moving at the switch.
- The Downloads anchor (`observeFooterButtonEdges`, `sidebar/footerAnchor.ts`) skips
  readings while `data-bento-rail-transition` is on and measures again when it goes:
  the footer resizes at the start of an expand while the buttons are still translated
  at their rail places, and nothing resizes when the translation ends.
- Known snaps at the switch, not choreographed: a multi-selected (not active) row's
  tint and outline, an audible or muted row's favicon (the speaker control moves it, and
  the shared row offset does not know), sidebar cards (they fade out and the rail form
  appears at the switch), the footer toggle's icon, which
  follows the setting, and the active row's highlight when a collapse starts in a
  workspace with no tab rows and a populated workspace mounts before the switch (the
  stored row offsets are zero, so the new rows hold their expanded form). The rail's
  content box is the host's whole 52 px (`app.css` drops the divider border's width in the
  rail), so the avatar, rail squares, New icon and rows sit on whole pixels (x 10, 18) at
  any device pixel ratio. What stays at a ratio of 1: the footer buttons' expanded places
  are fractional (x 108.3, 145.5, 182.7 ...), so their held end differs from the rail by up
  to 0.5 px in layout while painting on the same pixel, and the active row's square
  corners and a favicon's sampling differ by a few anti-aliased pixels (46 to 54 in the
  rail strip, see the pitfalls). With
  pinned panels (39.6 px wide) the main column sits at a fractional x and row text
  renders at another sub-pixel offset for the whole phase. At a ratio of 2 the collapse
  end frame matched the settled rail exactly.
- Hide, show, the hover reveal, the first apply at boot and reduced motion run no phase:
  the viewport alone switches the layout.

Ladle: the story "App / Collapse choreography (chrome push)" reproduces the push (host
clip and frame counter-translation on the same tokens, chrome starting after the shell's
commit, settle on `afterMotion`), with slow motion, pinned panels, a folder, an active
row and a long list; `dir=collapse|expand&t=<ms>` freezes a frame (the motion tokens are
scaled 100x first, so no end timer fires while frozen), `state=rail`, `pinned=1`,
`panels=none` (no side panels: the rail stays on the brand background), `scroll=<px>` and
`search=open|<query>` (opens the sidebar search field, typing the query, on load; the
toolbar has the same as "Open search" and "Search bento") set up the other cases. The story's window paints chrome's main colour around the page and
reproduces the host's fading edge line, so the rail look and its fade are visible there;
"App / Collapsed (narrow rail)" and "App / Collapsed, no side panels" are the static pair. In a Bento build, the checklist in
[manual-regression-areas.md](manual-regression-areas.md) (the collapse choreography
item) and the manual verification below.

Manual verification (a Bento build; the unit tests cover the sequencing only):
in the collapsed rail, the host's computed width is the shell's `measureRailWidth()`
(51.8 px) rounded to whole pixels (52 px), the app root is 52 px wide with no border
(`getComputedStyle` `borderInlineEndWidth` is `0px`; the avatar frame, rail squares and tab rows start at x 10),
the New button is centred in the rail, and the pinned and folder band
behind the folder squares is 32 px wide; collapse and expand with Cmd+S at the
default width and after resizing the sidebar to its minimum and maximum; press Cmd+S repeatedly (ten times, quickly, then wait):
the sidebar, page, toolbar band and footer end in the last state with no stuck
offset, opacity or class (`document.documentElement.hasAttribute('bento-sidebar-push')`
is false in the Browser Toolbox Console); with panels open, the panels are aligned
with their splitters after each toggle; with the bookmarks toolbar shown; in hide
mode, hide from the expanded sidebar and from the rail (the page, toolbar controls and
divider slide with the sidebar, the sidebar does not fade, the final frame has no jump),
hover-reveal, and show (the divider enters with the strip's edge, not static at its final
position), Cmd+S again mid-slide in both directions, and ten quick presses; with the OS
reduced-motion setting on (no slide; in hide mode the hide, the show and the hover
reveal are instant, with no rail slide over the page after the page has moved);
with no side panels (`bento-no-side-panels`, a fluid push): the main container's left edge
stays on the host's right edge on every frame, its right edge stays at the window's, its
width and the page's `innerWidth` change every frame (not once at an end), the last frame
matches the settled layout, and `document.getAnimations()` lists only
`bento-sidebar-push-progress` animations (all with one `startTime`, none with
`isRunningOnCompositor`) on `#bento-shell-host`, `#bento-shell-frame`,
`#PersonalToolbar` (with the bookmarks toolbar shown), Back/Forward/Reload and
`#nav-bar::before`; with a side panel open the same toggle still lists the host, frame,
page group, divider, Back/Forward/Reload and band transform animations;
collapse and expand with side panels open and with none (`bento-no-side-panels`): the
shell's pixels do not move while the strip's right edge slides, the strip does not fade, a 1px
line in the sidebar divider colour follows the edge (absent with no side panels) and fades
out with a collapse and in with an expand, and the frame after the settle matches the last
frame before it at the edge column (with a shell that reorganises during the slide, the
rest of the sidebar too); hide and show are a plain slide (no clip, no line, no frame
animation); the rail colour: with side panels, the collapsed rail, the window controls and
the gap around the page are one colour with no line on the rail's right edge, the toolbar's
left segment, the host, the divider and the edge line fade together with the slide (raise
the spring tokens as above and read `--bento-toolbar-left-bg` and the shell's
`.bento-shell-app` background at several `currentTime` values), the tab list band is
neutral-18, with no side panels the rail stays neutral-5 and
nothing changes colour, and hide, show, boot, reduced motion and theme changes switch
the colour with no fade (a mode flip fades on its own `state` rule, see
[theming.md](theming.md#mode-flip-fade)), in every theme, light and dark, and with contrast "more";
to watch a push slowly, raise `--muxui-semantic-motion-reveal-transition-spring-duration`
on the chrome root and on the shell's `<html>` (the plain `-reveal-duration` no longer
moves it; the hover reveal's slide-over runs on the same token; scale the `state` and
`dismiss` durations by the same factor to keep the shell's fades in step). To freeze a
frame, use the raised tokens and set `currentTime` on `document.getAnimations()` in both
documents after pausing them (Browser Toolbox Console for chrome, a frame script for the
shell), then screenshot; pausing alone is not enough, see the pitfall on the settle timer.
In a build,
`document.getAnimations()` during a push lists the host's and the frame's slide with
`isRunningOnCompositor` true for both, and the two translations sum to 0 on every frame; hover the left edge of a hidden sidebar and
move away: the slide-over takes the spring duration each way, with no overshoot, and a
re-hover mid-slide reverses it smoothly; cold start collapsed and expanded (no animation); a long tab list scrolled
partway, collapsed and expanded (the custom scrollbar matches the rail).

## Private window workspace

Each private window has one temporary workspace named "Private". It exists to give
the window's tabs an owner without letting a private window touch the persisted
workspaces.

- Source of truth: `WorkspaceStore.#privateByWindow` (`workspaces/WorkspaceStore.ts`).
  It is a separate map on purpose, so every loop over the persisted workspaces
  (snapshot, persistence, fallback and replacement picks, ownership) is regular-only
  by construction. `ensurePrivate(windowId)` creates it, `forgetPrivateWindow` drops
  it. It is created when tools first sees the window announced as private
  (`createWindowRegistry`'s `onWindow` hook, before the window counts as live, so no
  message for it is handled earlier) and again on the window's `shell/hello`; it is
  discarded on `windows.onRemoved`. After a tools restart the next `shell/hello`
  recreates it with a new id and the window's private tabs are adopted into it.
- Id: `private:<uuid>`. `isEphemeralWorkspaceId` (`workspaces/ephemeral.ts`) is the
  one predicate every persistence boundary asks: `WorkspaceStore` (never in
  `snapshot()` or `persistCurrentState`), `panels/Persistence.ts` (layouts, main
  widths, strip scroll), `tabFolders/Persistence.ts`, `pinnedPanels/Persistence.ts`,
  `PanelMarkerSync.sync`, `parkTabsForClosingWindow`, and `TabRegistry.assignWorkspace*` (no `bento.workspaceId` session value).
  Window values (`bento.activeWorkspaceId`) are never written for a private window.
- Membership: a private tab is never assigned like a regular one (ordinary assignment
  and adoption skip it). It joins its window's Private workspace in memory when it is
  created, when the workspace is created (existing private tabs), and when it moves to
  another private window (`browser.tabs.onAttached`).
- Audiences: the Private workspace, its tabs and its `panels/sync` reach only that
  window's documents; regular documents never see them, and a private window's lists
  show only its own Private workspace (no pins or folders). Tools sends them wrapped
  in an `AudienceEvent` (`messaging/audience.ts`; the tab delta batch is split with
  `TabRegistry.privateWindowOf`, decided when the delta is queued because a removed tab
  is already forgotten at delivery). Snapshot requests are answered to the audience
  of the asking window.
- Chrome-bound changes: chrome learns the sidebar collapse, colour mode and other
  settings from the `BENTO_PANELS` payload of a `panels/sync`, so a settings or
  saved-panels change re-fires `panels/sync` for `WorkspaceStore.shownWorkspaceIds()`
  (the global fallback, each window's active workspace and each private window's
  Private workspace). Walking `getActiveIdByWindow()` alone is regular-only and leaves a
  private window's chrome on the old collapse state and colour mode (the sidebar frame
  changes, the host does not). The sleep policy's protected panel tabs use the same set.
- Audience of a `panels/sync` is decided before its reads await (`sendWorkspaceEvent` in
  `messaging/audience.ts`) and checked again after: a private window can close while
  `browser.tabs.get` is pending, which forgets its Private workspace, and a lookup after
  the await would then call its panels regular and send their URLs and titles to every
  regular window. An ephemeral workspace whose window is gone sends nothing.
- A tab moved between two private windows (`TabRegistry.#onAttached`) is a `removed`
  delta to the old window's documents and a full `created` to the new window's: each
  keeps its own list, and an `updated` about an unknown tab is ignored.
- Existence: `WorkspaceStore.has` is regular-only and stays so for workspace mutations;
  `hasForWindow(id, windowId)` is what panel operations use (focus from the palette, strip
  scroll, restoring a panel after a cancelled close prompt): a private window has exactly
  its own Private workspace.
- Session values: a private tab's name stays in memory (`TabRegistry.rename`, and the clear
  on navigation), and `setPanelMarker` / `setDevtoolsPanelMarker` write nothing for an
  ephemeral workspace, whoever calls them.
- `panel/focusedChanged` names a tab and a window, so tools answers it to the asking
  window's audience (`replyToSource`) and the shell background lists it among the
  workspace-bound events, so one that arrives unwrapped is regular-only.
- Refusals (`crossesPrivateBoundary` in `messaging/protocol-handler.ts`, dropped with
  a warning): from a private window, anything under `workspace/`, `backup/`,
  `externalMerge/`, `tabFolder/`, `pinnedPanel/`, plus `tab(s)/assignWorkspace`,
  `tabs/moveToNewWorkspace`, `tabs/setFolder`, `pinnedPanels/reorder` and
  `savedPanels/save` (the shared bookmarks and backups); from a regular
  window, assigning a tab to a Private workspace or moving a private tab. Panel, pin and
  folder actions also name tabs by id (`namedTabIds`): a regular window naming a private
  tab is refused, and a private window naming a tab that is not in its own window (a
  regular tab, another private window's, or an unknown id) is refused. A cross switch
  is also refused by the store: `activate` is a no-op between a private window and any
  regular workspace.
- Actions that name a group or slot rather than a tab cannot be checked by that guard, so
  the handler searches only the source window's own workspace: `panelLayout/setGroupRatio`
  (and the other layout actions, which already pass the window's workspace) never finds a
  group of another window's or a private window's workspace (`PanelStore.setGroupRatio`
  takes the workspace id).
- A private tab that goes away is a removal for its window, also when it moved to another
  private window. `dropRemovedTabFromPanels` (`panels/RemovedTab.ts`) removes it from every
  workspace's panels and publishes each affected workspace through the audience helper,
  not only the regular workspace the global active id names, so the old private window's
  panels (and the strip the shell re-sends for a window-local sidebar change) do not keep
  a panel whose tab left. `TabRegistry` records a tab's privacy before it queues any delta
  for it, including the create-on-unknown path of an `onUpdated` that arrives while
  `init()` reads session values, because a delta's audience is fixed when it is queued.
- Close: the workspace, its panels and its remembered active tab are dropped; no
  regular workspace's ownership or tabs change.
- Manual verification: open a private window, check the sidebar lists the "Private"
  workspace and its tabs, a regular window lists only its own workspaces, then close the
  private window and confirm `browser.storage.local` (`bento.workspaces`, `bento.panels`,
  `bento.tabFolders`, `bento.pinnedPanels`, `bento.parkedWorkspaceTabs`) holds no
  `private:` id.
- Sidebar UI ("Marked window"): `state/privateWindow.ts` `usePrivateWindow()` is true
  when the document's frame URL carries `#bentoPrivate=1` (known before any snapshot) or
  the window's active workspace has `private: true` (the same state Ladle seeds with
  `seedPrivate()`). In `App.tsx` it swaps the workspace switcher for
  `components/PrivateBand`, drops `PinnedPanels`, and removes `move-to-workspace`,
  `move-selected-to-new-workspace` and `move-to-folder` from the tab context menu. The
  command palette (`CommandPalette.tsx`) omits the Workspaces commands and "Merge browser
  session". The mount script skips the panel header's "Pin this panel" button
  (`BentoPrivateBrowsingUtils.isWindowPrivate(window)`). Nothing can reach the workspace
  switcher, edit-workspace or theme picker overlays from a private window, and tools
  refuses their actions regardless. The Private workspace has no `themeId`, so the
  document and chrome resolve the Default theme.
- `PrivateBand` is one Mux `Button` (the band) in a Mux `Popover` (the note,
  `modal={false}`, `placement="bottom-start"`); the fill is the Mux neutral step 90 with
  its paired `-fg`, which inverts with the page's mode without a theme scope, and the
  note overrides the popover's own strong (inverted) surface with the raised one, so the
  band stays the only inverted block. In the rail (`rail`, from the sidebar-collapsed
  setting; the layout itself follows `html[data-bento-collapsed]`) the shell frame is
  52 px wide and would clip a popover, so the note is the chrome-side rail tooltip
  (`useRailTooltip`, `BENTO_RAIL_TOOLTIP`, see "Tooltip document" in
  [overlay-documents.md](overlay-documents.md)) on hover and keyboard focus. The band is
  not part of the collapse choreography's moves or fades: the glyph's start inset
  (`--bento-private-band-inset`, half of the rail width minus the glyph size) centres it in
  the rail in both layouts, so it never moves, and the gap to the text is the same inset, so
  the text starts at the rail's edge. The text stays at full opacity: in a collapse the
  strip's narrowing edge (chrome's push) clips it away, in an expand the widening edge
  reveals it, and at the settle the rail layout (text hidden) drops nothing that was still
  visible. The band's block fills the sidebar width and is wiped by the same edge. Its slot
  starts `--bento-panel-top-inset` below the frame's top, so the band is level with the main
  panels, which start one gutter token (Mux `space-3xs`, rounded as the no-panels frame margin
  is) below the toolbar. The token is a rem length and chrome's rem (11px) is not the shell's
  (16px), so chrome stamps its root font size on a private window's sidebar frame URL
  (`#bentoChromeRem`, `chromeRemPx` in the mount script) and `boot.js` turns it into
  `--bento-chrome-rem-scale` before first paint; the inset is the same token, scaled,
  rounded. The root font size comes from chrome's `global.css`, which a cold window (the
  first private window of a session) has not applied when the mount script first runs, so
  `setBentoShellSrc` holds a private window's frame until the document `load` event while a
  stylesheet link has no sheet (`chromeSheetsApplied`); reading at that point stamped the
  16px default and left the band 2px below the panels. It does not follow the panel gap setting (`panelSplitterSizePx`): the
  panels' top is that token in both split (strip padding) and no-panels (frame margin) modes.
- Manual verification (expanded, note open, rail; dark and light): the band reads
  "Private" over "Nothing here is saved." at the top of the sidebar; click it and the note
  appears under it, Escape or a click outside closes it; collapse the sidebar and the band
  is the glyph alone, hover it for 400 ms and the note shows beside the rail; no workspace
  switcher, no pinned rail, no "Pin this panel" button on a side panel, and the tab menu
  has no workspace or folder entries; the command palette has no "Switch to" or "New
  workspace" rows; a regular window next to it is unchanged.

## Duplicate tabs

A duplicate is another sidebar tab (a tab with a `workspaceId` that is not one of that
workspace's panels) of the same workspace and window with exactly the same `url` string,
query and fragment included. Tabs with no URL, `about:blank`, `about:newtab`, `about:home`
and `about:privatebrowsing` never count. The rules are shared by both extensions in
`extensions/_shared/tab-duplicates.ts`: `groupDuplicates` returns one group per address open
twice or more, with `keep` and `close`; `pickSurvivors` keeps every pinned copy when there
is one, otherwise one copy: the active tab, else a copy in a folder, else the highest
`TabSnapshot.lastAccessed`, else the first in sidebar order. A caller's `keepIds` (the
review's choices) replace the default survivor; pinned copies always stay.

Source of truth: the tabs mirror (`state/tabs.ts`) and the panels mirror; nothing about
duplicates is persisted. Tools stamps `lastAccessed` (Firefox's value at registration, then
both tabs of an activation inside the existing `active` delta). The shell derives
everything in `extensions/bento-shell/src/state/tabDuplicates.ts`:

- `duplicateCopies` / `useTabDuplicateCopies`: a row's copy count, from one index per tabs and
  panels state (`sidebarTabIndex`), so a row re-renders only when its number changes.
- `duplicateCloseCount` / `useDuplicateCloseCount`: how many tabs closing one sidebar's
  duplicates closes by default. It is the quiet line's N and the gate of the tab menu's Review duplicates; the palette applies the same rule to its
  own tab list (`group.close.length > 0`). An address open only as pinned copies closes
  nothing, so it shows a count on its rows but no line and no entry.
- `copiesInOtherSpaces`: per address, the tab to go to in each other workspace: a copy in
  this window first (where `tab/activate` switches), then the copy `pickSurvivors` keeps.
  The menu's Also open in and the view's All spaces rows use it.
- `useTabOtherWorkspaces` and `useShowTabsInOtherSpaces`: the marks and their setting.

Renderer:

- `components/TabRow/TabRowTrailing.tsx` renders the row's right edge (marks, "+N" after
  `MAX_SPACE_MARKS`, the count) as a third grid column the title truncates before. It
  subscribes to other workspaces only while the setting is on. The marks are indicators on
  every row: the shared `components/WorkspaceMark` squares inside `.bento-tab-row__spaces`, a
  `role="group"` whose `aria-label` and native `title` both name every other workspace ("Also
  open in Work, Personal"); "+N" is hidden from assistive technology, since the label names
  them all. Nothing in the trailing column is a button, a tab stop or a handler: a click,
  middle-click or drag there acts on the row. Going to a copy is the tab menu's Also open in
  or the duplicates view. TabRow.css: a hovered row that is not the active one drops the whole
  trailing column (`display: none`) and keeps the title mask, so the actions take the marks'
  place; the active row, whose Close is always shown and never moves, keeps marks and count
  left of it and reserves the button's width at its end; `.bento-tab-row__actions` takes no
  pointer events itself (only its buttons do), since its inset reaches over the active row's
  marks.
- `components/DuplicatesView/` holds the view (`DuplicatesView.tsx`, the pure model in
  `reviewModel.ts`), the quiet line (`DuplicatesLine.tsx`, drawn by `TabListPane` one row slot
  after the last row, inside the virtualizer's `paddingEnd`) and the notice
  (`DuplicatesNotice.tsx`, a card in `SidebarCards`). View state is the transient store
  `state/duplicatesView.ts` (open, scope, focus address, choices, the close awaiting its
  answer, notice), per sidebar
  document. `TabList` renders the view in the pane's place, expanded layout only, and
  closes it when the sidebar goes to the rail or the window shows another workspace; the
  workspace change also clears the notice, whose Undo would bring back another space's tabs.
- The close button's N is `closeTally` in `reviewModel.ts`: the copies `closeGroups` sends,
  through the shared `withinUndoLimit`, so it counts what tools will really close. When that
  cap leaves copies open, a muted line above the button (`staysOpenLabel`) says how many and
  why. The quiet line still counts every duplicate.
- Back keeps the list's place: `TabList` passes the pane a `scrollMemory` ref that the pane
  updates on scroll and on mount. A pane mounting for the same workspace starts at that
  offset (`initialOffset` plus `scrollTop`) and skips the first active-row scroll.

Bridge:

- Queue: tools runs a window's `tabs/closeDuplicates` and `tabs/undoCloseDuplicates` one at a
  time (`queueDuplicateWork` in `protocol-handler.ts`): a request starts only when the
  previous one in that window has fully finished, bindings included, so two closes or a close
  and an undo never overwrite each other's bindings or record.
- Close: the view sends `tabs/closeDuplicates` with a fresh `operationId`, the reviewed
  `workspaceId`, and per address (`closeGroups` in `reviewModel.ts`) the `url`, the `close` ids
  and the `keep` ids. Tools (`closeDuplicateTabs`) plans against the registry with
  `planDuplicateClose`: one registry read, then linear in the ids named. A copy closes only if
  it still exists, is an unpinned sidebar tab of the sending window in that workspace with
  exactly that URL and not closing, and a copy named in `keep` still has that URL in that
  workspace, is not closing and is not itself named to close. When the selected tab is among
  them, a kept copy (pinned first) is selected first. Tools writes the bindings, plans again
  and marks every tab closing in that same synchronous pass, so the rows leave in one frame.
- Removal (`removeDuplicates`): once the marks are written, every `tabs.remove` call, retries
  included, is made in the same synchronous step as `decideDuplicateRemoval`, which reads the
  registry once and keeps a copy only if it exists in the reviewed window with the reviewed
  URL, is unpinned, unselected (or the copy the close moved the selection off), not a panel,
  still marked closing, and a kept copy of its URL is in the reviewed window and workspace,
  not closing and not being removed. The mark stands in for the workspace: marking drops the
  tab's workspace from the registry, and the registry assigns none while the mark holds. A
  refused copy gets its workspace and folder back (`restoreKeptTab`) after the call is made.
  Firefox checks every id before closing any, so a rejected call closed nothing: tools waits,
  decides again for the tabs still there and retries; a tab gone by then was closed by
  something else and is not counted.
- Undo limit and order (`canRecreateClosedDuplicate`, `withinUndoLimit` and
  `NON_WEB_CLOSE_LIMIT`, in `@shared/tab-duplicates` so the view counts by the same rule):
  undo can recreate
  only web addresses (`http:`, `https:`), since `tabs.create` refuses `file:`, `data:`,
  `chrome:`, privileged `about:` pages and other extensions' pages; every other closed copy
  comes back only from Firefox's closed-tab entries, of which a window keeps 25
  (`browser.sessionstore.max_tabs_undo`). The first plan therefore keeps at most
  `NON_WEB_CLOSE_LIMIT` (25, Firefox's `sessions.MAX_SESSION_RESULTS`) of those copies, in plan
  order; the rest are never bound
  or marked, stay open and are not counted. Removal runs in two awaited phases, each through
  `removeAndAttributeDuplicates`: the web copies first, then the others, so the others' entries
  are the newest and none of them is pushed out by this close. One `tabs.remove` cannot order
  them, because Firefox closes tabs with a `beforeunload` listener and the selected tab after
  the rest.
- Result: `tabs.remove` returns after Firefox answered every beforeunload prompt; it closes
  prompted tabs after the others, and the selected tab last. A tab still alive was kept ("Stay
  on page"): it gets its workspace and folder back and is not counted. `count` is the tabs
  this close's own calls removed. Tools then stores the undo record (replacing the window's
  previous one, whose bindings on reopened tabs it clears) and sends
  `{ type: 'tabs/duplicatesClosed', operationId, windowId, count }` to the sending window's
  audience. The sidebar (`applyCloseResult` in `state/duplicatesView.ts`) takes only the
  answer to the close it is waiting for, shows "Closed N duplicate tabs" with N from it and
  starts the card's time then; it shows nothing for zero. The event is the `duplicates`
  tools family, which only the sidebar entry names, so other documents of the window drop it.
  The review entry helpers live in `bridge/duplicatesReview.ts`, not in the store, so a
  document that only asks for the view (the palette) does not load the store. Every queued close answers; the
  window's removal stops the running one and its answer is never sent.
- `tabs/duplicatesClosed` is in the shell background's `WORKSPACE_BOUND_EVENTS`, so an
  unaddressed one never reaches a private window's documents.
- Binding: before closing, tools writes the session value `bento.duplicateClose` =
  `<operationId>:<tabId>` on each copy. Firefox keeps session values in the closed-tab entry
  and gives them back to the tab it restores, so a restored tab names the closed tab it was,
  whatever order Firefox closed or restores them in. The extension API cannot read the value
  from a closed-tab entry, only from a live tab, so the close attributes entries itself, per
  removal phase: it reads the window's closed-tab list before the phase's first `tabs.remove`
  and after its last, and listens to `tabs.onRemoved` for the window in between. The new
  entries with a closed URL are the phase's only when no other tab of the window closed
  meanwhile; otherwise that phase contributes no entries, and Undo recreates its web copies
  and cannot bring back the others. The record also keeps, per closed tab, its URL, title,
  index, folder and whether it was unloaded, the reviewed workspace, the tab ids that existed
  when the close started, and the tab that was selected when it started.
- Undo: `tabs/undoCloseDuplicates` with that `operationId`, accepted once and only from the
  window that closed. Tools first reads the binding of every tab that appeared since the close
  (in any window): a closed tab the user reopened already (Cmd+Shift+T) is left as it is and
  loses its binding. It then restores the record's entries Firefox still lists, in the reverse
  of the closes (`newestClosedFirst`: highest `sessionId` first, which is SessionStore's
  `closedId` counter), so each returns to its position, workspace and folder through the
  Cmd+Shift+T path, and maps
  each restored tab by its binding, which it clears. Every closed tab still missing (Firefox
  keeps `browser.sessionstore.max_tabs_undo` closed tabs per window, 25 by default, so a
  larger close loses its oldest entries, which are web copies) is recreated with `tabs.create`
  in the window that now shows its workspace (else the window it closed in, at its index),
  unloaded (`discarded: true`, with its title), in its workspace and folder when they still
  exist. Only a web address is recreated (`canRecreateClosedDuplicate`, the same test the
  close orders and caps by); another one still missing (its entries could not be attributed)
  logs "a closed tab could not be reopened" and the rest go on. If the window is removed
  meanwhile, the rest of the undo stops.
- Selection after undo: Firefox selects each tab it restores. Before each restore tools notes
  the tab the user is on, per workspace. Afterwards, if the window still shows the reviewed
  workspace (read in the same step as the selection), the reopened copy of the tab that was
  selected at the close is selected; otherwise the tab the user was last on in the workspace
  the window shows now is selected again.
- Unloaded again (`unloadRestoredSleepers`): Firefox loads each tab it restores, since it
  selects it. Once the selection is final, each restored tab that was unloaded at the close is
  unloaded again with `tabs.discard`, except the tab Firefox now shows as selected
  (`tabs.query` in the window). Recreated tabs open unloaded already.
- Purge: `windows.onRemoved` calls `forgetDuplicateCloses`, which drops the window's record
  and stops its running close or undo, so a private window's addresses do not stay in
  background memory. These handlers log fixed messages only, never a URL or an error text
  that could hold one.
- Entries: the command palette (another document) calls `requestDuplicatesReview`, and
  chrome's tab menu item sends `{ type: 'ui/reviewDuplicates', tabId }` through
  `dispatchShellAction`; both reach the sidebar as a `ui/*` action on the shell bus, which
  the background ignores (`isDocumentLocalAction`) and which a private window keeps inside
  its partition. `subscribeToDuplicatesReview` (`bridge/duplicatesReview.ts`) takes only its own window's requests, opens
  the view (at the tab's address when it is duplicated) and expands a collapsed or hidden
  sidebar. Also open in items are `also-open-in:<tab id>`. Chrome sends `tab/goToCopy` with
  the menu's tab as `sourceId` and that id as `copyId`, and so do the view's All spaces rows. Tools (`goToCopy`) refuses a request without a known sending
  window, and goes there only when the source is a tab of the sending window and the copy
  passes `isCopyToGoTo`: exactly the source's URL, a regular sidebar tab (not a panel, not
  closing) of a regular window, in a non-ephemeral workspace; a private window's request is
  refused at the private boundary. Then it acts as `tab/activate`. When another window shows
  the copy's workspace, that window is raised and the copy checked again, against the URL and
  workspace it had, before it is selected.
- Going to a tab (`goToTab`, behind `tab/activate` and `tab/goToCopy`): the window switches to
  the tab's workspace and selects it; when another window shows that workspace, that window is
  raised and the tab selected there.
- The setting `showTabsInOtherSpaces` is an ordinary `BentoSettings` boolean (Settings row,
  palette index), persisted by tools with the other settings.

Limits: exact URL match only (no normalisation); blank and new-tab pages never count; a tab
kept by a leave-page prompt is not closed and not counted; once Firefox holds a copy behind a
leave-page prompt inside the `tabs.remove` call, the user's answer decides, and a pin or a
keeper change during that prompt is not seen; a closed web page Firefox no longer holds, or
whose closed-tab entry the close could not attribute (another tab of the window closed during
its removal phase), comes back as a new tab with no back history and without its container,
since Bento has no container UI, while a non-web page in that case does not come back; tabs
the user closes in the window between the close and Undo push this close's entries out of
Firefox's 25, so a close at the cap can then lose its oldest non-web pages; recreated tabs go back to their recorded index
in position order, which is exact only while the other tabs of the window have not moved, and
go to the end of another window; a reopened tab that the user restores from a closed-tab entry
after the record is gone keeps its stale binding, which no later operation matches; an address longer than `MAX_URL_LENGTH` is left out of the
close; undo is held in tools memory, so a tools reload drops it; workspaces of closed windows
are not in the mirror, so their copies are not seen.

Manual verification: [manual-regression-areas.md](manual-regression-areas.md#tab-duplicates).

## Workspace pitfalls

- Do not count a gap into the list's row pitch. Rows stack flush; their only spacing is
  `--bento-tab-row-padding-block`, inside the slot. `readRows` (`railLayout.ts`) once took
  the scroller's start padding as the row gap and stretched the pitch by it, which shifts the
  rail stagger index by one row from the fifth row once rows are flush; drag
  hit-testing measured from the scroller rect, which put every drop boundary one start
  padding (about 5 px) above the row edge.

- Do not remove the native sidebar menu's popup on `popuphidden`. A native menu's `command`
  and `popuphidden` arrive in no guaranteed order, so the removal can drop the command of the
  item that closed the menu. `showNativeSidebarMenu` removes the previous popup at the next
  open (`clearNativeSidebarMenu`).

- The native menu's light or dark appearance comes from the popup's CSS `color-scheme`
  (`NativeMenuMac` `NativeAppearanceForContent`), not from the macOS appearance or the
  chrome document's mode attribute. Set `popup.style.colorScheme` from the resolved
  `data-color-mode` on every open; without it a Bento Light window on macOS Dark shows a dark
  menu.

- In `workspaceMenuIcons.ts`, read the probe's computed style before removing it: a detached
  element's computed style is empty, so the colour and font came back blank and the icons
  drew in the canvas default.

- Centre and size a workspace icon glyph by its drawn pixels, not font metrics.
  `measureText` boxes include emoji padding and side bearings, so emoji drew small and
  letters sat off centre. `inkBox` draws the text at 100px, finds the opaque pixels, and the
  icon is redrawn scaled so the larger side of that box fills the 32px canvas.

- Do not file a created tab in the workspace its window shows when its placement finishes.
  Placement waits on the experiment and, for a restored or unknown tab, up to ~1 s of session
  reads; a workspace switch in that time filed the tab in the newly shown workspace. Capture
  the window's workspace synchronously in `tabs.onCreated` (`createdTabs.onCreated`) and use
  that capture on every path. Do not reintroduce session-value retries for a tab the
  experiment calls `new`: the shell hides a tab without a workspace, and those waits delayed
  each link-opened tab's sidebar row by about 1.1 s (measured median 1096 ms, against 63 ms
  for Cmd+T, whose handler assigns eagerly). Keep them for `restoring` and `unknown`:
  `SessionStore.duplicateTab` attaches the copied values only after a flush round-trip, after
  `tabs.onCreated`. Run the panel-opener promotion before the eager assignment, or a link
  opened from a panel flashes a sidebar row first. A handler that creates a tab and gives it a
  workspace must use `assignWorkspaceEagerly` straight after `browser.tabs.create`, before any
  other await: `assignWorkspace` updates memory only after its session write, so the fast path
  could file the tab in the shown workspace meanwhile, or, with the handler's write in flight,
  leave memory and the session value naming different workspaces. Found 2026-11-16.

- Do not start a created tab's placement from a second `browser.tabs.onCreated` listener.
  Firefox delivers each listener its own message, and the registry's `created` delta can flush
  between them; `placeUnassigned` then finds no record and takes the ~1.1 s path (about 1 link
  tab in 5 in a 2026-11-16 run). Use `TabRegistry.onTabCreated`, which runs before that flush.
  Do not keep a null workspace capture either: a link that opens a new window before
  `shell/hello` captures null, and if the window then claims a workspace that has tabs,
  activation does not adopt the unassigned tab, so it stays hidden. Re-read the window's
  workspace at assignment. The import (`backup/ImportExecutor.ts`) starts
  `assignWorkspaceEagerly` before `operation.onTabCreated` but awaits it after: awaiting the
  session write first left a window in which a background restart kept a created tab out of the
  import journal, so recovery could not remove it.

- Do not count sibling positions event by event. The sidebar orders rows by the `index`
  `TabRegistry` stores, and the tabs events report only the tab they are about. With only
  `tabs.onMoved` shifting siblings, after three closes above a tab a link opened from it drew
  two rows above it, and a middle insert left every later tab one row low, until a relaunch
  re-queried. Shifting siblings on every create, remove, detach and attach was tried and
  reverted: Firefox emits `tabs.onCreated` a microtask after `TabOpen` while SessionStore moves
  existing tabs behind the ones it restores first, so a moved tab was counted twice; updates
  that arrived during `init()` (before it records the queried tabs) counted as insertions; and
  closing 250 of 500 tabs queued about 94,000 deltas. `onCreated`, `onRemoved` (except with
  `isWindowClosing`), `onDetached`, `onAttached` and `onMoved` each call `#resyncIndexes` for
  their window, which runs `browser.tabs.query({ windowId })`, drops tabs the registry records
  in another window, numbers the rest by rank, and sends one `updated { index }` per tab whose
  stored index differs; `init()` resyncs every window once its records are in. Rank, not
  Firefox's `index`: on a tear-out to a new window Firefox fires detach and attach when the
  window opens but moves the tab out of the old strip only at the new window's first paint,
  with no further event, so the old window's answer can still list it.
  The query starts synchronously in the handler, so its answer usually lands in the same flush
  as the event's own delta. One query per window runs at a time: events during it bump the
  window's count, and an answer read before the latest event is dropped and the window queried
  again, so a burst costs two queries and at most one index delta per remaining tab.
  `#onMoved` keeps its local shift for immediate drag feedback; the resync corrects it. Manual
  check: open eight tabs, open a link from the sixth, close three tabs above the sixth, open a
  link from it again: both link rows sit right below it, in the native order. Found 2026-11-16.

- Do not index Cmd/Ctrl+1 to 9 by `gBrowser.tabs` alone. Folders do not move
  native tabs, so a tab in the second folder could come before the first
  folder's tabs and get Cmd/Ctrl+1. Chrome sorts by the sidebar's
  `BENTO_TAB_ORDER` mirror, which must include collapsed folder members (use
  `sidebarTabOrder()`, not `visualTabOrder`, which only has the active member's
  peek row). Take membership from the order, not from the `bento.workspaceId`
  session value: bento-tools backfills a tab found at boot without that value in
  memory only (`setWorkspaceInMemory`; only a never-stored profile's first launch
  writes it, see the first-launch pitfall under Workspace pitfalls), so the sidebar shows
  it while the session value stays empty, and a session-value filter skipped it (a
  fresh profile's first tab, once pinned, lost Cmd/Ctrl+1). The order is ignored when its
  `workspaceId` is not the window's current workspace, and only matches this
  window's live tabs, so a late or stale order cannot select a tab in another
  workspace.

- A tab row title, a folder label and a search result title ellipsize with
  `overflow: hidden` at `line-height: 1`, which cuts the descenders of g, j, p, q and y
  (0.4px in Chromium, about 1px in Firefox at 12.3px). Each carries
  `padding-block-end: var(--bento-text-descender-room)` and the equal negative
  `margin-block-end`, so the clip box grows and the row geometry, centering and baseline stay
  put. Do not drop either half (the padding alone grows the box and moves a centered title up),
  and do not move the fix to `line-height` or `overflow-y: visible` (the title's hover mask
  clips at the border box). Check with a title like "Problem loading page" at rest and hovered.
- Do not transition any property a tab or folder row's `:hover` changes (the one
  exception is the drag-only `.bento-folder-row--drop-target:hover` colour), and do not
  slide a shared highlight between rows. A sliding row highlight (120 ms `state`
  slide and fade), the actions' `opacity` fade and the title's `mask-image`, held by
  a one-`state`-duration discrete delay so it outlasted that fade, made a pointer
  sweep trail: rows the pointer had left kept their truncated title, fading buttons
  and highlight for several frames (removed 2026-12-06). Paint the hover fill as a
  `background-image` layer so a selected or status `background-color` is not
  replaced by hover; a selected row's hover is that layer over its accent, with no
  separate `:hover` colour. A tab row's `background-color` and title `color` are not
  transitioned either (instant since 2026-12-07), so the active fill and its title
  colour switch in one frame.
- Do not paint an opaque backstop (a gradient of `--bento-surface-hover-solid`,
  the selected tint or the accent) behind a tab row's hover actions. With the
  former sliding highlight it showed solid hover-colored blocks ahead of and behind
  the highlight, and it would cover a status or selected tint. Mask the title instead
  (see above). The mask width must match the actions' real width: if the action
  count or the button size changes, change `--bento-tab-row-action-count` or the
  `--bento-tab-row-action-*` tokens, and check a long title still fades before the
  first button and that the active row (one button) does too.
- Do not set the action highlight's position (its `data-target` and inline
  starting box) and `data-visible` in the same style pass. The slide transitions
  come from the after-change style, so a fresh show would glide in from the
  other button.
  `useHoverHighlight` writes the position, flushes style (`offsetHeight`), then
  sets `data-visible`; the slide transitions live under `[data-visible]` for the
  same reason.
- Do not derive the hovered action button from scroll math or a cached pointer
  position. The highlight follows `mouseover` on the buttons, and relies on Gecko's
  synthesized mouse move to re-target a stationary pointer after a layout change.
  Without `mousemove` there is no fresh coordinate to cache. That synthesized move is not guaranteed to land promptly
  (headless Gecko re-targeted after a removal in one run and not within 500 ms in
  another), so the worst case is a hidden highlight until the pointer next moves.
- Do not let the New and Search buttons paint Mux's ghost hover fill. The action
  highlight is their hover fill, and Mux's `color-mix(... surface-contrast 10%)`
  on top of it read about twice as dark as a hovered row (measured: a hovered row
  pixel 250,247,245 to 235,231,229, the double fill 215,211,209). The buttons set
  `--muxui-button-background-hover: transparent`; do not fight the `:hover` and
  `[data-hovered]` selectors instead.
- Do not size the action highlight from a measured rect, and do not let a fresh
  show use the final geometry. A one-time measurement kept the expanded width
  (248.8px on a 32px button) after the sidebar collapse resized the bar without
  a React commit, and a rect read while the Search trigger is mid-transition is
  neither its start nor its end box. The final box comes from CSS and the bar's
  `--bento-tab-list-search-trigger-width`, which also follows a resizing bar
  because it is a percentage. But a fresh show over Search that took the final
  (peeked) box straight away appeared 52px wider than the trigger that was still
  widening (measured: highlight 84px against a 40.7px trigger 40 ms in), so it
  starts on the trigger's current box and the transition carries both. The
  container's `ResizeObserver` remains only to hide a Search target that has
  lost its box (the collapsed rail).
- Do not drive the shell's rail visuals from the `sidebarCollapsed` setting or
  from the order of the title IPC. The setting reaches the shell before chrome
  starts the slide, and a push keeps the shell at its expanded width until chrome
  narrows the host, so a setting-driven rail layout would show at the wrong time
  (the icon-only rows at the first frame of a collapse, while still 300 px wide). The
  attribute follows the viewport width; keep only semantic things (labels,
  tooltips, the toggle icon) on the setting. A story that shows the rail sets the
  frame width the token names, as chrome sets the host's.
- Do not size shell-laid-out geometry in chrome from a rem shell token. Chrome's root
  font size is the system UI font (11 px on macOS, `font: message-box`), the shell's is
  16 px, so `--bento-tab-strip-width-collapsed` (`calc(2rem + 2 * 0.61875rem)`) was
  51.8 px in the shell and 35.6 px as the chrome host. The shell's rail then had a
  15.2 px content box: the New button sat 8.4 px right of centre and the pinned and
  folder band was 15.2 px wide behind 32 px squares. The chrome token sheet now
  pins the token in px at `--font-size-root`; add any other rem token chrome sizes
  shell-laid-out geometry from to `SHELL_SIZED_TOKENS` in the generator. Compare
  `getComputedStyle(document.getElementById('bento-shell-host')).width` in the Browser
  Toolbox with `measureRailWidth()` from `railViewport.ts` after changing the token or
  its inputs, and on a new platform. The rail switch needs the host no wider than the
  shell's reading plus the 1 px slack, so a chrome rem above the shell's would keep the
  expanded layout in a rail-sized host.
- Do not read `getBoundingClientRect` of the host or the page group during a push
  and treat it as layout geometry: it includes the transforms. A callback queued
  with `requestAnimationFrame` must check the guard when it runs, not only when it
  is scheduled, and any read of the host that can happen while it is hidden or
  pushed goes through `sidebarHostLayoutBox`. Mixed reads (a
  group rect compared with the host, toolbar or window) belong in code that is held
  off by `isBentoChromeLiveResizing()` and refreshed in `syncGeometryAfterSidebarPush`,
  or must read untransformed values. Group-internal reads are fine.
- Do not add a `transition` on `#bento-shell-host`'s width, or an animation of the
  rows' width, padding or gap between the layouts, to "smooth" the snap. Layout
  would run per frame again, the chrome observers would rerun the flat panel layout
  per frame, and the shell would show the rail layout partway. The width snaps at one
  frame boundary of the slide, and what the shell shows across it is the shell
  choreography described above.
- Do not give the shell frame its own timing or distance for the counter-translation,
  and do not drop the host's clip. The frame's animation uses the host's `delta` and
  the same spring pair, so the two translations sum to 0 on every frame (check
  `getComputedStyle` of both in a `requestAnimationFrame` loop); a different curve or
  duration makes the shell document drift against the edge. Without the clip the part of
  the document beyond the strip covers the page. The frame is not a layout box for the
  slide: it keeps the host's full width until the settle.
- Do not flip `bento-sidebar-rail` before the push's layout reads or apart from the
  `bento-sidebar-push` attribute, and do not key the colour on the settled
  `bento-sidebar-collapsed` class: a collapse keeps the host wide until the slide ends and
  an expand widens it at the start, so the settled class would switch the colour at the
  wrong end. A flush between the reads and the two attributes also starts the fade from
  the wrong value. The colour follows the target.
- Do not transition a gradient stop, or `background-color` of an element a push creates:
  the toolbar's colour is the registered `--bento-toolbar-left-bg` (non-inherited, so only
  the toolbar surfaces restyle per frame; an inherited registered property would restyle the
  whole chrome tree every frame of the slide), and the pseudo-elements the push creates
  (`#nav-bar::before`, `#bento-shell-host::after`, the shell footer's `::before`) take
  their colour from a parent that transitions or run an opacity animation (the shell
  footer's backdrop reads an inherited registered property, below; `#nav-bar::before`
  still uses `inherit` on a non-inherited one).
  Declare the shell's colour transitions only under `[data-bento-rail-transition]`
  (`measure` too), never on the elements always, or a theme change would fade.
- Do not give the shell footer's backdrop `background-color: inherit` (the footer rising
  backdrop, `.bento-shell-app__footer::before`). The footer's own `background-color` fades
  correctly, but a pseudo-element that inherits a transitioning reset property stayed at the
  colour it was created with for the whole phase in real-time playback (headless Firefox 153,
  the Ladle collapse story at 0.1x, recorded and sampled per frame): a rectangle in the
  other surface's colour rose through the sidebar (an expand, with side panels: rail colour
  over the faded list; a collapse: sidebar colour over the faded list) and snapped at the
  phase end. A frozen-time check (pause the animations and set `currentTime`) does not show
  it, because a seek restyles everything. The footer fades the registered `<color>` property
  `--bento-footer-fill` (`inherits: true`) and both the footer and the backdrop paint it, so
  the value reaches the pseudo-element through normal inheritance on every frame. Check a
  colour change on a pseudo-element the phase creates with a real-time recording, not a
  seek.
- The colour transition declares `transition` on `#navigator-toolbox`, `#TabsToolbar` and
  `#nav-bar`, which replaces Firefox's own transition list there for the push. Keep
  `#navigator-toolbox:not([fullscreenShouldAnimate])` in that selector: upstream's
  `transition: 0.8s margin-top ease-out` on `[fullscreenShouldAnimate]` is the fullscreen
  toolbox reveal, and pressing Cmd+S while it ran cancelled it and snapped the toolbox. Do
  not widen the list of elements without checking what upstream transitions they carry.
- Do not leave the switcher trigger's own `box-shadow` on during a phase. With a Mux that
  sets a neutral button shadow (the local checkout `dev:mux` builds against; later pins)
  the trigger's ring stays at the expanded box for the whole collapse, since only its
  `::before` fill fades, hangs around the avatar's rail place and snaps off at the settle,
  and shows at full strength in the first frame of an expand. The npm rc.1 draws no ring,
  so Ladle against the npm package cannot show it: check with `MUXUI_LOCAL` set on a plain
  Ladle serve (docs/build-tooling.md, Local Mux UI) and, for a real frame, difference a
  frame with and without `box-shadow: none !important` on the trigger and its `::before`.
  Keep `:not(:focus-visible)` on both the phase rule and the rail rule: they are layered
  and unlayered respectively and would otherwise remove Mux's keyboard focus ring.
- Expand blank strip (the rail laid out at the expanded width). When chrome widens
  `#bento-shell-host` at the start of an expand, Gecko repaints the shell's remote frame once
  at the new size before the shell's next refresh (`BrowserChild::RecvUpdateDimensions` →
  `PuppetWidget::Resize(…, repaint)` dispatches a `WidgetPaintTask`), and the shell's
  ResizeObserver, which drops `data-bento-collapsed` and starts the expand, only runs in that
  next refresh. So the first paint is the rail laid out 300 px wide: a full-width rail centres
  its items around x 150, outside the host's clip at the start of the slide (52 px plus
  progress), and the strip showed only background for 1-2 frames while the page had already
  moved. Fix: in the rail, `.bento-shell-app__main` is capped at the rail token rounded up
  (app.css), so that paint is the settled rail; the app keeps the shell's width, so its
  background fills the rest and `observeRailViewport` still sees the resize, and a private
  window's band fill is carried across the band's row by the app. Do not size the rail by the
  viewport width, and do not cap `.bento-shell-app` itself: its ResizeObserver would stop
  seeing the widening. The compositor keeps the old rail pixels on screen until the shell
  paints, and holding chrome's slide does not prevent this blank.
- Do not draw the rail's right edge line: `.bento-shell-app`'s border, the chrome divider
  and the push edge line all go in the rail look (with side panels). Dropping only the
  shell's border leaves the chrome divider, which paints the same pixel above it.
- Do not bring back a host fade to hide the shell's layout switch (the old
  `.bento-sidebar-push-fade` and fade keyframes are gone). It only masked a shell that
  switched layout at the settle with the document in motion; the shell document now stays
  still and handles its own reorganisation.
- Do not raise the host above the page group's strip container for the slide without
  accounting for the card's drop shadow (issue #85). The host's `z-index: 5` in
  `:root[bento-sidebar-push]` painted the opaque host (a background, and `overflow: clip` on
  a collapse or expand) over the shadow that spills left from the main frame and the panel
  frames into the host's area: for the whole slide the shadow was cut from about 40 px to
  about 7 px (the strip's own gutter) and snapped back to 40 px in the first frame after the
  push ended, in rail and hide modes alike, with Settings active too. A manual sidebar drag
  has no push attribute, so it never showed it. The strip container's push-time
  `z-index: 6` is the fix; any new element that must paint over the host during a push needs
  the same check. Found by measuring the shadow's width beside the card in screen
  recordings of the slide. Guard: the static test in `scripts/mount-sidebar-push.test.mjs`
  keeps the strip's push level above the host's. To check a change or a Firefox bump,
  compare the shadow beside the card in recorded frames of a collapse, expand, hide and
  show against the settled state (see the Sidebar push entry of
  `docs/firefox-core-touchpoints.md`). The edge line is the one thing that can still differ:
  the host's `::after` line sits under the shadow during a collapse or expand, and the chrome
  divider (`z-index: 3`, above the strip outside a push) draws it above the shadow once
  settled.
- Do not drive anything that has to stay on a layout-driven edge with a compositor
  `transform` animation. In a window with no side panels the main container used to keep its
  final width through a collapse or expand (an expand even slid it at its old wide width and
  reflowed it in one frame at the end): sampled every frame on that build, the strip's width
  was one value for the whole push and the page's `innerWidth` changed once (at the start of
  a collapse, at the end of an expand). And layout is sampled on the main thread while
  compositor animations are sampled a frame apart, which at the spring's peak is 20 to 40 px
  (120 or 60 Hz) between the host's edge and the thing that should abut it. The fluid push
  (above) keeps everything that moves with the edge on one main-thread clock, a registered
  custom property animation, with no compositor animations.
  Do not add a `transform` keyframe animation to an element it moves, and do not put the
  progress property on a shared ancestor (an inherited property would restyle the whole
  chrome tree every frame; it is not inherited on purpose). Do not decide the fluid latch
  from `bento-no-side-panels` in CSS: a panel opening mid-slide would change the rules under
  running animations, so the script latches `bento-sidebar-push-fluid` as the push starts.
  Every consumer's expression uses the same rounded `--bento-sidebar-push-shift` (host
  margin, host translation, frame counter-translation, bookmarks margin): two roundings, or
  an unrounded one beside a rounded one, would leave a sub-pixel gap or overlap, and a
  fractional main frame origin clips the page out of line with its stroke on the corners.
  The settle frame must equal the last animated one and the first frame the pre-push one
  (a collapse ends at the narrow-end layout, an expand starts from it), for any width: the
  sidebar width can be fractional (the splitter drag writes `next + 'px'` from a measured
  start, and the min and max tokens are rem based), and a shift that was only rounded ended
  a 300.25 px collapse at 52.25 and snapped to 52 at the settle (an expand started at 52.25).
  Keep the `(delta - round(delta)) * narrow` term in `--bento-sidebar-push-shift` and the
  `round()` around the bookmarks inset; checked at 300, 300.25 and 333.7 px.
- A new push direction needs every direction selector and branch audited, not only the
  CSS: the page group, the `#nav-bar::before` band, Back/Forward/Reload,
  `#PersonalToolbar`, `SIDEBAR_PUSH_SLIDE_ANIMATION`, `expands` in `startSidebarPush`, the
  fluid latch (`SIDEBAR_PUSH_FLUID_*` and the `:root[bento-sidebar-push-fluid]` rules) and
  the expand branch of `settleSidebarPush`. `show` was added by auditing each `expand`
  one (it shares the expand keyframes and band, and the bookmarks offset it applies at
  the settle).
- Do not freeze a push for inspection by pausing its animations alone. The settle also
  runs from `afterMotion`'s timer (the measured duration plus 50 ms), so the push ends
  and removes the animations even while they are paused. Raise the spring duration token
  on the chrome root first (30 s leaves time for several screenshots), pause, then
  step `currentTime`. The shell's phase has the same trap (the collapse's fallback at
  twice the spring, the expand's `afterMotion`), so raise the token on the shell's
  `<html>` too. Finish chrome's animations before the shell's on a collapse: finishing
  the shell's hold animation first fires the fallback, which settles at the expanded
  width the viewport still reports.
- Do not measure the expanded width for an expand by flushing layout after the
  collapsed class is removed (`sidebarExpandedWidth` computes it). Do not call
  anything that reads layout between removing the class and adding the margin: the
  page's browsers would receive the intermediate size.
- Do not hide the sidebar by adding `.bento-sidebar-hidden` at the start of the
  toggle. The class pins the host to the rail with `margin-right: -rail`, so the page
  jumps into the freed space in one frame (measured: host 300 px to the rail, main panel
  left 305 to 5 in one frame) while only the rail's transform transitions. Hide is a
  push (`direction` `hide`, narrow end 0) and the class lands in the frame the push
  settles; `applyChromeSidebarHidden` must not settle a hide push it belongs to, and a
  hide must start when `sidebarCollapsed` already matched (hide from the rail).
- Do not let the hidden class's transform transition run when it lands at the end of a
  hide: the before-change transform is the finished animation's `-delta`, so the host
  would transition from there. The settle holds the transition off for that change.
- Do not default the divider's shift to 0 when it has no previous position. A show
  from the hidden state read the hidden divider as absent, and the 1 px line sat static
  at its final left for the whole slide, cutting through the sliding panels. An absent
  line is at the edge of a strip at 0, which makes its shift the whole delta, in on a
  show and out on a hide.
- Do not select on `:root[bento-sidebar-hidden='true']`. `applyChromeSidebarHidden`
  sets the attribute with `toggleAttribute`, which writes an empty value, so
  `='true'` never matches (use `:root[bento-sidebar-hidden]`). A
  `#bento-sidebar-hidden-hover-zone` strip at the left edge was gated on that selector
  and stayed `display: none` for its whole life; it was removed, not fixed, because
  showing it would put a 12 px pointer-capturing strip over the left edge of web
  content whenever the sidebar is hidden and block clicks there. The window pointer
  handler reveals the sidebar without catching pointer events.
- Do not leave the hidden rule's transform transition live under reduced motion. The
  no-slide hide (`prefers-reduced-motion: reduce`) moves the page at once and then
  toggles `.bento-sidebar-hidden`, so the transition would play the rail sliding
  out over the finished layout. A `prefers-reduced-motion: reduce` block after the
  hidden rules turns it off, which also makes the hover reveal instant.
- Do not read the rail layout by toggling `data-bento-collapsed` without the `measure`
  phase on: the attribute change would start the switcher's and the rows' background
  transitions, which then run from the rail values back to the expanded ones after the
  read.
- Do not settle by removing the phase attribute in the same style change that brings
  back the rows' and trigger's transitions: the active row's background (transparent
  during the phase) would transition back in over the `state` duration at the snap.
  Settle with `measure` on, flush style, then remove it.
- Keep the rail `display: none` rules out of the phase: Gecko has
  `layout.css.display-animations.enabled` off, and the phase keeps the expanded layout,
  fading what the rail hides.
- Pseudo-elements inside `:is()` are dropped: list `::before`/`::after` selectors on
  their own.
- Do not measure the row offsets from plain tab rows only. With only folder children in
  the virtual window (an open folder holding every tab, or scrolled past its header)
  there is no plain row, its offset read as zero and the rows moved against the list's
  rise instead of to their rail places, with no stagger; folder children also need their
  own offset because the rail drops their indent. `tabRowShifts` derives either kind
  from the other.
- Do not let the footer anchor read the Downloads button during a phase or only on
  footer resizes: after an expand the last resize happened at its start, with the button
  still at its rail place, so Firefox's automatic downloads panel opened above the old
  rail spot.
- Do not let elements mounted mid-phase run their animations from their mount time
  (see `finishAdded` above), and do not rely on the offsets written at the phase start
  reaching a pane mounted later: a new scroller without its own `--bento-rail-x/-y`
  inherits the list region's and moves twice.
- Do not lay the collapse's rail read out at `measureRailWidth()` (51.8 px) unrounded.
  Chrome settles the host at 52 px, so centred items (avatar, New icon, footer buttons)
  ended the collapse 0.1 px left of their settled places, which the device-pixel rounding
  turned into a 1 px jump at the switch at a ratio of 1 (measured: footer buttons at
  x 8.5 to 9.3 against 9.5; 737 differing pixels in the rail strip against 498 after
  rounding the width, the rest anti-aliasing).
- Do not give the rail's content box less than the host's width. The shell's root keeps
  a 1 px divider border (transparent in the rail), so the rail was a 51 px content box in
  the 52 px host and a 32 px control sat at x 9.5. At a ratio of 1 the held end of a
  collapse (and the start of an expand) moves items by whole device pixels while the
  settled rail paints the half pixel its own way, so the switch stepped. Measured on
  the held row against the first rail row (`getBoundingClientRect`, 5 runs, identical):
  avatar frame, rail square, active-row cap and tab row x 10 to 9.5; New icon and favicons
  17.9 to 17.5; footer toggle icon 18.3 to 17.5; footer divider 792.0 to 792.4; and the
  52 px strip differed by 575 to 579 pixels between the held end and the settled rail (avatar
  letter anti-aliasing, the active row's square and favicons a pixel apart; the settled
  rail itself had the avatar at x 10 and the rows at 9). The rail read was not the cause:
  `readAsRail` at 52 px measured what the settled rail has (main 51, avatar 9.5, New icon
  17.5, toggle 9.5), so a width mismatch (51 against 52) is not it. `border-inline-end-width: 0`
  under `data-bento-collapsed` (`app.css`) makes the box 52 px; the same measurement gives
  avatar and tab row 0, New icon and favicons 0.1, footer icons up to 0.5 (their
  expanded places are fractional and paint on the same pixel), 46 to 54 differing pixels
  (active-row square corners and one favicon's sampling), and the expand start mirrors it
  (0.5 to 0, 0.8 to 0.3). At a ratio of 2 the numbers were already this small and are
  unchanged. Pixels: held end taken with the frame pinned at its expanded width and the
  spring slowed, settled rail from a normal collapse, both `screencapture` of the window.
- Do not make the offsets exact to close the layout gap. Unrounded offsets (with the 51 px
  box) zeroed the layout steps but a translated icon then sits off the pixel grid its
  settled layout snaps to: the strip differed by 289 pixels, 128 of them the footer toggle's
  icon (compositor translation at a fractional offset blurs it), where rounded offsets
  paint the footer on identical pixels.
- Do not leave scroll anchoring on the list scroller during a phase. An expand from the
  bottom of the rail clamps the scroll position (the expanded list has less to scroll)
  and offsets the list viewport by the change; anchoring took that translate for a
  layout shift and scrolled the list by the same amount again (measured: `scrollTop`
  10577 to 10494 at the clamp, then to 10411 and drifting back while the offset
  animated, so the rows started 83 px off their rail places). `overflow-anchor: none` on the
  scroller under `data-bento-rail-transition` keeps it at 10494.
- Do not render the same workspace in two windows unless the panel architecture
  has been changed to support that. The current chrome reconciler resolves panel
  tabs against a single window's `gBrowser`.
- Do not leave a tab without its workspace when its close is cancelled.
  `markClosing` clears live membership up front. Ordinary user closes preserve
  existing regular-session workspace/folder keys through an explicit opt-in;
  cleanup, workspace deletion and panel-layout cascades delete them. The
  close paths capture the binding first and give it back if the tab survives (a
  beforeunload "Stay"); see "Closing a tab that has a beforeunload prompt" in
  [chrome-panel-rendering.md](chrome-panel-rendering.md). A tab left with the
  closing marker disappears from the sidebar and is closed at the next launch.
  The rollback only restores workspace, folder and panel slot when the tab's
  window still shows the workspace it was closed from; otherwise the tab joins
  the workspace its window shows, as a normal tab. A workspace delete has no
  rollback (its tabs keep the marker if a prompt keeps them), and sub-panels and
  subdivisions come back as root panels.
- Validate retained user-close membership before consuming `bento.closingTab`.
  A saved workspace must still exist; a saved folder must still belong to that
  workspace. Deleted workspaces use the current window's workspace and invalid
  folders are dropped. Neither the tab nor panel-marker path may adopt imported
  workspaces from a Bento-marked closed tab. Genuine unmarked imports retain
  adoption, and marked live startup tabs retain the destructive close sweep.
- A tab can arrive in a window with another window's workspace (tear-out, drag
  between windows). Do not trust its `workspaceId` until `releaseAdoptedTab` has
  compared it with the workspace the destination window shows, and do not open a
  blank tab for a new window's empty workspace while the window holds unassigned
  tabs (`adoptableTabs`). See "Tear-out with panels present" in
  [chrome-panel-rendering.md](chrome-panel-rendering.md).
- `WorkspaceStore.delete` moves a window that showed the deleted workspace to
  the first workspace no window shows, and leaves the window without one when
  there is none. The old fallback was the first workspace in the map, whichever
  window showed it, so deleting a window's workspace could put two windows on
  the same workspace; workspace activation then moved the other window's tabs
  into the first window and both windows closed. The `workspace/delete` handler
  marks the doomed tabs closing before deleting, closes a stranded window (with
  `closeTabs`) or gives it a fresh workspace (nothing to close), and never relies
  on the first-in-map fallback.
- A workspace delete hands the window its replacement synchronously, but the
  replacement's tab and panels come from `handleWorkspaceActivation`, which the
  store's batched `activated` event runs later. Removing the doomed tabs in
  between made the last-tab handler see an empty replacement and delete it or close
  the window. `deleteWorkspace` therefore calls `WorkspaceStore.flush()` after the
  delete, which delivers the pending events now and resolves when the activation
  listener's runs have finished (the listener returns them), before it removes
  anything. That does not prove the replacement has a tab: the activation's own
  tab creation swallows its failure. `ensureReplacementTab` therefore opens a tab
  itself when the window has none of the replacement, with its error propagated,
  and in either case requires a tab of the replacement to be selected in the
  window (`replacementIsSelected`, below). If that fails too, the old tabs of the window are not removed; they leave the closing
  state and become normal tabs of the replacement (a panel of the deleted
  workspace loses its marker), so the window keeps working, and the failure is
  logged. The window stays marked in `WindowHandoffGuard` until the removals have
  settled (cleared in `finally`); the decision itself is `afterTabRemoved` in
  `workspaces/EmptiedWorkspace.ts`, which returns no action for a window that is
  handing off, nor while another tab of a batched multi-selection close is still
  pending in the window (see
  [chrome-panel-rendering.md](chrome-panel-rendering.md#chrome-rendering-pitfalls)).
- Exactly one activation may run for a workspace a delete hands to a window.
  `WorkspaceStore.delete` also announces its global fallback workspace (no window),
  and when that is the window's replacement (the first workspace in creation order
  usually is) both events activate it; each run sees an empty workspace and creates
  a tab, so it ended up with two. Callers that activate the replacement themselves
  (`deleteWorkspace`, the last-tab handler, `cleanupWorkspaceAfterTabMove`) pass
  `{ announceFallback: false }`. Do not "fix" this by deduplicating activations by
  workspace id: a window-specific activation of the same workspace is then dropped
  when the global one came first, and the tabs of the new owner are never brought
  to it.
- A tab tools opens for a workspace the window is switching to must carry its
  workspace marker before it is selected. Chrome decides at `TabSelect` whether a
  selection is a workspace switch by reading that SessionStore value
  (`shouldDeferReconcileForWorkspaceSwitch`); a "New workspace" tab created with
  `active: true` was selected about 50 ms before `assignWorkspaceEagerly` wrote the
  marker, so chrome drew it at once beside the old workspace's panels, and the fade
  that started when the new `panels/sync` arrived ran over content already swapped
  (New Tab page, blank, New Tab page). `openWorkspaceFirstTab`
  (`workspaces/FirstTab.ts`) opens the tab unselected, awaits the marker write,
  asks the activation's `isCurrent` again, then selects it. It serves the empty
  workspace branch of `handleWorkspaceActivation`, `ensureReplacementTab` and the
  first parked entry in `restoreParkedEntries`. Superseded after the create, the tab
  is kept unselected as the workspace's tab (the next activation selects it); do not
  close it, because the window's new workspace may have no tab yet and the removal
  would read as it emptying (`afterTabRemoved`). After the write it also reads the
  tab again (`stillInPlace`: window from `browser.tabs.get`, workspace and closing
  state from the registry, a tab the registry does not hold yet counting as still
  assigned) and selects it only while it is still in the window it opened in, still
  in the workspace and not closing: a tab dragged to another window during the
  await was otherwise selected in its destination window. It then asks `isCurrent`
  once more, since the re-read is another await. A moved, reassigned or closing tab,
  or one superseded during the re-read, is left unselected and no other tab is
  opened by `openWorkspaceFirstTab` itself. A failed marker write
  still selects the tab (no fade); a failed selection opens a selected tab the old
  way, so the window does not stay on the old workspace's tab. See the curtain note in
  [chrome-panel-rendering.md](chrome-panel-rendering.md#chrome-rendering-pitfalls).
- Returning the tab `openWorkspaceFirstTab` opened did not say whether it was
  selected: one dragged to another window, closed or superseded during its marker
  write came back like a selected one. `ensureReplacementTab` counted any returned
  tab as success, so a workspace delete removed the window's old tabs with no
  replacement tab selected in it (the window on a closing tab, empty, or showing
  another workspace's tab), and an empty-workspace activation or parked restore left
  the outgoing workspace's tab selected. It now returns a `FirstTabOutcome`, and only
  `selected` means a tab of the workspace is selected in the window it opened in
  (the fallback tab counts). The three callers go through
  `openWorkspaceFirstTabOnce`, which opens one more tab, once, when the first was
  `displaced` (moved, reassigned, closing or gone) and the window still shows the
  workspace; superseded opens nothing more. A `selected` outcome, or a replacement
  tab that already exists, still does not authorize the delete's removal: the tab
  can move or close as its selection resolves, the window can switch workspaces, and
  an existing tab may be one the activation could not select, so removing the old
  tabs let Firefox select an adjacent tab of a third workspace while Bento showed
  the replacement. `ensureReplacementTab` therefore ends with
  `replacementIsSelected`, read after every other await: the window still shows the
  replacement and its selected tab (`tabs.query({ active: true, windowId })`) is
  live in that window, not closing, and the replacement's in the registry, which
  must also still hold it in that window (a selected panel of it counts; a tab the
  registry does not hold yet counts only when it is the one just opened). The query
  result can predate an attach: the registry already records the tab in another
  window while adoption has not changed its workspace yet, and the old check
  accepted it. Anything else, including superseded at any point or a
  non-`selected` outcome, takes the keep path above: the window's old tabs stay and
  join the replacement, or the workspace the window shows now when a later delete
  removed the replacement, re-read after each `unmarkClosing` and each assignment
  (an assignment is repeated when a delete changed the destination during it). With
  neither (that delete left the window without a workspace, before or during an
  assignment) each is released with `TabRegistry.clearWorkspace`, for the window's
  next workspace to adopt; they are never removed on this path. A tab left naming
  the deleted destination was hidden in the sidebar and kept `adoptableTabs` from
  adopting any tab of the window. The release flag is right here: it makes
  `confirmUnassigned` skip the session read, and a value that read could find (a
  failed removal) names a deleted workspace, which `#hydrateOne` would apply again.
  `restoreParkedEntries` pins, renames and hands over the tab the retry ended with.
  When that tab was `displaced` too, the entry is skipped (not pinned, renamed or
  counted in `restored`), so with no other entry restored the activation's usual
  empty-workspace path opens the workspace's tab (with its own single retry), and
  the restore itself retries no further.
- Only a never-stored profile's first launch persists the boot backfill. Chrome
  arms the switch curtain only for a tab whose marker names another workspace, and
  the backfill gives an unmarked tab the active workspace in memory only, so a
  switch to such a tab drew it uncurtained beside the old side panel. On a later
  launch that placement is a guess (SessionStore may still attach the tab's own
  value, the backfill uses the global active workspace rather than the window's, and
  a legacy tab would be moved for good into whichever workspace was active at
  launch), so it must never be persisted. `load()` in `workspaces/Persistence.ts`
  reports `neverStored` only when both `storage.local.get` reads resolved and
  neither `bento.workspaces` nor `bento.workspaces.backup` exists. A read that
  throws, a stored value that is corrupt or of an unknown version, and a stored
  empty list all report false. Init then restores a valid backup, or recreates the
  default workspace when neither recovery nor a session import provides workspaces;
  either way it is a recovery and the backfill stays in memory. Only when `WorkspaceStore.init`
  created the default with `neverStored` true and the session offered no workspaces
  to import does it set `bootstrappedDefaultId`; that default is then the only
  workspace and the tabs open then belong to it. `persistFirstLaunchWorkspace`
  (`workspaces/FirstLaunchMarkers.ts`) writes their marker through
  `assignWorkspaceEagerly` right after the backfill, all or nothing. It writes no
  tab when a regular tab came back from the session with a marker
  (`sessionHadMarkers`), when the store no longer holds just that default (an
  imported set replaced it), when `confirmUnassigned` reading the candidates'
  session values again just before the write finds a value on any of them or fails
  for any of them, or when a regular tab is by then in another workspace. Private
  and closing tabs are never written. `confirmUnassigned` hydrates a found value
  without awaiting it, so the write must not trust the snapshot alone: a per-tab
  filter wrote a tab whose sibling's restored marker arrived during the same batch.
  An imported Zen set (`adoptImportedWorkspacesFromSession` at init), "Reset Bento
  settings" (settings only) and an import's fallback workspace (created mid-session)
  never take this path. Unmarked tabs of an existing profile keep the in-memory
  backfill and still switch without the curtain. Manual check: fresh profile,
  create a second workspace with a side panel, switch back to the first: its tab
  appears only as the curtain fades in.
- `handleWorkspaceActivation` emits the destination's panels only after its tab
  selection has settled (`selectThenEmitPanels` in `workspaces/ActivationGuard.ts`,
  also when the selection fails, not when the activation was superseded). The
  curtain cuts with no fade-out, so a `panels/sync` that reaches chrome before the
  destination's `TabSelect` is reconciled around the outgoing tab and lifts the
  curtain, and the later selection is no longer deferred. The selection itself
  (`selectTabIfCurrent`) asks the activation's `isCurrent` after reading the tab and
  before selecting it.
- A tab Bento moves between windows itself must go through `moveTabsToWindow`
  (or `moveWorkspaceTabsToWindow`, the pinned-first variant below).
  Only the move's own record distinguishes it from a drag when the window
  switched workspace before the attach event (`releaseAdoptedTab`). The record
  (tab id to workspace and destination window) is made before `tabs.move` because
  the attach events can arrive before its promise resolves, then trimmed to the
  tabs the move reports: `tabs.move` skips some (a pinned tab moved to the end),
  and a user dragging one of those out later must not read as Bento's move. An
  attach to another window than the recorded one discards the record, and it
  expires after 10 s if the tab never attaches.
- `tabs.move` only moves a pinned tab to a position inside or right after the pinned
  tabs and leaves one moved to the end where it is, so a workspace's tabs go through
  `moveWorkspaceTabsToWindow` (pinned ones first, to index 0, then the rest to the
  end). `handleWorkspaceActivation` uses it when a window claims a workspace whose
  tabs sit in another window; with a plain move to the end the pinned tabs stayed
  behind, pinned, in the wrong window.
- A window that closes while another regular window stays open hands its live tabs
  over in chrome, before it closes; bento-tools does not move them. Closing used to
  destroy every tab the window hosted: its workspace's and the hidden tabs of other
  workspaces that a workspace switch, or a window claiming a workspace, had left
  there. `parkTabsForClosingWindow` kept only their URLs and the next activation
  recreated them, losing page state, history, form text and playing media (open a
  second window, which claims an unowned workspace and takes its tabs, then close
  it). `tabs.move` cannot run once `tabs.onRemoved` reports `isWindowClosing`, so
  the move has to happen first, and only the mount script runs between the close
  request and the teardown. Source of truth and flow:
  - `handOverTabsBeforeClose` (mount script; see
    [chrome-panel-rendering.md](chrome-panel-rendering.md)) runs in the `close` and
    `DOMWindowClose` listeners, synchronously, with no way to cancel the close
    afterwards, and adopts every tab worth keeping into another regular window with
    `gBrowser.adoptTab`, in the order the tabs have. The docShell swap moves the live
    browsing context (page, history, media) into a new `<browser>` element of the
    destination and the tab id is kept, so the page is untouched. Worth keeping
    excludes `tab.isEmpty`, `tab.closing`, tabs bento-tools marked `bento.closingTab`
    (a workspace delete marks its doomed tabs and then closes the window, so they must
    not be rescued), the tab whose page called `window.close()` and tabs that are not
    remote (see "A tab adoptTab refuses" below). Container (`userContextId`) tabs are
    handed over normally: `adoptTab` creates the twin in the same container.
  - A blank tab holds the window open. Adopting a window's last tab closes the window
    from inside `adoptTab` (`swapBrowsersAndCloseOther` calls `window.close()`, which
    reaches the handler again) and returns before `TabClose`, so a DevTools toolbox,
    which follows `TabClose` `adoptedBy`, is not moved with that tab. The mount adds
    one selected `about:blank` tab before the first adoption: no adopted tab is the
    window's last or its selected one (no re-selection while tabs leave), each leaves
    through the ordinary `TabClose`, and the blank tab closes with the window.
    `about:blank` is not parked. The blank tab is a real tab for a moment: its
    `TabOpen` and `TabSelect` run the normal listeners (tools sees a created tab and
    an activation in the closing window, the mount's reconciler stays down because
    `handingOverTabs` is set), and it dies with the window. `addTab` returns null
    when it cannot make a tab, so the handover continues only with a connected
    blank tab and otherwise hands nothing over (the old parking). Do not close the
    leftover tabs explicitly instead: `tabs.onRemoved` runs `afterTabRemoved`, which
    closes windows and switches workspaces.
  - Each adopted tab gets the tab value `bento.handover`, a list of hops
    `{ from, to, at }` (window ids, timestamp) appended on the tab `adoptTab`
    returned; a tab handed on again carries its earlier hops. As it appends, the
    mount drops the hops older than 15 s and those timed in the future. bento-tools
    only reads the value (`wasHandedOver`, `tabs/Handover.ts`), in `tabs.onDetached`
    (`from`) and `tabs.onAttached` (`to`). A hop matches an event when it names that
    window, is under 15 s old, is no older than this tools instance's uptime (window
    ids repeat across runs, so a restored value must not match; the uptime is read
    from `performance.now()`, because comparing the hop's time with the wall time at
    load rejected every new hop once the clock moved back past it), and that side of
    it has not matched before. Every hop is needed: two windows closing in one task
    (window 2 into 1, then 1 into 3) write both hops before tools sees an event, and
    one overwritten value made the first events look like a drag and released the
    workspace, folder and panel slot. Each side matches once so a user dragging the
    tab out and back into the same window within the TTL is a drag, which holds only
    if every event spends its side: `releaseAdoptedTab` asks `wasHandedOver` even when
    a Bento move (`bentoTabMoves`) already accounts for the attach, and `onDetached`
    asks before its own checks. A side left unspent passed the later drag back into
    that window as the handover. Neither event is ordered against the other or
    against anything chrome sends, so a read never clears anything. Tools does not
    delete the value either: a cleanup that read it and removed it later deleted a
    hop chrome had appended in between. An expired hop stays on the tab (it rides the
    session file) until the next handover prunes it, and is ignored by its age.
  - A handed-over tab keeps its workspace, folder and panel slot
    (`releaseAdoptedTab` returns early; a drag releases them), does not promote a
    panel in the window it left (`onDetached`), and is not parked: `onAttached`
    already moved it out of the closing window in the registry. An attach event whose
    tab the registry already shows in another window is ignored, because a later
    event for that window releases it. The registry also re-reads the live `active`
    flag on attach, since an adopted tab is not selected and no activation event
    follows; a stale `active: true` made the later workspace activation choose no tab.
    That read is asynchronous, so `#syncActive` drops its answer when a newer attach or
    activation of the tab arrived meanwhile (a per-tab sequence) or the tab has moved to
    another window; otherwise an old snapshot overwrote a selection.
    Adoption emits no `tabs.onCreated`; the blank tab does, in the closing window.
  - Parking sees only the leftovers: the blank tab, empty tabs and closing tabs.
    `about:blank` is not parked as a sidebar tab, as before the handover existed; an
    empty New Tab page left behind is parked and comes back as a New Tab entry like it
    does when a window closes alone. When the workspace is shown again and live tabs
    of it exist (the handed-over pages), restoring a parked entry that opens a new tab
    does not take the selection, so the activation picks the remembered tab instead of
    the empty New Tab (`planParkedRestore`). `planWorkspaceParking` keeps the panel layout of
    a workspace when one of its panel tabs lives in another window
    (`hasPanelsInOtherWindow`) instead of rebuilding it from the leftovers' URLs, and
    parks a panel stranded in the closing window as a sidebar tab.
  - A tab `adoptTab` refuses. `adoptTab` first creates an empty twin tab in the
    destination; its `TabOpen` moves the tab's id (WebExtension) and custom tab values
    (SessionStore, which also deletes them from the source) to the twin. When
    `swapBrowsersAndCloseOther` returns false Firefox removes the twin and the
    source stays behind without either. It returns false for: a private mismatch
    (neither side of a handover is private), a Fission mismatch (`findHandoverSurvivor`
    requires the same `gFissionBrowser`), a non-remote source (the twin is always
    remote, so a parent-process page such as Settings is refused: the mount leaves
    non-remote tabs out of `keep`), a closing source tab (left out too), and a source
    tabbrowser with `#windowIsClosing` set. That flag is set only inside
    `_endRemoveTab` when the last tab of a window is closed (`Tabbrowser.sys.mjs`
    `:6806`, `:6905`) and from the result of `closeWindow(...)` (`:6620`, after it
    returns); neither the OS close button nor a script `window.close()` sets it, so
    it is false when the `close` and `DOMWindowClose` listeners run. In the one flow
    where it is true (the user closed the window's last tab), the window has no live
    tab left to hand over. A tab left out is never adopted, so it keeps its id and
    values and tools parks it when the window closes, as before the handover.
  - If `adoptTab` returns null or throws anyway, the mount logs `console.error` with
    the tab's title and address and moves on; it does not rebuild the tab. The
    consequence: after a refusal the tab's custom values (workspace, folder, title)
    went to the removed twin and its extension id is the twin's. Tools forgot that id
    when the twin was removed and `ext-browser.js` skips an adopted source tab when
    the window closes (`adoptedTabs`, `_handleWindowClose`), so the tab is not
    parked and a workspace reclaim cannot restore it. SessionStore does keep the
    closing window, with that tab, for Undo Close Window (see Known limits), but the
    tab comes back without its workspace. A throw after a successful swap leaves the
    tab in the survivor unmarked, so tools treats the move as a drag (the tab joins
    the survivor's workspace); a throw inside the swap can leave the empty twin in
    the survivor.
  - Pitfalls. A pending (not yet restored) tab comes out of `adoptTab` without its
    custom tab values: SessionStore moves them to the new tab on `TabOpen`, then
    `swapBrowsersAndCloseOther` restores the old tab's state, which no longer has
    `extData`, and `#restoreTab` deletes them. The mount writes them back from the
    state it took first. The handover value is written after `adoptTab` for the same
    reason. Bento's split-view markers are torn down first
    (`reconcilePanelsSplitView([])`, and the reconciler stands down), since the swap
    does not cope with them. A tab's own `window.close()` bubbles a non-cancelable
    `DOMWindowClose` from its browser element and the tabbrowser closes the window
    from inside it when the tab is the window's only one; that page asked to go and
    its tab is not handed over (`notePageClose` records the tab, which is looked up
    with `getTabForBrowser`). Only that tab is left out: a chrome close of the window
    in the same task still hands the others over.
  - Session history of an adopted tab (`adoptTabInto`). The swap collects the page's
    session history into the cache under the twin's permanent key
    (`browsing-context-did-set-embedder`), and `swapBrowsersAndCloseOther` then
    exchanges the two browsers' keys, so the history sits under the key of the old
    browser. SessionStore moves it across in `#onMoveToNewWindow`: on `TabClose` with
    `adoptedBy` it calls `TabStateFlusher.flush(oldBrowser)` (the promise from
    `browser.frameLoader.requestTabStateFlush()`) and copies the old browser's cached
    state, formdata and scroll included, to the twin when that settles. The promise
    belongs to the closing window, and nothing chained on it ran once that window was
    gone: the copy was skipped and
    `JSON.parse(SessionStore.getTabState(tab)).entries` of a handed-over tab stayed empty
    (also after a later `TabStateFlusher.flush` and 25 s) until its next navigation. The
    twin's own cache is empty until the page's next update (15 s,
    `browser.sessionstore.interval`), so a tab with a cached older history kept that and
    a recently opened or navigated one lost it. Effect: a quit right after a handover
    restored window 1 without the tabs (tools parked them, page state lost) and a
    `kill -9` lost them. A bare capture `DOMWindowClose` listener that calls `adoptTab`
    reproduces it. A promise created in the mount script's own window does not help (it
    is the closing window), one of the survivor does: for the `adoptTab` call the old
    frame loader shadows `requestTabStateFlush` with a function that returns
    `new survivor.Promise(...)` settling with the original, and the shadow is deleted
    in a `finally`. Do not recollect through `SessionStore.updateSessionStoreFromTablistener`
    instead: it drops updates unless given the browser's private epoch
    (`#browserEpochs`, not readable from script). Manual check: after a close, every
    handed-over tab's `JSON.parse(SessionStore.getTabState(tab)).entries.length` equals
    its history count without a navigation, and a quit right after restores each tab
    once in window 1 with its history.
  - Session write after a handover. A close only schedules SessionStore's write
    (`#onClose` to `SessionSaver.runDelayed`: not sooner than 2 s nor than the last write
    plus `browser.sessionstore.interval`, 15 s), and a tab's history reaches the parent
    cache up to one interval after it changes (`SessionStoreListener`). Before the
    handover, tools parked the closing window's tab URLs, which a crash relaunch
    restored; the handover skips parking, so a `kill -9` or crash seconds after a close
    lost every adopted tab that no earlier write held (tabs opened or navigated in the
    last ~15 s). `saveSessionAfterHandover` (mount script) closes the gap: when at least
    one tab was adopted, the closing window calls
    `survivor.__bentoSaveSessionAfterHandover(flushes)` with the survivor-realm flush
    promises `adoptTabInto` collected (the ones SessionStore's copy waits on). The
    survivor seals the batch in a timer task of its own, so requests that arrive before it
    (also ones started from a promise reaction, as `w1.close(); then(() => w2.close())`)
    share one write, then waits for the flushes (at most 2 s, so a flush that never settles
    cannot hold the write), then one task for the copy, which is a reaction to them, then
    calls `SessionSaver.run()`, unless the window closed or `Services.startup.attemptingQuit`
    is set (the quit writes the session itself). When the cap won, the write has gone ahead
    without the late tab's copy and `run()` has cancelled SessionStore's pending delayed
    save and reset its interval, so nothing else would write it for up to 15 s: each flush
    that settles after the cap gets a write of its own one timer task after it settles
    (settles that land before that task share it), with the same guards. The follow-up is
    per flush, not on all of them: waiting for the last one would keep a tab copied at 2.4 s
    out of the file until a flush that may never settle. Nothing is armed while flushes are
    outstanding (the cap timer is cleared, a follow-up timer only exists after a settle). A
    chain of closes ends in the last survivor's write, which holds the earlier windows'
    tabs. Source of
    truth: SessionStore in the parent process; persistence path:
    `sessionstore-backups/recovery.jsonlz4`. The write runs after the close has returned:
    collecting the state took about 1 ms for 3 and for 48 tabs, and the file was complete
    about 50 ms after the close for 3 tabs and 260 to 380 ms for 48 (the close itself takes
    about 240 ms there; the rest is the content-process flushes). Pitfalls: (1) called straight after
    `close()` it writes before the copy and saves no adopted tab; (2) the wait and the
    call must be the survivor's: promise reactions and timers of the closing window never
    run once it is torn down, so the closing window only calls into the survivor and
    holds nothing (no timer, no `then`); (3) do not hold or delay the close for it; (4)
    `SessionSaver.run()` also writes during shutdown, hence the quit check. Manual check:
    in a test profile open and navigate tabs in a second window, close it, `kill -9`
    0.3 s and 3 s later: the next launch restores each handed-over tab once, with history,
    workspace, folder and pin.
  - Close prompts. `permitUnload` throws "already running" for a tab that is already
    being asked, `CanCloseWindow` does not catch it, and a close that threw there goes
    ahead, so a close repeated while a beforeunload prompt is up reaches the handler
    with the question unanswered. The mount hands nothing over when any connected
    browser of the closing window reports `getInPermitUnload`, and does not choose a
    survivor that does, or one with `gDialogBox.isOpen`. That covers the window-modal
    closing-tabs warning (and any other dialog shown through `gDialogBox`) only: a
    tab-modal or content-modal prompt is covered through its beforeunload check, and
    other tab-modal dialogs and native OS dialogs are not detected.
    `windowUtils.isInModalState()` does not cover any of these (they put the page,
    not the chrome window, in a modal state).
  - Quit. A quit force-closes every window, and SessionStore collects them as they
    are, so nothing is handed over once `Services.startup.attemptingQuit` is true. It
    is set before the windows are closed; `Services.startup.shuttingDown` is still
    false then.
  - No hand-over without a survivor: a regular window (visible toolbar, not private)
    with a mounted shell, still open, not in a close prompt, and given a workspace by
    tools (`bento.activeWorkspaceId` window value, set after its `shell/hello`).
    Private windows, popups, DevTools and shell-less windows never receive tabs and
    never hand tabs over; with no survivor the tabs are parked as URLs as before.
  - Known limits. Undo Close Window: SessionStore saves a closing window when any
    tab it still holds is more than a transient blank entry (`#maybeSaveClosedWindow`
    and `#shouldSaveTabState`, `SessionStore.sys.mjs:2127`, `:7521`). After a clean
    handover only blank tabs remain (the blank tab, empty tabs), so there is nothing to
    reopen, and the handed-over tabs live in the window that took them, under their
    workspaces. A window that still holds a tab that was not handed over (a
    tools-closing tab, the tab whose page closed, a non-remote tab, a tab `adoptTab`
    refused) is saved with it and Undo Close Window reopens it; a tab that was never
    adopted keeps its values, a refused one does not. Individual adoption does not
    keep native tab-group membership or a multiselection; Bento's sidebar does not use
    either (folders are the `bento.folderId` value, which moves). Two windows closed
    in one task are fine: a window past its close request already reports `closed`, so
    the second close hands over to a third window or, with none, parks as before.
  - The first design held the close in chrome, asked bento-tools to `tabs.move` the
    tabs, then `windows.remove`d the window, with timers on both sides. Two review
    rounds kept finding races that all came from two independently timed owners of
    one close (moves during a quit, a destination that starts closing mid-move,
    incoming moves outliving their destination, a beforeunload "Stay" against an
    unanswered prompt, cancellation recovery racing a second close). Do not add a
    hold, acknowledgement or timer between chrome and tools to the close; the
    synchronous swap is what removes them.
- Do not ask Firefox about a window that no event or listing has announced yet.
  `windows.get` accepts the id of a window that is still starting and then throws
  inside Firefox's own code while it builds the result
  (`ext-browser.js: this.window.gBrowser is undefined`, logged in the Browser
  Console), and `shell-action-intake` dropped the shell's first message (its
  `shell/hello`) when the lookup failed. The shell frame of a new window can send
  that message before the window has a tab browser. `createWindowRegistry` learns
  windows from `windows.onCreated` (Firefox sends it once the window has loaded) and
  from a `windows.getAll()` at startup, makes a message for an unannounced window
  wait for the announcement, and probes with `windows.get` once, only after 20 s
  without one. Do not shorten that wait to a second or two: a slow first window
  (a busy machine, the first window of a launch) announces after the old 1.5 s
  grace, and the dropped `shell/hello` is never sent again, so the window stays
  without a workspace. The waiter entries are removed as they finish, so windows
  that never announce do not accumulate.
- Do not adopt or assign unassigned tabs while startup is unsettled. A restored
  tab looks unassigned until `hydrateWorkspaceIds` has read its session value, and
  a persistent write before that replaces the real workspace. The boot backfill is
  in-memory only for the same reason (the one exception is a never-stored
  profile's first launch with no restored values: `persistFirstLaunchWorkspace`);
  adoption additionally requires a window created after the settle, a fresh
  session read, and no stored value on any tab
  of the window (`tabsToAdopt`).
- Do not start the workspace fade's `bento-workspace-stabilizing` timer from an
  uncancelled frame. `performWorkspaceSwitchFade` removes the curtain class in a
  `requestAnimationFrame` and starts the stabilize timer there. With a measured
  zero-length fade the swap runs at once, so two switches could both queue a frame
  before either ran; each frame then assigned `__workspaceFadeCleanupTimer` without
  clearing the earlier handle. The first timer was unreachable:
  `cancelWorkspaceFadeForMainOnly` left it pending, and after a new switch it ended
  suppression early (and cleared the newer timer's handle). The frame handle is
  now `__workspaceFadeCleanupFrame`. A new switch, `clearWorkspaceFadeClasses` and
  the cancel all go through `cancelWorkspaceFadeCleanup`, which cancels the frame
  and the timer, and the frame callback clears any timer before it starts one.
  Covered by `scripts/mount-motion.test.mjs`.
- Do not bypass `workspace/activate`. Per-window active state, conflict policy,
  single-window restart fallback, and SessionStore persistence live in
  `WorkspaceStore`. A caller that knows a window must pass its id (through
  `activateWorkspaceInWindow`): `activate(id)` without one moves only the global
  fallback, so the `workspace-N` commands once left the sidebar on the old
  workspace while the selected native tab followed the new one, and did not focus
  the window that owned the target.
- Do not mutate `useWorkspacesStore` directly from React components. Dispatch a
  protocol action and let tools broadcast deltas.
- Do not persist sidebar selection in tools or shell stores. It is transient UI
  state for the currently rendered tab list, and hidden workspace selections
  would make batch context-menu actions unsafe.
- Do not reorder folders with `BENTO_TAB_MOVE`, `browser.tabs.move`, or
  Firefox tab-strip APIs. Folder order is storage-backed metadata and only moves
  through `tabFolder/reorder`.
- Do not implement sidebar pin/folder drag by mutating shell stores directly.
  Drops must dispatch `tab/setPinned` or `tabs/setFolder` so Firefox pinned state
  and `bento.folderId` session persistence remain authoritative.
- Do not rely on Firefox to report a pending pinned tab as discarded, and do not
  drop `attachRestoredPinnedTabUnload` from the mount script. Firefox restores a
  pinned tab with a real browser (`createLazyBrowser` excludes `tabData.pinned`),
  so with `browser.sessionstore.restore_pinned_tabs_on_demand` on it is pending but
  `tabs.Tab.discarded` (`!linkedPanel`) is false, and the sidebar draws it as
  loaded until clicked.
- Do not detect a pending pinned tab through the WebExtension API, and do not
  unload it from bento-tools. A pending tab reports its real address once the
  history restore has run (SessionStore sets the saved URI before any load), so a
  test for `url === 'about:blank'` matched nothing, and bento-tools can only act
  after the shell is connected. Only the `pending` attribute tells a pending tab
  from a loaded one, and only chrome reads it.
- Do not discard a pinned tab before its `SSTabRestoring`, on `SSWindowRestored`
  for example. The history restore is still running then: when the
  `restoreDocShellState` promise resolves, `onResolve` runs `#listenForNavigations`
  on the browser, and on the now lazy browser that touches the default getter that
  re-inserts it (`#insertBrowser` from the lazy getter from `#listenForNavigations`
  from `onResolve` in `#restoreHistory`). The first version unloaded inside the
  `SSWindowRestored` dispatch; every `discardBrowser` returned true and
  `linkedPanel` went away, but within 5 seconds every one of those browsers was
  back, loaded, and no row stayed dimmed. Check `linkedPanel` 20 seconds after
  launch, not right after the discard. Keep the one task after the event too: a
  load that starts inside the dispatch (a lazy browser's `reload` listens for the
  same event) clears `pending`, and the re-check relies on that. Do not send the
  unload to bento-tools as a message: it could act only after the shell connected.
  The price is that the first `tabs.query` can report a tab as loaded; the discard
  then arrives as a `tabs.onUpdated` change.
- Do not unload a pinned tab on the strength of `pinned && pending` alone. Keep the
  `pinnedRestoreOnDemand` gate: with `browser.sessionstore.restore_on_demand` or
  `restore_pinned_tabs_on_demand` false the queue loads pinned tabs in turn, and
  after the restore the ones it has not reached are pending too; unloading one
  removes it from the queue, so a user who turned the pref off would find their
  pinned tabs never loading at launch. Keep the selected, `soundplaying` and
  `sharing` checks: `discardBrowser` without force refuses a selected tab but not
  an audible or sharing one.
- Do not leave a pending pinned tab that the window renders as a panel to
  `materializePanelTab` and the unload alone. A pinned tab has a real browser, so
  once SessionStore has set its saved address the reconciler sees a real address and
  no need to insert the browser, `materializePanelTab` does not reload it, and the
  unload skips it because it is rendered: the panel stays blank until something else
  loads it. Most likely in a window opened while the shell is running. The
  `SSTabRestoring` handler loads such a panel with `linkedBrowser.reload()`
  (`shouldLoadRestoredPinnedPanel`), after `onResolve` has registered the listener
  that turns the reload into the content restore, regardless of the restore-on-demand
  prefs. Keep it in that handler: a reload before `onResolve` is not intercepted
  (`#listenForNavigations` does not exist yet). Test it with a panel pinned in a
  workspace, then a reopened closed window or a second window: the panel must show
  its page without a click.
- Do not wake a pending pinned tab to read its metadata. `tabs.get`, `tabs.query`
  and `sessions.getTabValue` leave it pending; `tabs.reload`, `tabs.update` with
  `active: true` or `url`, `tabs.create` with its address, and
  `gBrowser.insertBrowser` load it and undo
  `browser.sessionstore.restore_pinned_tabs_on_demand`. Startup paths that
  select a tab load it, pinned or not, and static reading finds two that can
  select a pinned tab (not run in Bento): the boot fallback in `background.ts` and
  `handleWorkspaceActivation` select `wsTabs[0]` (the registry sorts by index, so
  a pinned tab comes first) when no tab of the workspace is active, which at
  startup means Firefox's selected tab is outside the workspace (a selected panel
  of it does not count as outside). The third path,
  `restoreParkedTabsForWorkspace` selecting the first parked entry that a live tab
  already showed, no longer runs for a workspace Firefox restored tabs for (see
  "Restart keeps what Firefox restored"); it still runs for a workspace shown
  later, whose tabs are loaded or discarded and report their address. If a pinned
  tab loads at launch without having been the selected tab, check those first;
  the unload skips the selected tab, so it cannot unload a tab those paths
  selected.
- Do not replay parked tabs, or create, move or select any tab, at startup for a
  workspace Firefox restored tabs for, and do not decide it from `Tab.url`.
  A restored tab with a real browser (the selected tab, every pinned tab) reads
  `about:blank` until SessionStore has set its saved address, and the replay ran
  before the restored tabs were hydrated, so an address match found none of them
  and `tabs.create` opened a second copy: the symptom was a duplicate tab where a
  moved tab used to be, a restored order that looked reverted, and the workspace's
  first tab selected instead of the one selected at quit. Every Cmd+Q
  parks every workspace of every closing window, so the lists always exist after a
  restart and must be dropped (`discardParkedTabsOfRestoredWorkspaces`), keyed by
  windows that came back from the session, before the boot backfill gives unassigned
  tabs a workspace. Do not count a tab of a window that did not come back from the
  session: a fresh start's window already holds a blank tab that can carry the
  active workspace, and counting it would drop the list of a workspace whose
  window was closed and not restored. Drop only on a real browser start
  (`browserStarted()`, the `runtime.onStartup` signal). After a tools reload a
  surviving window that received handed-over tabs counts as restored, and the drop
  deleted the list holding the tab the closed window could not move. A crash that
  restores only some windows is the one case this still gets wrong.
- Do not let an activation act after its window moved on. Activations held during
  boot resume together, and the handler awaits tab moves, parked-tab restores and
  tab reads before it creates or selects tabs; an old one (A) used to select an A
  tab after the window had switched to B. Keep `isCurrent()` after the hold and
  after each such await, and keep the `stillCurrent` guard before the selections
  in `restoreParkedEntries` and `activateNonPanelTab`. Take the window's generation
  (`activationGenerations.begin`) as the handler's first statement, before the
  `await startupRestored`, and keep it in `isCurrent()` next to the workspace
  check: with the workspace alone a window that went A, B, A resumed both A
  handlers, and an empty A got two blank tabs.
- Do not let a superseded parked-tab restore open the rest of its list. It took
  the whole list before awaiting, so after restoring A in window 1, switching
  window 1 to B and claiming A in window 2, it went on creating A's remaining
  tabs in window 1, where the new owner's stray-tab move had already run. It now
  stops at the next entry, returns the entries it did not start to the parked
  list, and hands the tab whose create was in flight to the owning window. Do not
  drop the hand-over or return the entries elsewhere than the parked list: the
  tab is the only one the owner's move cannot see, and the entries are the only
  copy of those tabs.
- Do not run the workspace activation handler during boot before the restore has
  finished. `restoreFromSession` activates a restored window's workspace before
  `hydrateWorkspaceIds`, so an activation that runs at once sees restored tabs
  without a workspace: it reads the workspace as empty or finds no selected tab in
  it, and its panel restore runs before the session markers are read. Activations
  wait on `startupRestored` until `bootReady` has hydrated the tabs, dropped the
  parked lists and restored the panels; keep the release after the global
  workspace's panel restore.
- Do not keep a duplicate row's trailing marks visible beside the hover actions on a row that
  is not the active one. They did (2026-12-07), sliding 44px left as the row reserved the
  buttons' width on hover, so a click aimed at a mark's resting place landed on Convert to
  panel and turned the tab into a panel. On such rows the whole trailing column gives way with
  `display: none`, so nothing moves under the pointer and no hidden part takes a click meant
  for an action. Only the active row, whose Close is always shown and never moves, keeps its
  marks. Do not give `.bento-tab-row__actions` pointer events of its own: its padding inset
  reaches over the active row's marks, so only the buttons inside take the pointer.
- Do not make the trailing marks clickable on any row. They were buttons on the active row
  that went to the other copy (2026-12-07), while on other rows Convert to panel appears where
  a mark was drawn, so a click learned on the active row turned a tab into a panel elsewhere.
  They are a labelled group with no handler; Also open in and the duplicates view go to a
  copy.
- Do not close a duplicate that undo cannot recreate (`file:` and other non-web pages) in the
  same `tabs.remove` call as web copies, nor more than 25 of them in one close. The first
  version closed 35 `file:` copies in one call: Firefox kept the newest 25 entries, `tabs.create`
  refused the other ten, and Undo dropped them while the notice said 35 (2026-12-07). Close web
  copies first and the others last, in separate awaited calls, and cap the others at
  `NON_WEB_CLOSE_LIMIT`. The view's button counts with the same `withinUndoLimit`
  (`closeTally`); it read "Close 35 duplicates" while tools closed 25 (2026-12-07).
- Do not restore closed-tab entries in the order `sessions.getRecentlyClosed` lists them.
  SessionStore inserts a closed tab after the entries with an equal `closedAt`
  (`#saveClosedTabData`), so tabs closed in the same millisecond are listed oldest first, and
  restoring them in that order put a copy one place to the right of where it was (seen
  2026-12-07: a charlie copy after delta, a foxtrot copy after golf). Sort by `sessionId`
  (`closedId`, raised as each closed tab is saved) instead.
- Do not trust a restored duplicate to stay unloaded: Firefox selects, and so loads, each tab
  `sessions.restore` brings back. Unload the ones that were unloaded once the selection is
  final, never the selected one.
- Do not trust the review at removal time, and do not bind closed tabs to closed-tab entries by
  URL or close order. Tools decides each `tabs.remove` call, retries included, in the same
  synchronous step as the call, and binds through the `bento.duplicateClose` session value:
  copies share a URL, and Firefox defers prompted tabs and the selected tab, so close order
  differs from request order. A check made before an await (restoring a refused copy, a retry
  delay, a prompt) says nothing about the tab at removal.
- Do not count a tab as removed because it is gone after a failed `tabs.remove`: something
  else closed it. Count only tabs a resolved call removed.
- Do not restore a closed-tab entry to find out whose it is. The binding is unreadable until
  the tab is live, and an unrelated entry restored and closed again changes the user's
  closed-tab history. Attribute entries at close time, or recreate.
- Do not run two duplicate closes or undos of one window at once: they share the window's
  record and the tabs' bindings. The window's queue runs them in turn.
- Do not offer Undo before tools answers: the notice waits for `tabs/duplicatesClosed`, and
  tools sends it only once the record is stored.
- Do not count copies with the review's grouping on every tab change in a row. Rows read
  `useTabDuplicateCopies`, which looks up one cached index per tabs and panels state; the
  close count is a number selector, so neither re-renders unless its value changes.
- Do not treat a stale `bento.folderId` as authoritative in the renderer. If
  the folder metadata is absent from the current workspace, render the tab as a
  regular tab.
- Do not split workspace moves and folder clearing into separate tab deltas.
  Cross-workspace moves must clear folder membership atomically with the
  workspace change.
- Do not move folder member tabs with the default `tab/assignWorkspace` path.
  Folder moves must preserve `bento.folderId` while changing workspace id, then
  move the folder metadata to the target workspace.
- Do not handle folder context-menu actions after the chrome handler's
  `hasTabId` guard; folder menus have no tab id by design.
- Do not rely on the inline rename component alone for focus after native
  context-menu commands. Chrome can keep focus outside the sidebar frame, which
  leaves only a visual outline on the folder row and prevents immediate typing.
  Keep the chrome bridge's `content.focus()` handoff for `ui/*` actions and the
  shell-side retry/select logic together.
- Do not give the expanded tab list scroller a stable scrollbar gutter
  (`scrollbar-gutter: stable` on `.bento-tab-list-pane__scroller`). It reserved the scrollbar's
  width (11 px with the thin classic scrollbar) even with nothing to scroll, so the tab rows
  and the active row ended 11 px short of the workspace switcher, the address bar and the
  New/Search row on their right edge (rows 281, the rest 292 in a 300 px sidebar). The
  scroller uses `scrollbar-gutter: auto` with `scrollbar-width: thin`: rows run the full width
  and narrow by the scrollbar only when the list really overflows, in one step with no
  intermediate widths (measured: 19 rows fit, the 20th made `scrollHeight` pass `clientHeight`
  and the rows went from 292 to 281, left edge unchanged at 7). Nothing depends on the old
  gutter: the row hover fill is the row's own box, the
  rail layout measures box widths for the active fill's tail instead of reading constants,
  and the collapsed rail already used `scrollbar-gutter: auto` with its own scrollbar. The New
  and Search row, the address bar and the switcher stay full width when the list overflows, so
  they then extend past the rows by the scrollbar width. Found 2026-10-25.
