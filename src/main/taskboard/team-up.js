// Team up: the chip under the box that has Claude share one message's work out
// to helper conversations (taskboard/helpers.js) instead of doing it alone.
//
// The chip is the user's say-so for helpers to be considered at all; Claude
// still shows the parts on a question card and starts nothing until the user
// picks "Start them". The note rides with that one message only, unseen in the
// chat (ipc/tabs.js task:send), the way the Plan's notes do.
//
// Pure. test/taskboard-team-up.test.js.
const { HELPERS_OPEN } = require('./helpers');

/**
 * May this conversation team up? -> null, or why not (shown to the user).
 * boardTools: its process was started with the board's tools (they're fixed
 * for a process's life, so turning the board on later doesn't give them).
 */
function teamUpRefusal({ boardOn, selfAware, harness, local, boardTools }) {
  if (!selfAware) return 'Team up needs "Tell Claude it\'s running in Shellby" on in Settings → Claude.';
  if (!boardOn) return 'Team up needs the task board on in Settings → Claude.';
  if (harness && harness !== 'claude') return 'Team up is for Claude Code conversations.';
  if (local) return 'Team up is for conversations on Claude, not a local model.';
  if (!boardTools) return 'This conversation started without the task board. Start a new one to team up.';
  return null;
}

/** What Claude is told, after the user's own words. */
function teamUpNote() {
  return [
    '[Shellby: the user pressed Team up for this message. Share its work out to helper conversations that run at the same time, on the task board:',
    `1. Read enough to split it into 2 to ${HELPERS_OPEN} parts that can be done independently: different files or areas, none waiting on another's unfinished edits. If it doesn't split well (small, or one tightly connected change), say why in a line and do it here yourself instead.`,
    '2. Before starting anything, ask with AskUserQuestion: list each part in a line, with the options "Start them", "Change the split" and "Do it here instead". Helpers spend the user\'s plan, so nothing starts until they pick Start them.',
    '3. Once they do, post each part with mcp__shellby__post_task and start: true. Its detail must stand alone: the goal, the files, how to check it, and to commit its work on its own branch.',
    '4. Call mcp__shellby__wait_for_tasks with their ids, again until every one is done or failed. Then git merge each helper\'s branch into this one, fix any clash, run the project\'s checks, and say what each part did.]',
  ].join('\n');
}

module.exports = { teamUpNote, teamUpRefusal };
