// Holding up a shutdown on Linux (src/main/linux-inhibit.js).
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { createInhibitor, MIN_RETAKE_MS } = require('../src/main/linux-inhibit');

function fakeSpawn() {
  const calls = [];
  const spawnImpl = (cmd, args) => {
    const c = Object.assign(new EventEmitter(), { killed: false, stdin: { end() {} }, kill() { this.killed = true; } });
    calls.push({ cmd, args, c });
    return c;
  };
  return { calls, spawnImpl };
}

test('inhibit: a reason takes a block hold through systemd-inhibit; none lets it go', () => {
  const { calls, spawnImpl } = fakeSpawn();
  const inh = createInhibitor({ spawnImpl, platform: 'linux' });
  inh.hold('Shellby: 2 projects have unpushed work');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'systemd-inhibit');
  assert.ok(calls[0].args.includes('--mode=block') && calls[0].args.includes('--why=Shellby: 2 projects have unpushed work'));
  assert.equal(calls[0].args.at(-1), 'cat', 'held by a pipe, so it ends with Shellby');
  inh.hold('Shellby: 2 projects have unpushed work');
  assert.equal(calls.length, 1, 'the same reason keeps the same hold');
  inh.hold(null);
  assert.ok(calls[0].c.killed);
  assert.equal(inh.held, false);
});

test('inhibit: new words re-take the hold, but not more than every 30 s', () => {
  const { calls, spawnImpl } = fakeSpawn();
  let t = 0;
  const inh = createInhibitor({ spawnImpl, platform: 'linux', now: () => t });
  inh.hold('a');
  inh.hold('b');
  assert.equal(calls.length, 1);
  t = MIN_RETAKE_MS;
  inh.hold('b');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].c.killed);
});

test('inhibit: nothing off Linux, and it stops trying where systemd-inhibit is missing', () => {
  const { calls, spawnImpl } = fakeSpawn();
  createInhibitor({ spawnImpl, platform: 'win32' }).hold('x');
  assert.equal(calls.length, 0);
  const inh = createInhibitor({ spawnImpl, platform: 'linux' });
  inh.hold('x');
  calls[0].c.emit('error', new Error('ENOENT'));
  inh.hold('y');
  assert.equal(calls.length, 1);
  assert.equal(inh.held, false);
});

test('inhibit: refused (an ssh session, no polkit right), it stops asking', () => {
  const { calls, spawnImpl } = fakeSpawn();
  const inh = createInhibitor({ spawnImpl, platform: 'linux' });
  inh.hold('x');
  calls[0].c.emit('exit', 1);
  inh.hold('y');
  assert.equal(calls.length, 1);
});
