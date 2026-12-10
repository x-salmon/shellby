// Repositories in folders on other computers (Settings, Other computers) on the
// Projects list, Sprint and Pages: read over ssh through their stand-ins, named
// as they are there, and never holding up this PC's when that computer is off.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const local = require('../src/main/projects/local');
const leaving = require('../src/main/leaving');
const { Projects } = require('../src/main/projects/service');
const wt = require('../src/main/worktrees/git');

const ANCHOR = path.resolve('anchor-app');

function fakeRemote({ top = '/home/u/app', slow = false } = {}) {
  const calls = [];
  wt.setRemote({
    placeOf: dir => (dir === ANCHOR ? { host: 'box', dir: '/home/u/app' } : null),
    addCopy: () => null,
    git: async (place, args) => {
      calls.push(args);
      if (slow) await new Promise(r => setTimeout(r, 60000).unref());
      if (args.includes('--show-toplevel')) return { ok: true, out: `${top}\n` };
      if (args.includes('get-url')) return { ok: true, out: 'git@github.com:me/app.git\n' };
      if (args.includes('--abbrev-ref')) return { ok: true, out: 'feat/x\n' };
      return { ok: false, error: 'no' };
    },
  });
  return calls;
}

afterEach(() => wt.setRemote(null));

test('a repository there is read with git there, named as it is there', async () => {
  const calls = fakeRemote();
  const r = await local.readRepo(ANCHOR);
  assert.deepEqual(r, { root: ANCHOR, name: 'app', host: 'box', remote: 'me/app', forge: null, branch: 'feat/x' });
  assert.ok(calls.every(a => a[0] === '--no-optional-locks'), 'leaving.js git goes over ssh with its own switches');
});

test('leaving.js git runs there for a stand-in, and answers as it does here', async () => {
  fakeRemote();
  assert.equal(await leaving.git(['-C', ANCHOR, 'rev-parse', '--abbrev-ref', 'HEAD']), 'feat/x\n');
  assert.equal(await leaving.git(['-C', ANCHOR, 'status']), null);
});

test('the list has the repositories there, beside this PC\'s', async () => {
  fakeRemote();
  const p = new Projects({
    config: { get: () => undefined, set: () => {} }, devServers: { view: () => ({}), lastScript: () => null, forRoot: () => [] },
    known: () => [], lastWorked: () => new Map(), github: () => ({ signedIn: false, can: () => false }),
    run: leaving.git, remoteDirs: () => [ANCHOR],
  });
  const repos = await p.localRepos({ force: true });
  assert.deepEqual(repos.map(r => [r.name, r.host]), [['app', 'box']]);
});

test('a computer that is off doesn\'t hold the list up', async () => {
  fakeRemote({ slow: true });
  const p = new Projects({
    config: { get: () => undefined, set: () => {} }, devServers: { view: () => ({}), lastScript: () => null, forRoot: () => [] },
    known: () => [], lastWorked: () => new Map(), github: () => ({ signedIn: false, can: () => false }),
    run: leaving.git, remoteDirs: () => [ANCHOR],
  });
  const t0 = Date.now();
  const repos = await p.localRepos({ force: true });
  assert.deepEqual(repos, []);
  assert.ok(Date.now() - t0 < 15000);
});
