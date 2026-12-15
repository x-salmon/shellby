// Opening a script in your terminal on Linux (src/main/terminal-linux.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const T = require('../src/main/terminal-linux');

test('terminalPlans runs bash <file> in each terminal, yours first', () => {
  const plans = T.terminalPlans('/tmp/x/a.sh', { TERMINAL: 'kitty' });
  assert.deepEqual(plans[0], { shell: 'kitty', file: 'kitty', args: ['-e', 'bash', '/tmp/x/a.sh'] });
  assert.equal(plans.filter(p => p.shell === 'kitty').length, 1, 'never twice');
  const gnome = plans.find(p => p.shell === 'gnome-terminal');
  assert.deepEqual(gnome.args, ['--', 'bash', '/tmp/x/a.sh']);
  assert.deepEqual(plans.find(p => p.shell === 'ptyxis').args, ['--new-window', '--', 'bash', '/tmp/x/a.sh']);
  assert.equal(plans.at(-1).shell, 'xterm', 'the last resort');
});

test('terminalPlans ignores a TERMINAL that isn\'t a plain program', () => {
  assert.equal(T.terminalPlans('/f', { TERMINAL: 'kitty; rm -rf ~' })[0].shell, 'xdg-terminal-exec');
  assert.equal(T.terminalPlans('/f', { TERMINAL: 'relative/term' })[0].shell, 'xdg-terminal-exec');
  assert.equal(T.terminalPlans('/f', { TERMINAL: '/usr/bin/foot' })[0].file, '/usr/bin/foot');
  assert.equal(T.terminalPlans('/f', {})[0].shell, 'xdg-terminal-exec');
});

function fakeSpawn(missing) {
  const calls = [];
  const spawn = (file, args) => {
    calls.push({ file, args });
    const c = new EventEmitter();
    c.unref = () => {};
    setImmediate(() => c.emit(missing.has(file) ? 'error' : 'spawn', new Error('ENOENT')));
    return c;
  };
  return { spawn, calls };
}

test('launchLinux writes a private script and opens the first terminal there is', { skip: process.platform === 'win32' && 'POSIX modes' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-term-'));
  try {
    const s = fakeSpawn(new Set(['xdg-terminal-exec', 'x-terminal-emulator', 'ptyxis']));
    const r = await T.launchLinux('#!/bin/bash\necho hi\n', { spawn: s.spawn, env: {}, dir });
    assert.deepEqual(r, { ok: true, shell: 'gnome-terminal' });
    const file = s.calls.at(-1).args.at(-1);
    assert.equal(fs.readFileSync(file, 'utf8'), '#!/bin/bash\necho hi\n');
    assert.equal(fs.statSync(file).mode & 0o777, 0o700, 'only yours');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('with no terminal at all it says so, and leaves no script behind', { skip: process.platform === 'win32' && 'POSIX modes' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-term-'));
  try {
    const s = fakeSpawn(new Set(T.TERMINALS.map(([n]) => n)));
    const r = await T.launchLinux('x', { spawn: s.spawn, env: {}, dir });
    assert.equal(r.ok, false);
    assert.match(r.error, /couldn't find a terminal/);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the script never goes in a folder someone else could reach', { skip: process.platform === 'win32' && 'POSIX modes' }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-term-'));
  try {
    const open = path.join(base, 'open');
    fs.mkdirSync(open, { mode: 0o777 });
    fs.chmodSync(open, 0o777);
    const s = fakeSpawn(new Set());
    const r = await T.launchLinux('x', { spawn: s.spawn, env: {}, dir: open });
    assert.equal(r.ok, false, 'a folder others can write to is refused');
    assert.equal(s.calls.length, 0, 'and nothing is started');
    const link = path.join(base, 'link');
    const real = path.join(base, 'real');
    fs.mkdirSync(real, { mode: 0o700 });
    fs.symlinkSync(real, link);
    assert.equal((await T.launchLinux('x', { spawn: s.spawn, env: {}, dir: link })).ok, false, 'nor a link to one');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('by default the folder is the session\'s own runtime folder, or a new private one', { skip: process.platform === 'win32' && 'POSIX modes' }, () => {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-run-'));
  try {
    const dir = T.privateDir({ XDG_RUNTIME_DIR: runtime }, fs);
    assert.equal(dir, path.join(runtime, 'shellby-terminal'));
    assert.doesNotThrow(() => T.assertMine(dir, fs));
    const fresh = T.privateDir({}, fs);
    assert.ok(fresh.startsWith(path.join(os.tmpdir(), 'shellby-terminal-')), 'not a fixed name in /tmp');
    assert.doesNotThrow(() => T.assertMine(fresh, fs));
    fs.rmSync(fresh, { recursive: true, force: true });
  } finally { fs.rmSync(runtime, { recursive: true, force: true }); }
});
