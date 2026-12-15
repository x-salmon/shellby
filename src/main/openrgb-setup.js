// Getting OpenRGB onto the PC and running, so desk lighting is one switch
// rather than a download, an installer and a settings page to find.
//
// Installing goes through winget (OpenRGB's own MSI from its GitHub release;
// Windows asks for admin itself) and only after the isolated confirm window.
// Starting it passes --server, which opens the SDK port Shellby paints through,
// and --startminimized, so it sits in the tray instead of over your work.
//
// Everything that touches the system is injected, so the decisions (where to
// look, what to run, what an exit code means) are unit-tested.
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const WINGET_ID = 'OpenRGB.OpenRGB';
// Linux: Flathub's OpenRGB, installed for you only (no root), when there's no
// openrgb on PATH from the distro. Started through `flatpak run`.
const FLATPAK_ID = 'org.openrgb.OpenRGB';
const FLATPAK = `flatpak:${FLATPAK_ID}`;
const DEFAULT_PORT = 6742;
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;   // a UAC prompt can sit unanswered for a while
// winget's "already installed, nothing newer": as good as a fresh install here.
const WINGET_ALREADY_INSTALLED = 0x8A15002B;
// The MSI was cancelled (UAC declined, or its own Cancel).
const WINGET_INSTALL_CANCELLED = [0x8A150011, 1602];

/** Where OpenRGB ends up: the MSI's Program Files folder, or a portable copy winget linked. */
function candidates(env = process.env) {
  const out = [];
  for (const base of [env.ProgramFiles, env['ProgramW6432'], env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')]) {
    if (base) out.push(path.join(base, 'OpenRGB', 'OpenRGB.exe'));
  }
  if (env.LOCALAPPDATA) out.push(path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'OpenRGB.exe'));
  return [...new Set(out)];
}

/** Linux: the distro's openrgb on PATH, or Flathub's (for you, or for everyone). */
function linuxCandidates(env = process.env, home = require('os').homedir()) {
  const dirs = String(env.PATH || '/usr/bin:/usr/local/bin').split(':').filter(d => path.posix.isAbsolute(d));
  return [
    ...dirs.map(d => path.posix.join(d, 'openrgb')),
    path.posix.join(home, '.local', 'share', 'flatpak', 'app', FLATPAK_ID),
    path.posix.join('/var/lib/flatpak/app', FLATPAK_ID),
  ];
}

/** The OpenRGB.exe on this PC (on Linux, an openrgb path or FLATPAK), or null. */
function findOpenRgb({ env = process.env, exists = fs.existsSync, platform = process.platform, home = undefined } = {}) {
  const ok = p => { try { return exists(p); } catch { return false; } };
  if (platform === 'linux') {
    const hit = linuxCandidates(env, home).find(ok);
    return hit ? (hit.includes(FLATPAK_ID) ? FLATPAK : hit) : null;
  }
  return candidates(env).find(ok) || null;
}

function launchArgs(port = DEFAULT_PORT) {
  const args = ['--server', '--startminimized'];
  // OpenRGB only accepts 1024-65535 here; anything else keeps its default.
  if (port !== DEFAULT_PORT && Number.isInteger(port) && port >= 1024 && port <= 65535) args.push('--server-port', String(port));
  return args;
}

// The copy we started, until it exits. Its first device scan can take minutes
// on SMBus boards; a second copy started meanwhile fights it for the bus and
// neither opens the port.
/** @type {import('child_process').ChildProcess | null} */
let started = null;
const stillStarting = () => !!started;

/** Start OpenRGB detached: it's the user's app, and outlives Shellby. */
function launchOpenRgb(exe, port, { spawn = childProcess.spawn } = {}) {
  try {
    const child = exe === FLATPAK
      ? spawn('flatpak', ['run', FLATPAK_ID, ...launchArgs(port)], { detached: true, stdio: 'ignore' })
      : spawn(exe, launchArgs(port), { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.dirname(exe) });
    child.on?.('error', () => { /* reported by the probe that follows */ });
    child.on?.('exit', () => { if (started === child) started = null; });
    child.unref?.();
    started = child;
    return true;
  } catch {
    return false;
  }
}

/**
 * Is any OpenRGB.exe running, whoever started it? A slow first scan, another
 * Shellby, or the user's own shortcut all count: each extra copy binds the
 * same port and fights the others over SMBus, so devices answer whichever copy
 * they like and colours land half-applied.
 */
function openRgbRunning({ execFile = childProcess.execFile, platform = process.platform } = {}) {
  // Linux: by process name (a Flatpak's is openrgb too). pgrep exits 1 for none.
  if (platform === 'linux') return new Promise(resolve => execFile('pgrep', ['-x', 'openrgb'], { timeout: 5000 }, err => resolve(!err)));
  return new Promise(resolve => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq OpenRGB.exe', '/NH', '/FO', 'CSV'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      resolve(!err && /"OpenRGB\.exe"/i.test(String(stdout || '')));
    });
  });
}

const INSTALL_ARGS = [
  'install', '--id', WINGET_ID, '--exact', '--source', 'winget', '--silent',
  '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity',
];

/** What winget's exit tells us. code: a number, or 'ENOENT' when winget isn't there. */
function installOutcome(code) {
  if (code === 0 || code == null) return { ok: true };
  if (code === 'ENOENT') return { ok: false, noWinget: true, error: "Windows' package manager (winget) isn't on this PC." };
  const n = Number(code) >>> 0;
  if (n === WINGET_ALREADY_INSTALLED) return { ok: true };
  if (WINGET_INSTALL_CANCELLED.includes(n)) return { ok: false, error: 'The install was cancelled.' };
  return { ok: false, error: `winget stopped with code 0x${n.toString(16).toUpperCase()}.` };
}

/**
 * Linux: Flathub's OpenRGB, for this user only (no password asked). Without
 * flatpak it says so (noWinget: the panel then opens OpenRGB's site).
 */
function installOpenRgbLinux({ execFile = childProcess.execFile } = {}) {
  return new Promise(resolve => {
    execFile('flatpak', ['install', '--user', '--noninteractive', '-y', 'flathub', FLATPAK_ID], { timeout: INSTALL_TIMEOUT_MS }, err => {
      if (!err) return resolve({ ok: true });
      if (err.code === 'ENOENT') return resolve({ ok: false, noWinget: true, error: 'Flatpak isn\'t on this computer: install OpenRGB from your distro (sudo apt install openrgb, or dnf) and switch this on again.' });
      if (err.killed) return resolve({ ok: false, error: 'The install took too long and was stopped.' });
      resolve({ ok: false, error: `flatpak couldn't install it (exit ${err.code}). Is Flathub added? flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo` });
    });
  });
}

/** Install OpenRGB with winget (Flathub on Linux). -> { ok } | { ok: false, error, noWinget? } */
function installOpenRgb({ execFile = childProcess.execFile, platform = process.platform } = {}) {
  if (platform === 'linux') return installOpenRgbLinux({ execFile });
  return new Promise(resolve => {
    execFile('winget', INSTALL_ARGS, { windowsHide: true, timeout: INSTALL_TIMEOUT_MS }, err => {
      if (err?.killed) return resolve({ ok: false, error: 'The install took too long and was stopped.' });
      resolve(installOutcome(err ? err.code : 0));
    });
  });
}

/**
 * Make sure OpenRGB's server is answering: probe, and if nothing's there but
 * OpenRGB is installed, start it and wait for the port to open.
 *   probe: () => Promise<{ ok }>
 *   -> { ok, started? } | { ok: false, missing: true } | { ok: false, error }
 */
async function ensureRunning({ probe, port = DEFAULT_PORT, find = findOpenRgb, launch = launchOpenRgb, isStarting = stillStarting, isRunning = openRgbRunning, wait = ms => new Promise(r => setTimeout(r, ms)), tries = 90, everyMs = 1000 }) {
  const first = await probe();
  if (first.ok) return first;
  const exe = find();
  if (!exe) return { ok: false, missing: true, error: 'OpenRGB isn\'t installed yet.' };
  // A copy is already up (ours still scanning, or anyone's): wait for it rather than start a rival.
  const running = isStarting() || await isRunning();
  if (!running && !launch(exe, port)) return { ok: false, error: "Couldn't start OpenRGB." };
  // It scans every controller before the server opens: seconds for USB, a minute or more over SMBus.
  for (let i = 0; i < tries; i++) {
    await wait(everyMs);
    const r = await probe();
    if (r.ok) return { ...r, started: true };
  }
  return { ok: false, error: 'OpenRGB is running (its icon is in the tray, under ^) but its SDK server hasn\'t answered. If it\'s still finding devices, give it a minute and test again; otherwise open it from the tray and turn on Settings → SDK Server.' };
}

module.exports = { FLATPAK, FLATPAK_ID, linuxCandidates, WINGET_ID, INSTALL_ARGS, candidates, findOpenRgb, launchArgs, launchOpenRgb, installOutcome, installOpenRgb, openRgbRunning, ensureRunning };
