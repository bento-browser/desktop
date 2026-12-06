# Bento build tooling

Bento owns the build driver around Mozilla's `mach` entry point. The canonical
configuration is [`bento.json`](../bento.json); it records the Firefox product,
version and source digest, Bento branding, build mode, locales, license policy,
and update channel. Bento's tooling does not generate or ship a second browser
identity.

[`scripts/bento-build.mjs`](../scripts/bento-build.mjs) provides the lifecycle
commands exposed through [`scripts/bento-env.sh`](../scripts/bento-env.sh):

- `download` downloads and verifies the configured Firefox source archive;
- `update` obtains the current Mozilla version, replaces the protected source
  checkout, and updates `bento.json` and `config/firefox-versions.json`;
- `bootstrap` invokes Firefox's Mozilla build dependency bootstrap;
- `build` and `build --ui` write the platform mozconfig (rewriting `engine/mozconfig`
  and the version files only when their content changes) and invoke `mach build`
  or `mach build faster`;
- `package` invokes the Firefox package and multi-locale package steps and
  writes `dist/bento-artifacts.json`. When the updater is on for the build
  (`updates.enabled` in a release build) it also creates a MAR and writes browser
  and add-on update metadata; otherwise (dev and debug builds, or `updates.enabled`
  false) it writes none and removes any left in `dist/`;
- `updates-browser` and `updates-addons` regenerate update metadata from an
  existing package; they refuse to run for a build without the updater;
- `license-check` checks source-overlay headers; `verify` and `record` protect
  generated engine state;
- `native-check` verifies the full-native-build receipt and prints its exact
  executable path for default dev launch, without writing state.

The corresponding package commands are:

```sh
pnpm run download
bash scripts/bento-env.sh update
pnpm run bootstrap
pnpm run build
pnpm run build:ui
pnpm run package
pnpm run lc
pnpm run build:full
```

`pnpm run firefox:sync` is the maintained upstream-update entry point. It wraps
the update command with patch-stack validation, extension build, Bento import,
and a native build. `pnpm run build:full` runs the complete download,
bootstrap, extension build, import, build, and package sequence.

`scripts/mach-env.sh` chooses the Python that mach runs under: the binary (or
directory) in `BENTO_MACH_PYTHON` if set, else `python3.12` from `PATH` if
present, else the `python3` that `PATH` resolves (mach needs Python 3.9 or newer).

Firefox's Rust toolchain is pinned in the repository root by
[`rust-toolchain.toml`](../rust-toolchain.toml). `node scripts/check-rust-toolchain.mjs`
resolves and verifies that pin; run it before Bento bootstrap or the native
build (`scripts/build-release.sh` does). Linux and Windows release mozconfigs opt into Bento's narrow
`BENTO_RUST_LTO=thin` compatibility setting; it changes only the top-level Rust
release crate's LTO mode from Firefox's default fat LTO to standard Rust
ThinLTO, keeping embed-bitcode and release codegen-unit settings unchanged.
Since Firefox 159, `python/mozbuild/mozbuild/rust_commands.py` consumes this
setting through `CARGO_CONFIG_KEYS`; the patch keeps it inside Firefox's
existing target-library LTO eligibility gate.
macOS keeps Firefox's default fat LTO. This applies to release mode only; dev
and debug builds skip the final-crate LTO (see
[Build modes and configure flags](#build-modes-and-configure-flags)).

### Firefox 159 macOS strip tool (Apple Silicon)

Firefox 159's executable includes `LC_DYLD_ENVIRONMENT` for AuthenticationServices.
Cached LLVM 21 `llvm-strip` rejects that load command. Mozilla's Clang 22 build
includes `llvm-objcopy-macho-dyld-environment.patch`; use its strip binary while
keeping the existing compiler cache and package stripping enabled.

Firefox 160.0 still needs it: with the cached LLVM 21 tool, `pnpm run package`
stops at `llvm-strip: error: unsupported load command (cmd=0x27)`. On the
160.0 upgrade (2026-11-14) the recipe below worked with two differences: the
artifact helper ran under the default Homebrew Python 3.15.2 (the 3.14
requirement and the `rtoml` failure did not reproduce), and the saved
environment file needed only the `STRIP` line. That run used
`.bento/cache/firefox-160-llvm22`, `.bento/toolchains/firefox-160-llvm22` and
`.bento/firefox-160.env` in place of the 159 names, and the artifact was
LLVM 22.1.8.

Firefox 160.0.1 still needs it (2026-11-22, same names and artifact). That
upgrade's first `pnpm run build` ran without `STRIP`; a later `pnpm run build`
with `STRIP` exported did not reconfigure, so `autoconf.mk` kept the cached
LLVM 21 tool and `package` failed the same way. Running `pnpm run mach configure` with the env file sourced, then
`pnpm run build` and `pnpm run package`, fixed it. Source the env file before
the first build of an upgrade to avoid the extra configure.

Firefox 161.0 still needs it (2026-11-29): `browser/app/moz.build` still links
with `-dyld_env`, and the `macosx64-aarch64-clang-22` alias is still 22.1.8. The
160 toolchain and `.bento/firefox-160.env` were reused unchanged; sourcing the env
file before the first 161 build left `STRIP` set in `autoconf.mk` without a
separate configure.

This recipe starts at the root of an already imported 159.0.1 worktree with
Bento's normal native-build prerequisites installed. On this host it also requires
Homebrew Python 3.14 at `/opt/homebrew/opt/python@3.14/libexec/bin/python3`
(`brew install python@3.14` if absent), Node 24.22.2 in
`$HOME/.vite-plus/js_runtime/node/24.22.2/bin`, pnpm on `/usr/local/bin` or
`/opt/homebrew/bin`, and `zstd` on `/opt/homebrew/bin`. Check those locations
before starting; adapt the Node directory to your supported Node 24 installation.
Python 3.15 failed to build the artifact helper's `rtoml` dependency. The Python
hint must be the directory containing the supported `python3`.

Run the setup in a subshell so its clean PATH stays scoped to this worktree's
build commands. The explicit PATH excludes this host's injected Codex package
path containing `#`, which truncates Firefox Make assignments. It retains system
tools, Homebrew, Node/pnpm and Rust. All downloaded and extracted toolchain files
stay under this worktree; nothing replaces `$HOME/.mozbuild/clang`.

```sh
(
  set -eu
  test -x /opt/homebrew/opt/python@3.14/libexec/bin/python3
  test -x "$HOME/.vite-plus/js_runtime/node/24.22.2/bin/node"
  mkdir -p .bento/cache/firefox-159-llvm22 .bento/toolchains/firefox-159-llvm22
  cat > .bento/firefox-159.env <<'ENV'
# Source from this worktree root before each build or package session.
export BENTO_MACH_PYTHON=/opt/homebrew/opt/python@3.14/libexec/bin
export PATH="$HOME/.vite-plus/js_runtime/node/24.22.2/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$HOME/.cargo/bin"
export STRIP="$PWD/.bento/toolchains/firefox-159-llvm22/clang/bin/llvm-strip"
ENV
  . .bento/firefox-159.env
  "$BENTO_MACH_PYTHON/python3" --version
  node --version
  pnpm --version
  pnpm run mach artifact toolchain --from-build macosx64-aarch64-clang-22 \
    --no-unpack --cache-dir "$PWD/.bento/cache/firefox-159-llvm22" \
    --artifact-manifest "$PWD/.bento/toolchains/firefox-159-llvm22/artifact-manifest.json"
  mv engine/clang.tar.zst .bento/cache/firefox-159-llvm22/clang.tar.zst
  "$BENTO_MACH_PYTHON/python3" - <<'PYTHON'
import hashlib, json, pathlib, subprocess
root = pathlib.Path.cwd()
archive = root / ".bento/cache/firefox-159-llvm22/clang.tar.zst"
destination = root / ".bento/toolchains/firefox-159-llvm22"
manifest = json.loads((destination / "artifact-manifest.json").read_text())
assert len(manifest) == 1, manifest
url, record = next(iter(manifest.items()))
assert url.startswith("https://firefox-ci-tc.services.mozilla.com/")
with archive.open("rb") as stream:
    assert hashlib.file_digest(stream, "sha256").hexdigest() == record["sha256"]
members = subprocess.check_output(["/usr/bin/tar", "-tf", str(archive)], text=True).splitlines()
assert members and all(
    pathlib.PurePosixPath(name).parts[0] == "clang"
    and ".." not in pathlib.PurePosixPath(name).parts for name in members
), "unexpected toolchain archive paths"
subprocess.run(["/usr/bin/tar", "-xf", str(archive), "-C", str(destination)], check=True)
print("Verified and extracted", len(members), "members from", url)
PYTHON
  "$STRIP" --version
)
```

The official helper validates the download against Mozilla's task artifact digest
before writing the artifact manifest. The extra SHA-256 comparison binds the
archive extracted here to that manifest. Move the helper's archive out of
`engine/` before importing or building; the engine-state guard correctly rejects
that untracked archive. Keep the manifest with the extracted
toolchain. The setup can be repeated to reacquire it; the cache is an optimization,
not the only copy of the recipe.

In **every later terminal session**, first `cd` to the same worktree root, then
explicitly source the saved file for **both** rebuild and packaging:

```sh
(
  set -eu
  . .bento/firefox-159.env
  "$STRIP" --version                 # LLVM 22.1.8 for the tested artifact
  pnpm run build
  pnpm run package
  pnpm run artifacts:check
)
```

Do not drop `STRIP` between these commands: an ordinary build can reconfigure
and select the older cached tool again. After either command, inspect
`engine/obj-bento/config/autoconf.mk`: `STRIP` must name this worktree's LLVM 22
binary and `PKG_STRIP = 1` must remain set. Packaging's locale step can rebuild
native outputs, making the native receipt stale. If
`node scripts/bento-build.mjs native-check` reports that, run `pnpm run build`
again under the same sourced environment, then repeat the built-app runtime
checks. This is a dev build/package recipe, not a full release/signing build.

All Bento-specific import behavior belongs in this repository. The authoritative
wrapper, [scripts/import.sh](../scripts/import.sh), installs
[branding/bento](../branding/bento), packages the built-in extensions, and
applies [patches/series.json](../patches/series.json) in manifest order.

Firefox source archives are stored by version at
`.bento/cache/source/<version>/firefox-<version>.source.tar.xz` and are checked
against the SHA-256 digest in `bento.json`. The extracted source is a Git
checkout in `engine/`; the baseline is recorded in `.bento/source-state.json`
and in `refs/bento/firefox-base/<version>`. Existing engine changes are
classified before an update, and an update keeps the previous source under
`.bento/backups/` until the operation succeeds.

Extraction is checked against the archive listing. Windows builds unpack with
Git Bash's `tar`, which is Cygwin's and treats `X` and `X.exe` as one name, so
extracting `X` after `X.exe` drops the `.exe` file (the 157.0.1 archive lists
`which/baz.exe` before `which/baz`). `scripts/archive-members.mjs` extracts any
member missing from the tree once more, then fails naming what is still missing.
`scripts/bento-build.mjs` and `scripts/firefox-patch-stack.mjs` both use it.

Source overlays under `src/` are copied or linked into `engine/` by
[`scripts/import-sources.mjs`](../scripts/import-sources.mjs). Their exact
destinations, link targets, or copied-file digests are recorded in
`.bento/import-manifest.json`. This manifest lets repeated imports remove only
stale Bento-owned overlays and refuse to overwrite user changes.

## Supported commands

- `pnpm run download`: fetch and verify the Firefox source archive configured in
  `bento.json`. It never replaces an existing engine; `--replace-stale` (used by
  `pnpm run firefox:sync`) replaces one recorded at an older version than
  `bento.json` through the protected path (see
  [A stale engine](#a-stale-engine)).
- `bash scripts/bento-env.sh update`: update the protected source checkout and
  version metadata.
- `pnpm run bootstrap`: install Mozilla build dependencies through `mach`.
- `pnpm run import`: run the complete Bento import wrapper.
- `pnpm run build`: build extensions, import Bento sources, and compile Firefox.
- `pnpm run shell:sync`: build the shell and copy its `dist/` into the built app,
  with no import. The copy lands in the engine tree (see
  [Build output and `shell:sync`](#build-output-and-shellsync)).
- `pnpm run build:ui`: write the mozconfig and run `mach build faster`, the
  incremental Firefox UI build. It does not run `pnpm run import`.
- `pnpm run package`: produce platform packages and locales, plus the MAR and
  update XML when the updater is on for the build (see [Updater](#updater)). A release
  build first refuses an object directory whose shell still has the dev-only
  reload command (see [Dev-only reload command](#dev-only-reload-command)).
  Since Firefox 158, a macOS dev or debug build (developer options on) packages
  as a plain `bento-<version>.en-US.mac.tar`; release builds still make the
  `.dmg`.
- `pnpm run artifacts:check`: verify the packaged application against
  `dist/bento-artifacts.json`, and the MAR contents and update XML when the
  updater is on for the recorded build mode, plus the update host and certificate
  checks under [Updater](#updater). Without the updater it fails if a MAR or update
  metadata exists. A `.mac.tar` package is opened: it must be a readable archive
  holding `Bento.app/Contents/Resources/application.ini` whose `[App] BuildID`
  equals the staged application's.
- `pnpm run build:full`: download, bootstrap, build, and package.
- `pnpm run build:release`: run the release gate, create a host-platform
  release-mode package, sign and repackage it on macOS, and write its SBOM,
  manifest, and checksums (see
  [Release security and provenance](#release-security-and-provenance) and
  [macOS signing](#macos-signing)).
- `pnpm run test:panels -- --app <Bento.app>`: launch a built app headless on a
  temporary profile and run the panel renderer scenario through Marionette (add two
  panels, switch the main tab, close both, with pixel checks), after checking that
  the app serves the repo's mount script and stylesheet. Local only; CI builds no
  application, and it exits 2 without launching anything when the `CI` environment
  variable is non-empty. Without `--app` it uses `engine/obj-bento/dist/Bento.app`.
  Exit 1 names a stale build, which `pnpm run build` refreshes. See
  [Panel suite](technical/chrome-panel-rendering.md#panel-suite).
- `pnpm run lc`: run Bento's source-overlay license check.
- `pnpm run release:security-check:shell`: fail when a release shell still has the
  dev-only reload command (see [Dev-only reload command](#dev-only-reload-command)).
- `pnpm run brand:regen`: reinstall canonical tracked branding through the
  normal import pipeline.
- `pnpm run size:check`: report graph-aware JavaScript and direct-file size
  ceilings and fail when an entry grows past its baseline in
  `.size-baseline.json` by more than max(1%, 1 KB); missing or malformed
  built assets also fail the check. A `.size-limit.json` entry without `limit`
  (the bento-tools background) has no ceiling and is reported as `no target`,
  but the baseline ratchet still applies to it.
- `pnpm run size:baseline`: rebuild the extensions with `BENTO_RELEASE=1` (the
  mode CI builds) and refresh `.size-baseline.json`. It lowers entries that
  shrank and adds new ones, but refuses to raise an existing entry, prints
  what it refused, and exits 1. Accept intended growth by naming the entry:
  `pnpm run size:baseline -- --accept-growth <entry path>` (repeatable). Commit
  the refreshed file.

## CI jobs and caches

CI never builds the application. Bento currently targets macOS only, and
application builds (dev and release) run locally on the maintainer's Mac. There
is no manual trigger, tag-driven release workflow, or hosted native build, and
CI uploads no application artifacts. `ci.yml` runs on pushes to `main` and on
pull requests, on the free `ubuntu-24.04` runner only.

`ci.yml` jobs and what they wait for:

| Job (check name)                                                   | Needs                      | Runs                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `security-gate` (Security gate)                                    | none                       | `pnpm run security:check`, `pnpm run release:security-check`, `pnpm audit --audit-level high`. Installs no dependencies.                                                                                                                                                                                                     |
| `changes` (Detect import inputs)                                   | none                       | Decides whether `source-import` runs. On a pull request it pipes the changed paths (merge commit against its first parent) into `scripts/import-inputs.mjs`; any other event, a failed job, diff or script, or an unexpected answer means run. Installs no dependencies (the script runs on the runner's preinstalled Node). |
| `static-checks` (JSON, shell, prefs sanity)                        | none                       | ShellCheck on `scripts/*.sh`, syntax, lint, generated-file and test suites outside the extensions (including `scripts/release-security.test.mjs` and `scripts/import-inputs.test.mjs`), the competitor-reference boundary, the build driver config check, and `pnpm run lc`.                                                 |
| `extensions-checks` (Extensions — typecheck, lint, test)           | none                       | Typecheck, lint, `pnpm run lint:tokens`, `pnpm run lint:motion`, Vitest. The two typecheck steps are CI's only type gate, because `ext:bundle` skips `tsc`.                                                                                                                                                                     |
| `extensions-build` (Extensions — bundle, release gate, size-limit) | none                       | `BENTO_RELEASE=1 pnpm run ext:bundle` (`ext:build` without the `tsc` gate), `pnpm run release:security-check:shell`, `pnpm run size:check`, `pnpm run check:product-identity:built` (the forbidden-identity scan the import check also runs on the installed add-ons).                                                       |
| `source-import` (Source import (linux-x64))                        | `security-gate`, `changes` | Skipped when `changes` says `false`. Pristine Firefox source, `ext:bundle` (started in the background during the cache restore), `import` twice with a snapshot comparison, `check-import-output`, `pnpm run release:security-check:shell`. Stops there: no bootstrap, build, or package.                                    |

The check name of `source-import` keeps the label it had as a platform matrix
entry, so a required-status-check rule on it still matches. The first five jobs
start together. `source-import` waits only for `security-gate` and `changes`,
not for the static or extension checks, so a tree that fails them can still
download Firefox source (minutes are free on this public repo, and the run takes
as long as its slowest job). It has a 20-minute bound.

A pull request skips `source-import` when every changed file is under `docs/`, a
root markdown file, `.agents/`, `scripts/*.test.mjs`, `extensions/bento-shell/src/`
or `extensions/bento-tools/src/` (outside an experiments directory), the size
baseline JSON files, or the CodeQL config.
`scripts/import-inputs.mjs` holds the rule and `scripts/import-inputs.test.mjs`
pins it. Every push to `main` runs the job and seeds the engine cache. A path the
rule does not recognise runs the job, and so does an empty `changes` output. A
skipped job reports as skipped, which GitHub counts as passing for a required
check.

`source-import` starts `ext:bundle` in the background (`setsid`, so it outlives
its step) before the cache restore and collects its status and log in a later
step, so the extension bundle costs no wall-clock time beside the restore.

Typical durations on a pull request (`ubuntu-24.04`, November 2026, measured on
PR #126): the five phase-1 jobs take 7 s (`changes`), 11 s (`security-gate`),
28 s (`extensions-build`), 50 s (`extensions-checks`) and 59 s (`static-checks`),
so a CI run that skips `source-import` ends in about a minute. `source-import`
starts about 15 s in and takes about 95 s on an engine cache hit: 55 s to restore
the 2.1 GB cache and verify the checkout, 8 s for the first import, 12 s for the
repeated import and its two snapshots, and 2 s for `check-import-output`, so a
run that includes it ends in just under two minutes. CodeQL
(`.github/workflows/codeql.yml`) runs beside CI as its own workflow on every
pull request except docs-only ones and takes about two minutes, so the wait a
pull request author sees on a code change is CodeQL's, not CI's. A pull request
that changes only `docs/` or root Markdown files skips both the import and the
scan and is done in about a minute; Markdown elsewhere skips the scan only. A
cache miss (a Firefox bump, cache eviction, or the first push to `main` after
the key changes; the scheduled restore makes eviction unlikely) adds about six
minutes: downloading and committing the source takes about three minutes and
packing its objects before the save another three. Compare new runs with these
figures before accepting a workflow change that slows them.

Each job that needs dependencies installs its own, because each job is a separate
machine; the security gate, the change detector, and the scheduled engine cache
run on the runner's own tools and install none. The setup action restores no pnpm
store, so a frozen install downloads from the registry. Node comes from the `engines.node` range in `package.json` (`>=24.19.0 <25`),
which matches the Node 24.x already in the runner tool cache. The exact `.nvmrc`
pin is never cached on the runner, so reading it would download Node in every
job.

One hosted cache remains. Its definition lives in `.github/actions/engine-source`:

| Cache          | Key                                                                     | Restore keys | Saved                                                                                                        |
| -------------- | ----------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| Firefox source | `bento-engine-source-v4-<OS>-<firefox.version>-<firefox.source.sha256>` | none         | Right after `pnpm run download` on a miss, once `git repack -a -d` has packed the objects; never overwritten |

- **Source.** The cache holds `engine/` (without `obj-*`) and
  `.bento/source-state.json` exactly as `pnpm run download` leaves them, before
  any import. `import` resets the patched files and copies every overlay, so
  edits to the UI, patches, scripts, prefs, or branding never invalidate it. A
  Firefox bump or a new source digest does. Imported state (`import-manifest.json`,
  `engine-state.json`) is not cached. The download's commit leaves one loose git
  object per file, so a miss runs `git repack -a -d` before the save; the v3
  caches held about 500K loose objects, which every restore extracted as small
  files. The action also sets `core.checkStat minimal` in global git config
  for the whole job: tar keeps mtime and size but not ctime and inode, so by
  default the first `git status` after a restore would re-verify every restored
  file. It sets `gc.auto 0` and `maintenance.auto false` so no detached gc runs
  while the cache is saved, and the git identity the download's commit needs, so
  every job that uses the action gets the same checkout settings.
- **Scope.** GitHub lets a run read caches from its own ref and the default
  branch. Pushes to `main` seed the source cache for every pull request, and a
  push to `main` always runs `source-import`. GitHub removes a cache entry that
  no run has restored for seven days, so `.github/workflows/engine-cache.yml`
  restores the `main` entry on Monday and Thursday (03:23 UTC), so it is not
  evicted as unused while that schedule runs. After an eviction or a Firefox
  bump the same run downloads, packs, and saves the source again. It runs
  nothing else: no import, bootstrap, or build. GitHub disables a public
  repository's scheduled workflows after 60 days without activity; a later push
  to `main` re-seeds the cache but does not re-enable the schedule, which is
  done from the Actions tab. The job summary of `source-import` and of that
  workflow lists whether the cache hit; a run that finds nothing, including the
  re-seeding run, shows `miss`.

Local builds are the only application builds. The cross-platform tooling stays
in the repository for when other platforms return: `scripts/bento-build.mjs`,
`scripts/build-release.sh`, the release security checks, the SBOM and release
metadata generators, and the packaging scripts. A hosted build would need a new
workflow; the removed `release.yml`, `native-cache-keys` and
`select-windows-toolchain` actions, and their object and toolchain cache design,
remain in the git history.

## Build modes and configure flags

`build.mode` in `bento.json` selects the compiler policy, and `BENTO_BUILD_MODE`
or `BENTO_RELEASE=1` override it; `scripts/build-mode.mjs` is the one resolver (see
[Dev-only reload command](#dev-only-reload-command) for the precedence).
`configs/common/mozconfig` and the platform fragments hold only
options that do not depend on the mode; `bento-build.mjs` appends the mode's
options when it writes `engine/mozconfig`:

| Mode            | Options appended                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `dev` (default) | `--disable-debug --disable-release`, and on macOS `--enable-macos-target=11.0`                   |
| `debug`         | `--enable-debug --disable-optimize --disable-release`, and on macOS `--enable-macos-target=11.0` |
| `release`       | `--disable-debug --enable-optimize --enable-rust-simd --enable-release`                          |

Every mode also gets the branding, the `bento` update channel, the update host, and
the `MOZ_OBJDIR` line described under [Object directory](#object-directory). Dev and
debug always get `--disable-updater`; release gets it while `updates.enabled` is
false (see [Updater](#updater)).

`--disable-release` turns on Firefox's developer options. Compared with
`--enable-release` that skips the final-crate Rust LTO link (a serial tail that
was 56% of one cold build the audit measured on an 18-core host), allows incremental Rust
builds, and drops release-only compiler settings such as per-function sections.
Firefox's macOS deployment target default also falls from 11.0 to 10.15 under
developer options, so dev and debug pin `--enable-macos-target=11.0`, the value
release builds use. The trade-off is accepted: dev and debug binaries do not
exercise release codegen (no fat or thin LTO, different identical-code folding).
Release behavior is checked by release mode, which `scripts/build-release.sh`
always selects and `BENTO_BUILD_MODE=release` selects for a local build.

All modes share `engine/obj-bento`, so switching modes there makes mach re-run
configure and recompile whatever the changed options affect; expect a rebuild
close to a full one, and `BENTO_OBJDIR=obj-<name>` to keep a second tree if you
alternate. The first build after pulling this split also reconfigures, because
the generated mozconfig changed (`--disable-release`, `--disable-updater`).

## Updater

The updater is compiled in only when two things hold: `bento.json` `updates.enabled`
is `true` and the build mode is `release`. Dev and debug builds always get
`--disable-updater`, so the daily build cannot update itself or be offered an
update into `engine/obj-bento`. `updates.enabled` is `false` today, so no build
has an updater yet.

`effectiveUpdaterState(config, mode)` in
[`scripts/update-readiness.mjs`](../scripts/update-readiness.mjs) is the single
answer. The mozconfig writer, `package`, `updates-browser`, `updates-addons`, the
`updates` record in `dist/bento-artifacts.json` and `pnpm run artifacts:check` all
call it, so they cannot disagree. The mode comes from `scripts/build-mode.mjs`
(see [Dev-only reload command](#dev-only-reload-command)).

| Mode            | `updates.enabled: false` | `updates.enabled: true` |
| --------------- | ------------------------ | ----------------------- |
| `dev`, `debug`  | updater out              | updater out             |
| `release`       | updater out              | updater in              |

### A build without the updater

- The generated `engine/mozconfig` contains `--disable-updater`.
- `package` writes no MAR, update XML, or add-on update XML, deletes any
  `dist/output.mar` and `dist/update/` an earlier package left, and records
  `"updates": { "enabled": false, "mode": "<mode>" }` in `dist/bento-artifacts.json`.
  It records the updater state the build was configured with, and refuses to package
  when that disagrees with the state its mode requires (run `pnpm run build`), so an
  object directory configured with a different updater setting is never described
  by the wrong metadata. Two sources are read: the last `--enable-updater` or
  `--disable-updater` (or `--with` and `--without`) in `engine/mozconfig`, because
  configure keeps the last occurrence of an option and a first-match scan would miss
  a later flag, and `MOZ_UPDATER` in the object directory's `config.status.json`,
  which is what configure actually built and cannot be disguised by how a mozconfig
  spells a flag. It also refuses a `config.status.json` whose `MOZ_UPDATE_CHANNEL` is
  not `updates.channel` (configure lowercases it).
- `updates-browser` and `updates-addons` fail with a message naming the mode and
  the switch.
- `pnpm run artifacts:check` expects the primary packages and a matching
  `bento-artifacts.json`, still requires the application's `precomplete` file
  (Firefox's packager writes it whether or not the updater is built, and the
  Windows installer and uninstaller read it to remove files), checks that the
  object directory's `config.status.json` agrees with the state the recorded mode
  requires and with `updates.channel`, and fails if a MAR or update metadata exists
  in `dist/` or the manifest. The recorded mode decides, not the checking
  process's environment: `build-release.sh` packages with `BENTO_RELEASE=1` and runs
  the check without it.
- `scripts/build-release.sh` collects no MAR or update XML and fails if
  `release-out/` or `dist/` holds one.

### A build with the updater

`package` also creates the MAR, writes the browser and add-on update XML, and
records `"updates": { "enabled": true, "mode": "release" }`. `artifacts:check` then
proves the update path from the build's own bytes:

- `config.status.json` has `MOZ_APPUPDATE_HOST` equal to `updates.hostname` and
  `ACCEPTED_MAR_CHANNEL_IDS` equal to `updates.channel`;
- `[AppUpdate] URL` in the generated `<objdir>/dist/bin/application.ini` and in the
  packaged `application.ini` starts with `https://<hostname>/update/6/`, and that
  prefix appears as a literal in the shipped main binary, because the runtime URL
  comes from the application data compiled into it, not from the packaged INI;
- both committed update certificates (`primary.der` and `secondary.der`) appear as
  byte sequences inside `updater.app/Contents/MacOS/org.mozilla.updater`;
- `updater.app` carries `UpdateSettings.framework` with its
  `UpdateSettings` executable, which the updater links, so it cannot launch
  without it. The framework formats the accepted channel at runtime, so only the
  executable's presence is checked here; the wrong-channel MAR fixture in the
  isolated round trip is the functional proof;
- the MAR contents, digest, size and update XML, as before.

Fragments may not set the update host either: see the next section.

### Trust anchors and update host

Stock Firefox compiles Mozilla's `dep1.der` and `dep2.der` into the updater for any
channel it does not name, and asks `aus5.mozilla.org` because no configure code
defines `MOZ_APPUPDATE_HOST`. Two patches in the `experiments` group fix both:

- `patches/experiments/03-appupdate-host-configure.patch` adds the
  `MOZ_APPUPDATE_HOST` configure option and config key, so the value the generated
  mozconfig exports from `updates.hostname` reaches `build/moz.build` and
  `application.ini`.
- `patches/experiments/04-updater-bento-certificates.patch` adds a `bento` branch to
  `toolkit/mozapps/update/updater/moz.build`, ahead of Mozilla's channels, that
  compiles `branding/bento/update-certificates/primary.der` and `secondary.der`
  into the updater. `pnpm run import` copies that directory into
  `engine/browser/branding/bento/` with the rest of the branding.

Only the shipped `org.mozilla.updater` takes these certificates. The `updater-dep`
and `updater-xpcshell` programs that Firefox also builds (`DEP_UPDATER` and
`TEST_UPDATER`, with Mozilla's `dep1.der`, `dep2.der` and the test certificate) land
under `dist/_tests`, not in the application.

The certificates are public (RSA-4096, SHA-384, ten years) and described in
[`branding/bento/update-certificates/README.md`](../branding/bento/update-certificates/README.md).
Each MAR is signed with the primary (active) key. The updater accepts a MAR that
verifies against either certificate, so the secondary (offline backup) key can
introduce a new key if the primary is lost. The private keys never enter a
repository.

The mozconfig writer validates `updates.hostname` in every mode (a bare lowercase
hostname: no scheme, port, path or whitespace) because configure now consumes it,
and the fragments `configs/common/mozconfig`, the platform fragment and the root
`mozconfig` are appended after Bento's options. They therefore may not set the
updater, MAR signature verification, the update channel or the update host: any
active line that mentions one (`--enable-updater`, `--disable-updater`,
`--with-updater`, `--without-updater`, the same four spellings of
`unverified-updates` and of `update-channel`, a `MOZ_UPDATER`,
`MOZ_VERIFY_MAR_SIGNATURE`, `MOZ_UPDATE_CHANNEL` or `MOZ_APPUPDATE_HOST` export,
`MAR_CHANNEL_ID`, `ACCEPTED_MAR_CHANNEL_IDS`) makes the mozconfig writer fail, the
same way a `MOZ_OBJDIR` line does. Full-line and trailing `#` comments are ignored
first, so a note that names an option is fine. `updates.enabled`, `updates.channel`
and `updates.hostname` are the only switches.

### Enabling the updater

Turning `updates.enabled` on is refused, for any mode, until the structural inputs
hold. The release gate (`pnpm run release:security-check`, run by CI) checks them
whenever `updates.enabled` is `true`; the mozconfig writer, `package` and the
`updates-*` commands check them when the build's mode would compile the updater in.
The checks are in `updaterReadinessProblems` and read only committed files:

- `updates.channel` is exactly `bento`. configure lowercases the channel, and every
  other name selects Mozilla's certificates or `dep1.der`, so a name that is merely
  lowercase and Bento-like is still refused.
- `updates.hostname` is a bare lowercase hostname.
- `updateService.marSigningKeyFingerprint` and `updaterCertificateFingerprint` equal
  the lowercase SHA-256 of `primary.der`, and `backupCertificateFingerprint` equals
  that of `secondary.der`, so a fingerprint can never describe a certificate other
  than the one compiled in.
- Both patches above are listed in `patches/series.json`.

`updateService.signingNickname` (`bento-mar-a`) names the key in the signing NSS
database for the MAR signing step. `config/release-security.json` keeps
`isolatedRoundTripVerified` and `publicReleaseReady` at `false`.

### Publishing

A built release reaches users only through `publishReadinessProblems` and the public
gate. `pnpm run release:security-check:public` requires `publicReleaseReady`, an
enabled updater, and a signing identity for each platform listed in
`bento.json` `brands.bento.release.platforms` (`["macos"]` today; Linux and Windows
identities are not asked for), then `isolatedRoundTripVerified` with a recorded
`updateService.roundTrip` (`{ date, fromVersion, toVersion, buildIds: { from, to }, marSha256, host }`).
`publishReadinessProblems(security, { version, buildId, marSha256 })` also binds that
record to one exact artifact, which the publish tooling uses before any production
operation. Building does not need the round trip, because the round trip itself needs
real release builds with the updater on.

### Version policy and update client facts

Every published build has a unique, strictly higher version, and a version is never
republished. The client skips an offered update whose version is lower, or equal with
the same BuildID (`updateIsAtLeastAsOldAs` in `UpdateService.sys.mjs`), and the
updater refuses a MAR whose product version is lower, so the update service orders by
version alone.

A release build honors the `AppUpdateURL` enterprise policy, which replaces the
compiled URL (`AppUpdateURL` is read directly by `UpdateService.sys.mjs`; on macOS
the provider reads `NSUserDefaults` for the bundle id when `EnterprisePoliciesEnabled`
is set). The isolated round trip uses it to point a production-host build at a test
update host, so no test hostname is ever compiled in.

Elevated updates (installs the user cannot write to) are deferred. A stock build
assumes the privileged helper can elevate (`getCanApplyUpdates`), and Bento has no
helper of its own yet; a later patch makes that function report false on macOS when
the install is not writable, which turns into the manual-update notification.

Developer ID signing and notarization (`mach macos-sign`) and MAR signing are separate
changes. Until they land, `updates.enabled` stays `false`.

### Build trees for update work

A release build with the updater on uses its own object directory,
`BENTO_OBJDIR=obj-bento-release`, so the daily `engine/obj-bento` dev tree is not
reconfigured (switching modes in one tree makes mach reconfigure and rebuild close to
everything). `build-release.sh` refuses a non-empty `release-out/`, so move each
build's `release-out/` to a dated directory outside the repository before the next
one; the round trip needs build N preserved while N+1 is built.

The update metadata service (a Cloudflare Worker) and the script that publishes a
release behind it are documented in [OTA updates](ota-updates.md).

## Object directory

The generated mozconfig sets `mk_add_options MOZ_OBJDIR=@TOPSRCDIR@/obj-bento` in
every build mode. Firefox's default name embeds the host OS version
(`obj-aarch64-apple-darwin25.5.0`), so an OS update started a cold build in a new
directory and left two behind. `obj-bento` still matches the `engine/obj-*`
cache paths in CI.

Generation and resolution come from one place in `bento-build.mjs`. The mozconfig
names `obj-bento`, or `BENTO_OBJDIR=obj-<name>` when that is set during the build
(it must be an `obj-*` directory directly under `engine/`). `resolveObjDir` reads
the `MOZ_OBJDIR` back out of `engine/mozconfig`, so every tool uses the directory
mach builds into even if `BENTO_OBJDIR` is unset or changed later. A `BENTO_OBJDIR`
that disagrees with the mozconfig fails `package` and `updates-browser`
(rebuild with the same value or unset it). Three things would send mach somewhere
else, so they are rejected up front: a `MOZ_OBJDIR` line in `configs/common/mozconfig`,
the platform mozconfig or the root `mozconfig` (when the mozconfig is written), and a
`MOZCONFIG` environment variable naming a file other than `engine/mozconfig` (before
`build` or `package` run mach).

`package`, `updates-browser` and `build-release.sh` use only that directory and fail
if it does not exist. The sync scripts (`sync-shell.sh`,
`sync-builtin-addon-symlinks.sh`) call `node scripts/bento-build.mjs objdir
--allow-legacy`: while the configured directory does not exist they accept a single
legacy platform-named `engine/obj-*` build from an older checkout (or an existing
directory named by `BENTO_OBJDIR`), print which one on stderr, and fail when several
legacy directories exist. `sync-builtin-addon-symlinks.sh` also passes
`--allow-missing`, so an import before any build still succeeds. That includes the
import before the first build into a new `BENTO_OBJDIR` tree (for example
`BENTO_OBJDIR=obj-bento-release bash scripts/build-release.sh`): the mozconfig still
names the old tree until the build step regenerates it, so the sync notes the
mismatch on stderr and skips, and the sync after mach links the new tree.
`sync-shell.sh`, without `--allow-missing`, fails there instead.
`package` and `updates-browser` read the target architecture from the object
directory's `mozinfo.json` (`processor`), because `obj-bento` carries no target
triple in its name. A checkout built before this change keeps its old directory
untouched; the first build compiles from scratch into `obj-bento`, and the old
directory can be deleted by hand.

Default `dev-launch.sh` selection instead uses canonical build intent and
`native-check`: `BENTO_OBJDIR` or `obj-bento`, with the current resolved build
mode. The executable and XUL use the same configured output location, including
`build.macosBundleName`; the launcher consumes the verified executable directly
and preserves its logical app-bundle path through owned build symlinks. Both
outputs must resolve inside the object directory. Use the same mode and
`BENTO_OBJDIR` as the full build. It does not silently
launch a legacy object directory or trust a mutable `engine/mozconfig` to choose
another output. Read-only `objdir` retains its existing behavior.

## Native build freshness

Each object directory has one `.bento-native-build.json` receipt. The full native
`bento-build build` path issues it only after successful `mach build`.
`pnpm run build` is the normal entry point: extension build, import, full native
build, then resource-link sync. `dev` and `dev:mux` refresh UI resources without
compiling XUL, so their default launch now verifies this receipt first. A missing
or changed component fails with its name and `pnpm run build` guidance.

The receipt fingerprints the Firefox source/base identity, the whole ordered
patch manifest and patch files, compiled native source/build-definition overlays,
native branding definitions and the two updater certificates under
`branding/bento/update-certificates/`, the canonical common/platform/local mozconfig
inputs, resolved mode/object directory/host target, Rust pin and explicitly
declared compiler/toolchain environment. Every patch change requires a full
build, including patches that only affect runtime resources; there is no patch
hunk classifier. Ordinary source and extension JS/CSS, themes, images, generated
timestamps, version files and application metadata are excluded, so a normal
UI refresh does not require another native compilation.

Declared native environment inputs include Firefox's explicit compile/link
flags (`ASFLAGS`, `AR_FLAGS`, `LIBS`, `MOZ_OPTIMIZE_FLAGS` and host compiler flags),
SDK selections such as `MACOS_SDK_DIR`, compiler/wrapper choices and the named
native hardening/coverage options. Runtime-only variables such as `MOZ_LOG`
remain excluded; the guard does not fingerprint every `MOZ_*` variable.

Before compiling, the driver compares current mapped native engine files with
the current patch replay and native source overlays. This checks the current
repository inputs even when an older import was recorded as valid engine state.
Tracked native edits left by a removed patch are compared with the Firefox base.
The old receipt is removed before `mach`; failure leaves no valid replacement.
After success, the driver requires unchanged native inputs and mapped engine
bytes, reads configured compiler and target evidence from `config.status` and
`mozinfo.json`, binds the produced XUL library's actual digest, and writes the
receipt atomically. Launch recomputes canonical mozconfig intent and checks the
receipt, mapped engine bytes, configured compiler/target evidence and actual XUL
without running installers or compiler discovery.

Import, `record`, `build:ui`, resource sync and app copies never issue or repair
the receipt. API presence or a refreshed BuildID does not certify native code.
An existing build made before this receipt was introduced needs one successful
full build; there is no retroactive certification command. An explicit
`BENTO_BIN` still launches the requested external binary and bypasses freshness
selection, while granting no permission to share build outputs. Older checkouts
whose tooling predates this guard do not enforce it.

This is a maintained-build freshness check, not comprehensive provenance for
arbitrary ignored/manual engine edits, external files sourced by a custom
mozconfig, or compiler/SDK binaries changed in place. It records configured
compiler evidence and declared toolchain inputs; it does not hash the entire
Firefox checkout or installed toolchain at launch. Keep native changes in the
protected patch/source workflow.

## Checkout output isolation

Each checkout must keep its own `engine/` and `.bento/` inside its canonical
source root. Mutating build commands, import, patch-stack operations, installers,
and app-resource sync reject either directory if it resolves outside that root.
The preflight resolves symlinks, accepts a symlink alias for the checkout itself,
allows missing local output directories and local patch-stack worktrees, and
rejects dangling or unresolvable output links. It does not create paths, remove
links, or offer a sharing override. Run `node scripts/bento-build.mjs preflight`
to check the paths without writing them.

On failure, the message names the canonical checkout and each offending
requested path and resolved target. Preserve existing shared outputs and links;
use independent `engine/` and `.bento/` directories for the checkout, then use
the normal download, bootstrap, and build workflow. For UI-only work, use
`pnpm run shell:ladle` or `pnpm run shell:dev` without a native engine.
Read-only `objdir`, engine status, and context inspection remain available.
Verification checks isolation when it needs to adopt source state or create a
temporary Git worktree. Default `dev-launch.sh` selection checks isolation;
an explicit `BENTO_BIN` can still launch an external executable, but grants no
permission to write shared outputs through any build or sync command. An
extension build may finish in its own checkout before the import preflight
rejects foreign outputs.

This prevents a deployment overwrite that can look like a source regression.
In the 2026-10-31 incident, a feature checkout based on older source borrowed
the primary checkout's `engine/` and `.bento/` through symlinks. Its import
replaced the running app's footer CSS and Auto-button React root with older
versions while the primary source and extension build stayed current; app
resource links also pointed through the feature checkout. The earlier dev and
local-Mux captures preceded that later import, so their separate native
background-compositor finding remains valid. The isolation guard prevents
cross-checkout writes through updated tooling. Older checkouts with unguarded
scripts can still overwrite shared outputs; do not import or sync from them
through borrowed `engine/` or `.bento/` links. The guard does not restore
previously overwritten resources or change CSS painting. The shared native presentation and remaining
synchronization validation are recorded in [theming.md](technical/theming.md#native-browser-background-paint-policy).

## Import cost and mtimes

`pnpm run import` is part of the UI loop, so its fixed costs are kept small:

- **Patch check.** `firefox-patch-stack.mjs check` (with or without
  `--for-import`) reads the base commit into a temporary Git index
  (`GIT_INDEX_FILE` and `git read-tree`) and applies the whole series with one
  `git apply --cached` call (every patch path in manifest order, each patch
  seeing the previous result), with the same whitespace arguments as `apply`. If
  that call fails, the replay retries one patch at a time from the same untouched
  index and names the first manifest entry that fails alone. If every patch
  applies alone the series counts as applied: one Git process keeps symlink
  bookkeeping across patch files and can reject a sequence the per-patch `apply`
  accepts. The
  settings that can change an outcome (`apply.whitespace=warn`,
  `core.autocrlf=false`, `core.safecrlf=false`) are pinned with `git -c` for the
  replay and the live `apply`, so user or system git configuration cannot make
  one pass and the other fail, and the replay also pins `core.splitIndex=false`
  so nothing is written into the engine's git directory. No
  worktree is checked out, and the engine's index, working tree and object
  store are untouched: blobs the patches create are written to a scratch object
  directory that reads the engine's objects as an alternate. A failure names
  the manifest entry (`failed to apply patches/<area>/<name>.patch (<id>)`) and
  includes Git's output. After a pass, the SHA-256 of every file under
  `patches/` (including `series.json`), the resolved base commit, and the apply
  arguments and the pinned git settings is stored in `.bento/patch-check.json`; while
  it still matches, the replay is skipped. `check --force` ignores the record, and `export` always
  replays. Measured on the Firefox 158.0 tree (482,831 files, 26 patches; Apple M5 Max,
  macOS 27.0, Apple Git 2.54.0), three runs each: 1.7 to 1.9 s for a forced replay
  (11.2 to 11.5 s when each patch was applied in its own `git apply`) and 0.2 to
  0.3 s when skipped (1.4 to 1.6 s before the base content hash was dropped from
  the path where the tree id matches). Because the replay never
  checks anything out, `check` and `apply` refuse to run when the engine repository
  has `core.symlinks=false` and a patch changes a tracked symlink (the checkout
  holds a plain file, so `apply` would fail with "wrong type" after the import has
  already started); series that touch no symlink are unaffected.
- **Materialized trees are unchanged.** `materialize` and `rebase` still create
  a real checkout in `.bento/patch-stack-worktree`. The old replay used its own
  temporary worktree outside `.bento/`, so nothing that needs a materialized
  tree depended on it.
- **Hashing.** `bento-build.mjs` hashes with streaming `node:crypto` SHA-256 in
  process instead of spawning `shasum`, `sha256sum` or `certutil` per file.
  Hashing the 871 files in `.bento/engine-state.json` took 0.095 s against 8.5 s
  with `shasum`, with identical digests.
- **Patch reset.** `reset-engine-patches.sh` classifies the patch paths with one
  `git ls-files` and one `git diff --name-only` call (NUL separated, `xargs -r`,
  literal pathspecs) instead of two git calls per path: 5.4 to 6.6 s down to 0.5
  to 0.7 s on the 158.0 tree (51 patch paths, M5 Max). A directory that holds a
  listed file counts as listed, like a directory pathspec.
- **Write-if-changed.** `engine/mozconfig`, `browser/config/version.txt`,
  `version_display.txt`, built-in add-on files, their `jar.mn` and `moz.build`,
  `browser/extensions/moz.build`, the branding tree, and the prefs files are
  rewritten only when their bytes differ, and add-on and branding trees are
  synced in place (stale files are removed) instead of deleted and copied.
  Mach decides what to reconfigure and rebuild from mtimes, so inputs that are
  not rewritten no longer look changed.
- **Patched-file mtimes.** The patch reset (`reset-engine-patches.sh`) and `apply`
  still rewrite every patch-touched file on each import, so
  [`scripts/preserve-patched-mtimes.mjs`](../scripts/preserve-patched-mtimes.mjs)
  puts the old mtime back where nothing changed. Before the reset, `snapshot`
  records the SHA-256, permission bits and mtime of every patch-touched path that
  is a regular file (the `diff --git` targets of every `.patch` under `patches/`
  plus the `kind: "patch"` entries of `.bento/engine-state.json`; the reset reads
  the same list from its `paths` command) in `.bento/patched-mtimes.json`. After
  `append prefs`, the last step that can write those paths, `restore` sets the
  recorded atime and mtime again on each file whose bytes and permission bits
  match the snapshot. A file whose content changed keeps its new mtime, so mach
  rebuilds it; symlinks and paths that were missing at the snapshot are left
  alone. The restored pair of bytes and mtime is one the file had before this
  import, so mach sees what it last saw, and nothing else reads these mtimes:
  `verify`, `record`, the patch-check record, the native build receipt,
  `check-import-output` and the CI idempotency snapshot all compare content.
  The snapshot carries a per-run id from `import.sh`: `restore` applies it only
  when the id matches and deletes the file either way, `snapshot` replaces any
  earlier file, and the import's exit trap removes it, so a snapshot a failed
  import left behind is never applied. `utimes` takes seconds as a double (about
  0.24 µs apart near 1.8e9 s), so the nearest double can fall just before the
  recorded nanoseconds, and mozbuild only rebuilds what is strictly older than an
  input. `restore` therefore re-reads the mtime after setting it and steps the
  double up until the result is not earlier than the recorded one (at most one
  step later, which can only cost a rebuild); if that fails it gives the file the
  current time. Patch files are found the way `find patches -name '*.patch'`
  finds them: symlinked `.patch` files are read through the link (a dangling one is
  skipped), and symlinked directories, `patches/` itself included, are not entered.
  Each file is opened once without following a symlink or blocking on a FIFO, and
  everything is decided through that descriptor: the type check, the hash and, in
  `restore`, setting the times (`futimes`), so a file swapped in between cannot
  be checked as one file and changed as another. Anything that opens as other than
  a regular file is skipped, and a patch path whose parent is now a file, or that
  is now a symlink, counts as missing (`ENOENT`, `ENOTDIR`, `ELOOP`).
- **Regenerated files in verification.** `engine/mozconfig` and the two version
  files are rewritten from `bento.json` and `configs/` by every build, in
  whichever mode that build uses. Recorded-state verification therefore
  accepts freshly generated content (any build mode, any `obj-*` name, with or
  without the object directory line, the format written before the dev/release
  split and the updater switch, or the legacy format) or the exact bytes
  recorded at the last import, which is what the file still holds when
  `configs/` or `bento.json` changed and the build has not regenerated it yet.
  Any other content, such as a hand edit, still fails. `engine/mozconfig` is
  validated whenever it exists, even though Firefox ignores it in Git and an
  import before the first build records nothing for it; a version file is
  validated once it differs from Git. The bytes recorded at import also count as
  owned, so a `displayVersion` bump does not fail the next import before the
  build rewrites the files. Every other recorded file keeps the hash comparison.

### Finder metadata in engine verification

Engine-state verification and `record` ignore any path named `.DS_Store`, at any
depth, whether Git reports it, `.bento/engine-state.json` lists it, or both. Firefox's
`.gitignore` ignores `.DS_Store` but re-includes `third_party/rust/**/.*`, so a Finder
window opened under `engine/third_party/rust/` makes Git report an untracked one. When
`verify` fails it keeps the first line `engine contains changes outside the
recorded/generated Bento state` and lists the offending paths below it, sorted, up to 20
and then `and N more`.

Pitfalls:

- Ignore the file where the dirty paths are gathered (`engineStatus`) and where the
  snapshot is read, not only in the violation check. `record`, the last import step and the
  one the failure trap runs, fails with `cannot record unrecognized engine changes` for any
  dirty path outside the owned prefixes, so a `verify`-only exemption moves the failure to
  the end of the import, after the engine was reset and patched.
- Ignoring recorded entries matters as much as ignoring dirty ones: a `.DS_Store` an older
  import recorded would otherwise fail as a recorded path that no longer exists once it is
  deleted, or as a hash change once Finder rewrites it.
- Match the exact name only. Other dotfiles and `._*` files are still engine changes.
  `git status --porcelain` quotes a path that contains a space, so the match allows a
  closing quote after the name.

## Reproducible release dependencies

`pnpm-lock.yaml` is the only lockfile, for developer, CI, and release installs.
It consumes the exact published npm package `@muxui/react@0.1.0-rc.7` and records
its registry integrity. The package exposes public `./themes`, `./themes.css` and
`./themes-apca.css` entries alongside the root React renderer; consumers use those exports rather
than generated-file paths. Bento has no committed Mux tarball or local
provenance sidecar.

CI and release builds run `pnpm install --frozen-lockfile` (the
`.github/actions/setup` composite action, and `scripts/build-release.sh`, where
it does nothing when `node_modules` is current). Manifest or transitive-resolution
drift fails the install. The install is the full graph, dev tooling included,
because the extension build needs it. pnpm owns the lockfile's format, so it is
excluded from Prettier (`.prettierignore`). The release
SBOM reads the same file and requires the approved shell runtime dependency set,
exact published Mux version, and verified npm integrity; it rejects a substituted
tarball or digest. Mux is reported like other npm components with its registry
SHA-512 integrity digest.

Bento also installs one copy of `lucide-react` and one React. The shell pins
`lucide-react` to the exact version `@muxui/react` depends on (1.37.0), so pnpm
resolves a single copy and Mux controls and Bento icons draw the same glyphs; the
release bundle contains one `createLucideIcon` factory. Bento's `react` and
`react-dom` ranges (`^19.2.0`) sit inside Mux's peer range (`>=19.2.0 <20`).
Bento still imports icons per file (`lucide-react/dist/esm/icons/<name>`), never
the barrel. The chrome mount script cannot import npm packages, so it keeps
verbatim copies of the icon nodes it draws (the `ICONS` table in
`src/browser/base/content/bento-shell-mount.js`);
`scripts/mount-icons.test.mjs` fails when a copy differs from the installed
`lucide-react`.

Bento keeps one React Aria substrate graph for menu context identity and pins
Tiptap's core and peer family to `3.31.4`, matching the published Mux manifest.
This is later than the patch for
[GHSA-j95f-988m-3j2f](https://github.com/advisories/GHSA-j95f-988m-3j2f).
React Aria remains an internal Mux dependency; Bento composites use the public
Mux API, with shared Bento primitives for layout and icons.

To change the graph, pass a frozen install and the release-security checks
first, then regenerate the lock and verify it again:

```sh
pnpm install
pnpm install --frozen-lockfile
```

### Dependency updates

Updates are manual; the repo has no update bot. `pnpm audit --audit-level high`
in the `security-gate` CI job flags high-severity advisories. GitHub Actions are
pinned to full commit SHAs with a version comment, and nothing flags them
automatically, so they are checked by hand.

Prefer lockfile-only updates for routine bumps: changing a manifest specifier
would change what the SBOM generator and `scripts/release-security.test.mjs`
pin, and fails those gates unless they change too. Exact pins (for example
`vite`, `@ladle/react`, `emojibase-data`) are updated individually.
`@muxui/react`, the React Aria family, and the Tiptap family move together
through the Mux release procedure below. `lucide-react` is an exact pin that
stays on Mux's version.

## Local Mux UI

To develop Mux and Bento together, point Bento at a local Mux checkout instead
of the pinned npm `@muxui/react`. Each loop is one command; the default checkout
is `~/Projects/muxui/packages/react`, overridable with an absolute `MUXUI_LOCAL`. The scripts run [`scripts/muxui-dev.mjs`](../scripts/muxui-dev.mjs)
and set `MUXUI_LOCAL` only for the processes they start.

| Script                      | Loop                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run shell:ladle:mux`  | Mux generate, then Ladle. Re-runs generate when a Mux input changes.                                                                                 |
| `pnpm run shell:dev:mux`    | The same with the shell Vite dev server.                                                                                                             |
| `pnpm run shell:import:mux` | One shot for real Bento: Mux generate, type check against local Mux, shell and background build, `pnpm run import`. Then press Alt+Shift+R in Bento. |
| `pnpm run dev:mux`          | `pnpm run dev` with the shell built against local Mux: theme sync, tools build, `shell:import:mux`, then launch.                                     |
| `pnpm run dev:fresh:mux`    | `pnpm run dev:fresh` the same way, on a new temporary profile.                                                                                       |

`dev:mux` and `dev:fresh:mux` launch Bento like `dev` and `dev:fresh`, so the
profile, `BENTO_DEV_PROFILE`, and `BENTO_JSDEBUGGER` behave the same. Plain
`pnpm run dev` and `dev:fresh` rebuild the shell from the npm package in
`ext:build`, which overwrites a shell built against local Mux; use the `:mux`
scripts to launch it.

Mux generate here is `packages/schema/src/generate.mjs` followed by
`packages/react/src/generate.mjs` (react generate imports the schema package's
generated contract). Mux's own `generate` script also writes an advisory status
file that Bento does not read, so it is skipped. Mux's react generate rewrites
the tracked `packages/react/README.md` whenever Mux sources change; that is Mux's
own behavior, expected, and belongs in the Mux commit. The watch covers
`packages/react/{src,package.json}`, `packages/{tokens,schema}/src`,
`packages/schema/schemas`, `strategy/platform-safety-contract.json`, the
repository-policy files schema generate reads, and the catalog files react
generate reads (`catalog/tokens`, `catalog/react-r1-*`, each component's
`artifact.json`), never `generated/`. Runs are debounced and serialized: a change
during a run queues exactly one rerun.

How the checkout is used:

- [`extensions/bento-shell/muxui-local.mjs`](../extensions/bento-shell/muxui-local.mjs)
  serves both Vite configs. It validates `MUXUI_LOCAL` (absolute path, package
  name `@muxui/react`, `generated/index.mjs` present) and aliases every public
  export by exact match, derived from the local `package.json` exports map. A
  prefix alias would break subpaths and the `@import`s in `src/theme/muxui.css`.
- React and React DOM resolve from Bento (`resolve.dedupe`), and the existing
  React Aria aliases stay, so Mux and Bento share one React and one React Aria.
  Mux's generated files import `@internationalized/date` directly, so the whole
  `@internationalized/` scope is aliased to Bento's root `node_modules`; without
  it the checkout's own copy would be bundled beside React Aria's and the
  module-identity guard would fail the shell build. Mux's own `lucide-react`,
  `motion`, Tiptap, and `shiki` resolve from the Mux checkout; they are
  intentionally not aliased (the npm build shares one lucide copy because Bento
  pins Mux's version, but a local checkout can depend on another).
- `server.fs.allow` lists the workspace root and the local package root, since
  Mux's CSS loads fonts from its `assets/`.
- `shell:import:mux` writes the gitignored
  `extensions/bento-shell/tsconfig.muxui-local.json`, which maps the public
  declarations to the local `generated/*.d.ts`. The default `tsc -b` and the
  shell `build` script keep using the npm declarations.
- Theme preset sync and chrome token generation stay on the npm package, so
  changes to Mux tokens or themes reach Bento's presets and chrome tokens only
  after Mux is published and pinned.

Guards keep local Mux out of releases:

- The Vite configs and `muxui-dev.mjs` (through `muxui-local.mjs`) throw when
  `MUXUI_LOCAL` is set during a release build: `BENTO_RELEASE=1`,
  `BENTO_BUILD_MODE=release`, or `build.mode: "release"` in `bento.json`, resolved by
  `scripts/build-mode.mjs` like the build driver does (see
  [Dev-only reload command](#dev-only-reload-command)). `shell:*:mux` still work
  while the mode is `dev`. `scripts/build-release.sh` and `scripts/build-bento.sh` exit if it is set.
- The shell build writes `dist/muxui-source.json`: `{"source":"npm","version":...}`
  or `{"source":"local"}`. Packaging (`bento-build.mjs package`, which backs
  `pnpm run package`, `build:full`, and `build:release`) reads
  that stamp where Firefox ships it, not from the imported
  `engine/browser/extensions/bento-shell/dist`: `mach build` copies the shell into
  the objdir (symlinks in dev builds, real copies elsewhere), so rebuilding and
  re-importing the shell does not refresh native resources that were already
  built. It checks two places, both at
  `chrome/browser/builtin-addons/bento-shell/dist/muxui-source.json`:
  1. the packager's input, `engine/obj-bento/dist/bin/browser/`, before `mach package`,
     only to fail fast on the common mistake instead of after the long package step;
  2. the staged application after `mach package` and `package-multi-locale`,
     before the distributables are collected or the MAR is made. This is the
     authoritative check: it reads inside `omni.ja`
     (`engine/obj-bento/dist/bento/Bento.app/Contents/Resources/browser/omni.ja` on
     macOS, `engine/obj-bento/dist/bento/browser/omni.ja` elsewhere), or the loose `chrome/` tree when
     there is no `omni.ja`.

  A missing or `local` stamp is rejected, so a local build packaged after
  unsetting the variable fails until `pnpm run build` (extension build, import,
  and native build) has refreshed the objdir. An objdir built before this check
  has no stamp and needs `pnpm run build` once. `pnpm run build` never packages and
  is unaffected.

### Publishing a new Mux release

1. In the Mux repository, run `pnpm release:prepare` with
   `MUXUI_RELEASE_CANDIDATE_VERSION` set to the candidate version, then publish
   through the npm-publish workflow (registry preflight, dry run, publish).
2. Baseline, before changing anything: `pnpm install --frozen-lockfile` and
   `pnpm run release:security-check` against the current pin and lock must pass.
3. Update the inputs the new graph is checked against: the exact pin in
   `extensions/bento-shell/package.json`; the root `pnpm.overrides` (React Aria,
   Tiptap) if Mux's dependencies changed; the exact `lucide-react` pin (the version
   in the new Mux manifest's `dependencies`) and the `react`/`react-dom` ranges
   (inside Mux's `peerDependencies`) in `extensions/bento-shell/package.json`; and
   the expected release metadata, the version and registry integrity in
   `scripts/generate-release-sbom.mjs` (`muxuiVersion`, `muxuiIntegrity`, and the
   approved runtime dependency specifiers) and `scripts/release-security.test.mjs`.
   Check that every icon Bento imports still exists in the new lucide version.
4. Regenerate the lock: `pnpm install`. (Frozen installs fail between steps 3
   and 4 by design.)
5. Verify the new graph: `pnpm install --frozen-lockfile`,
   `node --test scripts/release-security.test.mjs scripts/mount-icons.test.mjs`
   (re-sync any `ICONS` entry in the mount script that the second suite reports,
   from the icon's `__iconNode`), and `pnpm run release:security-check`.
6. Update the version mentions in `CLAUDE.md`, `README.md`, and the docs
   (`docs/build-tooling.md`, `docs/mux-ui-component-customisations.md`,
   `docs/technical/manual-regression-areas.md`).

## Release security and provenance

Repository release builds keep Firefox's release add-on signature enforcement
enabled. Bento Shell and Bento Tools are registered through Firefox's built-in
add-on packaging path; ordinary third-party XPIs remain subject to Firefox's
normal signing requirements.

Releases are built locally on the maintainer's Mac; CI has no release workflow.
Every release stays a private prerelease build and must pass
`pnpm run release:security-check`, which also refuses `updates.enabled: true`
while the updater's structural inputs do not hold (see [Updater](#updater)).

`pnpm run build:release` (`scripts/build-release.sh`) is the only release path.
It runs, in order:

1. `pnpm install --frozen-lockfile`.
2. The release gate: `pnpm run security:check`, `pnpm run release:security-check`,
   `node --test scripts/release-security.test.mjs`,
   `pnpm audit --audit-level high`, and `node scripts/check-rust-toolchain.mjs`.
   A failure stops the script before anything is built.
3. `pnpm run ext:build` and `pnpm run import` with `BENTO_RELEASE=1`.
4. `pnpm run release:security-check:shell`, then the native release build.
5. The package step.
6. On macOS, `scripts/macos-sign-release.mjs` signs a copy of the packaged app
   and builds the DMG (see [macOS signing](#macos-signing)).
7. Collection of the DMG (the signed one on macOS) into `release-out/`
   (and the MAR and update XML only when the updater is enabled, see
   [Updater](#updater)), followed by `scripts/validate-bento-artifacts.mjs`
   (`pnpm run artifacts:check`), `scripts/check-macos-signing.mjs` on macOS, and
   `scripts/check-product-identity.mjs`.
8. `scripts/generate-release-sbom.mjs` and `scripts/generate-release-metadata.mjs`,
   which write the CycloneDX SBOM, `release-manifest.json` (with the `signing`
   record), and `SHA256SUMS` into `release-out/`.

`BENTO_RELEASE_PREPARED=1` skips steps 1 and 3 only; the gate always runs. The
manifest and checksums cover every file in `release-out/`, so the script
stops before the gate if `release-out/` holds anything other than a Finder
`.DS_Store`; move artifacts from earlier builds out first.

The removed release workflow also created GitHub artifact provenance attestations,
uploaded and downloaded per-platform artifacts, and created the draft GitHub
Release. None of that runs locally. Run
`pnpm run release:security-check:public` before changing a release to a public,
non-prerelease channel. That gate remains blocked until `publicReleaseReady` is
set, `bento.json` has `updates.enabled: true`, the non-secret signing identity for
each platform in `brands.bento.release.platforms` (macOS Developer ID today) is
recorded in `config/release-security.json`, and the isolated update round trip is
recorded (see [Publishing](#publishing)). Signing private keys never belong in the
repository.

### macOS signing

`scripts/macos-sign-release.mjs` runs on macOS between packaging and collection.
It never signs the app in the object directory. It copies the staged app
(`<objdir>/dist/bento/Bento.app`, the one the package step builds the MAR from;
the unbundled `<objdir>/dist/Bento.app` links into the object directory and is
refused) to `dist/macos-signing/`, signs the copy with
`mach macos-sign -c release` (`-c` is required: mach maps only Mozilla's bundle
ids to a channel), freezes it read-only, and builds the DMG that is collected.
The directory is rebuilt on every run and ends up holding the frozen `Bento.app`,
`bento-<version>.signed.dmg`, and `signing.json`, the
`{ mode, teamId, notarized }` record that `release-manifest.json` carries as
`signing`.

The MAR is not built from the frozen signed app yet; that is pending the MAR
signing phase (PR 3). Today `mach package` creates `dist/output.mar` from the
unsigned staged app before this script runs, and collection copies that file
unchanged, and only when `updates.enabled` is true (it is `false`, so no MAR is
collected). The MAR signing phase builds the MAR from `dist/macos-signing/Bento.app`
between signing and collection.

| Mode           | Selected by                                            | Entitlements                    | Result                                         |
| -------------- | ------------------------------------------------------ | ------------------------------- | ---------------------------------------------- |
| `ad-hoc`       | `BENTO_MACOS_SIGN_IDENTITY` unset (the default)        | `developer`                     | Runs on the Mac that built it and no other     |
| `developer-id` | `BENTO_MACOS_SIGN_IDENTITY` set to a Developer ID name | `production-without-restricted` | Timestamped, notarized and stapled app and DMG |

`BENTO_NOTARY_PROFILE` names the `xcrun notarytool store-credentials` keychain
profile (default `bento-notary`). A set but blank identity, or `-`, is refused
rather than treated as ad-hoc. In `developer-id` mode the script also:

1. checks that every nested Mach-O file carries a secure timestamp
   (`codesign -dvv` shows `Timestamp=`), and re-signs through a `codesign`
   wrapper that adds `--timestamp` if any does not (codesign only timestamps
   some signatures by default);
2. requires a `Developer ID Application` authority and a Team ID before
   submitting anything to Apple;
3. notarizes a zip of the app with `notarytool submit --wait` (an answer other
   than `Accepted` fails with Apple's log), staples it, and runs
   `spctl -a -vv -t exec`;
4. signs the DMG, notarizes it, and staples it.

Both modes run `codesign --verify --deep --strict --verbose=2` on the signed copy.

`scripts/check-macos-signing.mjs` runs on the collected DMG. It mounts the image
read-only on a private mount point (always detached afterwards), runs the same
strict verification on the app inside, and confirms the signature matches
`signing.json`. For a `developer-id` record it also runs
`codesign --verify --strict` on the DMG itself and requires a
`Developer ID Application` authority and the recorded Team ID (and the
`platformSigning.macosDeveloperIdTeam` team when set), so a stapled ticket cannot
vouch for an image signed by someone else. An `ad-hoc` DMG is unsigned by design:
the check skips its signature and says so in its output. When `config/release-security.json`
`platformSigning.macosDeveloperIdTeam` is not empty it also requires a
`developer-id` build for exactly that team, `notarized: true`, and a passing
`xcrun stapler validate` on the app and the DMG.

An ad-hoc build cannot be distributed: another Mac's Gatekeeper rejects it, and
it carries no notarization ticket. `release:security-check:public` already
requires the Team ID to be recorded, and once it is the signing check fails every
build that is not a notarized Developer ID build for that team. The Developer ID
path, the timestamp wrapper and the notarization calls have not run against a
real certificate yet.

Pitfalls:

- `mach repackage dmg` is not used: it resolves the DMG toolchains, which exist
  only for Linux hosts, before it looks at its input, so on a Mac it always fails
  with `DMG tool not found`.
- `hdiutil makehybrid`, which `mach package` uses for its throwaway DMG, stamps
  `com.apple.FinderInfo` on every file in the image, so strict `codesign`
  verification of the mounted app fails with "resource fork, Finder information,
  or similar detritus not allowed". The script builds the image with
  `hdiutil create -srcfolder` instead, which leaves the files clean. The DMG
  keeps the brand's window layout (`dsstore` and `background.png` from
  `branding/bento/`) but not the custom volume icon, whose flag `create` does
  not carry over.
- `mach macos-sign` reads its entitlement files by repository-relative path, so it
  runs through `scripts/mach-raw.sh`, which changes into `engine/`.
- `hdiutil` prints deprecation warnings pointing at `diskutil image`; the commands
  still work.

`pnpm run security:check` protects repository-owned navigation, preference,
profile-import, icon-fetching, bundled-add-on, signing, and release invariants.
CI also audits the full dependency graph. CodeQL scans Bento JavaScript and
TypeScript on every push to `main`, weekly, and on every pull request that
changes something other than `docs/` or Markdown.

The CI `pnpm audit --audit-level high` step audits `pnpm-lock.yaml`, the same
lock that release builds install. Fix vulnerable transitive packages with
`pnpm.overrides` in `package.json`, then refresh the lock.

Only when no patched release exists, list the advisory in
`pnpm.auditConfig.ignoreGhsas` in `package.json` and record it here with the
condition for removing it. Current exceptions:

- `GHSA-fc5q-39xc-vjpf` (picomatch ReDoS, all versions through 4.0.7, no patched
  release as of 2026-11-18). It reaches the lock only through dev tooling
  (`typescript-eslint` and `@ladle/react`), not the shipped extensions. Remove the
  entry and override picomatch once a fixed version is published.

## Pull request checks

Automatic `pull_request` and `push` CI runs perform static checks, the
extension checks (typecheck, lint, and tests in one job; bundle, release gate,
and size in another), and one Linux source-import check. The source-import check
runs on every push to `main` and on pull requests that change a file the import
can read; a pull request that touches only docs, tests, extension UI source, or
the other paths listed in [CI jobs and caches](#ci-jobs-and-caches) skips it.
When it runs, the Linux job downloads Firefox source, imports Bento, repeats the
import to verify idempotence, and validates the generated output. Opening,
updating, reopening, or marking a PR ready for review, and pushing to `main`,
never start an application build, and
there are no PR test builds or PR build comments. To try a change in the app,
build it locally (see the dev loop in `CLAUDE.md`).

The two import checks cover more than the tracked diff. Both learn what the
series changes from `scripts/series-replay.mjs`, which replays
`patches/series.json` on `refs/bento/firefox-base/<version>` in a scratch index
and lets Git report the net change per path, so unusual file names need no
patch-header parsing:

- `scripts/snapshot-import-output.mjs` fingerprints the tracked diff against
  `HEAD`, the untracked files under `browser/branding/bento` and
  `browser/extensions`, every overlay in `.bento/import-manifest.json` (the
  symlink target, or the file content when the import copied), and every file
  the series creates. A missing overlay or created file fails the snapshot. CI
  compares the fingerprint before and after a repeated import.
- `scripts/check-import-output.mjs` compares every path the series changes with
  the live engine by blob and file mode (Git's rule: owner execute bit only), so
  an edited, retyped or stale patched file fails. Where the series deletes a
  file, no file or symlink may remain; a directory may take its place. Edits made
  outside the series (prefs, the `moz.build` marker block, the version files)
  are not compared. It also checks the overlay registration in `jar.mn`, the
  built-in add-ons, and product identity.

`node --test scripts/import-output-checks.test.mjs` covers both on a temporary
repository.

## Updating Firefox

Use the maintained upstream-update entry point after reviewing the target
Mozilla release. For the Firefox version already configured in `bento.json`,
the pinned `firefox.source.sha256` is used:

```sh
pnpm run firefox:sync
```

For a newer target, first read the target from Mozilla's
[`firefox_versions.json`](https://product-details.mozilla.org/1.0/firefox_versions.json)
and copy its source archive digest from the matching per-release
[`SHA256SUMS`](https://archive.mozilla.org/pub/firefox/releases/)
file at `https://archive.mozilla.org/pub/firefox/releases/<target-version>/SHA256SUMS`.
The entry is a 64-character hexadecimal SHA-256 followed by the relative
archive path `source/firefox-<target-version>.source.tar.xz`. Pass that digest
only for the update command:

```sh
BENTO_SOURCE_SHA256=<sha256-from-mozilla> pnpm run firefox:sync
```

This supplies the expected digest; it does not bypass archive verification. The
driver refuses a missing or mismatched digest, stages the replacement, and keeps
the previous source checkout under `.bento/backups/` after success. Before
starting, run `git -C engine worktree list --porcelain`. If it lists a linked
worktree, inspect it with `git -C <worktree> status`, finish or export any
patch/rebase work, remove it with `git -C engine worktree remove <worktree>`,
and then retry the update. For a patch rebase, finish the rebase and run
`pnpm run firefox:patches:export` before removing its worktree.

The command asks Mozilla for the latest release for the configured product,
uses `bento-build.mjs update` to download and verify it (or, when `bento.json`
already names that release, `download --replace-stale`), updates `bento.json`
and `config/firefox-versions.json`, checks the patch-stack base, builds
extensions, imports Bento, and builds Firefox. If the patch stack is stale,
rebase it with `pnpm run firefox:patches:rebase`, export it, then rerun import
and build. Review every active entry in
[firefox-core-touchpoints.md](firefox-core-touchpoints.md) during the update.

### A stale engine

A checkout can hold an `engine/` older than `bento.json`: for example, one that
predates the merge that moved `bento.json` from 154.0 to 157.0.1 still has the
154.0 engine and its import recorded in `.bento/`. `pnpm run firefox:sync`
brings it up to date when `bento.json` names the latest release, and `update`
does when a newer release exists. Both replace the engine only through the
protected path:

- `.bento/source-state.json` must record a version strictly older than the
  target, compared as full Firefox versions: the dotted release number, then the
  beta number, with a final release newer than its betas (`158.0b5` < `158.0b6`
  < `158.0` < `158.0.1`). A newer engine is never replaced. ESR against a
  non-ESR version, an engine installed for another product, and any version the
  comparison does not recognize cannot be ordered, so they are refused with a
  message instead of replaced. The engine HEAD must be the pristine base for the
  recorded version, and linked engine worktrees are refused;
- every changed path must match the recorded import state
  (`.bento/engine-state.json`) or the current generated output. A file the
  previous import changed that the current patch series no longer touches
  (such as a 154.0-only patch target) passes only while its bytes still match
  the record. A recorded file must still exist: a retired patch target deleted
  by hand is refused, and absence passes only where the record itself notes the
  deletion. Any other edit stops the replacement, and the error lists those
  files;
- the archive digest comes from `bento.json` (or `BENTO_SOURCE_SHA256` for a
  newer release) and is verified before extraction;
- the previous engine moves to `.bento/backups/firefox-<old-version>-<time>/`
  with its build directory, and its `refs/bento/` and `bento/patch-stack` refs
  carry into the new checkout.

`update` also compares the recorded engine with the target before it replaces
anything. It refuses a target older than the engine (the engine may be ahead of
`bento.json` after checking out an older revision). It keeps an installed engine
only when its recorded version string is exactly the target and its recorded
archive digest equals the verified one; then only `bento.json` and
`config/firefox-versions.json` advance. Every other case takes the protected
replacement above, including a digest that differs or is missing (an engine
adopted against an older config records none) and a spelling that only orders
equal (`158.0.0` for `158.0`), because `update` never patches
`source-state.json` or base refs in place and the next `verify` needs them to
match `bento.json`.

`pnpm run download` and `pnpm run build` never replace an engine, so a build
cannot discard a compiled object directory by accident. `pnpm run import`
and `verify` on a stale engine stop with a message that names `pnpm run
firefox:sync`.

Pitfalls recorded from this failure:

- `engineStatus` decides ownership from the current patch series, overlays and
  add-ons, so it reports files a previous import changed as unrecognized.
  `verifyRecordedEngineState` therefore ignores unrecognized files that are
  in the recorded snapshot, because it has already compared every snapshot
  path with its recorded state. Keep that comparison complete, including
  absence: a recorded-present path that is missing fails, so snapshot
  membership never hides a hand deletion. Do not return to a bare
  `unrecognizedFiles.length === 0`: it rejects every engine that predates a
  patch-target change.
- Version order is not a numeric prefix or a string comparison. A prefix
  compare treats `158.0b5`, `158.0b6` and `158.0` as equal, so a beta engine or
  the final release would qualify for replacement by an older beta.
  `compareFirefoxVersions` orders the full number and the beta number, and
  returns undefined for what it cannot order.
- Check an engine against its own recorded version, never against
  `bento.json`: the configured base ref does not exist in a stale engine.
- The refusal message lists the files that failed verification, not the first
  eight dirty files, which on an imported engine are hundreds of owned paths.
- `reset-engine-patches.sh` reverts the paths of the current series and also
  every path the recorded state lists as patched (`kind: "patch"`): edited
  files, patch-created files and symlinks (including dangling ones), retargeted
  symlinks, and tracked files a patch deleted, which it restores. Without
  that, a patch target dropped from the series would survive an import and
  fail the final record step, now that verification accepts it.
- Known limit: an engine with no `.bento/source-state.json` and no base ref for
  the configured version cannot be classified, and is not replaced
  automatically; preserve any changes, then replace it with
  `download --force`.

The update is acceptable only after branding, built-in add-ons, patch
application, packaging, locales, installers, and (while the updater is enabled)
MAR/update XML output have been checked. Re-run the configure-flag checks
recorded under "Build Configure Flags And Updater" in
[firefox-core-touchpoints.md](firefox-core-touchpoints.md). Run the source and
artifact identity scanners as part of that review.

CI does not build or validate Linux and Windows. If those platforms return, also
run the patch-stack checks on each, verify `node scripts/check-rust-toolchain.mjs`,
and confirm a local release build reaches the final Rust/Firefox link and package
steps without linker-memory or toolchain-version failures. Keep macOS on its
existing default LTO path unless its own build evidence requires a separate
change.

## Shell stylesheets, themes and fonts

`pnpm run ext:build`, `pnpm run import` and `pnpm run lc` all start from the
generated theme files, so none of them needs a separate step.

- **Theme sheets.** `pnpm run theme:sync` ([`scripts/sync-theme-presets.mjs`](../scripts/sync-theme-presets.mjs))
  writes `extensions/bento-shell/src/theme/presets/index.{css,ts}` (Default and
  the registry) and one tracked sheet per other theme in
  `extensions/bento-shell/public/themes/<id>.css`. Vite copies `public/` into
  `dist/`, so every shell page can link `./themes/<id>.css`. `theme:sync` removes sheets for themes that no longer
  exist; commit the result. [`scripts/generate-chrome-tokens.mjs`](../scripts/generate-chrome-tokens.mjs)
  reads the same sheets and writes `bento-chrome-tokens.css` (shared tokens and
  Default) plus `bento-chrome-themes/<id>.css` beside it. Both outputs are
  gitignored. [`scripts/sync-builtin-addon-symlinks.sh`](../scripts/sync-builtin-addon-symlinks.sh)
  links the `bento-chrome-themes/` directory into the app bundle so a dev build
  sees regenerated sheets without a native rebuild; a new theme file in a packaged
  build comes from the `jar.mn` wildcard in
  `patches/chrome-layout/01-bento-shell-mount.patch`. Only parent-process chrome
  documents attach theme sheets, so links work for them.
- **Content-process copies.** A dev build installs `jar.mn` files as symlinks
  into `engine/`, and Bento's overlay files there are symlinks into `src/`. The
  macOS content sandbox reads the app bundle and `engine/` but not `src/`, so a
  file a content process loads through that chain arrives empty.
  `sync-builtin-addon-symlinks.sh` therefore copies those files as real files into
  both `dist/bin/browser/` and `dist/Bento.app/Contents/Resources/browser/`
  (`copy_content_files`): the content-process actor modules and
  `bento-chrome-tokens.css`, which `about:logins` and `about:loginsimportreport`
  link. A copy whose bytes already match is reported as `already current`; one
  that differs, or is still a link, is replaced through a rename.
  `--content-files` runs only this step, and `generate-chrome-tokens.mjs` runs it
  after writing its default output, so `pnpm run import`, `pnpm run lc` and a
  direct generator run all leave a current copy. In a checkout whose `engine/` or
  `.bento/` is borrowed from another checkout, the generator still writes the
  sheet, prints one `content copy skipped` line naming the borrowed paths and
  exits 0; a failed copy into the checkout's own object directory fails it. `theme:sync` does not write the
  sheet. `pnpm run build` and `build:ui` run the sync after `mach`, which can
  install the link again. Every other Bento chrome file stays a link because only
  the parent process reads it; a patched Firefox page (`aboutLogins.html`,
  `common.css`) is a real file in `engine/` and needs no copy.
  [`scripts/theme-sheets.test.mjs`](../scripts/theme-sheets.test.mjs) covers the
  generator and runs in CI.
- **Mux CSS shape.** Both generators read Mux's `styles.css`, the preset
  stylesheet and `@muxui/react/themes` through one module,
  [`scripts/mux-css.mjs`](../scripts/mux-css.mjs) (tests in
  [`scripts/mux-css.test.mjs`](../scripts/mux-css.test.mjs)). The preset
  stylesheet is `@muxui/react/themes-apca.css`, named once by `MUX_THEMES_CSS`:
  the same presets, selectors and layer as `themes.css`, with text colours chosen
  by APCA. That constant drives both the file the generators resolve and the
  source each generated header names. It matches each
  public block by its whole selector list inside the declared public layer: root/mode
  tokens in `muxui.tokens`, the compatibility closure in `muxui.components`.
  It checks the public layer order, rejects unexpected or duplicate layers, derives the theme list from the
  package instead of a fixed count, and stops the build with a message that names
  the file and block when Mux changes the shape: a missing, repeated or non-flat
  block, a missing required token, a preset rule it cannot assign to one
  theme, or a theme without both a light and a dark rule. A Mux upgrade that adds
  themes needs no generator change; one that reshapes the CSS needs a change in that
  module only.
- **Fonts.** [`extensions/bento-shell/woff2-fonts.ts`](../extensions/bento-shell/woff2-fonts.ts)
  rewrites the TrueType fonts the package stylesheet references to WOFF2 at the
  end of the shell build, with no extra dependency: it Brotli-compresses the
  font tables with Node's `zlib`. Output is cached in
  `extensions/bento-shell/node_modules/.cache/bento-woff2/`. The build fails if a
  `.ttf` reference remains. `panel-newtab-css.ts` marks the panel's Inter file
  external and requires the emitted `assets/<file>` to exist.
- **Mux CSS prune.** [`extensions/bento-shell/mux-css-prune.ts`](../extensions/bento-shell/mux-css-prune.ts)
  drops rules for the component families listed in `MUX_UNUSED_COMPONENT_CLASSES`
  when the finished bundle never names the family, and fails the build if a
  `muxui-*` class a script names lost every rule. It reads the public
  `styles.css` only.
- **Mux substrate split.** [`extensions/bento-shell/mux-substrate-split.ts`](../extensions/bento-shell/mux-substrate-split.ts)
  splits Mux's generated `substrate.js`, which defines every `Aria*` wrapper in
  one module, into one module per wrapper behind a re-export barrel. Rollup
  cannot split a module, so without it a wrapper used by one document (the
  bookmarks manager's Tree and TagGroup) kept its React Aria component in the
  chunk every document loads. Nothing is copied: each part is one module id, so
  React Aria and Mux keep one instance. The plugin leaves the file alone when its
  shape changes, and `mux-substrate-split.test.ts` fails on the installed package
  then, so a Mux upgrade shows the change in a test rather than in bundle size.
  The durable fix is for Mux to emit the wrappers as separate modules.

## Built-in add-ons

[scripts/install-builtin-addons.mjs](../scripts/install-builtin-addons.mjs)
discovers top-level extension directories with a Gecko add-on ID, syncs only
their declared runtime entries into `engine/browser/extensions/<name>` (changed
files are copied, stale files removed), generates deterministic `jar.mn` and
`moz.build` files, and registers one marker block in Firefox's
`browser/extensions/moz.build`. Files whose content is unchanged are not touched.
An extension may replace the default runtime list with a safe top-level string
array in `.bento-runtime-entries.json`; `manifest.json` is always included. In a
release build (see [Dev-only reload command](#dev-only-reload-command)) the installer
drops the `dev-reload` command from the manifest it copies, so an imported release
manifest differs from its source.

### Distribution add-ons

An extension folder with no `manifest.json` that holds one `<add-on id>.xpi`
(`extensions/ublock-origin/`) is a distribution add-on. The installer copies the XPI
byte for byte into `engine/browser/extensions/<name>/` and generates a `moz.build`
that sets `DIST_SUBDIR = ""` and `FINAL_TARGET_FILES.distribution.extensions`, so the
build puts it in the app's `distribution/extensions/` folder; the folder stays in the
marker block's `DIRS`. Firefox installs it into the profile at startup, where the user
can remove it. The core-ui patch `21-package-distribution-extensions` adds that folder
to `package-manifest.in`, since upstream packages `distribution/` only when
`--built-by-mozilla` is set, which Bento must not set. `pnpm run security:check`
requires the committed file to match the SHA-256 in its README (read with `unzip`, which
the scripts need on `PATH`). `check-import-output.mjs` requires the engine copy to equal the
repository file. The native build receipt (`native-build-state.mjs`) fingerprints the XPI
bytes and the generated `moz.build`, requires the engine copy to match, and records the
deployed copies (`dist/bin/distribution/extensions/` and, on macOS, the app bundle's
Resources), which must equal the repository file; an XPI-only change therefore makes the
build stale until `pnpm run import` and `pnpm run build` have run. The release checks name
the exact path `distribution/extensions/uBlock0@raymondhill.net.xpi` and compare its SHA-256
with the README's: `validate-bento-artifacts.mjs` on the staged app and any TAR package, and
`check-macos-signing.mjs` on the app inside the collected DMG. See
[Privacy and search](technical/privacy-search.md#ublock-origin).

### Build output and `shell:sync`

`dist/` inside an add-on is build output. The repository ignores it, and every
import replaces `engine/browser/extensions/<name>/dist/` with the repository's
`dist/`: `install-builtin-addons.mjs` copies the changed files and removes the
rest, so a chunk the new build no longer emits (Vite chunk names change between
an npm Mux build and a local-Mux build) is gone after the import.

`pnpm run shell:sync` ([`scripts/sync-shell.sh`](../scripts/sync-shell.sh)) copies
`extensions/bento-shell/dist/` into the app bundle's
`builtin-addons/bento-shell/dist/`. After an import, that path is a symlink to
`engine/browser/extensions/bento-shell/dist`
([`scripts/sync-builtin-addon-symlinks.sh`](../scripts/sync-builtin-addon-symlinks.sh)),
so the copy writes straight into the engine source tree. It overwrites files in
place and never deletes, so chunks from earlier builds stay beside the new ones.

Engine-state verification therefore does not track `browser/extensions/<name>/dist`
for any Bento add-on (a top-level `extensions/` directory with a manifest). Changed,
extra and missing files there pass in `pnpm run import`, in `verify`, and in the
clean-engine check that `firefox:sync` and `update` run, and nothing needs
re-recording. Everything else under the add-on directory (`manifest.json`, `jar.mn`,
`moz.build`, `experiments/`, a sibling such as `dist-extra/`) and the rest of the
engine stays under the recorded-state rules, as does the `dist/` of an add-on Bento
does not own. `scripts/bento-build.test.mjs` covers both sides.

Pitfall: before this exemption, an import after `shell:sync` failed with `engine
contains changes outside the recorded/generated Bento state` (recorded `dist/` files
with new hashes, plus untracked chunk files from a build with other chunk names).
`node scripts/bento-build.mjs record` got past it, but it also records genuine
hand edits as expected state; do not use it for this. If verification still fails,
the offending paths are outside `dist/`.

### Dev-only reload command

`extensions/bento-shell/manifest.json` declares `dev-reload` (Alt+Shift+R), and
`src/background.ts` answers it with `browser.runtime.reload()`. That is the
dev-loop reload in `CLAUDE.md`; it must not ship.

**What counts as a release build.** `scripts/build-mode.mjs` is the one resolver:
the build driver uses it for the mode in `engine/mozconfig`, and the shell
background build, the installer, the package guard, and the `MUXUI_LOCAL` guard use
it to ask whether the build is a release. Precedence: an explicit mode argument
(internal callers), then `BENTO_RELEASE=1` (release), then `BENTO_BUILD_MODE`, then
`build.mode` in `bento.json`. So `build.mode: "release"` in `bento.json` alone makes
a release build everywhere, native build included, and `BENTO_BUILD_MODE=dev` turns
a release config back into a dev build everywhere. `BENTO_RELEASE=1` also selects
release everywhere, so `BENTO_RELEASE=1 pnpm run build` builds a release native
build; it does not build the dev mode that earlier drivers did. `BENTO_RELEASE=1`
with `BENTO_BUILD_MODE=dev` (or `debug`) is contradictory and resolves to release,
the mode that ships fewer dev-only affordances; an unknown `BENTO_BUILD_MODE` still
fails. `BENTO_RELEASE=1 pnpm run ext:build`, which `size` uses (CI runs
`ext:bundle`, the same build without the `tsc` gate), builds only
the extensions and is unaffected. `scripts/bento-build.test.mjs` checks that the
native build, the background bundle, and `isReleaseBuild` agree for every
combination.
`scripts/build-release.sh` sets both variables.

Dev builds keep both halves of the feature; release builds remove each one at the
step that produces it:

- Bundle: `scripts/build-extension-background.mjs` defines `__BENTO_DEV_RELOAD__`,
  and `background.ts` registers the handler only `if (__BENTO_DEV_RELOAD__)`.
  Release bundles define it `false`, so esbuild drops the handler and the
  `dev-reload` string. The script reads `bento.json` from the repository that holds
  it (`BENTO_REPO_ROOT` overrides, as for the installer).
- Manifest: `scripts/install-builtin-addons.mjs` writes the manifest into
  `engine/browser/extensions/<name>/` without the command (and without an empty
  `commands` block). The source manifest is never modified.
- Staged guard: `pnpm run release:security-check:shell` scans
  `extensions/bento-shell/dist` and, when present,
  `engine/browser/extensions/bento-shell` for the string and fails if it finds
  one. CI runs it after the release extension build and after the release import,
  and `build-release.sh` runs it right after its import. It checks the staged
  inputs only, whatever the mode, so it cannot see what an earlier build left in
  the object directory.
- Packaging guard: in a release build, `bento-build.mjs package` scans the shell
  built-in add-on that `mach package` will ship from the object directory
  (`engine/obj-bento/dist/bin/browser/chrome/browser/builtin-addons/bento-shell`
  and, from the app bundle, `engine/obj-bento/dist/<App>.app/Contents/Resources/browser/chrome/browser/builtin-addons/bento-shell`
  on macOS; the object directory comes from the same resolver as the rest of the
  driver, so `BENTO_OBJDIR` is honored). It follows symlinks and reads the real
  files, because a dev build links the add-on's `dist/` to the imported engine copy
  while other builds (and Mozilla's copy fallback in `mozpack/files.py`) leave real
  copies that rebuilding and re-importing the shell does not refresh. It runs
  right after the Mux stamp check and before `mach package`, and fails the
  package if `dev-reload` appears in a file or if no shell add-on is found to
  check. Dev packages are not checked. Every release packaging path goes through
  it: `pnpm run package` and `build-release.sh` (its `bento-env.sh package` step).

The transform and scans live in `scripts/dev-reload.mjs` and the mode in
`scripts/build-mode.mjs`; `scripts/dev-reload.test.mjs` (mode, background bundle,
object-directory scan), `scripts/install-builtin-addons.test.mjs` (installer), and
`scripts/bento-build.test.mjs` (package refusal over a stale object directory) cover
them.

Firefox caches built-in add-on metadata, including commands, by manifest
`version`. After a local release import, run `pnpm run import` again for the dev
loop; if Alt+Shift+R is still missing in a reused profile, start with a fresh one
(`pnpm run dev:fresh`).

## Branding and patches

[branding/bento](../branding/bento) is based on Mozilla Firefox's unofficial
branding layout plus Bento-owned metadata and visual assets. The tracked tree is
synced into the engine by `pnpm run import` (unchanged files keep their
mtimes); it is never generated by the build driver. Firefox upgrades must compare the canonical tree with the new upstream
branding layout. Mozilla-authored files retain their Mozilla Public License
headers, and the repository's [NOTICE](../NOTICE) records required third-party
attribution.

[patches/series.json](../patches/series.json) is the sole source of Firefox patch
order. `pnpm run firefox:patches:apply` applies it to the live engine without
committing. The import wrapper resets prior applications before replaying it.

`pnpm dev` launches Bento without opening Browser Toolbox. Set
`BENTO_JSDEBUGGER=1` when the launch should also start Browser Toolbox; Firefox
may display its remote-debugging connection prompt for that opt-in mode.
