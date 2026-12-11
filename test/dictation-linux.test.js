// Push-to-talk on Linux: whisper.cpp, found and run in process (src/main/dictation-linux.js).
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/main/dictation-linux');
const { Dictation, friendlyError } = require('../src/main/dictation');

test('whisper: its text, without the no-speech markers', () => {
  assert.equal(L.heardFrom('\n Fix the login bug [BLANK_AUDIO]\n and add a test.\n'), 'Fix the login bug and add a test.');
  assert.equal(L.heardFrom('[BLANK_AUDIO]\n(silence)\n'), '');
});

test('whisper: an explicit model, else the best one in the known folders', () => {
  const has = new Set(['/m/own.bin', '/h/.local/share/whisper.cpp/models/ggml-base.en.bin', '/usr/share/whisper.cpp/models/ggml-tiny.bin']);
  const exists = p => has.has(p);
  assert.equal(L.findModel({ env: { SHELLBY_WHISPER_MODEL: '/m/own.bin' }, home: '/h', exists }), '/m/own.bin');
  assert.equal(L.findModel({ env: { SHELLBY_WHISPER_MODEL: 'relative.bin' }, home: '/h', exists }), '/h/.local/share/whisper.cpp/models/ggml-base.en.bin');
  assert.equal(L.findModel({ env: {}, home: '/nobody', exists: p => p === '/usr/share/whisper.cpp/models/ggml-tiny.bin' }), '/usr/share/whisper.cpp/models/ggml-tiny.bin');
});

test('whisper: what is missing, in the order to fix it, and its words', () => {
  const env = { PATH: '/usr/bin' };
  assert.equal(L.missing({ env, home: '/h', exists: () => false }), 'no-whisper');
  assert.equal(L.missing({ env, home: '/h', exists: p => p === '/usr/bin/whisper-cli' }), 'no-recorder');
  assert.equal(L.missing({ env, home: '/h', exists: p => ['/usr/bin/whisper-cli', '/usr/bin/pw-record'].includes(p) }), 'no-model');
  assert.match(friendlyError('no-whisper', 'linux'), /apt install whisper\.cpp/);
  assert.match(friendlyError('no-model', 'linux'), /ggml-base\.en\.bin/);
});

test('whisper: without whisper.cpp, warming says why and nothing is left running', async () => {
  const d = new Dictation({ platform: 'linux', env: { PATH: '/nowhere' } });
  d.on('error', () => {});
  assert.equal(d.available, true);
  const r = await d.warm();
  assert.equal(r.ok, false);
  assert.match(r.error, /whisper\.cpp/);
  assert.equal(d.child, null);
});
