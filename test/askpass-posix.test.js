// The ssh askpass helper on a Mac or Linux (src/main/remote/askpass.js POSIX_SOURCE):
// the real bash script, talking to the real server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAskpass } = require('../src/main/remote/askpass');

const skip = process.platform === 'win32' ? 'the bash helper is for a Mac and Linux' : !fs.existsSync('/bin/bash') && 'no bash';
const run = (file, args, env) => new Promise(resolve => {
  execFile(file, args, { env: { PATH: process.env.PATH, ...env }, timeout: 15000 }, (err, stdout) => resolve({ code: err ? err.code ?? 1 : 0, stdout }));
});

test('a server\'s prompt reaches you exactly as written, nothing in it runs, and your answer goes back', { skip }, async () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-askpass-')));
  const canary = path.join(dir, 'ran');
  const asked = [];
  const ap = createAskpass({ dir, platform: 'linux', ask: async q => { asked.push(q); return 's3cret phrase'; } });
  try {
    const env = await ap.env();
    assert.equal(fs.statSync(env.SSH_ASKPASS).mode & 0o777, 0o700);
    const hostile = `Passphrase für ключ $(touch ${canary}) \`touch ${canary}\` 'q' "dq" %s %d\\n: `;
    const r = await run(env.SSH_ASKPASS, [hostile], env);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, 's3cret phrase\n');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].prompt, hostile.trim(), 'byte for byte, UTF-8 and all');
    assert.equal(asked[0].kind, 'passphrase');
    assert.equal(fs.existsSync(canary), false, 'nothing in the prompt ran');
  } finally { ap.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('cancelling gives ssh nothing, and the helper refuses without this run\'s token', { skip }, async () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-askpass-')));
  const ap = createAskpass({ dir, platform: 'linux', ask: async () => null });
  try {
    const env = await ap.env();
    const cancelled = await run(env.SSH_ASKPASS, ['Password: '], env);
    assert.notEqual(cancelled.code, 0);
    assert.equal(cancelled.stdout, '');
    const forged = await run(env.SSH_ASKPASS, ['Password: '], { ...env, SHELLBY_ASKPASS_TOKEN: 'deadbeef' });
    assert.notEqual(forged.code, 0);
    assert.equal(forged.stdout, '');
  } finally { ap.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
