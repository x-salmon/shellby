// What the phone is told (Shellby on your phone, pocket/server.js).
//
// The panel gets everything main knows; the phone gets a smaller, flatter copy
// made here: the conversations in the panel's own order, the prompts waiting
// on you, the crab, the usage window and the reset queue. A conversation the
// phone has open also gets its transcript, item by item, cut down to what a
// phone screen shows (phoneItem).
//
// Everything is clipped, and nothing here is a path the phone could hand back:
// a diff, an undo or a bring-home names a conversation and a turn, and main
// finds the rest itself (wiring/pocket.js).
//
// Pure: wiring/pocket.js gathers the inputs.
const path = require('path');
const { standing } = require('../../renderer/panel/tab-sort');
const { appDeskOnlyReason, appCaution, PLAN_MAX: MAX_PLAN, APP_SHOW_MAX } = require('../channels/replies');
const { normalizeQuiet } = require('./quiet');
const { normalizeRights } = require('./rights');
const { batchKey } = require('./batch');
const { validPicture } = require('../tool-pictures');
const { originOf, MAX_PEERS } = require('../hub/peers');
const { contextLevel } = require('../turncost');

const VERSION = 1;
const MAX_TABS = 40;
const MAX_WARNINGS = 4;          // the desk card's own; a phone caution comes on top, never in their place
const MAX_ITEMS = 300;          // a transcript's tail, when the phone opens it
const MAX_TEXT = 8000;          // Claude's reply, per item
const MAX_FILES = 60;
const MAX_PROJECTS = 60;
const MAX_QUESTIONS = 4;
const MAX_PICS = 4;              // pictures on one message or step (tool-pictures.js keeps 4 a result)
const PICTURE_RE = /\.(png|jpe?g|gif|webp)$/i;
const STANDINGS = ['asking', 'review', 'finished', 'working', 'quiet'];

const clip = (s, n) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
// One line: no control characters, runs of space squeezed.
const line = (s, n) => clip(String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(), n);
const num = v => (Number.isFinite(v) ? v : null);
const base = p => (typeof p === 'string' && p ? path.win32.basename(p) : '');

/**
 * The pictures among a message's attachments, in order. The phone is only told
 * how many: it asks for each by the message's turn and its place here, and main
 * finds the file (wiring/pocket.js onPicture).
 */
const pictureFiles = list => (Array.isArray(list) ? list : []).filter(f => typeof f === 'string' && PICTURE_RE.test(f)).slice(0, MAX_PICS);
/** A step's saved pictures (tool-pictures.js ids, never a path), as the phone asks for them. */
const toolPics = ids => (Array.isArray(ids) ? ids : []).filter(validPicture).slice(0, MAX_PICS);

/** One conversation, for the beach and its header. */
function phoneTab(t, extra = {}) {
  const ready = t.ready && !t.ready.reviewed ? {
    after: line(t.ready.after, 80), files: num(t.ready.files) || 0, added: num(t.ready.added) || 0, removed: num(t.ready.removed) || 0,
    at: num(t.ready.at), paths: (t.ready.paths || []).slice(0, 5).map(p => line(p, 160)),
  } : null;
  return {
    id: t.id,
    title: line(t.title, 120) || 'Untitled',
    folder: line(base(t.worktree?.originalCwd || t.cwd), 80),
    standing: standing(t),
    busy: !!t.busy, busySince: num(t.busySince), pending: t.pending || 0, crew: t.crew || 0,
    outcome: t.outcome || null, unread: !!t.unread,
    copy: t.worktree ? { branch: line(t.worktree.branch, 120), base: line(t.worktree.base, 120) } : null,
    ready,
    // Its last checks, and whether a run is going now (wiring/checks.js): the phone shows them on the conversation.
    checks: t.checks || extra.checksRunning ? { status: extra.checksRunning ? 'running' : line(t.checks.status, 20), after: line(extra.checksRunning?.after ?? t.checks?.after, 80) || null } : null,
    todos: t.todos ? { total: t.todos.total || 0, done: t.todos.done || 0, current: line(t.todos.current, 140) || null } : null,
    tokens: num(t.turnTokens),
    // The step it's on (a tool's name) and how full its context is, as the desk's meter reads it.
    tool: t.busy ? line(t.tool, 40) || null : null,
    context: Number.isFinite(t.context?.pct) ? { pct: Math.max(0, Math.min(100, Math.round(t.context.pct))), level: contextLevel(t.context.pct) } : null,
    planning: !!t.planning,
    compacting: !!t.compacting,
    mode: extra.mode || null,
    fromPhone: !!extra.fromPhone,
    canReply: !!extra.canReply,
    effort: typeof extra.effort === 'string' ? line(extra.effort, 10) : '',
    // The agent it runs on (harness/registry.js): Claude Code unless another was picked.
    harness: line(t.harness, 20) || 'claude',
  };
}

/** The file a prompt is about, and what it does to it: the phone shows the edit before you say yes. */
function preview(p) {
  const i = p.input && typeof p.input === 'object' ? p.input : {};
  // Whole, however long (up to APP_SHOW_MAX): the phone may allow these, so it must show all of them.
  if (typeof i.command === 'string') return { kind: 'command', command: clip(i.command, APP_SHOW_MAX) };
  if (p.toolName === 'Edit' && typeof i.file_path === 'string') {
    return { kind: 'edit', file: line(i.file_path, 300), old: clip(i.old_string, APP_SHOW_MAX), new: clip(i.new_string, APP_SHOW_MAX) };
  }
  if (p.toolName === 'MultiEdit' && Array.isArray(i.edits)) {
    const edits = i.edits.map(e => ({ old: clip(e?.old_string, APP_SHOW_MAX), new: clip(e?.new_string, APP_SHOW_MAX) }));
    return { kind: 'edit', file: line(i.file_path, 300), more: Math.max(0, edits.length - 1), edits };
  }
  if (p.toolName === 'Write' && typeof i.file_path === 'string') return { kind: 'write', file: line(i.file_path, 300), content: clip(i.content, APP_SHOW_MAX) };
  if (typeof i.url === 'string') return { kind: 'url', url: line(i.url, 500) };
  return null;
}

/** Claude's questions, options and all, as the desk's question card shows them. */
function phoneQuestions(p) {
  if (p.toolName !== 'AskUserQuestion' || !Array.isArray(p.input?.questions)) return null;
  return p.input.questions.slice(0, MAX_QUESTIONS).map(q => ({
    question: clip(q?.question, 500),
    header: line(q?.header, 40) || null,
    multiSelect: !!q?.multiSelect,
    options: (Array.isArray(q?.options) ? q.options : []).slice(0, 8).map(o => ({ label: clip(o?.label, 200), description: line(o?.description, 300) || null })),
  }));
}

/** The desk's "always" button for Claude Code's first suggestion (panel/feed-logic.js suggestionLabel), or null. */
function alwaysLabel(s) {
  if (!s || typeof s !== 'object') return null;
  if (s.type === 'setMode') return s.mode === 'acceptEdits' ? 'Allow all edits' : `Switch to ${line(s.mode, 20)}`;
  const r = s.type === 'addRules' ? s.rules?.[0] : null;
  if (r) return line(r.ruleContent ? `Always allow ${r.toolName}(${r.ruleContent.length > 24 ? r.ruleContent.slice(0, 22) + '…' : r.ruleContent})` : `Always allow ${r.toolName}`, 60);
  if (s.type === 'addDirectories') return 'Always allow this folder';
  return 'Always allow';
}

/** A permission prompt waiting on you. deskOnly: why the phone may only look (channels/replies.js). */
/** @param {any} p @param {(id: string) => string | undefined} titleOf @param {(id: string) => string | null | undefined} [cwdOf] where its conversation runs */
function phonePrompt(p, titleOf, cwdOf = () => null) {
  const deskOnly = appDeskOnlyReason(p);
  // Allowed from here all the same, once, with what the card can't show said first.
  const caution = deskOnly ? null : appCaution(p);
  const suggestion = Array.isArray(p.suggestions) ? p.suggestions[0] : null;
  return {
    tabId: p.tabId,
    requestId: line(p.requestId, 100),
    title: line(titleOf(p.tabId), 120) || 'Untitled',
    toolName: line(p.toolName, 60),
    label: line(p.label, 120),
    detail: line(p.detail, 400),
    ask: line(p.plain?.ask, 200) || null,
    warnings: [...(caution ? [caution] : []), ...(p.warnings || []).slice(0, MAX_WARNINGS)].map(w => line(w, 200)),
    helper: p.agent ? line(p.agent.description || p.agent.type, 80) : null,
    preview: preview(p),
    question: p.toolName === 'AskUserQuestion' ? line(p.questions?.[0]?.question, 300) : null,
    plan: p.toolName === 'ExitPlanMode' ? line(p.planSummary, 120) || 'A plan' : null,
    questions: phoneQuestions(p),
    // The whole plan, to be read before it's approved (the phone keeps Approve shut until you reach the end).
    planText: p.toolName === 'ExitPlanMode' ? clip(p.plan ?? p.input?.plan, MAX_PLAN) || null : null,
    deskOnly,
    // Allowed once, after reading what the card says it can't show: no swipe, no batch.
    once: !!caution || !!p.warnings?.length,
    // Prompts asking exactly the same thing share this (pocket/batch.js): "Allow all 3".
    same: batchKey(p, cwdOf(p.tabId)),
    // Questions and plans are answered on their own sheets: no always-allow there.
    always: deskOnly || caution || ['AskUserQuestion', 'ExitPlanMode'].includes(p.toolName) ? null : alwaysLabel(suggestion),
  };
}

/** The usage window, as the meter shows it. */
function phoneUsage(lastUsage, outlook, now) {
  const f = lastUsage?.fiveHour;
  const resetsAt = num(f?.resetsAt);
  return {
    pct: Number.isFinite(f?.pct) && (!resetsAt || resetsAt > now) ? Math.max(0, Math.min(100, Math.round(f.pct))) : null,
    resetsAt: resetsAt && resetsAt > now ? resetsAt : null,
    limit: outlook?.limit ? { name: line(outlook.limit.name, 40), resetsAt: num(outlook.limit.resetsAt), at: line(outlook.limit.at, 20) } : null,
    warning: outlook?.warning ? line(outlook.warning.text, 200) : null,
  };
}

/**
 * The rest of the Usage screen: the weekly window, the pace, and what the
 * spending guard keeps back of the 5-hour one (guard.js settingsOf).
 */
function usageDetail(lastUsage, outlook, guard, now) {
  const s = lastUsage?.sevenDay;
  const weekResets = num(s?.resetsAt);
  const live = weekResets == null || weekResets > now;
  const pace = outlook?.pace;
  return {
    weekPct: live && Number.isFinite(s?.pct) ? Math.max(0, Math.min(100, Math.round(s.pct))) : null,
    weekResetsAt: live ? weekResets : null,
    pace: pace && Number.isFinite(pace.pct) ? { perHour: num(pace.perHour), hitText: line(pace.hitText, 60) || null, warn: !!pace.warn } : null,
    guard: guard?.on ? { reserve: num(guard.reserve) || 0, ceiling: 100 - (num(guard.reserve) || 0) } : null,
    readAt: num(lastUsage?.at),
  };
}

/** Guard my focus, as the phone shows it and starts it. */
function phoneFocus(f, now) {
  if (!f?.phase || !num(f.endsAt) || f.endsAt <= now) return { phase: null, endsAt: null, minutes: null };
  return { phase: f.phase === 'break' ? 'break' : 'focus', endsAt: f.endsAt, minutes: num(f.minutes) };
}

function phoneHeld(h) {
  if (h.kind === 'routine') return { id: h.id, kind: 'routine', name: line(h.name, 120), atText: line(h.atText, 20) };
  if (h.kind === 'message') return { id: h.id, kind: 'message', name: line(h.text, 120), atText: line(h.atText, 20) };
  return {
    id: h.id, kind: 'task', name: line(h.name || h.prompt, 120), folder: line(h.folder, 80), atText: line(h.atText, 20), running: !!h.running,
    // A task that hasn't started anywhere yet can be reworded and moved up or down the queue.
    prompt: clip(h.prompt, 4000), when: h.when === 'tonight' ? 'tonight' : 'reset', started: !!h.tabId,
    // Reworded on the phone only when the phone queued it, not in Autonomous, and its words all fit here.
    editable: !!h.fromPhone && h.mode !== 'autonomous' && typeof h.prompt === 'string' && h.prompt.length <= 4000,
  };
}

/**
 * The PC itself, from Health's last reading (health/monitor.js latest): the CPU and
 * first GPU's load and heat, memory, and the battery. null when Health is off. Pure.
 */
function phoneMachine(sample, mood) {
  if (!sample || typeof sample !== 'object') return null;
  const deg = v => (Number.isFinite(v) ? Math.round(v) : null);
  const gpu = Array.isArray(sample.gpus) ? sample.gpus[0] : null;
  const b = sample.battery;
  return {
    cpu: { load: deg(sample.cpu?.load), temp: deg(sample.cpu?.temp) },
    gpu: gpu ? { load: deg(gpu.load), temp: deg(gpu.temp) } : null,
    ram: deg(sample.ram?.pct),
    battery: b && Number.isFinite(b.level) ? { level: deg(b.level), charging: num(b.rate) > 0 } : null,
    // Health's own word when something runs hot or full (health/rules.js moodFor).
    warn: mood?.level && mood.level !== 'ok' ? line(mood.text, 40) || null : null,
    hot: mood?.level === 'critical' ? 'critical' : mood?.level === 'warn' ? 'warn' : null,
  };
}

/**
 * The PC itself, as the hub's roster shows it (hub/host.js hostFacts): which
 * Windows and Shellby, memory, the system drive's free space, the agents it
 * can run. Cleaned again here like everything else the view carries. Pure.
 */
function phoneHost(h) {
  if (!h || typeof h !== 'object') return null;
  const ram = h.ram && typeof h.ram === 'object' && Number.isFinite(h.ram.totalGb) ? { usedGb: num(h.ram.usedGb), totalGb: h.ram.totalGb } : null;
  return {
    os: line(h.os, 30) || null,
    version: line(h.version, 20) || null,
    ram,
    diskFreeGb: num(h.diskFreeGb),
    agents: (Array.isArray(h.agents) ? h.agents : []).filter(a => ['claude', 'gemini', 'opencode', 'codex'].includes(a)),
  };
}

/**
 * The hub's other PCs (hub/peers.js), for the switcher: a name and the https
 * address on your tailnet where that PC serves its own Shellby. Never a token.
 * Each is checked again, so only a .ts.net address ever reaches a link.
 */
function phonePcs(list) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    const url = originOf(p?.origin);
    if (url && !out.some(o => o.url === url)) out.push({ name: line(p.name, 40) || new URL(url).hostname.split('.')[0], url });
  }
  return out.slice(0, MAX_PEERS);
}

const MAX_OTHER_TABS = 12;
const MAX_OTHER_PROMPTS = 10;
/**
 * Your other PCs, for the phone (wiring/pocket.js otherPcs): each one's name,
 * whether it's reachable, what's waiting on you there (hub/roster.js's prompts,
 * each marked with its PC so an answer goes back to it), its conversations'
 * titles, and its own address on your tailnet for anything more.
 * @param {any[]} rows
 */
function phoneOthers(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows.slice(0, MAX_PEERS) : []) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string') continue;
    const url = originOf(r.url);
    out.push({
      id: line(r.id, 40), name: line(r.name, 40) || 'A PC', url: url || null,
      live: r.live === true, state: line(r.state, 20), working: Number.isFinite(r.working) ? r.working : null,
      prompts: (Array.isArray(r.prompts) ? r.prompts.slice(0, MAX_OTHER_PROMPTS) : []).filter(p => p && typeof p === 'object').map(p => ({ ...p, pcId: line(r.id, 40), pcName: line(r.name, 40) || 'A PC', pcUrl: url || null })),
      tabs: (Array.isArray(r.tabs) ? r.tabs.slice(0, MAX_OTHER_TABS) : []).filter(x => x && typeof x === 'object').map(x => ({ id: line(x.id, 100), title: line(x.title, 120) || 'Untitled', busy: !!x.busy })),
    });
  }
  return out;
}

/**
 * The whole phone view.
 *   tabs:     sessions.js summary
 *   prompts:  waiting prompts, oldest first, each with its tabId
 *   crab:     { state, work, say, crew: [{ label, type }] }
 *   extras:   tabId -> { mode, fromPhone, canReply, checksRunning }
 *   outlook:  usage/service.js outlookView()
 *   lastUsage, held (heldViews), projects ([{ key, name }]), skin, limits, pushKey, mode (the desk's)
 *   rights:   this phone's level (pocket/rights.js): the app hides what it can't use
 *   quiet:    the quiet hours (pocket/quiet.js), shown and set on the Phone screen
 *   health, mood: Health's last reading and mood, for the PC line on the beach
 *   host:     the PC itself, for the hub's roster (hub/host.js)
 */
/** @param {Record<string, any>} [input] */
function phoneView({ pc = '', pcs = [], tabs = [], prompts = [], crab = null, extras = {}, outlook = null, lastUsage = null, held = [], projects = [], skin = null, limits = null, pushKey = null, allow = null, focus = null, guard = null, rights = null, quiet = null, mode = null, models = [], model = null, locals = [], health = null, mood = null, host = null, others = [], now = Date.now() } = {}) {
  const titleOf = id => tabs.find(t => t.id === id)?.title;
  const cwdOf = id => tabs.find(t => t.id === id)?.cwd;
  const order = id => STANDINGS.indexOf(id);
  const shown = tabs.slice(0, MAX_TABS).map(t => phoneTab(t, extras[t.id] || {}));
  // The panel's order: what's waiting on you first, then what's ready to look at.
  const sorted = shown.map((t, i) => ({ t, i })).sort((a, b) => (order(a.t.standing) - order(b.t.standing)) || (a.i - b.i)).map(x => x.t);
  return {
    v: VERSION,
    at: now,
    pc: line(pc, 80),
    crab: crab ? {
      state: line(crab.state, 20) || 'idle',
      work: crab.work ? line(crab.work, 20) : null,
      say: crab.say?.text ? line(crab.say.text, 60) : null,
      crew: (crab.crew || []).slice(0, 6).map(c => ({ label: line(c.label, 60), type: line(c.type, 40) })),
    } : { state: 'idle', work: null, say: null, crew: [] },
    tabs: sorted,
    prompts: prompts.slice(0, 20).map(p => phonePrompt(p, titleOf, cwdOf)),
    usage: { ...phoneUsage(lastUsage, outlook, now), ...usageDetail(lastUsage, outlook, guard, now) },
    focus: phoneFocus(focus, now),
    mode: line(mode, 20) || null, // the desk's mode: where a new task's picker starts
    // What a new task can start on (models.js), and the desk's own pick ('' or null: Claude Code's).
    models: (Array.isArray(models) ? models : []).slice(0, 40).map(m => ({ id: line(m?.id, 60), label: line(m?.label, 60) })).filter(m => m.id),
    model: line(model, 60) || null,
    // The local models on the PC a new task can run on instead (pocket/locals.js), as the desk's "On this PC".
    locals: (Array.isArray(locals) ? locals : []).slice(0, 40).map(n => line(n, 200)).filter(Boolean),
    allow: allow ? { push: !!allow.push, files: !!allow.files, otherPcs: !!allow.otherPcs } : { push: false, files: false, otherPcs: false },
    rights: normalizeRights(rights),
    quiet: normalizeQuiet(quiet),
    held: (held || []).slice(0, 20).map(phoneHeld),
    machine: phoneMachine(health, mood),
    host: phoneHost(host),
    pcs: phonePcs(pcs), // the hub's other PCs: the switcher opens each one's own page
    others: phoneOthers(others), // ...and what's waiting on them, answered through this PC (Settings → On your phone)
    projects: (projects || []).slice(0, MAX_PROJECTS).map(p => ({ key: line(p.key, 600), name: line(p.name, 80) })),
    skin: skin || null,
    limits: limits || null,
    pushKey: typeof pushKey === 'string' ? pushKey : null, // the PC's VAPID key, for pushManager.subscribe
  };
}

/**
 * One transcript item, as the phone draws it, or null for what it doesn't show
 * (thinking, usage, the toolbox, mod chatter).
 */
function phoneItem(item) {
  if (!item || typeof item !== 'object') return null;
  const sub = item.sub ? { sub: true, parent: line(item.parent, 100) } : {};
  switch (item.kind) {
    case 'user': {
      const turnId = line(item.turnId, 80) || null;
      const pics = turnId ? pictureFiles(item.attachments).length : 0;
      return { k: 'user', text: clip(item.text, 4000), turnId, ...(pics ? { pics } : {}) };
    }
    case 'text': return { k: 'text', text: clip(item.text, MAX_TEXT), ...sub };
    // /context: the PC draws a bar; the phone shows Claude Code's own table, as it always has.
    case 'context-usage': return { k: 'text', text: clip(item.text, MAX_TEXT) };
    case 'partial': return item.sub ? null : { k: 'partial', text: clip(item.text, MAX_TEXT) };
    case 'tool': {
      /** @type {Record<string, any>} */
      const out = { k: 'tool', id: line(item.id, 100), name: line(item.name, 60), label: line(item.label, 80), detail: line(item.detail, 300), ...sub };
      if (item.agent) out.agent = { type: line(item.agent.type, 60), description: line(item.agent.description, 160) };
      return out;
    }
    case 'tool_result': {
      const pics = toolPics(item.pictures);
      return { k: 'done', id: line(item.id, 100), error: !!item.isError, ...(item.isError ? { text: line(item.text, 300) } : {}), ...(pics.length ? { pics } : {}), ...sub };
    }
    case 'task': return {
      k: 'task', phase: line(item.phase, 20), taskId: line(item.taskId, 100), toolUseId: line(item.toolUseId, 100),
      description: line(item.description, 160), type: line(item.subagentType, 60), taskType: line(item.taskType, 30),
      status: line(item.status, 30), summary: line(item.summary, 300),
    };
    case 'permission': return { k: 'asked', requestId: line(item.requestId, 100), label: line(item.label, 80), detail: line(item.detail, 300), ...sub };
    case 'decision': return { k: 'decision', requestId: line(item.requestId, 100), decision: line(item.decision, 20), via: line(item.via, 20) || null };
    case 'result': return {
      k: 'end', ok: !!item.ok, interrupted: !!item.interrupted, error: item.ok ? null : line(item.trouble?.message || item.error, 300) || null,
      seconds: Number.isFinite(item.durationMs) ? Math.round(item.durationMs / 1000) : null, tokens: num(item.tokens),
      share: num(item.cost?.share), line: line(item.cost?.line, 120) || null,
    };
    case 'changes': return {
      k: 'changes', after: line(item.after, 80), turnId: line(item.turnId, 80) || null,
      added: num(item.added) || 0, removed: num(item.removed) || 0, more: num(item.more) || 0,
      files: (item.files || []).slice(0, MAX_FILES).map(f => ({ path: line(f.path, 300), status: line(f.status, 12), added: num(f.added) || 0, removed: num(f.removed) || 0, binary: !!f.binary })),
    };
    case 'undone': return { k: 'undone', after: line(item.after, 80) };
    case 'home': return { k: 'note', what: 'home', text: `Brought home to ${line(item.base, 80) || 'its branch'}${item.commits ? `, ${item.commits} commit${item.commits === 1 ? '' : 's'}` : ''}.` };
    case 'moved': return { k: 'note', what: 'moved', text: `In its own copy, on ${line(item.branch, 120)}.` };
    case 'phone': return { k: 'note', what: 'phone', text: 'Started from your phone.' };
    case 'pushed': return { k: 'note', what: 'pushed', text: 'Pushed.' };
    case 'checks': return { k: 'checks', status: line(item.status, 20), summary: line(item.summary || item.line, 200) || null, after: line(item.after, 80) || null };
    case 'error': return { k: 'note', what: 'error', text: line(item.trouble?.message || item.text, 300) };
    case 'compacted': return { k: 'note', what: 'compacted', text: 'Tidied the conversation up to make room.' };
    default: return null;
  }
}

/**
 * A transcript's tail, as phone items. Of a helper's own steps, only its latest
 * tool and what it last said come: that's all the phone draws of one, and a busy
 * helper's hundreds of steps would otherwise fill the tail and push out the
 * Agent call that draws its lane, leaving the phone nothing to show.
 */
function phoneItems(items) {
  const list = Array.isArray(items) ? items : [];
  const out = [];
  const kept = new Set(); // a helper's parent + kind, already kept from later on
  for (let i = list.length - 1; i >= 0 && out.length < MAX_ITEMS; i--) {
    const p = phoneItem(list[i]);
    // A partial is only ever on its way to being a text; the saved transcript has the text.
    if (!p || p.k === 'partial') continue;
    if (p.sub) {
      const key = `${p.parent}\n${p.k}`;
      if ((p.k !== 'tool' && p.k !== 'text') || kept.has(key)) continue;
      kept.add(key);
    }
    out.push(p);
  }
  return out.reverse();
}

module.exports = { phoneOthers, phoneHost, phonePcs, MAX_ITEMS, MAX_PICS, STANDINGS, pictureFiles, VERSION, clip, line, phoneHeld, phoneItem, phoneMachine, phoneItems, phonePrompt, phoneTab, phoneUsage, phoneView, preview };
