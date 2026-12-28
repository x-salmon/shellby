// The frame of the panel and of conversations out in windows of their own.
// Windows and Linux draw their buttons in the title bar (html/frame.html). A
// Mac keeps its own close, minimize and full-screen buttons on the left, over
// that same title bar, which leaves them room (panel.css).
//
// Full screen on a Mac is a Space of its own, and it changes two things: the
// window can't be moved or resized there, and hiding it leaves the Space behind,
// empty, so it comes out of full screen first.
'use strict';

// From the window's left edge to the first button, the title bar's middle in the
// page's pixels, and half a button's height.
const BUTTONS_X = 14;
const BAR_MIDDLE = 23.5;
const BUTTON_HALF = 7;

/** Where a Mac's buttons go: they don't zoom with the page, so its middle moves under them. Pure. */
const buttonsAt = zoom => ({ x: BUTTONS_X, y: Math.max(0, Math.round(BAR_MIDDLE * zoom) - BUTTON_HALF) });

/**
 * What a panel window is made with. Pure.
 * @returns {Electron.BrowserWindowConstructorOptions}
 */
function frameOptions(zoom = 1, platform = process.platform) {
  if (platform !== 'darwin') return { frame: false };
  return { titleBarStyle: 'hidden', trafficLightPosition: buttonsAt(zoom) };
}

/** The page's zoom, and a Mac's buttons back in the middle of its title bar. */
function zoomWindow(win, zoom) {
  win.webContents.setZoomFactor(zoom);
  if (process.platform === 'darwin') win.setWindowButtonPosition?.(buttonsAt(zoom));
}

/** Maximized or full screen: its size isn't yours to remember, or Shellby's to change. */
const fillsScreen = win => win.isMaximized() || win.isFullScreen();

/** Windows on their way out of full screen, and what happens to each then. */
const leaving = new WeakMap();

/** Hides the window (or `then`), once it's out of full screen. */
function putAway(win, then = () => win.hide()) {
  if (!win.isFullScreen()) { then(); return; }
  const waiting = leaving.has(win);
  leaving.set(win, then);
  if (waiting) return;
  win.once('leave-full-screen', () => {
    const go = leaving.get(win);
    leaving.delete(win);
    if (!win.isDestroyed()) go?.();
  });
  win.setFullScreen(false);
}

/** It's wanted again: still leaving full screen, it stays up after. */
function stayUp(win) {
  if (leaving.has(win)) leaving.set(win, null);
}

module.exports = { buttonsAt, fillsScreen, frameOptions, putAway, stayUp, zoomWindow };
