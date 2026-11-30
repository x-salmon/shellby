// On Linux Shellby is an X11 app, under XWayland on a Wayland desktop.
//
// The crab's windows move themselves, sit under or over other apps and let clicks
// through around him. Wayland lets an app do none of that, so Electron's default
// there (a Wayland client) would leave him stuck in a corner. Chromium picks its
// display backend before any of Shellby's code runs, so the switch has to be on
// the command line: the packaged app's launcher, the .desktop file and the
// autostart entry all pass --ozone-platform=x11. A run started any other way
// (npm start, a terminal) is started again once, with it, before it takes the
// single-instance lock (so the new one can).
'use strict';

const { spawn } = require('child_process');

const SWITCH = '--ozone-platform=x11';
const RELAUNCHED = 'SHELLBY_X11_RELAUNCHED';

/**
 * Should this run be started again as an X11 app? Only on Linux, under Wayland,
 * when XWayland is there to start it on (DISPLAY), and when nobody chose a
 * backend already (a --ozone-platform of any value is respected). Pure.
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, argv?: string[] }} [ctx]
 */
function needsX11Relaunch({ platform = process.platform, env = process.env, argv = process.argv } = {}) {
  if (platform !== 'linux' || env[RELAUNCHED] === '1') return false;
  if (argv.some(a => a === '--ozone-platform' || a.startsWith('--ozone-platform='))) return false;
  const wayland = env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY;
  return wayland && !!env.DISPLAY;
}

/**
 * Start this run again as an X11 app and end this one, when it needs it. Returns
 * only when it doesn't: this process exits at once otherwise, so nothing after
 * the call (the single-instance lock above all) ever runs in it.
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, argv?: string[], spawnImpl?: Function, exit?: (code: number) => void }} [opts]
 */
function relaunchUnderX11({ platform = process.platform, env = process.env, argv = process.argv, spawnImpl = spawn, exit = code => process.exit(code) } = {}) {
  if (!needsX11Relaunch({ platform, env, argv })) return;
  try {
    const child = spawnImpl(process.execPath, [...argv.slice(1), SWITCH], { stdio: 'inherit', env: { ...env, [RELAUNCHED]: '1' } });
    child.on?.('error', () => {});
  } catch (e) {
    // Couldn't start it: carry on as a Wayland app rather than not at all.
    console.warn('[shellby] could not restart under X11:', e.message);
    return;
  }
  exit(0);
}

module.exports = { needsX11Relaunch, relaunchUnderX11, SWITCH };
