// The screen locking and the session ending on Linux (src/main/linux-session.js),
// from logind's signals as `gdbus monitor` prints them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const S = require('../src/main/linux-session');

const ME = '/org/freedesktop/login1/session/_3179';

test('sessionPath escapes the id as logind\'s object paths do', () => {
  assert.equal(S.sessionPath('179'), ME);
  assert.equal(S.sessionPath('c2'), '/org/freedesktop/login1/session/c2');
  assert.equal(S.sessionPath(''), null);
});

test('parseLine: this session\'s lock and unlock, by signal or by hint; anyone\'s shutdown', () => {
  assert.equal(S.parseLine(`${ME}: org.freedesktop.login1.Session.Lock ()`, ME), 'lock');
  assert.equal(S.parseLine(`${ME}: org.freedesktop.login1.Session.Unlock ()`, ME), 'unlock');
  assert.equal(S.parseLine(`${ME}: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <true>}, @as [])`, ME), 'lock');
  assert.equal(S.parseLine(`${ME}: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <false>}, @as [])`, ME), 'unlock');
  assert.equal(S.parseLine('/org/freedesktop/login1: org.freedesktop.login1.Manager.PrepareForShutdown (true,)', ME), 'shutdown');
  assert.equal(S.parseLine('/org/freedesktop/login1: org.freedesktop.login1.Manager.PrepareForShutdown (false,)', ME), null, 'a shutdown called off');
  assert.equal(S.parseLine('/org/freedesktop/login1/session/_3180: org.freedesktop.login1.Session.Lock ()', ME), null, 'someone else\'s session');
  assert.equal(S.parseLine(`${ME}: org.freedesktop.login1.Session.Lock ()`, null), null, 'no session of our own known');
  assert.equal(S.parseLine('Monitoring signals from all objects owned by org.freedesktop.login1', ME), null);
});

test('watchSession says each lock and unlock once on powerMonitor, and the shutdown', () => {
  const out = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdout: out, kill() { this.killed = true; } });
  const pm = new EventEmitter();
  const said = [];
  pm.on('lock-screen', () => said.push('lock'));
  pm.on('unlock-screen', () => said.push('unlock'));
  let shutdowns = 0;
  const stop = S.watchSession({ powerMonitor: pm, onShutdown: () => shutdowns++, platform: 'linux', env: { XDG_SESSION_ID: '179' }, spawnImpl: () => child });
  out.write(`${ME}: org.freedesktop.login1.Session.Lock ()\n`);
  out.write(`${ME}: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <true>}, @as [])\n`);
  out.write(`${ME}: org.freedesktop.login1.Session.Unlock ()\n`);
  out.write('/org/freedesktop/login1: org.freedesktop.login1.Manager.PrepareForShutdown (true,)\n');
  return new Promise(resolve => setImmediate(() => {
    assert.deepEqual(said, ['lock', 'unlock'], 'the signal and the hint for one lock are one lock');
    assert.equal(shutdowns, 1);
    stop();
    assert.equal(child.killed, true);
    resolve();
  }));
});

test('watchSession does nothing off Linux, and carries on without gdbus', () => {
  let spawned = 0;
  S.watchSession({ powerMonitor: new EventEmitter(), platform: 'darwin', spawnImpl: () => { spawned++; } })();
  assert.equal(spawned, 0);
  const stop = S.watchSession({ powerMonitor: new EventEmitter(), platform: 'linux', env: {}, spawnImpl: () => { throw new Error('ENOENT'); } });
  assert.doesNotThrow(stop);
});
