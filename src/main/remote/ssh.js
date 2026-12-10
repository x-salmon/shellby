// Claude Code on another computer, over ssh (pure: no Electron, no I/O).
//
// A folder on another computer is a project like any other: it has a local
// stand-in folder under %APPDATA%\Shellby\remote (its "anchor"), which is what
// the tabs, History and the folder menu see as its cwd. When a tab's cwd is an
// anchor, its Claude Code process runs on that computer instead, through
// Windows' own OpenSSH:
//
//   ssh.exe -T <host> exec sh -c 'set -f; IFS=; x=$(printf %s <base64> | base64 -d); eval $x'
//
// Everything the remote end runs is a POSIX sh script, sent base64-encoded so
// that it means the same in whatever login shell the account has (bash, zsh,
// fish, tcsh): the only thing that shell ever parses is the one fixed,
// single-quoted line above, which holds no quote, backslash or double quote.
// stream-json goes over ssh's stdin and stdout exactly as it does locally, so
// permission cards, steering and the crab's own tools all work unchanged.
//
// Everything a host name or a folder could smuggle onto a command line is
// decided here, and unit-tested (test/remote-ssh.test.js).
const path = require('path');

// An ssh destination Shellby will use: a Host alias from ~/.ssh/config, or a
// plain name or address. Never one starting with '-' (ssh would read it as an
// option), and nothing a shell or ssh's own syntax would treat specially.
const HOST = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,62}$/;
// user@host as the add form takes it, and a port.
const USER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,31}$/;
const ADDRESS = /^(?:[A-Za-z0-9_][A-Za-z0-9.-]{0,252}|\[[0-9A-Fa-f:.]{2,45}\])$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_DIR = 1024;

const isHost = s => typeof s === 'string' && HOST.test(s);
const isUser = s => typeof s === 'string' && USER.test(s);
const isAddress = s => typeof s === 'string' && ADDRESS.test(s);
const isPort = n => Number.isInteger(n) && n > 0 && n < 65536;

/**
 * A folder on the other computer: absolute (/srv/app) or under its home
 * (~ or ~/code/app), with no control characters and no '..' step.
 */
function isRemoteDir(dir) {
  if (typeof dir !== 'string' || !dir || dir.length > MAX_DIR || CONTROL.test(dir)) return false;
  if (!(dir === '~' || dir.startsWith('~/') || dir.startsWith('/'))) return false;
  return !dir.split('/').some(part => part === '..');
}

/** Tidy a folder the way the panel shows it: no trailing or doubled slashes. */
function cleanDir(dir) {
  const s = String(dir || '').trim().replace(/\/{2,}/g, '/');
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}

/** A POSIX sh single-quoted literal: nothing inside it is ever expanded. */
const shQuote = s => `'${String(s).replace(/'/g, "'\\''")}'`;

/** A folder as sh should read it: ~ expanded, the rest literal. */
function shDir(dir) {
  if (dir === '~') return '"$HOME"';
  if (dir.startsWith('~/')) return `"$HOME"/${shQuote(dir.slice(2))}`;
  return shQuote(dir);
}

// Where Claude Code's own installer and npm usually put it. A non-interactive
// ssh command doesn't read ~/.profile, so ~/.local/bin is often not on PATH.
const PATH_LINE = [
  'PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:$HOME/bin:/usr/local/bin:$PATH"',
  'for d in "$HOME"/.nvm/versions/node/*/bin; do [ -d "$d" ] && PATH="$d:$PATH"; done',
  'export PATH',
].join('\n');

/** The one line the remote login shell parses: it decodes and runs `script` with sh. */
function wrap(script) {
  const b64 = Buffer.from(String(script), 'utf8').toString('base64');
  return `exec sh -c 'set -f; IFS=; x=$(printf %s ${b64} | base64 -d); eval $x'`;
}

// Undo wrap()'s set -f and IFS= before anything of ours runs.
const PRELUDE = 'set +f\nunset IFS';

// Stands in for the --mcp-config file in a session's arguments: the remote end
// reads the config from the first line of stdin into a file of its own, so
// tokens in a server's definition never sit on a command line there.
const MCP_FILE = '\u0000mcp-file';

// Environment names Shellby sets for the remote Claude Code.
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

/**
 * The script a conversation runs on the other computer.
 *   dir: the folder (isRemoteDir); args: claude's arguments, where MCP_FILE
 *   marks the config read from stdin; env: { NAME: value } for Claude Code.
 */
function sessionScript({ dir, args = /** @type {string[]} */ ([]), env = {} }) {
  const mcp = args.includes(MCP_FILE);
  const vars = Object.entries(env).filter(([k]) => ENV_NAME.test(k)).map(([k, v]) => `${k}=${shQuote(v)}`);
  const argv = args.map(a => (a === MCP_FILE ? '"$f"' : shQuote(a))).join(' ');
  return [
    PRELUDE,
    PATH_LINE,
    // 97 and 96: our own exit codes, so the panel can say which thing was missing.
    `cd ${shDir(dir)} 2>/dev/null || { echo "shellby: no folder ${dir.replace(/[^\w./~ -]/g, '')}" >&2; exit 97; }`,
    'command -v claude >/dev/null 2>&1 || { echo "shellby: claude: command not found" >&2; exit 96; }',
    ...(mcp ? [
      'f=$(mktemp) || exit 98',
      'IFS= read -r line || exit 98',
      'printf \'%s\\n\' "$line" > "$f"',
      // Claude Code reads it at start: gone a minute later, whatever happens.
      '(sleep 60; rm -f "$f") </dev/null >/dev/null 2>&1 &',
    ] : []),
    `exec env ${vars.join(' ')} claude ${argv}`.replace(/ {2,}/g, ' '),
  ].join('\n');
}

/**
 * What one look at the other computer says, a line per fact:
 * shellby-ok, the system, where claude is, its version and `auth status --json`.
 */
function probeScript() {
  return [
    PRELUDE,
    PATH_LINE,
    'echo "shellby-ok"',
    'echo "os: $(uname -sm 2>/dev/null)"',
    'echo "home: $HOME"',
    'c=$(command -v claude 2>/dev/null)',
    'if [ -n "$c" ]; then',
    '  echo "claude: $c"',
    '  echo "version: $(claude --version 2>/dev/null | head -n 1)"',
    '  echo "auth: $(claude auth status --json 2>/dev/null | tr -d \'\\n\')"',
    // Its options, so the newer ones go to it only when it takes them (session/args.js OPTIONAL_FLAGS).
    '  echo "help: $(claude --help 2>/dev/null | tr \'\\n\' \' \')"',
    'else',
    '  echo "claude:"',
    'fi',
    'echo "git: $(command -v git 2>/dev/null)"',
    'echo "curl: $(command -v curl 2>/dev/null)"',
  ].join('\n');
}

/** Parses probeScript's output. -> { reached, os, home, claude, version, auth, git, curl } */
function parseProbe(text) {
  const lines = String(text || '').split(/\r?\n/);
  const get = key => {
    const line = lines.find(l => l.startsWith(`${key}:`));
    return line ? line.slice(key.length + 1).trim() : '';
  };
  let auth;
  try { auth = get('auth') ? JSON.parse(get('auth')) : null; } catch { auth = null; }
  return {
    reached: lines.some(l => l.trim() === 'shellby-ok'),
    os: get('os') || null,
    home: get('home') || null,
    claude: get('claude') || null,
    version: (get('version').match(/\d+\.\d+\.\d+/) || [null])[0],
    loggedIn: !!auth?.loggedIn,
    email: typeof auth?.email === 'string' ? auth.email : null,
    authMethod: typeof auth?.authMethod === 'string' ? auth.authMethod : null,
    subscriptionType: typeof auth?.subscriptionType === 'string' ? auth.subscriptionType : null,
    // Like claude/cli.js helpFlags; null when it wasn't asked (an older Shellby's check).
    flags: get('help') ? [...new Set(get('help').match(/(?<![\w-])--[a-z][\w-]*/g) || [])].sort() : null,
    git: !!get('git'),
    curl: !!get('curl'),
  };
}

/** Claude Code's own installer, run as you on the other computer. */
function installScript() {
  return [
    PRELUDE,
    'command -v curl >/dev/null 2>&1 || { echo "shellby: curl: command not found" >&2; exit 95; }',
    'curl -fsSL https://claude.ai/install.sh | bash',
  ].join('\n');
}

/** For a terminal on the other computer: sign in to Claude Code there. */
function signInScript() {
  return [PRELUDE, PATH_LINE, 'claude auth login', 'echo', 'echo "Done here? Close this window and press Check again in Shellby."', 'exec "${SHELL:-sh}" -l'].join('\n');
}

/** For a terminal on the other computer: carry a conversation on there. */
function resumeScript({ dir, sessionId }) {
  return [PRELUDE, PATH_LINE, `cd ${shDir(dir)} || exit 97`, `exec claude --resume ${shQuote(sessionId)}`].join('\n');
}

/** Folders worth offering under a folder: its subfolders, git repos marked. Hidden ones are left out (type the path for those). */
function listScript(dir) {
  return [
    PRELUDE,
    `cd ${shDir(dir)} 2>/dev/null || { echo "shellby: no folder" >&2; exit 97; }`,
    'echo "here: $(pwd)"',
    'for d in */; do [ -d "$d" ] || continue; n=${d%/}; if [ -e "$n/.git" ]; then echo "git: $n"; else echo "dir: $n"; fi; done 2>/dev/null | head -n 300',
  ].join('\n');
}

/** Parses listScript. -> { here, folders: [{ name, git }] } */
function parseList(text) {
  const lines = String(text || '').split(/\r?\n/);
  const here = (lines.find(l => l.startsWith('here: ')) || '').slice(6).trim() || null;
  const folders = lines
    .map(l => /^(git|dir): (.+)$/.exec(l))
    .filter(Boolean)
    .map(/** @param {RegExpExecArray} m */ m => ({ name: m[2], git: m[1] === 'git' }))
    .filter(f => !CONTROL.test(f.name) && !f.name.includes('/'));
  return { here, folders };
}

// ---- copies of a repository there (worktrees/index.js, through service.js git())

// Git's own safety switches, as worktrees/index.js sets them locally: never a
// prompt or an editor, and no fsmonitor program named by the repository's config.
const GIT_ENV = 'GIT_TERMINAL_PROMPT=0 GIT_EDITOR=true GIT_MERGE_AUTOEDIT=no';

/**
 * One git command in `dir` there. Every argument is a single-quoted literal;
 * `env` takes only the locale (worktrees' LC_ALL=C), never PATH or a preload.
 * Exit 97 when the folder is gone, 96 when there's no git.
 */
// The locale, and changes.js's switches (literal pathspecs, no optional locks, no lazy fetch).
const GIT_VARS = new Set(['LC_ALL', 'LANG', 'GIT_LITERAL_PATHSPECS', 'GIT_OPTIONAL_LOCKS', 'GIT_NO_LAZY_FETCH']);
function gitScript(dir, args, env = {}) {
  const vars = Object.entries(env).filter(([k, v]) => GIT_VARS.has(k) && /^[\w.-]{1,32}$/.test(String(v))).map(([k, v]) => `${k}=${v}`);
  // Joined word by word: an argument is never touched once it's quoted.
  const line = ['exec', 'env', GIT_ENV, ...vars, 'git', '-c', 'core.fsmonitor=false', ...args.map(shQuote)].join(' ');
  return [
    PRELUDE,
    PATH_LINE,
    `cd ${shDir(dir)} 2>/dev/null || { echo "shellby: no folder" >&2; exit 97; }`,
    'command -v git >/dev/null 2>&1 || { echo "shellby: git: command not found" >&2; exit 96; }',
    line,
  ].join('\n');
}

// ---- a turn's snapshots there (changes.js, through service.js)

// Like changes.js: the whole-tree git switches, and a temporary index of the script's own.
const SNAP_GIT = 'git -c core.quotepath=off -c core.fsmonitor=false';
const SNAP_SETUP = [
  `command -v git >/dev/null 2>&1 || { echo "shellby: git: command not found" >&2; exit 96; }`,
  'export GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_LITERAL_PATHSPECS=1',
  't=$(mktemp -d) || exit 1',
  'trap \'rm -rf "$t"\' EXIT',
];
const b64 = s => Buffer.from(String(s), 'utf8').toString('base64');

/**
 * changes.js snapshot, there, in one go: the folder as a tree, untracked files
 * included (minus ignored ones and any over maxBytes), with a temporary index
 * so yours is never touched. hooks: false runs none of the repository's hooks.
 * Prints root:, head: and tree:, or "skipped: too-many" past maxUntracked files.
 */
function snapshotScript(dir, { hooks = true, maxUntracked = 5000, maxBytes = 20 * 1024 * 1024 } = {}) {
  const n = v => Math.max(0, Math.floor(Number(v) || 0));
  const g = hooks ? SNAP_GIT : `${SNAP_GIT} -c core.hooksPath="$t/no-hooks"`;
  return [
    PRELUDE,
    PATH_LINE,
    `cd ${shDir(dir)} 2>/dev/null || { echo "shellby: no folder" >&2; exit 97; }`,
    ...SNAP_SETUP,
    'root=$(git rev-parse --show-toplevel 2>/dev/null) && [ -n "$root" ] || exit 1',
    // Empty when the folder is the repository's top (so its stand-in is the root's too).
    'prefix=$(git rev-parse --show-prefix)',
    'cd "$root" || exit 1',
    'idx=$(git rev-parse --git-path index) || exit 1',
    'head=$(git rev-parse --verify --quiet HEAD)',
    // A fresh repo has no index yet: no file is the same thing. -p keeps its time (racy-git).
    'if [ -f "$idx" ]; then cp -p "$idx" "$t/index" || exit 1; fi',
    'export GIT_INDEX_FILE="$t/index"',
    `${g} add -u || exit 1`,
    `${SNAP_GIT} ls-files -z --others --exclude-standard > "$t/others" || exit 1`,
    `[ $(tr -cd '\\000' < "$t/others" | wc -c) -le ${n(maxUntracked)} ] || { echo "skipped: too-many"; exit 0; }`,
    // Only files no bigger than maxBytes, still NUL-separated, for add's pathspec file.
    `xargs -0 sh -c 'for f; do [ -f "$f" ] && [ $(wc -c < "$f") -le ${n(maxBytes)} ] && printf "%s\\000" "$f"; done; exit 0' sh < "$t/others" > "$t/small"`,
    `if [ -s "$t/small" ]; then ${g} add --pathspec-from-file="$t/small" --pathspec-file-nul || exit 1; fi`,
    `tree=$(${g} write-tree) || exit 1`,
    'echo "root: $root"',
    'echo "prefix: $prefix"',
    'echo "head: $head"',
    'echo "tree: $tree"',
  ].join('\n');
}

/** Parses snapshotScript. -> { root, head, tree, atTop } | { skipped } | null (atTop: the folder is the root) */
function parseSnapshot(text) {
  const lines = String(text || '').split(/\r?\n/);
  if (lines.some(l => l.trim() === 'skipped: too-many')) return { skipped: 'too-many' };
  const get = k => (lines.find(l => l.startsWith(`${k}: `)) || '').slice(k.length + 2).trim();
  const root = get('root');
  const tree = get('tree');
  const head = get('head');
  const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
  if (!root.startsWith('/') || !isRemoteDir(root) || !SHA.test(tree)) return null;
  return { root, tree, head: SHA.test(head) ? head : null, atTop: !get('prefix') };
}

/**
 * Git commands that share one temporary index of their own, in turn (changes.js
 * treeWith: read-tree, update-index, write-tree). Each step's stdin is its
 * `input`; what the last one prints is the answer. Stops at the first that fails.
 * @param {string} dir @param {{ args: string[], input?: string }[]} steps
 */
function indexScript(dir, steps) {
  return [
    PRELUDE,
    PATH_LINE,
    `cd ${shDir(dir)} 2>/dev/null || { echo "shellby: no folder" >&2; exit 97; }`,
    ...SNAP_SETUP,
    'export GIT_INDEX_FILE="$t/index"',
    ...steps.map(s => `${s.input != null ? `printf %s ${b64(s.input)} | base64 -d | ` : ''}${SNAP_GIT} ${s.args.map(shQuote).join(' ')}${s.input != null ? '' : ' </dev/null'} || exit 1`),
  ].join('\n');
}

/** Removes files (relative to dir, as git names them) there: the ones a turn created, for Undo. */
function removeFilesScript(dir, files) {
  const safe = files.filter(f => typeof f === 'string' && f && !f.startsWith('/') && !CONTROL.test(f) && !f.split('/').includes('..'));
  return [
    PRELUDE,
    `cd ${shDir(dir)} 2>/dev/null || { echo "shellby: no folder" >&2; exit 97; }`,
    ...safe.map(f => `rm -f -- ${shQuote(f)} || exit 1`),
    'echo shellby-ok',
  ].join('\n');
}

// ---- a project's checks there (checks.js, through service.js)

const CHECK_FILES = ['package.json', 'pyproject.toml', 'setup.cfg'];

/**
 * What checks.js needs to pick a folder's checks: the names in it, and its
 * package.json, pyproject.toml and setup.cfg (each under 512 KB), base64 so
 * nothing in them can look like one of our lines.
 */
function checkFilesScript(dir) {
  return [
    PRELUDE,
    `cd ${shDir(dir)} 2>/dev/null || { echo "shellby: no folder" >&2; exit 97; }`,
    'echo "shellby-ok"',
    // The files first, then "names:": a file name with a line break in it can only
    // ever land among the names, never pass for one of these.
    ...CHECK_FILES.map(f => `[ -f ${f} ] && [ $(wc -c < ${f}) -le 524288 ] && printf "file: ${f} %s\\n" "$(base64 < ${f} | tr -d '\\n')"`),
    'echo "names:"',
    'ls -A 2>/dev/null | head -n 2000 | while IFS= read -r n; do printf "name: %s\\n" "$n"; done',
    'exit 0',
  ].join('\n');
}

/** Parses checkFilesScript. -> { files, pkgText, pyproject, setupCfg } | null */
function parseCheckFiles(text) {
  const all = String(text || '').split(/\r?\n/);
  if (!all.some(l => l.trim() === 'shellby-ok')) return null;
  const split = all.indexOf('names:');
  const head = split < 0 ? all : all.slice(0, split);
  const lines = split < 0 ? [] : all.slice(split + 1);
  const files = lines.filter(l => l.startsWith('name: ')).map(l => l.slice(6)).filter(n => n && !CONTROL.test(n) && !n.includes('/'));
  const file = name => {
    const line = head.find(l => l.startsWith(`file: ${name} `));
    return line ? Buffer.from(line.slice(`file: ${name} `.length).trim(), 'base64').toString('utf8') : null;
  };
  return { files, pkgText: file('package.json'), pyproject: file('pyproject.toml') || '', setupCfg: file('setup.cfg') || '' };
}

/**
 * One check there (checks.js runCommand; `cmd` is one isSafeCommand passed),
 * in `dir`, with the variables checks.js sets. It runs in a process group of
 * its own, and when ssh goes (a cancel, a timeout: stdin closes) the whole
 * group is ended there, so a stopped check never runs on unseen.
 */
function checkScript(dir, cmd) {
  return [
    PRELUDE,
    PATH_LINE,
    `cd ${shDir(dir)} 2>/dev/null || { echo "shellby: no folder" >&2; exit 97; }`,
    'export CI=1 FORCE_COLOR=0 NO_COLOR=1',
    'set -m',
    `sh -c ${shQuote(cmd)} </dev/null &`,
    'p=$!',
    '( cat >/dev/null; kill -TERM -$p 2>/dev/null ) &',
    'w=$!',
    'wait $p; c=$?',
    'kill -TERM -$w 2>/dev/null',
    'exit $c',
  ].join('\n');
}

// A copy's folder name: the suffix of its branch (worktrees/index.js branchName).
const COPY_ID = /^[0-9a-f]{6}$/;

/** Makes ~/.shellby/worktrees/<id> there and prints its full path. */
function copyHomeScript(id) {
  if (!COPY_ID.test(id)) throw new Error('bad copy id');
  return [PRELUDE, `d="$HOME/.shellby/worktrees/${id}"`, 'mkdir -p "$d" && cd "$d" && pwd -P'].join('\n');
}

/** Removes ~/.shellby/worktrees/<id> there once it's empty (git has taken the copy itself away). */
function copyTidyScript(id) {
  if (!COPY_ID.test(id)) throw new Error('bad copy id');
  return [PRELUDE, `rmdir "$HOME/.shellby/worktrees/${id}" 2>/dev/null; exit 0`].join('\n');
}

const SESSION = /^[\w-]{8,64}$/;

/**
 * Copies a conversation's transcript (and the folder of subagent transcripts
 * beside it) from the project `from` to the project `to` there, so the same
 * conversation resumes in the copy (claude-session.js carryTranscript, there).
 * Claude Code names a project's folder after its full path (what getcwd says,
 * so pwd -P), every character but letters and digits as "-": worked out over
 * there, since `from` may be under ~. Prints shellby-ok once it's across.
 */
function carryScript({ sessionId, from, to }) {
  if (!SESSION.test(sessionId || '')) throw new Error('bad session');
  if (!isRemoteDir(from) || !isRemoteDir(to)) throw new Error('bad folder');
  return [
    PRELUDE,
    'p="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects"',
    `a=$(cd ${shDir(from)} 2>/dev/null && pwd -P | sed 's/[^a-zA-Z0-9]/-/g') && [ -n "$a" ] || exit 1`,
    `b=$(cd ${shDir(to)} 2>/dev/null && pwd -P | sed 's/[^a-zA-Z0-9]/-/g') && [ -n "$b" ] || exit 1`,
    `[ -f "$p/$a/${sessionId}.jsonl" ] || exit 1`,
    '[ "$a" = "$b" ] && { echo shellby-ok; exit 0; }',
    'mkdir -p "$p/$b" || exit 1',
    `cp "$p/$a/${sessionId}.jsonl" "$p/$b/" || exit 1`,
    `if [ -d "$p/$a/${sessionId}" ]; then cp -R "$p/$a/${sessionId}" "$p/$b/" || exit 1; fi`,
    'echo shellby-ok',
  ].join('\n');
}

/** Appends a public key to ~/.ssh/authorized_keys on the other computer (the key comes on stdin). */
function authorizeScript() {
  return [
    PRELUDE,
    'umask 077',
    'mkdir -p "$HOME/.ssh" || exit 1',
    'IFS= read -r key || exit 1',
    'touch "$HOME/.ssh/authorized_keys"',
    'grep -qxF "$key" "$HOME/.ssh/authorized_keys" || printf \'%s\\n\' "$key" >> "$HOME/.ssh/authorized_keys"',
    'echo "shellby-ok"',
  ].join('\n');
}

// Keepalives, so a connection that dropped (a sleeping laptop, a lost Wi-Fi)
// is noticed in two minutes rather than hanging a tab for ever.
const KEEPALIVE = ['-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=4'];

/**
 * ssh's arguments for a command on `host`. tty: an interactive terminal (sign
 * in, carry on there). batch: never ask for anything (status checks while
 * you're not looking). acceptNew: trust a computer seen for the first time
 * (only after you pressed Connect on it).
 */
function sshArgs(host, script, { tty = false, batch = false, acceptNew = false, timeout = 20, extra = /** @type {string[]} */ ([]) } = {}) {
  if (!isHost(host)) throw new Error('bad host');
  return [
    tty ? '-t' : '-T',
    ...KEEPALIVE,
    '-o', `ConnectTimeout=${Math.max(1, Math.min(120, Math.round(timeout)))}`,
    ...(batch ? ['-o', 'BatchMode=yes'] : []),
    ...(acceptNew ? ['-o', 'StrictHostKeyChecking=accept-new'] : []),
    ...extra,
    '--', host, wrap(script),
  ];
}

/**
 * `ssh -G host`: ssh's own reading of ~/.ssh/config for that host, with every
 * Include, Match and default applied. -> { hostname, user, port, proxyjump, identityfiles }
 */
function parseResolved(text) {
  /** @type {{ hostname: string | null, user: string | null, port: number, proxyjump: string | null, identityfiles: string[] }} */
  const out = { hostname: null, user: null, port: 22, proxyjump: null, identityfiles: [] };
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(\S+)\s+(.*)$/.exec(line.trim());
    if (!m) continue;
    const [, key, value] = m;
    if (key === 'hostname') out.hostname = value;
    else if (key === 'user') out.user = value;
    else if (key === 'port') out.port = Number(value) || 22;
    else if (key === 'proxyjump' && value !== 'none') out.proxyjump = value;
    else if (key === 'identityfile') out.identityfiles.push(value);
  }
  return out;
}

/**
 * The Host aliases in an ssh config file you could pick: no wildcards or
 * negations, and only names Shellby would put on a command line. Includes are
 * not followed (ssh -G does that once one is picked). -> [{ alias, hostName, user, port, proxyJump, shellby }]
 */
function parseConfig(text) {
  const hosts = [];
  let current = [];
  let shellby = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line === MARK) { shellby = true; continue; }
    if (!line || line.startsWith('#')) continue;
    const m = /^(\S+?)(?:\s*=\s*|\s+)(.+)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].replace(/^"(.*)"$/, '$1');
    if (key === 'host') {
      current = value.split(/\s+/).filter(a => isHost(a)).map(alias => ({ alias, hostName: null, user: null, port: null, proxyJump: null, shellby }));
      hosts.push(...current);
      shellby = false;
    } else if (key === 'match') {
      current = [];
    } else {
      for (const h of current) {
        if (key === 'hostname') h.hostName = value;
        else if (key === 'user') h.user = value;
        else if (key === 'port') h.port = Number(value) || null;
        else if (key === 'proxyjump') h.proxyJump = value;
      }
    }
  }
  const seen = new Set();
  return hosts.filter(h => !seen.has(h.alias.toLowerCase()) && seen.add(h.alias.toLowerCase()));
}

// The comment above every block Shellby writes, so it can tell its own apart.
const MARK = '# Added by Shellby';

/**
 * A Host block for ~/.ssh/config, from the add form. Every value is checked:
 * this file is read by every ssh on the PC.
 *   -> { ok: true, text } | { ok: false, error }
 * @param {{ alias: string, address: string, user?: string | null, port?: number | null, jump?: string | null, identityFile?: string | null }} opts
 */
function hostBlock({ alias, address, user = null, port = null, jump = null, identityFile = null }) {
  if (!isHost(alias)) return { ok: false, error: 'A name with letters, numbers, dots, dashes or underscores, like homebox.' };
  if (!isAddress(address)) return { ok: false, error: "That address doesn't look like a computer name or IP address." };
  if (user !== null && !isUser(user)) return { ok: false, error: "That user name has characters ssh won't take." };
  if (port !== null && !isPort(port)) return { ok: false, error: 'The port is a number from 1 to 65535.' };
  if (jump !== null && (!isHost(jump) || jump.toLowerCase() === alias.toLowerCase())) return { ok: false, error: "Pick another computer to go through, or none." };
  if (identityFile !== null && (typeof identityFile !== 'string' || CONTROL.test(identityFile) || /["\s]/.test(identityFile))) return { ok: false, error: 'bad key file' };
  const lines = [MARK, `Host ${alias}`, `    HostName ${address.replace(/^\[(.*)\]$/, '$1')}`];
  if (user) lines.push(`    User ${user}`);
  if (port && port !== 22) lines.push(`    Port ${port}`);
  if (jump) lines.push(`    ProxyJump ${jump}`);
  if (identityFile) lines.push(`    IdentityFile ${identityFile}`);
  return { ok: true, text: lines.join('\n') };
}

/** `text` with `block` appended, a blank line between them and a newline at the end. */
function appendBlock(text, block) {
  const body = String(text || '').replace(/\s+$/, '');
  const nl = /\r\n/.test(String(text || '')) ? '\r\n' : '\n';
  return `${body ? body + nl + nl : ''}${block.split('\n').join(nl)}${nl}`;
}

// ---- anchors: a remote folder's stand-in on this PC

/** A file-name-safe piece of a remote folder: the readable end of it, plus a short hash. */
function anchorName(dir, hash) {
  const tail = cleanDir(dir).split('/').filter(p => p && !['~', '.', '..'].includes(p)).pop() || 'home';
  const safe = tail.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 40) || 'folder';
  return `${safe}-${String(hash).slice(0, 6)}`;
}

/** The anchor for host:dir under root (%APPDATA%\Shellby\remote). hash: of `${host}:${dir}`. */
function anchorFor(root, host, dir, hash) {
  return path.join(root, host, anchorName(dir, hash));
}

/** How the panel names a remote folder: "sandbox: ~/code/app". */
const placeLabel = (host, dir) => `${host}: ${dir}`;

// ---- what went wrong, in plain words

// ssh and our own scripts fail in their own words; each becomes a sentence for
// the panel (session errors, the setup card). Most specific first.
const TROUBLES = [
  { kind: 'remote-no-claude', test: /shellby: claude: command not found|claude: (command )?not found/i, message: "Claude Code isn't installed on that computer yet." },
  { kind: 'remote-no-folder', test: /shellby: no folder/i, message: "That folder isn't on the other computer any more." },
  { kind: 'remote-host-key', test: /REMOTE HOST IDENTIFICATION HAS CHANGED|host key verification failed|host key for .* has changed/i, message: "That computer's identity changed since Shellby last connected, so ssh refused to trust it. If you reinstalled it, remove its line from known_hosts and connect again." },
  { kind: 'remote-auth', test: /permission denied \((?:publickey|password|keyboard-interactive|gssapi)|too many authentication failures|no supported authentication methods available/i, message: "That computer didn't accept the sign-in. Set up sign-in for it in Settings, under Other computers." },
  { kind: 'remote-name', test: /could not resolve hostname|name or service not known|no such host/i, message: "Shellby couldn't find that computer by name. Check its address under Other computers." },
  { kind: 'remote-unreachable', test: /ssh: connect to host|connection timed out during banner|connection closed by \S+ port \d+|connection reset by \S+ port \d+|kex_exchange_identification|no route to host|network is unreachable/i, message: "Shellby couldn't reach that computer. Is it on, and is the network up?" },
];

/** -> { kind, message } | null */
function troubleOf(text) {
  const t = String(text || '');
  const hit = TROUBLES.find(k => k.test.test(t));
  return hit ? { kind: hit.kind, message: hit.message } : null;
}

module.exports = {
  MARK, MCP_FILE,
  isHost, isUser, isAddress, isPort, isRemoteDir, cleanDir,
  shQuote, shDir, wrap,
  sessionScript, probeScript, parseProbe, installScript, signInScript, resumeScript, listScript, parseList, authorizeScript,
  gitScript, copyHomeScript, copyTidyScript, carryScript, checkFilesScript, parseCheckFiles, checkScript, snapshotScript, parseSnapshot, indexScript, removeFilesScript,
  sshArgs, parseResolved, parseConfig, hostBlock, appendBlock,
  anchorName, anchorFor, placeLabel, troubleOf,
};
