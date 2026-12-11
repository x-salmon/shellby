// Where Shellby's secrets go on Linux: the desktop's keyring.
//
// Electron's safeStorage picks a keyring by the desktop's name: GNOME, Xfce and a
// few others get libsecret, KDE gets KWallet, and every other desktop (Cinnamon,
// MATE, LXQt, i3, Sway, Hyprland…) gets "basic_text", which can't encrypt, so
// Shellby could keep no token or key there at all, even with a keyring running.
//
// So on such a desktop, when a Secret Service keyring is already on the session
// bus (gnome-keyring, KeePassXC, KWallet 5.97+), Shellby asks for libsecret by
// name. Only when one is already there: libsecret with no keyring to answer
// waits on the bus, and Shellby would hang starting. A --password-store chosen on
// the command line is always respected.
'use strict';
const { execFileSync } = require('child_process');

// The desktops Chromium already gives a real keyring (os_crypt's own list).
const KNOWN = /^(gnome|unity|pantheon|xfce|deepin|ukui|kde)/i;
const BUS_TIMEOUT_MS = 1500;

/**
 * Should libsecret be asked for by name? Pure.
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, argv?: string[], keyringOnBus?: () => boolean }} ctx
 */
function wantsLibsecret({ platform = process.platform, env = process.env, argv = process.argv, keyringOnBus = () => false }) {
  if (platform !== 'linux') return false;
  if (argv.some(a => a === '--password-store' || a.startsWith('--password-store='))) return false;
  const desktops = String(env.XDG_CURRENT_DESKTOP || '').split(':').filter(Boolean);
  if (desktops.some(d => KNOWN.test(d))) return false;
  if (!env.DBUS_SESSION_BUS_ADDRESS) return false;
  return keyringOnBus();
}

/** Is a Secret Service keyring running on the session bus right now? Never starts one. */
function keyringOnBus() {
  try {
    const out = execFileSync('gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus',
      '--method', 'org.freedesktop.DBus.NameHasOwner', 'org.freedesktop.secrets'], { timeout: BUS_TIMEOUT_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return /\(true,?\)/.test(out);
  } catch {
    return false;
  }
}

/** Before app ready: ask for libsecret where it's needed. -> whether it did. */
function chooseKeyring(app, ctx = {}) {
  if (!wantsLibsecret({ keyringOnBus, ...ctx })) return false;
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
  return true;
}

module.exports = { chooseKeyring, wantsLibsecret, keyringOnBus };
