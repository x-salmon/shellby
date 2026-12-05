'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { batchKey, planBatch, MAX_BATCH } = require('../src/main/pocket/batch');

const bash = (command, more = {}) => ({ toolName: 'Bash', input: { command }, ...more });

test('prompts share a key only when the tool and its whole input match', () => {
  assert.equal(batchKey(bash('npm test')), batchKey(bash('npm test')));
  assert.notEqual(batchKey(bash('npm test')), batchKey(bash('npm test ')));
  assert.notEqual(batchKey(bash('npm test')), batchKey({ toolName: 'PowerShell', input: { command: 'npm test' } }));
  assert.notEqual(batchKey(bash('npm test')), batchKey({ toolName: 'Bash', input: { command: 'npm test', timeout: 5 } }));
  // The same input written in another order is the same.
  assert.equal(batchKey({ toolName: 'Edit', input: { file_path: 'a', old_string: 'x', new_string: 'y' } }), batchKey({ toolName: 'Edit', input: { new_string: 'y', old_string: 'x', file_path: 'a' } }));
});

test('a question, a plan, a warned prompt and one for the desk never get a key', () => {
  assert.equal(batchKey({ toolName: 'AskUserQuestion', input: {} }), null);
  assert.equal(batchKey({ toolName: 'ExitPlanMode', input: {} }), null);
  assert.equal(batchKey(bash('node build.js', { runsCreated: ['build.js'] })), null);
  assert.equal(batchKey(bash('x'.repeat(300000))), null);
  assert.equal(batchKey(null), null);
});

test('planBatch keeps the ones still waiting and refuses a mixed or unsafe batch', () => {
  const pending = { 'a': bash('npm test'), 'b': bash('npm test'), 'c': bash('npm run lint'), 'w': bash('node b.js', { runsCreated: ['b.js'] }) };
  const of = (_tab, id) => pending[id];
  const p = id => ({ tabId: 't', requestId: id });
  assert.deepEqual(planBatch({ decision: 'deny', prompts: [p('a'), p('b'), p('gone')] }, of), { decision: 'deny', items: [p('a'), p('b')] });
  assert.match(planBatch({ decision: 'allow', prompts: [p('a'), p('c')] }, of).error, /same thing/);
  assert.match(planBatch({ decision: 'allow', prompts: [p('a'), p('w')] }, of).error, /its own answer/);
  assert.match(planBatch({ decision: 'always', prompts: [p('a'), p('b')] }, of).error, /not one/);
  assert.match(planBatch({ decision: 'allow', prompts: [p('a'), { tabId: 't' }] }, of).error, /wasn't one/);
  assert.match(planBatch({ decision: 'allow', prompts: Array(MAX_BATCH + 1).fill(p('a')) }, of).error, /between/);
  assert.match(planBatch({ decision: 'allow', prompts: [p('gone'), p('gone2')] }, of).error, /already answered/);
  assert.match(planBatch(null, of).error, /not one/);
});
