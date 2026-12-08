---
name: shellby-release
description: Cut and ship a Shellby release on main the documented way (release:cut --wait, review the gathered CHANGELOG, atomic push of main and the tag), or halt a rollout. Use when the user says "release", "cut X.Y.Z", "ship it", "hotfix", or "stop the rollout".
---

# Releasing Shellby

Never do this on a branch, never bump `version` by hand, and never move a tag. A tag that fails to release is fixed by the next patch.

1. **Preflight.**
   - `git switch main` worked, tree clean, `git fetch` and `git status -sb` show main even with origin (push main first if it is ahead and the user agreed).
   - `ls changes/` → list the notes that will be gathered. Untracked notes are skipped: say so.
   - If branches were merged since the last full run, run `npm run e2e:ci` once first.
2. **Preview.** `npm run release:cut -- --dry-run` and show the user the entry and suggested version. Get the version and title (`"Title"` is a short headline in the CHANGELOG's voice). Add `--hotfix` only when it fixes something broken and it's within a week of the last release.
3. **Cut.** `npm run release:cut -- X.Y.Z "Title" --wait`. It waits for CI on main and stops at the first red job: on red, stop, report the job, and do not cut. (`--skip-ci` only if GitHub is unreachable and the user says so.)
4. **Show** `git show --stat HEAD` and the tag, then ask before pushing (it publishes to users).
5. **Push.** `git push --atomic origin main vX.Y.Z`. The release commit is version-only, so CI's pass on its parent counts.
6. Releases roll out in stages by themselves. To halt one: the Rollout workflow with percent 0 (`node scripts/rollout.js` — read its header for the exact arguments first).
