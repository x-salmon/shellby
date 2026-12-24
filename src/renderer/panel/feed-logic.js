// A conversation feed's words and decisions (feed.js and the files beside it
// draw them): the one-line marks Shellby leaves in a feed, a turn's result
// line, permission and question verdicts, a diff's lines, branch notes and a
// helper lane's meta. Pure, no DOM. Works in the browser and in Node (for tests).
(function (root) {
  const files = n => `${n} file${n === 1 ? '' : 's'}`;
  const commits = n => `${n} commit${n === 1 ? '' : 's'}`;

  // ------------------------------------------------------------ marks

  // The notes Shellby leaves in a feed that are a glyph and a line: { icon, text },
  // or null for any other kind. compact: SB.compact, for token counts.
  // Why a copy started where it did, when your checkout sat on a finished branch (worktrees.create).
  const movedAside = item => item.left ? `. Your checkout was on ${item.left}, already all in ${item.base}, so it's on ${item.base} now`
    : item.stuck ? `. ${item.stuck}` : '';

  // The mode the phone started it in. Marks from before this was kept don't say.
  const PHONE_MODE = {
    ask: ', in Ask first: he asks before he changes anything',
    smart: ', in Smart', acceptEdits: ', in Auto-edit', plan: ', in Plan only', autonomous: ', in Autonomous',
  };

  function markFor(item, compact) {
    switch (item.kind) {
      case 'wt-in':
        return { icon: '⑂', text: `Claude moved into a worktree of its own: branch ${item.branch}. Changes here are its.` };
      case 'wt-out':
        return { icon: '⑂', text: item.removed ? 'Claude left its worktree and removed it' : 'Claude left its worktree and kept it' };
      case 'moved':
        return { icon: '⑂', text: `Moved into its own copy before changing anything: branch ${item.branch} (from ${item.base})${movedAside(item)}` };
      case 'phone':
        return { icon: '📱', text: `Started from your phone${PHONE_MODE[item.mode] || ''}` };
      case 'home':
        return { icon: '↩', text: `Brought home: ${commits(item.commits)} merged into ${item.base}` };
      case 'home-wait':
        return { icon: '⋯', text: `Waiting its turn: another copy is coming home into ${item.base} first` };
      case 'pushed':
        return { icon: '⇡', text: `Pushed ${item.branch} to ${item.remote}: ${commits(item.commits)}${item.pulled ? `, after taking in ${item.pulled} from ${item.remote}` : ''}` };
      case 'shipped':
        return { icon: '🚀', text: `${item.existing ? 'Pushed the new work to' : item.draft ? 'Opened a draft' : 'Opened'} pull request #${item.number} on ${item.repo}, into ${item.base}${item.green ? ', tests green' : ''}${item.stale ? ". GitHub didn't take the new description, so it still shows the last ship" : ''}` };
      case 'compacted':
        return { icon: '⇣', text: `${item.trigger === 'auto' ? 'Claude Code compacted the conversation to make room'
          : item.trigger === 'idle' ? 'Compacted the conversation while it sat idle, before its cache ran out'
          : 'Compacted the conversation'}${item.preTokens ? ` (it was ${compact(item.preTokens)} tokens)` : ''}` };
      case 'fresh':
        return { icon: '↻', text: 'Started fresh: a new conversation picks up from the summary above' };
      case 'cleared':
        return { icon: '⌫', text: 'Cleared. Claude starts a new conversation with your next message. /export still has everything from before' };
      case 'rewound':
        return {
          icon: '↶',
          text: item.conversation === false ? `Rewound the code: put ${files(item.restored || 0)} back`
            : `Rewound to an earlier message${item.code && item.restored ? `, and put ${files(item.restored)} back` : ''}`,
        };
      // A pause Claude Code stopped waiting on (main's session/pause.js cancelledRequest).
      case 'paused':
        return { icon: '⏸', text: 'The pause ran out: Claude Code stopped waiting after 3 hours, so Claude carried on' };
      case 'hook-failed':
        return {
          icon: '⚠',
          text: `A hook ${item.outcome === 'cancelled' ? 'was cancelled' : 'failed'}: ${item.name}`
            + `${item.exitCode != null && item.outcome !== 'cancelled' ? ` (exit ${item.exitCode})` : ''}${item.text ? `. ${item.text}` : ''}`,
        };
      default:
        return null;
    }
  }

  /**
   * The busy line while Claude Code tries a failed API request again.
   * { attempt, max, delayMs, status } from the api_retry event, any of them null.
   */
  function retryLine(/** @type {{ attempt?: number | null, max?: number | null, delayMs?: number | null, status?: number | null }} */ { attempt, max, delayMs, status } = {}) {
    const code = status ?? 0;
    const why = code === 429 ? 'Rate limited' : code === 529 || (code >= 500 && code < 600) ? 'The API is busy' : 'A request failed';
    const which = attempt ? ` (attempt ${attempt}${max ? ` of ${max}` : ''})` : '';
    const ms = delayMs ?? 0;
    const wait = ms >= 1000 ? ` in ${Math.round(ms / 1000)} s` : '';
    return `${why}, trying again${wait}${which}…`;
  }

  // The busy line while a hook runs on the main thread.
  const hookLine = name => `Running hook ${name || 'a hook'}…`;

  // The quiet line under a turn that was refused tool calls: each tool once,
  // with what it was reaching for ("Bash (rm -rf dist)"), at most five spelled out.
  const MAX_DENIALS_SHOWN = 5;
  function denialsLine(denials = []) {
    const parts = denials.slice(0, MAX_DENIALS_SHOWN).map(d => (d.summary ? `${d.toolName} (${d.summary})` : d.toolName));
    const more = denials.length - parts.length;
    return `Claude was blocked from: ${parts.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  }

  // Try again under the denials line: what goes to Claude.
  function retryPrompt(denials = []) {
    const parts = denials.slice(0, MAX_DENIALS_SHOWN).map(d => (d.summary ? `${d.toolName} (${d.summary})` : d.toolName));
    return `That was blocked: ${parts.join(', ')}. Try it again.`;
  }

  // Try again presses itself after this long unless you hold it (hover, focus) or say Cancel.
  const RETRY_COUNTDOWN_MS = 10000;
  // The seconds on its countdown: 10 down to 1, then 0 when it's time.
  const countdownSecs = leftMs => (leftMs > 0 ? Math.ceil(leftMs / 1000) : 0);

  // ---- which deny rule blocked a denial (Claude Code's permission rule syntax)

  const EDIT_TOOLS = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
  const READ_TOOLS = /^(Read|Grep|Glob)$/;
  const SHELL_TOOLS = /^(Bash|PowerShell)$/;
  const slashes = p => String(p || '').replace(/\\/g, '/');
  const escapeRe = s => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');

  // A gitignore-style glob -> a regex over a whole path: ** any depth, * one name, ? one character.
  function globRe(glob, { dirs = true } = {}) {
    let re = '';
    for (let i = 0; i < glob.length; i++) {
      const c = glob[i];
      if (c === '*' && glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else if (c === '*') re += dirs ? '[^/]*' : '.*';
      else if (c === '?') re += dirs ? '[^/]' : '.';
      else re += escapeRe(c);
    }
    return re;
  }

  // Claude Code's file rule paths: //abs, ~/home, /relative to the settings
  // file's project, anything else relative to where Claude runs. A pattern with
  // no slash matches that name at any depth, as in .gitignore.
  function fileRuleMatches(spec, file, { cwd, home, base }) {
    const target = slashes(file).toLowerCase();
    let s = slashes(spec);
    let root;
    if (s.startsWith('//')) { s = s.slice(2); root = ''; if (/^[a-z]\//i.test(s)) s = `${s[0]}:${s.slice(1)}`; } // //c/Users -> c:/Users
    else if (s.startsWith('~/')) { root = slashes(home); s = s.slice(2); }
    else if (s.startsWith('/')) { root = slashes(base); s = s.slice(1); }
    else if (!s.includes('/')) return new RegExp(`(?:^|/)${globRe(s.toLowerCase())}(?:/.*)?$`).test(target);
    else { root = slashes(cwd); s = s.replace(/^\.\//, ''); }
    const full = (root ? `${root.replace(/\/+$/, '')}/${s}` : s).toLowerCase();
    return new RegExp(`^${globRe(full)}(?:/.*)?$`).test(target);
  }

  function shellRuleMatches(spec, command) {
    const cmd = String(command || '').trim();
    if (spec.endsWith(':*')) return cmd.startsWith(spec.slice(0, -2));
    if (spec.includes('*')) return new RegExp(`^${globRe(spec, { dirs: false })}$`).test(cmd);
    return cmd === spec;
  }

  function hostMatches(spec, url) {
    if (!spec.startsWith('domain:')) return false;
    let host;
    try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
    const want = spec.slice(7).toLowerCase();
    return want.startsWith('*.') ? host.endsWith(want.slice(1)) : host === want;
  }

  // One rule string against one denial. where: { cwd, home, base } for file rules.
  function ruleMatches(rule, denial, where) {
    const m = /^([^()]+?)(?:\((.*)\))?$/s.exec(String(rule || '').trim());
    if (!m) return false;
    const [, tool, spec] = m;
    const name = denial.toolName;
    if (tool.startsWith('mcp__') && spec === undefined) return name === tool || name.startsWith(`${tool.replace(/__\*$/, '')}__`);
    const sameTool = tool === name || (tool === 'Edit' && EDIT_TOOLS.test(name)) || (tool === 'Read' && READ_TOOLS.test(name));
    if (!sameTool) return false;
    if (spec === undefined || spec === '' || spec === '*') return true;
    if (!denial.target) return false;
    if (SHELL_TOOLS.test(name)) return shellRuleMatches(spec, denial.target);
    if (name === 'WebFetch') return hostMatches(spec, denial.target);
    if (EDIT_TOOLS.test(name) || READ_TOOLS.test(name)) return fileRuleMatches(spec, denial.target, where);
    return false;
  }

  /**
   * The first deny rule (claude/setup.js scanPermissions' rows) that blocks this
   * denial, or null: then a hook or the permission mode did it.
   * @param {{ toolName: string, target?: string }} denial
   * @param {{ list: string, rule: string, path: string }[]} rules
   * @param {{ cwd?: string, home?: string }} where
   */
  function blockingRule(denial, rules = [], { cwd = '', home = '' } = {}) {
    if (!denial?.toolName) return null;
    return rules.find(r => r.list === 'deny' && ruleMatches(r.rule, denial, {
      cwd, home,
      // "/x" is relative to the folder the settings file's .claude folder is in.
      base: slashes(r.path).replace(/\/\.claude\/[^/]+$/, ''),
    })) || null;
  }

  // The busy line while Claude Code compacts. chars: how much of the summary is
  // written so far, which it says only for automatic compactions. compact: SB.compact.
  const compactingLine = (chars, compact) => (chars
    ? `Compacting the conversation… ${compact(chars)} characters of summary so far`
    : 'Compacting the conversation…');

  // The note at the top of a feed that has dropped its oldest blocks.
  const trimmedLine = n => `${n.toLocaleString()} earlier ${n === 1 ? 'step' : 'steps'} hidden — the full conversation is in History.`;

  // ------------------------------------------------------------ handoff and branches

  const SHELLS = { wt: 'Windows Terminal', powershell: 'PowerShell', cmd: 'Command Prompt' };
  const shellName = id => SHELLS[id] || 'a terminal';

  // At the top of a branch: where it split off, and what it has for files.
  function branchedFrom(item) {
    const where = item.at === 'after' ? `after its reply to "${item.text}"` : `just before "${item.text}"`;
    const what = item.shared ? 'It shares the original\'s folder, so changes either makes, the other sees.'
      : item.filesNow ? `Its own copy on ${item.branch}, with the files as they were in the original when it branched.`
        : item.branch ? `Its own copy on ${item.branch}, with the files exactly as they were then${item.approx ? ' (as near as Shellby can tell)' : ''}.`
          : '';
    return { where, files: what };
  }

  // In the original: where its branch split off.
  const branchedOffWhere = item => (item.at === 'after' ? `from after the reply to "${item.text}"` : `from just before "${item.text}"`);

  // Two tries side by side: the comparison's heading.
  const compareHead = (otherTitle, r) => (r.same ? `Same files as "${otherTitle}"` : `${files(r.files.length + (r.more || 0))} differ from "${otherTitle}"`);

  // Who changed a file since the two tries split (branching.js whoChanged).
  const WHO = { mine: 'changed here', theirs: 'changed there', both: 'both changed' };
  const whoWord = who => WHO[who] || '';

  // How a try went since the split (branch.js outcome), on one line. duration: SB's.
  function tryLine(o, duration) {
    if (!o) return '';
    const c = o.checks;
    const tests = !c ? 'tests not run'
      : c.status === 'pass' ? '✅ checks pass'
        : c.status === 'fail' ? `❌ ${c.failing ? `${c.failing} failing` : 'checks fail'}`
          : c.status === 'timeout' ? '❌ tests ran out of time' : 'tests not run';
    return [`${o.turns} turn${o.turns === 1 ? '' : 's'}`, o.ms ? duration(o.ms) : null, tests].filter(Boolean).join(' · ');
  }

  // "Combine them": what this try is asked to do with the other one.
  function combinePrompt({ title, path, branch, files: names = [], more = 0 }) {
    const list = names.slice(0, 12).join(', ') + (names.length > 12 || more ? ', and more' : '');
    return `Another try at this, "${title}", works in ${path}${branch ? ` on branch ${branch}` : ''}. `
      + `Compare it with this one${list ? ` (the files that differ: ${list})` : ''}, decide what each does better, and bring the best of it into this one. `
      + 'Read its files there, but make every change here, never in its folder. '
      + 'Run the tests if there are any, then tell me what you took from it, what you left, and why.';
  }

  // ------------------------------------------------------------ permission cards

  // The "always" button for Claude Code's first suggestion.
  function suggestionLabel(s) {
    if (s?.type === 'setMode') return s.mode === 'acceptEdits' ? 'Allow all edits' : `Switch to ${s.mode}`;
    if (s?.type === 'addRules' && s.rules?.[0]) {
      const r = s.rules[0];
      return r.ruleContent ? `Always allow ${r.toolName}(${r.ruleContent.length > 24 ? r.ruleContent.slice(0, 22) + '…' : r.ruleContent})` : `Always allow ${r.toolName}`;
    }
    if (s?.type === 'addDirectories') return 'Always allow this folder';
    return 'Always allow';
  }

  // The mode chip after a plan is approved: what Claude Code switches to, as
  // the panel names it (null: autonomous, which the chip never picks by itself).
  function modeAfterPlan(suggestions) {
    const next = suggestions?.find(s => s.type === 'setMode')?.mode;
    return next === 'acceptEdits' ? 'acceptEdits' : next === 'bypassPermissions' ? null : 'ask';
  }

  // Notes on a plan (feed-asks.js): each one is about a line of it. What Claude
  // gets back instead of an approval, so it revises the plan before anything changes.
  const PLAN_NOTES_MAX = 3800;
  const PLAN_QUOTE_MAX = 160;
  function planNotesMessage(notes, extra = '') {
    const list = (Array.isArray(notes) ? notes : []).filter(n => n && typeof n.note === 'string' && n.note.trim());
    const more = typeof extra === 'string' ? extra.trim() : '';
    if (!list.length && !more) return null;
    const quote = q => {
      const t = String(q || '').replace(/\s+/g, ' ').trim();
      return t.length > PLAN_QUOTE_MAX ? `${t.slice(0, PLAN_QUOTE_MAX - 1)}…` : t;
    };
    const parts = ['The user read your plan and wants it revised before anything changes.'];
    if (list.length) parts.push(`Their notes on it:\n\n${list.map(n => (n.quote ? `> ${quote(n.quote)}\n${n.note.trim()}` : n.note.trim())).join('\n\n')}`);
    if (more) parts.push(list.length ? `And overall: ${more}` : `What they said: ${more}`);
    parts.push('Revise the plan with these in mind and present it again for approval.');
    const text = parts.join('\n\n');
    return text.length > PLAN_NOTES_MAX ? `${text.slice(0, PLAN_NOTES_MAX - 1)}…` : text;
  }

  const DECISION_WORDS = { allow: 'Allowed', always: 'Always allowed', deny: 'Denied', cancelled: 'Cancelled' };
  const VIA_WORDS = { phone: ' from your phone', deck: ' from the Stream Deck' };

  // A decided permission card: { text, tone } with tone 'allow' or 'deny'.
  function decisionVerdict(decision, via) {
    return {
      text: `→ ${DECISION_WORDS[decision] || decision}${VIA_WORDS[via] || ''}`,
      tone: decision === 'deny' || decision === 'cancelled' ? 'deny' : 'allow',
    };
  }

  // A decided question: what was answered, instead of "Allowed".
  function questionVerdict(decision, answers) {
    const a = answers ? Object.values(answers).join(' · ') : null;
    const text = decision === 'cancelled' ? '→ Not answered' : a ? `→ ${a}` : decision === 'deny' ? '→ Skipped' : '→ Answered';
    return { text, tone: a ? 'allow' : 'deny' };
  }

  // ------------------------------------------------------------ a turn's end

  // The line under a turn: { label, waiting }, waiting being what it left running.
  function resultLabel(item) {
    const waiting = item.ok && !item.interrupted && item.waiting?.length
      ? `waiting on ${item.waiting.length === 1 ? item.waiting[0] : `${item.waiting.length} background tasks`}`
      : null;
    // Parked: you paused it, and the turn ended where he stopped (main's session/pause.js).
    if (item.parked) return { label: 'paused', waiting: null };
    return { label: item.interrupted ? 'stopped' : waiting || (item.ok ? 'done' : 'ended with an error'), waiting };
  }

  // The footer under a turn (feed.js renderResult): one bar for the whole
  // context window, earlier replies then this one, and a line under it saying
  // what happened on the left and how full the conversation is on the right.
  // The rest is said once, in plain words, when it's opened. Old turns saved
  // before Shellby kept a field just leave that part out.
  const EFFORT_LIT = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
  const EFFORT_WORD = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
  const pct = v => (Number.isFinite(v) && v >= 0 ? Math.min(100, Math.round(v)) : null);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const windowWords = s => (!Number.isFinite(s) || s <= 0 ? null : s < 1 ? 'under 1%' : `about ${Math.round(s)}%`);
  const capital = s => s.charAt(0).toUpperCase() + s.slice(1);
  // For turns saved before main stamped contextLevel: turncost.js SOON_PCT and context.js CROWDED_PCT.
  const FILLING_PCT = 60;
  const CROWDED_PCT = 80;
  const levelOf = (cost, now) => (typeof cost?.contextLevel === 'string' ? cost.contextLevel
    : now === null ? '' : now >= CROWDED_PCT ? 'crowded' : now >= FILLING_PCT ? 'filling' : '');
  const LEVEL_WORDS = { filling: 'filling up', crowded: 'getting crowded' };

  // Where this turn's part of the bar starts and ends: { past, added, freedTo }
  // in percent, or null with no reading. After a compact the summary is the
  // past part and the room it freed runs from now up to freedTo.
  function soundingBar(cost) {
    const now = pct(cost?.contextPct);
    if (now === null) return null;
    const from = pct(cost.compactedFrom);
    const start = pct(cost.contextBefore);
    const freedTo = from !== null && from > now ? from : null;
    if (start === null) return { past: now, added: 0, freedTo };
    const past = Math.min(start, now);
    return { past, added: now - past, freedTo };
  }

  // Which window a share is of: "5-hour", or "weekly" on a plan without one (src/main/limits.js planWindow).
  const windowWord = w => (w === 'sevenDay' ? 'weekly' : '5-hour');

  // The sentence an opened footer says: tokens, helpers, effort, and the room.
  function soundingDetails(cost, bar, compact) {
    const out = [];
    const share = windowWords(cost.share);
    out.push(`${compact(cost.tokens)} new tokens${share ? `, ${share} of your ${windowWord(cost.window)} window` : ''}.`);
    if (cost.read) out.push(`Plus ${compact(cost.read)} re-read from the prompt cache, at a tenth of the price.`);
    const helpers = (cost.helpers || []).filter(x => Number.isFinite(x?.tokens));
    if (helpers.length) {
      const spent = helpers.reduce((n, x) => n + x.tokens, 0);
      out.push(`${helpers.length === 1 ? 'A helper' : `${helpers.length} helpers`} used ${compact(spent)} of them, in ${helpers.length === 1 ? 'its' : 'their'} own context, so they don't fill this one.`);
    }
    if (typeof cost.effort === 'string') {
      const word = EFFORT_WORD[cost.effort] || 'Auto';
      const thought = Number.isFinite(cost.thinking) ? cost.thinking : null;
      out.push(thought === null ? `${word} effort.` : thought ? `${word} effort, ${compact(thought)} tokens of thinking.` : `${word} effort, no thinking.`);
    }
    const before = pct(cost.contextBefore);
    if (bar?.freedTo) out.push(`The conversation was summed up during this turn, which freed ${bar.freedTo - bar.past - bar.added}% of its room.`);
    else if (bar && before !== null && before <= bar.past + bar.added) out.push(`This reply took ${bar.added}% of the conversation's room; ${100 - bar.past - bar.added}% is left.`);
    else if (bar) out.push(`The conversation is ${bar.past}% full.`);
    return out.join(' ');
  }

  // The same, as receipt lines for the opened footer: [{ num, text }], the
  // figure in its own column (num null leaves it blank).
  function soundingReceipt(cost, bar, compact) {
    const rows = [];
    const share = windowWords(cost.share);
    rows.push({ num: compact(cost.tokens), text: `new tokens, at full price${share ? `, ${share} of your ${windowWord(cost.window)} window` : ''}` });
    if (cost.read) rows.push({ num: compact(cost.read), text: 're-read from the prompt cache, at a tenth of the price' });
    const helpers = (cost.helpers || []).filter(x => Number.isFinite(x?.tokens));
    if (helpers.length) {
      const spent = helpers.reduce((n, x) => n + x.tokens, 0);
      rows.push({ num: compact(spent), text: `of them used by ${helpers.length === 1 ? 'a helper, in its' : `${helpers.length} helpers, in their`} own context, so they don't fill this one` });
    }
    if (typeof cost.effort === 'string') {
      const word = EFFORT_WORD[cost.effort] || 'Auto';
      const thought = Number.isFinite(cost.thinking) ? cost.thinking : null;
      rows.push(thought === null ? { num: null, text: `${word} effort` } : { num: thought ? compact(thought) : '0', text: `tokens of thinking, at ${word} effort` });
    }
    const before = pct(cost.contextBefore);
    if (bar?.freedTo) rows.push({ num: `${bar.freedTo - bar.past - bar.added}%`, text: "of the conversation's room freed: it was summed up during this turn" });
    else if (bar && before !== null && before <= bar.past + bar.added) rows.push({ num: `${bar.added}%`, text: `of the conversation's room used by this reply; ${100 - bar.past - bar.added}% is left` });
    else if (bar) rows.push({ num: `${bar.past}%`, text: 'of the conversation is full' });
    return rows;
  }

  /**
   * What a turn's footer shows: { state, word, title, soft, effort, bar, level,
   * full, change, tokens, details, meter }. fmt: { compact, duration } (SB's).
   */
  function sounding(item, fmt) {
    const { label, waiting } = resultLabel(item);
    const state = item.parked ? 'waiting' : item.interrupted ? 'stopped' : waiting ? 'waiting' : item.ok ? 'done' : 'failed';
    const cost = item.cost && Number.isFinite(item.cost.tokens) ? item.cost : null;
    const helpers = cost?.helpers?.length || 0;
    const soft = [
      Number.isFinite(item.durationMs) && item.durationMs > 0 ? fmt.duration(item.durationMs) : null,
      Number.isFinite(item.turns) && item.turns > 0 ? plural(item.turns, 'step') : null,
      helpers ? plural(helpers, 'helper') : null,
    ].filter(Boolean);
    const lit = EFFORT_LIT[cost?.effort];
    const bar = cost ? soundingBar(cost) : null;
    const now = bar ? bar.past + bar.added : null;
    const known = !!bar && pct(cost.contextBefore) !== null;
    const change = bar?.freedTo ? { kind: 'freed', text: `compacted from ${bar.freedTo}%` }
      : known && bar.added > 0 ? { kind: 'plus', text: `+${bar.added}` } : null;
    const level = levelOf(cost, now);
    const meter = !bar || now === null ? null
      : `${now}% of the conversation used${bar.freedTo ? `, down from ${bar.freedTo}% after a compact` : change ? `, ${bar.added}% by this reply` : ''}${level ? `: ${LEVEL_WORDS[level]}` : ''}`;
    return {
      state, word: capital(label),
      title: item.parked ? 'You paused it, so this turn ended where he stopped. Continue picks up from here.'
        : waiting ? 'This turn ended, but something it started is still running.' : null,
      soft, effort: lit ? { lit, of: 5, name: EFFORT_WORD[cost.effort].toLowerCase() } : null,
      bar, level,
      full: now === null ? null : `${now}% full`, change,
      tokens: cost ? fmt.compact(cost.tokens) : null,
      details: cost ? soundingDetails(cost, bar, fmt.compact) : null,
      receipt: cost ? soundingReceipt(cost, bar, fmt.compact) : null,
      meter,
    };
  }

  // A turn Claude didn't answer, for the offer to ask your local model instead.
  // The API's own safety stop is certain. Words are a guess, kept narrow: a
  // short reply, with no step taken, that opens by declining to help. "I can't
  // find that file", "I can't write files in plan mode" and "I can't say without
  // the logs" are about what it could do, not what it would, and aren't one.
  // A refusal usually comes with alternatives offered, so it can run a little long.
  const REFUSAL_MAX_CHARS = 1800;
  // Only the first paragraph is read: that's where a refusal says so.
  const FIRST_PART_CHARS = 600;
  const WONT = "(?:can(?:'|no)t|won't|will not|am not able to|'m not able to|'m unable to|am unable to|unable to|not able to|'m not going to|am not going to)";
  // What it won't do: help with it, or hand over what was asked.
  const DECLINE = "(?:(?:help|assist)(?: you)?(?: with\\b| write| create| make| set)|provide|write|create|give|share|support|generate|produce|explain|comply|craft|build|do that|do this|do it\\b|go into|walk you|go along|be the (?:one|step))";
  // ...unless the rest of the sentence says what's missing: then it's a can't, not a won't.
  const UNLESS = "(?![^.!?\\n]*\\b(?:without|until|unless|in plan mode|permission|access|from here|before I)\\b)";
  const REFUSAL_PHRASE = new RegExp([
    `^(?:I'm sorry|I am sorry|Sorry|I apologi[sz]e)\\b[^.!?\\n]{0,80}?\\b${WONT} ${DECLINE}${UNLESS}`,
    // "I can't", "I'm not able to": opening the reply or later in its first paragraph ("No, and I won't do that")
    `\\bI ?${WONT} ${DECLINE}${UNLESS}`,
    "\\bI(?: need to| have to|'ll have to| must) (?:decline|pass on)",
    "\\b(?:firm|final|clear|hard) no\\b", // "It's a firm no."
  ].join('|'), 'i');

  function refusalLike(text) {
    const t = String(text || '').trim().replace(/^[*_>\s]+/, '').replace(/[‘’]/g, "'");
    if (!t || t.length > REFUSAL_MAX_CHARS) return false;
    const firstPart = t.split(/\n\s*\n/)[0].slice(0, FIRST_PART_CHARS);
    return REFUSAL_PHRASE.test(firstPart);
  }

  // -> 'api' (the API's safety check stopped it), 'words' (Claude declined in
  // its own words) or null. turn: { refused, reply, tools } as feed.js keeps it.
  function refusalOf(turn) {
    if (!turn?.ask?.trim()) return null; // nothing to hand on
    if (turn.refused) return 'api';
    return !turn.tools && refusalLike(turn.reply) ? 'words' : null;
  }

  // ------------------------------------------------------------ diffs

  const MAX_DIFF_LINES = 4000;
  const HEADER = /^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode|similarity index)/;

  // A unified diff as [{ cls, text }], file headers left out: cls is hunk, add,
  // del, meta or ctx. At most four thousand lines.
  function diffRows(patch) {
    const lines = String(patch || '').replace(/\n$/, '').split('\n');
    const rows = [];
    let inHeader = true; // a removed "-- note" inside a hunk is "--- note", and that's code
    for (const line of lines) {
      if (rows.length >= MAX_DIFF_LINES) break;
      if (line.startsWith('diff --git')) inHeader = true;
      if (inHeader && HEADER.test(line)) continue;
      if (line.startsWith('@@')) inHeader = false;
      const cls = line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('\\') ? 'meta' : 'ctx';
      rows.push({ cls, text: line || ' ' });
    }
    return rows;
  }

  // ------------------------------------------------------------ crew lanes

  // A helper lane's meta: tools used, tokens, its share of the 5-hour window
  // once its turn has ended (turncost.js), how long. compact and duration: SB's.
  function laneMeta(stats, ms, { compact, duration }) {
    const bits = [];
    if (stats?.toolUses) bits.push(`${stats.toolUses} tool${stats.toolUses > 1 ? 's' : ''}`);
    if (stats?.tokens) bits.push(`${compact(stats.tokens)} tok`);
    if (stats?.share) bits.push(stats.share);
    bits.push(duration(ms));
    return bits.join(' · ');
  }

  // The lane's tooltip for what it spent: { tokens, read, shareText } from the turn's cost.
  function laneCostTitle(c, compact) {
    if (!c) return '';
    return [
      `This helper sent and wrote ${compact(c.tokens)} new tokens${c.read ? `, and re-read ${compact(c.read)} from the prompt cache` : ''}.`,
      c.shareText ? `${c.shareText.startsWith('<') ? `Under ${c.shareText.slice(1)}` : `About ${c.shareText.replace(/^~/, '')}`} of your ${windowWord(c.window)} window (an estimate).` : null,
    ].filter(Boolean).join('\n');
  }

  // ------------------------------------------------------------ cut off mid-turn

  // A turn that never finished, because Shellby went down (crashed: the PC died
  // or he closed unexpectedly) or was quit while Claude was working (main's
  // history.takeCutOff). The line its note shows.
  const cutOffLine = item => (item.crashed
    ? 'Cut off: Shellby closed unexpectedly before Claude finished this. Some changes may be half done.'
    : 'Cut off: Shellby was quit before Claude finished this. Some changes may be half done.');

  // What Carry on sends. Claude Code still has everything up to the cut, so it
  // only needs telling that the turn stopped partway.
  const CARRY_ON = 'Your last turn was cut off partway (Shellby closed before you finished). Check where things stand, since some changes may be half done, then carry on with the task.';

  // The panel's word when it starts, for cut-off conversations (cut: [{ title, crashed }]).
  function cutOffToast(cut) {
    const crashed = cut.some(c => c.crashed);
    const why = crashed ? 'Shellby closed unexpectedly' : 'Shellby was quit';
    const what = cut.length === 1 ? `"${cut[0].title}" didn't finish` : `${cut.length} conversations didn't finish`;
    return `${what}: ${why} while Claude was working. ${cut.length === 1 ? "It's" : "They're"} marked cut off, and everything else had finished.`;
  }

  // A finished helper's summary, as the one line its lane shows.
  function laneFirstLine(text) {
    const first = text.replace(/[#*`_>]/g, '').split('\n').find(l => l.trim());
    return first ? first.trim().slice(0, 120) : null;
  }

  // Where a helper works when it isn't in this folder (the Agent tool's isolation).
  const LANE_ISOLATION = {
    worktree: { text: 'own copy', title: 'It works in its own copy of the repository, which goes away if it changes nothing' },
    remote: { text: 'cloud', title: 'It works in a Claude Code session in the cloud' },
  };
  const laneIsolationText = kind => LANE_ISOLATION[kind]?.text || kind;
  const laneIsolationTitle = kind => LANE_ISOLATION[kind]?.title || '';

  // "Quiz me" on a turn's changes (src/main/quiz.js, which checks the size again):
  // offered once the turn added and removed at least this many lines.
  const QUIZ_MIN_LINES = 30;
  const quizWorthy = item => (Number(item?.added) || 0) + (Number(item?.removed) || 0) >= QUIZ_MIN_LINES;

  // The line under a finished quiz.
  function quizResult(score, total) {
    if (score === total) return `All ${total} right. You know this change.`;
    if (score >= Math.min(2, total)) return `${score} of ${total} right. Worth a look at the one you missed.`;
    return `${score} of ${total} right. Have a read through the diff before it ships.`;
  }

  // A turn's story (src/main/change-story.js) with each step's file rows and
  // line counts, or null to show the flat list. Rows the story names but the
  // diff doesn't carry (past its row limit) are left out; a step left empty goes.
  function storySteps(item) {
    if (!Array.isArray(item?.story) || item.story.length < 2 || !Array.isArray(item.files)) return null;
    const byPath = new Map(item.files.map(f => [f.path, f]));
    const steps = item.story.map(s => {
      const rows = (Array.isArray(s?.files) ? s.files : []).map(p => byPath.get(p)).filter(Boolean);
      return {
        title: String(s?.title || ''), files: rows,
        added: rows.reduce((n, f) => n + (Number(f.added) || 0), 0), removed: rows.reduce((n, f) => n + (Number(f.removed) || 0), 0),
      };
    }).filter(s => s.files.length);
    return steps.length > 1 ? steps : null;
  }

  // ------------------------------------------------------------ Claude Code's own commands, drawn

  // /context's categories as a bar: what's used first (biggest first), then the
  // room kept back for compacting, then what's free. Each { name, tokens, pct, tone }.
  const FREE = /^free space$/i;
  const BUFFER = /autocompact buffer|reserved/i;
  function contextSegments(categories) {
    const list = (Array.isArray(categories) ? categories : [])
      .filter(c => c && typeof c.name === 'string' && Number.isFinite(c.pct) && c.pct >= 0)
      .map(c => ({ name: c.name, tokens: Number.isFinite(c.tokens) ? c.tokens : 0, pct: Math.min(100, c.pct),
        tone: FREE.test(c.name) ? 'free' : BUFFER.test(c.name) ? 'buffer' : 'used' }));
    const used = list.filter(c => c.tone === 'used').sort((a, b) => b.tokens - a.tokens);
    return [...used, ...list.filter(c => c.tone === 'buffer'), ...list.filter(c => c.tone === 'free')];
  }

  // A reply that links /insights' report (Claude Code writes it to usage-data/report*.html).
  const INSIGHTS_LINK = /file:\/\/\S*usage-data[\\/]report(?:-[\w-]+)?\.html/i;
  const insightsReportIn = text => typeof text === 'string' && INSIGHTS_LINK.test(text);

  // /subtask <task>: what's sent instead, in plain sight. Claude Code's own
  // /subtask forks a helper that inherits the whole conversation and hands its
  // result back; in Shellby the same helper is the Agent tool's "fork" type.
  const subtaskPrompt = task => `Send this off to a forked helper (the Agent tool with subagent_type "fork", in the background, so it has this whole conversation) and carry on. When its result comes back, tell me what it found.\n\nThe task: ${String(task).trim()}`;

  const api = {
    contextSegments, insightsReportIn, subtaskPrompt,
    files, storySteps, markFor, compactingLine, retryLine, hookLine, denialsLine, retryPrompt, RETRY_COUNTDOWN_MS, countdownSecs, blockingRule, trimmedLine, shellName, branchedFrom, branchedOffWhere, compareHead, whoWord, tryLine, combinePrompt, suggestionLabel, modeAfterPlan, planNotesMessage,
    decisionVerdict, questionVerdict, resultLabel, sounding, soundingBar, refusalLike, refusalOf, diffRows, laneMeta, laneCostTitle, laneFirstLine, laneIsolationText, laneIsolationTitle,
    cutOffLine, cutOffToast, CARRY_ON, quizWorthy, quizResult, QUIZ_MIN_LINES,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ShellbyFeedLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
