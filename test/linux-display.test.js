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

// ---- the sandbox, where the kernel won't let it start
const APPIMAGE = { APPIMAGE: '/home/me/Shellby-1.0.0-x86_64.AppImage', DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' };
const restricted = () => '1\n';
const plainHelper = () => ({ uid: 1000, mode: 0o100755 });
const suidHelper = () => ({ uid: 0, mode: 0o104755 });

test('an AppImage on a kernel that blocks user namespaces, with no setuid helper, can\'t start the sandbox', () => {
  const ctx = { platform: 'linux', env: APPIMAGE, argv: ARGV, execPath: '/tmp/.mount_X/shellby', read: restricted, stat: plainHelper };
  assert.equal(D.sandboxBlocked(ctx), true);
  assert.equal(D.sandboxBlocked({ ...ctx, read: () => '0' }), false, 'namespaces allowed');
  assert.equal(D.sandboxBlocked({ ...ctx, read: () => { throw new Error('ENOENT'); } }), false, 'no AppArmor switch at all');
  assert.equal(D.sandboxBlocked({ ...ctx, stat: suidHelper }), false, 'a working helper');
  assert.equal(D.sandboxBlocked({ ...ctx, env: { DISPLAY: ':0' } }), false, 'not an AppImage: a .deb has its AppArmor profile');
  assert.equal(D.sandboxBlocked({ ...ctx, argv: [...ARGV, '--no-sandbox'] }), false, 'chosen already');
  assert.equal(D.sandboxBlocked({ ...ctx, platform: 'darwin' }), false);
});

test('one restart adds everything missing, and says why the sandbox is off', () => {
  const calls = [];
  D.relaunchForLinux({
    platform: 'linux', env: { ...APPIMAGE, XDG_SESSION_TYPE: 'wayland' }, argv: ARGV, execPath: '/tmp/.mount_X/shellby',
    read: restricted, stat: plainHelper, spawnImpl: (exe, args, opts) => { calls.push({ exe, args, opts }); return { on() {} }; }, exit: () => {},
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['.', D.SWITCH, D.NO_SANDBOX]);
  assert.equal(calls[0].opts.env.SHELLBY_SANDBOX_OFF, 'userns');
  assert.match(D.sandboxOff(calls[0].opts.env, []), /\.deb package keeps the sandbox/);
  assert.equal(D.sandboxOff({}, ['x']), null, 'a sandboxed run says nothing');
});

test('an AppImage is started again as the AppImage, detached, never from inside its own mount', () => {
  const calls = [];
  D.relaunchForLinux({
    platform: 'linux', env: { ...APPIMAGE, XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' }, argv: ['/tmp/.mount_X/shellby'], execPath: '/tmp/.mount_X/shellby',
    read: () => '0', stat: plainHelper, spawnImpl: (exe, args, opts) => { calls.push({ exe, args, opts }); return { on() {}, unref() {} }; }, exit: () => {},
  });
  assert.equal(calls[0].exe, APPIMAGE.APPIMAGE);
  assert.deepEqual(calls[0].args, [D.SWITCH], 'its own path (argv[0]) isn\'t passed on');
  assert.equal(calls[0].opts.detached, true);
});

test('the AppImage runtime\'s own --no-sandbox, on a blocking kernel, gives the real reason', () => {
  const ctx = { platform: 'linux', execPath: '/tmp/.mount_X/shellby', read: restricted, stat: plainHelper };
  assert.match(D.sandboxOff(APPIMAGE, ['/tmp/.mount_X/shellby', '--no-sandbox'], ctx), /blocks the user namespaces/);
  assert.equal(D.sandboxOff({}, ['x', '--no-sandbox'], { ...ctx, platform: 'linux' }), 'Started with --no-sandbox.', 'not an AppImage: your own choice');
});
