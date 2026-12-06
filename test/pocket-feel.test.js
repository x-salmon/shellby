// The phone app's feel (renderer/pocket/pocket-logic.js): quiet hours keep the
// phone from buzzing, and how far the beach is pulled before it refreshes.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/renderer/pocket/pocket-logic');

const at = (h, m = 0) => new Date(2026, 11, 5, h, m);

test('quiet hours over midnight cover late night and early morning', () => {
  const q = { enabled: true, from: '22:00', to: '07:00' };
  assert.equal(L.inQuiet(q, at(23, 30)), true);
  assert.equal(L.inQuiet(q, at(6, 59)), true);
  assert.equal(L.inQuiet(q, at(7, 0)), false);
  assert.equal(L.inQuiet(q, at(12)), false);
});

test('quiet hours within a day cover only that stretch', () => {
  const q = { enabled: true, from: '13:00', to: '14:30' };
  assert.equal(L.inQuiet(q, at(13, 15)), true);
  assert.equal(L.inQuiet(q, at(14, 30)), false);
});

test('quiet hours that are off, missing or malformed never hold a buzz back', () => {
  assert.equal(L.inQuiet(null, at(23)), false);
  assert.equal(L.inQuiet({ enabled: false, from: '22:00', to: '07:00' }, at(23)), false);
  assert.equal(L.inQuiet({ enabled: true, from: 'late', to: '07:00' }, at(23)), false);
  assert.equal(L.inQuiet({ enabled: true, from: '09:00', to: '09:00' }, at(9)), false);
});

test('a pull is damped by half and refreshes once it is far enough', () => {
  assert.deepEqual(L.pullOf(-20), { shift: 0, ready: false, label: 'Pull to refresh' });
  assert.equal(L.pullOf(L.PULL_AT - 2).ready, false);
  assert.equal(L.pullOf(L.PULL_AT).ready, true);
  assert.equal(L.pullOf(L.PULL_AT).label, 'Let go to refresh');
  assert.equal(L.pullOf(10000).shift, L.PULL_AT * 1.5);
});

test('a failed answer buzzes differently from one that went', () => {
  assert.notDeepEqual(L.HAPTIC.fail, L.HAPTIC.allow);
  assert.ok(Array.isArray(L.HAPTIC.fail) && L.HAPTIC.fail.length > L.HAPTIC.allow.length);
});
