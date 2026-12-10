'use strict';

// How a ClaudeSession's process is launched: its command line, its MCP config
// and the hooks it registers, mixed into its prototype by session/index.js.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const { CLI_MODE } = require('../config');
const crabmcp = require('../crabmcp');
// Effort levels Claude Code takes (--effort). '' leaves it to Claude Code.
const { EFFORTS } = require('../cli-contract');

// The tools that can change files, for the beforeWork hook.
const WORK_TOOLS = 'Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell';
const WORK_HOOK = 'shellby-before-work';
// Every finished tool call on the main thread, so what you typed while Claude
// works can go in before its next step (steer()).
const STEER_HOOK = 'shellby-steer';
// How long Claude Code waits on that hook, in seconds. Shellby answers it at
// once, except while you've paused the conversation (session/pause.js), when
// it holds the answer back. Left unset, Claude Code gives up after 10 minutes
// and carries on (checked against 2.1.323), so a pause would undo itself.
const STEER_TIMEOUT_S = 3 * 60 * 60;

// Claude's own to-do list (TaskCreate / TaskUpdate, TodoWrite before them) is what
// the Plan beside the chat and the to-do strip are drawn from. Claude Code leaves
// those tools out for newer models unless this is set (checked against 2.1.337:
// on only for the Claude 4 models, a background job, or a --tools list naming
// one), so without it the Plan never fills. Your own setting, even "0", wins.
const TODO_TOOLS_ENV = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';

/** What a conversation's Claude Code process gets on top of its environment. */
function sessionEnv(base = process.env, { crabTools = false } = {}) {
  return {
    ...(Object.hasOwn(base, TODO_TOOLS_ENV) ? {} : { [TODO_TOOLS_ENV]: '1' }),
    // The crab's tools are served from here, so the plugin's MCP server leaves its copies out.
    ...(crabTools ? { SHELLBY_CRAB_TOOLS: '1' } : {}),
  };
}

// Flags newer than the rest, passed only when this Claude Code lists them in
// its --help (claude/cli.js helpFlags): an older one stops at a flag it doesn't
// know, and every turn would fail. On another computer its version isn't known,
// so they're left out there.
const OPTIONAL_FLAGS = Object.freeze(['--include-partial-messages', '--forward-subagent-text', '--include-hook-events', '--fallback-model', '--name', '--agent', '--safe-mode', '--chrome']);
// A conversation's name as Claude Code shows it (--name): one line, not too long.
const NAME_MAX = 100;
/** @param {unknown} v */
const cleanName = v => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '');

// A conversation's --mcp-config, in the temp folder (yours alone). null if it
// can't be written: the definitions then go on the command line as before.
/** @param {object} config @returns {string | null} */
function writeConfig(config) {
  const file = path.join(os.tmpdir(), `shellby-mcp-${randomUUID()}.json`);
  try { fs.writeFileSync(file, JSON.stringify(config), { mode: 0o600, flag: 'wx' }); return file; } catch { return null; }
}
/** @param {string | null} file */
const removeFile = file => { if (file) fs.rm(file, { force: true }, () => {}); };

// The hooks Shellby registers with initialize: steering, and the work hook on
// every tool that changes files. Hooks are fixed for the life of the process,
// and what watches work (beforeWork) comes and goes while it runs (copies
// turned on in Settings mid-conversation, say), so the hook is always there and
// answers "go ahead" while nothing watches (control.js answerHook): one
// round trip over stdin, like the steer hook's. scripts/cli-compat.js sends the same.
// everyTool: Engineer mode is on (wiring/engineer.js), and its gate sees every
// tool call, an MCP server's included, not only the ones that change files.
function initHooks({ everyTool = false } = {}) {
  const steerAt = [{ matcher: '.*', hookCallbackIds: [STEER_HOOK], timeout: STEER_TIMEOUT_S }];
  return {
    PreToolUse: [{ matcher: everyTool ? '.*' : WORK_TOOLS, hookCallbackIds: [WORK_HOOK] }],
    PostToolUse: steerAt,
    PostToolUseFailure: steerAt,
  };
}

// Whether a hook Claude Code reports running (hook_started's hook_name) is one
// of Shellby's own callbacks above, which run on every tool call and are nobody's
// business: the "Running hook…" line is for yours and your plugins'. Claude Code
// 2.1.303 reports no callback hooks at all; this covers a CLI that names them
// "<event>:<matcher>" the way it names script hooks, or by their callback id.
const OWN_HOOK_NAMES = new Set([
  `PostToolUse:.*`, `PostToolUseFailure:.*`, `PreToolUse:${WORK_TOOLS}`, `PreToolUse:.*`, WORK_HOOK, STEER_HOOK,
  `PostToolUse:${STEER_HOOK}`, `PostToolUseFailure:${STEER_HOOK}`, `PreToolUse:${WORK_HOOK}`,
]);
/** @param {string} name */
const isOwnHook = name => OWN_HOOK_NAMES.has(name) || /^shellby-/.test(name.split(':').pop() || '');

const args = {
  buildArgs() {
    const args = [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--permission-prompt-tool', 'stdio',
      // Each message echoed back as Claude reads it: how a steer is known to have landed.
      '--replay-user-messages',
      '--permission-mode', CLI_MODE[this.mode] || 'default',
      // Lets the user switch into Autonomous mid-conversation; it has no effect
      // unless that mode is actually selected.
      '--allow-dangerously-skip-permissions',
    ];
    if (this.systemNote) args.push('--append-system-prompt', this.systemNote);
    if (this.model) args.push('--model', this.model);
    if (EFFORTS.includes(this.effort)) args.push('--effort', this.effort);
    if (this.outputStyle) args.push('--settings', JSON.stringify({ outputStyle: this.outputStyle }));
    // The rest only when this Claude Code takes them (OPTIONAL_FLAGS).
    const can = flag => !this.remoteHost && !!this.supports?.(flag);
    // The reply as it's written, and what each helper says, not only its tool calls.
    if (can('--include-partial-messages')) args.push('--include-partial-messages');
    if (can('--forward-subagent-text')) args.push('--forward-subagent-text');
    // How each hook ran, for the note when one fails (stream.js hookFailedOf).
    if (can('--include-hook-events')) args.push('--include-hook-events');
    if (this.fallbackModel && this.fallbackModel !== this.model && can('--fallback-model')) args.push('--fallback-model', this.fallbackModel);
    if (this.chrome && can('--chrome')) args.push('--chrome');
    if (this.safeMode && can('--safe-mode')) args.push('--safe-mode');
    if (this.agent && can('--agent')) args.push('--agent', this.agent);
    const name = cleanName(this.nameOf?.());
    if (name && can('--name')) args.push('--name', name);
    // The crab's own tools are allowed outright: they can't run anything or
    // change anything that matters, so a permission card for each would be noise.
    const allowed = [...(this.allowedTools || []), ...(this.mcp ? [`mcp__${crabmcp.SERVER}`] : [])];
    if (allowed.length) args.push('--allowedTools', allowed.join(','));
    const mcpConfig = this.fullMcpConfig();
    if (this.mcpConfig) args.push('--strict-mcp-config', '--mcp-config', this.mcpConfigFile || JSON.stringify(mcpConfig));
    else if (this.mcpConfigFile) args.push('--mcp-config', this.mcpConfigFile); // the gateway's key is in it: never on the command line
    else if (mcpConfig) args.push('--mcp-config', JSON.stringify(mcpConfig));
    if (this.sessionId) {
      args.push('--resume', this.sessionId);
      if (this.resumeAt) args.push(`--resume-session-at=${this.resumeAt}`, '--fork-session');
    }
    return args;
  },

  // The MCP servers this process loads beyond the usual ones: a routine's or
  // workflow step's own (strict), with the crab's in-app server alongside.
  // The connectors gateway (extraServers) only ever beside the usual ones, never a strict set.
  fullMcpConfig() {
    const extra = this.extraServers || null;
    if (!this.mcp && !extra) return this.mcpConfig;
    return { ...(this.mcpConfig || {}), mcpServers: { ...(this.mcpConfig?.mcpServers || {}), ...(extra || {}), ...(this.mcp ? crabmcp.servers() : {}) } };
  },
};

module.exports = { args, EFFORTS, OPTIONAL_FLAGS, WORK_HOOK, STEER_HOOK, STEER_TIMEOUT_S, TODO_TOOLS_ENV, sessionEnv, writeConfig, removeFile, initHooks, isOwnHook };
