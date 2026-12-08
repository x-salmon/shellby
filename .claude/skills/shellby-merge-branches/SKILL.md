---
name: shellby-merge-branches
description: Merge several Shellby feature branches into one umbrella branch or main safely, resolving changes/ notes and panel.html, then running the full e2e once before pushing. Use when the user wants to fold sub-branches together (e.g. feat/phone-b, -c, -d into feat/phone-improvements), "merge these branches", or land a batch onto main.
---

# Merging Shellby branches

1. **Confirm the plan.** List the target and the branches in order (`git log --oneline target..branch` for each, with the counts). Ask only if the order or target is unclear.
2. **Clean start.** Working tree must be clean: never stash (the stash stack is shared by every worktree); make a `wip:` commit instead, or stop and ask.
3. **Merge each branch** with `git merge --no-ff <branch>` (message: `Merge branch '<branch>' into <target>`). On conflicts:
   - `src/renderer/panel/panel.html` (built): take either side, then `npm run panel:html` and stage it. Resolve the sources in `src/renderer/panel/html/` instead.
   - `changes/*.md`: both notes are kept; if two branches wrote the same file, combine the bullets under shared headings.
   - `package.json` `version` / `CHANGELOG.md` `## X.Y.Z`: a branch must not have touched them; keep the target's and flag the branch.
   - `test/fixtures/ipc-unchecked.json`: keep the smaller list (it only shrinks).
   - Plugin version triple (`plugin.json`, `PLUGIN_VERSION` in src/main/statusline.js, `.claude-plugin/marketplace.json`): take the highest and make all three match.
   - Anything else: read both sides and merge by intent; never pick a side blindly.
4. After each merge, run the fast checks (`npm run lint`, `npm run typecheck`, `npm test`, in parallel). Stop at the first branch that breaks them and fix that before the next merge.
5. **After the last merge,** run the full `npm run e2e:ci` once (merged branches break each other's checks; a CI round trip is about 5 min). Run in background; report failures by suite.
6. Push only when the user asks. Pushing a new branch uses `-u`.
