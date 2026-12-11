// Linux keyring choice (src/main/linux-keyring.js).
const test = require('node:test');
const assert = require('node:assert');
const { wantsLibsecret, chooseKeyring } = require('../src/main/linux-keyring');

const bus = { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' };
const yes = () => true;

test('keyring: libsecret by name on a desktop Chromium doesn\'t know, when a keyring is running', () => {
  assert.equal(wantsLibsecret({ platform: 'linux', env: { ...bus, XDG_CURRENT_DESKTOP: 'sway' }, argv: [], keyringOnBus: yes }), true);
  assert.equal(wantsLibsecret({ platform: 'linux', env: { ...bus, XDG_CURRENT_DESKTOP: 'X-Cinnamon' }, argv: [], keyringOnBus: yes }), true);
  assert.equal(wantsLibsecret({ platform: 'linux', env: { ...bus }, argv: [], keyringOnBus: yes }), true, 'no desktop name at all (a bare X session)');
});

test('keyring: left alone where Chromium already picks one, where none runs, and where you chose', () => {
  assert.equal(wantsLibsecret({ platform: 'linux', env: { ...bus, XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }, argv: [], keyringOnBus: yes }), false);
  assert.equal(wantsLibsecret({ platform: 'linux', env: { ...bus, XDG_CURRENT_DESKTOP: 'KDE' }, argv: [], keyringOnBus: yes }), false);
  assert.equal(wantsLibsecret({ platform: 'linux', env: { ...bus, XDG_CURRENT_DESKTOP: 'sway' }, argv: [], keyringOnBus: () => false }), false, 'libsecret with nobody answering would hang');
  assert.equal(wantsLibsecret({ platform: 'linux', env: { XDG_CURRENT_DESKTOP: 'sway' }, argv: [], keyringOnBus: yes }), false, 'no session bus');
  assert.equal(wantsLibsecret({ platform: 'linux', env: { ...bus }, argv: ['--password-store=basic'], keyringOnBus: yes }), false);
  assert.equal(wantsLibsecret({ platform: 'win32', env: bus, argv: [], keyringOnBus: yes }), false);
});

test('keyring: chooseKeyring adds the switch only when wanted', () => {
  const added = [];
  const app = { commandLine: { appendSwitch: (...a) => added.push(a) } };
  assert.equal(chooseKeyring(app, { platform: 'linux', env: { ...bus, XDG_CURRENT_DESKTOP: 'i3' }, argv: [], keyringOnBus: yes }), true);
  assert.deepEqual(added, [['password-store', 'gnome-libsecret']]);
  assert.equal(chooseKeyring(app, { platform: 'linux', env: { ...bus, XDG_CURRENT_DESKTOP: 'GNOME' }, argv: [], keyringOnBus: yes }), false);
});
