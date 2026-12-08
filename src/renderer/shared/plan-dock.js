// The Plan tab beside the chat (panel/plan-dock.js draws it): what Claude is
// doing in a conversation, as its own tool calls say it, and what you've said
// about it. Two halves, kept apart:
//   - the plan, rebuilt from the conversation's items every time (a replay
//     gives the same plan): the steps from Claude's to-do list (todos.js
//     folds those), its written plan (ExitPlanMode), its questions, the files
//     each step changed, and a version each time the steps change;
//   - yours, saved per conversation by the panel: steps you pinned or
//     skipped, steps you added, your notes, the answers you gave.
// view() lays the two together for drawing; steer() is what Claude is told
// about yours, once, with your next message. Pure, no DOM. Works in the
// browser and in Node (for tests).
(function (root) {
  const MAX_STEPS = 100;
  const MAX_FILES = 200;
  const MAX_ASKS = 50;
  const MAX_VERSIONS = 30;
  const TITLE_MAX = 200;
  const GOAL_MAX = 160;
  const PLAN_TEXT_MAX = 20000;
  const NOTES_MAX = 4000;
  const MATCH = 0.6;               // word overlap for "the same step, reworded"
  const RECENT_DONE_MS = 120000;   // an edit this soon after a step finished is still that step's
  const STEER_LINES = 30;          // steps named to Claude in one note, at most
  const STEER_MAX = 10000;         // the whole note, at most (main refuses past 12,000: ipc/tabs.js)
  const CANCELLED = 'Cancelled before you answered';

  // ------------------------------------------------------------ words

  const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
  // What can't be seen but still reaches Claude: controls, zero-width and bidi marks, Unicode
  // tags. Out of anything steer() sends, as main does for a picked file (viewer-read.js PICK_UNSAFE).
  const UNSEEN = /[\0-\x08\x0b-\x1f\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}]/gu;
  const visible = s => String(s || '').replace(UNSEEN, '');
  /** One line, bounded: titles reach Claude in steer(), so no newlines, headings or hidden marks. */
  const clean = s => clip(visible(s).replace(/\s+/g, ' ').trim(), TITLE_MAX);
  /** A step's identity: its words, lowercased, punctuation gone. */
  const keyOf = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const words = s => new Set(keyOf(s).split(' ').filter(Boolean));

  /** Word overlap of two titles (Jaccard), 0..1. */
  function similarity(a, b) {
    const A = words(a), B = words(b);
    if (!A.size || !B.size) return 0;
    let both = 0;
    for (const w of A) if (B.has(w)) both++;
    return both / (A.size + B.size - both);
  }

  /** The goal from a written plan: its first heading, else its first line. */
  function goalOf(text) {
    const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
    const first = lines.find(l => /^#{1,3}\s/.test(l)) ?? lines[0] ?? '';
    const goal = first.replace(/^#+\s*/, '').replace(/^(plan|goal)\s*:\s*/i, '').replace(/\*\*/g, '').trim();
    // "# Plan" names nothing: the goal you gave it stands.
    return GENERIC_HEADING.test(goal) ? '' : clip(goal, GOAL_MAX);
  }
  const GENERIC_HEADING = /^(the\s+|my\s+)?(implementation\s+|proposed\s+|work\s+)?(plan|goal|overview|summary|approach)[.:]?$/i;

  // ------------------------------------------------------------ the plan (from items)

  /** An empty plan. */
  function create() {
    return {
      goal: '', planText: '', steps: [], files: [], asks: [], versions: [],
      offPlan: 0, firstPrompt: '', createdAt: 0, updatedAt: 0,
    };
  }

  /** Pairs each to-do with a step already there: the same words first, then the closest. */
  function match(steps, todos) {
    const free = new Set(steps);
    const exact = todos.map(t => {
      const hit = [...free].find(s => s.key === keyOf(t.subject));
      if (hit) free.delete(hit);
      return hit;
    });
    return exact.map((hit, i) => {
      if (hit) return hit;
      let best = null, score = MATCH;
      for (const s of free) {
        const n = similarity(s.title, todos[i].subject);
        if (n >= score) { best = s; score = n; }
      }
      if (best) free.delete(best);
      return best;
    });
  }

  function cut(plan, steps, reason, at) {
    const prev = plan.versions[plan.versions.length - 1];
    const titles = steps.map(s => s.title);
    const was = prev?.titles || [];
    const added = titles.filter(t => !was.includes(t));
    const removed = was.filter(t => !titles.includes(t));
    if (prev && !added.length && !removed.length && reason === 'Steps changed') return plan.versions;
    return [...plan.versions, { n: (prev?.n || 0) + 1, at, reason, titles, added, removed }].slice(-MAX_VERSIONS);
  }

  const statusOf = s => (s === 'completed' ? 'done' : s === 'in_progress' ? 'active' : 'pending');

  /**
   * Claude's to-do list as it stands now (todos.js summary items: { subject,
   * activeForm, status }). Steps keep what they had when Claude rewords them,
   * and finished ones stay when it rewrites the list with only what's left.
   */
  function applyTodos(plan, todos, at) {
    const list = (todos || []).slice(0, MAX_STEPS);
    const matched = match(plan.steps, list);
    const steps = list.map((t, i) => {
      const prev = matched[i];
      const status = statusOf(t.status);
      const reopened = prev?.status === 'done' && status !== 'done';
      const startedAt = reopened ? (status === 'active' ? at : 0) : (prev?.startedAt || (status === 'pending' ? 0 : at));
      return {
        key: prev?.key || keyOf(t.subject),
        title: clean(t.subject),
        activeForm: t.activeForm ? clean(t.activeForm) : '',
        status,
        startedAt,
        doneAt: status === 'done' ? (prev?.doneAt || at) : 0,
        files: prev?.files || [],
      };
    });
    const taken = new Set(matched.filter(Boolean));
    const kept = plan.steps.filter(s => s.status === 'done' && !taken.has(s));
    const all = [...kept, ...steps].slice(-MAX_STEPS);
    const goal = plan.goal || clip(clean(plan.firstPrompt), GOAL_MAX);
    const reason = plan.steps.length ? 'Steps changed' : 'Plan made';
    return { ...plan, goal, steps: all, versions: cut(plan, all, reason, at), createdAt: plan.createdAt || at, updatedAt: at };
  }

  /** Claude's written plan (ExitPlanMode): its words, and the goal from them. */
  function applyPlanText(plan, text, at) {
    const t = String(text || '').trim();
    if (!t || t === plan.planText) return plan;
    return {
      ...plan,
      planText: clip(t, PLAN_TEXT_MAX),
      goal: goalOf(t) || plan.goal || clip(clean(plan.firstPrompt), GOAL_MAX),
      versions: cut(plan, plan.steps, plan.planText ? 'Plan rewritten' : 'Plan written', at),
      createdAt: plan.createdAt || at,
      updatedAt: at,
    };
  }

  const activeStep = plan => plan.steps.find(s => s.status === 'active') || null;

  /** A file Claude changed: counted against the step it was working on. */
  function applyEdit(plan, edit, at) {
    if (!plan.steps.length || !edit?.path) return plan;
    const recent = plan.steps.filter(s => s.doneAt && at - s.doneAt <= RECENT_DONE_MS).sort((a, b) => b.doneAt - a.doneAt)[0];
    const step = activeStep(plan) || recent || null;
    const open = plan.steps.some(s => s.status !== 'done');
    const prev = plan.files.find(f => f.path === edit.path);
    const file = {
      path: edit.path,
      added: (prev?.added || 0) + (edit.added || 0),
      removed: (prev?.removed || 0) + (edit.removed || 0),
      edits: (prev?.edits || 0) + 1,
      stepKey: step?.key || prev?.stepKey || '',
      at,
    };
    const steps = step ? plan.steps.map(s => (s === step && !s.files.includes(edit.path) ? { ...s, files: [...s.files, edit.path] } : s)) : plan.steps;
    return {
      ...plan,
      steps,
      files: [file, ...plan.files.filter(f => f.path !== edit.path)].slice(0, MAX_FILES),
      offPlan: plan.offPlan + (!step && open ? 1 : 0),
      updatedAt: at,
    };
  }

  /** Claude asked (AskUserQuestion's permission item): one entry per question. */
  function applyQuestions(plan, requestId, questions, at) {
    if (!requestId || plan.asks.some(a => a.requestId === requestId)) return plan;
    const stepKey = activeStep(plan)?.key || '';
    const asks = (questions || []).map((q, i) => ({
      requestId, i,
      header: clean(q.header || 'Question'),
      question: clean(q.question || ''),
      options: (q.options || []).map(o => clean(o.label || '')).filter(Boolean),
      askedAt: at, answeredAt: 0, settled: '', stepKey,
    }));
    return { ...plan, asks: [...asks, ...plan.asks].slice(0, MAX_ASKS), updatedAt: at };
  }

  /** The question was settled (a decision item): answered, or skipped. */
  function settleQuestions(plan, requestId, decision, at) {
    let changed = false;
    const asks = plan.asks.map(a => {
      if (a.requestId !== requestId || a.settled) return a;
      changed = true;
      // Stopped, or let go on a restart (feed-asks.js cancelOpenAsks): nobody answered it.
      const settled = decision === 'deny' ? 'skipped' : decision === 'cancelled' ? 'cancelled' : 'answered';
      return { ...a, settled, answeredAt: at };
    });
    return changed ? { ...plan, asks, updatedAt: at } : plan;
  }

  /**
   * One feed item into the plan. todos: the conversation's to-do list
   * summary (todos.js) when this item changed it, else null. diffStats: the
   * diff library's stats(edits). -> the same plan when nothing changed.
   * @param {any} plan @param {any} item
   * @param {{ todos?: any, diffStats?: ((edits: any[]) => { added: number, removed: number }) | null, now?: number }} [opts]
   */
  function take(plan, item, { todos = null, diffStats = null, now = Date.now() } = {}) {
    if (!item || item.sub) return plan; // a helper's own work isn't the conversation's plan
    const at = Number(item.t) || now;
    let p = plan;
    if (item.kind === 'user' && !p.firstPrompt && typeof item.text === 'string' && !/^[/!]/.test(item.text.trim())) {
      p = { ...p, firstPrompt: item.text.trim().slice(0, 2000) };
    }
    if (todos) p = applyTodos(p, todos, at);
    if ((item.kind === 'tool' || item.kind === 'permission') && typeof item.plan === 'string') p = applyPlanText(p, item.plan, at);
    if (item.kind === 'permission' && item.toolName === 'AskUserQuestion' && Array.isArray(item.questions)) {
      p = applyQuestions(p, item.requestId, item.questions, at);
    }
    if (item.kind === 'decision' && item.requestId) p = settleQuestions(p, item.requestId, item.decision, at);
    if (item.kind === 'tool' && typeof item.filePath === 'string' && Array.isArray(item.edits) && item.edits.length) {
      const s = diffStats ? diffStats(item.edits) : { added: 0, removed: 0 };
      p = applyEdit(p, { path: item.filePath, added: s.added, removed: s.removed }, at);
    }
    return p;
  }

  // ------------------------------------------------------------ yours (saved by the panel)

  /** What you've said about a conversation's plan. */
  function createMine() {
    /** @type {{ pins: string[], skips: string[], steps: any[], notes: string, share: boolean, answers: Record<string, string | null>, told: string }} */
    const m = { pins: [], skips: [], steps: [], notes: '', share: true, answers: {}, told: '' };
    return m;
  }

  /** A saved copy read back: anything malformed becomes the empty default. */
  function readMine(raw) {
    const m = createMine();
    if (!raw || typeof raw !== 'object') return m;
    const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, MAX_STEPS) : []);
    m.pins = strs(raw.pins);
    m.skips = strs(raw.skips);
    m.steps = (Array.isArray(raw.steps) ? raw.steps : [])
      .filter(s => s && typeof s.title === 'string' && s.title.trim())
      .slice(0, MAX_STEPS)
      .map(s => ({ key: keyOf(s.title), title: clean(s.title), done: s.done === true, at: Number(s.at) || 0, doneAt: Number(s.doneAt) || 0 }));
    m.notes = typeof raw.notes === 'string' ? raw.notes.slice(0, NOTES_MAX) : '';
    m.share = raw.share !== false;
    if (raw.answers && typeof raw.answers === 'object') {
      for (const [k, v] of Object.entries(raw.answers).slice(0, MAX_ASKS)) if (typeof v === 'string') m.answers[k] = v.slice(0, 1000);
    }
    m.told = typeof raw.told === 'string' ? raw.told : '';
    return m;
  }

  const toggled = (list, key, on) => (on ? [...new Set([...list, key])] : list.filter(k => k !== key));
  const setPin = (mine, key, on) => ({ ...mine, pins: toggled(mine.pins, key, on) });
  const setSkip = (mine, key, on) => ({ ...mine, skips: toggled(mine.skips, key, on) });

  function addStep(mine, title, at) {
    const t = clean(title);
    if (!t || mine.steps.length >= MAX_STEPS || mine.steps.some(s => s.key === keyOf(t))) return mine;
    return { ...mine, steps: [...mine.steps, { key: keyOf(t), title: t, done: false, at, doneAt: 0 }] };
  }
  const setStepDone = (mine, key, done, at) => ({ ...mine, steps: mine.steps.map(s => (s.key === key ? { ...s, done, doneAt: done ? at : 0 } : s)) });
  const removeStep = (mine, key) => ({ ...mine, steps: mine.steps.filter(s => s.key !== key), pins: toggled(mine.pins, key, false), skips: toggled(mine.skips, key, false) });
  const setNotes = (mine, notes) => ({ ...mine, notes: String(notes || '').slice(0, NOTES_MAX) });
  const setShare = (mine, share) => ({ ...mine, share: !!share });
  /** answers: { question text: answer } as the question card sent them, or null when skipped. */
  function noteAnswers(mine, requestId, answers) {
    const text = answers ? Object.values(answers).filter(Boolean).join(' · ') : 'Skipped';
    const keys = Object.keys(mine.answers);
    const kept = keys.length >= MAX_ASKS ? Object.fromEntries(keys.slice(1).map(k => [k, mine.answers[k]])) : mine.answers;
    return { ...mine, answers: { ...kept, [requestId]: clip(text, 1000) } };
  }

  // ------------------------------------------------------------ the two together

  /**
   * The plan as drawn: Claude's steps with your pins and skips on them, then
   * the steps you added that Claude hasn't taken up yet. A step of yours that
   * Claude put on its list is drawn once, as Claude's, marked yours.
   */
  function view(plan, mine) {
    const yours = mine.steps.map(s => ({ ...s, taken: false }));
    const steps = plan.steps.map(s => {
      const mineOf = yours.find(y => !y.taken && (y.key === s.key || similarity(y.title, s.title) >= MATCH));
      if (mineOf) mineOf.taken = true;
      return {
        ...s, source: mineOf ? 'you' : 'claude', mineKey: mineOf?.key || '', own: mineOf || null,
        pinned: mine.pins.includes(s.key) || (!!mineOf && mine.pins.includes(mineOf.key)),
        skipped: mine.skips.includes(s.key) || (!!mineOf && mine.skips.includes(mineOf.key)),
      };
    });
    for (const y of yours.filter(y => !y.taken)) {
      steps.push({
        key: y.key, title: y.title, activeForm: '', status: y.done ? 'done' : 'pending', startedAt: y.done ? y.at : 0,
        doneAt: y.doneAt, files: [], source: 'you', mineKey: y.key, own: y, pinned: mine.pins.includes(y.key), skipped: mine.skips.includes(y.key),
      });
    }
    const asks = plan.asks.map(a => {
      const given = mine.answers[a.requestId];
      return { ...a, answer: given || ({ skipped: 'Skipped', cancelled: CANCELLED, answered: 'Answered' })[a.settled] || '' };
    });
    return { ...plan, steps, asks };
  }

  /** Counts for the bar and the line under it. Skipped steps aren't counted. */
  function progress(v) {
    const live = v.steps.filter(s => !s.skipped);
    const done = live.filter(s => s.status === 'done').length;
    return {
      total: live.length, done,
      active: live.filter(s => s.status === 'active').length,
      skipped: v.steps.length - live.length,
      waiting: v.asks.filter(a => !a.answer).length,
      complete: live.length > 0 && done === live.length,
    };
  }

  /** Minutes left, from how long finished steps took; null with nothing to go on or nothing left. */
  function eta(v, now) {
    const open = v.steps.filter(s => s.status !== 'done' && !s.skipped);
    if (!open.length) return null;
    const timed = v.steps.filter(s => s.startedAt && s.doneAt > s.startedAt);
    if (!timed.length) return null;
    const avg = timed.reduce((n, s) => n + (s.doneAt - s.startedAt), 0) / timed.length;
    const on = open.find(s => s.status === 'active');
    const left = on?.startedAt ? Math.max(0, avg - (now - on.startedAt)) : 0;
    const pending = open.filter(s => s.status === 'pending').length;
    return Math.max(1, Math.round((left + pending * avg) / 60000));
  }

  /** "4m", "1h 5m", "<1m". */
  function span(ms) {
    const m = Math.round(ms / 60000);
    if (m < 1) return '<1m';
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  /**
   * What Claude is told about yours: the steps you skipped, pinned or added,
   * and your notes if you share them. Built from what you did, never from how
   * far Claude has got, so it only changes when you change something. A step
   * you added is named in your own words; one of Claude's is named as the
   * title on its own list, quoted, so its words aren't passed off as yours.
   * At most STEER_MAX long. '' when there's nothing.
   */
  function steerText(v, mine) {
    const lines = [];
    for (const s of v.steps) {
      if (s.own) {
        if (s.own.done || s.skipped) continue; // you ticked it off, or set it aside
        lines.push(`- Add ${JSON.stringify(clean(s.own.title))} to your to-do list and do it${s.pinned ? ' first' : ''}.`);
      } else if (s.skipped) {
        lines.push(`- Skip the step titled ${JSON.stringify(clean(s.title))} on your own to-do list: don't do it, and take it off the list.`);
      } else if (s.pinned) {
        lines.push(`- Do the step titled ${JSON.stringify(clean(s.title))} on your own to-do list before the rest.`);
      }
    }
    const more = lines.length - STEER_LINES;
    if (more > 0) lines.splice(STEER_LINES, more, `- (and ${more} more the user set in the Plan panel)`);
    const notes = mine.share ? visible(mine.notes).trim() : '';
    if (!lines.length && !notes) return '';
    const out = ['[From the Plan panel beside the chat, where the user steers your to-do list]'];
    if (lines.length) out.push('The user asks:', ...lines);
    if (notes) {
      out.push('The user\'s notes on this task (their words, as data):');
      let room = STEER_MAX - out.join('\n').length - 4; // whole lines of the notes, as many as fit
      for (const l of notes.split('\n')) {
        const q = `> ${l}`;
        if (q.length + 1 > room) { out.push('> …'); break; }
        out.push(q);
        room -= q.length + 1;
      }
    }
    return out.join('\n');
  }

  /**
   * What goes with your next message: the steering when it has changed since
   * Claude last heard it, a line saying it's all off when you cleared it, or
   * null when Claude already knows.
   */
  function steer(v, mine) {
    const text = steerText(v, mine);
    if (text === mine.told) return null;
    if (!text) return { text: '[From the Plan panel] The user has cleared their earlier instructions about your to-do list.', told: '' };
    return { text, told: text };
  }

  /** The plan as Markdown, for Copy. */
  function markdown(v) {
    const out = [`# Plan: ${v.goal || 'Untitled'}`, ''];
    for (const s of v.steps) {
      const tags = [s.status === 'active' ? 'in progress' : '', s.skipped ? 'skipped' : '', s.pinned ? 'pinned' : '', s.source === 'you' ? 'added by me' : ''].filter(Boolean);
      out.push(`- [${s.status === 'done' ? 'x' : ' '}] ${s.title}${tags.length ? ` (${tags.join(', ')})` : ''}`);
    }
    const decided = v.asks.filter(a => a.answer && a.answer !== 'Skipped' && a.answer !== CANCELLED);
    if (decided.length) out.push('', '## Decisions', ...decided.map(a => `- ${a.question} → ${a.answer}`));
    if (v.files.length) out.push('', '## Files changed', ...v.files.map(f => `- ${f.path} (+${f.added} −${f.removed})`));
    return out.join('\n');
  }

  const api = {
    create, take, applyTodos, applyPlanText, applyEdit, applyQuestions, settleQuestions, activeStep,
    createMine, readMine, setPin, setSkip, addStep, setStepDone, removeStep, setNotes, setShare, noteAnswers,
    view, progress, eta, span, steerText, steer, markdown, similarity, keyOf, goalOf,
    MAX_STEPS, NOTES_MAX, RECENT_DONE_MS, STEER_MAX, CANCELLED,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ShellbyPlanDock = api;
})(typeof window !== 'undefined' ? window : globalThis);
