// Push-to-talk's ear on Linux: whisper.cpp, on this computer.
//
// Linux has no speech recognizer of its own, the way Windows (System.Speech) and
// macOS (Apple's) do. whisper.cpp is the one distros package (Ubuntu and Debian:
// `apt install whisper.cpp`), and it runs offline: the audio never leaves the
// machine. It needs a model file once (ggml-base.en.bin, ~140 MB); findModel
// looks where whisper.cpp's own tools and Shellby OS put them.
//
// The Windows and Mac helpers are separate processes speaking lines on stdin
// and stdout (dictation.js). This is the same conversation, in process: it looks
// like a child to Dictation (stdin.write, stdout 'data', 'exit'), records with
// PipeWire's pw-record (or ALSA's arecord) while the key is held, and on "stop"
// hands the recording to whisper-cli and says what it heard.
'use strict';
const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path').posix; // Linux paths, also when the tests run on Windows

const WHISPER = 'whisper-cli';
/** @type {[string, (file: string) => string[]][]} */
const RECORDERS = [
  ['pw-record', f => ['--rate', '16000', '--channels', '1', '--format', 's16', f]],
  ['arecord', f => ['-q', '-f', 'S16_LE', '-r', '16000', '-c', '1', '-t', 'wav', f]],
];
// Best first: English-only models are faster and better at English; small beats base beats tiny.
const MODELS = ['ggml-small.en.bin', 'ggml-base.en.bin', 'ggml-small.bin', 'ggml-base.bin', 'ggml-tiny.en.bin', 'ggml-tiny.bin'];
const TRANSCRIBE_TIMEOUT_MS = 60 * 1000;
const RECORDER_STOP_MS = 2000;
const MIN_WAV_BYTES = 44 + 16000 * 2 * 0.2; // under ~0.2 s of audio: nothing was said
const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin';

/** A program on PATH, or null. Absolute PATH entries only. */
function onPath(name, env = process.env, exists = fs.existsSync) {
  for (const dir of String(env.PATH || '').split(':')) {
    if (!path.isAbsolute(dir)) continue;
    const p = path.join(dir, name);
    if (exists(p)) return p;
  }
  return null;
}

/** Where a model may be: an explicit one, then whisper.cpp's and Shellby OS's folders. */
function modelDirs(env = process.env, home = os.homedir()) {
  const data = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share');
  return [
    path.join(data, 'shellby', 'whisper'),
    path.join(data, 'whisper.cpp', 'models'),
    path.join(data, 'whisper.cpp'),
    path.join(home, '.cache', 'whisper.cpp'),
    '/usr/share/whisper.cpp/models',
    '/usr/local/share/whisper.cpp/models',
    '/usr/share/shellby/models',
  ];
}

/** The model to use, or null. SHELLBY_WHISPER_MODEL wins when it's a file. */
function findModel({ env = process.env, home = os.homedir(), exists = fs.existsSync } = {}) {
  const own = env.SHELLBY_WHISPER_MODEL;
  if (own && path.isAbsolute(own) && exists(own)) return own;
  for (const name of MODELS) for (const dir of modelDirs(env, home)) {
    const p = path.join(dir, name);
    if (exists(p)) return p;
  }
  return null;
}

/** What's missing, as the code dictation.js's friendlyError turns into words, or null. */
function missing({ env = process.env, home = os.homedir(), exists = fs.existsSync } = {}) {
  if (!onPath(WHISPER, env, exists)) return 'no-whisper';
  if (!RECORDERS.some(([r]) => onPath(r, env, exists))) return 'no-recorder';
  if (!findModel({ env, home, exists })) return 'no-model';
  return null;
}

/** whisper-cli's plain output -> the words, one line. Pure. */
function heardFrom(stdout) {
  return String(stdout || '')
    .split(/\r?\n/)
    // Its markers for no speech: [BLANK_AUDIO], (silence), [Music] and the like.
    .map(l => l.replace(/\[[^\]]*\]|\((?:silence|music|inaudible|blank[^)]*)\)/gi, '').trim())
    .filter(Boolean)
    .join(' ')
    .trim();
}

/**
 * The ear: an object Dictation treats as its helper process.
 * @param {{ env?: NodeJS.ProcessEnv, home?: string, spawnImpl?: typeof spawn, execImpl?: typeof execFile, wav?: string | null }} [opts]
 */
function createLinuxEar({ env = process.env, home = os.homedir(), spawnImpl = spawn, execImpl = execFile, wav = null } = {}) {
  const ear = /** @type {any} */ (new EventEmitter());
  const stdout = new EventEmitter();
  ear.stdout = Object.assign(stdout, { setEncoding() {} });
  ear.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
  /** @type {{ id: string, dir: string, file: string, rec: any, cancelled: boolean } | null} */
  let session = null;
  let alive = true;
  const say = (type, id, text) => { if (alive) stdout.emit('data', `${JSON.stringify({ type, id, text })}\n`); };
  const model = findModel({ env, home });
  const whisper = onPath(WHISPER, env);
  const recorder = RECORDERS.find(([r]) => onPath(r, env));

  function cleanup(s) { try { fs.rmSync(s.dir, { recursive: true, force: true }); } catch { /* gone */ } }

  function start(id) {
    if (session) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-ear-'));
    const file = path.join(dir, 'say.wav');
    /** @type {any} */
    let rec = null;
    if (!wav && recorder) {
      try { rec = spawnImpl(recorder[0], recorder[1](file), { stdio: 'ignore' }); } catch { rec = null; }
      rec?.on?.('error', () => { if (session?.id === id) { say('error', id, 'no-microphone'); finish(); } });
    } else if (wav) {
      fs.copyFileSync(wav, file);
    }
    session = { id, dir, file, rec, cancelled: false };
  }

  function stopRecorder(rec) {
    return new Promise(/** @param {(v?: void) => void} resolve */ resolve => {
      if (!rec || rec.exitCode != null) return resolve();
      const t = setTimeout(() => { try { rec.kill('SIGKILL'); } catch { /* gone */ } resolve(); }, RECORDER_STOP_MS);
      rec.once('exit', () => { clearTimeout(t); resolve(); });
      // SIGINT: pw-record and arecord both finish the file's header on it.
      try { rec.kill('SIGINT'); } catch { clearTimeout(t); resolve(); }
    });
  }

  async function finish() {
    const s = session;
    if (!s) return;
    await stopRecorder(s.rec);
    if (s.cancelled || session !== s) { cleanup(s); return; }
    let size = 0;
    try { size = fs.statSync(s.file).size; } catch { /* no recording */ }
    if (size < MIN_WAV_BYTES) { session = null; cleanup(s); say('done', s.id); return; }
    const lang = /\.en\.bin$/.test(String(model)) ? 'en' : 'auto';
    const threads = String(Math.max(1, Math.min(8, os.cpus().length - 1)));
    execImpl(/** @type {string} */ (whisper), ['-m', /** @type {string} */ (model), '-f', s.file, '-nt', '-np', '-l', lang, '-t', threads],
      { timeout: TRANSCRIBE_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (err, out) => {
        if (session === s) session = null;
        cleanup(s);
        if (s.cancelled) return;
        if (err) say('error', s.id, 'transcribe');
        else { const text = heardFrom(out); if (text) say('heard', s.id, text); }
        say('done', s.id);
      });
  }

  function cancel() {
    const s = session;
    if (!s) return;
    s.cancelled = true;
    session = null;
    stopRecorder(s.rec).then(() => cleanup(s));
  }

  function quit() {
    cancel();
    if (!alive) return;
    alive = false;
    setImmediate(() => ear.emit('exit', 0));
  }

  ear.stdin = {
    write(chunk) {
      for (const line of String(chunk).split('\n')) {
        const [cmd, arg] = line.trim().split(' ', 2);
        if (cmd === 'start' && arg) start(arg);
        else if (cmd === 'stop') finish();
        else if (cmd === 'cancel') cancel();
        else if (cmd === 'quit') quit();
      }
      return true;
    },
    on() {},
  };
  ear.kill = () => { quit(); return true; };

  // Ready, or why not: Dictation turns an id-less error into "unavailable" with its words.
  setImmediate(() => {
    const why = wav && whisper && model ? null : missing({ env, home });
    if (why) { say('error', null, why); alive = false; setImmediate(() => ear.emit('exit', 2)); return; }
    say('ready', null, /\.en\.bin$/.test(String(model)) ? 'en' : 'auto');
  });
  return ear;
}

module.exports = { createLinuxEar, findModel, missing, heardFrom, modelDirs, onPath, MODEL_URL, MODELS };
