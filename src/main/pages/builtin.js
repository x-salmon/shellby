// Pages Shellby ships: the Sprint screen in the dock is a page whose files live
// in src/main/pages/builtin/<id>/. On start it's put into the store under that
// id (so agents reach it like any page: read_page, write_page), and when a new
// Shellby brings different files it becomes a new version. Its data is the
// user's and is never touched.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const format = require('./format');

const DIR = path.join(__dirname, 'builtin');
const BUILTINS = ['sprint'];
const WHO = { kind: 'pc', name: 'Shellby' };

/** The bundled page: { manifest, files, hash } or null. */
function bundled(id, dir = DIR) {
  const root = path.join(dir, id);
  let names;
  try { names = fs.readdirSync(root).filter(n => n !== 'page.json').sort(); } catch { return null; }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(root, 'page.json'), 'utf8')); } catch { return null; }
  const m = format.manifestOf(raw, { id });
  if (!m.ok) return null;
  const files = Object.fromEntries(names.map(n => [n, fs.readFileSync(path.join(root, n), 'utf8')]));
  const hash = crypto.createHash('sha256').update(JSON.stringify([m.manifest, files])).digest('hex').slice(0, 16);
  return { manifest: m.manifest, files, hash };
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
    if (known && store.state(id).builtin === b.hash) { out[id] = 'same'; continue; }
    const r = known
      ? store.update(id, b.manifest, b.files, { who: WHO, why: 'Updated with Shellby' })
      : store.create(b.manifest, b.files, { id, who: WHO, why: 'Comes with Shellby' });
    if (!r.ok) { out[id] = r.error; continue; }
    const m = store.markBuiltin(id, b.hash);
    out[id] = m.ok ? (known ? 'updated' : 'made') : m.error;
  }
  return out;
}

module.exports = { ensureBuiltins, bundled, BUILTINS };
