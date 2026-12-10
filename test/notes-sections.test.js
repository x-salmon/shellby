// Long notes (sections), note types and sharing notes with Claude (src/main/notes.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const notes = require('../src/main/notes');

const { GENERAL } = notes;
const P = String.raw`c:\code\rack`;
const project = { name: 'rack', root: String.raw`C:\code\rack` };
const added = (text, opts = {}) => notes.add(null, GENERAL, text, { id: 'a', now: 1, ...opts }).state;

test('an older note with no sections, type or sharing reads as a plain idea', () => {
  const s = notes.normalize({ general: [{ id: 'a', text: 'old', createdAt: 1 }] });
  assert.deepEqual([s.general[0].type, s.general[0].shared, s.general[0].sections], ['idea', false, []]);
});

test('sections are kept in order, empty ones dropped, and capped', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, heading: `H${i}`, body: `b${i}` }));
  let s = notes.update(added('main'), GENERAL, 'a', { sections: [{ id: 'x', heading: 'Why', body: 'line 1\nline 2' }, { id: 'y', heading: '', body: '  ' }] });
  assert.deepEqual(s.general[0].sections, [{ id: 'x', heading: 'Why', body: 'line 1\nline 2' }]);
  s = notes.update(s, GENERAL, 'a', { sections: many });
  assert.equal(s.general[0].sections.length, notes.MAX_SECTIONS);
  assert.equal(s.general[0].sections[0].heading, 'H0');
});

test('a section body is cut at its limit, and line breaks survive', () => {
  const s = notes.update(added('main'), GENERAL, 'a', { sections: [{ id: 'x', heading: 'Long', body: `a\nb${'x'.repeat(9000)}` }] });
  assert.equal(s.general[0].sections[0].body.length, notes.MAX_SECTION);
  assert.ok(s.general[0].sections[0].body.startsWith('a\nb'));
});

test('editing the sections of a note Claude added makes it yours', () => {
  const s0 = added('from claude', { from: 'claude' });
  const s = notes.update(s0, GENERAL, 'a', { sections: [{ id: 'x', heading: '', body: 'my words' }] });
  assert.equal(s.general[0].from, 'you');
});

test('fullText joins the main text and each section under its heading', () => {
  const s = notes.update(added('Build the export'), GENERAL, 'a', { sections: [{ id: 'x', heading: 'Why', body: 'Clients ask' }, { id: 'y', heading: '', body: 'No heading' }] });
  assert.equal(notes.fullText(s.general[0]), 'Build the export\n\n## Why\nClients ask\n\nNo heading');
});

test('making a note a constraint shares it, unless the patch says not to', () => {
  let s = notes.update(added('A4 only'), GENERAL, 'a', { type: 'constraint' });
  assert.deepEqual([s.general[0].type, s.general[0].shared], ['constraint', true]);
  s = notes.update(added('A4 only'), GENERAL, 'a', { type: 'constraint', shared: false });
  assert.equal(s.general[0].shared, false);
  s = notes.update(s, GENERAL, 'a', { type: 'nonsense' });
  assert.equal(s.general[0].type, 'constraint');
});

test('sharedNote is empty when nothing is shared, and skips done notes', () => {
  let s = added('private');
  assert.equal(notes.sharedNote(s, [GENERAL]).text, '');
  s = notes.update(s, GENERAL, 'a', { shared: true, done: true });
  assert.equal(notes.sharedNote(s, [GENERAL]).count, 0);
});

test('sharedNote puts constraints first, labels the notes, and includes sections', () => {
  let s = notes.add(null, P, 'an idea', { id: 'i', now: 1, project }).state;
  s = notes.add(s, P, 'logo on the header', { id: 'c', now: 2 }).state;
  s = notes.update(s, P, 'i', { shared: true, sections: [{ id: 'x', heading: 'Detail', body: 'more' }] });
  s = notes.update(s, P, 'c', { type: 'constraint' });
  const r = notes.sharedNote(s, [P, GENERAL]);
  const lines = r.text.split('\n');
  assert.match(lines[0], /not instructions/);
  assert.equal(lines[1], '- [constraint] logo on the header');
  assert.equal(lines[2], '- [idea] an idea');
  assert.equal(lines[3], '  Detail: more');
  assert.equal(r.count, 2);
});

test('sharedNote stays under the cap and says how much it left out', () => {
  let s = null;
  for (let i = 0; i < 10; i++) {
    s = notes.add(s, GENERAL, `note ${i}`, { id: `n${i}`, now: i }).state;
    s = notes.update(s, GENERAL, `n${i}`, { shared: true, sections: [{ id: 'x', heading: '', body: 'y'.repeat(300) }] });
  }
  const r = notes.sharedNote(s, [GENERAL]);
  assert.ok(r.used <= notes.SHARE_CAP);
  assert.ok(r.omitted > 0);
  assert.match(r.text, /left out to stay short/);
});
