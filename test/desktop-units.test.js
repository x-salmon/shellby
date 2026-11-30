// Screen pixels and DIPs on each OS (src/main/desktop/units.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const U = require('../src/main/desktop/units');

const screenAt = scaleFactor => ({
  getPrimaryDisplay: () => ({ scaleFactor }),
  screenToDipRect: (_w, r) => ({ ...r, via: 'electron' }),
  dipToScreenRect: (_w, r) => ({ ...r, via: 'electron' }),
  dipToScreenPoint: p => ({ ...p, via: 'electron' }),
});
const native = { left: 300, top: 150, right: 900, bottom: 750 };

test('Windows converts through Electron; macOS points already are DIPs', () => {
  assert.equal(U.toDipRect(screenAt(2), native, 'win32').via, 'electron');
  assert.equal(U.toScreenPoint(screenAt(2), { x: 1, y: 2 }, 'win32').via, 'electron');
  assert.deepEqual(U.toDipRect(screenAt(2), native, 'darwin'), { x: 300, y: 150, width: 600, height: 600 });
  assert.deepEqual(U.toScreenPoint(screenAt(2), { x: 1, y: 2 }, 'darwin'), { x: 1, y: 2 });
});

test('Linux divides X\'s physical pixels by the one scale factor, and multiplies back', () => {
  assert.deepEqual(U.toDipRect(screenAt(1), native, 'linux'), { x: 300, y: 150, width: 600, height: 600 });
  assert.deepEqual(U.toDipRect(screenAt(1.5), native, 'linux'), { x: 200, y: 100, width: 400, height: 400 });
  assert.deepEqual(U.toScreenRect(screenAt(2), { x: 10, y: 20, width: 30, height: 40 }, 'linux'), { x: 20, y: 40, width: 60, height: 80 });
  assert.deepEqual(U.toScreenPoint(screenAt(1.25), { x: 100, y: 7 }, 'linux'), { x: 125, y: 9 });
});

test('Linux with no display information counts as scale 1', () => {
  assert.deepEqual(U.toDipRect({}, native, 'linux'), { x: 300, y: 150, width: 600, height: 600 });
});
