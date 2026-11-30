// The X11 client over libxcb (src/main/desktop/xcb.js) against a real X server:
// Linux only, on the display SHELLBY_TEST_DISPLAY names (an Xvfb of its own:
// scripts/test.js keeps unit tests off your desktop's).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const DISPLAY = process.env.SHELLBY_TEST_DISPLAY;
const skip = process.platform !== 'linux' ? 'X11 is Linux-only' : !DISPLAY && 'set SHELLBY_TEST_DISPLAY to an Xvfb display';
if (!skip) process.env.DISPLAY = DISPLAY;
const NO_SUCH_WINDOW = 0x7ffffe;

test('connects, and names atoms the same way twice', { skip }, () => {
  const X = require('../src/main/desktop/xcb');
  assert.equal(X.available(), true);
  assert.ok(X.root() > 0);
  const a = X.atom('_NET_WM_STATE');
  assert.ok(a > 0);
  assert.equal(X.atom('_NET_WM_STATE'), a);
});

test('the root window covers the screen', { skip }, () => {
  const X = require('../src/main/desktop/xcb');
  const g = X.geometry(X.root());
  assert.equal(g.x, 0);
  assert.equal(g.y, 0);
  assert.ok(g.width > 0 && g.height > 0);
});

test('a warped pointer is where it was put; the keymap is 32 bytes', { skip }, () => {
  const X = require('../src/main/desktop/xcb');
  assert.equal(X.warpPointer(123, 45), true);
  const p = X.pointer();
  assert.deepEqual([p.x, p.y], [123, 45]);
  assert.equal(X.keymap().length, 32);
});

test('the keyboard mapping finds the key that types "a"', { skip }, () => {
  const X = require('../src/main/desktop/xcb');
  const P = require('../src/main/desktop/x11-pure');
  const m = X.keyboardMapping();
  assert.ok(m.per > 0);
  assert.ok(P.keycodesFor(m.syms, m.per, m.min, P.keysymOf(0x41)).length > 0);
});

test('a window that isn\'t there is a null answer, never an error that ends the process', { skip }, () => {
  const X = require('../src/main/desktop/xcb');
  assert.equal(X.geometry(NO_SUCH_WINDOW), null);
  assert.equal(X.text(NO_SUCH_WINDOW, 'WM_NAME'), '');
  assert.deepEqual(X.numbers(NO_SUCH_WINDOW, '_NET_WM_STATE'), []);
  assert.ok(X.available(), 'still connected');
});
