// "Check the connection": claude doctor's API connectivity section, read.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { connectivityOf } = require('../src/main/claude/doctor');

// As Claude Code 2.1.331 prints it (trimmed).
const doctor = lines => [
  'Claude Code doctor',
  '',
  'Running: npm-global (2.1.331)',
  'Auto-updates: enabled',
  '',
  'API connectivity',
  ...lines,
  '',
  'Remote Control',
  'Control this session from claude.ai/code or the Claude mobile app',
].join('\r\n');

const ENV_LINE = '- ANTHROPIC_BASE_URL: not set · NODE_EXTRA_CA_CERTS: not set · CLAUDE_CODE_CLIENT_CERT: not set';

test('both hosts answered: reached, with the section and nothing after it', () => {
  const r = connectivityOf(doctor([
    '- API (api.anthropic.com): answered HTTP 200 in 94 ms',
    '- Sign-in (platform.claude.com): answered HTTP 200 in 124 ms',
    ENV_LINE,
  ]));
  assert.equal(r.found, true);
  assert.equal(r.ok, true);
  assert.deepEqual(r.lines, [
    'API (api.anthropic.com): answered HTTP 200 in 94 ms',
    'Sign-in (platform.claude.com): answered HTTP 200 in 124 ms',
    ENV_LINE.slice(2),
  ]);
});

test('a 401 is still an answer; a proxy 407, a 5xx or an error is not', () => {
  const two = second => connectivityOf(doctor(['- API (api.anthropic.com): answered HTTP 401 in 80 ms', second])).ok;
  assert.equal(two('- Sign-in (platform.claude.com): answered HTTP 200 in 90 ms'), true);
  assert.equal(two('- Sign-in (platform.claude.com): answered HTTP 407 in 90 ms'), false);
  assert.equal(two('- Sign-in (platform.claude.com): answered HTTP 502 in 90 ms'), false);
  assert.equal(two('- Sign-in (platform.claude.com): getaddrinfo ENOTFOUND platform.claude.com'), false);
});

test('not tested (only the reason) is found but not reached', () => {
  const r = connectivityOf(doctor(['- Not tested: CLAUDE_CODE_USE_BEDROCK is set']));
  assert.equal(r.found, true);
  assert.equal(r.ok, false);
  assert.deepEqual(r.lines, ['Not tested: CLAUDE_CODE_USE_BEDROCK is set']);
});

test('an older Claude Code, or nothing at all, has no section', () => {
  assert.deepEqual(connectivityOf('Claude Code doctor\nRunning: 2.1.300\n'), { found: false, ok: false, lines: [] });
  assert.deepEqual(connectivityOf(undefined), { found: false, ok: false, lines: [] });
});

test('long lines are cut and only the first few kept', () => {
  const many = Array.from({ length: 10 }, (_, i) => `- Host${i} (h${i}.example): answered HTTP 200 in ${'9'.repeat(300)} ms`);
  const r = connectivityOf(doctor(many));
  assert.equal(r.lines.length, 6);
  assert.ok(r.lines.every(l => l.length <= 200));
});

// The other half of a proxy problem: asking Claude Code for uncompressed replies.
const { claudeEnv, setUncompressedReplies, UNCOMPRESSED_ENV } = require('../src/main/claude/cli');

test('uncompressed replies: the variable goes in only when asked for', () => {
  assert.equal(UNCOMPRESSED_ENV, 'CLAUDE_CODE_DISABLE_RESPONSE_COMPRESSION');
  assert.equal(claudeEnv({ PATH: 'x' }, { plainReplies: false })[UNCOMPRESSED_ENV], undefined);
  assert.equal(claudeEnv({ PATH: 'x' }, { plainReplies: true })[UNCOMPRESSED_ENV], '1');
  // The setting is what every launch reads by default.
  setUncompressedReplies(true);
  try { assert.equal(claudeEnv({ PATH: 'x' })[UNCOMPRESSED_ENV], '1'); } finally { setUncompressedReplies(false); }
  assert.equal(claudeEnv({ PATH: 'x' })[UNCOMPRESSED_ENV], undefined);
  // One the PC already set is left alone when the setting is off.
  assert.equal(claudeEnv({ PATH: 'x', [UNCOMPRESSED_ENV]: '1' })[UNCOMPRESSED_ENV], '1');
});

// A damaged ~/.claude.json would make every `claude -p` Shellby starts exit.
const { terminalEnv, RESTORE_CONFIG_ENV } = require('../src/main/claude/cli');

test('restore from backup: on for every Claude Code Shellby starts, unless this PC says otherwise', () => {
  assert.equal(RESTORE_CONFIG_ENV, 'CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP');
  assert.equal(claudeEnv({ PATH: 'x' }, { onlyPlan: false })[RESTORE_CONFIG_ENV], '1');
  assert.equal(claudeEnv({ PATH: 'x' }, { onlyPlan: true })[RESTORE_CONFIG_ENV], '1');
  assert.equal(claudeEnv({ PATH: 'x', [RESTORE_CONFIG_ENV]: '0' })[RESTORE_CONFIG_ENV], '0', 'a value the PC set wins');
});

test('restore from backup: a terminal hand-off gets only what the PC set', () => {
  assert.equal(terminalEnv({ PATH: 'x' }, { onlyPlan: false })[RESTORE_CONFIG_ENV], undefined);
  assert.equal(terminalEnv({ PATH: 'x', [RESTORE_CONFIG_ENV]: '1' }, { onlyPlan: false })[RESTORE_CONFIG_ENV], '1');
});
