// What a Linux run needs on its command line before Chromium starts, and the
// one restart that puts it there.
//
// X11, always. The crab's windows move themselves, sit under or over other apps
// and let clicks through around him. Wayland lets an app do none of that, so on
// a Wayland desktop Shellby runs under XWayland (--ozone-platform=x11).
//
// The sandbox, where it can't start. Chromium's renderer sandbox needs either
// unprivileged user namespaces or a setuid-root helper. Ubuntu 24.04+ blocks the
// first for apps AppArmor has no profile for, and an AppImage can't have the
// second (it runs from a nosuid mount), so there Chromium aborts at launch. The
// .deb installs an AppArmor profile and keeps the sandbox; an AppImage on such a
// kernel runs without it (--no-sandbox), and says so (sandboxOff()).
//
// Both have to be on the command line: Chromium reads them before any of
// Shellby's code runs. The packaged launcher and the .desktop files pass the X11
// one. Anything missing is added by starting this run again, once, before it
// takes the single-instance lock (so the new one can).
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const SWITCH = '--ozone-platform=x11';
const NO_SANDBOX = '--no-sandbox';
const RELAUNCHED = 'SHELLBY_X11_RELAUNCHED';
const SANDBOX_OFF = 'SHELLBY_SANDBOX_OFF';
const USERNS_RESTRICTED = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';

const has = (argv, name) => argv.some(a => a === name || a.startsWith(`${name}=`));

/**
 * Should this run be started again as an X11 app? Only on Linux, under Wayland,
 * when XWayland is there to start it on (DISPLAY), and when nobody chose a
 * backend already (a --ozone-platform of any value is respected). Pure.
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, argv?: string[] }} [ctx]
 */
function needsX11Relaunch({ platform = process.platform, env = process.env, argv = process.argv } = {}) {
  if (platform !== 'linux' || env[RELAUNCHED] === '1') return false;
  if (has(argv, '--ozone-platform')) return false;
  const wayland = env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY;
  return wayland && !!env.DISPLAY;
}

/**
 * Can't Chromium's sandbox start for this AppImage? The kernel blocks user
 * namespaces for it and its helper isn't setuid root. Only an AppImage: a .deb
 * has an AppArmor profile, and a dev run is told how by npm run setup.
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, argv?: string[], execPath?: string,
 *   read?: (p: string) => string, stat?: (p: string) => { uid: number, mode: number } }} [ctx]
 */
function sandboxBlocked({ platform = process.platform, env = process.env, argv = process.argv, execPath = process.execPath,
  read = p => fs.readFileSync(p, 'utf8'), stat = p => fs.statSync(p) } = {}) {
  if (platform !== 'linux' || !env.APPIMAGE || env[RELAUNCHED] === '1') return false;
  if (has(argv, NO_SANDBOX) || has(argv, '--disable-setuid-sandbox')) return false; // chosen already
  let setting;
  try { setting = read(USERNS_RESTRICTED).trim(); } catch { return false; } // no such switch: namespaces work
  if (setting !== '1') return false;
  try {
    const st = stat(path.join(path.dirname(execPath), 'chrome-sandbox'));
    if (st.uid === 0 && (st.mode & 0o4000) !== 0) return false; // the helper works
  } catch { /* no helper */ }
  return true;
}

/**
 * Start this run again with what it lacks, and end this one, when it lacks
 * anything. Returns only when it doesn't: this process exits at once otherwise,
 * so nothing after the call (the single-instance lock above all) ever runs in it.
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, argv?: string[], execPath?: string, spawnImpl?: Function,
 *   exit?: (code: number) => void, read?: (p: string) => string, stat?: (p: string) => { uid: number, mode: number } }} [opts]
 */
function relaunchForLinux({ platform = process.platform, env = process.env, argv = process.argv, execPath = process.execPath,
  spawnImpl = spawn, exit = code => process.exit(code), read = undefined, stat = undefined } = {}) {
  const x11 = needsX11Relaunch({ platform, env, argv });
  const noSandbox = sandboxBlocked({ platform, env, argv, execPath, read, stat });
  if (!x11 && !noSandbox) return;
  const add = [...(x11 ? [SWITCH] : []), ...(noSandbox ? [NO_SANDBOX] : [])];
  const childEnv = { ...env, [RELAUNCHED]: '1', ...(noSandbox ? { [SANDBOX_OFF]: 'userns' } : {}) };
  // An AppImage is started again as the AppImage, on a mount of its own: its runtime
  // unmounts this run's files as soon as this process ends. Detached, so the new run
  // doesn't go with this one's runtime.
  const program = env.APPIMAGE || execPath;
  try {
    const child = spawnImpl(program, [...argv.slice(1), ...add], { stdio: 'inherit', env: childEnv, detached: !!env.APPIMAGE });
    child.on?.('error', () => {});
    if (env.APPIMAGE) child.unref?.();
  } catch (e) {
    // Couldn't start it: carry on as this run is rather than not at all.
    console.warn('[shellby] could not restart with', add.join(' '), e.message);
    return;
  }
  exit(0);
}

const USERNS_REASON = 'This Linux blocks the user namespaces Chromium\'s sandbox needs, and an AppImage can\'t carry the helper that works around it. The .deb package keeps the sandbox.';

/**
 * Why this run has no renderer sandbox, or null when it has one. The AppImage's
 * own runtime adds --no-sandbox on such a kernel before Shellby starts; this
 * relaunch does it for an older runtime. Either way the reason is the same.
 */
function sandboxOff(env = process.env, argv = process.argv, ctx = {}) {
  if (env[SANDBOX_OFF] === 'userns') return USERNS_REASON;
  if (!has(argv, NO_SANDBOX)) return null;
  const blocked = sandboxBlocked({ platform: process.platform, ...ctx, env: { ...env, [RELAUNCHED]: '' }, argv: argv.filter(a => a !== NO_SANDBOX) });
  return blocked ? USERNS_REASON : 'Started with --no-sandbox.';
}

// The name main.js has always called.
const relaunchUnderX11 = relaunchForLinux;

module.exports = { needsX11Relaunch, sandboxBlocked, relaunchForLinux, relaunchUnderX11, sandboxOff, SWITCH, NO_SANDBOX };
