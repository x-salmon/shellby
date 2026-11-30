// The screen locking and the session ending, on Linux.
//
// Electron's powerMonitor says lock-screen and unlock-screen on Windows and
// macOS only, and a window hears query-session-end only on Windows. On Linux
// both come from logind, on the system bus. This listens there (gdbus monitor,
// which ships with GLib on every desktop that has a bus) and says them the
// Electron way: lock-screen and unlock-screen on powerMonitor, so everything
// already listening hears them, and onShutdown when the machine is going down
// (logind's PrepareForShutdown), so a logout isn't taken for a crash.
'use strict';

const { spawn } = require('child_process');
const readline = require('readline');

const LOGIND = 'org.freedesktop.login1';

/** logind's object path for a session id (bus label escaping: "2" -> "_32"). Pure. */
function sessionPath(id) {
  if (!id) return null;
  const label = String(id).replace(/[^A-Za-z0-9]|^[0-9]/g, c => `_${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return `/org/freedesktop/login1/session/${label}`;
}

/**
 * One line of `gdbus monitor` -> 'lock' | 'unlock' | 'shutdown' | null. Locks
 * count only for `path` (this session): a lock asked for (Session.Lock) or a
 * locker saying it locked (LockedHint, which is what GNOME's own lock sets). Pure.
 */
function parseLine(line, path) {
  const s = String(line || '');
  if (/\.Manager\.PrepareForShutdown \(true,?\)/.test(s)) return 'shutdown';
  if (!path || !s.startsWith(`${path}:`)) return null;
  if (/\.Session\.Lock \(\)/.test(s)) return 'lock';
  if (/\.Session\.Unlock \(\)/.test(s)) return 'unlock';
  const hint = /'LockedHint': <(true|false)>/.exec(s);
  if (hint) return hint[1] === 'true' ? 'lock' : 'unlock';
  return null;
}

/**
 * Start listening. -> stop(). Does nothing off Linux, and gives up quietly where
 * there's no gdbus or no system bus (lock and unlock then go unheard, as before).
 * @param {{ powerMonitor: { emit: (event: string) => any }, onShutdown?: () => void, log?: { info: (...a: any[]) => void } | null,
 *   env?: NodeJS.ProcessEnv, platform?: string, spawnImpl?: Function }} opts
 */
function watchSession({ powerMonitor, onShutdown = () => {}, log = null, env = process.env, platform = process.platform, spawnImpl = spawn }) {
  if (platform !== 'linux') return () => {};
  const path = sessionPath(env.XDG_SESSION_ID);
  let child;
  try {
    child = spawnImpl('gdbus', ['monitor', '--system', '--dest', LOGIND], { stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    log?.info('session events unavailable', e.message);
    return () => {};
  }
  child.on('error', e => log?.info('session events unavailable', e.message));
  let locked = false;
  readline.createInterface({ input: child.stdout }).on('line', line => {
    const what = parseLine(line, path);
    if (what === 'shutdown') onShutdown();
    // Said once per change: a lock is often both the signal and the hint.
    if (what === 'lock' && !locked) { locked = true; powerMonitor.emit('lock-screen'); }
    if (what === 'unlock' && locked) { locked = false; powerMonitor.emit('unlock-screen'); }
  });
  return () => { try { child.kill(); } catch { /* already gone */ } };
}

module.exports = { watchSession, parseLine, sessionPath };
