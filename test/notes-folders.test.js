const test = require('node:test');
const assert = require('node:assert');
const notes = require('../src/main/notes');
const L = require('../src/renderer/panel/notes-logic');

const G = notes.GENERAL;
const seed = () => {
  let s = notes.add({}, G, 'Buy paint', { id: 'a', now: 1, folder: 'House' }).state;
  s = notes.add(s, G, 'Fix gate', { id: 'b', now: 2 }).state;
  return s;
};

test('a note keeps the folder it was added in, and an edit can change it', () => {
  const s = seed();
  assert.strictEqual(notes.find(s, G, 'a').folder, 'House');
  assert.strictEqual(notes.find(s, G, 'b').folder, '');
  assert.strictEqual(notes.find(notes.update(s, G, 'b', { folder: 'Garden' }), G, 'b').folder, 'Garden');
});

test('tags keep only known ones, in a fixed order', () => {
  const s = notes.update(seed(), G, 'a', { tags: ['remember', 'bogus', 'important'] });
  assert.deepStrictEqual(notes.find(s, G, 'a').tags, ['important', 'remember']);
});

test('older notes without folder or tags read as none', () => {
  const s = notes.normalize({ general: [{ id: 'x', text: 'old' }] });
  assert.strictEqual(s.general[0].folder, '');
  assert.deepStrictEqual(s.general[0].tags, []);
});

test('folders lists each folder once with its open notes counted', () => {
  const list = [{ folder: 'A' }, { folder: 'B', done: true }, { folder: 'A' }, { folder: '' }];
  assert.deepStrictEqual(L.folders(list), [{ name: 'A', count: 2 }, { name: 'B', count: 0 }]);
  assert.strictEqual(L.inFolder(list, 'A').length, 2);
  assert.strictEqual(L.inFolder(list, '').length, 4);
});

test('tag chips show only tags in use', () => {
  const chips = L.chips([{ text: 'x', tags: ['question'] }]);
  assert.ok(chips.some(c => c.key === 'tag:question' && c.count === 1));
  assert.ok(!chips.some(c => c.key === 'tag:important'));
  assert.strictEqual(L.shown([{ tags: ['question'] }, { tags: [] }], 'tag:question').length, 1);
});

test('searchAll finds every word across lists, open notes first', () => {
  const view = {
    general: [{ id: '1', text: 'paint the fence', done: true }],
    projects: [{ key: 'p', name: 'Site', notes: [{ id: '2', text: 'fence', sections: [{ heading: 'Paint', body: 'blue' }] }] }],
  };
  const hits = L.searchAll(view, 'fence paint');
  assert.deepStrictEqual(hits.map(x => [x.scope, x.note.id]), [['p', '2'], ['general', '1']]);
  assert.strictEqual(L.searchAll(view, '  ').length, 0);
});
