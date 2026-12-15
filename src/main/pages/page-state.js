// A page's state.json, read back (pages/store.js): on or off, what you agreed
// to, its versions' log, how it syncs and whether it just came from another PC.
// Everything is checked again, since a page's folder is as untrusted as what
// wrote it. Pure. test/pages-store.test.js, test/sync-pages.test.js.
const { LIMITS } = require('./limits');
const format = require('./format');

const { whoOf } = format;
const WHERE = ['everywhere', 'here'];
const DATA_WHERE = ['with', 'here'];
const num = v => (Number.isFinite(v) && v > 0 ? v : 0);

/** One version's line in the log: { n, at, who, why, pc } (pc: the PC it came from, or null for this one). */
function versionOf(v) {
  return { n: v.n, at: Number(v.at) || 0, who: whoOf(v.who), why: format.line(v.why, LIMITS.WHY), pc: format.line(v.pc, 64) || null, ...(v.unseen === true ? { unseen: true } : {}) };
}

/**
 * How a page syncs (sync/pages.js): where it goes, its data's choice, the
 * stamp of the newest version this PC knows (at), the stamp the gist last
 * agreed on (sharedAt), which PC changed it last (from; null: this one), a
 * version from another PC waiting to be looked at (pending), and a version
 * of this PC's that lost to another PC's later one (lost).
 */
function syncOf(raw, fallbackAt) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const p = s.pending && typeof s.pending === 'object' && Number.isInteger(s.pending.n) && s.pending.n > 0 ? s.pending : null;
  const l = s.lost && typeof s.lost === 'object' && Number.isInteger(s.lost.n) && s.lost.n > 0 ? s.lost : null;
  return {
    where: WHERE.includes(s.where) ? s.where : 'everywhere',
    data: DATA_WHERE.includes(s.data) ? s.data : 'with',
    at: num(s.at) || fallbackAt || 1,
    sharedAt: num(s.sharedAt),
    from: format.pcOf(s.from),
    pending: p ? { n: p.n, at: num(p.at), from: format.pcOf(p.from), why: format.line(p.why, LIMITS.WHY), who: whoOf(p.who) } : null,
    lost: l ? { n: l.n, at: num(l.at), from: format.pcOf(l.from) } : null,
  };
}

/** A page that came from another PC and hasn't been looked at here: { kind, from, at, quiet }. */
function arrivedOf(raw) {
  const a = raw && typeof raw === 'object' ? raw : null;
  if (!a || !['new', 'changed'].includes(a.kind)) return null;
  return { kind: a.kind, from: format.pcOf(a.from), at: num(a.at), quiet: a.quiet === true };
}

function stateOf(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const access = a => (a ? format.accessOf(a) : null);
  const agreed = access(s.agreed);
  const added = access(s.added);
  const version = Number.isInteger(s.version) && s.version > 0 ? s.version : 1;
  const versions = (Array.isArray(s.versions) ? s.versions : [])
    .filter(v => v && Number.isInteger(v.n) && v.n > 0)
    .map(versionOf)
    .slice(-LIMITS.VERSIONS);
  return {
    version,
    enabled: s.enabled !== false,
    agreed: agreed?.ok ? agreed.access : null,
    added: added?.ok ? added.access : { ...format.NO_ACCESS },
    pinned: s.pinned === true,
    notifyOn: s.notifyOn !== false,
    wants: s.wants === 'add' ? 'add' : null,
    from: ['here', 'routine', 'terminal', 'pc'].includes(s.from) ? s.from : 'here',
    tab: typeof s.tab === 'string' ? s.tab.slice(0, 100) : null,
    createdAt: Number.isFinite(s.createdAt) ? s.createdAt : 0,
    updatedAt: Number.isFinite(s.updatedAt) ? s.updatedAt : 0,
    openedAt: num(s.openedAt),
    // When you last looked at it here: writes by others since are what the shelf calls new. Not synced.
    seenAt: num(s.seenAt),
    lastChange: s.lastChange && typeof s.lastChange === 'object'
      ? { text: format.line(s.lastChange.text, 120), at: Number(s.lastChange.at) || 0 } : null,
    versions,
    broken: s.broken && typeof s.broken === 'object' ? { message: format.line(s.broken.message, 300), at: Number(s.broken.at) || 0 } : null,
    // A page from before it could sync counts as changed when its version was made.
    sync: syncOf(s.sync, versions.find(v => v.n === version)?.at || num(s.createdAt)),
    arrived: arrivedOf(s.arrived),
    // Shipped with Shellby (builtin.js): its own dock screen, not on the shelf, and
    // `builtin` is the bundled files' hash, so a new Shellby brings its new version.
    builtin: typeof s.builtin === 'string' ? s.builtin.slice(0, 64) : null,
  };
}

module.exports = { stateOf, WHERE, DATA_WHERE, num };
