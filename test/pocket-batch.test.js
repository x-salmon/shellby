'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { batchKey, planBatch, MAX_BATCH } = require('../src/main/pocket/batch');

const bash = (command, more = {}) => ({ toolName: 'Bash', input: { command }, ...more });
const HERE = 'C:\\work\\app';

test('prompts share a key only when the tool and its whole input match', () => {
  assert.equal(batchKey(bash('npm test'), HERE), batchKey(bash('npm test'), HERE));
  assert.notEqual(batchKey(bash('npm test'), HERE), batchKey(bash('npm test '), HERE));
  assert.notEqual(batchKey(bash('npm test'), HERE), batchKey({ toolName: 'PowerShell', input: { command: 'npm test' } }, HERE));
  assert.notEqual(batchKey(bash('npm test'), HERE), batchKey({ toolName: 'Bash', input: { command: 'npm test', timeout: 5 } }, HERE));
  // The same input written in another order is the same.
  assert.equal(batchKey({ toolName: 'Edit', input: { file_path: 'a', old_string: 'x', new_string: 'y' } }, HERE), batchKey({ toolName: 'Edit', input: { new_string: 'y', old_string: 'x', file_path: 'a' } }, HERE));
});

test('the same command in another folder, copy or helper is not the same prompt', () => {
  const k = batchKey(bash('rm -rf dist'), HERE);
  assert.notEqual(k, batchKey(bash('rm -rf dist'), 'C:\\work\\other'));
  assert.notEqual(k, batchKey(bash('rm -rf dist'), 'C:\\Users\\me\\AppData\\Roaming\\Shellby\\worktrees\\ab\\app'));
  assert.notEqual(k, batchKey(bash('rm -rf dist', { agent: { type: 'test-runner' } }), HERE));
  assert.equal(batchKey(bash('rm -rf dist'), null), null);
  assert.equal(batchKey(bash('rm -rf dist'), ''), null);
});

test('the key is keyed: a plain hash of the input never matches it', () => {
  const k = batchKey(bash('npm test'), HERE);
  assert.match(k, /^[0-9a-f]{24}$/);
  for (const guess of ['Bash\n{"command":"npm test"}', '["Bash","C:\\\\work\\\\app","",{"command":"npm test"}]']) {
    assert.notEqual(k, crypto.createHash('sha256').update(guess).digest('hex').slice(0, 24));
  }
});

test('a question, a plan, a warned prompt, one with a Heads up and one for the desk never get a key', () => {
  assert.equal(batchKey({ toolName: 'AskUserQuestion', input: {} }, HERE), null);
  assert.equal(batchKey({ toolName: 'ExitPlanMode', input: {} }, HERE), null);
  assert.equal(batchKey(bash('node build.js', { runsCreated: ['build.js'] }), HERE), null);
  assert.equal(batchKey(bash('rm -rf dist', { warnings: ['It deletes files.'] }), HERE), null);
  assert.equal(batchKey(bash('x'.repeat(300000)), HERE), null);
  assert.equal(batchKey(null, HERE), null);
});

test('planBatch keeps the ones still waiting and refuses a mixed or unsafe batch', () => {
  const pending = { a: bash('npm test'), b: bash('npm test'), c: bash('npm run lint'), w: bash('node b.js', { runsCreated: ['b.js'] }), h: bash('npm test', { warnings: ['Outside the project.'] }) };
  const of = (_tab, id) => (pending[id] ? { item: pending[id], cwd: HERE } : undefined);
  const p = id => ({ tabId: 't', requestId: id });
  assert.deepEqual(planBatch({ decision: 'deny', prompts: [p('a'), p('b'), p('gone')] }, of), { decision: 'deny', items: [p('a'), p('b')], skipped: 1 });
  assert.match(planBatch({ decision: 'allow', prompts: [p('a'), p('c')] }, of).error, /same thing/);
  assert.match(planBatch({ decision: 'allow', prompts: [p('a'), p('w')] }, of).error, /its own answer/);
  assert.match(planBatch({ decision: 'allow', prompts: [p('a'), p('h')] }, of).error, /its own answer/);
  assert.match(planBatch({ decision: 'always', prompts: [p('a'), p('b')] }, of).error, /not one/);
  assert.match(planBatch({ decision: 'allow', prompts: [p('a'), { tabId: 't' }] }, of).error, /wasn't one/);
  assert.match(planBatch({ decision: 'allow', prompts: Array(MAX_BATCH + 1).fill(p('a')) }, of).error, /between/);
  assert.match(planBatch({ decision: 'allow', prompts: [p('gone'), p('gone2')] }, of).error, /already answered/);
  assert.match(planBatch(null, of).error, /not one/);
});

test('the same prompt sent twice is one, and one is not a batch', () => {
  const of = () => ({ item: bash('npm test'), cwd: HERE });
  const p = { tabId: 't', requestId: 'a' };
  assert.match(planBatch({ decision: 'allow', prompts: [p, p] }, of).error, /between 2/);
  assert.match(planBatch({ decision: 'allow', prompts: [p, p, p] }, of).error, /between 2/);
});

test('the same command in two folders is never one batch', () => {
  const where = { t: HERE, u: 'C:\\work\\other' };
  const of = tabId => ({ item: bash('npm test'), cwd: where[tabId] });
  assert.match(planBatch({ decision: 'allow', prompts: [{ tabId: 't', requestId: 'a' }, { tabId: 'u', requestId: 'b' }] }, of).error, /same thing/);
});
