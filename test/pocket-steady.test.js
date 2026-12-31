// The phone app when things go wrong: Shellby closed on a PC that's on, a message
// the PC turns down, a phone with no room left, and replies half typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const L = require('../src/renderer/pocket/pocket-logic');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'pocket', f), 'utf8');

function worker(fetch) {
  const on = {};
  const cache = { match: async k => (k === '/' || k === '/pocket.js' ? `kept ${k}` : undefined), put: async () => {} };
  const self = { addEventListener: (type, fn) => { on[type] = fn; }, location: { origin: 'https://pc.ts.net' } };
  vm.runInNewContext(read('sw.js'), { self, caches: { open: async () => cache }, fetch, URL, AbortSignal, Response, Date, console });
  return (route, mode = 'cors') => {
    let answer;
    on.fetch({ request: { url: `https://pc.ts.net${route}`, method: 'GET', mode }, respondWith: r => { answer = r; } });
    return answer;
  };
}

test('with Shellby closed, the app opens from its copy instead of the proxy’s error page', async () => {
  const get = worker(async () => ({ ok: false, status: 502 }));
  assert.equal(await get('/', 'navigate'), 'kept /');
});

test('once the page came from the copy, its files do too, without asking a sleeping PC again', async () => {
  let asked = 0;
  const get = worker(async () => { asked++; throw new Error('asleep'); });
  await get('/', 'navigate');
  assert.equal(await get('/pocket.js'), 'kept /pocket.js');
  assert.equal(asked, 1);
});

test('a PC that answers is always asked first', async () => {
  const fresh = { ok: true, status: 200, clone: () => 'copy' };
  const get = worker(async () => fresh);
  assert.equal(await get('/', 'navigate'), fresh);
  assert.equal(await get('/pocket.js'), fresh);
});

function net({ status = 200, full = false } = {}) {
  const kept = new Map([['shellby.pocket.token', 't']]);
  const window = { PocketLogic: L, addEventListener() {} };
  const localStorage = { getItem: k => kept.get(k) ?? null, removeItem: k => kept.delete(k), setItem: (k, v) => { if (full) throw new Error('full'); kept.set(k, v); } };
  vm.runInNewContext(read('pocket-stream.js'), { window, localStorage, navigator: {}, AbortSignal, URLSearchParams, Response, fetch: async () => ({ status, json: async () => { throw new Error('html'); } }) });
  return window.PocketNet;
}

test('a proxy saying nobody is home counts as the PC being away, so a message is kept', async () => {
  for (const status of [502, 503, 504]) assert.equal((await net({ status }).post('reply', {})).offline, true);
  assert.equal((await net({ status: 500 }).post('reply', {})).offline, undefined);
});

function later({ answers = [], live = true, full = false } = {}) {
  const said = [];
  const sent = [];
  let kept = null;
  const N = { token: () => 't', store: { get: () => kept, set: (k, v) => { if (full) return false; kept = v; return true; } }, post: async (name, body) => { sent.push(body.text); return answers.shift() || { ok: true }; } };
  const window = {};
  vm.runInNewContext(read('pocket-later.js'), { window, setTimeout: () => 0, clearTimeout() {}, Date });
  const api = window.PocketLater({ S: {}, L, N, h() {}, icon() {}, toast: t => said.push(t), buzz() {}, live: () => live, act() {}, actButton() {}, openSheet() {} });
  return { api, said, sent, box: () => L.outboxOf(JSON.parse(kept || '[]')), put: list => { kept = JSON.stringify(list); } };
}
const entry = (key, text) => ({ key, name: 'reply', body: { key, text }, label: text, at: 1 });

test('a message the PC turns down stays with its reason, and the rest still go', async () => {
  const l = later({ answers: [{ ok: false, error: 'That conversation has closed.' }, { ok: true }] });
  l.put([entry('a', 'one'), entry('b', 'two')]);
  await l.api.flush();
  assert.deepEqual(l.sent, ['one', 'two']);
  assert.deepEqual(l.box().map(e => [e.key, e.error]), [['a', 'That conversation has closed.']]);
  await l.api.flush();
  assert.equal(l.sent.length, 2, 'it never goes again by itself');
});

test('a phone with no room says so instead of claiming it kept the message', async () => {
  const l = later({ live: false, full: true });
  const r = await l.api.send('reply', { text: 'hi' }, { label: 'hi' });
  assert.equal(r.ok, false);
  assert.match(l.said[0], /no room/);
});

test('Send again clears why it was turned down', () => {
  const list = L.outboxMark([entry('a', 'one')], 'a', 'No.');
  assert.equal(L.outboxNext(list), null);
  assert.equal(L.outboxNext(L.outboxMark(list, 'a')).key, 'a');
});

test('half-typed replies are kept one per conversation, and an emptied box lets its go', () => {
  let list = L.draftPut([], 't1', 'half');
  list = L.draftPut(list, 't2', 'other');
  list = L.draftPut(list, 't1', 'half a thought');
  assert.equal(L.draftFor(list, 't1'), 'half a thought');
  assert.equal(L.draftFor(L.draftPut(list, 't1', ''), 't1'), '');
  assert.equal(L.draftFor('junk', 't1'), '');
  for (let i = 0; i < 40; i++) list = L.draftPut(list, `x${i}`, 'a');
  assert.equal(list.length, 20);
});

test('words typed while a reply was on its way stay in the box', () => {
  assert.equal(L.afterSend('do it', 'do it'), '');
  assert.equal(L.afterSend('do it and then this', 'do it'), 'and then this');
  assert.equal(L.afterSend('something else', 'do it'), 'something else');
});

test('a page an iPhone laid out short drops the bottom inset; a full one, a keyboard and a sideways phone keep it', () => {
  assert.equal(L.pageShort({ screen: 926, page: 879, portrait: true }), true);
  assert.equal(L.pageShort({ screen: 926, page: 926, portrait: true }), false);
  assert.equal(L.pageShort({ screen: 926, page: 580, portrait: true }), false);
  assert.equal(L.pageShort({ screen: 926, page: 879, portrait: false }), false);
});

test('a picture picked too long ago for the PC to still have goes again', () => {
  const now = 60 * 60 * 1000;
  assert.equal(L.photoStale({ id: 'a', at: now - 26 * 60 * 1000 }, now), true);
  assert.equal(L.photoStale({ id: 'a', at: now - 60 * 1000 }, now), false);
  assert.equal(L.photoStale({ id: null, at: 0 }, now), false);
});
