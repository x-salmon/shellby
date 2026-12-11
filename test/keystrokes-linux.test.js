// Typing along on Linux: keys let go, counted from X11's keymap (src/main/keystrokes.js).
const test = require('node:test');
const assert = require('node:assert');
const { releases, watchLinux } = require('../src/main/keystrokes');

const map = (...down) => { const m = new Uint8Array(32); for (const k of down) m[k >> 3] |= 1 << (k & 7); return m; };

test('keystrokes linux: a key that was down and now isn\'t counts once; held or new ones don\'t', () => {
  assert.equal(releases(map(38, 39), map(39)), 1);
  assert.equal(releases(map(38), map(38)), 0, 'held (autorepeat) is not a release');
  assert.equal(releases(map(), map(38)), 0, 'a press is counted when it comes up');
  assert.equal(releases(map(10, 200, 255), map()), 3);
  assert.equal(releases(null, map()), 0);
});

test('keystrokes linux: the watcher calls onKey per release and stops cleanly', async () => {
  const maps = [map(), map(38), map(38, 40), map(), map()];
  let i = 0;
  const xcb = { keymap: () => maps[Math.min(i++, maps.length - 1)] };
  let n = 0;
  const stop = watchLinux(() => n++, { xcb, every: 2 });
  await new Promise(r => setTimeout(r, 40));
  stop();
  assert.equal(n, 2);
  assert.equal(watchLinux(() => {}, { xcb: { keymap: () => null } }), null, 'no X server: can\'t hear the keyboard');
});
