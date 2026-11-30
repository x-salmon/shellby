// Click-through that still notices the pointer.
//
// The crab's window (perched, or kept over your apps) and the pals' strip let
// clicks through everywhere but over a crab. Their pages say when the pointer
// is over one (critter:hit, floor:hit), and main stops letting clicks through
// there. That needs the page to keep hearing the pointer while it ignores it:
// Electron's { forward: true }, which Windows and macOS have and Linux doesn't.
// On Linux an ignoring window hears nothing, so a crab let go of could never
// be picked up again.
//
// So on Linux main forwards the pointer itself: while a window ignores the
// mouse, a light poll reads where the cursor is and hands the page the same
// mousemove it would have had (and a mouseleave once it's gone), so the
// page's own hit test runs unchanged. The poll runs only while the window
// ignores the mouse: once it takes clicks, real events come in and it stops.
'use strict';

const POLL_MS = 50;

/** @type {WeakMap<object, { timer: any, inside: boolean, last: string }>} */
const polls = new WeakMap();

/** The pointer in the window's own coordinates, or null outside it. Pure. */
function localPoint(cursor, bounds) {
  const x = Math.round(cursor.x - bounds.x), y = Math.round(cursor.y - bounds.y);
  return x >= 0 && y >= 0 && x < bounds.width && y < bounds.height ? { x, y } : null;
}

function stop(win) {
  const p = polls.get(win);
  if (!p) return;
  clearInterval(p.timer);
  polls.delete(win);
}

/** One look at the pointer: a move while it's over the window, one leave when it goes. */
function tick(win, screen) {
  const p = polls.get(win);
  if (!p) return;
  if (win.isDestroyed()) return stop(win);
  const at = localPoint(screen.getCursorScreenPoint(), win.getBounds());
  if (at) {
    const key = `${at.x},${at.y}`;
    if (key === p.last) return; // a still pointer: the page has heard it
    p.last = key;
    p.inside = true;
    win.webContents.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
  } else if (p.inside) {
    p.inside = false;
    p.last = '';
    win.webContents.sendInputEvent({ type: 'mouseLeave', x: 0, y: 0 });
  }
}

/**
 * Let clicks through `win` (on) or not (off), with the pointer still heard
 * either way. The one call every click-through window goes through.
 */
function setThrough(win, on, { platform = process.platform, screen = null, setIntervalImpl = setInterval, pollMs = POLL_MS } = {}) {
  if (!win || win.isDestroyed()) return;
  if (platform !== 'linux') {
    win.setIgnoreMouseEvents(!!on, { forward: true });
    return;
  }
  win.setIgnoreMouseEvents(!!on);
  if (!on) return stop(win);
  if (polls.has(win)) return;
  const scr = screen || require('electron').screen;
  const p = { timer: /** @type {any} */ (null), inside: false, last: '' };
  polls.set(win, p);
  p.timer = setIntervalImpl(() => tick(win, scr), pollMs);
  p.timer?.unref?.();
  win.once?.('closed', () => stop(win));
}

module.exports = { setThrough, localPoint, POLL_MS };
