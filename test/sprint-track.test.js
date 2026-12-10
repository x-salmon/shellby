'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { plan, titleOf, prOf, prNum, ticketPattern, searchItems, ciOf } = require('../src/main/pages/sprint-track');
const { branchFacts, morningPrompt, morningSchedule } = require('../src/main/wiring/sprint');

const TODAY = '2026-12-08';
const NOW = Date.parse('2026-12-08T12:00:00Z');
const item = over => ({ id: 'f1', title: 'Retrieval evals', status: 'planned', progress: 0, branch: 'feat/retrieval-evals', pr: '', ...over });
const fact = over => ({ branch: 'feat/retrieval-evals', repo: 'me/app', at: NOW - 1000, ahead: 0, merged: false, pr: null, todos: null, ...over });
const facts = f => ({ [f.branch.toLowerCase()]: f });

test('commits on its branch move a planned item to in progress, and say why', () => {
  const r = plan({ features: [item()], facts: facts(fact({ ahead: 3 })), today: TODAY, now: NOW });
  assert.equal(r.features[0].status, 'doing');
  assert.deepEqual(r.features[0].auto, { level: 1, at: TODAY });
  assert.match(r.changes[0].text, /in progress: 3 commits on feat\/retrieval-evals/);
});

test('an open PR moves it to review and fills in the PR number', () => {
  const r = plan({ features: [item({ status: 'doing' })], facts: facts(fact({ ahead: 2, pr: { number: 476, state: 'open' } })), today: TODAY, now: NOW });
  assert.equal(r.features[0].status, 'review');
  assert.equal(r.features[0].pr, '#476');
});

test('a merged PR finishes it: done, 100%, dated today', () => {
  const r = plan({ features: [item({ status: 'review' })], facts: facts(fact({ pr: { number: 476, state: 'merged' } })), today: TODAY, now: NOW });
  assert.equal(r.features[0].status, 'done');
  assert.equal(r.features[0].progress, 100);
  assert.equal(r.features[0].done_at, TODAY);
});

test('a fresh branch with nothing on it is not taken as merged work', () => {
  const r = plan({ features: [item()], facts: facts(fact({ ahead: 0, merged: true })), today: TODAY, now: NOW });
  assert.equal(r.features[0].status, 'planned');
  assert.equal(r.changes.length, 0);
});

test('a branch merged after work was seen on it finishes the item', () => {
  const r = plan({ features: [item({ status: 'doing', auto: { level: 1, at: '2026-12-01' } })], facts: facts(fact({ ahead: 0, merged: true })), today: TODAY, now: NOW });
  assert.equal(r.features[0].status, 'done');
});

test('a status you set back by hand stays until there is new evidence', () => {
  const back = item({ status: 'doing', auto: { level: 2, at: '2026-12-07' } });
  const same = plan({ features: [back], facts: facts(fact({ ahead: 2, pr: { number: 9, state: 'open' } })), today: TODAY, now: NOW });
  assert.equal(same.features[0].status, 'doing');
  assert.equal(same.changes.length, 0);
  const merged = plan({ features: [back], facts: facts(fact({ pr: { number: 9, state: 'merged' } })), today: TODAY, now: NOW });
  assert.equal(merged.features[0].status, 'done');
});

test('blocked and done items are never moved, and nothing goes backwards', () => {
  const r = plan({
    features: [item({ id: 'a', status: 'blocked' }), item({ id: 'b', status: 'review', branch: 'feat/b' })],
    facts: { ...facts(fact({ pr: { number: 1, state: 'merged' } })), 'feat/b': fact({ branch: 'feat/b', ahead: 4 }) },
    today: TODAY, now: NOW,
  });
  assert.equal(r.features[0].status, 'blocked');
  assert.equal(r.features[1].status, 'review');
});

test("Claude's to-do list on the branch sets the progress, capped short of done", () => {
  const r = plan({ features: [item({ status: 'doing', progress: 10 })], facts: facts(fact({ ahead: 1, todos: { done: 3, total: 4 } })), today: TODAY, now: NOW });
  assert.equal(r.features[0].progress, 75);
  const all = plan({ features: [item({ status: 'doing' })], facts: facts(fact({ ahead: 1, todos: { done: 4, total: 4 } })), today: TODAY, now: NOW });
  assert.equal(all.features[0].progress, 95);
});

test('an item with only a PR number gets its branch linked from the PR', () => {
  const r = plan({ features: [item({ branch: '', pr: '#476', status: 'doing' })], facts: facts(fact({ ahead: 1, pr: { number: 476, state: 'open' } })), today: TODAY, now: NOW });
  assert.equal(r.features[0].branch, 'feat/retrieval-evals');
  assert.equal(r.features[0].status, 'review');
});

test('recent branches in no item are suggested, minus dismissed, merged and old ones', () => {
  const f = {
    'feat/new-thing': fact({ branch: 'feat/new-thing', ahead: 2 }),
    'feat/dismissed': fact({ branch: 'feat/dismissed', ahead: 2 }),
    'feat/merged': fact({ branch: 'feat/merged', ahead: 0, merged: true }),
    'feat/old': fact({ branch: 'feat/old', ahead: 5, at: NOW - 40 * 86400000 }),
    'feat/retrieval-evals': fact({ ahead: 1 }),
  };
  const r = plan({ features: [item()], facts: f, dismissed: ['FEAT/dismissed'], today: TODAY, now: NOW });
  assert.deepEqual(r.suggestions.map(s => s.branch), ['feat/new-thing']);
  assert.equal(r.suggestions[0].title, 'New thing');
});

test('an unchanged plan returns the very same items', () => {
  const it = item({ status: 'doing', auto: { level: 1, at: TODAY } });
  const r = plan({ features: [it], facts: facts(fact({ ahead: 1 })), today: TODAY, now: NOW });
  assert.equal(r.features[0], it);
  assert.equal(r.changes.length, 0);
});

test('helpers: titles from branches, PRs from GitHub, PR numbers from text', () => {
  assert.equal(titleOf('shellby/feat-sprint-plan-page-6cd924'), 'Sprint plan page');
  assert.equal(titleOf('fix/login_bug'), 'Login bug');
  assert.deepEqual(prOf({ number: 5, state: 'closed', merged_at: '2026-12-01', html_url: 'u', head: { ref: 'b' } }), { number: 5, state: 'merged', url: 'u', branch: 'b', sha: '', mergeSha: '' });
  assert.equal(prOf({ state: 'open' }), null);
  assert.equal(prNum('#12'), 12);
  assert.equal(prNum('https://github.com/a/b/pull/34'), 34);
  assert.equal(prNum('ENG-1'), null);
});

test('the morning prompt only touches the Sprint page and never deletes', () => {
  const p = morningPrompt();
  assert.match(p, /page id "sprint"/);
  assert.match(p, /never delete/i);
  assert.ok(p.length < 8000);
});

test('branchFacts reads commits ahead of the main line from a real repo', async t => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-sprint-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1');
  g('add', '.');
  g('commit', '-q', '-m', 'one');
  g('checkout', '-q', '-b', 'feat/x');
  fs.writeFileSync(path.join(dir, 'b.txt'), '2');
  g('add', '.');
  g('commit', '-q', '-m', 'two');
  const list = await branchFacts({ root: dir, name: 'repo', remote: null });
  const x = list.find(f => f.branch === 'feat/x');
  assert.ok(x, 'feat/x is read');
  assert.equal(x.ahead, 1);
  assert.equal(list.some(f => f.branch === 'main'), false);
});

test('tracking off in settings changes nothing', () => {
  const r = plan({ features: [item()], facts: facts(fact({ ahead: 3 })), settings: { autoTrack: false }, today: TODAY, now: NOW });
  assert.equal(r.features[0].status, 'planned');
  assert.equal(r.suggestions.length, 0);
});

test('an item with tracking switched off is left alone but still counts as linked', () => {
  const r = plan({ features: [item({ autoOff: true })], facts: facts(fact({ ahead: 3 })), today: TODAY, now: NOW });
  assert.equal(r.features[0].status, 'planned');
  assert.equal(r.suggestions.length, 0);
});

test('a move records what Undo puts back', () => {
  const r = plan({ features: [item({ status: 'review', progress: 60 })], facts: facts(fact({ pr: { number: 3, state: 'merged' } })), today: TODAY, now: NOW });
  assert.deepEqual(r.changes[0].undo, { status: 'review', progress: 60, done_at: '' });
});

test('when done means released, merged work waits in review until a tag has it', () => {
  const merged = fact({ pr: { number: 3, state: 'merged' } });
  const wait = plan({ features: [item({ status: 'doing' })], facts: facts(merged), settings: { done: 'released' }, today: TODAY, now: NOW });
  assert.equal(wait.features[0].status, 'review');
  assert.match(wait.changes[0].text, /waiting for a release/);
  const out = plan({ features: [wait.features[0]], facts: facts({ ...merged, released: true }), settings: { done: 'released' }, today: TODAY, now: NOW });
  assert.equal(out.features[0].status, 'done');
});

test('the ticket comes from the branch name with the pattern in settings', () => {
  const r = plan({ features: [item({ branch: 'eng-482-cache' })], facts: { 'eng-482-cache': fact({ branch: 'eng-482-cache', ahead: 1 }) }, settings: { ticketPattern: 'ENG-\\d+' }, today: TODAY, now: NOW });
  assert.equal(r.features[0].ticket, 'ENG-482');
  assert.equal(ticketPattern('(['), null);
});

test('the ticket setting takes only a prefix, a separator and digits, never a regex of its own', () => {
  assert.equal(ticketPattern('[A-Z]+-\\d+').exec('feat/abc-12-x')[0], 'abc-12');
  assert.equal(ticketPattern('ENG-\\d+|OPS_\\d+').exec('ops_7-fix')[0], 'ops_7');
  assert.equal(ticketPattern('ENG').exec('eng482-cache')[0], 'eng482');
  assert.equal(ticketPattern('ENG-\\d+').exec('xeng-4'), null, 'not the end of a longer word');
  for (const evil of ['(a+)+$', '(a|aa)+b', '.*.*.*x', 'ENG-\\d+(\\d+)+', 'a|b|c|d|e|f']) assert.equal(ticketPattern(evil), null, evil);
  const t = Date.now();
  ticketPattern('[A-Z]+-\\d+').exec(`${'a'.repeat(50000)}!`);
  assert.ok(Date.now() - t < 200, 'a long branch name never stalls it');
});

test('a failing build shows on the item with when it started, and clears when done', () => {
  const r = plan({ features: [item({ status: 'review' })], facts: facts(fact({ ahead: 1, pr: { number: 2, state: 'open' }, ci: { state: 'failing' } })), today: TODAY, now: NOW });
  assert.equal(r.features[0].ci, 'failing');
  assert.equal(r.features[0].ciSince, TODAY);
  const later = plan({ features: [{ ...r.features[0] }], facts: facts(fact({ ahead: 1, pr: { number: 2, state: 'open' }, ci: { state: 'failing' } })), today: '2026-12-10', now: NOW });
  assert.equal(later.features[0].ciSince, TODAY);
  assert.equal(ciOf({ check_runs: [{ status: 'completed', conclusion: 'failure' }] }), 'failing');
  assert.equal(ciOf({ check_runs: [{ status: 'in_progress' }] }), 'pending');
  assert.equal(ciOf({ check_runs: [{ status: 'completed', conclusion: 'success' }] }), 'passing');
});

test('GitHub search results become review requests and issues', () => {
  const r = searchItems({ items: [{ number: 7, title: 'Fix it', html_url: 'https://github.com/a/b/issues/7', repository_url: 'https://api.github.com/repos/a/b', created_at: '2026-12-01T00:00:00Z' }, { title: 'no number' }] });
  assert.deepEqual(r, [{ repo: 'a/b', number: 7, title: 'Fix it', url: 'https://github.com/a/b/issues/7', at: Date.parse('2026-12-01T00:00:00Z') }]);
});

test('the morning routine follows the working days and time, and read-only mode changes nothing', () => {
  assert.equal(morningSchedule({ workDays: [0, 1, 2, 3, 4], morningTime: '07:30' }), 'weekly sun,mon,tue,wed,thu 07:30');
  assert.equal(morningSchedule({}), 'weekly mon,tue,wed,thu,fri 08:45');
  assert.match(morningPrompt('read'), /don’t change any work items/);
});

test("a pull request from someone's fork never stands for your branch of the same name", async () => {
  const { pullsOf } = require('../src/main/wiring/sprint');
  const pr = (number, repo, merged) => ({ number, state: 'closed', merged_at: merged ? '2026-12-01T00:00:00Z' : null, html_url: `https://github.com/me/app/pull/${number}`, head: { ref: 'feat-cache', sha: 'a'.repeat(40), repo: repo ? { full_name: repo } : null } });
  const gh = { get: async () => [pr(9, 'stranger/app', true), pr(4, 'Me/App', false)] };
  const map = await pullsOf(gh, 'me/app');
  assert.equal(map.get('feat-cache').number, 4, "the fork's merged PR is skipped");
  assert.equal((await pullsOf({ get: async () => [pr(9, null, true)] }, 'me/app')).size, 0, 'a PR whose fork was deleted is skipped too');
});
