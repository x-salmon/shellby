---
name: shellby-change-note
description: Write the branch's changes/<name>.md release note from its diff, in the CHANGELOG's voice. Use when a Shellby branch makes a user-facing change, when the user says "add a change note", "write the release note", or before opening a PR or merging a feature branch.
---

# Writing a Shellby change note

1. Read `changes/README.md` and the top two entries of `CHANGELOG.md` for the voice.
2. See what changed: `git log --oneline main..HEAD` and `git diff --stat main...HEAD`; read the diffs of user-facing files (renderer, main features, plugin). Skip tests, CI, refactors and docs: those get no note.
3. One file per branch: `changes/<branch name without the feat/ or fix/ prefix>.md`. If it exists, update it rather than adding a second one.
4. Format:
   ```markdown
   ### New
   - **The headline.** A sentence or two on what it does for them.
   ### Fixed
   - **What was wrong, now right.** How it shows up for them.
   ```
   Headings: `### New`, `### Fixed`, `### Faster`, `### Changed`, only those that apply. Short, friendly, concrete; written for people who use Shellby, not developers. No file names, function names, or ticket numbers.
5. Never touch `package.json` `version` or add a `## X.Y.Z` heading.
6. Commit it (`docs: change note for <topic>`): only tracked notes are gathered at release.
