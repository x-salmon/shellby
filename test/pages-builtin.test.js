'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore } = require('../src/main/pages/store');
const { ensureBuiltins, bundled, BUILTINS, DOCK, FILLED } = require('../src/main/pages/builtin');
const checks = require('../src/main/pages/checks');

const tmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-builtin-')));

/** A bundled folder of our own, so a test can change its files. */
function fakeBundle(text = 'one') {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'sprint'));
  fs.writeFileSync(path.join(dir, 'sprint', 'page.json'), JSON.stringify({ format: 1, id: 'sprint', name: 'Sprint', description: '', icon: '', access: { read: [], ask: true, notify: true, web: [] }, agents: 'any' }));
  fs.writeFileSync(path.join(dir, 'sprint', 'index.html'), `<p>${text}</p>`);
  return dir;
}

test('every built-in Shellby ships has readable files and a manifest', () => {
  for (const id of BUILTINS) {
    const b = bundled(id);
    assert.ok(b, `${id} is bundled`);
    assert.ok(b.files['index.html'], `${id} has an index.html`);
    assert.equal(b.manifest.name, id === 'sprint' ? 'Sprint' : FILLED[id].name);
  }
});

test('the built-in page is made once, on and agreed, kept on this PC and off the shelf flag', t => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  assert.deepEqual(ensureBuiltins(store, { ids: DOCK }), { sprint: 'made' });
  assert.deepEqual(ensureBuiltins(store, { ids: DOCK }), { sprint: 'same' });
  const p = store.summary('sprint');
  assert.equal(p.builtin, true);
  assert.equal(p.enabled, true);
  assert.equal(p.needsOk, false);
  assert.deepEqual(store.access('sprint'), { read: [], ask: true, notify: true, web: [] });
  assert.equal(store.state('sprint').sync.where, 'here');
});

test('a new Shellby with different files makes a new version and keeps the data', t => {
  const root = tmp();
  const dir = fakeBundle('one');
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); });
  const store = createStore(root);
  assert.deepEqual(ensureBuiltins(store, { dir, ids: DOCK }), { sprint: 'made' });
  assert.equal(store.write('sprint', { set: { items: [1, 2] } }, { kind: 'you' }).ok, true);
  fs.writeFileSync(path.join(dir, 'sprint', 'index.html'), '<p>two</p>');
  assert.deepEqual(ensureBuiltins(store, { dir, ids: DOCK }), { sprint: 'updated' });
  assert.equal(store.state('sprint').version, 2);
  assert.match(store.readFile('sprint', 'index.html')?.toString() || '', /two/);
  assert.deepEqual(store.read('sprint').values.items, [1, 2]);
});

test('missing bundled files are reported, not thrown', t => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = ensureBuiltins(createStore(root), { dir: path.join(root, 'nowhere') });
  assert.equal(out.sprint, 'The bundled files are missing.');
});

test('a page can be made with a chosen id only when that id is free', t => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  const b = bundled('sprint');
  assert.equal(store.create(b.manifest, b.files, { id: 'sprint' }).ok, true);
  assert.equal(store.create(b.manifest, b.files, { id: 'sprint' }).ok, false);
  assert.equal(store.create(b.manifest, b.files, { id: 'draft-x' }).ok, false);
});

test('the pages Shellby fills are kit logs that pass the save checks, on and agreed', t => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  const ids = Object.keys(FILLED);
  assert.deepEqual(ensureBuiltins(store, { ids }), Object.fromEntries(ids.map(id => [id, 'made'])));
  for (const id of ids) {
    const b = bundled(id);
    assert.equal(checks.check(b.files, b.manifest.access).ok, true, `${id} passes the save checks`);
    assert.match(b.files['index.html'], /data-kit="log"/);
    const p = store.summary(id);
    assert.equal(p.builtin, true);
    assert.equal(p.enabled, true);
    assert.equal(p.needsOk, false);
    assert.equal(store.state(id).sync.where, 'here');
    assert.deepEqual(Object.keys(p.data), ['entries']);
  }
});

test('a page you turned off stays off when a new Shellby updates it', t => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  ensureBuiltins(store, { ids: ['shellby-findings'] });
  store.setMeta('shellby-findings', { enabled: false });
  // A new Shellby: the hash it was made with no longer matches.
  const s = JSON.parse(fs.readFileSync(path.join(root, 'shellby-findings', 'state.json'), 'utf8'));
  fs.writeFileSync(path.join(root, 'shellby-findings', 'state.json'), JSON.stringify({ ...s, builtin: 'older' }));
  assert.deepEqual(ensureBuiltins(store, { ids: ['shellby-findings'] }), { 'shellby-findings': 'updated' });
  assert.equal(store.state('shellby-findings').enabled, false);
});

test('a page of yours with a built-in id is never written over', t => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  const b = bundled('shellby-decisions');
  assert.equal(store.create({ ...b.manifest, name: 'Mine' }, b.files, { id: 'shellby-decisions' }).ok, true);
  assert.deepEqual(ensureBuiltins(store, { ids: ['shellby-decisions'] }), { 'shellby-decisions': 'A page of yours has that id.' });
  assert.equal(store.manifest('shellby-decisions').name, 'Mine');
});
