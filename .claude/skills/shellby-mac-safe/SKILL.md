---
name: shellby-mac-safe
description: Check a Shellby diff for code that would break or misbehave on macOS (Windows-only APIs, paths, shells, tests without a platform skip). Use before pushing changes that touch src/main, scripts or tests, when the e2e-mac or mac CI job fails, or when the user asks "does this work on Mac".
---

# Mac-safety pass for a Shellby diff

Read `docs/MAC.md` first (what each Windows piece does on a Mac, and what isn't on a Mac yet).

1. `git diff main...HEAD` plus uncommitted changes, limited to `src/`, `scripts/`, `test/`.
2. Flag any of these that isn't behind `process.platform === 'win32'` (or a module only loaded on Windows):
   - `powershell`, `cmd /c`, `.exe`, `where.exe`, `reg`, `wmic`, `schtasks`, `taskkill`, `tasklist`
   - `%APPDATA%`, `process.env.APPDATA`/`LOCALAPPDATA`/`USERPROFILE`, drive letters, hardcoded `\\` separators (use `path.join`)
   - Windows-only native modules or Win32 window calls; `GetForegroundWindow` is banned everywhere
   - Lower-casing paths for keys (Windows only)
   - `shell: true` with quoting that only cmd understands
3. Tests: a unit test of Windows-only behaviour needs `{ skip: process.platform !== 'win32' && 'Windows-only: <why>' }` (see test/claude-install.test.js). A Mac-only one mirrors it.
4. Report each finding as `file:line`, why it breaks on a Mac, and the fix; apply the fixes if the user agrees. Say plainly if nothing was found.
