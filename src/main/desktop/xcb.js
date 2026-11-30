// A small X11 client over libxcb (through koffi), for native-linux.js.
//
// XCB, not Xlib: Xlib reports an error (a window closed between two calls, say)
// through one handler for the whole process, and its default handler exits.
// XCB answers each request on its own: a failed one is a null reply here, and
// nothing else happens. The connection is Shellby's own (Chromium has another),
// opened the first time anything asks, and every call returns null (or [], or
// false) when there's no X server, no libxcb, or the request failed.
'use strict';

/** @type {any} */ // FFI module, untyped
let koffi = null;
// @ts-ignore koffi's types aren't in the program (jsconfig's noResolve)
try { koffi = require('koffi'); } catch { /* nothing native: every call below says "nothing there" */ }

const ANY_PROPERTY_TYPE = 0;
const PROP_MAX_LONGS = 1024;      // 4 KiB of a property: titles, state lists, a client list
const REDIRECT_AND_NOTIFY = (1 << 20) | (1 << 19); // SubstructureRedirect | SubstructureNotify

/** @type {any} */
let x = null;
let tried = false;
/** @type {Map<string, number>} */
const atoms = new Map();
/** @type {{ per: number, min: number, syms: Uint32Array } | null} */
let keyboard = null;

function load() {
  if (x || tried || !koffi || process.platform !== 'linux' || !process.env.DISPLAY) return x;
  tried = true;
  try {
    const lib = koffi.load('libxcb.so.1');
    // Replies are freed with the free() libxcb's malloc() pairs with: the process's own,
    // looked up the way libxcb's was. Inside Electron that's Chromium's allocator, not
    // glibc's (which aborts with "free(): invalid size" on memory it didn't hand out).
    const libc = koffi.load(null);
    koffi.struct('SHELLBY_XCB_COOKIE', { sequence: 'uint32_t' });
    koffi.struct('SHELLBY_XCB_ITER', { data: 'void *', rem: 'int', index: 'int' });
    const reply = name => lib.func(`void *${name}(void *c, SHELLBY_XCB_COOKIE cookie, _Out_ void **e)`);
    const f = {
      connect: lib.func('void *xcb_connect(const char *name, _Out_ int *screen)'),
      hasError: lib.func('int xcb_connection_has_error(void *c)'),
      setup: lib.func('void *xcb_get_setup(void *c)'),
      roots: lib.func('SHELLBY_XCB_ITER xcb_setup_roots_iterator(void *setup)'),
      flush: lib.func('int xcb_flush(void *c)'),
      intern: lib.func('SHELLBY_XCB_COOKIE xcb_intern_atom(void *c, uint8_t onlyIfExists, uint16_t len, const char *name)'),
      internReply: reply('xcb_intern_atom_reply'),
      getProperty: lib.func('SHELLBY_XCB_COOKIE xcb_get_property(void *c, uint8_t del, uint32_t w, uint32_t prop, uint32_t type, uint32_t offset, uint32_t len)'),
      getPropertyReply: reply('xcb_get_property_reply'),
      propertyValue: lib.func('void *xcb_get_property_value(void *r)'),
      propertyLength: lib.func('int xcb_get_property_value_length(void *r)'),
      geometry: lib.func('SHELLBY_XCB_COOKIE xcb_get_geometry(void *c, uint32_t d)'),
      geometryReply: reply('xcb_get_geometry_reply'),
      translate: lib.func('SHELLBY_XCB_COOKIE xcb_translate_coordinates(void *c, uint32_t src, uint32_t dst, int16_t x, int16_t y)'),
      translateReply: reply('xcb_translate_coordinates_reply'),
      tree: lib.func('SHELLBY_XCB_COOKIE xcb_query_tree(void *c, uint32_t w)'),
      treeReply: reply('xcb_query_tree_reply'),
      treeChildren: lib.func('void *xcb_query_tree_children(void *r)'),
      treeLength: lib.func('int xcb_query_tree_children_length(void *r)'),
      attributes: lib.func('SHELLBY_XCB_COOKIE xcb_get_window_attributes(void *c, uint32_t w)'),
      attributesReply: reply('xcb_get_window_attributes_reply'),
      configure: lib.func('SHELLBY_XCB_COOKIE xcb_configure_window(void *c, uint32_t w, uint16_t mask, const uint32_t *values)'),
      pointer: lib.func('SHELLBY_XCB_COOKIE xcb_query_pointer(void *c, uint32_t w)'),
      pointerReply: reply('xcb_query_pointer_reply'),
      keymap: lib.func('SHELLBY_XCB_COOKIE xcb_query_keymap(void *c)'),
      keymapReply: reply('xcb_query_keymap_reply'),
      mapping: lib.func('SHELLBY_XCB_COOKIE xcb_get_keyboard_mapping(void *c, uint8_t first, uint8_t count)'),
      mappingReply: reply('xcb_get_keyboard_mapping_reply'),
      mappingSyms: lib.func('void *xcb_get_keyboard_mapping_keysyms(void *r)'),
      mappingLength: lib.func('int xcb_get_keyboard_mapping_keysyms_length(void *r)'),
      selectionOwner: lib.func('SHELLBY_XCB_COOKIE xcb_get_selection_owner(void *c, uint32_t selection)'),
      selectionOwnerReply: reply('xcb_get_selection_owner_reply'),
      sendEvent: lib.func('SHELLBY_XCB_COOKIE xcb_send_event(void *c, uint8_t propagate, uint32_t dest, uint32_t mask, const uint8_t *event)'),
      warp: lib.func('SHELLBY_XCB_COOKIE xcb_warp_pointer(void *c, uint32_t src, uint32_t dst, int16_t sx, int16_t sy, uint16_t sw, uint16_t sh, int16_t dx, int16_t dy)'),
      free: libc.func('void free(void *p)'),
    };
    const screen = [0];
    const conn = f.connect(null, screen);
    if (!conn || f.hasError(conn)) throw new Error('no X server answered');
    const setup = f.setup(conn);
    // Screen 0's root: the one every desktop uses (several X screens are long gone).
    const root = koffi.decode(f.roots(setup).data, 'uint32_t');
    // min_keycode and max_keycode, at bytes 34 and 35 of the connection setup.
    const minKey = koffi.decode(setup, 34, 'uint8_t'), maxKey = koffi.decode(setup, 35, 'uint8_t');
    x = { f, conn, root, minKey, maxKey };
  } catch (e) {
    console.warn('[shellby] X11 unavailable:', e.message);
    x = null;
  }
  return x;
}

const available = () => !!load();

/** Wait for a request's reply and copy what's wanted out of it; null when it failed. Frees both. */
function ask(cookie, replyFn, read) {
  const a = load();
  if (!a) return null;
  const err = [null];
  const r = replyFn(a.conn, cookie, err);
  if (err[0]) a.f.free(err[0]);
  if (!r) return null;
  try { return read(r); } finally { a.f.free(r); }
}

/** An atom's id by name, made if it isn't there yet. Cached: ids last as long as the server. */
function atom(name) {
  const hit = atoms.get(name);
  if (hit) return hit;
  const a = load();
  if (!a) return 0;
  const id = ask(a.f.intern(a.conn, 0, Buffer.byteLength(name), name), a.f.internReply, r => koffi.decode(r, 8, 'uint32_t')) || 0;
  if (id) atoms.set(name, id);
  return id;
}

/** A window property: { type, format, bytes } (its raw value), or null. */
function property(win, name, type = ANY_PROPERTY_TYPE) {
  const a = load();
  const prop = a && atom(name);
  if (!prop || !win) return null;
  return ask(a.f.getProperty(a.conn, 0, win, prop, type, 0, PROP_MAX_LONGS), a.f.getPropertyReply, r => {
    const format = koffi.decode(r, 1, 'uint8_t');
    const len = a.f.propertyLength(r);
    if (!format || len <= 0) return null;
    return { type: koffi.decode(r, 8, 'uint32_t'), format, bytes: Buffer.from(koffi.decode(a.f.propertyValue(r), 'uint8_t', len)) };
  });
}

/** A format-32 property as numbers (window lists, atoms, cardinals), or []. */
function numbers(win, name) {
  const p = property(win, name);
  if (!p || p.format !== 32) return [];
  const out = [];
  for (let i = 0; i + 4 <= p.bytes.length; i += 4) out.push(p.bytes.readUInt32LE(i));
  return out;
}

/** A text property as a string ('' when it isn't set). */
function text(win, name) {
  const p = property(win, name);
  return p && p.format === 8 ? p.bytes.toString('utf8').replace(/\0+$/, '') : '';
}

/** A window's area on screen, in X's (physical) pixels: { x, y, width, height }, or null. */
function geometry(win) {
  const a = load();
  if (!a || !win) return null;
  const size = ask(a.f.geometry(a.conn, win), a.f.geometryReply, r => ({ width: koffi.decode(r, 16, 'uint16_t'), height: koffi.decode(r, 18, 'uint16_t') }));
  if (!size) return null;
  const at = ask(a.f.translate(a.conn, win, a.root, 0, 0), a.f.translateReply, r => ({ x: koffi.decode(r, 12, 'int16_t'), y: koffi.decode(r, 14, 'int16_t') }));
  return at ? { ...at, ...size } : null;
}

/** The root window's children, bottom to top (the server's stacking order). */
function children(win = load()?.root) {
  const a = load();
  if (!a || !win) return [];
  return ask(a.f.tree(a.conn, win), a.f.treeReply, r => Array.from(koffi.decode(a.f.treeChildren(r), 'uint32_t', a.f.treeLength(r)))) || [];
}

/** A window's parent (0 for the root), or null when it's gone. */
function parentOf(win) {
  const a = load();
  if (!a || !win) return null;
  return ask(a.f.tree(a.conn, win), a.f.treeReply, r => koffi.decode(r, 12, 'uint32_t'));
}

const VIEWABLE = 2; // map_state: mapped, and every parent too

/**
 * { overrideRedirect, viewable }, or null when it's gone. Override-redirect: outside
 * the window manager's care. Electron makes a focusable: false window one, which
 * is every window the crab lives in.
 */
function attributes(win) {
  const a = load();
  if (!a || !win) return null;
  return ask(a.f.attributes(a.conn, win), a.f.attributesReply, r => ({
    overrideRedirect: !!koffi.decode(r, 27, 'uint8_t'),
    viewable: koffi.decode(r, 26, 'uint8_t') === VIEWABLE,
  }));
}
const overrideRedirect = win => !!attributes(win)?.overrideRedirect;

const CONFIG_SIBLING = 1 << 5, CONFIG_STACK_MODE = 1 << 6;
const STACK = Object.freeze({ ABOVE: 0, BELOW: 1 });

/**
 * Restack a window directly: above or below `sibling` (another child of the root),
 * or to the very top or bottom with none. The server does it at once for an
 * override-redirect window; a managed one's window manager decides.
 */
function restack(win, mode, sibling = 0) {
  const a = load();
  if (!a || !win) return false;
  const values = sibling ? Uint32Array.from([sibling, mode]) : Uint32Array.from([mode]);
  a.f.configure(a.conn, win, (sibling ? CONFIG_SIBLING : 0) | CONFIG_STACK_MODE, values);
  return a.f.flush(a.conn) > 0;
}

/** Where the pointer is, and its button mask: { x, y, mask }, or null. */
function pointer() {
  const a = load();
  if (!a) return null;
  return ask(a.f.pointer(a.conn, a.root), a.f.pointerReply, r => ({ x: koffi.decode(r, 16, 'int16_t'), y: koffi.decode(r, 18, 'int16_t'), mask: koffi.decode(r, 24, 'uint16_t') }));
}

/** The 32 bytes saying which keycodes are down, or null. */
function keymap() {
  const a = load();
  if (!a) return null;
  return ask(a.f.keymap(a.conn), a.f.keymapReply, r => Uint8Array.from(koffi.decode(r, 8, 'uint8_t', 32)));
}

/** The keyboard mapping { per, min, syms }, read once. */
function keyboardMapping() {
  if (keyboard) return keyboard;
  const a = load();
  if (!a) return null;
  const count = a.maxKey - a.minKey + 1;
  keyboard = ask(a.f.mapping(a.conn, a.minKey, count), a.f.mappingReply, r => ({
    per: koffi.decode(r, 1, 'uint8_t'),
    min: a.minKey,
    syms: Uint32Array.from(koffi.decode(a.f.mappingSyms(r), 'uint32_t', a.f.mappingLength(r))),
  }));
  return keyboard;
}

/** Who owns a selection (a compositor holds _NET_WM_CM_S0): its window, or 0. */
function selectionOwner(name) {
  const a = load();
  const sel = a && atom(name);
  if (!sel) return 0;
  return ask(a.f.selectionOwner(a.conn, sel), a.f.selectionOwnerReply, r => koffi.decode(r, 8, 'uint32_t')) || 0;
}

/** Send a 32-byte event (x11-pure clientMessage) to the root, the way EWMH requests go. */
function sendToRoot(event) {
  const a = load();
  if (!a) return false;
  a.f.sendEvent(a.conn, 0, a.root, REDIRECT_AND_NOTIFY, event);
  return a.f.flush(a.conn) > 0;
}

/** Move the pointer to (x, y) on the root, in X's pixels. */
function warpPointer(px, py) {
  const a = load();
  if (!a) return false;
  a.f.warp(a.conn, 0, a.root, 0, 0, 0, 0, px, py);
  return a.f.flush(a.conn) > 0;
}

const root = () => load()?.root || 0;

module.exports = {
  available, atom, property, numbers, text, geometry, children, parentOf, attributes, overrideRedirect, restack, STACK,
  pointer, keymap, keyboardMapping, selectionOwner, sendToRoot, warpPointer, root,
};
