// CI's check that the packaged app starts, on a Mac or Linux: launch it with a
// home of its own, wait for main's "starting" line in its log, then quit it.
// Catches what unit tests can't: a module that fails to load inside the asar,
// koffi's native part missing for the chip, a crash before the first window,
// and (Linux) memory freed by the wrong allocator, or Chromium's sandbox
// refusing to start.
//
//   node scripts/smoke.js dist/mac-arm64/Shellby.app
//   node scripts/smoke.js dist/linux-unpacked          (under xvfb-run on CI)
//   node scripts/smoke.js dist/Shellby-1.0.0-x86_64.AppImage
//
// A packaged build ignores SHELLBY_USER_DATA: the temp HOME (and, on Linux, the
// XDG folders) is what keeps this run off a real profile, desktop entry and
// shellby:// handler.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TIMEOUT_MS = 60000;
const app = process.argv[2];
if (!app) { console.error('usage: node scripts/smoke.js <Shellby.app | linux-unpacked | Shellby.AppImage>'); process.exit(2); }
const exe = app.endsWith('.app') ? path.join(app, 'Contents', 'MacOS', 'Shellby')
  : app.endsWith('.AppImage') ? app
    : path.join(app, 'shellby');
if (!fs.existsSync(exe)) { console.error(`no app binary at ${exe}`); process.exit(1); }

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-smoke-')));
let env = { ...process.env, HOME: home, SHELLBY_E2E: '1' };
/** @type {string[]} */
let logDirs;
if (process.platform === 'linux') {
  const run = path.join(home, 'run');
  fs.mkdirSync(run, { mode: 0o700 });
  env = { ...env, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_RUNTIME_DIR: run };
  logDirs = [path.join(home, '.config', 'Shellby', 'logs')];
} else {
  // Electron on a Mac finds the home folder through the system, not $HOME, so the
  // profile may be in either. CI's runner is fresh: a log in the real one is this run's.
  logDirs = [home, os.homedir()].map(h => path.join(h, 'Library', 'Application Support', 'Shellby', 'logs'));
}
const child = spawn(exe, [], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', d => { output += d; });
child.stderr.on('data', d => { output += d; });

function logText() {
  return logDirs.flatMap(dir => {
    try { return fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return []; }
  }).join('\n');
}

const started = Date.now();
const timer = setInterval(() => {
  const log = logText();
  const ok = /Shellby \S+ starting/.test(log) || /Shellby \S+ starting/.test(output);
  const exited = child.exitCode !== null;
  if (!ok && !exited && Date.now() - started < TIMEOUT_MS) return;
  clearInterval(timer);
  // The whole tree: an AppImage's runtime doesn't pass a signal on to the app it started.
  const ended = exited ? Promise.resolve() : require('../src/main/proc-tree').killTree(child.pid);
  if (ok) {
    console.log(`Shellby started in ${Math.round((Date.now() - started) / 1000)} s`);
    // Anything main logged as an error on the way up is worth seeing, but the start is the check.
    for (const line of log.split('\n').filter(l => /\berror\b/i.test(l)).slice(0, 20)) console.log(`  log: ${line}`);
    ended.finally(() => process.exit(0));
    return;
  }
  console.error(exited ? `Shellby exited (code ${child.exitCode}) before starting` : `Shellby didn't start within ${TIMEOUT_MS / 1000} s`);
  console.error(output.slice(-4000));
  console.error(log.slice(-4000));
  ended.finally(() => process.exit(1));
}, 500);
