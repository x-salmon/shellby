// "Open in VS Code": one file of a turn's diff in VS Code's own diff view.
//
// The renderer names a file of a change main reported (main.js changeRef), and
// nothing else: both sides are read out of git here, into a temp folder of
// Shellby's own with names made safe, and VS Code is started with fixed
// arguments. When the file in the project is still exactly as the turn left
// it, the right side is that real file, so an edit made in the diff lands in
// the project.
//
// code.cmd is a batch file, so cmd.exe runs it (a .cmd can't be started on its
// own), and every path on that line is one Shellby made or checked for
// characters cmd would read as anything but a path. The pickers are pure;
// open() never throws.
//
// On a Mac the launcher is a shell script inside the app (Contents/Resources/
// app/bin/code), and on Linux one the package put on PATH (or in /snap/bin, or a
// flatpak export). Either way it's started directly with its arguments as a list:
// no shell reads them.
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CMD } = require('./system32');
const { checkRef } = require('./changes');

// Off Windows the launcher is started directly, with no shell in between.
const DIRECT = process.platform !== 'win32';
const TEMP_NAME = 'shellby-vsdiff';
const NOT_FOUND = {
  darwin: "Shellby couldn't find VS Code on this Mac. Put it in your Applications folder, then try again.",
  linux: "Shellby couldn't find VS Code on this computer. Install it so `code` is on your PATH, then try again.",
}[process.platform] || "Shellby couldn't find VS Code on this PC. Install it (or tick \"Add to PATH\" when you do), then try again.";
const MAX_BLOB = 50 * 1024 * 1024;
const MAX_TEMP_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_NAME = 80;
// Characters that mean something to cmd.exe even inside quotes (or that a
// Windows path can't hold anyway): such a path is never put on a command line.
const UNSAFE_PATH_RE = /["%!^\r\n\0]/;

// The Mac apps, where Applications keeps them, and their launchers inside.
const MAC_APPS = [
  ['Visual Studio Code.app', 'code'], ['Visual Studio Code - Insiders.app', 'code-insiders'], ['Cursor.app', 'cursor'],
];

// On Linux: the launchers' names, and where packages put them when PATH (a
// launch from the desktop's menu has a short one) doesn't say.
const LINUX_BINS = ['code', 'code-insiders', 'cursor', 'codium'];
const linuxInstalls = home => [
  '/usr/share/code/bin/code', '/snap/bin/code', '/snap/bin/code-insiders',
  '/var/lib/flatpak/exports/bin/com.visualstudio.code',
  home && path.posix.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'com.visualstudio.code'),
  '/var/lib/flatpak/exports/bin/com.vscodium.codium',
].filter(Boolean);

/** Each absolute PATH folder that exists, joined with each name. Pure but for dirExists. */
function posixOnPath(env, names, dirExists) {
  const dirs = String(env.PATH || '').split(':').filter(d => d.startsWith('/') && dirExists(d));
  return dirs.flatMap(dir => names.map(n => path.posix.join(dir, n)));
}

// Windows and macOS disks ignore case by default; Linux ones don't, so there two
// folders that differ only in case are two folders.
const foldCase = p => (process.platform === 'linux' ? p : p.toLowerCase());

const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/**
 * Where VS Code (or Insiders, or Cursor) keeps its command-line launcher, in
 * the order to try: the usual install folders first, then PATH, whose entries
 * count only when they're absolute folders that exist. Pure but for dirExists.
 */
function editorCandidates(env = process.env, dirExists = isDir, platform = process.platform) {
  const out = [];
  if (platform === 'darwin') {
    const home = env.HOME || '';
    for (const base of ['/Applications', home && path.posix.join(home, 'Applications')].filter(Boolean)) {
      for (const [app, bin] of MAC_APPS) out.push(path.posix.join(base, app, 'Contents', 'Resources', 'app', 'bin', bin));
    }
    out.push(...posixOnPath(env, MAC_APPS.map(([, bin]) => bin), dirExists));
    return [...new Set(out)];
  }
  if (platform === 'linux') {
    // PATH first here: it's where a package puts the launcher it means you to use.
    return [...new Set([...posixOnPath(env, LINUX_BINS, dirExists), ...linuxInstalls(env.HOME || '')])];
  }
  const add = p => { if (p && path.isAbsolute(p) && !out.some(o => o.toLowerCase() === p.toLowerCase())) out.push(p); };
  const local = env.LOCALAPPDATA;
  const pf = [env.ProgramFiles, env['ProgramFiles(x86)']].filter(p => typeof p === 'string');
  if (local) add(path.join(local, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd'));
  for (const p of pf) add(path.join(p, 'Microsoft VS Code', 'bin', 'code.cmd'));
  if (local) add(path.join(local, 'Programs', 'Microsoft VS Code Insiders', 'bin', 'code-insiders.cmd'));
  for (const p of pf) add(path.join(p, 'Microsoft VS Code Insiders', 'bin', 'code-insiders.cmd'));
  if (local) add(path.join(local, 'Programs', 'cursor', 'resources', 'app', 'bin', 'cursor.cmd'));
  const names = ['code.cmd', 'code-insiders.cmd', 'cursor.cmd'];
  for (const dir of String(env.PATH || env.Path || '').split(';').map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean)) {
    // A relative PATH entry means "wherever we happen to be"; a missing one, nothing.
    if (!path.isAbsolute(dir) || !dirExists(dir)) continue;
    for (const n of names) add(path.join(dir, n));
  }
  return out;
}

/** The first launcher that exists and can go on a command line, or null. */
function findEditor(env = process.env, exists = isFile, dirExists = isDir, platform = process.platform) {
  return editorCandidates(env, dirExists, platform).find(p => !UNSAFE_PATH_RE.test(p) && exists(p)) || null;
}

/**
 * The project's own file, only when it's a plain file (not a link) that really
 * sits inside the project, and still holds exactly `after`. -> its path | null.
 */
function liveFile(root, file, after) {
  try {
    const real = path.resolve(root, file);
    if (UNSAFE_PATH_RE.test(real)) return null;
    const st = fs.lstatSync(real);
    if (!st.isFile() || st.isSymbolicLink() || st.size !== after.length) return null;
    const top = foldCase(fs.realpathSync.native(root)) + path.sep;
    if (!foldCase(fs.realpathSync.native(real)).startsWith(top)) return null;
    return fs.readFileSync(real).equals(after) ? real : null;
  } catch { return null; }
}

/** A file's name, made safe for a temp file: letters, digits, dot, dash, underscore. Pure. */
function safeName(file) {
  const base = String(file || '').split(/[\\/]/).pop() || '';
  const clean = base.replace(/[^\w.-]/g, '_').replace(/^\.+/, '').replace(/\.{2,}/g, '.').slice(-MAX_NAME);
  return clean && !/^[_.-]*$/.test(clean) ? clean : 'file';
}

/** cmd's command line for `code --diff a b`. Every path is ours and already checked. Pure. */
function diffCommandLine(editor, left, right) {
  for (const p of [editor, left, right]) {
    if (typeof p !== 'string' || !path.isAbsolute(p) || UNSAFE_PATH_RE.test(p)) return null;
  }
  return `""${editor}" --diff "${left}" "${right}""`;
}

/** cmd's command line for `code <folder>`. The folder is one main checked. Pure. */
function folderCommandLine(editor, dir) {
  for (const p of [editor, dir]) {
    if (typeof p !== 'string' || !path.isAbsolute(p) || UNSAFE_PATH_RE.test(p)) return null;
  }
  return `""${editor}" "${dir}""`;
}

/**
 * Open a folder in the editor (a mod's, from the Toolbox): the caller names
 * only a folder it found itself. -> { ok: true } | { ok: false, error, notFound? }
 */
function openFolder(dir, { env = process.env, spawnImpl = spawn, editor = undefined } = {}) {
  if (!isDir(dir)) return { ok: false, error: "That folder isn't there any more." };
  const code = editor === undefined ? findEditor(env) : editor;
  if (!code) return { ok: false, notFound: true, error: NOT_FOUND };
  const line = folderCommandLine(code, dir);
  if (!line) return { ok: false, error: 'That path has characters Shellby won\'t hand to the command line.' };
  try {
    const child = DIRECT
      ? spawnImpl(code, [dir], { cwd: dir, detached: true, stdio: 'ignore', env: { ...env, ELECTRON_RUN_AS_NODE: undefined } })
      : spawnImpl(CMD, ['/d', '/s', '/c', line], {
        cwd: dir, windowsHide: true, windowsVerbatimArguments: true, detached: true, stdio: 'ignore',
        env: { ...env, NoDefaultCurrentDirectoryInExePath: '1', ELECTRON_RUN_AS_NODE: undefined },
      });
    child.on?.('error', () => {});
    child.unref?.();
  } catch (e) {
    return { ok: false, error: `Couldn't start VS Code: ${e.message}` };
  }
  return { ok: true };
}

/** cmd's command line for `code <folder> -g <file>:<line>`. Both paths are ones main checked. Pure. */
function fileCommandLine(editor, dir, file, line) {
  for (const p of [editor, dir, file]) {
    if (typeof p !== 'string' || !path.isAbsolute(p) || UNSAFE_PATH_RE.test(p)) return null;
  }
  if (!Number.isInteger(line) || line < 1) return null;
  return `""${editor}" "${dir}" -g "${file}:${line}""`;
}

/**
 * Open a file at a line, in its project's window (a loose end on Next up):
 * the caller found the file inside the project itself. -> like openFolder's.
 */
function openFileAt(dir, file, line, { env = process.env, spawnImpl = spawn, editor = undefined } = {}) {
  if (!isDir(dir) || !isFile(file)) return { ok: false, error: "That file isn't there any more." };
  const code = editor === undefined ? findEditor(env) : editor;
  if (!code) return { ok: false, notFound: true, error: NOT_FOUND };
  const cmd = fileCommandLine(code, dir, file, line);
  if (!cmd) return { ok: false, error: 'That path has characters Shellby won\'t hand to the command line.' };
  try {
    const child = DIRECT
      ? spawnImpl(code, [dir, '-g', `${file}:${line}`], { cwd: dir, detached: true, stdio: 'ignore', env: { ...env, ELECTRON_RUN_AS_NODE: undefined } })
      : spawnImpl(CMD, ['/d', '/s', '/c', cmd], {
        cwd: dir, windowsHide: true, windowsVerbatimArguments: true, detached: true, stdio: 'ignore',
        env: { ...env, NoDefaultCurrentDirectoryInExePath: '1', ELECTRON_RUN_AS_NODE: undefined },
      });
    child.on?.('error', () => {});
    child.unref?.();
  } catch (e) {
    return { ok: false, error: `Couldn't start VS Code: ${e.message}` };
  }
  return { ok: true };
}

/** Temp folders from earlier runs that are past a day old. entries: [{ name, mtimeMs }]. Pure. */
function staleTemp(entries, now = Date.now(), maxAgeMs = MAX_TEMP_AGE_MS) {
  return (entries || []).filter(e => e && /^[0-9a-f]{12}$/.test(e.name) && now - e.mtimeMs > maxAgeMs).map(e => e.name);
}

function tidyTemp(base, now = Date.now()) {
  try {
    const entries = fs.readdirSync(base).map(name => ({ name, mtimeMs: fs.statSync(path.join(base, name)).mtimeMs }));
    for (const name of staleTemp(entries, now)) fs.rmSync(path.join(base, name), { recursive: true, force: true });
  } catch { /* nothing there yet */ }
}

/** One file as it was in a snapshot tree, as bytes; an empty buffer when it isn't there. */
function blobAt(root, tree, file) {
  return new Promise(resolve => {
    execFile('git', ['-C', root, 'cat-file', 'blob', `${tree}:${file.replace(/\\/g, '/')}`], {
      windowsHide: true, timeout: 20000, maxBuffer: MAX_BLOB, encoding: 'buffer',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    }, (err, stdout) => resolve(err ? null : stdout));
  });
}

/**
 * Open one file of a change in the editor's diff.
 *   ref: { root, before, after, file, status } from changeRef (status: A, M, D…)
 * -> { ok: true, live } | { ok: false, error, notFound? }
 */
async function open(ref, { env = process.env, spawnImpl = spawn, tmp = require('./platform').sharedTmp(env), editor = undefined } = {}) {
  const bad = checkRef(ref);
  if (bad || !ref.file) return { ok: false, error: bad || 'Not a file in this change.' };
  const code = editor === undefined ? findEditor(env) : editor;
  if (!code) return { ok: false, notFound: true, error: NOT_FOUND };
  const base = path.join(tmp, TEMP_NAME);
  tidyTemp(base);
  const [before, after] = await Promise.all([
    ref.status === 'A' ? Buffer.alloc(0) : blobAt(ref.root, ref.before, ref.file),
    ref.status === 'D' ? Buffer.alloc(0) : blobAt(ref.root, ref.after, ref.file),
  ]);
  if (!before || !after) return { ok: false, error: 'Those changes have been tidied away by git since.' };
  const dir = path.join(base, crypto.randomBytes(6).toString('hex'));
  const name = safeName(ref.file);
  const left = path.join(dir, `before-${name}`);
  let right = path.join(dir, `after-${name}`);
  // The file in the project, if it's still what the turn left: edits land in the real thing.
  const real = ref.status === 'D' ? null : liveFile(ref.root, ref.file, after);
  const live = !!real;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(left, before);
    if (real) right = real; else fs.writeFileSync(right, after);
  } catch (e) {
    return { ok: false, error: `Couldn't write the two sides: ${e.message}` };
  }
  const line = diffCommandLine(code, left, right);
  if (!line) return { ok: false, error: 'That path has characters Shellby won\'t hand to the command line.' };
  try {
    const child = DIRECT
      ? spawnImpl(code, ['--diff', left, right], { cwd: dir, detached: true, stdio: 'ignore', env: { ...env, ELECTRON_RUN_AS_NODE: undefined } })
      : spawnImpl(CMD, ['/d', '/s', '/c', line], {
        cwd: dir, windowsHide: true, windowsVerbatimArguments: true, detached: true, stdio: 'ignore',
        env: { ...env, NoDefaultCurrentDirectoryInExePath: '1', ELECTRON_RUN_AS_NODE: undefined },
      });
    child.on?.('error', () => {});
    child.unref?.();
  } catch (e) {
    return { ok: false, error: `Couldn't start VS Code: ${e.message}` };
  }
  return { ok: true, live };
}

module.exports = { editorCandidates, findEditor, liveFile, safeName, diffCommandLine, folderCommandLine, fileCommandLine, staleTemp, open, openFolder, openFileAt, UNSAFE_PATH_RE, TEMP_NAME };
