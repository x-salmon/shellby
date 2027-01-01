// A notification tapped while the phone app is already open: the service worker
// has to get word to it even when the phone never finishes bringing it forward,
// or drops the first message. The app hears a tap by taking the kept copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SW = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'pocket', 'sw.js'), 'utf8');
const ORIGIN = 'https://pc.ts.net';
const URL_B = '/#/tab/b';

/** The worker with one open app. hears: which message (1 = the first) the app takes, 0 for none. */
function worker({ focus = async () => {}, hears = 1, open = true } = {}) {
  const on = {};
  const kept = new Map();
  const cache = { match: async k => kept.get(k), put: async (k, v) => { kept.set(k, v); }, delete: async k => kept.delete(k) };
  const said = [];
  const opened = [];
  const app = {
    url: `${ORIGIN}/#/tab/a`, focused: true, visibilityState: 'visible', focus,
    postMessage: m => { said.push(m); if (said.length === hears) kept.delete('/__tapped'); },
  };
  const self = {
    addEventListener: (type, fn) => { on[type] = fn; }, location: { origin: ORIGIN },
    clients: { matchAll: async () => (open ? [app] : []), openWindow: async url => { opened.push(url); } },
  };
  // The waits between tries, without the waiting.
  vm.runInNewContext(SW, { self, caches: { open: async () => cache }, URL, Response, AbortSignal, Date, console, setTimeout: fn => setImmediate(fn), clearTimeout() {} });
  const tap = () => {
    let done;
    on.notificationclick({ notification: { close() {}, data: { url: URL_B } }, action: '', waitUntil: p => { done = p; } });
    return Promise.race([done.then(() => 'done'), new Promise(r => setTimeout(() => r('stuck'), 1000))]);
  };
  return { tap, said, opened };
}

test('a tap reaches an open app even when bringing it forward never finishes', async () => {
  const w = worker({ focus: () => new Promise(() => {}) });
  assert.equal(await w.tap(), 'done');
  assert.equal(w.said[0]?.open, URL_B);
  assert.deepEqual(w.opened, []);
});

test('a tap the app didn’t hear is said again, as the same tap', async () => {
  const w = worker({ hears: 3 });
  await w.tap();
  assert.equal(w.said.length, 3);
  assert.equal(new Set(w.said.map(m => m.at)).size, 1);
  assert.deepEqual(w.opened, [], 'heard in the end, so nothing else opens');
});

test('an app that never hears it is opened at the conversation instead', async () => {
  const w = worker({ hears: 0, focus: async () => { throw new Error('not allowed'); } });
  await w.tap();
  assert.deepEqual(w.opened, [URL_B]);
});

test('with no app open, the tap opens it there', async () => {
  const w = worker({ open: false });
  await w.tap();
  assert.deepEqual(w.opened, [URL_B]);
});
