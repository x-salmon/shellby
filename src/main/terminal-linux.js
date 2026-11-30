// Opening a script in your terminal, on Linux: "Continue in terminal" and a
// terminal on another computer. The scripts are the Mac's (handoff-mac.js:
// terminalScript, sshScript: bash that deletes itself); only opening one differs.
// Linux has no `open` for a script, so the usual terminals are tried in turn,
// yours first ($TERMINAL, then the desktop's choice), each running `bash <file>`.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

/** How each terminal is told to run a command (the words before it). @type {ReadonlyArray<[string, string[]]>} */
const TERMINALS = Object.freeze([
  ['xdg-terminal-exec', []],
  ['x-terminal-emulator', ['-e']],   // Debian and Ubuntu's choice of terminal
  ['ptyxis', ['--new-window', '--']], // GNOME's on Ubuntu 25.10+ and Fedora
  ['gnome-terminal', ['--']],
  ['konsole', ['-e']],
  ['kgx', ['-e']],                   // GNOME Console
  ['xfce4-terminal', ['-x']],
  ['kitty', []],
  ['alacritty', ['-e']],
  ['wezterm', ['start', '--']],
  ['foot', []],
  ['xterm', ['-e']],
]);

/**
 * The ways to run `bash <file>` in a terminal, in the order to try. $TERMINAL
 * counts when it's a plain program name or absolute path. Pure.
 * @param {string} file @param {NodeJS.ProcessEnv} [env]
 */
function terminalPlans(file, env = {}) {
  const own = String(env.TERMINAL || '').trim();
  const ownOk = /^[\w.+-]+$/.test(own) || (path.isAbsolute(own) && !/\s/.test(own));
  const list = ownOk ? [[own, ['-e']], ...TERMINALS.filter(([name]) => name !== path.basename(own))] : TERMINALS;
  return list.map(([name, pre]) => ({ shell: path.basename(name), file: name, args: [...pre, 'bash', file] }));
}

/**
 * A folder only you can reach, for the script. /tmp is shared by every user, and
 * a folder someone else made there first would let them swap the script for their
 * own before bash reads it: so $XDG_RUNTIME_DIR (yours alone, by design) when the
 * session has one, else a new private folder made for this launch.
 * @param {NodeJS.ProcessEnv} env @param {typeof fs} fsm
 */
function privateDir(env, fsm) {
  const runtime = env.XDG_RUNTIME_DIR;
  if (runtime && path.isAbsolute(runtime) && fsm.existsSync(runtime)) {
    const dir = path.join(runtime, 'shellby-terminal');
    fsm.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }
  return fsm.mkdtempSync(path.join(os.tmpdir(), 'shellby-terminal-'));
}

/** Refuse a folder that isn't a real one of yours, private to you. @param {string} dir @param {typeof fs} fsm */
function assertMine(dir, fsm) {
  const st = fsm.lstatSync(dir);
  const uid = typeof process.getuid === 'function' ? process.getuid() : st.uid;
  if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== uid || (st.mode & 0o077) !== 0) {
    throw new Error(`${dir} isn't a private folder of yours`);
  }
}

/**
 * Write the script and open it in the first terminal that starts.
 * -> Promise<{ ok: true, shell } | { ok: false, error }>. Never rejects.
 * @param {string} script
 * @param {{ spawn: Function, env?: NodeJS.ProcessEnv, dir?: string, fsm?: typeof fs }} io
 */
async function launchLinux(script, { spawn, env = process.env, dir = undefined, fsm = fs }) {
  let file;
  try {
    if (dir) fsm.mkdirSync(dir, { recursive: true, mode: 0o700 });
    else dir = privateDir(env, fsm);
    assertMine(dir, fsm);
    file = path.join(dir, `${crypto.randomBytes(8).toString('hex')}.sh`);
    fsm.writeFileSync(file, script, { mode: 0o700, flag: 'wx' });
  } catch (e) {
    return { ok: false, error: `Couldn't open a terminal: ${e.message}` };
  }
  for (const plan of terminalPlans(file, env)) {
    let child;
    try { child = spawn(plan.file, plan.args, { cwd: os.homedir(), detached: true, stdio: 'ignore', env }); } catch { continue; }
    const started = await new Promise(resolve => {
      child.once('spawn', () => resolve(true));
      child.once('error', () => resolve(false));
    });
    if (!started) continue;
    child.unref?.();
    return { ok: true, shell: plan.shell };
  }
  try { fsm.rmSync(file, { force: true }); } catch { /* it was ours, in a folder of ours */ }
  return { ok: false, error: "Shellby couldn't find a terminal to open. Set TERMINAL to yours, or install one (gnome-terminal, konsole, xterm)." };
}

/** The Mac's way or Linux's, for wiring that opens a script either place. */
const launchScript = (script, io) => (process.platform === 'linux' ? launchLinux(script, io) : require('./handoff-mac').launchMac(script, io));

module.exports = { terminalPlans, launchLinux, launchScript, privateDir, assertMine, TERMINALS };
