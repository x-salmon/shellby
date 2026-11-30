// native-linux's windows (src/main/desktop/x11-windows.js) over a fake xcb.js:
// what each call reads, and what it asks the window manager for.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

// ---- a fake X server: windows with properties, atoms by name, and the requests sent to the root
const ATOMS = new Map();
const atom = name => { if (!ATOMS.has(name)) ATOMS.set(name, 100 + ATOMS.size); return ATOMS.get(name); };
const nameOf = id => [...ATOMS].find(([, v]) => v === id)?.[0];
let wins, sent, rootProps, order, parents, managed, restacks;
const ROOT = 1;
const fake = {
  available: () => true,
  atom,
  root: () => ROOT,
  numbers: (h, name) => ((h === ROOT ? rootProps : wins.get(h)?.props)?.[name] || []).map(v => (typeof v === 'string' ? atom(v) : v)),
  text: (h, name) => wins.get(h)?.text?.[name] || '',
  geometry: h => wins.get(h)?.geo || null,
  children: () => order.slice(),
  parentOf: h => (wins.has(h) || order.includes(h) ? (parents.get(h) ?? ROOT) : null),
  attributes: h => (wins.has(h) || order.includes(h) ? { overrideRedirect: !managed.has(h), viewable: true } : null),
  overrideRedirect: h => !managed.has(h),
  STACK: { ABOVE: 0, BELOW: 1 },
  restack: (h, mode, sibling = 0) => {
    restacks.push([h, mode === 0 ? 'above' : 'below', sibling]);
    order = order.filter(w => w !== h);
    const at = sibling ? order.indexOf(sibling) + (mode === 0 ? 1 : 0) : (mode === 0 ? order.length : 0);
    order.splice(at, 0, h);
    return true;
  },
  sendToRoot: buf => { sent.push({ window: buf.readUInt32LE(4), type: nameOf(buf.readUInt32LE(8)), data: [0, 1, 2, 3, 4].map(i => buf.readUInt32LE(12 + i * 4)) }); return true; },
  selectionOwner: () => 0,
  keyboardMapping: () => ({ per: 2, min: 8, syms: new Uint32Array([0x61, 0x41]) }),
  keymap: () => { const k = new Uint8Array(32); k[1] |= 1; return k; }, // keycode 8 down
  pointer: () => ({ x: 0, y: 0, mask: 1 << 8 }),
  warpPointer: () => true,
};
require.cache[path.resolve(__dirname, '../src/main/desktop/xcb.js')] = { id: 'xcb', loaded: true, exports: fake };
const W = require('../src/main/desktop/x11-windows');

const geo = (x, y, width, height) => ({ x, y, width, height });
beforeEach(() => {
  sent = [];
  restacks = [];
  // Bottom to top: the desktop's frame, gedit's frame, the game's frame. Clients sit in frames.
  order = [110, 120, 130];
  parents = new Map([[10, 110], [20, 120], [30, 130]]);
  managed = new Set([10, 20, 30, 110, 120, 130]);
  rootProps = { _NET_CLIENT_LIST_STACKING: [10, 20, 30], _NET_ACTIVE_WINDOW: [30], _NET_CURRENT_DESKTOP: [0] };
  wins = new Map([
    [10, { geo: geo(0, 0, 1920, 1080), props: { _NET_WM_WINDOW_TYPE: ['_NET_WM_WINDOW_TYPE_DESKTOP'] }, text: { WM_CLASS: 'desktop_window\0Nautilus\0' } }],
    [20, { geo: geo(100, 130, 800, 570), props: { _NET_FRAME_EXTENTS: [0, 0, 30, 0], _NET_WM_PID: [4242], _NET_WM_DESKTOP: [0] }, text: { WM_CLASS: 'gedit\0Gedit\0', _NET_WM_NAME: 'notes.txt' } }],
    [30, { geo: geo(50, 50, 400, 300), props: { _NET_WM_STATE: ['_NET_WM_STATE_FULLSCREEN'], _NET_WM_DESKTOP: [0] }, text: { WM_CLASS: 'steam_app_42\0Game\0' } }],
  ]);
});
const fakeWin = id => {
  const buf = Buffer.alloc(4); buf.writeUInt32LE(id);
  return { getNativeWindowHandle: () => buf, isDestroyed: () => false, once() {} };
};

test('topLevelWindows: app windows topmost first, never the desktop or his own', () => {
  assert.deepEqual(W.topLevelWindows(), [30, 20]);
  rootProps._NET_CLIENT_LIST_STACKING = [10, 20, 30, 31];
  wins.set(31, { geo: geo(0, 0, 10, 10), props: {}, text: {} });
  W.hwndOf(fakeWin(31));
  assert.deepEqual(W.topLevelWindows(), [30, 20], 'his own windows are left out');
});

test('without a window manager the root\'s children stand in for the stacking list', () => {
  rootProps._NET_CLIENT_LIST_STACKING = [];
  order = [10, 20, 30]; // no window manager, no frames: the apps' windows are the root's children
  parents = new Map();
  assert.deepEqual(W.topLevelWindows(), [30, 20]);
});

test('describe: frame from the decorations, name from WM_CLASS, the desktop as one class', () => {
  const d = W.describe(20, pid => ({ name: `pid${pid}`, full: `/usr/bin/pid${pid}` }));
  assert.deepEqual(d.frame, { left: 100, top: 100, right: 900, bottom: 700 }, 'the title bar is part of the frame');
  assert.equal(d.exe, 'gedit');
  assert.equal(d.pid, 4242);
  assert.equal(d.path, '/usr/bin/pid4242');
  assert.equal(d.captioned, true);
  assert.equal(d.topmost, false);
  assert.equal(W.describe(10).cls, 'desktop');
  assert.equal(W.describe(30).topmost, true, 'a fullscreen window is over everything');
  assert.equal(W.describe(99), null, 'gone');
});

test('quick: on another workspace reads as cloaked, minimized as not visible', () => {
  wins.get(20).props._NET_WM_DESKTOP = [2];
  assert.equal(W.quick(20).cloaked, true);
  assert.equal(W.quick(20).visible, false);
  wins.get(20).props._NET_WM_DESKTOP = [0xffffffff];
  assert.equal(W.quick(20).cloaked, false, 'on every workspace');
  wins.get(20).props._NET_WM_STATE = ['_NET_WM_STATE_HIDDEN'];
  assert.equal(W.quick(20).minimized, true);
  assert.deepEqual(W.quick(99), { gone: true });
});

test('foreground, frontWindow and notificationState read the active window', () => {
  assert.equal(W.foreground(), 30);
  assert.equal(W.notificationState(), W.QUNS.D3D_FULL_SCREEN, 'a fullscreen app is in front');
  rootProps._NET_ACTIVE_WINDOW = [20];
  assert.equal(W.notificationState(), 0);
  assert.deepEqual(W.frontWindow(), { hwnd: 20, pid: 4242, exe: 'gedit', title: 'notes.txt' });
});

test('his windows are stacked directly: on the desktop just above its icons\' frame', () => {
  const self = W.hwndOf(fakeWin(500));
  order.push(500);
  assert.equal(W.ownBy(self, W.desktopHost()), true);
  assert.equal(W.ownerOf(self), W.DESKTOP);
  assert.deepEqual(restacks, [[500, 'above', 110]]);
  assert.deepEqual(order, [110, 500, 120, 130], 'over the icons, under every app');
  assert.deepEqual(sent, [], 'nothing asked of the window manager, which ignores his windows');
});

test('with no desktop window he goes to the very bottom', () => {
  wins.delete(10);
  order = [120, 130];
  const self = W.hwndOf(fakeWin(504));
  order.push(504);
  W.ownByDesktop(self);
  assert.deepEqual(restacks, [[504, 'below', 0]]);
  assert.equal(order[0], 504);
});

test('perched, he sits just above the app\'s frame (not its client window)', () => {
  const self = W.hwndOf(fakeWin(501));
  order.push(501);
  assert.equal(W.ownBy(self, 20), true);
  assert.equal(W.ownerOf(self), 20);
  assert.deepEqual(restacks, [[501, 'above', 120]]);
  assert.deepEqual(order, [110, 120, 501, 130]);
  W.float(self);
  assert.equal(W.ownerOf(self), 0, 'floating is nobody\'s');
  assert.equal(order.at(-1), 501, 'and over everything for now');
  assert.equal(W.ownBy(self, 99), false, 'a window that\'s gone');
});

test('restack speaks desktop-layer.js\'s SetWindowPos codes', () => {
  const self = W.hwndOf(fakeWin(502));
  const other = W.hwndOf(fakeWin(503));
  order.push(502, 503);
  assert.equal(W.restack(self, 1), true);
  assert.equal(W.ownerOf(self), W.DESKTOP, '1: the bottom is the desktop layer');
  W.restack(self, -1);
  assert.equal(order.at(-1), 502, '-1: over everything');
  assert.equal(W.ownerOf(self), 0);
  W.restack(self, other);
  assert.equal(order.indexOf(502), order.indexOf(503) - 1, 'just under one of his own');
  assert.equal(W.restack(777, 1), false, 'not one of his');
});

test('a window the window manager does manage is asked for through EWMH instead', () => {
  const self = W.hwndOf(fakeWin(505));
  order.push(505);
  managed.add(505);
  wins.delete(10);
  order = order.filter(w => w !== 110);
  W.ownByDesktop(self);
  assert.deepEqual(restacks, []);
  assert.deepEqual(sent.map(m => [m.type, nameOf(m.data[1])]), [['_NET_WM_STATE', '_NET_WM_STATE_BELOW']]);
});

test('input: a held key by its Windows code, a held button, the cursor moved', () => {
  assert.equal(W.keyDown(0x41), true, 'A is keycode 8 in the fake mapping, and it is down');
  assert.equal(W.keyDown(0x42), false);
  assert.equal(W.mouseDown(), true);
  assert.equal(W.setCursor(5, 5), true);
});

test('driving another window goes through the window manager, as a pager would', () => {
  W.close(20);
  W.minimize(20);
  W.move(20, 300, 200);
  assert.deepEqual(sent.map(m => m.type), ['_NET_CLOSE_WINDOW', 'WM_CHANGE_STATE', '_NET_MOVERESIZE_WINDOW']);
  assert.deepEqual(sent[2].data.slice(0, 3), [(1 << 8) | (1 << 9) | (2 << 12), 300, 200]);
});
