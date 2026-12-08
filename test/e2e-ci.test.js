// scripts/e2e-ci.js: which checks a run picks. CI splits them into shards
// across machines, so a check that lands in no shard would never run at all.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const os = require('os');
const { SUITE, PORT_ENVS, discover, pick, balance, reap, reapScript, verdict, repeatOf, freePortEnv } = require('../scripts/e2e-ci');

test('a script is a check when its first line is a "// ci:" mark, and only then', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-e2e-ci-'));
  try {
    fs.writeFileSync(path.join(dir, 'e2e-b.js'), '// ci: the b screen\nconsole.log(1);\n');
    fs.writeFileSync(path.join(dir, 'a-check.js'), '// ci: a\n');
    fs.writeFileSync(path.join(dir, 'e2e-manual.js'), '// Needs a real Claude account.\n// ci: not on the first line\n');
    fs.writeFileSync(path.join(dir, 'e2e-empty.js'), '// ci: \n');
    fs.writeFileSync(path.join(dir, 'notes.md'), '// ci: not a script\n');
    assert.deepEqual(discover(dir), ['a-check', 'e2e-b']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the suite is the marked scripts in scripts/', () => {
  assert.ok(SUITE.includes('e2e-queue') && SUITE.includes('ui-regressions'));
  assert.ok(!SUITE.includes('e2e-ci') && !SUITE.includes('e2e-on-top'), 'the runner, and a check that needs the desktop to itself, are not');
});

test('every check is in exactly one shard, whatever the number of shards', () => {
  for (const n of [1, 2, 3, 4, 7]) {
    const shards = Array.from({ length: n }, (_, i) => pick(SUITE, [`--shard=${i + 1}/${n}`]).suite);
    assert.deepEqual(shards.flat().sort(), [...SUITE].sort(), `${n} shards`);
  }
});

// By name, one shard ran 7.2 minutes while another was done in 3.6.
test('shards are split by how long their checks take, slowest first', () => {
  const times = { a: 90, b: 40, c: 30, d: 20, e: 10 };
  assert.deepEqual(balance(Object.keys(times), 2, times), [['a', 'e'], ['b', 'c', 'd']], '100s and 90s');
  assert.deepEqual(balance(['x', 'y', 'z'], 3, {}), [['x'], ['y'], ['z']], 'no times: one each, by name');
  assert.deepEqual(balance(['a', 'new'], 2, { a: 5 }), [['a'], ['new']], 'a check with no time yet counts as a typical one');
  assert.deepEqual(balance(['b', 'a'], 1, {}), [['a', 'b']], 'a shard runs its checks by name');
});

test("the real suite's six shards come out close in time", () => {
  const times = require('../scripts/e2e-times.json');
  const secs = SUITE.map(c => times[c]).filter(Number.isFinite);
  const loads = balance(SUITE, 6).map(s => s.reduce((n, c) => n + (times[c] || 0), 0));
  assert.ok(Math.max(...loads) - Math.min(...loads) <= Math.max(...secs), `within one check: ${loads.map(Math.round)}`);
});

test('names narrow the run first, then the shard splits what is left', () => {
  assert.deepEqual(pick(SUITE, ['queue']).suite, ['e2e-queue']);
  const stickers = pick(SUITE, ['stickers']).suite;
  const halves = [1, 2].map(i => pick(SUITE, ['stickers', `--shard=${i}/2`]).suite);
  assert.deepEqual(halves.flat().sort(), [...stickers].sort());
});

test('a shard that makes no sense, or a name that matches nothing, is refused', () => {
  for (const bad of ['--shard=0/4', '--shard=5/4', '--shard=2', '--shard']) assert.match(pick(SUITE, [bad]).error, /use --shard=i\/n/, bad);
  assert.match(pick(SUITE, ['nothing-like-this']).error, /No checks match/);
  assert.match(pick(SUITE, ['queue', '--shard=2/2']).error, /leaves this shard none to run/);
});

test('the clean-up walks only the check\'s own tree, from processes started since it began', () => {
  const ps = reapScript({ rootPid: 4242, sinceMs: 1760000000000 });
  assert.match(ps, /FromUnixTimeMilliseconds\(1760000000000\)/);
  assert.match(ps, /\$keep\.Add\(4242\)/);
  assert.match(ps, /\$keep\.Remove\(4242\)/, 'the check itself is gone already');
  assert.doesNotMatch(ps, /Name = /, 'nothing is matched by name alone, so no one else\'s Electron or node');
  assert.ok(ps.includes(path.resolve(__dirname, '..') + path.sep), 'and only what runs from this checkout');
});

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('what a finished check left running is stopped', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const started = Date.now();
  // A stand-in for a check: it starts a helper that outlives it, says its pid, and exits.
  const orphan = "const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},60000)',process.argv[1]],{detached:true,stdio:'ignore'});c.unref();console.log(c.pid)";
  // The helper names a file of this checkout, as the fake Claude CLI does.
  const r = spawnSync(process.execPath, ['-e', orphan, path.join(__dirname, 'fixtures', 'fake-claude.js')], { encoding: 'utf8' });
  const helper = Number(r.stdout.trim());
  assert.ok(alive(helper), 'the helper outlived its check');
  try {
    assert.equal(reap(r.pid, started), 1);
    const deadline = Date.now() + 5000;
    while (alive(helper) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    assert.equal(alive(helper), false);
  } finally { if (alive(helper)) process.kill(helper); }
});

test('a leftover that is not this checkout\'s is left alone, even in the tree', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const started = Date.now();
  const orphan = "const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{detached:true,stdio:'ignore'});c.unref();console.log(c.pid)";
  const r = spawnSync(process.execPath, ['-e', orphan], { encoding: 'utf8', cwd: require('os').tmpdir() });
  const helper = Number(r.stdout.trim());
  try {
    assert.equal(reap(r.pid, started), 0);
    assert.ok(alive(helper));
  } finally { if (alive(helper)) process.kill(helper); }
});

test('every check in the suite is a script that exists', () => {
  for (const name of SUITE) assert.ok(fs.existsSync(path.join(__dirname, '..', 'scripts', `${name}.js`)), name);
});

test('a check that passes and fails on the same code is flaky; all one way is a pass or a fail', () => {
  assert.equal(verdict([true, true, true]), 'pass');
  assert.equal(verdict([false, false]), 'fail');
  assert.equal(verdict([true, false, true]), 'flaky');
  assert.equal(verdict([false, true]), 'flaky');
  assert.equal(verdict([]), 'fail', 'nothing run is never a pass');
});

test('--repeat takes a number from 1 to 20, and is 1 without it', () => {
  assert.deepEqual(repeatOf(['queue']), { repeat: 1 });
  assert.deepEqual(repeatOf(['--repeat=3']), { repeat: 3 });
  for (const bad of ['--repeat', '--repeat=0', '--repeat=21', '--repeat=3; calc', '--repeat=x']) assert.ok(repeatOf([bad]).error, bad);
});

test('each check gets distinct free ports, one per name', () => {
  const env = freePortEnv();
  assert.deepEqual(Object.keys(env), PORT_ENVS);
  const ports = Object.values(env).map(Number);
  assert.equal(new Set(ports).size, ports.length);
  for (const p of ports) assert.ok(Number.isInteger(p) && p > 0 && p < 65536, String(p));
});

// Two runs at once (two worktrees, parallel agents) collided on checks' fixed
// ports. Every check takes its ports from the runner, falling back to its own
// only when run by hand.
test('no check launches the app on a port the runner did not give it', () => {
  const offenders = [];
  for (const name of SUITE) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', `${name}.js`), 'utf8');
    const lines = src.split('\n');
    const bad = lines.filter(l => /^const\s+(?:ROOT\s*=[^,]*,\s*)?(PORT|HOOK_PORT|HOOK|CDP)\s*=\s*'?\d+'?\s*;/.test(l)
      || /SHELLBY_HOOK_PORT:\s*'\d+'/.test(l)
      // =0 asks the OS for a free port, which can't collide (a check's own second browser uses it).
      || /remote-debugging-port=[1-9]/.test(l));
    if (bad.length) offenders.push(`${name}: ${bad[0].trim()}`);
  }
  assert.deepEqual(offenders, [], 'use Number(process.env.E2E_CDP_PORT) || N, E2E_HOOK_PORT or E2E_SPARE_PORT');
});

test('a failed check is annotated with its last lines, escaped for a workflow command', () => {
  const { failureAnnotation } = require('../scripts/e2e-ci');
  const out = [...Array.from({ length: 40 }, (_, i) => `line ${i}`), '', 'FAIL: 100% wrong\r'].join('\n');
  const a = failureAnnotation('e2e-queue: x', out);
  assert.match(a, /^::error title=e2e e2e-queue {2}x failed::/);
  assert.ok(!a.includes('\n') && !a.includes('\r'), 'one line');
  assert.ok(a.endsWith('FAIL: 100%25 wrong'), a.slice(-40));
  assert.ok(!a.includes('line 24%0A') && a.includes('line 26%0A'), 'only the last lines');
  const early = failureAnnotation('e2e-c', ['FAIL  early one', ...Array.from({ length: 30 }, (_, i) => `PASS ${i}`)].join('\n'));
  assert.ok(early.includes('::FAIL  early one%0A...%0APASS 15'), 'an early FAIL leads, before the tail');
  assert.match(failureAnnotation('e2e-b', ''), /::\(no output\)$/);
});

test('a "// ci(alone):" check is in the suite, and marked to run by itself', () => {
  const { discoverAlone } = require('../scripts/e2e-ci');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-e2e-ci-'));
  try {
    fs.writeFileSync(path.join(dir, 'e2e-a.js'), '// ci: shares the machine\n');
    fs.writeFileSync(path.join(dir, 'e2e-b.js'), '// ci(alone): watches the real desktop\n');
    assert.deepEqual(discover(dir), ['e2e-a', 'e2e-b']);
    assert.deepEqual([...discoverAlone(dir)], ['e2e-b']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('--jobs is 1 on CI and up to 8 by hand, fewer on a small PC, and takes 1 to 16', () => {
  const { jobsOf } = require('../scripts/e2e-ci');
  assert.deepEqual(jobsOf([], { onCi: true, cores: 32 }), { jobs: 1 });
  assert.deepEqual(jobsOf([], { onCi: false, cores: 32 }), { jobs: 8 });
  assert.deepEqual(jobsOf([], { onCi: false, cores: 8 }), { jobs: 2 });
  assert.deepEqual(jobsOf([], { onCi: false, cores: 2 }), { jobs: 1 });
  assert.deepEqual(jobsOf(['--jobs=6'], { onCi: true, cores: 4 }), { jobs: 6 });
  for (const bad of ['--jobs', '--jobs=0', '--jobs=17', '--jobs=x']) assert.ok(jobsOf([bad]).error, bad);
});

test('checks start slowest first, the alone ones after the rest', () => {
  const { order } = require('../scripts/e2e-ci');
  const times = { a: 5, b: 50, c: 20, d: 90 };
  assert.deepEqual(order(['a', 'b', 'c', 'd', 'e'], new Set(['d']), times), { shared: ['b', 'c', 'a', 'e'], alone: ['d'] });
});
