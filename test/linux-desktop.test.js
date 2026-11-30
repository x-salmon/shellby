// Shellby's .desktop entries on Linux (src/main/linux-desktop.js): the launcher
// and "Open at login", pointing at wherever the AppImage is.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../src/main/linux-desktop');

const tmpHome = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-xdg-')));

test('execArg quotes as the Desktop Entry spec asks, and refuses a line break', () => {
  assert.equal(L.execArg('/opt/Shellby.AppImage'), '"/opt/Shellby.AppImage"');
  assert.equal(L.execArg('/home/me/My "Apps"/$x`y`\\z 100%.AppImage'), '"/home/me/My \\"Apps\\"/\\$x\\`y\\`\\\\z 100%%.AppImage"');
  assert.equal(L.execArg('/tmp/a\nExec=evil'), null, 'a new line would be a new key');
});

test('desktopEntry: X11 switch, links, and only an absolute, safe program', () => {
  const t = L.desktopEntry({ program: '/home/me/Apps/Shellby.AppImage', icon: '/home/me/.local/share/icons/shellby.png' });
  assert.match(t, /^\[Desktop Entry\]\n/);
  assert.match(t, /^Exec="\/home\/me\/Apps\/Shellby\.AppImage" --ozone-platform=x11 %U$/m);
  assert.match(t, /^MimeType=x-scheme-handler\/shellby;$/m);
  assert.match(t, /^Icon=\/home\/me\/\.local\/share\/icons\/shellby\.png$/m);
  assert.doesNotMatch(t, /NoDisplay/);
  assert.match(L.desktopEntry({ program: '/a/b', autostart: true }), /^X-GNOME-Autostart-enabled=true$/m);
  assert.equal(L.desktopEntry({ program: 'relative/Shellby' }), null);
  assert.equal(L.desktopEntry({ program: '/a\n[Other]' }), null);
});

test('xdgDirs: the XDG variables when absolute, else the usual folders', () => {
  assert.deepEqual(L.xdgDirs({}, '/home/me'), { config: '/home/me/.config', data: '/home/me/.local/share' });
  assert.deepEqual(L.xdgDirs({ XDG_CONFIG_HOME: '/c', XDG_DATA_HOME: 'relative' }, '/home/me'), { config: '/c', data: '/home/me/.local/share' });
});

test('Open at login writes, keeps and removes the autostart entry', () => {
  const home = tmpHome();
  try {
    const opts = { env: { APPIMAGE: '/home/me/Shellby.AppImage' }, home };
    const file = path.join(home, '.config', 'autostart', 'shellby.desktop');
    assert.equal(L.setOpenAtLogin(true, opts), true);
    assert.match(fs.readFileSync(file, 'utf8'), /Exec="\/home\/me\/Shellby\.AppImage"/);
    assert.equal(L.setOpenAtLogin(true, opts), true, 'again: nothing to change');
    assert.equal(L.setOpenAtLogin(false, opts), true);
    assert.equal(fs.existsSync(file), false);
    assert.equal(L.setOpenAtLogin(false, opts), true, 'already off');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('the launcher is written for an AppImage, rewritten when it moves, and never for anything else', () => {
  const home = tmpHome();
  try {
    const ran = [];
    const run = (cmd, args, _o, cb) => { ran.push(cmd); cb?.(null); };
    const iconSource = path.join(home, 'icon.png');
    fs.writeFileSync(iconSource, 'png');
    assert.equal(L.installLauncher({ env: {}, home, run }), 'skipped', 'not an AppImage');
    const env = { APPIMAGE: '/home/me/Shellby.AppImage' };
    assert.equal(L.installLauncher({ env, home, run, iconSource }), 'written');
    assert.deepEqual(ran, ['xdg-mime', 'update-desktop-database']);
    assert.ok(fs.existsSync(path.join(home, '.local', 'share', 'icons', 'hicolor', '512x512', 'apps', 'shellby.png')));
    assert.equal(L.installLauncher({ env, home, run, iconSource }), 'current');
    assert.equal(L.installLauncher({ env: { APPIMAGE: '/home/me/Apps/Shellby.AppImage' }, home, run, iconSource }), 'written', 'moved');
    assert.match(fs.readFileSync(path.join(home, '.local', 'share', 'applications', 'shellby.desktop'), 'utf8'), /Apps\/Shellby\.AppImage/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
