// A crashed page on Linux is copied to disk before anyone hears it died (core-dumps.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const { skipCoreDump, skipCoreDumps } = require('../src/main/core-dumps');

test('on Linux a page is left out of its core dump, by its own pid', () => {
  const wrote = [];
  assert.equal(skipCoreDump(4321, { platform: 'linux', write: (...a) => wrote.push(a) }), true);
  assert.deepEqual(wrote, [['/proc/4321/coredump_filter', '0x0']]);
});

test('nothing is written on Windows or a Mac, nor for a page with no process', () => {
  const write = () => assert.fail('wrote');
  for (const platform of ['win32', 'darwin']) assert.equal(skipCoreDump(4321, { platform, write }), false);
  for (const pid of [0, -1, undefined, NaN]) assert.equal(skipCoreDump(pid, { platform: 'linux', write }), false);
});

test('not being allowed to is no error', () => {
  assert.equal(skipCoreDump(4321, { platform: 'linux', write: () => { throw new Error('EACCES'); } }), false);
});

test('a page loaded again after a crash is set again, for its new process', () => {
  const app = new EventEmitter();
  const seen = [];
  skipCoreDumps(app, pid => seen.push(pid));
  let pid = 10;
  const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false, getOSProcessId: () => pid });
  app.emit('web-contents-created', {}, wc);
  wc.emit('dom-ready');
  pid = 11;
  wc.emit('dom-ready');
  assert.deepEqual(seen, [10, 11]);
});
