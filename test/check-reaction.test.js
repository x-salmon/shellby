// How he takes a test run finishing (src/main/check-reaction.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { reactionOf, HOORAY_AT } = require('../src/main/check-reaction');
const { NAMES } = require('../src/main/flourish');

test('green after red is relief, and a bigger fix is a bigger cheer', () => {
  const one = reactionOf({ status: 'pass', before: 1 });
  assert.deepEqual([one.state, one.flourish, one.line], ['success', 'exhale', 'that one passes now']);
  assert.equal(reactionOf({ status: 'pass', before: HOORAY_AT - 1 }).flourish, 'exhale');
  const many = reactionOf({ status: 'pass', before: HOORAY_AT });
  assert.deepEqual([many.flourish, many.line], ['hooray', `${HOORAY_AT} tests green again`]);
  assert.ok(many.ms > one.ms, 'the big one plays longer');
});

test('green that was never red says nothing: the turn already cheered', () => {
  assert.equal(reactionOf({ status: 'pass' }), null);
  assert.equal(reactionOf({ status: 'pass', before: 0 }), null);
});

test('red is a peek out of his shell, never a scolding', () => {
  const r = reactionOf({ status: 'fail', failing: 2 });
  assert.deepEqual([r.state, r.flourish, r.line], ['error', 'peek', "2 tests red: let's look"]);
  assert.equal(reactionOf({ status: 'fail', failing: 1 }).line, "1 test red: let's look");
});

test('red that is the same as last time is not news, and fewer is progress', () => {
  assert.equal(reactionOf({ status: 'fail', failing: 3, before: 3 }), null);
  assert.equal(reactionOf({ status: 'fail', failing: 1, before: 3 }).line, 'down to 1 red');
  assert.equal(reactionOf({ status: 'fail', failing: 4, before: 3 }).flourish, 'peek');
});

test('a run that proves nothing gets no reaction', () => {
  for (const status of ['timeout', 'error', undefined, 'nonsense']) assert.equal(reactionOf({ status, failing: 2, before: 1 }), null, String(status));
  assert.equal(reactionOf({ status: 'fail', failing: 0 }), null, 'a red run with nothing counted');
  assert.equal(reactionOf(), null);
  assert.equal(reactionOf({ status: 'pass', before: -2 }), null);
  assert.equal(reactionOf({ status: 'pass', before: NaN }), null);
});

test('every flourish it picks is a real one, drawn for its state', () => {
  const css = fs.readFileSync(require.resolve('../src/renderer/shared/crab-anim.css'), 'utf8');
  for (const run of [{ status: 'pass', before: 1 }, { status: 'pass', before: 9 }, { status: 'fail', failing: 1 }]) {
    const r = reactionOf(run);
    assert.ok(NAMES.includes(r.flourish), r.flourish);
    assert.ok(css.includes(`.state-${r.state}.flourish-${r.flourish} `), `${r.flourish} has moves for ${r.state}`);
  }
});
