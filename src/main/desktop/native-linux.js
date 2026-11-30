// native-windows.js for Linux: the same functions, so perching, the desktop
// layer, dev servers and the rest read one interface on all three OSes.
//
// What's here now needs no X server: processes come from /proc, and locking the
// screen asks logind. The window calls (other apps' windows, the desktop layer,
// keys and the cursor) will talk to X11 through koffi (docs/LINUX.md); until
// then they answer "nothing there" (0, null, false, []), never an exception,
// exactly as native-windows does when koffi is missing. available() stays false
// so perching and the desktop layer keep themselves off.
//
// Shellby runs as an X11 client on Linux (XWayland under a Wayland desktop), so
// a handle is an X window id.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// The kernel's clock for /proc/<pid>/stat times. USER_HZ is fixed at 100 on every
// architecture Linux ships for desktops (x86, arm64), whatever CONFIG_HZ is.
const USER_HZ = 100;
const DESKTOP = -1;      // desktopHost(): "the desktop", as on a Mac (a layer, not a window)
const LOCK_TIMEOUT_MS = 3000;
const QUNS = Object.freeze({ BUSY: 2, D3D_FULL_SCREEN: 3, PRESENTATION: 4 });

const readText = p => fs.readFileSync(p, 'utf8');

/**
 * /proc/<pid>/stat -> { state, startTicks }, or null. The program's name (field 2)
 * sits in parentheses and may itself hold spaces or parentheses, so the fields
 * are counted from the last ')'. Pure.
 */
function parseProcStat(text) {
  const s = String(text || '');
  const close = s.lastIndexOf(')');
  if (close < 0) return null;
  const rest = s.slice(close + 2).split(' ');
  // rest[0] is field 3 (state); field 22 (starttime) is rest[19].
  const startTicks = Number(rest[19]);
  if (!rest[0] || !Number.isFinite(startTicks)) return null;
  return { state: rest[0], startTicks };
}

/** /proc/stat -> boot time in ms since the epoch, or null. Pure. */
function parseBootTime(text) {
  const m = /^btime\s+(\d+)$/m.exec(String(text || ''));
  return m ? Number(m[1]) * 1000 : null;
}

let bootMs;
const bootTime = (read = readText) => {
  if (bootMs === undefined) { try { bootMs = parseBootTime(read('/proc/stat')); } catch { bootMs = null; } }
  return bootMs;
};

/**
 * native-windows' processInfo(): running, and since when. A zombie has ended.
 * -> { alive, createdAt (ms) }; a pid that isn't there is { alive: false }.
 */
function processInfo(pid, read = readText) {
  if (!Number.isInteger(pid) || pid <= 0) return { alive: false, createdAt: null };
  let stat;
  try { stat = parseProcStat(read(`/proc/${pid}/stat`)); } catch { return { alive: false, createdAt: null }; }
  if (!stat) return { alive: false, createdAt: null };
  const boot = bootTime(read);
  const createdAt = boot == null ? null : Math.round(boot + (stat.startTicks * 1000) / USER_HZ);
  return { alive: stat.state !== 'Z' && stat.state !== 'X', createdAt };
}

/**
 * native-windows' imageOf(): the program's name (lower case) and full path. The
 * executable's link is only readable for your own processes; anyone's name is
 * in /proc/<pid>/comm (cut to 15 characters).
 */
function imageOf(pid, { readlink = p => fs.readlinkSync(p), read = readText } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return { name: '', full: '' };
  try {
    const full = readlink(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '');
    return { name: path.posix.basename(full).toLowerCase(), full };
  } catch { /* someone else's: just the name */ }
  try {
    const name = read(`/proc/${pid}/comm`).trim();
    return { name: name.toLowerCase(), full: name };
  } catch { return { name: '', full: '' }; }
}

/** @type {ReadonlyArray<[string, string[]]>} */
const LOCKERS = [['loginctl', ['lock-session']], ['xdg-screensaver', ['lock']]];

/** Lock the session: logind first (any desktop, X11 or Wayland), then the freedesktop fallback. */
function lockScreen(run = spawnSync) {
  for (const [cmd, args] of LOCKERS) {
    try {
      const r = run(cmd, args, { timeout: LOCK_TIMEOUT_MS, stdio: 'ignore' });
      if (r.status === 0) return true;
    } catch { /* not installed: try the next */ }
  }
  return false;
}

/** The X window id of an Electron BrowserWindow. */
function hwndOf(win) {
  const buf = win.getNativeWindowHandle();
  return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
}

// ---------------------------------------------------------------- not yet (X11)

const load = () => null;
const available = () => false;
const topLevelWindows = () => [];
const describe = () => null;
const quick = () => ({ gone: true });
const foreground = () => 0;
const frontWindow = () => null;
const isWindow = () => false;
const isVisible = () => false;
const ownerOf = () => 0;
const keyDown = () => false;
const mouseDown = () => false;
const setCursor = () => false;
const notificationState = () => 0;
const desktopHost = () => 0;
const ownBy = () => false;
const ownByDesktop = () => false;
const raiseAbove = () => false;
const float = () => false;
const focus = () => false;
const minimize = () => false;
const restore = () => false;
const close = () => false;
const move = () => false;
// Windows-only ideas: the registry and DPI awareness. Holding up a shutdown is logind's (docs/LINUX.md).
const regQwords = () => null;
const dpiAware = () => false;
const blockShutdown = () => false;
const unblockShutdown = () => false;

module.exports = {
  regQwords,
  load, available, hwndOf, topLevelWindows, describe, quick, foreground, frontWindow, isWindow, keyDown, mouseDown, setCursor, isVisible, ownerOf,
  QUNS, notificationState, desktopHost, ownBy, ownByDesktop, raiseAbove, float, focus, minimize, restore, close, move, dpiAware,
  lockScreen, blockShutdown, unblockShutdown, processInfo, imageOf,
  DESKTOP, parseProcStat, parseBootTime,
};
