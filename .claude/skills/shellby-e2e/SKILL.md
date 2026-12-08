---
name: shellby-e2e
description: Write or fix a Shellby end-to-end check in scripts/e2e-*.js that drives the real app over CDP with the fake CLI, avoiding the known CI traps. Use when adding UI coverage, writing an e2e for a feature, or debugging a flaky/hanging e2e.
---

# Writing a Shellby e2e check

Start by copying the closest existing check (`ls scripts/e2e-*.js`; `scripts/e2e-notes.js` is a good full example). Read `docs/DEVELOPMENT.md` (e2e section) once.

## Must-haves
- **Line 1** is the CI mark: `// ci: <what it covers, short>`. That alone puts it in `npm run e2e:ci`; there is no shared list to edit. Then a comment block on what it checks and `//   node scripts/e2e-<name>.js`.
- Ports from env: `Number(process.env.E2E_CDP_PORT) || <unused port>` (also `E2E_HOOK_PORT`, `E2E_SPARE_PORT`). Its own `SHELLBY_USER_DATA` temp dir, `SHELLBY_FAKE_CLAUDE`, and `SHELLBY_E2E=1`.
- Boot with `scripts/lib/boot.js`; end with `scripts/lib/end-app.js` so no Electron is left behind; poll with an `until()` helper, never fixed sleeps.
- `PASS`/`FAIL` lines via a `check(ok, label)` and a non-zero exit on any fail.

## Traps
- Temp dirs compared with git output: `fs.realpathSync.native(fs.mkdtempSync(...))` (CI 8.3 short paths).
- Screenshots only through `scripts/lib/shot.js` `savePng`.
- Confirm dialogs only through `scripts/lib/dialog.js` `answerDialog`; never a hand-rolled socket + click.
- Motion: CI has reduced motion on; launch with `--force-prefers-no-reduced-motion` to watch animations.
- Sound/speech: set `SHELLBY_MOTION_TEST=1` and pin the mic off: `shellby.dev.life({ what: 'call', on: false })`.
- Counts come from source (`FINDS`, `SETS`, `BITS`, `templates()`), never hardcoded numbers.
- On a Mac the project key is not lower-cased; use the `process.platform` pattern from e2e-notes.

## Run
`node node_modules/electron/install.js` if needed, then `npm run e2e:ci -- <name>`. Run it 3 times when it's new; any flake is a bug in the check or the app.
