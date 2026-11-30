// Click-through windows that still hear the pointer (src/main/desktop/mouse-through.js):
// Electron's forward on Windows and macOS, main's own forwarding on Linux.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setThrough, localPoint } = require('../src/main/desktop/mouse-through');

function fakeWin(bounds = { x: 100, y: 200, width: 300, height: 150 }) {
  const w = {
    ignore: [], sent: [], destroyed: false, onClosed: null,
    setIgnoreMouseEvents: (on, opts) => w.ignore.push({ on, opts }),
    isDestroyed: () => w.destroyed,
    getBounds: () => bounds,
    once: (ev, fn) => { if (ev === 'closed') w.onClosed = fn; },
    webContents: { sendInputEvent: e => w.sent.push(e) },
  };
  return w;
}
function fakeTimers() {
  const t = { fns: [], cleared: 0 };
  t.setInterval = fn => { t.fns.push(fn); return { id: t.fns.length }; };
  t.run = () => t.fns.forEach(fn => fn());
  return t;
}

test('localPoint: the pointer in the window, or null outside it', () => {
  const b = { x: 100, y: 200, width: 300, height: 150 };
  assert.deepEqual(localPoint({ x: 150, y: 250 }, b), { x: 50, y: 50 });
  assert.deepEqual(localPoint({ x: 100, y: 200 }, b), { x: 0, y: 0 });
  assert.equal(localPoint({ x: 400, y: 250 }, b), null, 'the right edge is outside');
  assert.equal(localPoint({ x: 99, y: 250 }, b), null);
  assert.equal(localPoint({ x: 150, y: 350 }, b), null);
});

test('Windows and macOS: Electron forwards the pointer itself, and nothing polls', () => {
  for (const platform of ['win32', 'darwin']) {
    const w = fakeWin();
    const t = fakeTimers();
    setThrough(w, true, { platform, setIntervalImpl: t.setInterval });
    setThrough(w, false, { platform, setIntervalImpl: t.setInterval });
    assert.deepEqual(w.ignore, [{ on: true, opts: { forward: true } }, { on: false, opts: { forward: true } }], platform);
    assert.equal(t.fns.length, 0, platform);
  }
});

test('Linux: while clicks go through, the page hears moves over the window and one leave', () => {
  const w = fakeWin();
  const t = fakeTimers();
  let cursor = { x: 150, y: 250 };
  const screen = { getCursorScreenPoint: () => cursor };
  setThrough(w, true, { platform: 'linux', screen, setIntervalImpl: t.setInterval });
  assert.deepEqual(w.ignore, [{ on: true, opts: undefined }], 'plain ignore: Linux has no forward');
  t.run();
  assert.deepEqual(w.sent, [{ type: 'mouseMove', x: 50, y: 50 }]);
  t.run();
  assert.equal(w.sent.length, 1, 'a still pointer is heard once');
  cursor = { x: 160, y: 255 };
  t.run();
  assert.deepEqual(w.sent.at(-1), { type: 'mouseMove', x: 60, y: 55 });
  cursor = { x: 5, y: 5 };
  t.run();
  t.run();
  assert.deepEqual(w.sent.slice(2), [{ type: 'mouseLeave', x: 0, y: 0 }], 'one leave, then quiet');
});

test('Linux: taking clicks again stops the poll; going through again starts one, never two', () => {
  const w = fakeWin();
  const t = fakeTimers();
  const screen = { getCursorScreenPoint: () => ({ x: 150, y: 250 }) };
  const opts = { platform: 'linux', screen, setIntervalImpl: t.setInterval };
  setThrough(w, true, opts);
  setThrough(w, true, opts);
  assert.equal(t.fns.length, 1, 'already polling');
  setThrough(w, false, opts);
  t.run();
  assert.equal(w.sent.length, 0, 'a stopped poll sends nothing (real events come in now)');
  setThrough(w, true, opts);
  assert.equal(t.fns.length, 2);
  t.run();
  assert.equal(w.sent.length, 1);
});

test('Linux: a closed window stops its poll and is never touched again', () => {
  const w = fakeWin();
  const t = fakeTimers();
  const screen = { getCursorScreenPoint: () => ({ x: 150, y: 250 }) };
  setThrough(w, true, { platform: 'linux', screen, setIntervalImpl: t.setInterval });
  w.destroyed = true;
  t.run();
  assert.equal(w.sent.length, 0);
  setThrough(w, true, { platform: 'linux', screen, setIntervalImpl: t.setInterval });
  assert.equal(w.ignore.length, 1, 'a destroyed window is left alone');
});
