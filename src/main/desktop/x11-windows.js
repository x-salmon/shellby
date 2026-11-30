// native-linux.js's windows: other apps' (read through xcb.js) and his own
// (placed through Electron and the window manager's EWMH requests).
//
// A handle is an X window id. Other apps' windows come from the window manager's
// _NET_CLIENT_LIST_STACKING (or, with none running, the root's children), and
// are described from their EWMH properties. His own windows are outside the
// window manager's care (see below) and stacked directly: "the desktop" is just
// above the desktop's icons (or the very bottom), as the Mac has a level for it.
// While he sits on an app's window he's stacked just above its frame, and a light
// watch puts him back there when it's raised (macOS has no owned windows either).
//
// Rects are in X's physical pixels, as native-windows'; desktop/units.js converts.
'use strict';

const xcb = require('./xcb');
const X = require('./x11-pure');

const DESKTOP = -1;
const FOLLOW_MS = 250;
const QUNS = Object.freeze({ BUSY: 2, D3D_FULL_SCREEN: 3, PRESENTATION: 4 });
const SOURCE_PAGER = 2; // EWMH: a request from a pager or taskbar, honoured where an app's may not be
const ICONIC_STATE = 3; // WM_CHANGE_STATE: minimize
const STACK_ABOVE = 0;

const STATE_ATOMS = [
  '_NET_WM_STATE_HIDDEN', '_NET_WM_STATE_MAXIMIZED_VERT', '_NET_WM_STATE_MAXIMIZED_HORZ',
  '_NET_WM_STATE_FULLSCREEN', '_NET_WM_STATE_ABOVE', '_NET_WM_STATE_BELOW', '_NET_WM_STATE_SKIP_TASKBAR',
];
// Windows that are part of the desktop, not an app: never perched on, never "covering" him.
const SHELL_TYPES = ['_NET_WM_WINDOW_TYPE_DESKTOP', '_NET_WM_WINDOW_TYPE_DOCK'];
const TOOL_TYPES = ['_NET_WM_WINDOW_TYPE_TOOLBAR', '_NET_WM_WINDOW_TYPE_MENU', '_NET_WM_WINDOW_TYPE_UTILITY',
  '_NET_WM_WINDOW_TYPE_SPLASH', '_NET_WM_WINDOW_TYPE_DROPDOWN_MENU', '_NET_WM_WINDOW_TYPE_POPUP_MENU',
  '_NET_WM_WINDOW_TYPE_TOOLTIP', '_NET_WM_WINDOW_TYPE_NOTIFICATION', '_NET_WM_WINDOW_TYPE_COMBO', '_NET_WM_WINDOW_TYPE_DND'];

const available = () => xcb.available();

/** @type {Record<string, number>} */
let stateIds = {};
function stateAtoms() {
  if (!Object.keys(stateIds).length) stateIds = Object.fromEntries(STATE_ATOMS.map(n => [n, xcb.atom(n)]));
  return stateIds;
}

/** The window's EWMH type names ('' when it doesn't say, which EWMH reads as NORMAL). */
function typeOf(h) {
  const ids = xcb.numbers(h, '_NET_WM_WINDOW_TYPE');
  if (!ids.length) return '';
  const names = [...SHELL_TYPES, ...TOOL_TYPES, '_NET_WM_WINDOW_TYPE_DIALOG', '_NET_WM_WINDOW_TYPE_NORMAL'];
  return names.find(n => ids.includes(xcb.atom(n))) || '';
}

// ---------------------------------------------------------------- other apps' windows

/** Client windows, topmost first: the window manager's stacking list, else the root's children. */
function stacking() {
  const list = xcb.numbers(xcb.root(), '_NET_CLIENT_LIST_STACKING');
  return (list.length ? list : xcb.children()).slice().reverse();
}

function frameOf(h) {
  const geo = xcb.geometry(h);
  if (!geo) return null;
  return X.frameRect(geo, xcb.numbers(h, '_NET_FRAME_EXTENTS'), xcb.numbers(h, '_GTK_FRAME_EXTENTS'));
}

/** native-windows' quick(): the cheap read, every frame while he rides a window. */
function quick(h) {
  const frame = h ? frameOf(h) : null;
  if (!frame) return { gone: true };
  const s = X.stateFlags(xcb.numbers(h, '_NET_WM_STATE'), stateAtoms());
  // On another workspace: off screen for now, as a cloaked window is on Windows.
  const desk = xcb.numbers(h, '_NET_WM_DESKTOP')[0];
  const current = xcb.numbers(xcb.root(), '_NET_CURRENT_DESKTOP')[0];
  const cloaked = desk !== undefined && current !== undefined && desk !== 0xffffffff && desk !== current;
  return { gone: false, frame, visible: !s.minimized && !cloaked, minimized: s.minimized, maximized: s.maximized, cloaked, hung: false };
}

/** WM_CLASS: "instance\0Class\0" -> { instance, cls }. */
function classOf(h) {
  const [instance = '', cls = ''] = xcb.text(h, 'WM_CLASS').split('\0');
  return { instance, cls };
}

/** A window's title: EWMH's UTF-8 one, else the old one. */
const titleOf = h => xcb.text(h, '_NET_WM_NAME') || xcb.text(h, 'WM_NAME');

/** @typedef {(pid: number) => { name: string, full: string }} ImageOf */

/**
 * native-windows' describe(): everything perch.js judges a window by.
 * @param {number} h @param {ImageOf} [imageOf] the program behind a pid (native-linux's, from /proc)
 */
function describe(h, imageOf = () => ({ name: '', full: '' })) {
  const q = quick(h);
  if (q.gone) return null;
  const pid = xcb.numbers(h, '_NET_WM_PID')[0] || 0;
  const { instance, cls } = classOf(h);
  const type = typeOf(h);
  const s = X.stateFlags(xcb.numbers(h, '_NET_WM_STATE'), stateAtoms());
  const image = imageOf(pid);
  return {
    hwnd: h, pid,
    // The app's name, as perch's "Not on <app>" and the ignore list show it.
    exe: (instance || image.name).toLowerCase(), path: image.full,
    // The desktop and panels read as one class, as Progman and Shell_TrayWnd do on Windows.
    cls: SHELL_TYPES.includes(type) ? 'desktop' : cls,
    rect: q.frame, ...q,
    captioned: type === '' || type === '_NET_WM_WINDOW_TYPE_NORMAL' || type === '_NET_WM_WINDOW_TYPE_DIALOG',
    child: false, tool: TOOL_TYPES.includes(type),
    topmost: s.above || s.fullscreen, noActivate: false, clickThrough: false,
    owned: xcb.numbers(h, 'WM_TRANSIENT_FOR').some(Boolean),
  };
}

/** Visible top-level app windows, topmost first. */
function topLevelWindows() {
  return stacking().filter(h => {
    if (mine.has(h)) return false;
    const type = typeOf(h);
    return !SHELL_TYPES.includes(type) && !TOOL_TYPES.includes(type);
  });
}

const foreground = () => xcb.numbers(xcb.root(), '_NET_ACTIVE_WINDOW')[0] || 0;

/**
 * The window in front, for the time tracker.
 * @param {ImageOf} [imageOf]
 */
function frontWindow(imageOf = () => ({ name: '', full: '' })) {
  const h = foreground();
  if (!h) return null;
  const pid = xcb.numbers(h, '_NET_WM_PID')[0] || 0;
  return { hwnd: h, pid, exe: (classOf(h).instance || imageOf(pid).name).toLowerCase(), title: titleOf(h) };
}

const isWindow = h => !!h && !!xcb.geometry(h);
const isVisible = h => { const q = quick(h); return !q.gone && q.visible; };

/** A fullscreen window in front: the system's "don't interrupt" (QUNS_RUNNING_D3D_FULL_SCREEN). */
function notificationState() {
  const h = foreground();
  if (!h) return 0;
  return X.stateFlags(xcb.numbers(h, '_NET_WM_STATE'), stateAtoms()).fullscreen ? QUNS.D3D_FULL_SCREEN : 0;
}

// ---------------------------------------------------------------- asking the window manager

/** One EWMH request about window `h`, sent to the root as the spec asks. */
function request(h, name, data) {
  const type = xcb.atom(name);
  return !!type && xcb.sendToRoot(X.clientMessage(h, type, data));
}

/** Add or remove up to two _NET_WM_STATE flags. */
function setState(h, add, a, b = '') {
  return request(h, '_NET_WM_STATE', [add ? X.STATE_ADD : X.STATE_REMOVE, xcb.atom(a), b ? xcb.atom(b) : 0, X.SOURCE_APP]);
}

/** Restack `h` just above `sibling` (or to the top of its layer, sibling 0). */
const restackAbove = (h, sibling) => request(h, '_NET_RESTACK_WINDOW', [SOURCE_PAGER, sibling, STACK_ABOVE]);

// Probe and e2e helpers (and the shove prank): drive someone else's window.
const focus = h => request(h, '_NET_ACTIVE_WINDOW', [SOURCE_PAGER, 0, 0]);
const restore = focus;
const minimize = h => request(h, 'WM_CHANGE_STATE', [ICONIC_STATE]);
const close = h => request(h, '_NET_CLOSE_WINDOW', [0, SOURCE_PAGER]);
// _NET_MOVERESIZE_WINDOW: gravity from the window (0), x and y set (bits 8, 9), from a pager (bit 13).
const move = (h, px, py) => request(h, '_NET_MOVERESIZE_WINDOW', [(1 << 8) | (1 << 9) | (SOURCE_PAGER << 12), px, py, 0, 0]);

// ---------------------------------------------------------------- input

function keyDown(vk) {
  const sym = X.keysymOf(vk);
  const map = sym == null ? null : xcb.keyboardMapping();
  const keys = map && xcb.keymap();
  return !!keys && X.keycodesFor(map.syms, map.per, map.min, sym).some(code => X.keyIsDown(keys, code));
}
const mouseDown = () => X.anyButton(xcb.pointer()?.mask || 0);
const setCursor = (px, py) => xcb.warpPointer(px, py);

// ---------------------------------------------------------------- his own windows
//
// His windows are focusable: false, which Electron makes override-redirect on X11:
// the window manager never manages them, so it would ignore any request about
// them. They're stacked directly (ConfigureWindow), which the server does at once,
// against the windows the manager stacks: each app's frame (the window manager's
// outer window round it, a child of the root). A window that is managed (not his,
// usually) is asked for through EWMH instead.

/** @type {Map<number, any>} X window id -> his BrowserWindow */
const mine = new Map();
/** @type {Map<number, number>} his window -> the one he's above (or DESKTOP) */
const owners = new Map();
/** @type {Map<number, NodeJS.Timeout>} */
const follows = new Map();
/** @type {Set<number>} his windows kept over everything ("Stay on top of my apps") */
const onTop = new Set();

/** native-windows' hwndOf(): his window's X id, remembered so the calls below can find it. */
function hwndOf(win) {
  const buf = win.getNativeWindowHandle();
  const id = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
  if (id && !mine.has(id)) {
    mine.set(id, win);
    win.once?.('closed', () => { mine.delete(id); owners.delete(id); onTop.delete(id); stopFollowing(id); });
  }
  return id;
}

const winOf = h => {
  const w = mine.get(h);
  return w && !w.isDestroyed() ? w : null;
};

const MAX_DEPTH = 8;
/** The child of the root a window sits in: an app's frame, or itself when it has none. */
function topLevelOf(h) {
  const root = xcb.root();
  let w = h;
  for (let i = 0; i < MAX_DEPTH; i++) {
    const parent = xcb.parentOf(w);
    if (parent == null) return 0;
    if (parent === root || parent === 0) return w;
    w = parent;
  }
  return w;
}

/** The desktop's own window (icons drawn by Nautilus, KDE, Xfce), as a child of the root, or 0. */
function desktopWindow() {
  const h = stacking().find(w => typeOf(w) === '_NET_WM_WINDOW_TYPE_DESKTOP');
  return h ? topLevelOf(h) : 0;
}

/** Stack his window above (or below) a root child, or to the top (bottom) with none. */
function place(self, mode, sibling = 0) {
  if (!xcb.overrideRedirect(self)) {
    // Managed after all: the window manager decides, so ask it.
    if (mode === xcb.STACK.BELOW && !sibling) return setState(self, true, '_NET_WM_STATE_BELOW');
    return restackAbove(self, sibling);
  }
  return xcb.restack(self, mode, sibling);
}

/** Bottom to top, the root's children: where his windows and every frame really are. */
const order = () => xcb.children();

const TOP = -3;

/**
 * An app's window shown over him: one the window manager stacks (not someone's
 * menu or tooltip, which are override-redirect like his and come and go on
 * their own) that's on screen.
 */
function coversHim(w) {
  if (mine.has(w)) return false;
  const at = xcb.attributes(w);
  return !!at && at.viewable && !at.overrideRedirect;
}

/** Is `self` where it should be: above `target` (a root child), or over every app (TOP)? */
function inPlace(self, target) {
  const list = order();
  const s = list.indexOf(self);
  if (s === -1) return true; // not there: nothing to fix
  if (target === TOP) return !list.slice(s + 1).some(coversHim);
  const t = list.indexOf(target);
  return t === -1 || s > t;
}

function stopFollowing(self) {
  clearInterval(follows.get(self));
  follows.delete(self);
}

/** Keep him where he was put while the window manager raises others. `target` is a root child, or TOP. */
function follow(self, target) {
  stopFollowing(self);
  const timer = setInterval(() => {
    if (!winOf(self)) return stopFollowing(self);
    if (!inPlace(self, target)) place(self, xcb.STACK.ABOVE, target === TOP ? 0 : target);
  }, FOLLOW_MS);
  timer.unref?.();
  follows.set(self, timer);
}

const desktopHost = () => (available() ? DESKTOP : 0);
const ownerOf = h => owners.get(h) || 0;

/** Down on the desktop's layer: just above its icons when it draws them, else the very bottom. */
function toDesktop(self) {
  const icons = desktopWindow();
  if (icons) {
    place(self, xcb.STACK.ABOVE, icons);
    follow(self, icons); // a desktop that restarts comes back over him otherwise
  } else {
    stopFollowing(self);
    place(self, xcb.STACK.BELOW);
  }
}

/**
 * native-windows' ownBy(): down on the desktop's layer (below every app), or
 * just above an app's window and kept there. False when there's nowhere to go.
 */
function ownBy(self, owner) {
  if (!winOf(self) || !owner || !available()) return false;
  onTop.delete(self);
  if (owner === DESKTOP) {
    toDesktop(self);
  } else {
    const frame = topLevelOf(owner);
    if (!frame) return false;
    place(self, xcb.STACK.ABOVE, frame);
    follow(self, frame);
  }
  owners.set(self, owner);
  return true;
}

function raiseAbove(self, owner) {
  if (!winOf(self) || !owner || owner === DESKTOP) return false;
  const frame = topLevelOf(owner);
  return !!frame && place(self, xcb.STACK.ABOVE, frame);
}

const ownByDesktop = self => ownBy(self, DESKTOP);

/** In the air: over the ordinary windows, nobody's. Never takes focus. */
function float(self) {
  if (!winOf(self)) return false;
  stopFollowing(self);
  owners.delete(self);
  return place(self, xcb.STACK.ABOVE);
}

/**
 * desktop-layer.js's restacking, given Windows' SetWindowPos "insert after":
 * 1 the bottom (the desktop's layer), -1 topmost, -2 not topmost, 0 the top of
 * the ordinary windows, or one of his own windows to go just under.
 */
function restack(self, after) {
  if (!winOf(self)) return false;
  if (after === 1) return ownBy(self, DESKTOP);
  if (after === -1) {
    onTop.add(self);
    owners.delete(self);
    place(self, xcb.STACK.ABOVE);
    follow(self, TOP);
    return true;
  }
  if (after === -2) {
    if (onTop.delete(self)) stopFollowing(self);
    return true;
  }
  if (after === 0) return place(self, xcb.STACK.ABOVE);
  if (!winOf(after)) return false;
  return place(self, xcb.STACK.BELOW, after);
}

/** Is there a compositor? Without one, a transparent window draws on black. */
const composited = () => !!xcb.selectionOwner('_NET_WM_CM_S0');

module.exports = {
  available, topLevelWindows, describe, quick, foreground, frontWindow, isWindow, isVisible, notificationState,
  focus, restore, minimize, close, move, keyDown, mouseDown, setCursor,
  hwndOf, desktopHost, ownerOf, ownBy, ownByDesktop, raiseAbove, float, restack, composited,
  DESKTOP, QUNS,
};
