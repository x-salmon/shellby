---
name: shellby-plugin-bump
description: Bump the bundled Claude Code plugin's version in all three places at once (plugin.json, PLUGIN_VERSION, marketplace.json). Use when anything under claude-plugin/ changed on a branch, or when the plugin-version test fails.
---

# Bumping the Shellby plugin version

Only when `claude-plugin/` itself changed (check `git diff --name-only main...HEAD -- claude-plugin`). Once per branch: if the branch already bumped it, don't bump again.

1. Read the current version: `claude-plugin/.claude-plugin/plugin.json` `"version"`.
2. Pick the next: patch for fixes, minor for new tools/hooks/skills. If main has moved past it since the branch started, go one past main's.
3. Set the same value in all three:
   - `claude-plugin/.claude-plugin/plugin.json` → `"version"`
   - `src/main/statusline.js` → `const PLUGIN_VERSION = '...'`
   - `.claude-plugin/marketplace.json` → the plugin's entry `"version"`
4. Verify: `grep -n '"version"' claude-plugin/.claude-plugin/plugin.json .claude-plugin/marketplace.json; grep -n "PLUGIN_VERSION =" src/main/statusline.js` all match, then `npm test`.
5. Remember `claude-plugin/mcp/server.js` has literal control characters: edit it only with the Edit tool and read old diffs with `git diff --text`.
