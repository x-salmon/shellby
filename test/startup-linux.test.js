// What starts at login on Linux (src/main/health/startup-linux.js), on fake XDG folders.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../src/main/health/startup-linux');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-autostart-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const sys = path.join(root, 'etc-xdg');
  const env = { XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CONFIG_DIRS: sys, XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' };
  const put = (dir, name, text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
  return { home, env, user: path.join(home, '.config', 'autostart'), sys: path.join(sys, 'autostart'), put };
}

// $XDG_CONFIG_DIRS is a colon list, which cuts a Windows temp path ("C:\...") in two: on CI the
// leftover "\Users\..." then lands on the checkout's drive (D:). The Linux job runs these.
const SYS_DIRS = { skip: process.platform === 'win32' && 'XDG_CONFIG_DIRS is colon-separated; covered on Linux' };

test('autostart: yours and everyone\'s, off ones last, and desktops it isn\'t for left out', SYS_DIRS, t => {
  const { home, env, user, sys, put } = setup(t);
  put(sys, 'tracker.desktop', '[Desktop Entry]\nType=Application\nName=Tracker\nExec=tracker daemon\n');
  put(sys, 'kde-only.desktop', '[Desktop Entry]\nType=Application\nName=KDE thing\nExec=k\nOnlyShowIn=KDE;\n');
  put(user, 'discord.desktop', '[Desktop Entry]\nType=Application\nName=Discord\nExec=/opt/discord/Discord --start-minimized\nX-GNOME-Autostart-enabled=false\n');
  put(user, 'notes.txt', 'not an entry');
  const items = S.list({ env, home });
  assert.deepEqual(items.map(i => [i.name, i.location, i.off]), [['Tracker', 'everyone', false], ['Discord', 'you', true]]);
  assert.equal(items[1].command, '/opt/discord/Discord --start-minimized');
});

test('autostart: one of everyone\'s switches off with a file of yours, and back on by removing only that', SYS_DIRS, t => {
  const { home, env, user, sys, put } = setup(t);
  put(sys, 'tracker.desktop', '[Desktop Entry]\nType=Application\nName=Tracker\nExec=tracker daemon\n');
  const sw = { key: 'autostart', name: 'tracker.desktop' };
  assert.deepEqual(S.set(sw, true, { env, home }), { ok: true });
  assert.equal(S.list({ env, home })[0].off, true);
  assert.ok(fs.existsSync(path.join(sys, 'tracker.desktop')), 'everyone\'s entry is untouched');
  assert.deepEqual(S.set(sw, false, { env, home }), { ok: true });
  assert.ok(!fs.existsSync(path.join(user, 'tracker.desktop')), 'our override is gone');
  assert.equal(S.list({ env, home })[0].off, false);
});

test('autostart: one of yours keeps its other keys and sections when switched', t => {
  const { home, env, user, put } = setup(t);
  put(user, 'a.desktop', '[Desktop Entry]\nName=A\nExec=a\nHidden=false\n\n[Desktop Action x]\nExec=b\n');
  S.set({ key: 'autostart', name: 'a.desktop' }, true, { env, home });
  const text = fs.readFileSync(path.join(user, 'a.desktop'), 'utf8');
  assert.match(text, /Name=A\nExec=a\nHidden=true\n\n\[Desktop Action x\]\nExec=b/);
  S.set({ key: 'autostart', name: 'a.desktop' }, false, { env, home });
  assert.ok(fs.existsSync(path.join(user, 'a.desktop')), 'yours is never deleted');
  assert.equal(S.list({ env, home })[0].off, false);
});

test('autostart: names that could leave the folder are refused', t => {
  const { home, env } = setup(t);
  for (const name of ['../x.desktop', 'a/b.desktop', 'x.sh', '']) {
    assert.equal(S.set({ key: 'autostart', name }, true, { env, home }).ok, false, name);
  }
});

test('autostart: the startup prompt on Linux names the XDG folders, not the registry', () => {
  const { startupPrompt } = require('../src/main/health/startup');
  const p = startupPrompt([{ name: 'Tracker', location: 'everyone', command: 'tracker', off: false }], 'linux');
  assert.match(p, /XDG autostart/);
  assert.doesNotMatch(p, /registry|Task Manager/);
});
