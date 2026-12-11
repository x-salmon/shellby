// What's playing on Linux: MPRIS, the D-Bus interface every Linux player
// speaks (Spotify, Firefox, Chrome, VLC, Rhythmbox, mpv with its plugin). The
// panel's media controls and GNOME's own media widget read the same thing.
//
// Asked through gdbus (GLib's, on every desktop with a session bus) every few
// seconds: list the org.mpris.MediaPlayer2.* names, read each one's Player
// properties, and say the one that's playing (or else the first paused one) as
// the same JSON line media.js's Windows watcher prints.
'use strict';
const { execFile } = require('child_process');

const MPRIS = 'org.mpris.MediaPlayer2.';
const CALL_TIMEOUT_MS = 2000;
const MAX_PLAYERS = 8;
// media.js's STATUS numbers (Windows' own).
const STATUS = { Playing: 4, Paused: 5, Stopped: 3 };

/** A GVariant string literal's text: 'single' or "double" quoted, with escapes. Pure. */
function unquote(q) {
  const body = q.slice(1, -1);
  return body.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (_, e) =>
    e[0] === 'u' || e[0] === 'x' ? String.fromCharCode(parseInt(e.slice(1), 16)) : e === 'n' ? ' ' : e === 't' ? ' ' : e);
}
const STR = `('(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*")`;

/** gdbus's GetAll answer for org.mpris.MediaPlayer2.Player -> { status, title, artist }. Pure. */
function parsePlayer(text) {
  const s = String(text || '');
  const status = (/'PlaybackStatus': <'(\w+)'>/.exec(s) || [])[1] || '';
  const title = new RegExp(`'xesam:title': <${STR}>`).exec(s);
  const artist = new RegExp(`'xesam:artist': <\\[${STR}`).exec(s);
  return { status, title: title ? unquote(title[1]) : '', artist: artist ? unquote(artist[1]) : '' };
}

/** ListNames' answer -> the MPRIS players' bus names. Pure. */
function parseNames(text) {
  return [...String(text || '').matchAll(/'(org\.mpris\.MediaPlayer2\.[\w.-]+)'/g)].map(m => m[1]).slice(0, MAX_PLAYERS);
}

/** The players' answers -> the line media.js parses ("null" for none). Pure. */
function lineFor(players) {
  const named = players.filter(p => p.title || p.artist);
  const pick = named.find(p => p.status === 'Playing') || named.find(p => p.status === 'Paused');
  if (!pick) return 'null';
  // "org.mpris.MediaPlayer2.firefox.instance_1_42" -> "firefox"
  const app = pick.name.slice(MPRIS.length).split('.')[0];
  return JSON.stringify({ title: pick.title, artist: pick.artist, app, status: STATUS[pick.status] ?? 0 });
}

function gdbus(args, execImpl) {
  return new Promise(resolve => {
    execImpl('gdbus', ['call', '--session', ...args], { timeout: CALL_TIMEOUT_MS, maxBuffer: 256 * 1024 }, (err, out) => resolve(err ? null : String(out)));
  });
}

/** One look: the line to say, or null when the session bus can't be asked at all. */
async function look(execImpl = execFile) {
  const names = await gdbus(['--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.ListNames'], execImpl);
  if (names == null) return null;
  const players = await Promise.all(parseNames(names).map(async name => {
    const out = await gdbus(['--dest', name, '--object-path', '/org/mpris/MediaPlayer2', '--method', 'org.freedesktop.DBus.Properties.GetAll', 'org.mpris.MediaPlayer2.Player'], execImpl);
    return { name, ...parsePlayer(out) };
  }));
  return lineFor(players);
}

module.exports = { look, parsePlayer, parseNames, lineFor, unquote };
