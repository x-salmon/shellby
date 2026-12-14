// shellby-page://<id>/<file>: where a page's files come from.
//
// Every response carries the page CSP: only the page's own files, no network,
// no eval, no inline script, and `sandbox allow-scripts` (an opaque origin even
// if something loaded it outside its iframe). Every HTML response gets
// guard.js as its first script, which takes WebRTC away (the spike's one
// leak), and every page can load shellby.js, the bridge. The spike in
// scripts/spikes/pages-sandbox checked all of it.
//
// A page that's off, or hasn't had your OK yet, isn't served at all, so it
// can't run before the access sheet.
const fs = require('fs');
const path = require('path');
const format = require('./format');

const SCHEME = 'shellby-page';
const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data:", "media-src 'self' data: blob:",
  "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "frame-src 'none'", "worker-src 'none'",
  'sandbox allow-scripts',
].join('; ');
// Everything that isn't HTML (an SVG opened as a document, say): no script at all,
// so nothing can run without guard.js in front of it.
const CSP_INERT = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox";
const HEADERS = Object.freeze({
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  // A page's origin is opaque ("null"): this lets its own scripts load in CORS
  // mode. Nothing else can ask: every page has connect-src 'none'.
  'Access-Control-Allow-Origin': 'null',
});
const PAGE_SIDE = path.join(__dirname, 'page-side');
const GUARD_TAG = '<script src="guard.js" crossorigin="anonymous"></script>';
// What Shellby serves to every page itself: the guard, the bridge, and the kit's views (kit.js).
const KIT_FILES = Object.freeze(['kit.js', 'kit.css']);
const SIDE_TYPES = Object.freeze({ 'shellby.js': 'text/javascript', 'guard.js': 'text/javascript', 'kit.js': 'text/javascript', 'kit.css': 'text/css' });

/**
 * The privileges the scheme needs, for protocol.registerSchemesAsPrivileged before app ready.
 * corsEnabled: a page's own scripts load in CORS mode (withGuard marks them), so
 * an error in one reaches shellby.js with its message, file and line instead of
 * a bare "Script error." (an opaque origin's own files count as another origin).
 */
const PRIVILEGES = Object.freeze({ scheme: SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } });

/** Put guard.js ahead of everything else in a page's HTML, and load its scripts in CORS mode. */
function withGuard(html) {
  const marked = html.replace(/<script\b(?![^>]*\bcrossorigin\b)/gi, '<script crossorigin="anonymous"');
  const m = /^\s*<!doctype[^>]*>/i.exec(marked);
  return m ? `${m[0]}${GUARD_TAG}${marked.slice(m[0].length)}` : `${GUARD_TAG}${marked}`;
}

/** The URL a page loads from. */
const urlOf = id => `${SCHEME}://${id}/index.html`;

/**
 * What to answer for one request: { status, type, body } (body a Buffer or string).
 * pages: { known(id), servable(id), readFile(id, name) }
 */
function answer(rawUrl, pages, sideFiles) {
  let u;
  try { u = new URL(rawUrl); } catch { return { status: 400, type: 'text/plain', body: 'Bad address.' }; }
  const id = u.hostname;
  if (!(format.isId(id) || format.isDraftId(id)) || !pages.known(id)) return { status: 404, type: 'text/plain', body: 'No such page.' };
  if (!pages.servable(id)) return { status: 403, type: 'text/plain', body: "This page is off, or waiting for your OK." };
  let name;
  try { name = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; } catch { return { status: 400, type: 'text/plain', body: 'Bad address.' }; }
  if (name.includes('/') || name.includes('\\')) return { status: 404, type: 'text/plain', body: 'Not found.' };
  // The kit yields to a page's own file of that name (pages made before it had one); the bridge never does.
  if (Object.hasOwn(SIDE_TYPES, name) && !(KIT_FILES.includes(name) && pages.readFile(id, name))) return { status: 200, type: SIDE_TYPES[name], body: sideFiles[name] };
  if (!format.isFileName(name)) return { status: 404, type: 'text/plain', body: 'Not found.' };
  if (name.toLowerCase() === 'index.html') name = 'index.html';
  const buf = pages.readFile(id, name);
  if (!buf) return { status: 404, type: 'text/plain', body: 'Not found.' };
  const type = format.typeOf(name);
  return { status: 200, type, body: type === 'text/html' ? withGuard(buf.toString('utf8')) : buf };
}

/** The picker (point at it), shared with a dev server's window (devpoint.js). */
const pickerSource = () => fs.readFileSync(path.join(PAGE_SIDE, 'picker.js'), 'utf8');
/** shellby.js as a page gets it: the picker and the bridge in one function, so the picker is no global of the page's. */
const bridgeSource = () => `(function () {\n${pickerSource()}\n${fs.readFileSync(path.join(PAGE_SIDE, 'shellby.js'), 'utf8')}\n})();\n`;

/** Every file in SIDE_TYPES, read once, for the desk's protocol and the phone's server alike. */
function sideFiles() {
  const read = name => fs.readFileSync(path.join(PAGE_SIDE, name), 'utf8');
  return { 'shellby.js': bridgeSource(), 'guard.js': read('guard.js'), 'kit.js': read('kit.js'), 'kit.css': read('kit.css') };
}

/** Serve pages on a session's protocol (Electron's protocol.handle). */
function servePages(protocol, pages) {
  const side = sideFiles();
  protocol.handle(SCHEME, req => {
    if (req.method !== 'GET') return new Response('Only GET.', { status: 405, headers: HEADERS });
    const a = answer(req.url, pages, side);
    const csp = a.type === 'text/html' || a.type === 'text/javascript' ? CSP : CSP_INERT;
    return new Response(a.body, { status: a.status, headers: { ...HEADERS, 'Content-Security-Policy': csp, 'Content-Type': `${a.type}${/^text\//.test(a.type) || a.type.includes('javascript') ? '; charset=utf-8' : ''}` } });
  });
}

module.exports = { SCHEME, CSP, CSP_INERT, HEADERS, PRIVILEGES, SIDE_TYPES, urlOf, withGuard, answer, servePages, pickerSource, bridgeSource, sideFiles };
