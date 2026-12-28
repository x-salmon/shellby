// The panel's frame on each OS (window-frame.js), and what full screen on a Mac
// must not do: move or resize the window, or be hidden into an empty Space.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { installFakeElectron, FakeBrowserWindow } = require('./helpers/fake-ipc');
installFakeElectron();
const { frameOptions, buttonsAt, fillsScreen, putAway, stayUp } = require('../src/main/window-frame');
const { wirePanel } = require('../src/main/wiring/panel');
const { menuTemplate } = require('../src/main/mac-app');

test('a Mac keeps its own window buttons; Windows and Linux keep the drawn ones', () => {
  const mac = frameOptions(1, 'darwin');
  assert.equal(mac.titleBarStyle, 'hidden');
  assert.ok(!('frame' in mac), 'frame: false would take the buttons away');
  assert.deepEqual(mac.trafficLightPosition, buttonsAt(1));
  assert.deepEqual(frameOptions(1, 'win32'), { frame: false });
  assert.deepEqual(frameOptions(1, 'linux'), { frame: false });
});

test('the buttons stay in the middle of the title bar as the panel zooms', () => {
  assert.ok(buttonsAt(1.5).y > buttonsAt(1).y);
  assert.equal(buttonsAt(1.5).x, buttonsAt(1).x);
  assert.ok(buttonsAt(0.5).y >= 0);
});

// A window that leaves full screen the way macOS does: later, with an event.
function macWindow({ full = false } = {}) {
  const win = /** @type {any} */ (new FakeBrowserWindow({ x: 100, y: 100, width: 460, height: 700 }));
  win.full = full;
  win.visible = true;
  win.hides = 0;
  win.isFullScreen = () => win.full;
  win.setFullScreen = on => { win.asked = on; };
  win.hide = () => { win.hides++; win.visible = false; };
  win.left = () => { win.full = false; win.emit('leave-full-screen'); };
  return win;
}

test('put away at once when it is not full screen', () => {
  const win = macWindow();
  putAway(win);
  assert.equal(win.hides, 1);
  assert.equal(win.asked, undefined);
});

test('put away from full screen: out of it first, then hidden, once', () => {
  const win = macWindow({ full: true });
  putAway(win);
  putAway(win); // the button pressed twice while it's on its way
  assert.equal(win.asked, false);
  assert.equal(win.hides, 0, 'hidden now, its Space would be left empty');
  win.left();
  assert.equal(win.hides, 1);
  win.emit('leave-full-screen');
  assert.equal(win.hides, 1, 'leaving it later yourself hides nothing');
});

test('asked for again while leaving full screen, it stays up', () => {
  const win = macWindow({ full: true });
  putAway(win);
  stayUp(win);
  win.left();
  assert.equal(win.hides, 0);
});

test('full screen fills the screen as maximized does', () => {
  assert.equal(fillsScreen(macWindow({ full: true })), true);
  assert.equal(fillsScreen(macWindow()), false);
  const max = macWindow();
  max.maximized = true;
  assert.equal(fillsScreen(max), true);
});

test('a full-screen panel is never resized for panes or a map, nor its size remembered', () => {
  const panel = macWindow({ full: true });
  const before = panel.getBounds();
  const { fitPanel, setPanelRoomy, resizedByYou } = wirePanel(/** @type {any} */ ({ panel, send: () => {} }));
  assert.deepEqual(fitPanel({ width: 1300, height: 760 }), { ok: false, grew: false });
  assert.deepEqual(setPanelRoomy(true), { ok: true, roomy: false });
  assert.equal(resizedByYou(panel), false);
  assert.deepEqual(panel.getBounds(), before);
});

test('a map closed in full screen gives its room back once it is out', () => {
  const panel = macWindow();
  const before = panel.getBounds();
  const { setPanelRoomy } = wirePanel(/** @type {any} */ ({ panel, send: () => {} }));
  assert.equal(setPanelRoomy(true).roomy, true);
  const grown = panel.getBounds();
  panel.full = true;
  assert.equal(setPanelRoomy(false).roomy, false);
  assert.deepEqual(panel.getBounds(), grown, 'not resized in full screen');
  panel.left();
  assert.deepEqual(panel.getBounds(), before);
});

test('making room is switched over and over in full screen: one wait, and the last word counts', () => {
  const panel = macWindow();
  const { setPanelRoomy } = wirePanel(/** @type {any} */ ({ panel, send: () => {} }));
  setPanelRoomy(true);
  const grown = panel.getBounds();
  panel.full = true;
  for (let i = 0; i < 12; i++) setPanelRoomy(false);
  assert.equal(panel.listenerCount('leave-full-screen'), 1);
  assert.equal(setPanelRoomy(true).roomy, true);
  panel.left();
  assert.deepEqual(panel.getBounds(), grown, 'wanted again: it keeps its room');
});

test('the Mac menu offers full screen', () => {
  const noop = () => {};
  const menu = menuTemplate({ name: 'Shellby', showPanel: noop, openSettings: noop, newConversation: noop, help: noop, quit: noop });
  assert.ok(JSON.stringify(menu).includes('"togglefullscreen"'));
});
