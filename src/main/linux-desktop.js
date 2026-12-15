// Shellby's place on a Linux desktop: the launcher entry (menu, icon, shellby://
// links) and the autostart entry behind "Open at login".
//
// Electron's setLoginItemSettings does nothing on Linux, and an AppImage installs
// nothing: both entries are .desktop files Shellby writes itself, under the XDG
// folders, pointing at wherever the AppImage is now (rewritten when it moves).
// Each passes --ozone-platform=x11: Shellby is an X11 app (linux-display.js).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path').posix; // Linux paths, also when the tests run on Windows
const { execFile } = require('child_process');

const FILE = 'shellby.desktop';
const SWITCH = '--ozone-platform=x11';

/** The program a launcher should run: the AppImage itself when that's what this is. */
const programOf = (env = process.env, execPath = process.execPath) => env.APPIMAGE || execPath;

/**
 * One Exec= argument, quoted as the Desktop Entry spec asks: inside double quotes,
 * a backslash before " ` $ and \, and % doubled. Null for what no quoting makes
 * safe: a line break would start a new key. Pure.
 */
function execArg(arg) {
  const s = String(arg);
  if (/[\r\n\0]/.test(s)) return null;
  return `"${s.replace(/[\\"`$]/g, c => `\\${c}`).replace(/%/g, '%%')}"`;
}

/**
 * A .desktop file's text. `program` and `icon` are absolute paths. Null when the
 * program's path can't be written safely. Pure.
 */
function desktopEntry({ program, icon, autostart = false }) {
  const exec = execArg(program);
  if (!exec || !path.isAbsolute(String(program))) return null;
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Shellby',
    'Comment=Claude Code on your desktop, with a crab who does the work',
    `Exec=${exec} ${SWITCH} %U`,
    icon && !/[\r\n]/.test(icon) ? `Icon=${icon}` : 'Icon=shellby',
    'Terminal=false',
    'Categories=Development;',
    'StartupWMClass=Shellby',
    'MimeType=x-scheme-handler/shellby;',
  ];
  if (autostart) lines.push('X-GNOME-Autostart-enabled=true', 'NoDisplay=true');
  return `${lines.join('\n')}\n`;
}

/** The XDG folders: { config, data }. Pure. */
function xdgDirs(env = process.env, home = os.homedir()) {
  const abs = p => (p && path.isAbsolute(p) ? p : null);
  return {
    config: abs(env.XDG_CONFIG_HOME) || path.join(home, '.config'),
    data: abs(env.XDG_DATA_HOME) || path.join(home, '.local', 'share'),
  };
}

/** Write `text` to `file` unless it already says exactly that. -> whether it changed. */
function writeIfChanged(file, text, io = fs) {
  try { if (io.readFileSync(file, 'utf8') === text) return false; } catch { /* not there yet */ }
  io.mkdirSync(path.dirname(file), { recursive: true });
  io.writeFileSync(file, text, { mode: 0o644 });
  return true;
}

/**
 * "Open at login": an autostart entry, or none. -> whether it's now as asked.
 * @param {boolean} open
 * @param {{ env?: NodeJS.ProcessEnv, home?: string, execPath?: string, icon?: string | null, io?: typeof fs }} [opts]
 */
function setOpenAtLogin(open, { env = process.env, home = os.homedir(), execPath = process.execPath, icon = null, io = fs } = {}) {
  const file = path.join(xdgDirs(env, home).config, 'autostart', FILE);
  if (!open) {
    try { io.rmSync(file, { force: true }); return true; } catch { return false; }
  }
  const text = desktopEntry({ program: programOf(env, execPath), icon, autostart: true });
  if (!text) return false;
  try { writeIfChanged(file, text, io); return true; } catch { return false; }
}

/**
 * The launcher entry, with the icon beside it, so Shellby is in the desktop's
 * menu and shellby:// links open it. Only for an AppImage (a package brings its
 * own). -> 'written' | 'current' | 'skipped' | 'failed'
 * @param {{ env?: NodeJS.ProcessEnv, home?: string, execPath?: string, iconSource?: string, io?: typeof fs, run?: Function }} [opts]
 */
function installLauncher({ env = process.env, home = os.homedir(), execPath = process.execPath, iconSource, io = fs, run = execFile } = {}) {
  if (!env.APPIMAGE) return 'skipped';
  const { data } = xdgDirs(env, home);
  const icon = path.join(data, 'icons', 'hicolor', '512x512', 'apps', 'shellby.png');
  const text = desktopEntry({ program: programOf(env, execPath), icon });
  if (!text) return 'failed';
  try {
    if (iconSource) {
      try { io.mkdirSync(path.dirname(icon), { recursive: true }); io.copyFileSync(iconSource, icon); } catch { /* the entry still works without it */ }
    }
    const apps = path.join(data, 'applications');
    if (!writeIfChanged(path.join(apps, FILE), text, io)) return 'current';
    // Tell the desktop: shellby:// is ours now, and the menu has a new entry. Best effort.
    const quiet = () => {};
    run('xdg-mime', ['default', FILE, 'x-scheme-handler/shellby'], { timeout: 10000 }, quiet);
    run('update-desktop-database', [apps], { timeout: 10000 }, quiet);
    return 'written';
  } catch {
    return 'failed';
  }
}

module.exports = { execArg, desktopEntry, xdgDirs, setOpenAtLogin, installLauncher, programOf, FILE };
