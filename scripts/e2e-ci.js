// The end-to-end checks that CI can run: no Claude account, no GitHub sign-in,
// no network. Each one drives the real app over CDP with the fake Claude CLI,
// so this is the only automated coverage the renderer and main's wiring get.
//
//   node scripts/e2e-ci.js              all of them
//   node scripts/e2e-ci.js queue voice  just the ones whose name contains these
//   node scripts/e2e-ci.js --shard=2/6  the second of six shards that take about as long
//   node scripts/e2e-ci.js --jobs=6     six at once (run by hand: up to 8 by default; on CI: 1)
//
// Several run at once: each check has its own profile, temp folder and ports
// (freePortEnv), so they don't meet. A check that watches the real desktop is
// marked `// ci(alone):` and runs by itself after the rest. CI also splits the
// checks across machines with --shard.
//
// A script is one of these checks when its first line says what it covers:
// `// ci: queued messages: queue, edit, drain, stop`. Each check names itself,
// so adding one touches no shared list that every branch would merge over.
// Everything else in scripts/ needs a real Claude account, a real GitHub or the
// live registry, and stays a manual check (see docs/DEVELOPMENT.md).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scratchTmp } = require('./lib/scratch-tmp');

const CI_MARK = /^\/\/ ci(\(alone\))?: \S/;

const firstLine = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n', 1)[0];
const scriptsIn = dir => fs.readdirSync(dir).filter(f => f.endsWith('.js') && f !== path.basename(__filename));

/** The checks in `dir`: scripts whose first line is a `// ci:` mark, by name. Sorted, so every machine shards alike. */
function discover(dir = __dirname) {
  return scriptsIn(dir)
    .filter(f => CI_MARK.test(firstLine(dir, f)))
    .map(f => f.slice(0, -3))
    .sort();
}

/** The checks in `dir` marked `// ci(alone):`, which never share the machine with another. */
function discoverAlone(dir = __dirname) {
  return new Set(scriptsIn(dir).filter(f => CI_MARK.exec(firstLine(dir, f))?.[1]).map(f => f.slice(0, -3)));
}
const SUITE = discover();
const ALONE = discoverAlone();

const TIMEOUT_MS = 5 * 60 * 1000;

// Seconds each check took on CI (scripts/e2e-times.js writes it), to split the
// shards by time: by name, one ran 7.2 minutes while another was done in 3.6.
const TIMES = (() => { try { return require('./e2e-times.json'); } catch { return {}; } })();

/**
 * Splits checks into n shards that take about as long: the slowest first, each
 * onto the shard with the least so far. A check with no time yet counts as a
 * typical one. Ties go by name, so every machine splits alike. Pure.
 */
function balance(checks, n, times = TIMES) {
  const known = checks.map(c => times[c]).filter(Number.isFinite).sort((a, b) => a - b);
  const typical = known.length ? known[Math.floor(known.length / 2)] : 1;
  const secs = c => (Number.isFinite(times[c]) ? times[c] : typical);
  const shards = Array.from({ length: n }, () => ({ checks: [], secs: 0 }));
  for (const c of [...checks].sort((a, b) => secs(b) - secs(a) || (a < b ? -1 : a > b ? 1 : 0))) {
    const s = shards.reduce((min, x) => (x.secs < min.secs ? x : min));
    s.checks.push(c);
    s.secs += secs(c);
  }
  return shards.map(s => s.checks.sort());
}

/**
 * The checks to run: those whose name contains a word asked for (all, with
 * none), then, with --shard=i/n, the ith of n shards balanced by how long each
 * check takes on CI (balance).
 * -> { suite } | { error }. Pure.
 */
function pick(all, args, times = TIMES) {
  const wanted = args.filter(a => !a.startsWith('-'));
  const shardArg = args.find(a => a.startsWith('--shard'));
  const m = shardArg && /^--shard=(\d+)\/(\d+)$/.exec(shardArg);
  if (shardArg && (!m || +m[1] < 1 || +m[1] > +m[2])) return { error: `${shardArg}: use --shard=i/n, with i from 1 to n` };
  const matched = wanted.length ? all.filter(s => wanted.some(w => s.includes(w))) : all;
  if (!matched.length) return { error: `No checks match ${wanted.join(', ')}. Known: ${all.join(', ')}` };
  const suite = m ? balance(matched, +m[2], times)[+m[1] - 1] : matched;
  // Green with nothing run would read as a pass.
  if (!suite.length) return { error: `${shardArg} of ${matched.length} check${matched.length === 1 ? '' : 's'} leaves this shard none to run` };
  return { suite };
}

/**
 * PowerShell that stops what a check left running: every process descended
 * from the check's own (`rootPid`, gone by now), started since `sinceMs`. A
 * check that times out is killed alone, and its Electron and helpers carry on,
 * dozens of them by the end of a run. Windows keeps an orphan's parent pid, so
 * the tree can still be walked; the start time keeps most reused pids out of
 * it. In case one gets in anyway, a process is only stopped if it's also this
 * checkout's: its program is in the checkout (Electron, in node_modules), or
 * it's node running one of the checkout's files (the fake Claude CLI). Prints
 * the pids it stopped. Pure.
 */
function reapScript({ rootPid, sinceMs, root = path.join(__dirname, '..') }) {
  const q = s => `'${String(s).replace(/'/g, "''")}'`;
  return [
    `$since = [DateTimeOffset]::FromUnixTimeMilliseconds(${Number(sinceMs)}).LocalDateTime`,
    `$root = ${q(path.resolve(root) + path.sep)}`,
    '$all = @(Get-CimInstance Win32_Process | Where-Object { $_.CreationDate -ge $since })',
    '$keep = New-Object System.Collections.Generic.HashSet[int]',
    `[void]$keep.Add(${Number(rootPid)})`,
    'for ($i = 0; $i -lt 8; $i++) { foreach ($p in $all) { if ($keep.Contains([int]$p.ParentProcessId)) { [void]$keep.Add([int]$p.ProcessId) } } }',
    `[void]$keep.Remove(${Number(rootPid)})`,
    '$ours = { param($p) ($p.ExecutablePath -and $p.ExecutablePath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) -or',
    '  ($p.Name -eq \'node.exe\' -and $p.CommandLine -and $p.CommandLine.IndexOf($root, [StringComparison]::OrdinalIgnoreCase) -ge 0) }',
    'foreach ($p in $all) { if ($keep.Contains([int]$p.ProcessId) -and (& $ours $p)) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; $p.ProcessId } }',
  ].join('\n');
}

/**
 * What a check's runs add up to: 'pass' when every run passed, 'fail' when
 * none did, 'flaky' when it went both ways on the same code. Pure.
 */
function verdict(oks) {
  if (!oks.length) return 'fail';
  if (oks.every(Boolean)) return 'pass';
  return oks.some(Boolean) ? 'flaky' : 'fail';
}

/** --repeat=N: run each check N times to find flaky ones (1, with none). -> { repeat } | { error }. Pure. */
function repeatOf(args) {
  const a = args.find(x => x.startsWith('--repeat'));
  if (!a) return { repeat: 1 };
  const m = /^--repeat=(\d+)$/.exec(a);
  if (!m || +m[1] < 1 || +m[1] > MAX_REPEAT) return { error: `${a}: use --repeat=N, with N from 1 to ${MAX_REPEAT}` };
  return { repeat: +m[1] };
}
const MAX_REPEAT = 20;

// Each check is an Electron of four or five processes plus the fake CLI: past
// about one per four cores they slow each other down more than they gain.
const LOCAL_JOBS = 8;
const CORES_PER_JOB = 4;
const MAX_JOBS = 16;

/**
 * --jobs=N: how many checks run at once. Without it, 1 on CI (a 4-core runner,
 * split by --shard instead) and up to LOCAL_JOBS by hand, fewer on a small PC.
 * -> { jobs } | { error }. Pure.
 */
function jobsOf(args, { onCi = false, cores = 1 } = {}) {
  const a = args.find(x => x.startsWith('--jobs'));
  if (!a) return { jobs: onCi ? 1 : Math.max(1, Math.min(LOCAL_JOBS, Math.floor(cores / CORES_PER_JOB))) };
  const m = /^--jobs=(\d+)$/.exec(a);
  if (!m || +m[1] < 1 || +m[1] > MAX_JOBS) return { error: `${a}: use --jobs=N, with N from 1 to ${MAX_JOBS}` };
  return { jobs: +m[1] };
}

/**
 * The order to start checks in: the slowest first, so a long one isn't the
 * last to begin while the others sit idle; the `alone` ones after all the
 * rest. Ties by name. Pure.
 */
function order(checks, alone = new Set(), times = TIMES) {
  const secs = c => (Number.isFinite(times[c]) ? times[c] : 0);
  const bySlowest = list => [...list].sort((a, b) => secs(b) - secs(a) || (a < b ? -1 : a > b ? 1 : 0));
  return { shared: bySlowest(checks.filter(c => !alone.has(c))), alone: bySlowest(checks.filter(c => alone.has(c))) };
}

// Each check gets free ports fetch can reach (E2E_CDP_PORT, E2E_HOOK_PORT,
// E2E_SPARE_PORT; lib/open-port.js), so two runs at once (two worktrees, two agents) never meet
// on a check's fixed port. A check run by hand falls back to its own.
const PORT_ENVS = ['E2E_CDP_PORT', 'E2E_HOOK_PORT', 'E2E_SPARE_PORT'];
const OPEN_PORT_JS = path.join(__dirname, 'lib', 'open-port.js');

/** Distinct free ports, one per PORT_ENVS name, as env. {} when they can't be had (the checks' own ports then). */
function freePortEnv() {
  const r = spawnSync(process.execPath, [OPEN_PORT_JS, String(PORT_ENVS.length)], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  const ports = String(r.stdout || '').trim().split(/\s+/).map(Number);
  if (ports.length !== PORT_ENVS.length || !ports.every(p => Number.isInteger(p) && p > 0)) return {};
  return Object.fromEntries(PORT_ENVS.map((k, i) => [k, String(ports[i])]));
}

const REAP_TIMEOUT_MS = 30000;
const countPids = out => String(out || '').split(/\s+/).filter(s => /^\d+$/.test(s)).length;

/** Stop what a check (its pid, and when it started) left behind. -> how many. */
function reap(rootPid, sinceMs) {
  if (process.platform !== 'win32' || !Number.isInteger(rootPid)) return 0;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', reapScript({ rootPid, sinceMs })], { encoding: 'utf8', windowsHide: true, timeout: REAP_TIMEOUT_MS });
  return countPids(r.stdout);
}

/** reap, without holding up the checks still running. -> Promise of how many. */
function reapAsync(rootPid, sinceMs) {
  if (process.platform !== 'win32' || !Number.isInteger(rootPid)) return Promise.resolve(0);
  return new Promise(resolve => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', reapScript({ rootPid, sinceMs })], { windowsHide: true, timeout: REAP_TIMEOUT_MS });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.on('error', () => resolve(0));
    p.on('close', () => resolve(countPids(out)));
  });
}

// A failing check's last lines, as a GitHub error annotation. Annotations are
// readable without signing in (the job's log isn't), so a red shard says why.
const ANNOTATION_FAILS = 15; // its FAIL lines first, wherever they were
const ANNOTATION_LINES = 15; // then how it ended
const ANNOTATION_CHARS = 4000;

/** `::error` workflow command for a failed check: its FAIL lines and last lines, escaped. */
function failureAnnotation(name, output) {
  const lines = String(output || '').split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean);
  const end = lines.slice(-ANNOTATION_LINES);
  const fails = lines.slice(0, -ANNOTATION_LINES).filter(l => /^\s*FAIL\s/.test(l)).slice(0, ANNOTATION_FAILS);
  const tail = [...fails, ...(fails.length ? ['...'] : []), ...end].join('\n').slice(-ANNOTATION_CHARS);
  const esc = s => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const title = name.replace(/[,:%\r\n]/g, ' ');
  return `::error title=e2e ${title} failed::${esc(tail || '(no output)')}`;
}

if (require.main !== module) {
  module.exports = { SUITE, ALONE, PORT_ENVS, discover, discoverAlone, pick, balance, order, jobsOf, reap, reapScript, verdict, repeatOf, freePortEnv, failureAnnotation };
  return;
}

const args = process.argv.slice(2);
const onCi = !!process.env.GITHUB_ACTIONS;
const picked = pick(SUITE, args.filter(a => !a.startsWith('--repeat') && !a.startsWith('--report') && !a.startsWith('--jobs')));
const repeated = repeatOf(args);
const parallel = jobsOf(args, { onCi, cores: os.cpus().length });
const bad = picked.error || repeated.error || parallel.error;
if (bad) {
  console.error(bad);
  process.exit(2);
}
const { suite } = picked;
const { repeat } = repeated;
const { jobs } = parallel;
// --report=file.json: each check's verdict and runs, for the nightly flaky hunt.
const reportArg = args.find(a => a.startsWith('--report='));
const reportFile = reportArg && reportArg.slice('--report='.length);

const wait = ms => new Promise(r => setTimeout(r, ms));

// One at a time, each check launched and killed its own Electron, and Windows
// took a moment to let go of the profile, the ports and the GPU cache: without
// a gap, a later check occasionally found no window. Each check now has its own
// of all three, so the gap is only kept where a check follows itself (a retry,
// --repeat) or runs alone, and it waits for this run's own Electrons, never
// someone else's (a dev run, another worktree's checks used to hold up every
// check by the full wait).
const SETTLE_MS = 2000;
const CI_OUTPUT_MAX = 64 * 1024 * 1024; // a check's caught output, well past any real one

const banner = (name, attempt) => `\n${'='.repeat(70)}\n  ${name}${attempt > 1 ? `  (attempt ${attempt})` : ''}\n${'='.repeat(70)}`;

/**
 * One run of a check. Run by hand one at a time, it streams as it comes; on CI
 * or with others at once, its output is caught in a file and printed whole
 * when it ends, so checks never interleave (and on CI a failure can be
 * annotated). A file, not a pipe: Node writes a file at once but a pipe later
 * on macOS, so a check killed at the timeout kept nothing of what it said.
 */
async function run(name, attempt) {
  const script = path.join(__dirname, `${name}.js`);
  const caught = onCi || jobs > 1;
  if (!caught) console.log(banner(name, attempt));
  const started = Date.now();
  const tmp = scratchTmp('shellby-e2e-');
  const env = { ...process.env, ...freePortEnv(), ...tmp.env, SHELLBY_E2E: '1' }; // SHELLBY_E2E: see src/main/test-desktop.js
  const outFile = path.join(tmp.dir, 'check-output.txt');
  const outFd = caught ? fs.openSync(outFile, 'w') : null;
  const child = spawn(process.execPath, [script], { stdio: caught ? ['ignore', outFd, outFd] : 'inherit', env });
  const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
  const end = await new Promise(resolve => {
    child.on('error', error => resolve({ error }));
    child.on('exit', (status, signal) => resolve({ status, signal }));
  });
  clearTimeout(timer);
  let output = '';
  if (outFd !== null) {
    fs.closeSync(outFd);
    try { output = fs.readFileSync(outFile, 'utf8').slice(-CI_OUTPUT_MAX); } catch { /* nothing written */ }
  }
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const ok = !end.error && end.status === 0;
  const why = end.error ? end.error.message : end.status === null ? `killed (${end.signal})` : `exit ${end.status}`;
  const left = await reapAsync(child.pid, started);
  tmp.remove(); // after the reap: a leftover Electron holds files in it
  const lines = [];
  if (caught) lines.push(banner(name, attempt), output);
  if (onCi && !ok) lines.push(failureAnnotation(`${name}${attempt > 1 ? ` (attempt ${attempt})` : ''}`, `${output}\n[${why} after ${secs}s]`));
  lines.push(`\n--- ${name}: ${ok ? 'PASS' : 'FAIL'} in ${secs}s`);
  if (left) lines.push(`--- ${name} left ${left} process${left === 1 ? '' : 'es'} running; stopped them`);
  process.stdout.write(lines.join('\n') + '\n');
  return { ok, secs, why };
}

/**
 * One check, once: one retry, reported as such. These drive a real UI, and a
 * check that only passes on the second go is a problem of its own, but not a
 * reason to fail the build, and hiding it entirely would be worse than naming it.
 */
async function once(name) {
  let r = await run(name, 1);
  const runs = [r.ok];
  if (!r.ok) {
    await wait(SETTLE_MS);
    const again = await run(name, 2);
    runs.push(again.ok);
    if (again.ok) r = again;
  }
  return { name, ...r, runs, flaky: verdict(runs) === 'flaky' };
}

/**
 * --repeat=N, the flaky hunt: every check runs N times on the same code, with
 * no retry, so any mix of pass and fail is a flake. Fails if any flaked.
 */
async function hunt(name) {
  const all = [];
  for (let i = 1; i <= repeat; i++) {
    if (i > 1) await wait(SETTLE_MS);
    all.push(await run(name, i));
  }
  const runs = all.map(r => r.ok);
  const v = verdict(runs);
  const last = all.findLast(r => !r.ok) || all[all.length - 1];
  return { name, ...last, ok: v === 'pass', runs, flaky: v === 'flaky' };
}

const check = name => (repeat > 1 ? hunt(name) : once(name));

/** Runs `names`, `n` at a time, each next one as soon as one ends. */
async function pool(names, n) {
  const queue = [...names];
  const done = [];
  const worker = async () => { while (queue.length) done.push(await check(queue.shift())); };
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, worker));
  return done;
}

async function main() {
  const started = Date.now();
  const { shared, alone } = order(suite, ALONE);
  if (jobs > 1) console.log(`${suite.length} check${suite.length === 1 ? '' : 's'}, ${jobs} at a time${alone.length ? ` (${alone.join(', ')} alone, after the rest)` : ''}`);
  const results = [...await pool(shared, jobs)];
  for (const name of alone) {
    if (results.length) await wait(SETTLE_MS);
    results.push(await check(name));
  }
  results.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  console.log(`\n${'='.repeat(70)}`);
  const passes = r => `${r.runs.filter(Boolean).length}/${r.runs.length} passed`;
  for (const r of results) {
    const mark = r.flaky ? 'FLAKY' : r.ok ? 'PASS ' : 'FAIL ';
    const note = r.flaky ? `  (${repeat > 1 ? passes(r) : 'failed once, passed on retry'})` : r.ok ? '' : `  (${r.why})`;
    console.log(`  ${mark} ${r.name.padEnd(18)} ${r.secs}s${note}`);
  }
  const failed = results.filter(r => !r.ok);
  const flaky = results.filter(r => r.flaky);
  console.log('='.repeat(70));
  if (flaky.length) console.log(`${flaky.length} flaky: ${flaky.map(f => `${f.name} (${passes(f)})`).join(', ')}`);
  // A pass on the second go keeps the build green, so say so where a PR shows it.
  if (onCi) for (const f of flaky) console.log(`::warning title=Flaky e2e check::${f.name} (${passes(f)})`);
  console.log(failed.length ? `${failed.length} of ${results.length} FAILED: ${failed.map(f => f.name).join(', ')}` : `all ${results.length} passed`);
  console.log(`in ${((Date.now() - started) / 60000).toFixed(1)} min`);
  if (reportFile) {
    const report = results.map(r => ({ name: r.name, verdict: r.flaky ? 'flaky' : r.ok ? 'pass' : 'fail', runs: r.runs, why: r.ok ? null : r.why }));
    fs.writeFileSync(reportFile, JSON.stringify({ repeat, results: report }, null, 2) + '\n');
  }
  process.exit(failed.length ? 1 : 0);
}

main();
