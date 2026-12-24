// A conversation feed's words and decisions (src/renderer/panel/feed-logic.js):
// marks, the result line, verdicts, diffs, branch notes and helper lanes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/renderer/panel/feed-logic');

const compact = n => `${Math.round(n / 1000)}k`;

test('markFor words the notes Shellby leaves in a feed, with their glyphs', () => {
  assert.deepEqual(F.markFor({ kind: 'moved', branch: 'shellby/x', base: 'main' }, compact),
    { icon: '⑂', text: 'Moved into its own copy before changing anything: branch shellby/x (from main)' });
  assert.equal(F.markFor({ kind: 'moved', branch: 'shellby/x', base: 'main', left: 'feat/done' }, compact).text,
    "Moved into its own copy before changing anything: branch shellby/x (from main). Your checkout was on feat/done, already all in main, so it's on main now");
  assert.match(F.markFor({ kind: 'moved', branch: 'shellby/x', base: 'feat/done', stuck: 'feat/done is already in main, but x' }, compact).text,
    /\(from feat\/done\)\. feat\/done is already in main, but x$/);
  assert.equal(F.markFor({ kind: 'home', commits: 1, base: 'main' }, compact).text, 'Brought home: 1 commit merged into main');
  assert.equal(F.markFor({ kind: 'home', commits: 3, base: 'dev' }, compact).text, 'Brought home: 3 commits merged into dev');
  assert.equal(F.markFor({ kind: 'phone' }, compact).icon, '📱');
  assert.match(F.markFor({ kind: 'phone', mode: 'ask' }, compact).text, /in Ask first/);
  assert.match(F.markFor({ kind: 'phone', mode: 'autonomous' }, compact).text, /in Autonomous$/);
  assert.equal(F.markFor({ kind: 'fresh' }, compact).icon, '↻');
  assert.match(F.markFor({ kind: 'cleared' }, compact).text, /^Cleared\. .*\/export/);
});

test('markFor says when a pull request kept its old description', () => {
  const mark = { kind: 'shipped', existing: true, number: 7, repo: 'me/crab', base: 'main' };
  assert.equal(F.markFor(mark, compact).text, 'Pushed the new work to pull request #7 on me/crab, into main');
  assert.match(F.markFor({ ...mark, stale: true }, compact).text, /GitHub didn't take the new description/);
});

test('markFor says what a push took in from the remote first', () => {
  assert.equal(F.markFor({ kind: 'pushed', branch: 'main', remote: 'origin', commits: 2 }, compact).text, 'Pushed main to origin: 2 commits');
  assert.equal(F.markFor({ kind: 'pushed', branch: 'main', remote: 'origin', commits: 1, pulled: 4 }, compact).text, 'Pushed main to origin: 1 commit, after taking in 4 from origin');
});

test('markFor tells an automatic compaction from yours, with the size it was', () => {
  assert.equal(F.markFor({ kind: 'compacted', trigger: 'auto', preTokens: 150000 }, compact).text, 'Claude Code compacted the conversation to make room (it was 150k tokens)');
  assert.equal(F.markFor({ kind: 'compacted', trigger: 'manual' }, compact).text, 'Compacted the conversation');
  assert.equal(F.markFor({ kind: 'compacted', trigger: 'idle', preTokens: 240000 }, compact).text, 'Compacted the conversation while it sat idle, before its cache ran out (it was 240k tokens)');
});

test('markFor counts the files a rewind put back', () => {
  assert.equal(F.markFor({ kind: 'rewound', conversation: false, restored: 1 }, compact).text, 'Rewound the code: put 1 file back');
  assert.equal(F.markFor({ kind: 'rewound', conversation: false }, compact).text, 'Rewound the code: put 0 files back');
  assert.equal(F.markFor({ kind: 'rewound', code: true, restored: 2 }, compact).text, 'Rewound to an earlier message, and put 2 files back');
  assert.equal(F.markFor({ kind: 'rewound' }, compact).text, 'Rewound to an earlier message');
});

test('markFor has nothing for kinds it does not draw', () => {
  assert.equal(F.markFor({ kind: 'text' }, compact), null);
});

test('trimmedLine counts the hidden steps', () => {
  assert.equal(F.trimmedLine(1), '1 earlier step hidden — the full conversation is in History.');
  assert.match(F.trimmedLine(2400), /^2[,.  ]?400 earlier steps hidden/);
});

test('shellName names the terminal it carried on in', () => {
  assert.equal(F.shellName('wt'), 'Windows Terminal');
  assert.equal(F.shellName('pwsh7'), 'a terminal');
});

test('branchedFrom says where a branch split off and what its files are', () => {
  assert.deepEqual(F.branchedFrom({ at: 'after', text: 'Hi', shared: true }), { where: 'after its reply to "Hi"', files: "It shares the original's folder, so changes either makes, the other sees." });
  assert.equal(F.branchedFrom({ at: 'before', text: 'Hi', branch: 'b', filesNow: true }).files, 'Its own copy on b, with the files as they were in the original when it branched.');
  assert.equal(F.branchedFrom({ text: 'Hi', branch: 'b', approx: true }).files, 'Its own copy on b, with the files exactly as they were then (as near as Shellby can tell).');
  assert.deepEqual(F.branchedFrom({ text: 'Hi' }), { where: 'just before "Hi"', files: '' });
  assert.equal(F.branchedOffWhere({ at: 'after', text: 'Go' }), 'from after the reply to "Go"');
  assert.equal(F.branchedOffWhere({ text: 'Go' }), 'from just before "Go"');
});

test('compareHead counts the differing files, including those not listed', () => {
  assert.equal(F.compareHead('Other', { same: true }), 'Same files as "Other"');
  assert.equal(F.compareHead('Other', { files: [{}], more: 0 }), '1 file differ from "Other"');
  assert.equal(F.compareHead('Other', { files: [{}, {}], more: 3 }), '5 files differ from "Other"');
});

test('whoWord says which try changed a file since they split', () => {
  assert.equal(F.whoWord('mine'), 'changed here');
  assert.equal(F.whoWord('theirs'), 'changed there');
  assert.equal(F.whoWord('both'), 'both changed');
  assert.equal(F.whoWord(null), '');
});

test('tryLine puts how a try went on one line', () => {
  const duration = ms => `${ms / 1000}s`;
  assert.equal(F.tryLine({ turns: 1, ms: 4000, checks: { status: 'pass', failing: 0 } }, duration), '1 turn · 4s · ✅ checks pass');
  assert.equal(F.tryLine({ turns: 3, ms: 0, checks: { status: 'fail', failing: 2 } }, duration), '3 turns · ❌ 2 failing');
  assert.equal(F.tryLine({ turns: 2, ms: 0, checks: null }, duration), '2 turns · tests not run');
  assert.equal(F.tryLine(null, duration), '');
});

test('combinePrompt points at the other try and keeps every change here', () => {
  const p = F.combinePrompt({ title: 'Other', path: 'C:\\copy', branch: 'shellby/x-123456', files: ['a.js', 'b.js'] });
  assert.match(p, /"Other", works in C:\\copy on branch shellby\/x-123456/);
  assert.match(p, /the files that differ: a\.js, b\.js\)/);
  assert.match(p, /make every change here, never in its folder/);
  assert.match(F.combinePrompt({ title: 'O', path: 'C:\\c', files: [], more: 0 }), /^Another try at this, "O", works in C:\\c\. Compare it with this one, decide/);
});

test('suggestionLabel names the always button after the rule it saves', () => {
  assert.equal(F.suggestionLabel({ type: 'setMode', mode: 'acceptEdits' }), 'Allow all edits');
  assert.equal(F.suggestionLabel({ type: 'setMode', mode: 'plan' }), 'Switch to plan');
  assert.equal(F.suggestionLabel({ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] }), 'Always allow Bash(npm test:*)');
  assert.equal(F.suggestionLabel({ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'x'.repeat(30) }] }), `Always allow Bash(${'x'.repeat(22)}…)`);
  assert.equal(F.suggestionLabel({ type: 'addRules', rules: [{ toolName: 'WebFetch' }] }), 'Always allow WebFetch');
  assert.equal(F.suggestionLabel({ type: 'addDirectories' }), 'Always allow this folder');
  assert.equal(F.suggestionLabel(undefined), 'Always allow');
});

test('modeAfterPlan follows Claude Code into edits, never into autonomous, else ask', () => {
  assert.equal(F.modeAfterPlan([{ type: 'setMode', mode: 'acceptEdits' }]), 'acceptEdits');
  assert.equal(F.modeAfterPlan([{ type: 'setMode', mode: 'bypassPermissions' }]), null);
  assert.equal(F.modeAfterPlan([{ type: 'addRules' }]), 'ask');
  assert.equal(F.modeAfterPlan(undefined), 'ask');
});

test('decisionVerdict words the decision and colours a cancel as a deny', () => {
  assert.deepEqual(F.decisionVerdict('always'), { text: '→ Always allowed', tone: 'allow' });
  assert.deepEqual(F.decisionVerdict('allow', 'phone'), { text: '→ Allowed from your phone', tone: 'allow' });
  assert.deepEqual(F.decisionVerdict('deny', 'deck'), { text: '→ Denied from the Stream Deck', tone: 'deny' });
  assert.deepEqual(F.decisionVerdict('cancelled'), { text: '→ Cancelled', tone: 'deny' });
  assert.deepEqual(F.decisionVerdict('later'), { text: '→ later', tone: 'allow' });
});

test('questionVerdict shows the answers given, or why there are none', () => {
  assert.deepEqual(F.questionVerdict('allow', { a: 'Yes', b: 'Blue' }), { text: '→ Yes · Blue', tone: 'allow' });
  assert.deepEqual(F.questionVerdict('deny', null), { text: '→ Skipped', tone: 'deny' });
  assert.deepEqual(F.questionVerdict('cancelled', { a: 'Yes' }), { text: '→ Not answered', tone: 'allow' });
  assert.deepEqual(F.questionVerdict('allow', undefined), { text: '→ Answered', tone: 'deny' });
});

test('resultLabel says done, stopped, an error, or what a turn left running', () => {
  assert.deepEqual(F.resultLabel({ ok: true }), { label: 'done', waiting: null });
  assert.deepEqual(F.resultLabel({ ok: false }), { label: 'ended with an error', waiting: null });
  assert.deepEqual(F.resultLabel({ ok: true, interrupted: true, waiting: ['x'] }), { label: 'stopped', waiting: null });
  assert.equal(F.resultLabel({ ok: true, waiting: ['npm run dev'] }).label, 'waiting on npm run dev');
  assert.equal(F.resultLabel({ ok: true, waiting: ['a', 'b'] }).label, 'waiting on 2 background tasks');
});

// The footer under a turn: SB.compact / SB.duration stand-ins.
const fmt = { compact: n => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)), duration: ms => `${Math.round(ms / 1000)}s` };
const costAt = (o = {}) => ({ tokens: 44000, read: 0, share: 2, effort: 'medium', thinking: 61, contextPct: 7, contextBefore: 4, compactedFrom: null, contextLevel: '', ...o });

test('sounding: a quick reply says one step, and how much of the conversation it took', () => {
  const v = F.sounding({ ok: true, durationMs: 15000, turns: 1, cost: costAt() }, fmt);
  assert.equal(v.word, 'Done');
  assert.deepEqual(v.soft, ['15s', '1 step']);
  assert.deepEqual(v.effort, { lit: 2, of: 5, name: 'medium' });
  assert.deepEqual(v.bar, { past: 4, added: 3, freedTo: null });
  assert.equal(v.full, '7% full');
  assert.deepEqual(v.change, { kind: 'plus', text: '+3' });
  assert.equal(v.tokens, '44k');
  assert.equal(v.meter, '7% of the conversation used, 3% by this reply');
  assert.match(v.details, /^44k new tokens, about 2% of your 5-hour window\. Medium effort, 61 tokens of thinking\. This reply took 3% of the conversation's room; 93% is left\.$/);
  assert.deepEqual(v.receipt, [
    { num: '44k', text: 'new tokens, at full price, about 2% of your 5-hour window' },
    { num: '61', text: 'tokens of thinking, at Medium effort' },
    { num: '3%', text: "of the conversation's room used by this reply; 93% is left" },
  ]);
});

test('sounding: steps and helpers are counted in words, and past 60% or 80% it says so', () => {
  const helpers = [{ id: 'a', tokens: 70000 }, { id: 'b', tokens: 50000 }];
  const v = F.sounding({ ok: true, durationMs: 252000, turns: 23, cost: costAt({ helpers, contextPct: 72, contextBefore: 58, contextLevel: 'filling' }) }, fmt);
  assert.deepEqual(v.soft, ['252s', '23 steps', '2 helpers']);
  assert.equal(v.level, 'filling');
  assert.match(v.details, /2 helpers used 120k of them, in their own context/);
  assert.deepEqual(v.receipt.find(r => r.num === '120k'), { num: '120k', text: "of them used by 2 helpers, in their own context, so they don't fill this one" });
  assert.equal(F.sounding({ ok: true, cost: costAt({ contextLevel: 'crowded' }) }, fmt).level, 'crowded');
});

test('sounding: after a compact the bar shrinks and says what it freed', () => {
  const v = F.sounding({ ok: true, cost: costAt({ contextPct: 18, contextBefore: 14, compactedFrom: 86 }) }, fmt);
  assert.deepEqual(v.bar, { past: 14, added: 4, freedTo: 86 });
  assert.deepEqual(v.change, { kind: 'freed', text: 'compacted from 86%' });
  assert.equal(v.meter, '18% of the conversation used, down from 86% after a compact');
  assert.match(v.details, /freed 68% of its room\.$/);
});

test("sounding: an old turn without a starting point shows how full, but no +N", () => {
  const v = F.sounding({ ok: true, cost: costAt({ contextBefore: undefined, compactedFrom: undefined, contextLevel: undefined }) }, fmt);
  assert.deepEqual(v.bar, { past: 7, added: 0, freedTo: null });
  assert.equal(v.change, null);
  assert.equal(v.level, '');
  assert.match(v.details, /The conversation is 7% full\.$/);
  // ...and one from before Shellby kept the context at all: no bar, just the tokens.
  const older = F.sounding({ ok: true, cost: costAt({ contextPct: null }) }, fmt);
  assert.equal(older.bar, null);
  assert.equal(older.full, null);
  assert.equal(older.tokens, '44k');
});

test("sounding: a turn saved before levels were kept gets its level from the % at main's own marks", () => {
  const { SOON_PCT } = require('../src/main/turncost');
  const { CROWDED_PCT } = require('../src/main/context');
  const old = p => F.sounding({ ok: true, cost: costAt({ contextPct: p, contextBefore: undefined, contextLevel: undefined }) }, fmt);
  assert.deepEqual([old(SOON_PCT - 1).level, old(SOON_PCT).level, old(CROWDED_PCT - 1).level, old(CROWDED_PCT).level], ['', 'filling', 'filling', 'crowded']);
  assert.equal(old(85).meter, '85% of the conversation used: getting crowded');
});

test("sounding: a reading lower than where the turn began, with no compact, claims no share", () => {
  const v = F.sounding({ ok: true, cost: costAt({ contextPct: 5, contextBefore: 30 }) }, fmt);
  assert.deepEqual(v.bar, { past: 5, added: 0, freedTo: null });
  assert.equal(v.change, null);
  assert.equal(v.meter, '5% of the conversation used');
  assert.match(v.details, /The conversation is 5% full\.$/);
});

test('sounding: stopped, failed, waiting and costless turns', () => {
  assert.equal(F.sounding({ ok: true, interrupted: true }, fmt).state, 'stopped');
  const failed = F.sounding({ ok: false }, fmt);
  assert.deepEqual([failed.state, failed.word], ['failed', 'Ended with an error']);
  const waiting = F.sounding({ ok: true, waiting: ['npm run dev'] }, fmt);
  assert.deepEqual([waiting.state, waiting.word], ['waiting', 'Waiting on npm run dev']);
  assert.match(waiting.title, /still running/);
  // A local command: no calls, so no bar, no tokens and nothing to open.
  const local = F.sounding({ ok: true, durationMs: 0, turns: 0 }, fmt);
  assert.deepEqual([local.bar, local.tokens, local.details, local.effort, local.soft], [null, null, null, null, []]);
  // Auto effort lights nothing.
  assert.equal(F.sounding({ ok: true, cost: costAt({ effort: '' }) }, fmt).effort, null);
});

test('diffRows drops file headers and classes each line', () => {
  const patch = [
    'diff --git a/x.js b/x.js', 'index 1..2 100644', '--- a/x.js', '+++ b/x.js',
    '@@ -1,2 +1,2 @@', ' same', '-old', '+new', '\\ No newline at end of file', '',
  ].join('\n');
  assert.deepEqual(F.diffRows(patch), [
    { cls: 'hunk', text: '@@ -1,2 +1,2 @@' }, { cls: 'ctx', text: ' same' }, { cls: 'del', text: '-old' },
    { cls: 'add', text: '+new' }, { cls: 'meta', text: '\\ No newline at end of file' },
  ]);
});

test('diffRows keeps a removed line that looks like a header inside a hunk', () => {
  const rows = F.diffRows('@@ -1 +1 @@\n--- a note\n+++ another');
  assert.deepEqual(rows.map(r => r.cls), ['hunk', 'del', 'add']);
});

test('diffRows gives an empty line a space and stops at four thousand lines', () => {
  assert.deepEqual(F.diffRows('@@ x @@\n\nctx'), [{ cls: 'hunk', text: '@@ x @@' }, { cls: 'ctx', text: ' ' }, { cls: 'ctx', text: 'ctx' }]);
  assert.equal(F.diffRows(`@@ x @@\n${'+a\n'.repeat(5000)}`).length, 4000);
  assert.deepEqual(F.diffRows(''), [{ cls: 'ctx', text: ' ' }]);
});

test('laneMeta lists tools, tokens and time, leaving out what is not known', () => {
  const fmt = { compact, duration: ms => `${ms / 1000}s` };
  assert.equal(F.laneMeta({ toolUses: 1, tokens: 12000 }, 3000, fmt), '1 tool · 12k tok · 3s');
  assert.equal(F.laneMeta({ toolUses: 4 }, 1000, fmt), '4 tools · 1s');
  assert.equal(F.laneMeta(null, 2000, fmt), '2s');
});

test('laneFirstLine is the first line with words, without markdown, at most 120 characters', () => {
  assert.equal(F.laneFirstLine('\n\n## **Found** it\nmore'), 'Found it');
  assert.equal(F.laneFirstLine(`${'x'.repeat(200)}`).length, 120);
  assert.equal(F.laneFirstLine('\n#\n'), null);
});

test('notes on a plan go back as one message: each quoted line, its note, anything else, and what to do', () => {
  const m = F.planNotesMessage([{ quote: '2. Add a   cache\nlayer', note: ' Skip the cache. ' }, { quote: '', note: 'Name the branch fix/parser' }, { quote: 'x', note: '   ' }], ' Keep it small ');
  assert.equal(m, [
    'The user read your plan and wants it revised before anything changes.',
    'Their notes on it:',
    '> 2. Add a cache layer\nSkip the cache.',
    'Name the branch fix/parser',
    'And overall: Keep it small',
    'Revise the plan with these in mind and present it again for approval.',
  ].join('\n\n'));
  assert.equal(F.planNotesMessage([], '  '), null, 'nothing to say: nothing sent');
  assert.match(F.planNotesMessage(null, 'Smaller, please'), /What they said: Smaller, please/);
  const long = F.planNotesMessage([{ quote: 'q'.repeat(500), note: 'n'.repeat(5000) }]);
  assert.ok(long.length <= 3800 && long.endsWith('…'));
  assert.ok(long.includes(`> ${'q'.repeat(159)}…`), 'a long line is quoted short');
});

test('quizWorthy: a quiz is offered on turns of a real size, the same mark main checks', () => {
  assert.equal(F.QUIZ_MIN_LINES, require('../src/main/quiz').MIN_LINES);
  assert.equal(F.quizWorthy({ added: 20, removed: 10 }), true);
  assert.equal(F.quizWorthy({ added: 3, removed: 1 }), false);
  assert.equal(F.quizWorthy({}), false);
});

test('quizResult: all right, a pass, and a nudge to read the diff', () => {
  assert.match(F.quizResult(3, 3), /^All 3 right/);
  assert.match(F.quizResult(2, 3), /^2 of 3 right\. Worth a look/);
  assert.match(F.quizResult(0, 3), /read through the diff/);
});

test("a helper's lane shows its share of the window once known, and says what it spent", () => {
  const fmt = { compact: n => `${Math.round(n / 1000)}k`, duration: ms => `${ms / 1000}s` };
  assert.equal(F.laneMeta({ toolUses: 2, tokens: 12000, share: '~2%' }, 3000, fmt), '2 tools · 12k tok · ~2% · 3s');
  assert.equal(F.laneCostTitle({ tokens: 9000, read: 40000, shareText: '~2%' }, fmt.compact), 'This helper sent and wrote 9k new tokens, and re-read 40k from the prompt cache.\nAbout 2% of your 5-hour window (an estimate).');
  assert.equal(F.laneCostTitle({ tokens: 9000, read: 0, shareText: '<1%' }, fmt.compact), 'This helper sent and wrote 9k new tokens.\nUnder 1% of your 5-hour window (an estimate).');
  assert.equal(F.laneCostTitle(null, fmt.compact), '');
});

test('storySteps: groups the diff rows by step, with each step\'s line counts', () => {
  const files = [{ path: 'a.js', added: 3, removed: 1 }, { path: 'b.js', added: 2, removed: 0 }, { path: 'c.js', added: 1, removed: 4 }];
  const steps = F.storySteps({ files, story: [{ title: 'Parser', files: ['a.js', 'b.js'] }, { title: 'Tests', files: ['c.js', 'gone.js'] }] });
  assert.deepEqual(steps.map(s => [s.title, s.files.map(f => f.path), s.added, s.removed]), [['Parser', ['a.js', 'b.js'], 5, 1], ['Tests', ['c.js'], 1, 4]]);
});

test('storySteps: no story, or one step left after trimming, shows the flat list', () => {
  const files = [{ path: 'a.js', added: 1, removed: 0 }];
  assert.equal(F.storySteps({ files }), null);
  assert.equal(F.storySteps({ files, story: [{ title: 'x', files: ['a.js'] }, { title: 'y', files: ['past-the-limit.js'] }] }), null);
});

test('a helper working away from this folder says where in a word, and more on hover', () => {
  assert.equal(F.laneIsolationText('worktree'), 'own copy');
  assert.equal(F.laneIsolationText('remote'), 'cloud');
  assert.match(F.laneIsolationTitle('worktree'), /own copy of the repository/);
  assert.equal(F.laneIsolationText('somewhere'), 'somewhere', 'a kind it does not know shows as itself');
});

test('the retry line says why, when and which attempt, with whatever it was given', () => {
  assert.equal(F.retryLine({ attempt: 2, max: 10, delayMs: 4000, status: 529 }), 'The API is busy, trying again in 4 s (attempt 2 of 10)…');
  assert.equal(F.retryLine({ attempt: 1, status: 429 }), 'Rate limited, trying again (attempt 1)…');
  assert.equal(F.retryLine({}), 'A request failed, trying again…');
});

test('the hook line names the hook, and the denials line each refused tool once, with what it reached for', () => {
  assert.equal(F.hookLine('PreToolUse:Bash'), 'Running hook PreToolUse:Bash…');
  assert.equal(F.hookLine(''), 'Running hook a hook…');
  assert.equal(F.denialsLine([{ toolName: 'Bash', toolUseId: 'tu_1', summary: 'rm -rf dist' }, { toolName: 'Edit', toolUseId: 'tu_2', summary: '' }]),
    'Claude was blocked from: Bash (rm -rf dist), Edit');
  const many = Array.from({ length: 7 }, (_, i) => ({ toolName: `Tool${i}`, toolUseId: `tu_${i}`, summary: '' }));
  assert.equal(F.denialsLine(many), 'Claude was blocked from: Tool0, Tool1, Tool2, Tool3, Tool4 and 2 more');
});

test('try again counts down whole seconds from ten, and reaches zero only when time is up', () => {
  assert.equal(F.RETRY_COUNTDOWN_MS, 10000);
  assert.equal(F.countdownSecs(F.RETRY_COUNTDOWN_MS), 10);
  assert.equal(F.countdownSecs(9001), 10, 'part of a second still shows as that second');
  assert.equal(F.countdownSecs(9000), 9);
  assert.equal(F.countdownSecs(1), 1);
  assert.equal(F.countdownSecs(0), 0);
  assert.equal(F.countdownSecs(-250), 0, 'a late tick never goes negative');
});

test('try again asks Claude to retry what was blocked', () => {
  assert.equal(F.retryPrompt([{ toolName: 'Write', summary: 'src/a.js' }, { toolName: 'Bash', summary: '' }]),
    'That was blocked: Write (src/a.js), Bash. Try it again.');
});

test('blockingRule finds the deny rule that refused a step, in Claude Code rule syntax', () => {
  const where = { cwd: 'C:\\proj', home: 'C:\\Users\\me' };
  const rule = (r, path = 'C:\\proj\\.claude\\settings.local.json', list = 'deny') => ({ list, rule: r, path, scope: 'local' });
  const write = target => ({ toolName: 'Write', target });
  const key = 'C:\\proj\\src\\main\\claude\\api-key.js';

  assert.equal(F.blockingRule(write(key), [rule('Write(api-key.js)')], where)?.rule, 'Write(api-key.js)', 'a bare name matches at any depth');
  assert.equal(F.blockingRule(write(key), [rule('Edit(src/**)')], where)?.rule, 'Edit(src/**)', 'Edit rules cover Write, relative to where Claude runs');
  assert.equal(F.blockingRule(write(key), [rule('Edit(/src/main/**)')], where)?.rule, 'Edit(/src/main/**)', '/ is the settings file\'s project');
  assert.equal(F.blockingRule(write(key), [rule('Write(//c/proj/src/**)')], where)?.rule, 'Write(//c/proj/src/**)', '// is the whole disk');
  assert.equal(F.blockingRule(write('C:\\Users\\me\\.ssh\\id'), [rule('Read(~/.ssh/**)'), rule('Edit(~/.ssh/**)')], where)?.rule, 'Edit(~/.ssh/**)', '~ is home; Read rules don\'t block writes');
  assert.equal(F.blockingRule(write(key), [rule('Write')], where)?.rule, 'Write', 'a whole tool');
  assert.equal(F.blockingRule(write(key), [rule('Write(src/*.js)'), rule('Write(other/**)')], where), null, '* stays in one folder');
  assert.equal(F.blockingRule(write(key), [rule('Write(api-key.js)', undefined, 'allow')], where), null, 'only deny rules');
  assert.equal(F.blockingRule({ toolName: 'Write' }, [rule('Write(api-key.js)')], where), null, 'no target, no path match');

  const bash = target => ({ toolName: 'Bash', target });
  assert.equal(F.blockingRule(bash('git push --force origin'), [rule('Bash(git push:*)')], where)?.rule, 'Bash(git push:*)');
  assert.equal(F.blockingRule(bash('git pull'), [rule('Bash(git push:*)')], where), null);
  assert.equal(F.blockingRule(bash('rm -rf dist'), [rule('Bash(rm * dist)')], where)?.rule, 'Bash(rm * dist)');
  assert.equal(F.blockingRule(bash('npm test'), [rule('Bash(npm)')], where), null, 'without :* or * it is the exact command');

  const fetch = target => ({ toolName: 'WebFetch', target });
  assert.equal(F.blockingRule(fetch('https://api.example.com/x'), [rule('WebFetch(domain:*.example.com)')], where)?.rule, 'WebFetch(domain:*.example.com)');
  assert.equal(F.blockingRule(fetch('https://example.org/'), [rule('WebFetch(domain:example.com)')], where), null);
  assert.equal(F.blockingRule({ toolName: 'mcp__github__push' }, [rule('mcp__github')], where)?.rule, 'mcp__github');
});

test('a failed hook leaves a mark naming it', () => {
  assert.equal(F.markFor({ kind: 'hook-failed', name: 'PreToolUse:Bash', outcome: 'error', exitCode: 2, text: 'blocked' }).text,
    'A hook failed: PreToolUse:Bash (exit 2). blocked');
  assert.equal(F.markFor({ kind: 'hook-failed', name: 'Stop', outcome: 'cancelled', exitCode: null, text: null }).text, 'A hook was cancelled: Stop');
});
