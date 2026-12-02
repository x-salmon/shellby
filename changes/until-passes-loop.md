### New
- **Keep going until it passes.** A new workflow step runs Claude, then a check (your tests, a build, a script, or a reviewing Claude's yes), and goes again until the check passes. Each new try, Claude hears what the check reported, in the same conversation, so it fixes what's actually failing instead of guessing. The map draws it as an amber loop, and its node lists every check and what it said.
- **Lessons from loops.** When a loop needed more than one try, Claude writes the rule for the project's CLAUDE.md that would have got it right first time, and it comes as a card in the loop's conversation. Nothing is written until you press Add, and the next run starts out knowing it.
- **Two new templates:** Fix until the tests pass, and Build, review, repeat (one Claude builds, another reviews without touching anything, until it approves).
- **Settings → Code → Loops** caps how many tries any loop may take (5 to start with), and turns lessons on or off.
