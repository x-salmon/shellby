// OpenRGB on Linux: found on PATH or as a Flatpak, started and installed without root (src/main/openrgb-setup.js).
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/main/openrgb-setup');

test('openrgb linux: the distro\'s on PATH first, else Flathub\'s', () => {
  const env = { PATH: '/usr/local/bin:/usr/bin:relative' };
  assert.equal(S.findOpenRgb({ platform: 'linux', env, home: '/h', exists: p => p === '/usr/bin/openrgb' }), '/usr/bin/openrgb');
  assert.equal(S.findOpenRgb({ platform: 'linux', env, home: '/h', exists: p => p === '/h/.local/share/flatpak/app/org.openrgb.OpenRGB' }), S.FLATPAK);
  assert.equal(S.findOpenRgb({ platform: 'linux', env, home: '/h', exists: () => false }), null);
  assert.ok(!S.linuxCandidates(env, '/h').some(p => p.startsWith('relative')), 'never a relative PATH entry');
});

test('openrgb linux: a Flatpak starts through flatpak run, with the server on', () => {
  const calls = [];
  const spawn = (cmd, args) => { calls.push([cmd, args]); return { on() {}, unref() {} }; };
  assert.ok(S.launchOpenRgb(S.FLATPAK, 6742, { spawn }));
  assert.deepEqual(calls[0], ['flatpak', ['run', 'org.openrgb.OpenRGB', '--server', '--startminimized']]);
});

test('openrgb linux: installs from Flathub for this user; no flatpak says so', async () => {
  let args;
  assert.deepEqual(await S.installOpenRgb({ platform: 'linux', execFile: (c, a, o, cb) => { args = [c, ...a]; cb(null); } }), { ok: true });
  assert.deepEqual(args, ['flatpak', 'install', '--user', '--noninteractive', '-y', 'flathub', 'org.openrgb.OpenRGB']);
  const none = await S.installOpenRgb({ platform: 'linux', execFile: (c, a, o, cb) => cb(Object.assign(new Error('x'), { code: 'ENOENT' })) });
  assert.equal(none.noWinget, true);
  assert.match(none.error, /Flatpak isn't on this computer/);
});

test('openrgb linux: running is asked of pgrep', async () => {
  assert.equal(await S.openRgbRunning({ platform: 'linux', execFile: (c, a, o, cb) => { assert.deepEqual([c, a], ['pgrep', ['-x', 'openrgb']]); cb(null); } }), true);
  assert.equal(await S.openRgbRunning({ platform: 'linux', execFile: (c, a, o, cb) => cb(new Error('1')) }), false);
});
