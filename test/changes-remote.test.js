// A turn's snapshots, diffs and Undo for a folder on another computer
// (changes.js through remote/service.js): the stand-in here, the git there.
// A fake remote service answers; remote-ssh.test.js runs the scripts themselves.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const changes = require('../src/main/changes');
const wt = require('../src/main/worktrees/git');

const ANCHOR = path.resolve('anchor-app');
const TOP_ANCHOR = path.resolve('anchor-top');
const SHA = 'b'.repeat(40);

function fakeRemote({ top = '/home/u/app', snap = { root: '/home/u/app', tree: SHA, head: null } } = {}) {
  const calls = { git: [], removed: [], index: [] };
  const places = new Map([[ANCHOR, { host: 'box', dir: '~/app' }]]);
  const svc = {
    placeOf: dir => places.get(dir) || null,
    addCopy: (host, dir) => { places.set(TOP_ANCHOR, { host, dir, copy: true }); return TOP_ANCHOR; },
    git: async (place, args, opts) => {
      calls.git.push({ place, args, opts });
      // The stand-in is a folder inside the repository there: git gives a prefix too.
      if (args.includes('--show-toplevel')) return { ok: true, out: `${top}\nsub/\n` };
      return { ok: true, out: '' };
    },
    snapshot: async () => snap,
    removeFiles: async (place, files) => { calls.removed.push({ place, files }); return true; },
    withIndex: async (place, steps) => { calls.index.push({ place, steps }); return `${SHA}\n`; },
  };
  wt.setRemote(svc);
  return calls;
}

afterEach(() => wt.setRemote(null));

test('a snapshot there comes back with its repository\'s stand-in as the root', async () => {
  fakeRemote();
  const snap = await changes.snapshot(ANCHOR);
  assert.deepEqual(snap, { root: TOP_ANCHOR, tree: SHA, head: null });
});

test('too many untracked files there: no snapshot, and the turn says why', async () => {
  fakeRemote({ snap: { skipped: 'too-many' } });
  const info = {};
  assert.equal(await changes.snapshot(ANCHOR, info), null);
  assert.equal(info.skipped, changes.SKIPPED_TOO_MANY);
});

test('the repository\'s root there is found with git there', async () => {
  const calls = fakeRemote();
  assert.equal(await changes.rootOf(ANCHOR), TOP_ANCHOR);
  assert.equal(calls.git[0].place.host, 'box');
  assert.equal(calls.git[0].opts.env.GIT_LITERAL_PATHSPECS, '1');
});

test('a turn\'s own edits there are its, by their path there', () => {
  fakeRemote();
  const touch = changes.newTouch();
  changes.noteTool(touch, { kind: 'tool', name: 'Edit', filePath: '/home/u/app/src/a.js' });
  places(); // the stand-in for the top is known once rootOf or snapshot has met it
  const summary = { root: TOP_ANCHOR, files: [{ path: 'src/a.js', added: 1, removed: 0 }, { path: 'b.js', added: 2, removed: 0 }], added: 3, removed: 0 };
  const scoped = changes.scope(summary, touch);
  assert.deepEqual(scoped.files.map(f => f.path), ['src/a.js']);
});

test('Undo there removes the files the turn made over there, and restores the rest with git there', async () => {
  const calls = fakeRemote();
  places();
  const r = await changes.putBack(TOP_ANCHOR, SHA, [{ path: 'made.js', status: 'A' }, { path: 'edited.js', status: 'M' }]);
  assert.equal(r.ok, true);
  assert.deepEqual(calls.removed[0].files, ['made.js']);
  const restore = calls.git.find(c => c.args.includes('restore'));
  assert.equal(restore.opts.input, 'edited.js');
});

// Makes the top's stand-in known, as a snapshot would.
function places() { wt.remoteService().addCopy('box', '/home/u/app'); }

test('a folder added as ~/app is its own repository\'s stand-in, not a second one', async () => {
  const calls = fakeRemote({ snap: { root: '/home/u/app', tree: SHA, head: null, atTop: true } });
  const snap = await changes.snapshot(ANCHOR);
  assert.equal(snap.root, ANCHOR);
  // And a turn's edits there, named by their full path, are still its own.
  const touch = changes.newTouch();
  changes.noteTool(touch, { kind: 'tool', name: 'Write', filePath: '/home/u/app/x.js' });
  const scoped = changes.scope({ root: ANCHOR, files: [{ path: 'x.js', added: 1, removed: 0 }, { path: 'y.js', added: 1, removed: 0 }], added: 2, removed: 0 }, touch);
  assert.deepEqual(scoped.files.map(f => f.path), ['x.js']);
  void calls;
});
