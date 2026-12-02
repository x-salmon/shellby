// Usage that plans itself: each turn's cost goes in a small ledger as it ends
// (usageLedger.js), and the panel asks what a message usually costs while you
// type it. Kept out of main.js, which only wires it up. Nothing here leaves
// the PC, and the prompt itself is never kept, only its category.
const guard = require('../guard');
const { coldResend, modelSwitch } = require('../cachebreak');
const usageLedger = require('../usage/ledger');
const runcost = require('../usage/runcost');
const modelPick = require('../model-pick');
const { onClaude } = require('../sessions');
const { hasKeyword: hasUltracode } = require('../../renderer/shared/ultracode');
const { clockTime } = require('../usage/service');
const { headBranch } = require('../gitinfo');
const { planWindow } = require('../limits');

const SAVE_DELAY_MS = 5000;   // turns end in bursts (a workflow's steps); one write when they settle

/** d: what main shares (main.js `shared`). */
function wireUsagePlan(d) {
  /** @type {ReturnType<typeof usageLedger.normalize> | null} */
  let ledger = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let saveTimer = null;
  // tabId -> the turn being measured: { turnId, startedAt, category, size, weight, rise, weekRise, sawUsage, sawWeek }
  const open = new Map();
  // The last reading of each window from any conversation: each new one's rise
  // is put down to the conversation that reported it (as recap.js does). The
  // weekly one counts for plans with no 5-hour window (limits.js planWindow).
  /** @type {{ fiveHour?: { pct: number, resetsAt: number } | null, sevenDay?: { pct: number, resetsAt: number } | null }} */
  let lastReadings = {};

  const rows = () => (ledger ??= usageLedger.normalize(d.config.get('turnCosts'), Date.now()));

  /** A turn is starting (sessions prepareTurn): note what kind of ask it is. */
  function beginTurn(tab) {
    if (d.CAPTURE || !tab?.turnId) return;
    const text = typeof tab.turnText === 'string' ? tab.turnText : '';
    tab.turnText = null; // the category is all that's kept
    // "Start fresh with a summary" goes on under the turn that asked for it, which has been counted.
    if (tab.costedTurn === tab.turnId || open.get(tab.id)?.turnId === tab.turnId) return;
    open.set(tab.id, {
      turnId: tab.turnId, startedAt: Date.now(),
      category: usageLedger.classify(text), size: usageLedger.sizeOf(text),
      weight: 0, rise: 0, weekRise: 0, sawUsage: false, sawWeek: false,
    });
  }

  /** One API call's model-weighted spend (spend.js weightOf). */
  function onSpend(tab, weight) {
    const t = tab && open.get(tab.id);
    if (t && Number.isFinite(weight) && weight > 0) t.weight += weight;
  }

  /** A usage reading from a conversation (stream.js usageFrom). */
  function onUsage(tabId, item) {
    const t = open.get(tabId);
    for (const [key, total, saw] of /** @type {const} */ ([['fiveHour', 'rise', 'sawUsage'], ['sevenDay', 'weekRise', 'sawWeek']])) {
      const w = item?.[key];
      if (!w || !Number.isFinite(w.pct)) continue;
      if (lastReadings[key] === undefined) lastReadings[key] = d.config.get('lastUsage')?.[key] || null;
      const rise = usageLedger.riseOf(lastReadings[key], w);
      lastReadings[key] = { pct: w.pct, resetsAt: w.resetsAt };
      if (t && rise !== null) {
        t[total] += rise;
        t[saw] = true;
      }
    }
  }

  /** Signed in as someone else: the next reading is the first of their plan, not a rise from the last account's. */
  function forgetReading() { lastReadings = {}; }

  /** The turn ended (timetrack onResult): its row goes in the ledger. A stopped turn is left out. */
  function endTurn(tab, result) {
    const t = open.get(tab.id);
    open.delete(tab.id);
    if (!t || t.turnId !== tab.turnId) return;
    tab.costedTurn = t.turnId;
    if (result?.interrupted || d.CAPTURE) return;
    const src = d.spendSource(tab);
    ledger = usageLedger.record(rows(), {
      pk: src.pk, project: src.project, kind: src.kind, rid: tab.routineId || null,
      // A workflow step's run and workflow, so past runs of it can be added up (usage/runcost.js); and the helpers the turn sent.
      run: tab.workflowRunId || null, wf: tab.workflowRunId ? d.workflows?.workflowOfRun(tab.workflowRunId) : null,
      helpers: Array.isArray(result?.cost?.helpers) ? result.cost.helpers.length : 0,
      // The branch the work was on: a copy's own, Claude's worktree's, or what the folder has checked out.
      branch: tab.worktree?.branch || tab.claudeWorktree?.branch || headBranch(tab.session?.cwd),
      model: modelOf(tab),
      category: t.category, size: t.size,
      weight: t.weight, pctRise: t.sawUsage ? t.rise : null, weekRise: t.sawWeek ? t.weekRise : null,
      durationMs: Number.isFinite(result?.durationMs) ? result.durationMs : Date.now() - t.startedAt,
      turns: result?.turns, tokens: result?.tokens, ok: !!result?.ok,
    }, Date.now());
    if (!saveTimer) saveTimer = setTimeout(save, SAVE_DELAY_MS);
  }

  const modelOf = tab => tab?.session?.lastModel || tab?.session?.model || d.config.get('model') || '';

  /**
   * An Ultracode run ended (session/ultra.js 'run'): a row of its own, so the
   * next one can be guessed at. Its agents' spend is what the meters got for it.
   */
  function endRun(tab, run) {
    if (d.CAPTURE || !tab || !run || !(run.weight > 0)) return;
    const src = d.spendSource(tab);
    ledger = usageLedger.record(rows(), {
      pk: src.pk, project: src.project, kind: 'ultracode', run: run.id, model: modelOf(tab),
      category: 'other', size: 's', weight: run.weight, pctRise: null, durationMs: run.durationMs, ok: run.ok,
    }, Date.now());
    if (!saveTimer) saveTimer = setTimeout(save, SAVE_DELAY_MS);
  }

  /**
   * What a run like this usually costs, before it starts (usage/runcost.js):
   * kind 'ultracode', 'workflow' (with its id) or 'fanout' (a turn asking for
   * several helpers), in cwd's plan. -> the view the panel shows, words included, or null.
   */
  function estimateRunFor(/** @type {{ kind?: string, workflowId?: string | null, cwd?: string | null }} */ { kind, workflowId = null, cwd = null } = {}) {
    const now = Date.now();
    const all = rows();
    const wf = kind === 'workflow' ? d.workflows?.get(workflowId) : null;
    if (kind === 'workflow' && !wf) return null;
    const reading = d.usageService.usageReading(cwd);
    const window = planWindow(reading) || 'fiveHour';
    const est = runcost.estimateRun(all, { kind, key: wf?.id || null, ratio: usageLedger.ratioOf(all, window), window, now });
    if (!est) return null;
    const settings = guard.settingsOf(k => d.config.get(k));
    const advice = usageLedger.advise(est, reading, settings, now);
    return runcost.view(est, advice, { name: wf?.name || null, resetText: advice.resetsAt ? clockTime(advice.resetsAt) : null, guardOn: settings.on });
  }

  function save() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (ledger && d.config) d.config.set({ turnCosts: ledger });
  }

  /** Clear all history: the ledger goes with it. */
  function clear() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    ledger = [];
    open.clear();
    d.config.set({ turnCosts: [] });
  }

  /**
   * What a message usually costs, for the composer: the estimate (usageLedger.js)
   * plus whether it would cross the line and whether to hold it for you.
   * -> { pct, low, high, samples, basis, category, project, over, line, nowPct,
   *      left, guardOn, resetsAt, hold, cold, suggest, run }, or for a /command only { rebuild }
   * rebuild: a /model switch that throws a warm cache away (cachebreak.js modelSwitch);
   * cold: a short message into a big conversation whose cache has gone cold
   * (cachebreak.js coldResend); suggest: Sonnet for a conversation that hasn't
   * started, when this kind of ask usually suits it (ledger.js modelSuggestion);
   * run: what the run this message starts usually costs (estimateRunFor), with
   * Ultracode on for the tab (opts.ultracode) or a message that asks for several helpers.
   */
  function estimateFor(tabId, text, { ultracode = false } = {}) {
    const now = Date.now();
    const tab = tabId ? d.manager?.tabs.get(tabId) : null;
    const src = tab ? d.spendSource(tab) : d.projectKeyOf(d.currentCwd());
    // A /command isn't a task to estimate: only whether it throws a warm cache away.
    if (String(text || '').trim().startsWith('/')) {
      return { basis: 'none', samples: 0, over: false, hold: false, rebuild: tab ? modelSwitch({ cache: tab.session?.cache, tokens: tab.session?.context?.tokens, text, now }) : null, cold: null, suggest: null, run: null };
    }
    const model = modelOf(tab);
    const category = usageLedger.classify(text);
    const cwd = tab ? tab.session?.cwd : d.currentCwd(); // whose plan it spends
    const reading = d.usageService.usageReading(cwd);
    const window = planWindow(reading) || 'fiveHour';
    const est = usageLedger.estimate(rows(), { pk: src.pk, category, model, now, window });
    const settings = guard.settingsOf(k => d.config.get(k));
    const advice = usageLedger.advise(est, reading, settings, now);
    const kind = tab?.routineId ? 'routine' : tab?.workflowRunId ? 'workflow' : 'tab';
    const runKind = ultracode ? 'ultracode' : runcost.fanout(text) ? 'fanout' : null;
    return {
      ...est, category, project: src.project,
      window, over: advice.over, line: advice.line, nowPct: advice.now, left: advice.left, guardOn: settings.on, resetsAt: advice.resetsAt,
      hold: usageLedger.shouldHold({ enabled: d.config.get('holdBigTasks') === true, estimate: est, advice, kind }),
      cold: tab && kind === 'tab' ? coldResend({ cache: tab.session?.cache, tokens: tab.session?.context?.tokens, text, now }) : null,
      suggest: tab && kind === 'tab' && !tab.session?.proc && !tab.session?.sessionId && !tab.ownModel
        ? usageLedger.modelSuggestion(rows(), { pk: src.pk, category, model, now }) : null,
      run: runKind && kind === 'tab' ? estimateRunFor({ kind: runKind, cwd }) : null,
    };
  }

  /**
   * A cheaper model for a small message, before it goes (model-pick.js): whether
   * to ask (or send it to the model you chose for its kind), what the message
   * usually takes on the tab's model and on Haiku, and the card's words.
   * -> { ask: true, cls, model, modelName, cheaper, estimate, words }
   *  | { auto, cls, model, modelName, cheaper } | { ask: false, why }
   */
  /** What the chat itself holds: the context past its first reading (the fixed setup), or all of it when unknown. */
  function grownTokens(session) {
    const tokens = session?.context?.tokens || 0;
    const base = Number.isFinite(session?.contextBase) ? session.contextBase : 0;
    return Math.max(0, tokens - base);
  }

  function suggestModel(tabId, text, { files = 0, ultracode = false } = {}) {
    const tab = tabId ? d.manager?.tabs.get(tabId) : null;
    if (!tab || !onClaude(tab) || tab.inTerminal) return { ask: false, why: 'tab' };
    // What it runs on now: the model asked for right after a switch, else the latest reply's, else the start's.
    const model = tab.session?.modelSwitched ? tab.session.model : (tab.session?.lastModel || tab.session?.initModel || tab.session?.model || '');
    const decision = modelPick.suggest({
      text, files, model, defaultModel: d.config.get('model') || '',
      enabled: d.config.get('modelSuggest') !== false, always: d.config.get('modelAlways') || {},
      ultracode: ultracode || hasUltracode(text), local: !!tab.localTarget, contextTokens: grownTokens(tab.session),
    });
    if (!decision.ask && !decision.auto) return decision;
    const named = { model: model || '', modelName: modelPick.familyName(model), cheaper: modelPick.CHEAPER };
    if (decision.auto) return { ...decision, ...named };
    const src = d.spendSource(tab);
    const est = modelPick.estimateSmall(rows(), { pk: src.pk, category: usageLedger.classify(text), model: model || 'opus', now: Date.now() });
    return { ...decision, ...named, estimate: est, words: modelPick.words({ cls: decision.cls, model, est }) };
  }

  /** A suggestion for the routine editor: 'sonnet' when its runs are small for the model it's on, else null. */
  function routineSuggestion(routine) {
    return usageLedger.routineSuggestion(rows(), routine, d.config.get('model') || '', Date.now());
  }

  /** What each branch of the project at cwd cost this week (ledger.js byBranch), for the Lean tab. */
  function branchCosts(cwd) {
    return cwd ? usageLedger.byBranch(rows(), { pk: d.projectKeyOf(cwd).pk, now: Date.now() }) : [];
  }

  return { beginTurn, onSpend, onUsage, forgetReading, endTurn, endRun, save, clear, estimateFor, estimateRunFor, suggestModel, routineSuggestion, branchCosts };
}

module.exports = { wireUsagePlan };
