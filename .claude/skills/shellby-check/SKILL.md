---
name: shellby-check
description: Run exactly the Shellby checks a change needs (lint, typecheck, unit tests, the affected e2e suites), rebuilding panel.html first and cleaning up Electron afterwards. Use before every commit or push in Shellby, and whenever the user says "check it", "run the tests", "is this ready", or "does CI pass".
---

# Shellby checks, only the ones that matter

1. **Plan.** `node .claude/skills/shellby-check/affected.js [base]` (base defaults to the merge-base with main; uncommitted and untracked files count). It prints JSON: `files`, `panelHtml`, `plugin`, `changeNote`, `e2e` (picked suites), `fullE2e`, `reasons`.
2. **Prepare.**
   - `panelHtml` true → `npm run panel:html` first (a test fails on a stale panel.html).
   - `plugin` true → run the `shellby-plugin-bump` skill.
   - No `node_modules` → `$env:ELECTRON_SKIP_BINARY_DOWNLOAD='1'; npm ci`. Before any e2e, `node node_modules/electron/install.js` if `node_modules/electron/dist` is missing.
3. **Fast checks, in parallel** (separate tool calls in one message): `npm run lint`, `npm run typecheck`, `npm test`. Run all three to the end even if one fails, and report every failure together.
4. **e2e.** Only when the fast checks pass and runtime code changed (not docs/notes only):
   - `fullE2e` true → `npm run e2e:ci` (run in background, about 25+ min).
   - Otherwise → `npm run e2e:ci -- <names without the e2e- prefix>`. If the list is empty, say none were picked and why.
5. **Clean up.** Kill any `electron.exe` / node test processes this run started (match by command line containing this worktree's path; never touch the user's installed Shellby).
6. **Report** a short table: check | result | time, failures with the first relevant lines, and whether a `changes/` note is missing for a user-facing change (`changeNote` false) → offer `shellby-change-note`.

## When something fails
- Fix the implementation, not the test, unless the test is wrong.
- Path compares failing only on CI → temp dirs need `fs.realpathSync.native(fs.mkdtempSync(...))`.
- A hung screenshot → use `scripts/lib/shot.js` `savePng`. A hung dialog → `scripts/lib/dialog.js` `answerDialog`.
- A flaky e2e: rerun that single suite once; if it passes on rerun, say so plainly instead of calling it green.
