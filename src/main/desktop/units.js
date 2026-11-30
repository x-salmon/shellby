// Screen pixels and DIPs. Windows reports other windows in physical pixels, and
// Electron converts with screen.screenToDipRect. macOS reports them in points,
// which already are DIPs, and Electron has no converter there. X11 (Linux)
// reports physical pixels too, and Chromium there scales the whole screen by
// one factor, so dividing by it is the conversion.
'use strict';

/** @param {any} screen */
const x11Scale = screen => screen.getPrimaryDisplay?.()?.scaleFactor || 1;

/** A native rect ({ left, top, right, bottom }) as a DIP rect ({ x, y, width, height }). @param {any} screen @param {{ left: number, top: number, right: number, bottom: number }} r */
function toDipRect(screen, r, platform = process.platform) {
  const rect = { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top };
  if (platform === 'win32') return screen.screenToDipRect(null, rect);
  if (platform !== 'linux') return rect;
  const s = x11Scale(screen);
  return s === 1 ? rect : { x: rect.x / s, y: rect.y / s, width: rect.width / s, height: rect.height / s };
}

/** A DIP rect in screen pixels. @param {any} screen @param {Electron.Rectangle} rect */
function toScreenRect(screen, rect, platform = process.platform) {
  if (platform === 'win32') return screen.dipToScreenRect(null, rect);
  if (platform !== 'linux') return rect;
  const s = x11Scale(screen);
  return { x: Math.round(rect.x * s), y: Math.round(rect.y * s), width: Math.round(rect.width * s), height: Math.round(rect.height * s) };
}

/** A DIP point in screen pixels. @param {any} screen @param {Electron.Point} point */
function toScreenPoint(screen, point, platform = process.platform) {
  if (platform === 'win32') return screen.dipToScreenPoint(point);
  if (platform !== 'linux') return point;
  const s = x11Scale(screen);
  return { x: Math.round(point.x * s), y: Math.round(point.y * s) };
}

module.exports = { toDipRect, toScreenRect, toScreenPoint };
