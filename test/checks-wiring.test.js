// Turn checks (wiring/checks.js): "Checking…" is said to the window the
// conversation is in, the panel or its own popped-out one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { EventEmitter } = require('events');
const { installFakeElectron } = require('./helpers/fake-ipc');

installFakeElectron();
// Its project's scripts never run here: checks.js and changes.js stand in.
const stub = (rel, exports) => {
  const key = require.resolve(path.join('../src/main', rel));
  require.cache[key] = { id: key, filename: key, loaded: true, exports };
};
// What the next run finds, for the tests of how the crab takes it.
let next = { status: 'pass', failing: 0 };
let lastRun = null;
stub('checks', {
  detect: () => ['npm test'],
  detectFrom: (info, kind) => (info ? [`npm run ${kind}`] : []),
  trustOf: () => true,
  timeoutMs: () => 1000,
  runAll: (commands, cwd, opts) => { lastRun = { commands, cwd, opts }; return { promise: Promise.resolve({ results: [{ ok: true }], cancelled: false }), cancel: () => {} }; },
  buildVerdict: (_results, { after, root, tree }) => ({ kind: 'checks', commands: [], status: next.status, failing: next.failing, after, root, tree, at: 1 }),
  failingOf: v => ({ count: v?.failing || 0 }),
});
stub('changes', { snapshot: async () => ({ root: 'C:\\repo', tree: 'a'.repeat(40) }) });
const { wireChecks } = require('../src/main/wiring/checks');

function setup(windowOf, { busy = false } = {}) {
  const panel = { name: 'panel' };
  const sent = [];
  const manager = Object.assign(new EventEmitter(), {
    tabs: new Map([['t1', { session: { cwd: 'C:\\repo' } }]]),
    isBusy: () => busy, note: () => {}, changed: () => {},
  });
  const flashed = [];
  const d = {
    flashState: (...args) => flashed.push(args),
    panel, manager, CAPTURE: false, log: { info: () => {} },
    config: { get: () => undefined, set: () => {} },
    send: (win, channel, payload) => sent.push({ win, channel, payload }),
    ...(windowOf ? { tabWindow: windowOf } : {}),
  };
  return { panel, sent, flashed, c: wireChecks(d) };
}

test('a popped-out conversation hears its checks start and finish', async () => {
  const popout = { name: 'popout' };
  const { sent, c } = setup(id => (id === 't1' ? popout : null));
  const r = await c.runChecksFor({ tabId: 't1', root: 'C:\\repo', after: 'b'.repeat(40) });
  assert.equal(r.ok, true);
  const running = sent.filter(s => s.channel === 'checks:running');
  assert.deepEqual(running.map(s => [s.win, s.payload.running]), [[popout, true], [popout, false]]);
});

test('one in the panel hears it there', async () => {
  const { panel, sent, c } = setup(() => null);
  await c.runChecksFor({ tabId: 't1', root: 'C:\\repo', after: 'b'.repeat(40) });
  assert.ok(sent.filter(s => s.channel === 'checks:running').every(s => s.win === panel));
});

const ref = { tabId: 't1', root: 'C:\\repo', after: 'b'.repeat(40) };

test('red, then green: he peeks out of his shell, then breathes out with the real count', async () => {
  const { flashed, c } = setup(null);
  next = { status: 'fail', failing: 4 };
  await c.runChecksFor(ref);
  next = { status: 'pass', failing: 0 };
  await c.runChecksFor(ref);
  assert.deepEqual(flashed.map(f => [f[0], f[2].flourish, f[2].line]), [
    ['error', 'peek', "4 tests red: let's look"],
    ['success', 'hooray', '4 tests green again'],
  ]);
});

test('a run that changes nothing leaves him be', async () => {
  const { flashed, c } = setup(null);
  next = { status: 'pass', failing: 0 };
  await c.runChecksFor(ref);
  next = { status: 'fail', failing: 2 };
  await c.runChecksFor(ref);
  await c.runChecksFor(ref);
  next = { status: 'timeout', failing: 0 };
  await c.runChecksFor(ref);
  assert.equal(flashed.length, 1, 'green first time, the same red twice and a timeout: only the first red shows');
  next = { status: 'pass', failing: 0 };
});

test('a folder on another computer has its checks read and run there', async () => {
  const { c } = setup(() => null);
  const place = { host: 'box', dir: '~/app' };
  const planned = [];
  // setup's d isn't returned: reach the remote service through a fresh one.
  const panel = { name: 'panel' };
  const manager = Object.assign(new EventEmitter(), { tabs: new Map([['t1', { session: { cwd: 'anchor-dir' } }]]), isBusy: () => false, note: () => {}, changed: () => {} });
  const d = {
    panel, manager, CAPTURE: false, log: { info: () => {} }, config: { get: () => undefined, set: () => {} }, send: () => {},
    remoteService: { placeOf: dir => (dir === 'anchor-dir' ? place : null), checkFiles: async p => (p === place ? { files: ['package.json'] } : null), checkPlan: (p, cmd) => { planned.push([p, cmd]); return { file: 'ssh' }; } },
  };
  void c;
  const r = await wireChecks(d).findProblems('t1');
  assert.equal(r.ok, true);
  assert.deepEqual(lastRun.commands, ['npm run problems']);
  lastRun.opts.plan('npm run problems');
  assert.deepEqual(planned, [[place, 'npm run problems']]);
});
