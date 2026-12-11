// Which OS Shellby is on (src/main/platform.js), and the native layer's facade
// (desktop/native-windows.js) offering the same calls on all three.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/main/platform');

test('exactly one of IS_WIN, IS_MAC and IS_LINUX holds on the three Shellby runs on', () => {
  const flags = [P.IS_WIN, P.IS_MAC, P.IS_LINUX].filter(Boolean);
  if (['win32', 'darwin', 'linux'].includes(process.platform)) assert.equal(flags.length, 1);
  else assert.equal(flags.length, 0);
});

test('parseOsRelease takes PRETTY_NAME, unquoted, falling back to NAME', () => {
  const ubuntu = 'NAME="Ubuntu"\nVERSION_ID="26.04"\nPRETTY_NAME="Ubuntu 26.04 LTS"\nID=ubuntu\n';
  assert.equal(P.parseOsRelease(ubuntu), 'Ubuntu 26.04 LTS');
  assert.equal(P.parseOsRelease("NAME='Arch Linux'\nID=arch"), 'Arch Linux');
  assert.equal(P.parseOsRelease('NAME=Gentoo'), 'Gentoo');
  assert.equal(P.parseOsRelease('# just a comment\n'), null);
  assert.equal(P.parseOsRelease(undefined), null);
});

test('linuxDistro reads the first os-release that names one, and never throws', () => {
  // A fresh copy: linuxDistro caches what it read.
  delete require.cache[require.resolve('../src/main/platform')];
  const fresh = require('../src/main/platform');
  const files = { '/usr/lib/os-release': 'PRETTY_NAME="Fedora Linux 43"' };
  const read = p => { if (!(p in files)) throw new Error('ENOENT'); return files[p]; };
  assert.equal(fresh.linuxDistro(read), 'Fedora Linux 43');
  delete require.cache[require.resolve('../src/main/platform')];
  assert.equal(require('../src/main/platform').linuxDistro(() => { throw new Error('nope'); }), null);
});

test('osName names each OS the way a bug report should', () => {
  assert.equal(P.osName({ platform: 'win32', release: '10.0.26100' }), 'Windows 10.0.26100');
  assert.equal(P.osName({ platform: 'darwin', release: '25.1.0' }), 'macOS (Darwin 25.1.0)');
  assert.equal(P.osName({ platform: 'linux', release: '7.0.0', distroName: 'Ubuntu 26.04 LTS' }), 'Ubuntu 26.04 LTS (Linux 7.0.0)');
  assert.match(P.osName({ platform: 'linux', release: '7.0.0' }), /Linux 7\.0\.0/);
  assert.equal(P.osName({ platform: 'freebsd', release: '15' }), 'freebsd 15');
});

// ---- the native layer's facade

const MAC_ONLY = ['restack', 'macKeyOf']; // desktop-layer.js asks for these by platform

test('native-linux offers every call native-mac does, so callers never branch on which', () => {
  const mac = require('../src/main/desktop/native-mac');
  const linux = require('../src/main/desktop/native-linux');
  for (const name of Object.keys(mac).filter(n => !MAC_ONLY.includes(n))) {
    assert.ok(name in linux, `native-linux is missing ${name}`);
    assert.equal(typeof linux[name], typeof mac[name], name);
  }
});

test('the facade hands each OS its own layer', () => {
  const facade = require('../src/main/desktop/native-windows');
  if (process.platform === 'linux') assert.equal(facade, require('../src/main/desktop/native-linux'));
  if (process.platform === 'darwin') assert.equal(facade, require('../src/main/desktop/native-mac'));
  if (process.platform === 'win32') {
    const linux = require('../src/main/desktop/native-linux');
    for (const name of Object.keys(facade)) assert.ok(name in linux, `native-linux is missing ${name}`);
  }
});

test('without an X server the Linux window calls say "nothing there" and never throw', () => {
  const L = require('../src/main/desktop/native-linux');
  assert.equal(L.available(), false);
  assert.deepEqual(L.topLevelWindows(), []);
  assert.deepEqual(L.quick(1), { gone: true });
  assert.equal(L.describe(1), null);
  assert.equal(L.ownByDesktop({}), false);
  assert.equal(L.regQwords('x'), null);
});

test('parseProcStat counts fields from the last parenthesis, so odd program names parse', () => {
  const L = require('../src/main/desktop/native-linux');
  const tail = (state, start) => `${state} 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 ${start} 99 100`;
  assert.deepEqual(L.parseProcStat(`42 (node) ${tail('S', 123456)}`), { state: 'S', startTicks: 123456 });
  assert.deepEqual(L.parseProcStat(`42 (a b) (c)) ${tail('Z', 7)}`), { state: 'Z', startTicks: 7 });
  assert.equal(L.parseProcStat('garbage'), null);
  assert.equal(L.parseProcStat(''), null);
});

test('parseBootTime reads btime from /proc/stat, in ms', () => {
  const L = require('../src/main/desktop/native-linux');
  assert.equal(L.parseBootTime('cpu  1 2 3\nbtime 1764460800\nprocesses 9\n'), 1764460800000);
  assert.equal(L.parseBootTime('cpu 1'), null);
});

test('processInfo: start time from boot plus ticks; a zombie or a missing pid is not alive', () => {
  delete require.cache[require.resolve('../src/main/desktop/native-linux')];
  const L = require('../src/main/desktop/native-linux');
  const tail = (state, start) => `${state} 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 ${start} 99`;
  const files = {
    '/proc/stat': 'btime 1000\n',
    '/proc/10/stat': `10 (node) ${tail('S', 250)}`,
    '/proc/11/stat': `11 (gone) ${tail('Z', 250)}`,
  };
  const read = p => { if (!(p in files)) throw new Error('ENOENT'); return files[p]; };
  assert.deepEqual(L.processInfo(10, read), { alive: true, createdAt: 1000 * 1000 + 2500 });
  assert.equal(L.processInfo(11, read).alive, false);
  assert.deepEqual(L.processInfo(12, read), { alive: false, createdAt: null });
  assert.deepEqual(L.processInfo(-1, read), { alive: false, createdAt: null });
});

test('imageOf: the executable when it can be read, else the short name', () => {
  const L = require('../src/main/desktop/native-linux');
  const own = L.imageOf(5, { readlink: () => '/usr/bin/Node (deleted)', read: () => '' });
  assert.deepEqual(own, { name: 'node', full: '/usr/bin/Node' });
  const other = L.imageOf(6, { readlink: () => { throw new Error('EACCES'); }, read: () => 'gnome-shell\n' });
  assert.deepEqual(other, { name: 'gnome-shell', full: 'gnome-shell' });
  assert.deepEqual(L.imageOf(0), { name: '', full: '' });
});

test('lockScreen asks logind, then the freedesktop fallback, and says whether either did', () => {
  const L = require('../src/main/desktop/native-linux');
  const tried = [];
  const run = ok => (cmd, args) => { tried.push(cmd); if (cmd === 'loginctl') throw new Error('ENOENT'); return { status: ok ? 0 : 1 }; };
  assert.equal(L.lockScreen(run(true)), true);
  assert.deepEqual(tried, ['loginctl', 'xdg-screensaver']);
  assert.equal(L.lockScreen(run(false)), false);
});

test('processInfo on this machine knows its own process', { skip: process.platform !== 'linux' && 'reads /proc' }, () => {
  delete require.cache[require.resolve('../src/main/desktop/native-linux')];
  const L = require('../src/main/desktop/native-linux');
  const me = L.processInfo(process.pid);
  assert.equal(me.alive, true);
  // Started within the last hour (the test runner just spawned it), and not in the future.
  assert.ok(me.createdAt <= Date.now() + 1000 && me.createdAt > Date.now() - 3600e3, String(me.createdAt));
  assert.match(L.imageOf(process.pid).name, /node|electron/);
});

test('say puts main\'s own text in this OS\'s words, as the panel does', () => {
  assert.equal(P.say('Lock the PC', 'linux'), 'Lock the computer');
  assert.equal(P.say('Lock the PC', 'darwin'), 'Lock the Mac');
  assert.equal(P.say('Lock the PC', 'win32'), 'Lock the PC');
});

test('sayMenu relabels a whole menu, submenus too, and never touches the original', () => {
  const menu = [{ label: 'Start with Windows', click() {} }, { type: 'separator' }, { label: 'More', submenu: [{ label: 'Lock the PC' }] }];
  const before = JSON.stringify(menu);
  const out = P.sayMenu(menu, 'linux');
  assert.equal(out[0].label, 'Open at login');
  assert.equal(typeof out[0].click, 'function', 'everything else carries over');
  assert.deepEqual(out[1], { type: 'separator' });
  assert.equal(out[2].submenu[0].label, 'Lock the computer');
  assert.equal(JSON.stringify(menu), before);
});

test('sharedTmp is the folder Claude Code\'s shell finds too, private to you on Linux', () => {
  assert.equal(P.sharedTmp({ XDG_RUNTIME_DIR: '/run/user/1000' }, 'linux'), '/run/user/1000');
  assert.equal(P.sharedTmp({ TMPDIR: '/home/me/tmp', XDG_RUNTIME_DIR: '/run/user/1000' }, 'linux'), '/home/me/tmp', 'TMPDIR first, as the shell has it');
  const made = [];
  const mine = { mkdirSync: d => made.push(d), lstatSync: () => ({ isDirectory: () => true, isSymbolicLink: () => false, uid: process.getuid?.() ?? 0, mode: 0o40700 }), mkdtempSync: () => '/tmp/shellby-fresh' };
  assert.equal(P.sharedTmp({ XDG_RUNTIME_DIR: 'relative' }, 'linux', mine), `/tmp/shellby-${process.getuid?.() ?? 0}`, 'a private folder of yours, never bare /tmp');
  assert.equal(made.length, 1);
  const planted = { ...mine, mkdirSync: () => { throw Object.assign(new Error('x'), { code: 'EEXIST' }); }, lstatSync: () => ({ isDirectory: () => false, isSymbolicLink: () => true, uid: 4242, mode: 0o120777 }) };
  assert.equal(P.sharedTmp({}, 'linux', planted), '/tmp/shellby-fresh', 'someone else\'s link there: a fresh private folder instead');
  const theirs = { ...planted, lstatSync: () => ({ isDirectory: () => true, isSymbolicLink: () => false, uid: 4242, mode: 0o40777 }) };
  assert.equal(P.sharedTmp({}, 'linux', theirs), '/tmp/shellby-fresh', 'someone else\'s folder: not used');
  assert.equal(P.sharedTmp({}, 'darwin'), require('os').tmpdir(), 'a Mac\'s is per user already');
  const { COMMAND } = require('../src/main/statusline');
  assert.match(COMMAND, /\$\{TEMP:-\$\{TMPDIR:-\$\{XDG_RUNTIME_DIR:-\/tmp\/shellby-\$UID\}\}\}/, 'the status line looks where Shellby writes');
});

test('managed settings are where Claude Code reads them on each OS', () => {
  assert.equal(P.managedSettingsPath('linux'), '/etc/claude-code/managed-settings.json');
  assert.equal(P.managedSettingsPath('darwin'), '/Library/Application Support/ClaudeCode/managed-settings.json');
  assert.equal(P.managedSettingsPath('win32', { ProgramFiles: 'D:\\Programs' }), 'D:\\Programs\\ClaudeCode\\managed-settings.json');
});

test('Linux finds a distribution\'s npm by following the one on PATH', () => {
  const { findNpm } = require('../src/main/depwatch/index');
  const files = new Set(['/usr/bin/node', '/usr/bin/npm', '/usr/share/nodejs/npm/bin/npm-cli.js', '/usr/bin/git']);
  const got = findNpm({ PATH: '/usr/bin' }, { platform: 'linux', exists: p => files.has(p), realpath: () => '/usr/share/nodejs/npm/bin/npm' });
  assert.deepEqual(got, { file: '/usr/bin/node', pre: ['/usr/share/nodejs/npm/bin/npm-cli.js'], git: '/usr/bin/git' });
});

test('Discord from Flathub or Snap is found in its sandbox\'s folder', () => {
  const { pipePaths } = require('../src/main/discord');
  const paths = pipePaths('linux', { XDG_RUNTIME_DIR: '/run/user/1000' });
  assert.equal(paths[0], '/run/user/1000/discord-ipc-0', 'the plain install first');
  assert.ok(paths.includes('/run/user/1000/app/com.discordapp.Discord/discord-ipc-0'));
  assert.ok(paths.includes('/run/user/1000/snap.discord/discord-ipc-3'));
  assert.equal(pipePaths('darwin', { TMPDIR: '/t' }).length, pipePaths('darwin', { TMPDIR: '/t' }).filter(p => p.startsWith('/t/')).length, 'a Mac unchanged');
});
