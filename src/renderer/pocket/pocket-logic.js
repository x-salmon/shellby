/* Shellby on your phone — the parts with no DOM: reading the event stream,
   the words the screens use, a conversation's transcript folded into what's
   drawn, a little markdown, and a diff. Shared with the tests
   (test/pocket-logic.test.js), so it runs in Node as well as on the phone. */
'use strict';
(function (root) {
  // ---------------------------------------------------------------- the stream

  /**
   * Server-sent events, fed a chunk at a time. Calls onEvent(name, data) for
   * each complete event; comments (the keep-alive pings) are skipped.
   */
  function sseParser(onEvent) {
    let buf = '';
    return chunk => {
      buf += chunk;
      let at;
      while ((at = buf.search(/\r?\n\r?\n/)) >= 0) {
        const block = buf.slice(0, at);
        buf = buf.slice(at + (buf[at] === '\r' ? 4 : 2));
        let name = 'message';
        const data = [];
        for (const line of block.split(/\r?\n/)) {
          if (!line || line.startsWith(':')) continue;
          const i = line.indexOf(':');
          const field = i < 0 ? line : line.slice(0, i);
          const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
          if (field === 'event') name = value;
          else if (field === 'data') data.push(value);
        }
        if (!data.length) continue;
        let parsed;
        try { parsed = JSON.parse(data.join('\n')); } catch { parsed = null; }
        onEvent(name, parsed);
      }
      // A stream that never sends a blank line shouldn't grow without end.
      if (buf.length > 4 * 1024 * 1024) buf = '';
    };
  }

  /** How long to wait before the next try: 1s, 2s, 4s… up to 15s, with a little jitter. */
  function backoff(attempt, random = Math.random) {
    const base = Math.min(15000, 1000 * 2 ** Math.max(0, attempt));
    return Math.round(base * (0.8 + random() * 0.4));
  }

  // ---------------------------------------------------------------- words

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  function duration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    const whole = Math.round(seconds); // rounded before the minute test: never "1m 60s"
    if (whole < 60) return `${Math.max(1, whole)}s`;
    const m = Math.floor(whole / 60);
    if (m < 60) return `${m}m ${String(whole % 60).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }

  function ago(at, now = Date.now()) {
    if (!Number.isFinite(at)) return '';
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 45) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    return `${Math.round(h / 24)} d ago`;
  }

  const clock = at => {
    const d = new Date(at);
    return Number.isFinite(d.getTime()) ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
  };

  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  /** A time in the coming week: "at 14:30" today, "tomorrow at 09:00", else "on Friday at 18:00". */
  function day(at, now = Date.now()) {
    const d = new Date(at), n = new Date(now);
    if (!Number.isFinite(d.getTime())) return '';
    const start = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((start(d) - start(n)) / 86400000);
    if (days === 0) return `at ${clock(at)}`;
    if (days === 1) return `tomorrow at ${clock(at)}`;
    return `on ${DAYS[d.getDay()]} at ${clock(at)}`;
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** A day in the past: "Today", "Yesterday", "Tuesday" within the week, else "12 Oct" (with the year when it isn't this one). */
  function dayLabel(at, now = Date.now()) {
    const d = new Date(at), n = new Date(now);
    if (!Number.isFinite(d.getTime())) return '';
    const start = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((start(n) - start(d)) / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days > 1 && days < 7) return DAYS[d.getDay()];
    return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === n.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
  }

  /** Entries (each with `at`) grouped by the day they were last worked on, newest first: [{ label, entries }]. */
  function byDay(list, now = Date.now()) {
    const out = [];
    for (const e of [...(list || [])].sort((a, b) => (b.at || 0) - (a.at || 0))) {
      const label = dayLabel(e.at, now);
      const last = out[out.length - 1];
      if (last && last.label === label) last.entries.push(e); else out.push({ label, entries: [e] });
    }
    return out;
  }

  /** The "While you were away" line: "2 finished, 1 waiting on you, 4% of your window". */
  function awayLine(a) {
    const bits = [];
    if (a.finished?.length) bits.push(`${a.finished.length} finished`);
    if (a.trouble?.length) bits.push(`${a.trouble.length} hit a problem`);
    if (a.waiting?.length) bits.push(`${a.waiting.length} waiting on you`);
    if (Number.isFinite(a.share) && a.share > 0) bits.push(`${a.share < 1 ? '<1' : Math.round(a.share)}% of your window spent`);
    else if (Number.isFinite(a.tokens) && a.tokens > 0) bits.push(`${tokens(a.tokens)} spent`);
    return bits.join(', ');
  }

  function tokens(n) {
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n < 1000) return `${n} tokens`;
    if (n < 100000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k tokens`;
    return `${Math.round(n / 1000)}k tokens`;
  }

  /** The beach's headline: what matters most right now, in a few words. */
  function headline(view) {
    const tabs = view?.tabs || [];
    const asks = view?.prompts?.length || 0;
    const working = tabs.filter(t => t.standing === 'working').length;
    const review = tabs.filter(t => t.standing === 'review').length;
    const crew = view?.crab?.crew?.length || 0;
    if (asks) {
      return { title: asks === 1 ? 'He needs you' : `${asks} things need you`, sub: [working && `${working} on the go`, review && `${review} to review`].filter(Boolean).join(' · ') || 'Waiting on your yes' };
    }
    if (working) return { title: working === 1 ? 'On it' : `${working} on the go`, sub: [crew && plural(crew, 'helper') + ' out', review && `${review} to review`].filter(Boolean).join(' · ') || 'Working away' };
    if (review) return { title: review === 1 ? 'Ready for a look' : `${review} ready for a look`, sub: 'Changes waiting for your review' };
    if (view?.usage?.limit) return { title: 'Napping', sub: `Usage limit: back at ${view.usage.limit.at}` };
    return { title: 'All quiet', sub: tabs.length ? `${plural(tabs.length, 'conversation')}, nothing running` : 'Nothing on the go' };
  }

  /** What a working tab is up to, in one line. */
  function doingLine(t) {
    if (t.pending) return 'Waiting on your yes';
    if (t.compacting) return 'Tidying the conversation up';
    if (t.todos?.current) return t.todos.current;
    if (t.planning) return 'Planning';
    if (t.crew) return `${plural(t.crew, 'helper')} out`;
    return 'Working';
  }

  // A tool's name, as the beach line says it. Unknown ones (an MCP tool) keep their own short name.
  const STEP_WORDS = {
    Bash: 'Running a command', PowerShell: 'Running a command', Read: 'Reading', Grep: 'Searching', Glob: 'Looking for files',
    Edit: 'Editing', MultiEdit: 'Editing', Write: 'Writing a file', NotebookEdit: 'Editing a notebook', WebFetch: 'Reading a page',
    WebSearch: 'Searching the web', Agent: 'Sending a helper', Task: 'Sending a helper', TodoWrite: 'Updating his list', Skill: 'Using a skill',
  };
  /** The step a working conversation is on, in words, or '' when it isn't on one. */
  function stepLabel(tool) {
    if (typeof tool !== 'string' || !tool) return '';
    if (Object.hasOwn(STEP_WORDS, tool)) return STEP_WORDS[tool];
    const mcp = /^mcp__[^_]+(?:_[^_]+)*?__(.+)$/.exec(tool);
    return `Using ${(mcp ? mcp[1] : tool).replace(/_/g, ' ').slice(0, 30)}`;
  }

  /** What a working conversation is doing: the to-do step or a question beats the tool it's in. */
  const stepLine = t => (t?.pending || t?.compacting || t?.todos?.current || t?.planning ? doingLine(t) : stepLabel(t?.tool) || doingLine(t || {}));

  // The context meter's marks: main sends its own level (turncost.js contextLevel);
  // a level it didn't send is worked out from the same two marks.
  const CONTEXT_FILLING_PCT = 60;
  const CONTEXT_CROWDED_PCT = 80;
  /** { pct, level, label, compact } for an open conversation's meter, or null when unknown. compact: worth offering Compact. */
  function contextMeter(context) {
    const pct = Number.isFinite(context?.pct) ? Math.max(0, Math.min(100, Math.round(context.pct))) : null;
    if (pct === null) return null;
    const level = ['filling', 'crowded'].includes(context.level) ? context.level
      : pct >= CONTEXT_CROWDED_PCT ? 'crowded' : pct >= CONTEXT_FILLING_PCT ? 'filling' : '';
    return { pct, level, label: `${pct}% of his context`, compact: !!level };
  }

  // "Short version": offered under a finished reply this long or longer.
  const SHORT_VERSION_MIN = 1200;
  const SHORT_VERSION_ASK = 'Give me the short version of your last reply: three or four plain sentences, no code, no lists. Use no tools.';
  /** Whether a reply is long enough to offer the short version of. */
  const longReply = text => typeof text === 'string' && text.trim().length >= SHORT_VERSION_MIN;

  const LANE_SAID_MAX = 1200; // of a helper's last words, the tail an opened lane shows

  /**
   * What an opened helper lane shows, in reading order: the job it was given, the
   * step it's on (or took last), what it last said and how it came out. Only what
   * it has; the phone gets a helper's latest step and words, not every one.
   */
  function laneRows(lane) {
    const said = String(lane?.said || '').trim();
    return [
      { key: 'task', label: 'Asked to', text: lane?.description || '' },
      { key: 'step', label: lane?.state === 'running' ? 'Now' : 'Last step', text: lane?.activity || '' },
      { key: 'said', label: 'Said', text: said.length > LANE_SAID_MAX ? `…${said.slice(-LANE_SAID_MAX)}` : said },
      { key: 'result', label: lane?.state === 'error' ? 'Went wrong' : lane?.state === 'stopped' ? 'Stopped' : 'Came back with', text: lane?.summary || '' },
    ].filter(r => r.text);
  }

  const STANDING = {
    asking: { label: 'Waiting on you', tone: 'amber' },
    review: { label: 'Ready to review', tone: 'glass' },
    finished: { label: 'Finished', tone: 'glass' },
    working: { label: 'Working', tone: 'coral' },
    quiet: { label: 'Quiet', tone: 'dim' },
  };

  /** The beach's sections, in order, each with its tabs. Asking tabs are drawn as their prompts instead. */
  function sections(view) {
    const out = [];
    for (const key of ['review', 'finished', 'working', 'quiet']) {
      const tabs = (view?.tabs || []).filter(t => t.standing === key);
      if (tabs.length) out.push({ key, ...STANDING[key], tabs });
    }
    // An asking tab whose prompt is on its way (or one a helper is waiting on) still has to be somewhere.
    const promptTabs = new Set((view?.prompts || []).map(p => p.tabId));
    const lost = (view?.tabs || []).filter(t => t.standing === 'asking' && !promptTabs.has(t.id));
    if (lost.length) out.unshift({ key: 'asking', ...STANDING.asking, tabs: lost });
    return out;
  }

  const MODE_LABEL = { ask: 'Ask first', smart: 'Smart', acceptEdits: 'Auto-edit', plan: 'Plan only', autonomous: 'Autonomous', default: 'Ask first', bypassPermissions: 'Autonomous' };
  const modeLabel = m => MODE_LABEL[m] || '';

  // ---------------------------------------------------------------- a transcript

  /**
   * A live item added to a feed, newest last, at most max. A helper's step takes
   * the place of its last one of that kind: fold draws only its latest tool and
   * what it last said, and hundreds kept would push the conversation itself out.
   */
  function keepItem(items, item, max) {
    if (item.sub && item.k !== 'tool' && item.k !== 'text') return items;
    const rest = item.sub ? items.filter(x => !(x.sub && x.parent === item.parent && x.k === item.k)) : items;
    return [...rest, item].slice(-max);
  }

  /**
   * Phone items -> blocks to draw, in order:
   *   { type: 'user', text } | { type: 'text', text } | { type: 'tools', tools: [{ id, label, detail, state }] }
   *   { type: 'crew', lanes: [{ id, type, description, state, summary }] } | { type: 'asked', ... }
   *   { type: 'end', ... } | { type: 'changes', ... } | { type: 'note', text } | { type: 'checks', ... }
   * Helpers' own items (sub) only move their lane along; they aren't the main reply.
   */
  function fold(items) {
    const blocks = [];
    const tools = new Map();     // tool id -> its row
    const lanes = new Map();     // Agent tool id / task id -> its lane
    const asked = new Map();     // requestId -> its block
    const last = () => blocks[blocks.length - 1];
    for (const it of items || []) {
      if (!it || typeof it !== 'object') continue;
      if (it.sub) {
        const lane = lanes.get(it.parent);
        if (lane && it.k === 'tool') lane.activity = [it.label, it.detail].filter(Boolean).join(' ');
        if (lane && it.k === 'text') lane.said = it.text;
        continue;
      }
      switch (it.k) {
        case 'user': blocks.push({ type: 'user', text: it.text || '', turnId: it.turnId || null, pics: Number.isInteger(it.pics) && it.turnId ? Math.min(it.pics, 4) : 0 }); break;
        case 'text': {
          const prev = last();
          if (prev && prev.type === 'text') prev.text += `\n\n${it.text}`;
          else blocks.push({ type: 'text', text: it.text || '' });
          break;
        }
        case 'tool': {
          if (it.agent) {
            const lane = { id: it.id, type: it.agent.type || 'helper', description: it.agent.description || it.label || '', state: 'running', summary: '', activity: '' };
            lanes.set(it.id, lane);
            let crew = last();
            if (!crew || crew.type !== 'crew') { crew = { type: 'crew', lanes: [] }; blocks.push(crew); }
            crew.lanes.push(lane);
            break;
          }
          const row = { id: it.id, label: it.label || it.name || 'Tool', detail: it.detail || '', state: 'running', error: '', pics: [] };
          tools.set(it.id, row);
          let group = last();
          if (!group || group.type !== 'tools') { group = { type: 'tools', tools: [] }; blocks.push(group); }
          group.tools.push(row);
          break;
        }
        case 'done': {
          const row = tools.get(it.id);
          if (row) { row.state = it.error ? 'error' : 'ok'; row.error = it.text || ''; row.pics = Array.isArray(it.pics) ? it.pics.slice(0, 4) : []; }
          const lane = lanes.get(it.id);
          if (lane && lane.state === 'running') lane.state = it.error ? 'error' : 'ok';
          break;
        }
        case 'task': {
          const lane = lanes.get(it.toolUseId) || lanes.get(it.taskId);
          if (lane) {
            if (it.taskId) lanes.set(it.taskId, lane);
            if (it.phase === 'done') lane.state = /fail|error/i.test(it.status) ? 'error' : /stop|kill/i.test(it.status) ? 'stopped' : 'ok';
            if (it.summary) lane.summary = it.summary;
          }
          break;
        }
        case 'asked': {
          const b = { type: 'asked', requestId: it.requestId, label: it.label, detail: it.detail, decision: null, via: null };
          asked.set(it.requestId, b);
          blocks.push(b);
          break;
        }
        case 'decision': {
          const b = asked.get(it.requestId);
          if (b) { b.decision = it.decision; b.via = it.via; }
          break;
        }
        case 'end': {
          // A turn that ended stops whatever it left spinning on screen.
          for (const row of tools.values()) if (row.state === 'running') row.state = it.interrupted ? 'stopped' : 'ok';
          blocks.push({ type: 'end', ok: it.ok, interrupted: it.interrupted, error: it.error, seconds: it.seconds, tokens: it.tokens, share: it.share });
          break;
        }
        case 'changes': blocks.push({ type: 'changes', after: it.after, added: it.added, removed: it.removed, files: it.files || [], more: it.more || 0, undone: false }); break;
        case 'undone': {
          for (const b of blocks) if (b.type === 'changes' && b.after === it.after) b.undone = true;
          blocks.push({ type: 'note', text: 'Undone: the files are back as they were.' });
          break;
        }
        case 'checks': blocks.push({ type: 'checks', status: it.status, summary: it.summary }); break;
        case 'note': blocks.push({ type: 'note', what: it.what, text: it.text }); break;
        default: break;
      }
    }
    return blocks;
  }

  /** Words for an ended turn's line: "42s · 1.2k tokens · 3% of your window". */
  function endLine(b) {
    const bits = [];
    if (b.interrupted) bits.push('Stopped');
    else if (!b.ok) bits.push('Hit a problem');
    const d = duration(b.seconds);
    if (d) bits.push(d);
    const t = tokens(b.tokens);
    if (t) bits.push(t);
    if (Number.isFinite(b.share) && b.share > 0) bits.push(`${b.share < 1 ? '<1' : Math.round(b.share)}% of your window`);
    return bits.join(' · ');
  }

  // ---------------------------------------------------------------- markdown, a little

  /**
   * Claude's reply -> blocks of runs, never HTML: the phone builds elements
   * from these with textContent, so nothing in a reply is ever markup.
   *   { t: 'p' | 'h' | 'li' | 'oli' | 'quote', runs } | { t: 'code', text, lang }
   * runs: [{ text, b?, i?, code?, href? }]
   */
  function markdown(src) {
    const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let para = [];
    const flush = () => { if (para.length) { out.push({ t: 'p', runs: inline(para.join(' ')) }); para = []; } };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fence = /^\s*(```|~~~)\s*([\w+-]*)/.exec(line);
      if (fence) {
        flush();
        const body = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
        out.push({ t: 'code', text: body.join('\n'), lang: fence[2] || '' });
        continue;
      }
      if (!line.trim()) { flush(); continue; }
      const head = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
      if (head) { flush(); out.push({ t: 'h', level: head[1].length, runs: inline(head[2]) }); continue; }
      const li = /^\s*[-*+]\s+(.*)$/.exec(line);
      if (li) { flush(); out.push({ t: 'li', runs: inline(li[1]) }); continue; }
      const oli = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
      if (oli) { flush(); out.push({ t: 'oli', n: Number(oli[1]), runs: inline(oli[2]) }); continue; }
      const quote = /^\s*>\s?(.*)$/.exec(line);
      if (quote) { flush(); out.push({ t: 'quote', runs: inline(quote[1]) }); continue; }
      if (/^\s*([-*_])\s*\1\s*\1(?:\s|\1)*$/.test(line)) { flush(); out.push({ t: 'hr' }); continue; }
      para.push(line.trim());
    }
    flush();
    return out;
  }

  function inline(text) {
    const runs = [];
    const re = /(`+)([^`]+?)\1|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*?)\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g;
    let at = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > at) runs.push({ text: text.slice(at, m.index) });
      if (m[2] != null) runs.push({ text: m[2], code: true });
      else if (m[3] != null || m[4] != null) runs.push({ text: m[3] ?? m[4], b: true });
      else if (m[5] != null) runs.push({ text: m[5], i: true });
      else if (m[6] != null) runs.push({ text: m[6], href: m[7] });
      at = re.lastIndex;
    }
    if (at < text.length) runs.push({ text: text.slice(at) });
    return runs;
  }

  // ---------------------------------------------------------------- a diff

  /**
   * @typedef {{ kind: 'add' | 'del' | 'ctx', text: string, a: number | null, b: number | null }} DiffRow
   * @typedef {{ header: string, rows: DiffRow[] }} DiffHunk
   * @typedef {{ path: string, hunks: DiffHunk[], binary: boolean }} DiffFile
   */

  /**
   * A unified diff -> files of hunks of rows.
   *   [{ path, hunks: [{ header, rows: [{ kind: 'add' | 'del' | 'ctx', text, a, b }] }], binary }]
   * @returns {DiffFile[]}
   */
  function parsePatch(patch) {
    /** @type {DiffFile[]} */
    const files = [];
    /** @type {DiffFile | null} */
    let file = null;
    /** @type {DiffHunk | null} */
    let hunk = null;
    let a = 0, b = 0;
    for (const line of String(patch ?? '').split('\n')) {
      if (line.startsWith('diff --git ')) {
        const m = / b\/(.+)$/.exec(line);
        file = { path: m ? m[1] : line.slice(11), hunks: [], binary: false };
        files.push(file);
        hunk = null;
        continue;
      }
      if (!file) continue;
      if (/^Binary files /.test(line)) { file.binary = true; continue; }
      if (line.startsWith('+++ ') || line.startsWith('--- ') || /^(index|new file|deleted file|similarity|rename|old mode|new mode) /.test(line)) continue;
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
      if (h) {
        a = Number(h[1]); b = Number(h[2]);
        hunk = { header: h[3].trim(), rows: [] };
        file.hunks.push(hunk);
        continue;
      }
      if (!hunk) continue;
      if (line.startsWith('+')) hunk.rows.push({ kind: 'add', text: line.slice(1), a: null, b: b++ });
      else if (line.startsWith('-')) hunk.rows.push({ kind: 'del', text: line.slice(1), a: a++, b: null });
      else if (line.startsWith('\\')) continue;
      else hunk.rows.push({ kind: 'ctx', text: line.slice(1), a: a++, b: b++ });
    }
    return files;
  }

  // ---------------------------------------------------------------- the phone

  /**
   * Where the app is: #/, #/tab/<id>, #/prompt/<id>/<requestId>, #/diff/<id>/<after>, #/branch/<id>, #/commits/<id>, #/past/<id>,
   * #/files/<id>/<path>, #/pages, #/page/<id>, #/queue, #/phone, #/new, #/find, #/history, #/more and its screens.
   */
  function route(hash) {
    const parts = String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return ''; } });
    const ok = s => /^[\w-]{1,100}$/.test(s || '');
    if (parts[0] === 'tab' && ok(parts[1])) return { name: 'tab', tabId: parts[1] };
    // One permission prompt, from a tap on its notification: the PC says whether it's still waiting.
    if (parts[0] === 'prompt' && ok(parts[1]) && ok(parts[2])) return { name: 'prompt', tabId: parts[1], requestId: parts[2] };
    if (parts[0] === 'diff' && ok(parts[1]) && ok(parts[2])) return { name: 'diff', tabId: parts[1], after: parts[2] };
    if (parts[0] === 'branch' && ok(parts[1])) return { name: 'branch', tabId: parts[1] };
    if (parts[0] === 'commits' && ok(parts[1])) return { name: 'commits', tabId: parts[1] };
    if (parts[0] === 'past' && ok(parts[1])) return { name: 'past', id: parts[1] };
    // One page (pocket-pages.js): its id is a host-like slug (pages/format.js), and the PC says whether it opens here.
    if (parts[0] === 'page' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(parts[1] || '')) return { name: 'page', id: parts[1] };
    // A file or folder inside a conversation's folder: the PC checks the path, this only carries it.
    if (parts[0] === 'files' && ok(parts[1])) {
      const rest = parts.slice(2);
      const dir = String(hash).endsWith('/') || !rest.length;
      return { name: 'files', tabId: parts[1], path: rest.join('/') + (dir && rest.length ? '/' : '') };
    }
    // share: what another app shared (the service worker keeps it); trophies: his XP card.
    if (['queue', 'phone', 'new', 'share', 'more', 'routines', 'notes', 'wardrobe', 'trophies', 'find', 'history', 'project-history', 'pages'].includes(parts[0])) return { name: parts[0] };
    return { name: 'beach' };
  }

  /**
   * What a screen reader should hear when the view changes: a prompt that's
   * new since the last view, and a conversation that just finished (working
   * to review or finished). Nothing on the first view: that's just opening the app.
   */
  function announcements(prev, next) {
    if (!prev || !next) return [];
    const out = [];
    const had = new Set((prev.prompts || []).map(p => p.requestId));
    const fresh = (next.prompts || []).filter(p => !had.has(p.requestId));
    if (fresh.length === 1) out.push(`He needs you: ${fresh[0].title}.`);
    else if (fresh.length > 1) out.push(`${fresh.length} prompts need you.`);
    for (const t of next.tabs || []) {
      const was = (prev.tabs || []).find(x => x.id === t.id);
      if (was?.standing !== 'working' || !['review', 'finished'].includes(t.standing)) continue;
      if (t.outcome === 'error') out.push(`${t.title} hit a problem.`);
      else if (t.outcome !== 'stopped') out.push(`${t.title} is done.`);
    }
    return out;
  }

  const TAP_FRESH_MS = 2 * 60 * 1000;
  const TAP_SKEW_MS = 5000;

  /** Where a notification tapped a moment ago goes ('#/…'), as the service worker kept it; null when it's stale or not this app's. */
  function tappedHash(tap, now) {
    if (!tap || typeof tap.url !== 'string' || !Number.isFinite(tap.at) || now - tap.at > TAP_FRESH_MS || tap.at - now > TAP_SKEW_MS) return null;
    if (tap.url === '/') return '#/';
    return tap.url.startsWith('/#/') ? tap.url.slice(1) : null;
  }

  /** An iPhone or iPad's Safari (where only a Home Screen app keeps its storage and gets push). */
  function isIos(ua, touchPoints = 0) {
    const s = String(ua || '');
    return /iPhone|iPad|iPod/.test(s) || (/Macintosh/.test(s) && touchPoints > 1);
  }

  /** How long a list keeps still after the last scroll before the PC's update may redraw it. */
  const SETTLE_MS = 350;

  /** A redraw waits while a thumb is on the list or it's still coasting: iOS drops a scroll whose content is swapped out under it. */
  function holdRedraw({ touching = false, movedAt = 0 } = {}, now = Date.now()) {
    return !!touching || now - movedAt < SETTLE_MS;
  }

  /** A typed pairing code, as it's shown: upper case, a dash after four. */
  function formatCode(typed) {
    const s = String(typed ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    return s.length > 4 ? `${s.slice(0, 4)}-${s.slice(4)}` : s;
  }

  /** The base64url VAPID key -> the bytes pushManager.subscribe wants. */
  function keyBytes(b64) {
    const s = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/');
    // Node's Buffer stands in for atob where the tests run this without one.
    const node = /** @type {{ Buffer: { from(s: string, enc: string): { toString(enc: string): string } } }} */ (/** @type {unknown} */ (globalThis));
    const bin = typeof atob === 'function' ? atob(s + '='.repeat((4 - (s.length % 4)) % 4)) : node.Buffer.from(s, 'base64').toString('binary');
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  }

  // ---------------------------------------------------------------- written while the PC was away

  const OUTBOX_MAX = 20;
  const OUTBOX_KINDS = ['task', 'reply'];

  /** What the outbox kept, cleaned: [{ key, name, body, label, at, error? }], oldest first. error: why the PC turned it down. */
  function outboxOf(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(e => e && OUTBOX_KINDS.includes(e.name) && typeof e.key === 'string' && e.key && e.body && typeof e.body === 'object')
      .map(e => ({ key: e.key, name: e.name, body: e.body, label: String(e.label || '').slice(0, 120), at: Number.isFinite(e.at) ? e.at : 0, ...(typeof e.error === 'string' && e.error ? { error: e.error.slice(0, 300) } : {}) }))
      .slice(-OUTBOX_MAX);
  }

  /** The outbox with one more to send: { list } or { error } when it's full. The same key is kept once. */
  function outboxPut(list, entry) {
    const now = outboxOf(list).filter(e => e.key !== entry.key);
    if (now.length >= OUTBOX_MAX) return { error: `${OUTBOX_MAX} are already waiting to send. Let some go first.` };
    return { list: [...now, ...outboxOf([entry])] };
  }

  const outboxDrop = (list, key) => outboxOf(list).filter(e => e.key !== key);

  /** The next one to send: the oldest your PC hasn't turned down. */
  const outboxNext = list => outboxOf(list).find(e => !e.error) || null;

  /** One the PC turned down, kept with why; no error: it goes again. */
  const outboxMark = (list, key, error = '') => outboxOf(outboxOf(list).map(e => (e.key === key ? { ...e, error } : e)));

  // ---------------------------------------------------------------- replies half typed

  const DRAFTS_MAX = 20;

  /** The replies you've started, by conversation, newest first: [{ id, text }]. */
  function draftsOf(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(d => d && typeof d.id === 'string' && typeof d.text === 'string' && d.text.trim()).map(d => ({ id: d.id, text: d.text })).slice(0, DRAFTS_MAX);
  }
  const draftFor = (list, id) => draftsOf(list).find(d => d.id === id)?.text || '';
  const draftPut = (list, id, text) => draftsOf([{ id, text }, ...draftsOf(list).filter(d => d.id !== id)]);

  /** What's left in the box once `sent` went: words typed while it was on its way stay. */
  const afterSend = (now, sent) => (now.startsWith(sent) ? now.slice(sent.length).trimStart() : now);

  // An iPhone can lay a Home Screen app out short by its status bar (47 to 62px), leaving
  // that much blank under it. The bottom inset is then inside the blank already.
  const SHORT_MIN = 34; // the home bar's own inset
  const SHORT_MAX = 70; // more is a keyboard or a split screen
  const pageShort = ({ screen, page, portrait }) => !!portrait && screen - page >= SHORT_MIN && screen - page <= SHORT_MAX;

  // The PC keeps an unused picture for half an hour (pocket/extras.js): one older than this goes again first.
  const PHOTO_FRESH_MS = 25 * 60 * 1000;
  const photoStale = (p, now) => !!p.id && now - p.at > PHOTO_FRESH_MS;

  /** A fresh key: sent twice (after a slow answer, or from the outbox), the PC does it once. */
  const newKey = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

  // ---------------------------------------------------------------- prompts kept for later

  const SAVED_MAX = 12;
  const SAVED_TEXT = 1000;

  /** The saved prompts, cleaned: [{ text }]. */
  function savedOf(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(p => p && typeof p.text === 'string' && p.text.trim()).map(p => ({ text: p.text.trim().slice(0, SAVED_TEXT) })).slice(0, SAVED_MAX);
  }

  /** One more saved prompt, newest first: the same words aren't kept twice. { list } or { error }. */
  function savePrompt(list, text) {
    const t = String(text || '').trim().slice(0, SAVED_TEXT);
    if (!t) return { error: 'Type the task first, then save it.' };
    const rest = savedOf(list).filter(p => p.text !== t);
    if (rest.length >= SAVED_MAX) return { error: `That's ${SAVED_MAX} saved already. Remove one first.` };
    return { list: [{ text: t }, ...rest] };
  }

  const dropPrompt = (list, text) => savedOf(list).filter(p => p.text !== text);

  /** A saved prompt's chip: its first line, cut short. */
  function promptChip(text) {
    const first = String(text || '').split('\n').find(l => l.trim()) || '';
    const s = first.trim().replace(/\s+/g, ' ');
    return s.length > 32 ? `${s.slice(0, 31).trimEnd()}…` : s;
  }

  // ---------------------------------------------------------------- read aloud

  const SPOKEN_MAX = 4000;

  /** A reply as it should be read aloud: no markdown marks, code said to be code, links as their words. */
  function spokenText(md) {
    return String(md || '')
      .replace(/```[\s\S]*?(```|$)/g, ' (some code) ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
      .replace(/(\*\*|__|\*|_|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/^\s*(\|.*\|)\s*$/gm, line => line.replace(/\|/g, ' ').replace(/-{3,}/g, ''))
      .replace(/https?:\/\/\S+/g, 'a link')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, SPOKEN_MAX);
  }

  // ---------------------------------------------------------------- a word on a line of a diff

  /** A reply about one line of a change: where it is, the line itself, and what you said. */
  function lineComment({ path, row, said }) {
    const n = row?.kind === 'del' ? row.a : row?.b;
    const where = `${path}${Number.isFinite(n) ? `, line ${n}` : ''}${row?.kind === 'del' ? ' (a line this turn removed)' : ''}`;
    const code = String(row?.text ?? '').trim().slice(0, 300);
    return `In ${where}:\n\n    ${code || '(an empty line)'}\n\n${String(said || '').trim()}`;
  }

  // ---------------------------------------------------------------- a copy that clashes with its branch

  /** What Claude is asked when Bring it home clashes: the same words as the desk's "Ask him to sort it out" (tab-git.js). */
  const clashPrompt = base => `Merge ${base} into this branch (git merge ${base}), resolve the conflicts so both sides' intent survives, run the tests if there are any, and commit. Then tell me it's ready to bring home.`;

  // ---------------------------------------------------------------- answering several at once, and with a swipe

  /**
   * Prompts on this PC that ask exactly the same thing (the PC's own key,
   * main's pocket/batch.js), two or more, in the order they came: "Allow all 3".
   * One from another PC, or with no key (a question, a plan, a warned one), is never in one.
   */
  function sameGroups(prompts) {
    const by = new Map();
    for (const p of Array.isArray(prompts) ? prompts : []) {
      if (!p || p.pcId || typeof p.same !== 'string' || !p.same) continue;
      if (!by.has(p.same)) by.set(p.same, []);
      by.get(p.same).push(p);
    }
    return [...by.values()].filter(g => g.length >= 2);
  }

  // How far a card goes before it answers: a third of its width, at least this.
  const SWIPE_MIN_PX = 96;
  const SWIPE_SHARE = 0.35;
  // Under this it's still a tap or a scroll, not a swipe yet.
  const SWIPE_START_PX = 12;
  // A touch this close to the screen's left edge is iOS's back gesture, not a swipe.
  const SWIPE_EDGE_PX = 24;
  /** Whether a prompt answers with a swipe: only a plain Allow-or-Deny one, on a phone that may answer. */
  const swipeable = (p, canAct) => !!canAct && !!p && !p.deskOnly && !p.once && !p.warnings?.length && !p.questions && !p.planText && !p.pcId;
  /**
   * Where a swipe is: 'scroll' (more up and down than across: the list scrolls),
   * 'none' (not far enough yet), or 'allow' / 'deny' once past the line.
   */
  function swipeAnswer(dx, dy, width) {
    if (Math.abs(dy) > Math.abs(dx)) return 'scroll';
    // Mostly across, or it's not an answer: a diagonal drag lets go as nothing.
    if (Math.abs(dy) * 2 >= Math.abs(dx)) return 'none';
    const line = Math.max(SWIPE_MIN_PX, (Number(width) || 0) * SWIPE_SHARE);
    if (Math.abs(dx) < line) return 'none';
    return dx > 0 ? 'allow' : 'deny';
  }

  // ---------------------------------------------------------------- which agent runs it

  // Named as harness/registry.js names them; anything else reads as Claude Code, the default.
  const AGENTS = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode' };
  /** { key, label } for a conversation's harness id. */
  const agentOf = id => {
    const key = typeof id === 'string' && Object.hasOwn(AGENTS, id) ? id : 'claude';
    return { key, label: AGENTS[key] };
  };
  /** Whether to mark agents at all: only once a conversation runs on another one. "Claude" on every card says nothing. */
  const mixedAgents = view => (view?.tabs || []).some(t => agentOf(t?.harness).key !== 'claude');

  // ---------------------------------------------------------------- feel
  /** How a buzz feels: a light tap that it went, a heavier three that it didn't. */
  const HAPTIC = Object.freeze({ allow: [6, 30, 6], deny: 12, fail: [40, 60, 40, 60, 40] });
  const minutesOf = hhmm => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
    return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null;
  };
  /** Whether quiet hours ({ enabled, from, to }, "HH:MM") cover a time; a window over midnight does too. */
  function inQuiet(quiet, at = new Date()) {
    if (!quiet?.enabled) return false;
    const from = minutesOf(quiet.from), to = minutesOf(quiet.to);
    if (from == null || to == null || from === to) return false;
    const now = at.getHours() * 60 + at.getMinutes();
    return from < to ? now >= from && now < to : now >= from || now < to;
  }

  /** Pull to refresh: how far the beach has to come down, in CSS px, before letting go refreshes it. */
  const PULL_AT = 72;
  /** Where a pull stands: the drag damped by half, and whether it's far enough. */
  function pullOf(dy) {
    const d = Math.max(0, Math.min(PULL_AT * 1.5, (Number(dy) || 0) / 2));
    return { shift: Math.round(d), ready: d >= PULL_AT / 2, label: d >= PULL_AT / 2 ? 'Let go to refresh' : 'Pull to refresh' };
  }

  const api = {
    agentOf, clashPrompt, mixedAgents, HAPTIC, PULL_AT, inQuiet, pullOf,
      sameGroups, swipeable, swipeAnswer, SWIPE_EDGE_PX, SWIPE_START_PX,
    OUTBOX_MAX, SAVED_MAX, SETTLE_MS, STANDING, ago, announcements, awayLine, backoff, byDay, clock, day, dayLabel, doingLine, dropPrompt, duration, endLine, fold, formatCode, headline, holdRedraw, inline,
    isIos, keepItem, afterSend, pageShort, photoStale, draftFor, draftPut, draftsOf, outboxMark, outboxNext, keyBytes, laneRows, lineComment, markdown, modeLabel, newKey, outboxDrop, outboxOf, outboxPut, parsePatch, plural, promptChip, route, savePrompt, savedOf, sections, spokenText, sseParser,
    tappedHash, tokens,
    SHORT_VERSION_ASK, SHORT_VERSION_MIN, contextMeter, longReply, stepLabel, stepLine,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PocketLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
