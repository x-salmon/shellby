// The X11 pieces that need no X server (src/main/desktop/x11-pure.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const X = require('../src/main/desktop/x11-pure');

test('clientMessage lays out a 32-byte format-32 ClientMessage for xcb_send_event', () => {
  const b = X.clientMessage(0x1200003, 0x15a, [X.STATE_ADD, 0x160, 0x161, X.SOURCE_APP]);
  assert.equal(b.length, X.EVENT_BYTES);
  assert.equal(b[0], 33, 'ClientMessage');
  assert.equal(b[1], 32, 'format');
  assert.equal(b.readUInt32LE(4), 0x1200003, 'window');
  assert.equal(b.readUInt32LE(8), 0x15a, 'message type');
  assert.deepEqual([0, 1, 2, 3, 4].map(i => b.readUInt32LE(12 + i * 4)), [1, 0x160, 0x161, 1, 0]);
});

test('stateFlags reads what perch.js needs out of _NET_WM_STATE', () => {
  const atoms = { _NET_WM_STATE_HIDDEN: 10, _NET_WM_STATE_MAXIMIZED_VERT: 11, _NET_WM_STATE_MAXIMIZED_HORZ: 12, _NET_WM_STATE_FULLSCREEN: 13, _NET_WM_STATE_ABOVE: 14, _NET_WM_STATE_BELOW: 15 };
  assert.deepEqual(X.stateFlags([11, 12, 14], atoms), { minimized: false, maximized: true, fullscreen: false, above: true, below: false, skipTaskbar: false });
  assert.equal(X.stateFlags([11], atoms).maximized, false, 'only both directions count as maximized');
  assert.equal(X.stateFlags(new Uint32Array([10]), atoms).minimized, true);
  assert.equal(X.stateFlags(null, atoms).minimized, false);
  assert.equal(X.stateFlags([0], {}).minimized, false, 'an atom the display never named matches nothing');
});

test('frameRect adds the window manager\'s frame and takes off a GTK app\'s shadow', () => {
  const geo = { x: 100, y: 80, width: 800, height: 600 };
  assert.deepEqual(X.frameRect(geo), { left: 100, top: 80, right: 900, bottom: 680 });
  assert.deepEqual(X.frameRect(geo, [2, 2, 30, 2]), { left: 98, top: 50, right: 902, bottom: 682 });
  assert.deepEqual(X.frameRect(geo, null, [20, 20, 15, 25]), { left: 120, top: 95, right: 880, bottom: 655 });
  assert.deepEqual(X.frameRect(geo, [1, 2]), { left: 100, top: 80, right: 900, bottom: 680 }, 'a malformed list is ignored');
});

test('keysymOf maps Windows virtual keys to X keysyms', () => {
  assert.equal(X.keysymOf(0x41), 0x61, 'A -> a');
  assert.equal(X.keysymOf(0x5a), 0x7a);
  assert.equal(X.keysymOf(0x35), 0x35, 'digits are themselves');
  assert.equal(X.keysymOf(0x70), 0xffbe, 'F1');
  assert.equal(X.keysymOf(0x7b), 0xffc9, 'F12');
  assert.equal(X.keysymOf(0x20), 0x20, 'space');
  assert.equal(X.keysymOf(0xa2), 0xffe3, 'left Ctrl');
  assert.equal(X.keysymOf(0x5b), 0xffeb, 'the Windows key is Super');
  assert.equal(X.keysymOf(0xff), null);
  assert.equal(X.keysymOf(undefined), null);
});

test('keyIsDown reads one bit of the 32-byte keymap', () => {
  const keys = new Uint8Array(32);
  keys[38 >> 3] |= 1 << (38 & 7);
  assert.equal(X.keyIsDown(keys, 38), true);
  assert.equal(X.keyIsDown(keys, 39), false);
  assert.equal(X.keyIsDown(keys, 300), false);
  assert.equal(X.keyIsDown(null, 38), false);
});

test('keycodesFor finds every keycode that types a keysym', () => {
  // keycodes 8.. with 2 keysyms each: 8 -> (a, A), 9 -> (b, B), 10 -> (a, none)
  const syms = [0x61, 0x41, 0x62, 0x42, 0x61, 0];
  assert.deepEqual(X.keycodesFor(syms, 2, 8, 0x61), [8, 10]);
  assert.deepEqual(X.keycodesFor(syms, 2, 8, 0x63), []);
  assert.deepEqual(X.keycodesFor(syms, 0, 8, 0x61), []);
});

test('anyButton: buttons 1-3 count, modifiers alone do not', () => {
  assert.equal(X.anyButton(1 << 8), true);
  assert.equal(X.anyButton(1 << 10), true);
  assert.equal(X.anyButton(1 | 4), false, 'Shift and Ctrl');
});
