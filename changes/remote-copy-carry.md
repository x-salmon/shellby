### Fixed

- A conversation on another computer moves into its own copy again. Every move there failed with "Claude Code's record of this conversation couldn't be carried into the copy" and stayed in your checkout.
- A command that only reads, such as `grep "a\|b"`, no longer counts as a change because its quotes hold a `|`, `;` or `&`. It runs straight away instead of moving the conversation into a copy.
