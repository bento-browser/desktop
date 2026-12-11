#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readRepoFile(relativePath) {
  const fullPath = path.join(repoRoot, relativePath);
  try {
    return fs.readFileSync(fullPath, 'utf8');
  } catch (err) {
    throw new Error(`could not read ${relativePath}: ${err.message}`);
  }
}

const chromeMountPath = 'src/browser/base/content/bento-shell-mount.js';
const chromeMountCssPath = 'src/browser/base/content/bento-shell-mount.css';
const chromeTokensPath = 'src/browser/base/content/bento-chrome-tokens.css';
const chromeThemePath = 'src/browser/base/content/bento-chrome-theme.css';
const chromeMount = readRepoFile(chromeMountPath);
const chromeMountCss = readRepoFile(chromeMountCssPath);
const chromeTokens = readRepoFile(chromeTokensPath);
const chromeTheme = readRepoFile(chromeThemePath);

const normalPanelShadow = /--bento-panel-frame-shadow:\s*var\(--muxui-reference-effect-shadow-l\);/;
// The hairline is drawn above the remote page by each frame's ::after overlay, not by the frame's own box-shadow.
const splitOverlayHairline =
  /#tabbrowser-tabpanels\.bento-split-active\s*>\s*\[data-bento-main-panel\]::after,\s*#tabbrowser-tabpanels\.bento-split-active\s*>\s*\[data-bento-panel-tab-id\]::after\s*\{[^}]*box-shadow:\s*var\(--bento-panel-frame-outline-shadow\);/s;
const noPanelOverlayHairline =
  /#bento-strip-container\.bento-no-side-panels\s*>\s*#bento-side-panel-host\s*>\s*\[data-bento-main-panel\]::after\s*\{[^}]*box-shadow:\s*var\(--bento-panel-frame-outline-shadow\);/s;
// '<outline>, none' is an invalid box-shadow list, so the chooser (which has no remote page and
// keeps its own hairline) needs an outline-only rule once --bento-panel-frame-shadow is none.
const chooserShadowsDisabledHairline =
  /#bento-strip-container\.bento-panel-shadows-disabled\s*>\s*#bento-side-panel-host\s*>\s*\.bento-layout-chooser\s*\{[^}]*box-shadow:\s*var\(--bento-panel-frame-outline-shadow\);/s;
const frameRingOnPageFrame =
  /(?:\.browserSidebarContainer|\[data-bento-main-panel\]|\[data-bento-panel-tab-id\])\s*\{[^}]*box-shadow:\s*var\(--bento-panel-frame-outline-shadow\)[^}]*\}/s;
const globalLiveResizeShadowOverride =
  /:root\[(?:bento-window-resizing|bento-sidebar-resizing|bento-panel-resizing)='true'\][^{]*\{[^}]*--bento-panel-frame-shadow:\s*var\(--bento-panel-frame-outline-shadow\);/s;
const noPanelFrameFullShadow =
  /#bento-strip-container\.bento-no-side-panels[^,{]*>\s*#tabbrowser-tabpanels\s*>\s*\.browserSidebarContainer\s*\{[^}]*box-shadow:\s*var\(--bento-panel-frame-shadow\);/s;
const noPanelLiveResizeOutlineShadow =
  /:root\[bento-window-resizing='true'\]\s+#bento-strip-container\.bento-no-side-panels[^,{]*>\s*#tabbrowser-tabpanels\s*>\s*\.browserSidebarContainer\s*,\s*:root\[bento-sidebar-resizing='true'\]\s+#bento-strip-container\.bento-no-side-panels[^,{]*>\s*#tabbrowser-tabpanels\s*>\s*\.browserSidebarContainer\s*\{[^}]*box-shadow:\s*var\(--bento-panel-frame-outline-shadow\);/s;
const settingsAboutLiveResizeSpecGuard =
  /function isBentoSettingsAboutSpec\([^)]*\)\s*\{[\s\S]*about:preferences[\s\S]*about:settings[\s\S]*\}/;
const settingsAboutLiveResizeFreeze =
  /function freezeSettingsAboutBrowsersForLiveResize\(\)\s*\{[\s\S]*?for \(const browserEl of window\.gBrowser\?\.browsers \|\| \[\]\)[\s\S]*preserveLayers\?\.\(true\)[\s\S]*docShellIsActive\s*=\s*false;/;
const settingsAboutViewportGeometryFreeze =
  /function freezeSettingsAboutBrowserGeometry\([^)]*\)\s*\{[\s\S]*getBoundingClientRect\(\)[\s\S]*\['width', 'min-width', 'max-width'\][\s\S]*\['height', 'min-height', 'max-height'\][\s\S]*setProperty\('contain', 'strict', 'important'\)[\s\S]*bento-settings-about-live-resize-frozen/;
const settingsAboutLiveResizeRestore =
  /function restoreSettingsAboutBrowsersAfterLiveResize\(\)\s*\{[\s\S]*docShellIsActive\s*=[\s\S]*true;/;
const settingsAboutViewportGeometryRestore =
  /function restoreSettingsAboutBrowserGeometry\([^)]*\)\s*\{[\s\S]*removeAttribute\('bento-settings-about-live-resize-frozen'\)[\s\S]*style\.removeProperty\(property\)/;
const settingsAboutAllTabsFreeze =
  /function beginBentoSettingsAboutLiveResize\(\)\s*\{\s*freezeSettingsAboutBrowsersForLiveResize\(\)/;
const settingsAboutPanelResizeLifecycle =
  /function beginBentoPanelResize\(\)\s*\{\s*beginBentoSettingsAboutLiveResize\(\)[\s\S]*function endBentoPanelResize\(\)[\s\S]*endBentoSettingsAboutLiveResize\(\)/;
const settingsAboutSidebarResizeLifecycle =
  /function attachSidebarSplitterFeedback\(\)[\s\S]*beginBentoSettingsAboutLiveResize\(\)[\s\S]*endBentoSettingsAboutLiveResize\(\)/;
const settingsAboutWindowResizeLifecycle =
  /function attachWindowResizePerfMode\(\)[\s\S]*beginBentoSettingsAboutLiveResize\(\)[\s\S]*endBentoSettingsAboutLiveResize\(\)/;
// Whole-pixel frame origins (docs/technical/chrome-panel-rendering.md, "Main frame origin").
const noPanelFrameWholePixelMargins =
  /#bento-strip-container\.bento-no-side-panels\s*>\s*#bento-side-panel-host\s*>\s*\[data-bento-main-panel\]\s*\{[^}]*margin-block-start:\s*round\([^;]*,\s*1px\);[^}]*margin-block-end:\s*round\([^;]*,\s*1px\);[^}]*margin-inline:\s*round\([^;]*,\s*1px\);/s;
const wholePixelRailWidth =
  /#bento-shell-host\s*\{\s*--bento-rail-width:\s*round\(var\(--bento-tab-strip-width-collapsed\),\s*1px\);/;
const wholePixelRailProbe = /width:round\(var\(--bento-tab-strip-width-collapsed\), 1px\)/;
const generatedShadowToken = /--muxui-reference-effect-shadow-l:\s*[^;]+;/;
const nativeSidebarLauncherSuppression =
  /:root\[bento-sidebar-addressbar='true'\]\s+:is\(\s*#sidebar-container,\s*#sidebar-launcher-splitter,\s*#sidebar-button,\s*#wrapper-sidebar-button\s*\)\s*\{[^}]*display:\s*none\s*!important;[^}]*visibility:\s*collapse\s*!important;/s;

const failures = [];

if (!normalPanelShadow.test(chromeMountCss)) {
  failures.push(
    `${chromeMountCssPath} must define the panel frame shadow as ` + '`var(--muxui-reference-effect-shadow-l)` only.',
  );
}

if (!splitOverlayHairline.test(chromeMountCss) || !noPanelOverlayHairline.test(chromeMountCss)) {
  failures.push(
    `${chromeMountCssPath} must draw the frame hairline on the panel and no-panels ::after overlays so the remote page cannot overpaint it.`,
  );
}

if (!chooserShadowsDisabledHairline.test(chromeMountCss)) {
  failures.push(
    `${chromeMountCssPath} must give the subdivision chooser an outline-only box-shadow when panel shadows are disabled; '<outline>, none' is invalid and drops its hairline.`,
  );
}

if (frameRingOnPageFrame.test(chromeMountCss)) {
  failures.push(
    `${chromeMountCssPath} must not draw --bento-panel-frame-outline-shadow on a frame that holds a remote page; the page's rounded clip overpaints it at the arcs.`,
  );
}

if (globalLiveResizeShadowOverride.test(chromeMountCss)) {
  failures.push(
    `${chromeMountCssPath} must not override --bento-panel-frame-shadow during live resize; panel elevation stays enabled for the full gesture.`,
  );
}

if (
  !noPanelFrameFullShadow.test(chromeMountCss) ||
  noPanelLiveResizeOutlineShadow.test(chromeMountCss)
) {
  failures.push(
    `${chromeMountCssPath} must keep the full no-side-panels browserSidebarContainer shadow during live window/sidebar resize without an outline-only override.`,
  );
}

if (
  !settingsAboutLiveResizeSpecGuard.test(chromeMount) ||
  !settingsAboutLiveResizeFreeze.test(chromeMount) ||
  !settingsAboutViewportGeometryFreeze.test(chromeMount) ||
  !settingsAboutLiveResizeRestore.test(chromeMount) ||
  !settingsAboutViewportGeometryRestore.test(chromeMount) ||
  !settingsAboutAllTabsFreeze.test(chromeMount) ||
  !settingsAboutPanelResizeLifecycle.test(chromeMount) ||
  !settingsAboutSidebarResizeLifecycle.test(chromeMount) ||
  !settingsAboutWindowResizeLifecycle.test(chromeMount)
) {
  failures.push(
    `${chromeMountPath} must keep panel, sidebar, and window resize smooth when about:preferences/about:settings is open in any tab by freezing every settings browser's viewport geometry and docshell during live resize, then restoring both when all resize gestures settle.`,
  );
}

if (!noPanelFrameWholePixelMargins.test(chromeMountCss)) {
  failures.push(
    `${chromeMountCssPath} must round the no-side-panels main frame margins to whole pixels; a fractional origin lets the remote page overpaint the stroke on the rounded corners.`,
  );
}

if (!wholePixelRailWidth.test(chromeMountCss) || !wholePixelRailProbe.test(chromeMount)) {
  failures.push(
    `${chromeMountCssPath} and sidebarRailWidth in ${chromeMountPath} must both measure the collapsed rail as round(var(--bento-tab-strip-width-collapsed), 1px).`,
  );
}

if (!generatedShadowToken.test(chromeTokens)) {
  failures.push(
    `${chromeTokensPath} is missing --muxui-reference-effect-shadow-l; run pnpm run import to regenerate chrome tokens.`,
  );
}

if (!nativeSidebarLauncherSuppression.test(chromeTheme)) {
  failures.push(
    `${chromeThemePath} must hide Firefox's native sidebar launcher, launcher splitter, and generic toolbar toggle while Bento owns the sidebar.`,
  );
}

if (failures.length > 0) {
  console.error('Chrome resize guard failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('Chrome resize guard passed.');
