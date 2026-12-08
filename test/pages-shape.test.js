const { test } = require('node:test');
const assert = require('node:assert/strict');
const shape = require('../src/main/pages/shape');

const QUEUE = { queue: { type: 'list', item: { file: 'string', eta_min: 'number', done: 'boolean' }, about: 'What prints next' } };

test('a shape is cleaned: shorthand types widen, about is one line', () => {
  const r = shape.shapeOf({ count: 'number', queue: { type: 'list', item: { file: 'string' }, about: 'a\nb' } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.shape.count, { type: 'number' });
  assert.deepEqual(r.shape.queue, { type: 'list', item: { file: 'string' }, about: 'a b' });
});

test('no shape is an empty shape, and a bad one says why', () => {
  assert.deepEqual(shape.shapeOf(undefined), { ok: true, shape: {} });
  assert.match(shape.shapeOf({ n: 'integer' }).error, /isn't a type/);
  assert.match(shape.shapeOf({ q: { type: 'list', item: { a: 'date' } } }).error, /isn't a type/);
  assert.match(shape.shapeOf({ __proto__x: 'string', constructor: 'string' }).error, /isn't a key/);
  assert.equal(shape.shapeOf([]).ok, false);
});

test('a value is checked against its key: type, list items and their fields', () => {
  const s = shape.shapeOf(QUEUE).shape;
  assert.equal(shape.checkValue(s, 'queue', [{ file: 'a.gcode', eta_min: 40 }]), null);
  assert.equal(shape.checkValue(s, 'queue', [{ file: 'a', extra: 1 }]), null, 'other fields are fine');
  assert.match(shape.checkValue(s, 'queue', { file: 'a' }), /should be a list/);
  assert.match(shape.checkValue(s, 'queue', [{ file: 'a', eta_min: '40' }]), /queue\[0\]\.eta_min should be a number/);
  assert.match(shape.checkValue(s, 'queue', ['a']), /queue\[0\] should be an object/);
  assert.equal(shape.checkValue(s, 'unshaped', 42), null, 'keys without a shape take anything');
});

test('a list of plain values, an object with fields, and any', () => {
  const s = shape.shapeOf({ tags: { type: 'list', item: 'string' }, cfg: { type: 'object', fields: { dark: 'boolean' } }, x: 'any' }).shape;
  assert.equal(shape.checkValue(s, 'tags', ['a', 'b']), null);
  assert.match(shape.checkValue(s, 'tags', ['a', 2]), /tags\[1\] should be a string/);
  assert.equal(shape.checkValue(s, 'cfg', { dark: true }), null);
  assert.match(shape.checkValue(s, 'cfg', { dark: 'yes' }), /cfg\.dark should be a boolean/);
  assert.equal(shape.checkValue(s, 'x', null), null);
});

test('a missing field is fine, a null one is too', () => {
  const s = shape.shapeOf(QUEUE).shape;
  assert.equal(shape.checkValue(s, 'queue', [{ file: 'a' }, { file: null }]), null);
});

test('describe gives one line per key for agents', () => {
  const lines = shape.describe(shape.shapeOf(QUEUE).shape);
  assert.deepEqual(lines, ['queue: list of { file: string, eta_min: number, done: boolean } (What prints next)']);
});

test('page.json with a bad shape: an error when Claude saves it, no shape when it comes from disk', () => {
  const format = require('../src/main/pages/format');
  const raw = { name: 'P', data: { n: 'integer' } };
  assert.equal(format.manifestOf(raw, { strictData: true }).ok, false);
  const loose = format.manifestOf(raw);
  assert.equal(loose.ok, true);
  assert.deepEqual(loose.manifest.data, {});
});

test('a hostile type never throws: it\'s an error with a reason', () => {
  const evil = { toString: 1 };
  assert.match(shape.shapeOf({ a: { type: evil } }).error, /a object isn't a type/);
  assert.equal(shape.shapeOf({ a: { type: 'list', item: { x: evil } } }).ok, false);
  assert.equal(shape.shapeOf({ a: { type: 'object', fields: { x: evil } } }).ok, false);
});
