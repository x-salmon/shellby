// Shellby on Linux runs as an X11 app (src/main/linux-display.js): a run that would
// come up as a Wayland client starts itself again with --ozone-platform=x11.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/main/linux-display');

const WAYLAND = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' };
const ARGV = ['/opt/Shellby/shellby', '.'];

test('a Wayland desktop with XWayland needs the relaunch', () => {
  assert.equal(D.needsX11Relaunch({ platform: 'linux', env: WAYLAND, argv: ARGV }), true);
  assert.equal(D.needsX11Relaunch({ platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':1' }, argv: ARGV }), true);
});

test('no relaunch on an X11 desktop, on Windows or a Mac, or with no XWayland to go to', () => {
  assert.equal(D.needsX11Relaunch({ platform: 'linux', env: { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }, argv: ARGV }), false);
  assert.equal(D.needsX11Relaunch({ platform: 'win32', env: WAYLAND, argv: ARGV }), false);
  assert.equal(D.needsX11Relaunch({ platform: 'darwin', env: WAYLAND, argv: ARGV }), false);
  assert.equal(D.needsX11Relaunch({ platform: 'linux', env: { ...WAYLAND, DISPLAY: '' }, argv: ARGV }), false);
});

test('a backend already chosen (either spelling) is respected, and it never loops', () => {
  assert.equal(D.needsX11Relaunch({ platform: 'linux', env: WAYLAND, argv: [...ARGV, '--ozone-platform=x11'] }), false);
  assert.equal(D.needsX11Relaunch({ platform: 'linux', env: WAYLAND, argv: [...ARGV, '--ozone-platform=wayland'] }), false);
  assert.equal(D.needsX11Relaunch({ platform: 'linux', env: WAYLAND, argv: [...ARGV, '--ozone-platform', 'x11'] }), false);
  assert.equal(D.needsX11Relaunch({ platform: 'linux', env: { ...WAYLAND, SHELLBY_X11_RELAUNCHED: '1' }, argv: ARGV }), false);
});

test('relaunchUnderX11 starts the same run with the switch and a loop guard, then ends this one', () => {
  const calls = [];
  let exited = null;
  D.relaunchUnderX11({
    platform: 'linux', env: WAYLAND, argv: ARGV,
    spawnImpl: (exe, args, opts) => { calls.push({ exe, args, opts }); return { on() {} }; },
    exit: code => { exited = code; },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].exe, process.execPath);
  assert.deepEqual(calls[0].args, ['.', D.SWITCH]);
  assert.equal(calls[0].opts.env.SHELLBY_X11_RELAUNCHED, '1');
  assert.equal(calls[0].opts.env.DISPLAY, ':0', 'the rest of the environment carries over');
  assert.equal(exited, 0);
});

test('relaunchUnderX11 does nothing when not needed, and carries on when it cannot start one', () => {
  let exited = false;
  const exit = () => { exited = true; };
  D.relaunchUnderX11({ platform: 'win32', env: WAYLAND, argv: ARGV, spawnImpl: () => { throw new Error('never'); }, exit });
  assert.equal(exited, false);
  const warn = console.warn;
  console.warn = () => {};
  try {
    D.relaunchUnderX11({ platform: 'linux', env: WAYLAND, argv: ARGV, spawnImpl: () => { throw new Error('EAGAIN'); }, exit });
  } finally { console.warn = warn; }
  assert.equal(exited, false, 'a failed start never ends the only run there is');
});
