// The X11 side of native-linux.js that needs no X server: the bytes of a
// message to the window manager, what a window's state atoms mean, where its
// frame is, and which keysym a key is. Pure, so it's tested on any OS.
'use strict';

const CLIENT_MESSAGE = 33;
const EVENT_BYTES = 32;

// _NET_WM_STATE's actions (EWMH): data.l[0] of the client message.
const STATE_REMOVE = 0, STATE_ADD = 1;
// Who's asking (EWMH source indication): an ordinary application.
const SOURCE_APP = 1;

/**
 * A ClientMessage event to send to the root window (EWMH requests such as
 * _NET_WM_STATE), as the 32 bytes xcb_send_event takes: format 32, five values.
 * @param {number} window @param {number} type the message's atom @param {number[]} data up to 5 values
 */
function clientMessage(window, type, data) {
  const buf = Buffer.alloc(EVENT_BYTES);
  buf.writeUInt8(CLIENT_MESSAGE, 0);
  buf.writeUInt8(32, 1);
  buf.writeUInt32LE(window >>> 0, 4);
  buf.writeUInt32LE(type >>> 0, 8);
  for (let i = 0; i < 5; i++) buf.writeUInt32LE((data[i] || 0) >>> 0, 12 + i * 4);
  return buf;
}

/**
 * The atoms in a window's _NET_WM_STATE -> what perch.js asks. `atoms` names the
 * atom ids this display gave those names. Pure.
 * @param {ArrayLike<number>} state @param {Record<string, number>} atoms
 */
function stateFlags(state, atoms) {
  const has = name => !!atoms[name] && Array.prototype.includes.call(state || [], atoms[name]);
  return {
    minimized: has('_NET_WM_STATE_HIDDEN'),
    maximized: has('_NET_WM_STATE_MAXIMIZED_VERT') && has('_NET_WM_STATE_MAXIMIZED_HORZ'),
    fullscreen: has('_NET_WM_STATE_FULLSCREEN'),
    above: has('_NET_WM_STATE_ABOVE'),
    below: has('_NET_WM_STATE_BELOW'),
    skipTaskbar: has('_NET_WM_STATE_SKIP_TASKBAR'),
  };
}

/**
 * The visible frame of a client window: its area plus the window manager's
 * decorations (_NET_FRAME_EXTENTS: left, right, top, bottom), less any shadow a
 * client-side-decorated app draws inside its own window (_GTK_FRAME_EXTENTS, the
 * same order). In X's physical pixels, as native-windows' rects. Pure.
 * @param {{ x: number, y: number, width: number, height: number }} geo
 * @param {ArrayLike<number> | null} [frame] @param {ArrayLike<number> | null} [gtk]
 */
function frameRect(geo, frame = null, gtk = null) {
  const [fl, fr, ft, fb] = frame && frame.length === 4 ? Array.from(frame) : [0, 0, 0, 0];
  const [gl, gr, gt, gb] = gtk && gtk.length === 4 ? Array.from(gtk) : [0, 0, 0, 0];
  return {
    left: geo.x - fl + gl,
    top: geo.y - ft + gt,
    right: geo.x + geo.width + fr - gr,
    bottom: geo.y + geo.height + fb - gb,
  };
}

// Windows' virtual-key codes (what dictation.js holdKeyOf and pranks give) -> X keysyms.
const VK_KEYSYMS = Object.freeze({
  0x08: 0xff08, 0x09: 0xff09, 0x0d: 0xff0d, 0x10: 0xffe1, 0x11: 0xffe3, 0x12: 0xffe9, 0x13: 0xff13,
  0x14: 0xffe5, 0x1b: 0xff1b, 0x20: 0x0020, 0x21: 0xff55, 0x22: 0xff56, 0x23: 0xff57, 0x24: 0xff50,
  0x25: 0xff51, 0x26: 0xff52, 0x27: 0xff53, 0x28: 0xff54, 0x2d: 0xff63, 0x2e: 0xffff,
  0x5b: 0xffeb, 0x5c: 0xffec, // the Windows keys are Super on Linux
  0xa0: 0xffe1, 0xa1: 0xffe2, 0xa2: 0xffe3, 0xa3: 0xffe4, 0xa4: 0xffe9, 0xa5: 0xffea,
});

/** A Windows virtual-key code -> the X keysym, or null. Pure. @param {number | null | undefined} vk */
function keysymOf(vk) {
  if (typeof vk !== 'number') return null;
  if (vk >= 0x41 && vk <= 0x5a) return vk + 0x20;          // A-Z: the lower-case keysyms a-z
  if (vk >= 0x30 && vk <= 0x39) return vk;                 // 0-9
  if (vk >= 0x70 && vk <= 0x87) return 0xffbe + (vk - 0x70); // F1-F24
  return VK_KEYSYMS[vk] ?? null;
}

/** Is `keycode` down in a QueryKeymap's 32 bytes? Pure. @param {ArrayLike<number>} keys @param {number} keycode */
function keyIsDown(keys, keycode) {
  if (!keys || keycode < 0 || keycode > 255) return false;
  return ((keys[keycode >> 3] || 0) & (1 << (keycode & 7))) !== 0;
}

/**
 * Which keycodes produce `keysym`, given a keyboard mapping (each keycode from
 * `min` has `per` keysyms). Pure.
 * @param {ArrayLike<number>} syms @param {number} per @param {number} min @param {number} keysym
 */
function keycodesFor(syms, per, min, keysym) {
  const out = [];
  if (!per) return out;
  for (let i = 0; i < syms.length; i++) if (syms[i] === keysym) out.push(min + Math.floor(i / per));
  return [...new Set(out)];
}

// The pointer buttons in QueryPointer's mask: Button1-3.
const BUTTON_MASK = (1 << 8) | (1 << 9) | (1 << 10);
const anyButton = mask => (mask & BUTTON_MASK) !== 0;

module.exports = {
  clientMessage, stateFlags, frameRect, keysymOf, keyIsDown, keycodesFor, anyButton,
  STATE_REMOVE, STATE_ADD, SOURCE_APP, EVENT_BYTES,
};
