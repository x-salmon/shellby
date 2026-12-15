'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const kit = require('../src/main/pages/kit');
const checks = require('../src/main/pages/checks');
const format = require('../src/main/pages/format');
const protocol = require('../src/main/pages/protocol');
const { createStore } = require('../src/main/pages/store');
const { keepable } = require('../src/renderer/shared/keep-reply');
const { wirePagesKit } = require('../src/main/wiring/pages-kit');
const { ensureBuiltins } = require('../src/main/pages/builtin');

const tmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-kit-')));

// ------------------------------------------------------------------ kit pages
test('every kit view makes a page that passes the save checks and has a data shape', () => {
  for (const kind of Object.keys(kit.KINDS)) {
    const p = kit.kitPage(kind, { name: 'Mine', columns: ['Name', 'Status'] });
    assert.equal(p.ok, true, kind);
    const m = format.manifestOf(p.manifest, { strictData: true });
    assert.equal(m.ok, true, `${kind}: ${m.error}`);
    assert.deepEqual(checks.check(p.files, m.manifest.access).errors, [], kind);
    assert.ok(Object.keys(m.manifest.data).includes(kit.KINDS[kind].key), `${kind} describes its key`);
    assert.equal(m.manifest.phone, true);
    assert.match(p.files['index.html'], new RegExp(`data-kit="${kind}"`));
  }
});

test('an unknown view is refused with the ones there are', () => {
  const r = kit.kitPage('spreadsheet');
  assert.equal(r.ok, false);
  assert.match(r.error, /checklist, table, board, log, note/);
});

test("a name or column can't break out of the page's HTML or look like a handler", () => {
  const p = kit.kitPage('table', { name: '"><script src=x></script> onclick=1', columns: ['a" onload="x', '<b>'] });
  const html = p.files['index.html'];
  assert.doesNotMatch(html, /<script src=x>/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.deepEqual(checks.check(p.files, format.NO_ACCESS).errors, []);
});

test('columns are unique, never empty, and never a key every object has', () => {
  // __proto__ loses its Markdown underscores like any bold text, which leaves a harmless name.
  assert.deepEqual(kit.columnsOf(['Name', 'Name', '', 'id', '__proto__', 'constructor', '**Bold**']), ['Name', 'Name 2', 'Column 3', 'Column 4', 'proto', 'Column 6', 'Bold']);
  assert.equal(kit.columnsOf(Array.from({ length: 30 }, (_, i) => `c${i}`)).length, 12);
});

test('a board without columns gets To do, Doing and Done', () => {
  const m = format.manifestOf(kit.kitPage('board').manifest, { strictData: true });
  assert.match(m.manifest.data.cards.about, /To do, Doing, Done/);
});

// ------------------------------------------------------------ keep as a page
test('a reply with a table becomes a table page named by its heading', () => {
  const r = kit.fromMarkdown('## Slow queries\n\nSome words.\n\n| Query | ms |\n|---|--:|\n| users | 120 |\n| **orders** | 900 |\n');
  assert.equal(r.kind, 'table');
  assert.equal(r.name, 'Slow queries');
  assert.deepEqual(r.columns, ['Query', 'ms']);
  assert.deepEqual(r.data.rows.map(({ id, ...row }) => row), [{ Query: 'users', ms: '120' }, { Query: '**orders**', ms: '900' }]);
  assert.ok(r.data.rows.every(row => typeof row.id === 'string' && row.id));
});

test('a table inside a code block is not taken for one', () => {
  const r = kit.fromMarkdown('```\n| a | b |\n|---|---|\n| 1 | 2 |\n```\nThat was code.', { title: 'Tab' });
  assert.equal(r.kind, 'note');
});

test('a task list becomes a checklist that keeps what was ticked', () => {
  const r = kit.fromMarkdown('Next:\n- [ ] Write the test\n- [x] Read the code\n- not a task\n', { title: 'Fix the login' });
  assert.equal(r.kind, 'checklist');
  assert.equal(r.name, 'Fix the login');
  assert.deepEqual(r.data.items.map(i => [i.text, i.done]), [['Write the test', false], ['Read the code', true]]);
});

test('anything else is kept whole as notes', () => {
  const md = '# Why the cache misses\n\n1. Keys differ\n2. TTL is short\n';
  const r = kit.fromMarkdown(md);
  assert.equal(r.kind, 'note');
  assert.equal(r.name, 'Why the cache misses');
  assert.equal(r.data.text, md.trim());
});

test('a kept page fits its own data shape', t => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  for (const md of ['| A | B |\n|---|---|\n| 1 | 2 |', '- [ ] one\n- [x] two', '# Notes\n\ntext']) {
    const from = kit.fromMarkdown(md);
    const p = kit.kitPage(from.kind, { name: from.name, columns: from.columns, data: from.data });
    const m = format.manifestOf(p.manifest, { strictData: true });
    assert.equal(store.create(m.manifest, p.files, { data: p.data }).ok, true, from.kind);
  }
});

test('only a reply with something to keep offers Keep as a page', () => {
  const pad = ' Some more words to make it long enough to matter here.'.repeat(5);
  assert.equal(keepable('Done!'), false);
  assert.equal(keepable(`| a | b |\n|---|---|\n| 1 | 2 |\n${pad}`), true);
  assert.equal(keepable(`- [ ] one\n- [ ] two\n${pad}`), true);
  assert.equal(keepable(`## A\n- one\n- two\n${pad}${pad}`), true);
  assert.equal(keepable(`Just a long paragraph.${pad}${pad}`), false);
});

// ------------------------------------------------------- served to every page
test('kit.js and kit.css are served to every page that has none of its own', () => {
  const pages = { known: () => true, servable: () => true, readFile: () => null };
  const side = protocol.sideFiles();
  const js = protocol.answer('shellby-page://notes/kit.js', pages, side);
  const css = protocol.answer('shellby-page://notes/kit.css', pages, side);
  assert.equal(js.status, 200);
  assert.equal(js.type, 'text/javascript');
  assert.match(String(js.body), /kit\.mount|function mount/);
  assert.equal(css.type, 'text/css');
});

test("a page made before the kit keeps its own kit.js and kit.css, and may still ship them", () => {
  const own = { 'kit.js': 'window.mine = 1;', 'kit.css': 'body { color: red; }' };
  const pages = { known: () => true, servable: () => true, readFile: (_id, name) => (own[name] ? Buffer.from(own[name]) : null) };
  const side = protocol.sideFiles();
  assert.equal(String(protocol.answer('shellby-page://old/kit.js', pages, side).body), own['kit.js']);
  assert.equal(String(protocol.answer('shellby-page://old/kit.css', pages, side).body), own['kit.css']);
  assert.equal(checks.filesOf({ 'index.html': '<p></p>', 'kit.js': '' }).ok, true);
  // shellby.js and guard.js stay Shellby's own, whatever the page has.
  const forced = { known: () => true, servable: () => true, readFile: () => Buffer.from('evil()') };
  assert.notEqual(String(protocol.answer('shellby-page://old/shellby.js', forced, side).body), 'evil()');
  assert.equal(checks.filesOf({ 'index.html': '<p></p>', 'shellby.js': '' }).ok, false);
});

// ----------------------------------------------------------- what's new to you
test("writes by others since you looked are new; yours and the page's aren't", t => {
  let clock = 1000;
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root, { now: () => ++clock });
  const p = kit.kitPage('log');
  const id = store.create(format.manifestOf(p.manifest).manifest, p.files).id;
  const entry = { title: 'x' };
  store.write(id, { append: { entries: [entry] } }, { kind: 'you' });
  store.write(id, { append: { entries: [entry] } }, { kind: 'page' });
  assert.equal(store.summary(id).unread.count, 0);
  store.write(id, { append: { entries: [entry] } }, { kind: 'agent', name: 'Fix login' });
  store.write(id, { append: { entries: [entry] } }, { kind: 'routine', name: 'Nightly' });
  const u = store.summary(id).unread;
  assert.equal(u.count, 2);
  assert.equal(u.last.who.name, 'Nightly');
  store.seen(id);
  assert.equal(store.summary(id).unread.count, 0);
});

test("after the update, a page's old activity isn't new, but a page made since counts from when it was made", t => {
  let clock = 1000;
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const before = createStore(root, { now: () => ++clock });
  const p = kit.kitPage('log');
  const old = before.create(format.manifestOf(p.manifest).manifest, p.files).id;
  before.write(old, { append: { entries: [{ title: 'from last month' }] } }, { kind: 'agent', name: 'Fix login' });
  // A page as the release before this one wrote it: no seenAt at all.
  const file = path.join(root, old, 'state.json');
  const { seenAt: _gone, ...was } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify(was));
  const fresh = before.create(format.manifestOf(kit.kitPage('log', { name: 'Fresh' }).manifest).manifest, p.files).id;
  before.write(fresh, { append: { entries: [{ title: 'overnight' }] } }, { kind: 'routine', name: 'Nightly' });

  const after = createStore(root, { now: () => ++clock });
  assert.equal(after.summary(old).unread.count, 0);
  assert.equal(after.summary(fresh).unread.count, 1);
  after.write(old, { append: { entries: [{ title: 'today' }] } }, { kind: 'agent', name: 'Fix login' });
  assert.equal(after.summary(old).unread.count, 1);
});

// ------------------------------------------------- pages Shellby fills itself
function filledRig(t) {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  ensureBuiltins(store, { ids: ['shellby-findings', 'shellby-routines', 'shellby-decisions'] });
  const events = [];
  const writeData = (id, ops, who) => { const r = store.write(id, ops, who); if (r.ok) events.push({ id, who }); return r.ok ? { ok: true } : r; };
  const tab = { id: 't1', title: 'Fix the login', worktree: { originalCwd: path.join(root, 'webapp') }, session: { tasks: new Map([['k1', { description: 'Audit auth', subagentType: 'Explore' }]]) } };
  const d = { manager: { tabs: new Map([['t1', tab]]) }, log: { info: () => {} } };
  const k = wirePagesKit(d, { pages: () => store, enabled: () => true, changed: () => {}, writeData, allow: () => true });
  const entries = id => store.read(id).values.entries || [];
  return { store, k, tab, events, entries };
}

test("a helper's report lands on Findings once, with its project and kind", t => {
  const { k, tab, entries } = filledRig(t);
  const done = { kind: 'task', phase: 'done', taskId: 'k1', status: 'completed', summary: 'Tokens never expire.' };
  k.onItem('t1', done, tab);
  k.onItem('t1', done, tab); // the same run, said twice
  k.onItem('t1', { ...done, taskId: 'k2', taskType: 'local_bash' }, tab); // a background command, not a helper
  k.onItem('t1', { ...done, taskId: 'k3', status: 'failed' }, tab);
  const e = entries('shellby-findings');
  assert.equal(e.length, 1);
  assert.equal(e[0].title, 'Audit auth');
  assert.equal(e[0].body, 'Tokens never expire.');
  assert.equal(e[0].tag, 'Explore');
  assert.equal(e[0].project, 'webapp');
});

test('a routine run and an approved plan land on their pages; a turned-off page gets nothing', t => {
  const { store, k, tab, entries } = filledRig(t);
  k.routineRan({ ...tab, title: 'Nightly deps', lastReply: 'Two updates.' }, { ok: true });
  k.routineRan({ ...tab, title: 'Nightly deps' }, { ok: false, error: 'Out of usage' });
  k.routineRan({ ...tab, title: 'Nightly deps' }, { ok: true, interrupted: true });
  assert.deepEqual(entries('shellby-routines').map(e => [e.title, e.ok, e.body]), [['Nightly deps', true, 'Two updates.'], ['Nightly deps: it hit a problem', false, 'Out of usage']]);
  k.planApproved('t1', { toolName: 'ExitPlanMode', input: { plan: '# Move auth to middleware\n\nSteps…' } });
  assert.equal(entries('shellby-decisions')[0].title, 'Move auth to middleware');
  store.setMeta('shellby-decisions', { enabled: false });
  k.planApproved('t1', { plan: '# Another' });
  assert.equal(entries('shellby-decisions').length, 1);
});

test('Keep as a page makes a running page tagged with the conversation, and refuses a reply with nothing to keep', t => {
  const { store, k } = filledRig(t);
  const r = k.makeKit('checklist', { name: 'Today' });
  assert.equal(r.ok, true);
  assert.equal(store.summary(r.id).needsOk, false);
  assert.equal(store.state(r.id).agreed !== null, true);
  const kept = k.keep('# Plan\n\nWhat is left before the login fix can ship to everyone, in the order it needs doing:\n\n- [ ] move the token check into the middleware\n- [ ] expire refresh tokens after thirty days\n- [ ] tell support before it goes out\n', { tabId: 't1' });
  assert.equal(kept.ok, true);
  assert.equal(kept.kind, 'checklist');
  const man = store.manifest(kept.id);
  assert.equal(man.name, 'Plan');
  assert.match(man.project, /webapp$/);
  assert.match(man.description, /Fix the login/);
  assert.equal(k.keep('   ', { tabId: 't1' }).ok, false);
  assert.equal(k.keep('Sure, done.', { tabId: 't1' }).ok, false);
});

test("a filled page that's full lets its oldest entries go, so new ones keep landing", t => {
  const { k, tab, entries } = filledRig(t);
  const long = 'x'.repeat(3900);
  for (let i = 0; i < 120; i++) k.routineRan({ ...tab, title: `Run ${i}`, lastReply: long }, { ok: true });
  const e = entries('shellby-routines');
  assert.equal(e.at(-1).title, 'Run 119');
  assert.ok(e.length < 120 && e.length > 20, `kept ${e.length}`);
  assert.ok(Buffer.byteLength(JSON.stringify(e)) <= 256 * 1024);
});

test("a page of yours with a filled page's id gets nothing Shellby records", t => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  // One that came from another PC's sync, turned on here before Shellby made its own.
  const p = kit.kitPage('log', { name: 'Findings' });
  const man = { ...format.manifestOf(p.manifest).manifest, id: 'shellby-findings' };
  assert.equal(store.arrive('shellby-findings', man, p.files, { at: 1, from: { name: 'Laptop' }, why: 'x', who: { kind: 'you' } }).ok !== false, true);
  store.turnOn('shellby-findings', store.state('shellby-findings').version);
  assert.equal(store.state('shellby-findings').enabled, true);
  ensureBuiltins(store, { ids: ['shellby-findings'] });
  const writeData = (id, ops, who) => store.write(id, ops, who);
  const k = wirePagesKit({ manager: { tabs: new Map() }, log: { info: () => {} } }, { pages: () => store, enabled: () => true, changed: () => {}, writeData, allow: () => true });
  k.record('shellby-findings', { title: 'a secret plan' });
  assert.deepEqual(store.read('shellby-findings').values.entries || [], []);
});
