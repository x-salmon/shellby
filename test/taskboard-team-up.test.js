const { test } = require('node:test');
const assert = require('node:assert/strict');
const { teamUpNote, teamUpRefusal } = require('../src/main/taskboard/team-up');
const { HELPERS_OPEN } = require('../src/main/taskboard/helpers');

const OK = { boardOn: true, selfAware: true, harness: 'claude', local: false, boardTools: true };

test('a Claude conversation with the board on can team up', () => {
  assert.equal(teamUpRefusal(OK), null);
  assert.equal(teamUpRefusal({ ...OK, harness: undefined }), null, 'a tab with no harness is Claude');
});

test('team up is refused, with the setting to change, where it cannot work', () => {
  assert.match(teamUpRefusal({ ...OK, selfAware: false }), /Tell Claude it's running in Shellby/);
  assert.match(teamUpRefusal({ ...OK, boardOn: false }), /task board on/);
  assert.match(teamUpRefusal({ ...OK, harness: 'codex' }), /Claude Code conversations/);
  assert.match(teamUpRefusal({ ...OK, local: true }), /local model/);
  assert.match(teamUpRefusal({ ...OK, boardTools: false }), /started without the task board\. Start a new one/);
});

test("the note asks before any helper starts, and never splits past the helpers' cap", () => {
  const note = teamUpNote();
  assert.ok(note.startsWith('[Shellby:'), "it is marked as Shellby's own words");
  assert.ok(note.trimEnd().endsWith(']'));
  assert.match(note, new RegExp(`2 to ${HELPERS_OPEN} parts`));
  assert.match(note, /AskUserQuestion/);
  assert.match(note, /nothing starts until they pick Start them/);
  assert.ok(note.indexOf('AskUserQuestion') < note.indexOf('post_task'), 'asked before anything is posted');
  assert.match(note, /mcp__shellby__post_task and start: true/);
  assert.match(note, /mcp__shellby__wait_for_tasks/);
  assert.match(note, /do it here yourself/, "it may decline to split work that doesn't split");
});
