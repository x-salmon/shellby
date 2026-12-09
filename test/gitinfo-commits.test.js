// gitinfo.commitsBetween: your commits in a range, with the start of each body
// for the Time page's write-up (timetrack/daywrite.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const gitinfo = require('../src/main/gitinfo');

function repo() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-commits-')));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'me@example.com');
  git('config', 'user.name', 'Me');
  return { dir, git };
}

test('commitsBetween keeps each body on one line, without its trailers, and leaves bodiless commits as they were', async t => {
  const { dir, git } = repo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git('commit', '-q', '--allow-empty', '-m', 'feat: merge queue', '-m', 'Branches wait their turn\nand rebase first.', '-m', 'Co-Authored-By: Someone <x@example.com>');
  git('commit', '-q', '--allow-empty', '-m', 'fix: badge');
  const list = await gitinfo.commitsBetween(dir, Date.now() - 60 * 60 * 1000, Date.now() + 60 * 1000);
  // Both land in the same second, so their order is git's: compare them by subject.
  assert.deepEqual(list.map(c => [c.subject, c.body]).sort(), [
    ['feat: merge queue', 'Branches wait their turn and rebase first.'],
    ['fix: badge', undefined],
  ]);
});

test("commitsBetween leaves out someone else's commits", async t => {
  const { dir, git } = repo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git('-c', 'user.email=other@example.com', 'commit', '-q', '--allow-empty', '-m', 'theirs');
  git('commit', '-q', '--allow-empty', '-m', 'mine');
  const list = await gitinfo.commitsBetween(dir, Date.now() - 60 * 60 * 1000, Date.now() + 60 * 1000);
  assert.deepEqual(list.map(c => c.subject), ['mine']);
});
