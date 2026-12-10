# Shellby

A Windows, macOS and Linux desktop app for Claude Code, with a pixel hermit crab who does the work:
Electron, plain JS, no renderer framework. The rules for contributors are in
[CONTRIBUTING.md](CONTRIBUTING.md). Every script, the e2e checks and a map of the
code are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Read those before working
in an area you haven't touched.

## Checks

```powershell
npm run lint
npm run typecheck   # src/preload, src/main and the renderer; not-yet-clean files are in each jsconfig's exclude
npm test            # node:test, a fake Claude CLI stands in for the real one
npm test -- test/x.test.js   # one file: not `node --test`, which leaves its temp folders behind
npm run e2e:ci      # the real app over CDP; `npm run e2e:ci -- queue voice` runs only those
```

CI runs all four on `windows-latest`, and on `macos-latest` and `ubuntu-latest`: the unit tests, the packaged app starting (`mac`, `linux`) and the UI checks (`e2e-mac`, `e2e-linux`). The Mac's gate merges and releases as on Windows; Linux's only report for now. How each Windows piece works on a Mac and on Linux is in [docs/MAC.md](docs/MAC.md) and [docs/LINUX.md](docs/LINUX.md); OS-specific code says which of the three it means (`src/main/platform.js`: "not Windows" isn't "a Mac"), and a unit test of one OS's behaviour skips elsewhere or names its platform. `npm test` needs no Electron binary, but the
e2e scripts do: run `node node_modules/electron/install.js` first.

## Project skills

`.claude/skills/` holds the routines below; use them instead of doing these by hand:
`shellby-check` (only the checks a change needs), `shellby-merge-branches`,
`shellby-release`, `shellby-change-note`, `shellby-ipc`, `shellby-e2e`,
`shellby-plugin-bump`, `shellby-mac-safe`.

## Working in a copy (worktree)

Shellby moves each conversation into its own worktree under
`%APPDATA%\Shellby\worktrees\<id>\<repo>`, which starts with no `node_modules`.
Shellby installs them for you (`npm ci --ignore-scripts`) when the original
checkout has exactly that lockfile installed and every package comes from the
registry. It says so when the conversation moves. If it hasn't, run
`$env:ELECTRON_SKIP_BINARY_DOWNLOAD='1'; npm ci` in the copy. Don't copy or
junction the main checkout's `node_modules`, which is incomplete.

The git stash stack is shared by every worktree. Use a WIP commit instead.

## Versions and the CHANGELOG

- **Never bump `version` or add a `## X.Y.Z` CHANGELOG heading on a branch.** Several
  branches run off the same main at once, and each one claiming the next version
  makes every later merge conflict.
- Instead, describe a user-facing change in a note: `changes/<short-name>.md`, with
  `### New`, `### Fixed`, `### Faster` or `### Changed` sections of bullets in the
  CHANGELOG's own voice. One file per branch, so notes never conflict. See
  [changes/README.md](changes/README.md).
- Releases go out weekly (`--hotfix` for one that fixes something broken sooner) and are
  cut on main, over code CI has passed: merge, push main, then
  `npm run release:cut -- X.Y.Z "Title" --wait` waits for CI on main (stopping at
  the first red job), gathers the notes into the CHANGELOG, bumps the version,
  commits and tags locally. Then `git push --atomic origin main vX.Y.Z`: the
  release commit is version-only, so CI's pass on its parent counts and the
  release skips re-running e2e. A tag that fails to release is never moved: the
  fix ships as the next patch. Releases roll out in stages by themselves; the
  Rollout workflow with percent 0 halts one (`scripts/rollout.js`).
- After merging several branches, run the full `npm run e2e:ci` once before
  pushing: merged branches break each other's checks, and each CI round trip is
  about 5 minutes.

## Commits

`<type>: <description>`, with types feat, fix, perf, refactor, test, docs, chore and
ci. The Releases card and `release:cut` group commits by type, so a subject without
one lands under "Changed" word for word.

## Traps that have bitten before

- **panel.html is built.** Edit the pieces in `src/renderer/panel/html/` (a file per
  screen), then `npm run panel:html`. A test fails while the built file is stale.
- **Line endings are LF.** Edits through Python's text mode on Windows rewrite whole
  files as CRLF. Use the Edit tool, Node `fs`, or `open(..., newline='')`.
  `claude-plugin/mcp/server.js` has literal control characters in a regex, and its
  older commits diff as binary, so read those with `git diff --text`.
- **Temp paths on CI are 8.3 short names** (`C:\Users\RUNNER~1\...`) and git reports
  the long path. Tests that compare paths with git output make their temp dirs with
  `fs.realpathSync.native(fs.mkdtempSync(...))`. The dev PC has no short paths, so
  only CI catches this.
- **CI has reduced motion on.** Motion-gated UI is skipped there. e2e that watches
  animations launches with `--force-prefers-no-reduced-motion`.
- **Unpainted windows never answer `Page.captureScreenshot`.** Capture through
  `scripts/lib/shot.js` (`savePng`), which races the shot against a 10 s wait. The
  crab hung locally whenever a window or game covered his corner (Chromium stops
  painting him, and Shellby itself hides him under a game). Test runs (the fake CLI,
  `SHELLBY_MOTION_TEST`, `SHELLBY_FAKE_HEALTH`, or `SHELLBY_E2E=1`, which `e2e:ci` sets)
  now keep every window painting, skip the cover/game watch and ignore who has the
  mic (`src/main/test-desktop.js`). `SHELLBY_COVER_POLL=1` brings the watch back for
  a check about it (e2e-on-top).
- **Confirm windows close before they answer.** Pressing a button in `dialog.html`
  closes it, sometimes before CDP's reply goes out, and `/json/list` can name one
  that's still loading or already closing. e2e answers them only through
  `scripts/lib/dialog.js` (`answerDialog`), never with its own socket and a
  next-tick click: hand-rolled ones hung `e2e-painter` and flaked `e2e-setup`.
- **The mic reads as a call** on a dev PC with Discord or a game open, and he goes
  silent. e2e that expects speech or sound pins it off:
  `shellby.dev.life({ what: 'call', on: false })` (needs `SHELLBY_MOTION_TEST=1`).
- **A packaged build ignores `SHELLBY_USER_DATA`.** Started by hand it's a real install:
  it writes your real profile and, on Linux, your app-menu entry and `shellby://`
  handler. Check one with `scripts/smoke.js`, which gives it a temp `HOME` (and XDG
  folders), never by running it directly.
- **Linux's `/tmp` is everyone's.** A fixed name of Shellby's there can be taken first
  by another user (a planted link, a folder of theirs). Files shared with Claude
  Code go in `platform.sharedTmp()` (the session's `$XDG_RUNTIME_DIR`); anything
  else in a `mkdtemp` folder.
- **Electron's allocator isn't glibc's.** Inside Electron, memory a C library hands
  out belongs to Chromium's allocator: free it with the process's own `free`
  (`koffi.load(null)`), never `libc.so.6`'s, which aborts. Plain node can't show
  the difference: only the real app does.
- **Electron 44's clipboard is async and W3C-style.** `readImage`, `writeImage` and
  `availableFormats` are gone, and `writeText` returns a promise. Check
  `node_modules/electron/electron.d.ts` before using an Electron API from memory.
- **New IPC handlers that take arguments need a schema** (`src/main/ipc-args.js`, the
  third argument to `ipcMain.handle`). `test/fixtures/ipc-unchecked.json` only shrinks.
  Check for a local `obj`, `list` or `text` helper first: several modules have one.
- **e2e counts come from source** (`FINDS`, `SETS`, `BITS`, `templates()`), never
  hardcoded numbers.
- `claude-plugin/.claude-plugin/plugin.json` has its own version. Bump it together
  with `PLUGIN_VERSION` in `src/main/statusline.js` and the plugin's entry in
  `.claude-plugin/marketplace.json` (a test checks all three match), and only when
  the plugin changes.

## Running the app and probes

- Never move, resize, focus or minimize a window you didn't create and find by pid.
  Never act on `GetForegroundWindow()`: a game often holds it.
- Close every Electron, test runner and helper process you start. Dev runs that
  leave them behind add up to dozens of processes.
- A dev instance with its own `SHELLBY_USER_DATA` runs alongside an installed
  Shellby. `SHELLBY_FAKE_CLAUDE` and `SHELLBY_HOOK_PORT` keep it off the real CLI and
  the live app's hook port.
  `npm run dev:crab` starts one with all three set (`--poses` previews every pose).
