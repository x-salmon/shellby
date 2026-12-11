// Which OS Shellby is running on, asked one way everywhere.
//
// Code that differs by OS says which of the three it means. "Not Windows" is not
// "a Mac" (Linux is neither), so a two-way branch whose else is Windows or macOS
// code is a bug on the third: use IS_WIN / IS_MAC / IS_LINUX, or pick from an
// object keyed by platform with an explicit fallback.
const fs = require('fs');
const os = require('os');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const IS_LINUX = process.platform === 'linux';

/** PRETTY_NAME (or NAME) from an os-release file's text, or null. Pure. */
function parseOsRelease(text) {
  const fields = {};
  for (const line of String(text || '').split('\n')) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m) fields[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return fields.PRETTY_NAME || fields.NAME || null;
}

let distro;
/** This Linux's distribution name ("Ubuntu 26.04 LTS"), or null. Read once. */
function linuxDistro(read = p => fs.readFileSync(p, 'utf8')) {
  if (distro !== undefined) return distro;
  distro = null;
  for (const file of ['/etc/os-release', '/usr/lib/os-release']) {
    try { distro = parseOsRelease(read(file)); } catch { continue; }
    if (distro) break;
  }
  return distro;
}

/**
 * The OS as a person would name it, for reports and logs: "Windows 10.0.26100",
 * "macOS 25.1.0" (the Darwin release), "Ubuntu 26.04 LTS (Linux 7.0.0)".
 */
function osName({ platform = process.platform, release = os.release(), distroName = null } = {}) {
  if (platform === 'win32') return `Windows ${release}`;
  if (platform === 'darwin') return `macOS (Darwin ${release})`;
  if (platform === 'linux') {
    const name = distroName ?? linuxDistro();
    return name ? `${name} (Linux ${release})` : `Linux ${release}`;
  }
  return `${platform} ${release}`;
}

/**
 * Text main shows (the tray menu, its notices) in this OS's words: "Lock the PC"
 * is "Lock the Mac" or "Lock the computer". The panel's own word tables, so the
 * two never disagree (renderer/shared/mac-ui.js). Windows' text as it is.
 */
function say(text, platform = process.platform) {
  const os = platform === 'darwin' ? 'mac' : platform === 'linux' ? 'linux' : 'win';
  return require('../renderer/shared/mac-ui').osWords(text, os);
}

/** A menu template with every label in this OS's words. A new template. */
function sayMenu(items, platform = process.platform) {
  return items.map(it => ({
    ...it,
    ...(typeof it.label === 'string' ? { label: say(it.label, platform) } : {}),
    ...(Array.isArray(it.submenu) ? { submenu: sayMenu(it.submenu, platform) } : {}),
  }));
}

/**
 * The temp folder Shellby shares with Claude Code's status line and the plugin's
 * hooks: the same one their shell finds with ${TEMP:-${TMPDIR:-${XDG_RUNTIME_DIR:-/tmp/shellby-$UID}}}.
 * Windows and a Mac have one per user already. Linux's /tmp is everyone's, where
 * a name of Shellby's could be taken first by someone else (a planted link, a
 * folder of theirs), so it's the session's own runtime folder there, which
 * every process of yours inherits and only you can reach.
 */
function sharedTmp(env = process.env, platform = process.platform, fsm = fs) {
  if (platform !== 'linux') return os.tmpdir();
  const abs = p => (p && p.startsWith('/') ? p : null);
  const set = abs(env.TMPDIR) || abs(env.XDG_RUNTIME_DIR);
  if (set) return set;
  // No session folder (no logind: a container, a bare SSH): a folder of yours in
  // /tmp, the one the shell names /tmp/shellby-$UID. Made private and checked;
  // when someone else got there first, a fresh private folder instead, which the
  // status line and hooks then don't find, rather than one another user controls.
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  const dir = `/tmp/shellby-${uid}`;
  try {
    try { fsm.mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const st = fsm.lstatSync(dir);
    if (st.isDirectory() && !st.isSymbolicLink() && st.uid === uid && (st.mode & 0o077) === 0) return dir;
  } catch { /* fall through */ }
  return fsm.mkdtempSync(require('path').join(os.tmpdir(), 'shellby-'));
}

/** Where Claude Code reads an organisation's managed settings on each OS (they override yours). */
function managedSettingsPath(platform = process.platform, env = process.env) {
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
  if (platform === 'linux') return '/etc/claude-code/managed-settings.json';
  return require('path').win32.join(env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'managed-settings.json');
}

module.exports = { IS_WIN, IS_MAC, IS_LINUX, parseOsRelease, linuxDistro, osName, say, sayMenu, sharedTmp, managedSettingsPath };
