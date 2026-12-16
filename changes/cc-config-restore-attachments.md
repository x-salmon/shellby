### Fixed
- **A damaged `~/.claude.json` no longer stops every conversation.** Claude Code now restores it from its newest good backup and carries on, in chats and in background jobs alike (Claude Code 2.1.348 and later). A terminal you hand a conversation to keeps your own setting.

### Changed
- Hooks that run when you send a message now see the images and documents sent with it. A test run in Toolbox → Hooks sends a sample screenshot, and a hook Claude drafts for you knows where to find them.
