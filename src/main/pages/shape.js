// The shape a page says its data has (page.json "data"): which keys hold
// what, so agents can write without guessing and a bad write is turned away
// with a reason. Shapes are loose on purpose: a key with no shape takes
// anything, fields not named are fine, and a missing or null field is fine.
// Pure: test/pages-shape.test.js.
const { isDataKey, line } = require('./format');

const TYPES = Object.freeze(['string', 'number', 'boolean', 'list', 'object', 'any']);
const SCALARS = Object.freeze(['string', 'number', 'boolean', 'any']);
const MAX_KEYS = 50;
const MAX_FIELDS = 30;
const ABOUT = 120;

const ok = extra => ({ ok: true, ...extra });
const no = error => ({ ok: false, error });
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
// Never String() what came in: an object with a hostile toString would throw.
const badType = (where, t) => no(`${where}: ${typeof t === 'string' ? `"${line(t, 30)}"` : `a ${typeof t}`} isn't a type. Use one of ${TYPES.join(', ')}.`);

/** { field: scalar type }, cleaned, or an error. */
function fieldsOf(raw, where) {
  if (!plain(raw)) return no(`${where} should be { field: type }.`);
  const entries = Object.entries(raw);
  if (entries.length > MAX_FIELDS) return no(`${where} has more than ${MAX_FIELDS} fields.`);
  const out = {};
  for (const [f, t] of entries) {
    if (!isDataKey(f)) return no(`${where}: "${line(f, 40)}" isn't a field name.`);
    if (!SCALARS.includes(t)) return badType(`${where}.${f}`, t);
    out[f] = t;
  }
  return ok({ fields: out });
}

/** One key's spec: "number" or { type, item?, fields?, about? }. */
function specOf(raw, key) {
  const r = typeof raw === 'string' ? { type: raw } : raw;
  if (!plain(r) || !TYPES.includes(r.type)) return badType(key, plain(r) ? r.type : raw);
  const spec = { type: r.type };
  if (r.type === 'list' && r.item !== undefined) {
    if (typeof r.item === 'string') {
      if (!SCALARS.includes(r.item)) return badType(`${key} item`, r.item);
      spec.item = r.item;
    } else {
      const f = fieldsOf(r.item, `${key} item`);
      if (!f.ok) return f;
      spec.item = f.fields;
    }
  }
  if (r.type === 'object' && r.fields !== undefined) {
    const f = fieldsOf(r.fields, `${key} fields`);
    if (!f.ok) return f;
    spec.fields = f.fields;
  }
  const about = line(r.about, ABOUT);
  if (about) spec.about = about;
  return ok({ spec });
}

/** page.json's "data", cleaned: { ok, shape } or { ok: false, error }. */
function shapeOf(raw) {
  if (raw === undefined || raw === null) return ok({ shape: {} });
  if (!plain(raw)) return no('"data" should be { key: type or { type, item, fields, about } }.');
  const entries = Object.entries(raw);
  if (entries.length > MAX_KEYS) return no(`"data" describes at most ${MAX_KEYS} keys.`);
  const shape = {};
  for (const [k, v] of entries) {
    if (!isDataKey(k)) return no(`"${line(k, 40)}" isn't a key: 1 to 100 characters, no control characters.`);
    const s = specOf(v, k);
    if (!s.ok) return s;
    shape[k] = s.spec;
  }
  return ok({ shape });
}

const A = t => (t === 'object' ? 'an object' : `a ${t}`);
function isType(v, t) {
  if (t === 'any') return true;
  if (t === 'list') return Array.isArray(v);
  if (t === 'object') return plain(v);
  return typeof v === t && (t !== 'number' || Number.isFinite(v));
}

/** The first field of obj that isn't its type, as an error, or null. */
function checkFields(fields, obj, where) {
  for (const [f, t] of Object.entries(fields)) {
    const v = obj[f];
    if (v !== undefined && v !== null && !isType(v, t)) return `${where}.${f} should be ${A(t)}.`;
  }
  return null;
}

/** One list item against the key's item spec, or null. */
function checkItem(item, spec, where) {
  if (spec === undefined) return null;
  if (typeof spec === 'string') return isType(item, spec) ? null : `${where} should be ${A(spec)}.`;
  if (!plain(item)) return `${where} should be an object.`;
  return checkFields(spec, item, where);
}

/** What's wrong with value for key under shape, or null when it fits. */
function checkValue(shape, key, value) {
  const spec = shape && Object.hasOwn(shape, key) ? shape[key] : null;
  if (!spec) return null;
  if (!isType(value, spec.type)) return `${key} should be ${A(spec.type)}.`;
  if (spec.type === 'object' && spec.fields) return checkFields(spec.fields, value, key);
  if (spec.type !== 'list') return null;
  for (let i = 0; i < value.length; i++) {
    const e = checkItem(value[i], spec.item, `${key}[${i}]`);
    if (e) return e;
  }
  return null;
}

/** One line per key, for list_pages and read_page. */
function describe(shape) {
  const fieldsText = f => `{ ${Object.entries(f).map(([k, t]) => `${k}: ${t}`).join(', ')} }`;
  return Object.entries(shape || {}).map(([k, s]) => {
    let t = s.type;
    if (s.type === 'list' && s.item) t = `list of ${typeof s.item === 'string' ? s.item : fieldsText(s.item)}`;
    if (s.type === 'object' && s.fields) t = `object ${fieldsText(s.fields)}`;
    return `${k}: ${t}${s.about ? ` (${s.about})` : ''}`;
  });
}

module.exports = { TYPES, shapeOf, checkValue, describe };
