// "He looks stuck" (stuck.js): the same tool on the same thing over and over in
// one turn, or busy and silent for a long while. Once a turn, never while a
// prompt waits on you, and a new turn starts the count again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStuckWatch, stuckBody, STUCK_REPEATS, STUCK_QUIET_MS } = require('../src/main/stuck');
const { composeMessage, EVENTS } = require('../src/main/channels/messages');

const tool = (name, detail) => ({ kind: 'tool', name, label: name, detail });

function clock(start = 1_000_000) {
  let at = start;
  return { now: () => at, add: ms => { at += ms; } };
}

test('the same tool on the same thing STUCK_REPEATS times in a turn says so, once', () => {
  const w = createStuckWatch({ now: clock().now });
  w.onItem('t1', { kind: 'user', text: 'go' });
  for (let i = 1; i < STUCK_REPEATS; i++) assert.equal(w.onItem('t1', tool('Bash', 'npm test')), null);
  const s = w.onItem('t1', tool('Bash', 'npm test'));
  assert.deepEqual(s, { tabId: 't1', reason: 'repeat', tool: 'Bash', times: STUCK_REPEATS });
  assert.equal(w.onItem('t1', tool('Bash', 'npm test')), null, 'once a turn');
});

test('different commands, or the same one in another conversation, are not a loop', () => {
  const w = createStuckWatch({ now: clock().now });
  for (let i = 0; i < STUCK_REPEATS * 2; i++) assert.equal(w.onItem('t1', tool('Read', `file${i}.js`)), null);
  for (let i = 0; i < STUCK_REPEATS - 1; i++) { w.onItem('t1', tool('Bash', 'npm test')); w.onItem('t2', tool('Bash', 'npm test')); }
  assert.equal(w.onItem('t1', tool('Bash', 'npm lint')), null);
});

test('a new turn starts the count again, and a finished one forgets it', () => {
  const w = createStuckWatch({ now: clock().now });
  for (let i = 0; i < STUCK_REPEATS - 1; i++) w.onItem('t1', tool('Bash', 'npm test'));
  w.onItem('t1', { kind: 'result', ok: true });
  assert.equal(w.onItem('t1', tool('Bash', 'npm test')), null);
  w.onItem('t1', { kind: 'user', text: 'again' });
  for (let i = 0; i < STUCK_REPEATS - 1; i++) assert.equal(w.onItem('t1', tool('Bash', 'npm test')), null);
  assert.ok(w.onItem('t1', tool('Bash', 'npm test')), 'the new turn can be stuck in its own right');
});

test('busy and silent for STUCK_QUIET_MS says so, once; a prompt waiting on you is not him stuck', () => {
  const c = clock();
  const w = createStuckWatch({ now: c.now });
  w.onItem('t1', { kind: 'user', text: 'go' });
  w.onItem('t2', { kind: 'user', text: 'go' });
  c.add(STUCK_QUIET_MS - 1000);
  assert.deepEqual(w.sweep(['t1', 't2']), []);
  c.add(2000);
  const out = w.sweep(['t1', 't2'], id => id === 't2');
  assert.deepEqual(out, [{ tabId: 't1', reason: 'quiet', minutes: Math.round((STUCK_QUIET_MS + 1000) / 60000) }]);
  assert.deepEqual(w.sweep(['t1', 't2']), [], 'once a turn, and t2 only just stopped waiting');
});

test('anything new keeps it from looking stuck, and a turn no longer busy is dropped', () => {
  const c = clock();
  const w = createStuckWatch({ now: c.now });
  w.onItem('t1', { kind: 'user', text: 'go' });
  c.add(STUCK_QUIET_MS - 1000);
  w.onItem('t1', { kind: 'text', text: 'still at it' });
  c.add(2000);
  assert.deepEqual(w.sweep(['t1']), []);
  assert.deepEqual(w.sweep([]), []);
  c.add(STUCK_QUIET_MS * 2);
  assert.deepEqual(w.sweep(['t1']), [], 'forgotten once it stopped being busy');
});

test('the notification: its own event, off until ticked (like health and ci), and plain words', () => {
  assert.equal(EVENTS.stuck.default, false);
  const m = composeMessage({ kind: 'stuck', project: 'Fix the upload', body: stuckBody({ reason: 'repeat', tool: 'Ran', times: 6 }) });
  assert.equal(m.title, 'He looks stuck in Fix the upload');
  assert.match(m.body, /Ran, 6 times this turn/);
  assert.match(stuckBody({ reason: 'quiet', minutes: 15 }), /Nothing new for 15 minutes/);
});

test('a tool still running is him at work: no "quiet" until its result is in', () => {
  const c = clock();
  const w = createStuckWatch({ now: c.now });
  w.onItem('t1', { kind: 'user', text: 'go' });
  w.onItem('t1', { kind: 'tool', id: 'b1', name: 'Bash', detail: 'npm run build' });
  c.add(STUCK_QUIET_MS * 2);
  assert.deepEqual(w.sweep(['t1']), [], 'the build is still going');
  w.onItem('t1', { kind: 'tool_result', id: 'b1' });
  c.add(STUCK_QUIET_MS + 1000);
  assert.equal(w.sweep(['t1']).length, 1, 'silent after it ended');
});
