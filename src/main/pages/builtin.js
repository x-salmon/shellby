// Pages Shellby ships. Two sorts:
//
//   - the Sprint screen in the dock: a page whose files live in
//     src/main/pages/builtin/<id>/, with its own screen rather than a tile
//   - pages Shellby fills by itself (FILLED): kit logs (pages/kit.js) on the
//     shelf from the first day, written to as things happen (wiring/pages.js
//     record): what helpers found, what routines said, the plans you approved
//
// On start each is put into the store under its id (so agents reach it like
// any page: read_page, write_page), and when a new Shellby brings different
// files it becomes a new version. Its data is the user's and is never touched.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const format = require('./format');
const kit = require('./kit');

const DIR = path.join(__dirname, 'builtin');
// Pages with their own screen in the dock, never a tile on the shelf.
const DOCK = Object.freeze(['sprint']);
// Pages Shellby fills by itself, as kit logs on the shelf.
const FILLED = Object.freeze({
  'shellby-findings': {
    name: 'Findings', icon: '🔎',
    description: 'What your helper crabs found, as each one reported back.',
    empty: 'Nothing yet. When Claude sends a helper off, what it brings back lands here.',
  },
  'shellby-routines': {
    name: 'Routine runs', icon: '⏰',
    description: 'What each routine said when it finished, so a 3am run is waiting here.',
    empty: 'Nothing yet. Each routine run adds what it said here when it finishes.',
  },
  'shellby-decisions': {
    name: 'Decisions', icon: '🧭',
    description: 'Plans you approved, with the project they were for.',
    empty: 'Nothing yet. Each plan you approve is kept here, so you can look back at why.',
  },
});
const BUILTINS = Object.freeze([...DOCK, ...Object.keys(FILLED)]);
const WHO = { kind: 'pc', name: 'Shellby' };

const hashOf = (manifest, files) => crypto.createHash('sha256').update(JSON.stringify([manifest, files])).digest('hex').slice(0, 16);

/** The bundled page: { manifest, files, hash } or null. */
function bundled(id, dir = DIR) {
  if (Object.hasOwn(FILLED, id)) return filled(id);
  const root = path.join(dir, id);
  let names;
  try { names = fs.readdirSync(root).filter(n => n !== 'page.json').sort(); } catch { return null; }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(root, 'page.json'), 'utf8')); } catch { return null; }
  const m = format.manifestOf(raw, { id });
  if (!m.ok) return null;
  const files = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(root, n), 'utf8')]));
  return { manifest: m.manifest, files, hash: hashOf(m.manifest, files) };
}

/** One of the pages Shellby fills, made from the kit. */
function filled(id) {
  const f = FILLED[id];
  const p = kit.kitPage('log', { name: f.name, icon: f.icon, description: f.description, config: { empty: f.empty } });
  if (!p.ok) return null;
  const m = format.manifestOf(p.manifest, { id });
  if (!m.ok) return null;
  return { manifest: m.manifest, files: p.files, hash: hashOf(m.manifest, p.files) };
}

/**
 * Put each built-in page in the store, or update it to the bundled files.
 * -> { [id]: 'made' | 'updated' | 'same' | error text }
 */
function ensureBuiltins(store, { dir = DIR, ids = BUILTINS } = {}) {
  const out = {};
  for (const id of ids) {
    const b = bundled(id, dir);
    if (!b) { out[id] = 'The bundled files are missing.'; continue; }
    const known = store.known(id);
    const st = known ? store.state(id) : null;
    if (st && st.builtin === b.hash) { out[id] = 'same'; continue; }
    // A page of yours that happens to have the id: never written over.
    if (st && !st.builtin) { out[id] = 'A page of yours has that id.'; continue; }
    const r = known
      ? store.update(id, b.manifest, b.files, { who: WHO, why: 'Updated with Shellby' })
      : store.create(b.manifest, b.files, { id, who: WHO, why: 'Comes with Shellby' });
    if (!r.ok) { out[id] = r.error; continue; }
    const m = store.markBuiltin(id, b.hash);
    // One you turned off stays off through a new Shellby.
    if (m.ok && st && st.enabled === false) store.setMeta(id, { enabled: false });
    out[id] = m.ok ? (known ? 'updated' : 'made') : m.error;
  }
  return out;
}

/** Whether a page belongs on a shelf (the desk's or the phone's): yours, or one Shellby fills; never one with its own screen. */
const onShelf = p => !p.builtin || Object.hasOwn(FILLED, p.id);

module.exports = { ensureBuiltins, bundled, onShelf, BUILTINS, DOCK, FILLED };
