// Finds the Claude Code CLI and reports install/auth state for onboarding.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { killTree } = require('../proc-tree');
const processJob = require('../process-job');

// Env vars that would route the CLI to API-key billing or another provider.
// Claude Code gets them as set: how it signs in is the user's call, not ours.
// Only the "Always use my Claude plan" setting (planOnly) leaves them out.
const BILLING_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];

let planOnly = false;
function setPlanOnly(on) { planOnly = !!on; }

// "Ask for uncompressed replies": for a proxy that cuts compressed replies off
// partway (trouble.js's 'proxy-cut'). Claude Code 2.1.331 and later read it.
const UNCOMPRESSED_ENV = 'CLAUDE_CODE_DISABLE_RESPONSE_COMPRESSION';
let uncompressed = false;
function setUncompressedReplies(on) { uncompressed = !!on; }

// A damaged ~/.claude.json makes `claude -p` exit, and every conversation and
// background job Shellby runs is `claude -p`: with this set, Claude Code
// restores the file from its newest good backup and carries on. Claude Code
// 2.1.348 reads it; older versions ignore it. A value already set on this PC wins.
const RESTORE_CONFIG_ENV = 'CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP';

// "Bill to: my API key" (claude/api-key.js). The key is read, sealed, from its
// file each time Claude Code starts; Shellby never keeps it in memory.
let useApiKey = false;
let readApiKey = () => '';
/** @param {boolean} on @param {() => string} [read] */
function setApiKeyBilling(on, read) {
  useApiKey = !!on;
  if (read) readApiKey = read;
}

// Claude Code leaves these Anthropic and cloud credentials out of everything it
// starts itself (the Bash tool, hooks, MCP servers), so a script Claude writes
// can't read the key out of its environment.
const SUBPROCESS_SCRUB = 'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB';

// A sign-in Claude Code turned down mid-turn ("OAuth session expired and could
// not be refreshed"). `claude auth status` still says signed in then: it only
// looks for saved credentials, not whether they still work, so Settings said
// "Signed in" over a sign-in that was dead. Until the credentials file changes
// (a new sign-in, or a refresh that worked), the status says signed out instead,
// and Settings offers Sign in.
/** @type {{ file: string, mtimeMs: number } | null} */
let lapsed = null;
const fileTime = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

// On a Mac, Claude Code keeps its sign-in in the keychain, not that file: the
// item's own "last changed" stands in for the file's. Read without -g, so the
// secret itself is never asked for and macOS never prompts.
const KEYCHAIN_ITEM = 'Claude Code-credentials';
/** `security find-generic-password` attributes -> ms since 1970, or 0. Pure. */
function keychainTime(text) {
  const m = /"mdat"<timedate>=0x[0-9A-F]+\s+"(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z/.exec(String(text || ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0;
}
const KEYCHAIN_TTL_MS = 15000;
let keychainSeen = { at: 0, ms: 0 };
function keychainStamp(now = Date.now()) {
  if (now - keychainSeen.at < KEYCHAIN_TTL_MS) return keychainSeen.ms;
  const r = require('child_process').spawnSync('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_ITEM], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' });
  keychainSeen = { at: now, ms: keychainTime(r.stdout) };
  return keychainSeen.ms;
}
const mtimeOf = f => fileTime(f) || (process.platform === 'darwin' ? keychainStamp() : 0);
const credentialsFile = configDir => path.join(configDir || path.join(require('os').homedir(), '.claude'), '.credentials.json');

/**
 * A turn failed as signed out: the status to show now. Only for a claude.ai
 * sign-in (an API key isn't ours to redo). startedAt: when the failing process
 * started. Claude Code reads its sign-in once, so a process older than the
 * credentials file failed on the sign-in from before (an account switch), not
 * this one, and the status stays as it is.
 * @param {any} status @param {number} [startedAt]
 */
function signInLapsed(status, startedAt = 0) {
  if (!status?.loggedIn || status.authMethod !== 'claude.ai') return status;
  const file = credentialsFile(status.configDir);
  const mtimeMs = mtimeOf(file);
  if (startedAt && mtimeMs > startedAt) return status;
  lapsed = { file, mtimeMs };
  return { ...status, loggedIn: false, lapsed: true };
}

/** Who a status is signed in as: the email ('' when it doesn't say), null when signed out, undefined when there's no status yet. */
function accountOf(status) {
  if (!status) return undefined;
  return status.loggedIn ? status.email || '' : null;
}

/**
 * Signed in now, and not as `known` (accountOf what open conversations started
 * on): a sign-in after a sign-out, or another account. Their processes still
 * hold the sign-in they read as they started. Not knowing yet isn't a change.
 * @param {string | null | undefined} known @param {any} now
 */
function accountChanged(known, now) {
  return !!now?.loggedIn && known !== undefined && known !== accountOf(now);
}

/** A fresh status, still signed out while the lapsed sign-in's credentials haven't changed. */
function applyLapsed(status) {
  // Signed in some other way now (an API key): the dead plan sign-in isn't in use,
  // but is remembered, in case billing goes back to the plan.
  if (!lapsed || (status.loggedIn && status.authMethod && status.authMethod !== 'claude.ai')) return status;
  if (!status.loggedIn || mtimeOf(lapsed.file) !== lapsed.mtimeMs) { lapsed = null; return status; }
  return { ...status, loggedIn: false, lapsed: true };
}

// Which of BILLING_ENV are set here, so Settings can say what Claude Code will bill.
function billingEnv(base = process.env) {
  return BILLING_ENV.filter(k => base[k]);
}

// Plan only: every billing variable out. API key: every one out too (nothing set
// on this PC competes with the key you chose), then the key in. API key chosen
// but none saved, or it won't open: still all out, so it falls back to the plan
// rather than to whatever this PC has set.
function claudeEnv(base = process.env, { onlyPlan = planOnly, keyMode = useApiKey, key = keyMode && !onlyPlan ? readApiKey() : '', plainReplies = uncompressed } = {}) {
  const env = { ...base };
  if (plainReplies) env[UNCOMPRESSED_ENV] = '1';
  if (env[RESTORE_CONFIG_ENV] === undefined) env[RESTORE_CONFIG_ENV] = '1';
  if (onlyPlan || keyMode) for (const k of BILLING_ENV) delete env[k];
  if (keyMode && !onlyPlan && key) {
    env.ANTHROPIC_API_KEY = key;
    env[SUBPROCESS_SCRUB] = '1';
  }
  // Our own sessions tell the Shellby Claude Code plugin's hooks not to report
  // back to us (their tabs already drive the crab).
  env.SHELLBY_OWNED = '1';
  return env;
}

// A conversation carried on in a terminal (handoff.js) is outside Shellby from
// then on: the same scrubbing, but without the marker, so the plugin reports it.
// The API key never goes to a terminal: it would sit in that shell's environment
// for anything typed there afterwards. A conversation carried on in one runs on
// your plan instead. Shellby's restore-from-backup choice stays out too: that
// shell is the user's, so whatever they set (or didn't) is what they get there.
function terminalEnv(base = process.env, { onlyPlan = planOnly, keyMode = useApiKey } = {}) {
  const env = claudeEnv(base, { onlyPlan, keyMode, key: '' });
  delete env.SHELLBY_OWNED;
  if (base[RESTORE_CONFIG_ENV] === undefined) delete env[RESTORE_CONFIG_ENV];
  return env;
}

// Settings that change how Claude Code signs in or which service it calls.
const SIGN_IN_SETTINGS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'forceLoginMethod', 'forceLoginOrgUUID'];
// Variables in a settings file's env that sign in, pick the service or reach
// it (a proxy, a company certificate). Any other env (a hook's profile, a
// tool's switch) doesn't need the settings kept. Generous on purpose: a
// CLAUDE_CODE_ that's harmless only costs a slower call.
const SIGN_IN_ENV = /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_CONFIG_DIR$|AWS_|CLOUD_ML_|GOOGLE_|VERTEX_|AZURE_|NODE_EXTRA_CA_CERTS$|NODE_TLS_|SSL_CERT_)|PROXY$/i;

/** Whether a settings file's env changes how Claude Code signs in or reaches the service. */
function envSignsIn(env) {
  if (env === undefined) return false;
  if (!env || typeof env !== 'object' || Array.isArray(env)) return true; // can't tell
  return Object.keys(env).some(k => SIGN_IN_ENV.test(k));
}

/**
 * Extra arguments for a tool-less `claude -p` that needs nothing of yours (a
 * draft, a rule's wording, a /btw side question). --setting-sources '' leaves
 * out your settings, and with them your hooks, plugins and effort: thousands
 * of tokens and a minute or more on every call. Not when those settings files
 * are where you sign in, or can't be read.
 */
function skipSettings(home) {
  for (const name of ['settings.json', 'settings.local.json']) {
    let text;
    try { text = fs.readFileSync(path.join(home, '.claude', name), 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') continue;
      return [];
    }
    let s;
    try { s = JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text); } catch { return []; }
    if (s && typeof s === 'object' && (SIGN_IN_SETTINGS.some(k => Object.hasOwn(s, k)) || envSignsIn(s.env))) return [];
  }
  return ['--setting-sources', ''];
}

// The variables a terminal must drop for "Always use my Claude plan" (none when it's off).
const billingScrub = (onlyPlan = planOnly, keyMode = useApiKey) => (onlyPlan || keyMode ? [...BILLING_ENV] : []);

// configured: a path the user picked in Settings when the search below missed
// (unusual installs, a portable copy, a drive we'd never guess). It's tried
// first, but it is not trusted to exist — findClaude still checks.
/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string | null} [configured]
 * @param {string} [platform]
 */
function candidatePaths(env = process.env, configured = null, platform = process.platform) {
  const list = [];
  if (env.SHELLBY_CLAUDE_PATH) list.push(env.SHELLBY_CLAUDE_PATH);
  if (typeof configured === 'string' && configured) list.push(configured);
  if (platform !== 'win32') {
    const dirs = String(env.PATH || '').split(':').filter(dir => dir.startsWith('/'));
    if (env.HOME) list.push(path.posix.join(env.HOME, '.local', 'bin', 'claude'), path.posix.join(env.HOME, '.claude', 'local', 'claude'));
    // Homebrew on Apple silicon and on Intel: an app opened from Finder has neither on PATH.
    return [...list, ...[...dirs, '/opt/homebrew/bin', '/usr/local/bin'].map(dir => path.posix.join(dir, 'claude'))];
  }
  if (env.APPDATA) list.push(path.join(env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
  if (env.USERPROFILE) list.push(path.join(env.USERPROFILE, '.local', 'bin', 'claude.exe'));
  if (env.LOCALAPPDATA) list.push(path.join(env.LOCALAPPDATA, 'Programs', 'claude', 'claude.exe'));
  for (const dir of (env.PATH || env.Path || '').split(path.delimiter)) {
    if (dir) list.push(path.join(dir, 'claude.exe'));
  }
  return list;
}

const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string | null} [configured]
 */
function findClaude(env = process.env, configured = null) {
  return candidatePaths(env, configured).find(isFile) || null;
}

/**
 * The CLI to start now. `found` is where it was last seen (the boot-time
 * check, usually), kept while it's still there. Claude Code's own installer
 * moves it while Shellby runs — the native updater takes an npm copy away —
 * and starting the old path then fails with ENOENT on every turn until Shellby
 * restarts, so when it's gone the search runs again, then and there.
 */
function currentClaude(found, env = process.env, configured = null) {
  return typeof found === 'string' && found && isFile(found) ? found : findClaude(env, configured);
}

/**
 * Has the CLI moved since `status` was taken? `exe` is what currentClaude
 * gives now. Nothing found either time is not a move: a status of
 * { installed: false } has no exe, and comparing that with null would say
 * "moved" on every lookup and check the status again each time.
 */
function claudeMoved(status, exe) {
  return !!status && (status.exe || null) !== (exe || null);
}

/**
 * Is this file actually the Claude Code CLI? Used before saving a path the user
 * picked by hand, so "I chose the wrong exe" is answered then and there rather
 * than becoming a task that won't start.
 * @returns {Promise<{ ok: true, exe: string, version: string|null } | { ok: false, error: string }>}
 */
async function verifyClaude(file) {
  if (typeof file !== 'string' || !file) return { ok: false, error: 'No file chosen.' };
  try { if (!fs.statSync(file).isFile()) return { ok: false, error: "That's a folder, not the Claude Code program." }; } catch { return { ok: false, error: "That file isn't there any more." }; }
  const ver = await run(file, ['--version'], 20000);
  const version = (ver.stdout.match(/\d+\.\d+\.\d+/) || [null])[0];
  if (!ver.ok || !version) {
    return { ok: false, error: `That doesn't look like Claude Code — ${path.basename(file)} didn't report a version.` };
  }
  return { ok: true, exe: file, version };
}

// opts.cwd: where the CLI runs (it resolves relative arguments there).
// Always resolves: a file Windows refuses to execute at all (a .txt chosen in
// the file picker, say) makes execFile throw synchronously with EFTYPE rather
// than calling back, and that used to escape as a rejected promise.
// opts.input: text for stdin, which `claude -p` with no prompt argument reads
// as the prompt. Long prompts go this way: a Windows command line stops at
// 32,767 characters.
// opts.env: the whole environment, for ssh to a conversation's other computer
// (btw.remoteCommand); Claude Code's own otherwise.
/**
 * @param {string} exe
 * @param {string[]} args
 * @param {number} [timeout]
 * @param {{ cwd?: string, input?: string | null, env?: NodeJS.ProcessEnv }} [opts]
 */
function run(exe, args, timeout = 15000, { cwd, input = null, env = claudeEnv() } = {}) {
  return new Promise(resolve => {
    let timedOut = false;
    let child;
    try {
      // Plugin catalogs can be several MB of JSON; the 1 MB default would truncate them.
      child = execFile(exe, args, { env, windowsHide: true, cwd, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
        clearTimeout(timer);
        resolve({ ok: !err && !timedOut, stdout: String(stdout || ''), stderr: String(stderr || ''), err: err || (timedOut ? new Error('timed out') : null), timedOut });
      });
    } catch (err) {
      resolve({ ok: false, stdout: '', stderr: '', err, timedOut: false });
      return;
    }
    // A one-shot `claude -p` starts its MCP servers too; whatever it leaves
    // running when it exits is ended with it (process-job.js). On 'exit', since
    // a leftover holding its pipes would hold back the callback until the timeout.
    const job = processJob.adopt(child.pid);
    child.once('exit', () => processJob.sweep(job));
    // Nothing is ever typed in, and `claude -p` waits for stdin to end before
    // it starts when stdin isn't a terminal.
    child.stdin?.on('error', () => { /* it exited before reading: the callback reports it */ });
    try { if (input === null) child.stdin?.end(); else child.stdin?.end(String(input)); } catch { /* already gone */ }
    // Our own timeout: kill the whole tree while claude is still alive (a plugin
    // install may be running git; execFile's timeout would only kill claude.exe).
    const timer = setTimeout(() => {
      timedOut = true;
      if (processJob.sweep(job)) return;
      killTree(child.pid);
    }, timeout);
  });
}

/** The flags a `claude --help` lists ('--name', ...), sorted. */
function helpFlags(text) {
  return [...new Set(String(text || '').match(/(?<![\w-])--[a-z][\w-]*/g) || [])].sort();
}

// { installed, exe, version, flags, loggedIn, lapsed, authMethod, subscriptionType, email, configDir, planOnly, billingEnv, warning, picked }
// configured: the path the user chose in Settings, if any (see candidatePaths).
/** @param {{ configured?: string | null }} [opts] */
async function checkStatus({ configured = null } = {}) {
  const exe = findClaude(process.env, configured);
  if (!exe) return { installed: false };
  const [ver, help] = await Promise.all([run(exe, ['--version']), run(exe, ['--help'])]);
  const version = (ver.stdout.match(/\d+\.\d+\.\d+/) || [null])[0];
  const auth = await run(exe, ['auth', 'status', '--json']);
  let info = {};
  try { info = JSON.parse(auth.stdout); } catch { /* not logged in or old CLI */ }
  // With a key saved and chosen, the key is what signs Claude Code in, whatever
  // plan sign-in is saved beside it.
  const keyed = useApiKey && !planOnly && !!readApiKey();
  const status = applyLapsed({
    installed: true, exe, version,
    // What this version takes, for the flags Shellby only passes when it can (session/args.js OPTIONAL_FLAGS).
    flags: help.ok ? helpFlags(help.stdout) : null,
    picked: !!configured && exe === configured, // Settings shows where it came from
    loggedIn: !!info.loggedIn,
    authMethod: keyed ? 'api_key' : info.authMethod || null,
    subscriptionType: info.subscriptionType || null,
    email: info.email || null,
    configDir: info.configDirectory || null,
    planOnly,
    apiKeyBilling: useApiKey && !planOnly,
    billingEnv: planOnly || useApiKey ? [] : billingEnv(),
  });
  // With a key chosen, the key is what Claude Code bills, signed in or not.
  if (status.apiKeyBilling) {
    if (!keyed) status.warning = 'Billing is set to your API key, but no key is saved, so conversations use your Claude plan. Add a key in Settings.';
  } else if (status.billingEnv.length) {
    status.warning = `${status.billingEnv.join(', ')} ${status.billingEnv.length > 1 ? 'are' : 'is'} set on this PC, so Claude Code may bill that instead of your Claude plan. Turn on "Always use my Claude plan" in Settings to ignore ${status.billingEnv.length > 1 ? 'them' : 'it'}.`;
  } else if (status.loggedIn && status.authMethod && status.authMethod !== 'claude.ai') {
    status.warning = `Claude Code is signed in with "${status.authMethod}", which bills per token. To use a Claude plan instead, sign in with your Claude account.`;
  }
  return status;
}

/**
 * When the saved sign-in last changed: the credentials file's mtime (0 when
 * there's none). Every sign-in, sign-out and token refresh rewrites it, wherever
 * it was done (Shellby, /login in a terminal), so a change means "ask again".
 * @param {string | null | undefined} configDir  status.configDir, or CLAUDE_CONFIG_DIR
 */
const signInStamp = configDir => mtimeOf(credentialsFile(configDir));

module.exports = { keychainTime, findClaude, currentClaude, claudeMoved, verifyClaude, checkStatus, helpFlags, signInLapsed, signInStamp, accountOf, accountChanged, applyLapsed, claudeEnv, terminalEnv, billingScrub, billingEnv, setPlanOnly, setApiKeyBilling, setUncompressedReplies, skipSettings,candidatePaths, run, BILLING_ENV, UNCOMPRESSED_ENV, RESTORE_CONFIG_ENV };
