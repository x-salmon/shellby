// What each turn cost, so usage can plan itself. Every turn that ends leaves a
// row: which project, what kind of ask it was (a fix, a review, a question…),
// on which model, and how much of the 5-hour window it took. From those rows
// estimate() says what a message you're typing usually costs, before you send
// it, and whether it would carry you past the line you keep for yourself.
//
// The prompt itself is never kept: only its category and a size bucket. The
// ledger stays on this PC (config.turnCosts) and Clear all history wipes it.
//
// Claude Code only reports how full the window is, so a turn's share comes two
// ways: the rise in the 5-hour reading its own conversation reported while it
// ran (pctRise, whole percent, may be null), and the model-weighted tokens it
// spent (spend.js weightOf). Rows without a rise are turned into percent with
// the weight-per-percent ratio the rows with both have shown.
//
// Pure: callers pass `now` (test/usage-ledger.test.js).

const { planWindow } = require('../limits');

const DAY = 24 * 60 * 60 * 1000;
const KEEP_MS = 60 * DAY;
const MAX_ROWS = 2000;
const MIN_SAMPLES = 3;     // fewer than this and a guess would only be noise
const RECENT = 30;         // the newest rows of a tier are the ones that count
const RATIO_ROWS = 200;    // rows with both a rise and a weight, for the weight→% ratio
const WINDOW_SLACK_MS = 10 * 60 * 1000;

const CATEGORIES = ['question', 'review', 'tests', 'fix', 'feature', 'refactor', 'docs', 'tidy', 'other'];
const SIZES = ['s', 'm', 'l'];
// 'ultracode' is a run, not a turn (runcost.js): it leaves a row when it ends, and turn estimates leave it out.
const KINDS = ['tab', 'routine', 'workflow', 'ultracode'];
const RUN_ID = /^[\w-]{1,80}$/;

// First match wins, so the order settles "fix the failing test" (a fix) and
// "review the docs" (a review).
/** @type {[string, RegExp][]} */
const RULES = [
  ['review', /\b(review|look over|code review|audit|critique|sanity[- ]check|go over)\b/],
  ['fix', /\b(fix(es|ed|ing)?|bug(s|gy)?|broken|crash(es|ing)?|error(s)?|fail(s|ing|ed|ure)?|debug|regression|doesn'?t work|not working|issue)\b/],
  ['tests', /\b(tests?|testing|spec(s)?|coverage|unit test|e2e|jest|vitest|pytest)\b/],
  ['refactor', /\b(refactor(ing)?|restructure|rename|extract|split (up|out)|clean ?up the code|simplify|reorgani[sz]e|move .* into)\b/],
  ['docs', /\b(docs?|documentation|readme|changelog|comments?|docstrings?|jsdoc)\b/],
  ['tidy', /\b(tidy|lint|format(ting)?|prettier|typos?|bump|upgrade|update (the )?dep(endencie)?s|sort|organi[sz]e|summari[sz]e|summary|commit|push)\b/],
  ['feature', /\b(add|build|create|implement|make|new|support|write|introduce|feature|wire up)\b/],
];
const QUESTION = /^(what|why|how|where|when|who|which|is|are|does|do|can|could|should|would|explain|tell me|show me)\b/;

/** What kind of ask a prompt is. Only this word is kept, never the prompt. */
function classify(text) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return 'other';
  const asked = QUESTION.test(t) || t.endsWith('?');
  for (const [cat, re] of RULES) {
    // A question about something ("why does this fail?") is still that something,
    // but "how do I add…" or "what's new" is just a question.
    if (re.test(t) && !(asked && cat === 'feature')) return cat;
  }
  return asked ? 'question' : 'other';
}

/** A prompt's length as a bucket: short, medium or long. */
function sizeOf(text) {
  const n = String(text || '').length;
  return n < 200 ? 's' : n < 1000 ? 'm' : 'l';
}

/** 'claude-opus-4-8' -> 'opus', 'sonnet' -> 'sonnet'; '' when there's nothing to go on. */
function modelFamily(id) {
  const m = String(id || '').toLowerCase().match(/opus|sonnet|haiku|fable/);
  return m ? m[0] : '';
}

const num = v => (Number.isFinite(v) && v >= 0 ? v : null);
const clip = (s, n) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n) : '');

function cleanTokens(t) {
  if (!t || typeof t !== 'object') return null;
  const out = { input: num(t.input) || 0, output: num(t.output) || 0, cacheRead: num(t.cacheRead) || 0, cacheWrite: num(t.cacheWrite) || 0 };
  return out.input + out.output + out.cacheRead + out.cacheWrite ? out : null;
}

/** @typedef {NonNullable<ReturnType<typeof normalizeRow>>} Row */

/** One row read from disk or handed in, cleaned, or null if it can't be used. */
function normalizeRow(r) {
  if (!r || typeof r !== 'object' || !Number.isFinite(r.at)) return null;
  const weight = num(r.weight) || 0;
  const pctRise = num(r.pctRise);
  const weekRise = num(r.weekRise);
  if (!weight && pctRise === null && weekRise === null) return null;
  return {
    at: r.at,
    pk: clip(r.pk, 400).toLowerCase() || null,
    project: clip(r.project, 80) || null,
    model: clip(r.model, 60),
    category: CATEGORIES.includes(r.category) ? r.category : 'other',
    size: SIZES.includes(r.size) ? r.size : 's',
    kind: KINDS.includes(r.kind) ? r.kind : 'tab',
    rid: typeof r.rid === 'string' && /^[\w-]{1,64}$/.test(r.rid) ? r.rid : null,
    // A workflow step's workflow and run, or an Ultracode run's id, so past runs can be added up (runcost.js).
    wf: typeof r.wf === 'string' && RUN_ID.test(r.wf) ? r.wf : null,
    run: typeof r.run === 'string' && RUN_ID.test(r.run) ? r.run : null,
    helpers: Number.isInteger(r.helpers) && r.helpers > 0 ? r.helpers : 0, // subagents the turn sent
    branch: clip(r.branch, 200) || null,
    weight: Math.round(weight),
    pctRise,
    weekRise, // the weekly window's rise, for plans measured by the week (limits.js planWindow)
    durationMs: num(r.durationMs),
    turns: num(r.turns),
    tokens: cleanTokens(r.tokens),
    ok: r.ok !== false,
  };
}

/** Whatever was saved, as rows oldest first, within the last 60 days and the cap. */
function normalize(raw, now) {
  return (Array.isArray(raw) ? raw : []).map(normalizeRow).filter(/** @type {(r: Row | null) => r is Row} */ (r => !!r && now - r.at < KEEP_MS))
    .sort((/** @type {Row} */ a, /** @type {Row} */ b) => a.at - b.at).slice(-MAX_ROWS);
}

/** The ledger plus one turn's row (a new array; old rows pruned, capped). */
function record(ledger, row, now) {
  const kept = (Array.isArray(ledger) ? ledger : []).filter(r => now - r.at < KEEP_MS);
  const clean = normalizeRow({ ...row, at: now });
  return (clean ? [...kept, clean] : kept).slice(-MAX_ROWS);
}

const BRANCH_DAYS = 7;
const TOP_BRANCHES = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What each branch of one project cost over the last BRANCH_DAYS: [{ branch,
 * weight, turns, pctRise (null with no readings), share (of the project's
 * spend) }], costliest first. Turns from before branches were kept, or on no
 * branch, are left out.
 */
function byBranch(rows, { pk, now, days = BRANCH_DAYS, top = TOP_BRANCHES }) {
  const key = String(pk || '').toLowerCase();
  if (!key) return [];
  const mine = (Array.isArray(rows) ? rows : []).filter(r => r.pk === key && now - r.at < days * DAY_MS);
  const total = mine.reduce((n, r) => n + r.weight, 0);
  const by = new Map();
  for (const r of mine) {
    if (!r.branch) continue;
    const b = by.get(r.branch) || { branch: r.branch, weight: 0, turns: 0, pctRise: null };
    by.set(r.branch, { ...b, weight: b.weight + r.weight, turns: b.turns + 1, pctRise: r.pctRise === null ? b.pctRise : (b.pctRise || 0) + r.pctRise });
  }
  return [...by.values()]
    .map(b => ({ ...b, share: total ? b.weight / total : null }))
    .sort((a, b) => b.weight - a.weight || a.branch.localeCompare(b.branch))
    .slice(0, top);
}

/**
 * How far the 5-hour window rose between two readings ({ pct, resetsAt }),
 * or null with nothing to compare. A new window starts from nothing, so all
 * of its level is the rise; resets a few minutes apart are the same window.
 */
function riseOf(prev, next) {
  if (!prev || !next || !Number.isFinite(prev.pct) || !Number.isFinite(next.pct)) return null;
  const same = Number.isFinite(prev.resetsAt) && Number.isFinite(next.resetsAt)
    ? Math.abs(prev.resetsAt - next.resetsAt) < WINDOW_SLACK_MS
    : next.pct >= prev.pct;
  return same ? Math.max(0, next.pct - prev.pct) : next.pct;
}

/**
 * A row's rise in one window: pctRise for the 5-hour one, weekRise for the
 * weekly one (plans with no 5-hour window). null when it wasn't seen.
 * @param {{ pctRise?: number | null, weekRise?: number | null }} row
 * @param {string} [window]
 */
const riseIn = (row, window = 'fiveHour') => (window === 'sevenDay' ? row.weekRise ?? null : row.pctRise ?? null);

/** Percent of the window per unit of weight, from rows that have both; null without enough. */
function ratioOf(ledger, window = 'fiveHour') {
  const both = ledger.filter(r => riseIn(r, window) !== null && r.weight > 0).slice(-RATIO_ROWS);
  if (both.length < MIN_SAMPLES) return null;
  const pct = both.reduce((n, r) => n + /** @type {number} */ (riseIn(r, window)), 0);
  const weight = both.reduce((n, r) => n + r.weight, 0);
  return pct > 0 && weight > 0 ? pct / weight : null;
}

/** What one row cost as % of the window, or null when it can't be said. */
function pctOf(row, ratio, window = 'fiveHour') {
  const rise = riseIn(row, window);
  if (rise !== null) return rise;
  return ratio !== null && row.weight > 0 ? row.weight * ratio : null;
}

/** The p-th quantile (0..1) of sorted numbers, interpolated. */
function quantile(sorted, p) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

const round1 = n => Math.round(n * 10) / 10;

/**
 * What a turn like this usually costs. query: { pk, category, model, now }.
 * -> { pct, low, high, samples, basis } where pct is the median % of the
 * 5-hour window and low/high the middle half. basis says what it's drawn
 * from: 'project+kind' (this project, this kind of ask), 'project', 'kind'
 * (this kind of ask anywhere), or 'none' (fewer than 3 to go on).
 * Within a tier, rows on the same model family are preferred when there are enough.
 */
function estimate(ledger, { pk = null, category = 'other', model = '', now = Date.now(), window = 'fiveHour' } = {}) {
  // An Ultracode run's row is a run of many agents, not a turn like this one (runcost.js has those).
  const rows = (Array.isArray(ledger) ? ledger : []).filter(r => now - r.at < KEEP_MS && r.ok !== false && r.kind !== 'ultracode');
  const ratio = ratioOf(rows, window);
  const key = pk ? String(pk).toLowerCase() : null;
  const family = modelFamily(model);
  /** @type {[string, (r: any) => boolean][]} */
  const tiers = [
    ['project+kind', r => !!key && r.pk === key && r.category === category],
    ['project', r => !!key && r.pk === key],
    ['kind', r => r.category === category],
  ];
  for (const [basis, match] of tiers) {
    let costs = rows.filter(match).map(r => ({ r, pct: pctOf(r, ratio, window) })).filter(x => x.pct !== null);
    const same = family ? costs.filter(x => modelFamily(x.r.model) === family) : [];
    if (same.length >= MIN_SAMPLES) costs = same;
    if (costs.length < MIN_SAMPLES) continue;
    const sorted = costs.slice(-RECENT).map(x => /** @type {number} */ (x.pct)).sort((a, b) => a - b);
    return {
      pct: round1(quantile(sorted, 0.5)), low: round1(quantile(sorted, 0.25)), high: round1(quantile(sorted, 0.75)),
      samples: sorted.length, basis,
    };
  }
  return { pct: null, low: null, high: null, samples: 0, basis: 'none' };
}

/**
 * Would this estimate carry the plan's window past the line (the 5-hour one,
 * or the weekly one on a plan without it: limits.js planWindow)? The line is
 * 100 − reserve with the spending guard on (guard.js), else 100. usage is the
 * last reading (limits.js shape); a reading for a window already reset says
 * nothing. -> { over, line, now: current %, left, resetsAt, window } (over
 * false, the rest null, without a current reading).
 */
function advise(est, usage, { on = true, reserve = 25 } = {}, now = Date.now()) {
  const window = planWindow(usage) || 'fiveHour';
  const w = usage?.[window];
  const line = on ? 100 - reserve : 100;
  if (!w || !Number.isFinite(w.pct) || !Number.isFinite(w.resetsAt) || w.resetsAt <= now) return { over: false, line, now: null, left: null, resetsAt: null, window };
  const left = Math.max(0, line - w.pct);
  const over = est?.basis !== 'none' && Number.isFinite(est?.pct) && est.pct > 0 && w.pct + est.pct > line;
  return { over, line, now: w.pct, left, resetsAt: w.resetsAt, window };
}

/**
 * Should a message be held for the reset instead of sent? Only when you've
 * asked for it, there's an estimate to go on, it would cross the line, and
 * it's yours: routines and workflows have the spending guard instead.
 */
function shouldHold({ enabled, estimate: est, advice, kind = 'tab' }) {
  return !!enabled && kind === 'tab' && est?.basis !== 'none' && !!advice?.over;
}

/**
 * A suggestion for a routine on a top model whose runs are small: 'sonnet'
 * (say "Runs like this usually suit Sonnet"), or null. Never changes anything.
 * routine: { id, model }; defaultModel: what '' means today (config.model).
 */
const SMALL_RUN_PCT = 3;
function routineSuggestion(ledger, routine, defaultModel = '', now = Date.now()) {
  if (!routine?.id) return null;
  const family = modelFamily(routine.model || defaultModel);
  // '' with no default set is Claude Code's own pick, which is usually the top model.
  if (family && family !== 'opus' && family !== 'fable') return null;
  const rows = (Array.isArray(ledger) ? ledger : []).filter(r => r.rid === routine.id && now - r.at < KEEP_MS);
  const ratio = ratioOf(Array.isArray(ledger) ? ledger : []);
  const costs = rows.map(r => pctOf(r, ratio)).filter(p => p !== null);
  if (costs.length < MIN_SAMPLES) return null;
  const mean = costs.reduce((n, p) => n + p, 0) / costs.length;
  return mean <= SMALL_RUN_PCT ? 'sonnet' : null;
}

/**
 * For a conversation about to start on a top model: does this kind of ask
 * usually suit Sonnet? -> { model: 'sonnet', pct, cheaper, measured } or null.
 * Only for questions, docs and tidy-ups that usually cost SMALL_RUN_PCT or
 * less. cheaper is what your own Sonnet rows of that kind show when there are
 * enough (measured), else pct scaled by the list prices (spend.js: 3 to 5).
 * Never changes anything.
 */
const SUGGEST_KINDS = ['question', 'docs', 'tidy'];
const SONNET_SHARE = 3 / 5;
function modelSuggestion(ledger, { pk = null, category = 'other', model = '', now = Date.now() } = {}) {
  const family = modelFamily(model);
  if (!SUGGEST_KINDS.includes(category) || (family && family !== 'opus' && family !== 'fable')) return null;
  const here = estimate(ledger, { pk, category, model: model || 'opus', now });
  const pct = here.pct;
  if (!['project+kind', 'kind'].includes(here.basis) || pct === null || pct <= 0 || pct > SMALL_RUN_PCT) return null;
  const onSonnet = estimate((Array.isArray(ledger) ? ledger : []).filter(r => modelFamily(r.model) === 'sonnet'), { pk, category, model: 'sonnet', now });
  const sonnetPct = ['project+kind', 'kind'].includes(onSonnet.basis) && onSonnet.pct !== null && onSonnet.pct < pct ? onSonnet.pct : null;
  return { model: 'sonnet', pct, cheaper: sonnetPct ?? round1(pct * SONNET_SHARE), measured: sonnetPct !== null };
}

module.exports = {
  classify, sizeOf, modelFamily, normalize, normalizeRow, record, byBranch, riseOf, riseIn, ratioOf, pctOf, estimate, advise, shouldHold,
  routineSuggestion, modelSuggestion, quantile, CATEGORIES, KINDS, KEEP_MS, MAX_ROWS, MIN_SAMPLES, SMALL_RUN_PCT,
};
