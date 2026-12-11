// What starts at login on Linux: the XDG autostart entries, yours
// (~/.config/autostart) and everyone's (/etc/xdg/autostart and the rest of
// $XDG_CONFIG_DIRS). Same reader shape as startup.js's Windows one.
//
// Every entry can be switched, without an administrator: the XDG rule is that a
// file of yours with the same name wins, so switching one of everyone's off is
// a small file of yours saying Hidden=true, and switching it back is removing
// that file. One of your own is switched with its own Hidden key. Shellby never
// deletes an entry it didn't write, and never touches /etc.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_ITEMS = 60;
const COMMAND_MAX = 160;
const MAX_FILE_BYTES = 64 * 1024;
const REFRESH_MS = 10 * 60 * 1000;
// Our override for one of everyone's entries: written only by set(), so only it is removed there.
const OVERRIDE_MARK = 'X-Shellby-Switched-Off=true';
const FILE_NAME = /^[\w.@+-]{1,200}\.desktop$/;

// One line each, as the Windows list: these go into a Claude prompt.
const line = (s, max) => require('./startup').promptLine(s, max);

/** A .desktop file's [Desktop Entry] keys (unlocalized). Pure. */
function parseDesktop(text) {
  const keys = {};
  let inEntry = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    if (l.startsWith('[')) { inEntry = l === '[Desktop Entry]'; continue; }
    if (!inEntry) continue;
    const m = /^([A-Za-z0-9-]+)\s*=\s*(.*)$/.exec(l);
    if (m && !(m[1] in keys)) keys[m[1]] = m[2];
  }
  return keys;
}

const isTrue = v => /^true$/i.test(String(v || '').trim());
const isOff = k => isTrue(k.Hidden) || /^false$/i.test(String(k['X-GNOME-Autostart-enabled'] || '').trim());

/** Does this entry apply on this desktop ($XDG_CURRENT_DESKTOP)? Pure. */
function appliesHere(keys, desktop) {
  const here = String(desktop || '').split(':').filter(Boolean).map(d => d.toLowerCase());
  const list = v => String(v || '').split(';').filter(Boolean).map(d => d.toLowerCase());
  if (keys.OnlyShowIn && !list(keys.OnlyShowIn).some(d => here.includes(d))) return false;
  if (keys.NotShowIn && list(keys.NotShowIn).some(d => here.includes(d))) return false;
  return true;
}

function dirs(env = process.env, home = os.homedir()) {
  const user = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart');
  const system = (env.XDG_CONFIG_DIRS || '/etc/xdg').split(':').filter(d => path.isAbsolute(d)).map(d => path.join(d, 'autostart'));
  return { user, system };
}

function readDir(dir) {
  const out = new Map();
  /** @type {string[]} */
  let names;
  try { names = fs.readdirSync(dir).filter(n => FILE_NAME.test(n)); } catch { return out; }
  for (const n of names) {
    try {
      const file = path.join(dir, n);
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > MAX_FILE_BYTES) continue;
      const text = fs.readFileSync(file, 'utf8');
      out.set(n, { file, text, keys: parseDesktop(text) });
    } catch { /* unreadable: left out */ }
  }
  return out;
}

/**
 * The list, as the Windows reader returns it: [{ name, command, location, off, switch }].
 * switch is { key: 'autostart', name: 'x.desktop' }.
 */
function list({ env = process.env, home = os.homedir() } = {}) {
  const { user, system } = dirs(env, home);
  const mine = readDir(user);
  // The first of everyone's dirs that has a name wins, as XDG says.
  const theirs = new Map();
  for (const d of system) for (const [n, e] of readDir(d)) if (!theirs.has(n)) theirs.set(n, e);
  const out = [];
  for (const n of new Set([...theirs.keys(), ...mine.keys()])) {
    const own = mine.get(n);
    const base = theirs.get(n);
    // An override of ours carries no Name or Exec: those come from everyone's entry.
    const keys = { ...(base?.keys || {}), ...(own?.keys || {}) };
    if (keys.Type && keys.Type !== 'Application') continue;
    if (!appliesHere(keys, env.XDG_CURRENT_DESKTOP)) continue;
    const name = line(keys.Name || n.replace(/\.desktop$/, ''), 80);
    out.push({
      name,
      command: line(keys.Exec, COMMAND_MAX),
      location: base ? 'everyone' : 'you',
      off: isOff(keys),
      switch: { key: 'autostart', name: n },
    });
  }
  return out.sort((a, b) => Number(a.off) - Number(b.off) || a.name.localeCompare(b.name)).slice(0, MAX_ITEMS);
}

/** Switch one entry off (or back on) for you. -> { ok, error? } */
function set(sw, off, { env = process.env, home = os.homedir() } = {}) {
  if (sw?.key !== 'autostart' || !FILE_NAME.test(String(sw?.name || ''))) return { ok: false, error: "Shellby can't switch that one." };
  const { user, system } = dirs(env, home);
  const file = path.join(user, sw.name);
  const hasSystem = system.some(d => fs.existsSync(path.join(d, sw.name)));
  /** @type {string | null} */
  let text = null;
  try { const st = fs.lstatSync(file); if (!st.isFile()) return { ok: false, error: "That entry isn't a plain file." }; text = fs.readFileSync(file, 'utf8'); } catch { /* none of yours */ }
  try {
    if (text == null) {
      if (!hasSystem) return { ok: false, error: 'That entry is gone. Refresh and try again.' };
      if (!off) return { ok: true };
      fs.mkdirSync(user, { recursive: true });
      fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nHidden=true\n${OVERRIDE_MARK}\n`, { mode: 0o644, flag: 'wx' });
      return { ok: true };
    }
    // Ours, overriding everyone's: switching back on is removing it.
    if (!off && hasSystem && text.includes(OVERRIDE_MARK)) { fs.rmSync(file, { force: true }); return { ok: true }; }
    fs.writeFileSync(file, withHidden(text, off), { mode: 0o644 });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Couldn't change it: ${e.code || e.message}` };
  }
}

/** The file with Hidden set (and GNOME's own switch matching), everything else as it was. Pure. */
function withHidden(text, off) {
  const lines = String(text).split(/\r?\n/);
  let start = lines.findIndex(l => l.trim() === '[Desktop Entry]');
  if (start < 0) { lines.unshift('[Desktop Entry]'); start = 0; }
  let end = lines.findIndex((l, i) => i > start && l.trim().startsWith('['));
  if (end < 0) end = lines.length;
  const body = lines.slice(start + 1, end).filter(l => !/^\s*(Hidden|X-GNOME-Autostart-enabled)\s*=/.test(l));
  // Drop trailing blank lines so the new key sits with the rest.
  while (body.length && !body[body.length - 1].trim()) body.pop();
  body.push(`Hidden=${off ? 'true' : 'false'}`);
  if (!off) body.push('X-GNOME-Autostart-enabled=true');
  const tail = lines.slice(end);
  return [...lines.slice(0, start + 1), ...body, ...(tail.length ? ['', ...tail] : [''])].join('\n');
}

/** The reader startup.js's createStartupReader returns, for Linux. */
function createLinuxStartupReader({ now = () => Date.now(), env = process.env, home = os.homedir() } = {}) {
  /** @type {ReturnType<typeof list> | null} */
  let cached = null;
  let at = 0;
  return {
    async read({ force = false } = {}) {
      if (!force && cached && now() - at < REFRESH_MS) return cached;
      cached = list({ env, home });
      at = now();
      return cached;
    },
    async set(sw, off) {
      at = 0;
      return set(sw, off, { env, home });
    },
  };
}

module.exports = { parseDesktop, appliesHere, list, set, withHidden, createLinuxStartupReader, OVERRIDE_MARK };
