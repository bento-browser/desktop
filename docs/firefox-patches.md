# Implementing Firefox Patches

This guide covers two workflows:

- adding, changing or removing a Bento patch against Firefox core;
- syncing Bento to a newer upstream Firefox release.

Bento's build driver downloads Firefox, copies Bento source into `engine/`,
applies `patches/**/*.patch`, and invokes Mozilla's `mach` build. Treat
`engine/` as generated working state. The durable Firefox patch source is the
commit stack described by [`patches/series.json`](../patches/series.json),
exported back to `patches/**/*.patch` for standard `git apply` interoperability.

## Rules

1. Prefer `extensions/bento-shell`, `extensions/bento-tools`, or an existing
   `bentoChrome.*` bridge API before editing Firefox core.
2. Keep every Firefox patch small, single-purpose, and independently removable.
3. Keep patch files under the narrowest folder:
   - `patches/core-ui/` for browser UI behavior and native chrome changes;
   - `patches/chrome-layout/` for browser window structure and panel hosts;
   - `patches/window-sync/` for Firefox window/tab state synchronization;
   - `patches/experiments/` for temporary or high-risk build/runtime patches.
4. Update [firefox-core-touchpoints.md](firefox-core-touchpoints.md) in the same
   change whenever a patch changes Firefox core behavior, depends on Firefox
   internals, changes prefs, or changes build/branding integration.
5. Do not land an upstream Firefox sync until all patch conflicts, build
   failures, and touchpoint regression checks have been addressed.

## Patch Stack Commands

```sh
pnpm run firefox:patches:check
pnpm run firefox:patches:materialize
pnpm run firefox:patches:rebase
pnpm run firefox:patches:export
pnpm run firefox:patches:test
```

`check` validates `patches/series.json`, confirms there are no unmanaged
`src/**/*.patch` files, verifies the recorded Firefox base tree, and replays the
full series sequentially in manifest order using Bento's `git apply` arguments.
The manifest records both the originating Git tree and a canonical content hash
so executable-bit differences introduced by platform-specific archive tools do
not weaken source-content validation.

`materialize` creates or resets `bento/patch-stack` from the manifest base and
applies each patch as one commit. It uses the isolated worktree under
`.bento/patch-stack-worktree` so the live generated `engine/` checkout is not
reset.

`rebase` materializes the stack from the old manifest base, rebases it onto the
Firefox version in `bento.json`, and exports the result when the rebase
finishes cleanly. It does not run automatically during `firefox:sync`.

`export` writes each `bento/patch-stack` commit back to the existing manifest
path with `git format-patch`, updates `series.json` base metadata, and replays
the exported series sequentially to verify the result.

## Add, Change Or Remove A Patch

1. Materialize the stack:

   ```sh
   pnpm run firefox:patches:materialize
   ```

   This resets `bento/patch-stack` to one commit per `series` entry and removes
   the worktree it used, so commits that were never exported are dropped from
   the branch. It refuses to run while `.bento/patch-stack-worktree` exists.

2. Check the branch out in a worktree:

   ```sh
   git -C engine worktree add ../.bento/patch-stack-worktree bento/patch-stack
   ```

3. Make the change in that worktree. Export pairs the branch's commits with the
   `series` entries by position, so the branch must hold exactly one commit per
   entry, in `series` order.

   - **Change a patch:** fold the edit into that patch's commit, for example
     with a fixup commit and an autosquash rebase onto the Firefox base. The
     rebase is interactive with a no-op editor because Git before 2.44 ignores
     `--autosquash` without `-i`:

     ```sh
     git -C .bento/patch-stack-worktree add <files>
     git -C .bento/patch-stack-worktree commit --fixup=<commit>
     GIT_SEQUENCE_EDITOR=: git -C .bento/patch-stack-worktree rebase -i --autosquash refs/bento/firefox-base/<version>
     ```

   - **Add a patch:** commit the change, keeping one logical Firefox change per
     commit, then write that commit to the new patch path and add a `series`
     entry with its `path`, `id` and `subject` at the commit's position (last,
     for a commit on top of the branch). Export checks that every entry's file
     exists and is `git format-patch` output before it writes anything, so the
     file cannot start empty:

     ```sh
     git -C .bento/patch-stack-worktree add <files>
     git -C .bento/patch-stack-worktree commit
     git -C .bento/patch-stack-worktree format-patch -1 --stdout HEAD > patches/<area>/<number>-<name>.patch
     ```

   - **Remove a patch:** drop its commit, then delete its patch file and its
     `series` entry. A patch file that no entry lists fails validation.

     ```sh
     git -C .bento/patch-stack-worktree rebase --onto <commit>^ <commit>
     git rm patches/<area>/<number>-<name>.patch
     ```

4. Export, then import and build:

   ```sh
   pnpm run firefox:patches:export
   pnpm run import
   pnpm run build
   ```

   Export rewrites every listed patch file from its commit, updates the `base`
   metadata in `series.json` (it never changes `id` or `subject`), and replays
   the series against the Firefox base.

5. Remove the stack worktree. `materialize` and `rebase` refuse to run while it
   exists:

   ```sh
   git -C engine worktree remove ../.bento/patch-stack-worktree
   ```

6. Update [firefox-core-touchpoints.md](firefox-core-touchpoints.md) with:
   - files or patches touched;
   - Bento functionality enabled by the change;
   - vanilla Firefox surface touched or depended on;
   - why the change cannot stay extension-only;
   - Firefox update risk;
   - future regression checks;
   - rollback or migration notes.

Do not edit generated `engine/` state and stop there. Always export to
`patches/**/*.patch`, re-import, and build.

## One-Command Upstream Sync

Use this when the goal is to bring in the latest Firefox release and its
security updates:

```sh
pnpm run firefox:sync
```

If `bento.json` already names the latest release but the local `engine/` is
older (a checkout from before a version bump), the same command replaces the
engine through the protected path; see
[A stale engine](build-tooling.md#a-stale-engine).

When the target is newer than the version in `bento.json`, obtain its trusted
SHA-256 from Mozilla's per-release
[`SHA256SUMS`](https://archive.mozilla.org/pub/firefox/releases/)
file at `https://archive.mozilla.org/pub/firefox/releases/<target-version>/SHA256SUMS`.
Use the row for
`source/firefox-<target-version>.source.tar.xz` and pass the 64-character digest
for this invocation:

```sh
BENTO_SOURCE_SHA256=<sha256-from-mozilla> pnpm run firefox:sync
```

The driver still verifies the downloaded archive and refuses a missing or
mismatched digest. Before replacing the source, inspect linked engine worktrees:

```sh
git -C engine worktree list --porcelain
```

If one is listed, inspect it with `git -C <worktree> status`, finish or export
any patch/rebase work, then remove it with
`git -C engine worktree remove <worktree>` and retry the sync. For a rebase,
finish conflict resolution and run `pnpm run firefox:patches:export` before
removing its worktree. A successful source replacement preserves the previous
checkout under `.bento/backups/`.

The command runs [scripts/sync-firefox-upstream.sh](../scripts/sync-firefox-upstream.sh).
It performs this sequence:

1. asks Mozilla for the latest Firefox release;
2. updates `engine/` through Bento's protected source-update command when a
   newer version exists;
3. updates `bento.json` and `config/firefox-versions.json`;
4. runs `node scripts/firefox-patch-stack.mjs check --for-import`;
5. builds Bento's privileged extensions;
6. runs `pnpm run import`;
7. runs a Firefox build.

If the patch stack base does not match the target Firefox version, the command
exits before extension build or import. It prints the current patch base, target
Firefox version, and the rebase commands to run.

## Resolve Upstream Sync Failures

1. Start the sync:

   ```sh
   pnpm run firefox:sync
   ```

2. If it reports a stale patch base, rebase the stack:

   ```sh
   pnpm run firefox:patches:rebase
   ```

3. If the rebase stops on conflicts, resolve files in the path printed by the
   helper, then continue:

   ```sh
   git -C <printed-worktree> status
   git -C <printed-worktree> add <files>
   git -C <printed-worktree> rebase --continue
   ```

4. Export, import, and build:

   ```sh
   pnpm run firefox:patches:export
   pnpm run import
   pnpm run build
   ```

Work remaining failures in this order:

1. **Download/update failure**: confirm Mozilla has published the source
   tarball and its SHA-256 entry, then rerun with
   `BENTO_SOURCE_SHA256=<sha256-from-mozilla> pnpm run firefox:sync` when the
   target is newer than `bento.json`.
2. **Linked worktree refusal**: inspect the printed worktree with
   `git -C <worktree> status`, finish or export any patch/rebase work, remove
   it with `git -C engine worktree remove <worktree>`, and rerun the sync.
3. **Patch rebase or replay failure**: inspect the failing commit and upstream
   Firefox file, update the stack, export, and rerun `pnpm run import`.
4. **Build failure**: fix API, build-system, localization, actor registration,
   or pref/schema drift; rerun `pnpm run build`.
5. **Runtime regression**: use the relevant touchpoint checks in
   [firefox-core-touchpoints.md](firefox-core-touchpoints.md); fix the patch or
   remove it if upstream Firefox now provides the behavior directly.

When a patch becomes unnecessary, remove its commit from `bento/patch-stack`,
remove the matching manifest entry, run `pnpm run firefox:patches:export`,
`pnpm run import`, and `pnpm run build`, then update the touchpoint docs.

## Landing Checklist

Before landing a Firefox patch or upstream sync:

1. `pnpm run firefox:patches:check` succeeds.
2. `pnpm run import` succeeds.
3. `pnpm run build` or `pnpm run firefox:sync` succeeds.
4. `config/firefox-versions.json` matches `bento.json` after an upstream sync.
5. `pnpm run firefox:compat:engine` finds every member in the
   [firefox-compat registry](firefox-core-touchpoints.md#private-and-internal-firefox-members)
   in the new `engine/` source.
6. [firefox-core-touchpoints.md](firefox-core-touchpoints.md) is current.
7. All regression checks listed for affected touchpoints have passed.
