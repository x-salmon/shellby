// Time on other computers (src/main/timetrack/remote.js): a folder added under
// Settings > Computers is a project by its stand-in folder here, and its
// commits come over ssh.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const remote = require('../src/main/timetrack/remote');
const gitinfo = require('../src/main/gitinfo');
const tt = require('../src/main/timetrack');
const { TimeTracker } = require('../src/main/timetrack/service');

const ANCHOR = path.resolve(path.sep, 'Shellby', 'remote', 'folders', 'vps', 'app-1a2b3c');
const COPY = path.resolve(path.sep, 'Shellby', 'remote', 'folders', 'vps', 'copy-9f9f9f');
const places = {
  [ANCHOR.toLowerCase()]: { host: 'vps', dir: '/home/me/code/app/', anchor: ANCHOR },
  [COPY.toLowerCase()]: { host: 'vps', dir: '/home/me/.shellby-copies/app-30953a', anchor: COPY, copy: true },
};
const placeOf = dir => places[String(dir).toLowerCase()] || null;

const US = String.fromCharCode(0x1f);
const RS = String.fromCharCode(0x1e);
const rec = (sec, email, subject, body = '') => [String(sec), email, subject, body].join(US) + RS;

test('a folder on another computer is a project by its stand-in, named for the folder and the computer', () => {
  assert.deepEqual(remote.projectFor(placeOf, ANCHOR), { root: ANCHOR, name: 'app (vps)' });
});

test("a copy Shellby made over there, and a folder that isn't over there, are not projects of their own", () => {
  assert.equal(remote.projectFor(placeOf, COPY), null);
  assert.equal(remote.projectFor(placeOf, path.resolve(path.sep, 'code', 'local-app')), null);
  assert.equal(remote.projectFor(() => { throw new Error('boom'); }, ANCHOR), null, 'a failing lookup is no project, not a crash');
});

test('commits over there are read with the same git log as here, and only yours count', async () => {
  const from = Date.UTC(2026, 11, 9);
  const to = from + 24 * 3600 * 1000;
  const calls = [];
  const git = async (place, args, opts) => {
    calls.push({ place, args, opts });
    if (args[0] === 'config') return { ok: true, out: 'me@example.com\n' };
    return { ok: true, out: rec(from / 1000 + 3600, 'me@example.com', 'feat: flying', 'Fly around the map.') + '\n' + rec(from / 1000 + 7200, 'other@example.com', 'theirs') };
  };
  const list = await remote.commitsFor({ placeOf, git }, ANCHOR.toLowerCase(), from, to);
  assert.deepEqual(list, [{ at: from + 3600 * 1000, subject: 'feat: flying', body: 'Fly around the map.' }]);
  const log = calls.find(c => c.args[0] === 'log');
  assert.deepEqual(log.args, gitinfo.commitLogArgs(from, to));
  assert.equal(log.place.dir, '/home/me/code/app/');
  assert.equal(log.opts.timeout, remote.GIT_TIMEOUT_MS);
});

test("a local folder is left to read here, and a computer that can't be reached gives no commits", async () => {
  const git = async () => ({ ok: false, error: "Couldn't reach vps." });
  assert.equal(remote.commitsFor({ placeOf, git }, path.resolve(path.sep, 'code', 'local-app'), 0, 1), null);
  assert.equal(remote.commitsFor({ placeOf, git }, COPY, 0, 1), null);
  assert.deepEqual(await remote.commitsFor({ placeOf, git }, ANCHOR, 0, 1), []);
  assert.deepEqual(await remote.commitsFor({ placeOf, git: async () => { throw new Error('ssh died'); } }, ANCHOR, 0, 1), []);
});

test("the time tracker reads a remote project's commits through deps.commits, and names it from resolve()", async () => {
  const DAY = '2026-12-09';
  const at = new Date(2026, 11, 9, 10).getTime();
  const key = process.platform === 'win32' ? ANCHOR.toLowerCase() : ANCHOR;
  let saved = tt.normalize({ enabled: true });
  const asked = [];
  const t = new TimeTracker({
    config: { get: k => (k === 'timeTracking' ? saved : null), set: v => { if (v.timeTracking) saved = v.timeTracking; } },
    toPanel() {}, now: () => at + 3600 * 1000, front: () => null, idle: () => ({ idleMs: 0, locked: false }), selfPid: 1,
    known: () => [], claudeAt: () => ({ dirs: [ANCHOR] }),
    resolve: async dir => remote.projectFor(placeOf, dir),
    commits: (k, from, to) => { asked.push(k); return k === key ? Promise.resolve([{ at, subject: 'feat: flying', body: 'Fly around.' }]) : null; },
  });
  t.keyOf(ANCHOR);
  await new Promise(r => setImmediate(r));
  assert.equal(t.claudeProject([]), key, 'a busy conversation over there is timed to its project');
  assert.equal(t.nameOf(key), 'app (vps)');
  t.update(tt.credit(tt.ensureProject(t.state, key, t.nameOf(key)), key, 600, at));
  const view = await t.dayView(DAY);
  const line = view.lines.find(l => l.key === key);
  assert.equal(line.name, 'app (vps)');
  assert.deepEqual(line.commits.map(c => [c.subject, c.body]), [['feat: flying', 'Fly around.']]);
  assert.ok(asked.includes(key));
});
