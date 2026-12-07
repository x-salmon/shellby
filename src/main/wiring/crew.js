// The crew (crew-roster.js): one lasting helper crab per agent type, with a
// record that grows every time Claude sends that agent out. Fed from each tab's
// items (wiring/sessions.js), kept in settings.json, shown on the Crew page and
// worn by the helper crabs on the desktop.
// Kept out of main.js, which only wires it up.
const roster = require('../crew-roster');
const { publicItem } = require('../wardrobe/service');

// Tools that change files: Claude using one after a helper reported back is the
// helper's finding being acted on.
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const COUNTED_KEPT = 500;
// How long a helper's news (a level reached, a find put to use) rides along to the crab window.
const NEWS_MS = 6000;
const AWAITING_TABS = 50;
// How a helper's run ended (task_notification / task_updated). Anything else
// that isn't 'running' (stopped, killed: you or Claude called it off) isn't the
// helper's doing, so it's no run at all, like the helpers a closed tab leaves.
const FAILED = new Set(['failed', 'error']);

/** d: what main shares (main.js `shared`). */
function wireCrew(d) {
  // Task ids already counted: a run is recorded once, however many events say it ended.
  const counted = new Set();
  // tabId -> [{ type, taskId, carried }]: finished runs that may yet be acted on.
  // A run is open for the rest of the turn it ended in; one that ended while the
  // tab was idle (a background helper) stays open through the next turn too.
  const awaiting = new Map();

  // taskId -> { name, level, until }: helpers whose run took them up a level.
  /** @type {Map<string, { name: string, level: number, until: number }>} */
  const news = new Map();
  // The last find Claude put to use, for the stamp that thunks down beside him.
  /** @type {{ seq: number, name: string, type: string, until: number }} */
  let stamp = { seq: 0, name: '', type: '', until: 0 };

  const state = () => d.config?.get('crew') || null;

  function save(next, before, { taskId = null, type = null } = {}) {
    if (next === before) return;
    d.config.set({ crew: next });
    d.send(d.panel, 'crew', view());
    const ups = roster.levelUps(before, next);
    for (const up of ups) d.sayText?.(`${up.name} made level ${up.level}!`, 'crew-level');
    // The helper that just finished walks home wearing its new level (withNews).
    const mine = taskId ? ups.find(u => u.type === roster.typeKey(type)) : null;
    if (mine && taskId) {
      news.set(taskId, { name: mine.name, level: mine.level, until: Date.now() + NEWS_MS });
      if (news.size > COUNTED_KEPT) news.delete(news.keys().next().value);
    }
    d.refreshCritter?.(); // a new level or hat shows on the helper straight away
  }

  function finished(tabId, tab, item) {
    const t = tab?.session?.tasks?.get(item.taskId);
    if (t?.status === 'running' && item.phase === 'started' && t.subagentType) {
      const before = state();
      return save(roster.enlist(before, t.subagentType, Date.now()), before); // named from its first trip out
    }
    if (!t || t.status === 'running' || counted.has(item.taskId)) return;
    counted.add(item.taskId);
    if (counted.size > COUNTED_KEPT) counted.delete(counted.values().next().value);
    const ok = t.status === 'completed';
    if (!ok && !FAILED.has(t.status)) return;
    const before = state();
    save(roster.recordRun(before, {
      type: t.subagentType, taskId: t.taskId, ok,
      what: t.description,
      tokens: t.usage?.tokens, toolUses: t.usage?.toolUses, durationMs: t.usage?.durationMs ?? (Date.now() - t.startedAt),
    }, Date.now()), before, { taskId: t.taskId, type: t.subagentType });
    if (!ok) return;
    d.bugdex?.assist(tabId, t.subagentType); // it jumps into the bug battles there (bugdex/battle.js)
    const list = awaiting.get(tabId) || [];
    awaiting.delete(tabId); // re-added last: the oldest tabs go first past the limit
    awaiting.set(tabId, [...list, { type: t.subagentType, taskId: t.taskId, carried: !tab.session.busy }].slice(-20));
    if (awaiting.size > AWAITING_TABS) awaiting.delete(awaiting.keys().next().value);
  }

  function edited(tabId) {
    const list = awaiting.get(tabId);
    if (!list?.length) return;
    awaiting.delete(tabId);
    const before = state();
    const after = roster.actedOn(before, list);
    save(after, before);
    if (after === before) return; // every run here was credited already
    // Claude put a helper's find to use: the helper gets the credit out loud, Shellby the XP.
    const name = roster.memberOf(after, list[list.length - 1].type)?.name;
    d.awardXp?.('helped', { label: name ? `Put ${name}'s find to use` : undefined });
    if (name) d.sayText?.(`${name} found it!`, 'crew', 6000);
    // ...and a stamp thunks down beside him, in the helper's colour (critter/crew.js).
    stamp = { seq: stamp.seq + 1, name: name || '', type: roster.typeKey(list[list.length - 1].type), until: Date.now() + NEWS_MS };
    d.refreshCritter?.();
  }

  // The turn ended: runs from it close; a background run gets one more turn.
  function turnEnded(tabId) {
    const left = (awaiting.get(tabId) || []).filter(e => e.carried).map(e => ({ ...e, carried: false }));
    if (left.length) awaiting.set(tabId, left);
    else awaiting.delete(tabId);
  }

  /** wiring/sessions.js: every item of every tab. Shellby's own tabs only. */
  function onItem(tabId, item, tab) {
    if (d.CAPTURE || !d.config) return;
    try {
      if (item.kind === 'task' && item.taskId) finished(tabId, tab, item);
      else if (item.kind === 'tool' && !item.parent && EDIT_TOOLS.has(item.name)) edited(tabId);
      else if (item.kind === 'result') turnEnded(tabId);
    } catch (err) {
      d.log?.info(`crew: ${err.message}`);
    }
  }

  // ---- the look on the desktop

  // The critter refreshes often (every helper's progress): each member's level
  // and look are worked out once per roster, and each hat copied once per item.
  /** @type {{ of: any, byType: Map<string, any> | null }} */
  let members = { of: undefined, byType: null };
  const membersNow = () => {
    const s = state();
    if (members.of !== s) members = { of: s, byType: new Map(roster.view(s).members.map(m => [m.type, m])) };
    return /** @type {Map<string, any>} */ (members.byType); // state() is never undefined, so the first call always fills it
  };
  const hatCopies = new WeakMap();
  function hatCopy(id) {
    const item = d.wardrobe?.item(id);
    if (!item) return null;
    if (!hatCopies.has(item)) hatCopies.set(item, publicItem(item));
    return hatCopies.get(item);
  }

  const shellbyHats = () => (d.wardrobe ? d.wardrobe.render().accessories.filter(a => a.slot === 'hat') : []);

  // A wardrobe hat as the sprite wants it, or Shellby's own for 'match'.
  function hatItem(wears, mine) {
    if (!wears) return [];
    if (wears === 'match') return mine();
    const it = hatCopy(wears);
    return it ? [it] : [];
  }

  /**
   * The crew as the critter window draws it: each running helper with its crew
   * member's name, level, colour and hat. Helpers from other apps (no member)
   * pass through as they were.
   */
  function dress(crew) {
    const byType = membersNow();
    const hats = d.wardrobe?.data?.crewOutfits !== false;
    let mine = null; // Shellby's hats, only if someone wears them
    const his = () => (mine ??= shellbyHats());
    return crew.map(c => {
      const m = c.tabId ? byType.get(roster.typeKey(c.type)) : null;
      if (!m) return c;
      return { ...c, name: m.name, level: m.level, hue: m.hue, accessories: hats ? hatItem(m.wears, his) : [] };
    });
  }

  /** The helpers that just left, with a level reached on the trip (tab-glance.js crewEnded). */
  function endedNow(ended) {
    if (!ended?.length || !news.size) return ended || [];
    const now = Date.now();
    for (const [id, n] of news) if (n.until <= now) news.delete(id);
    return roster.withNews(ended, Object.fromEntries(news));
  }

  /** A find Claude just put to use: { seq, name, hue } for 6 s, else null. The seq says it's a new one. */
  function stampNow() {
    if (!stamp.seq || stamp.until <= Date.now()) return null;
    return { seq: stamp.seq, name: stamp.name, hue: roster.memberOf(state(), stamp.type)?.hue ?? 0 };
  }

  /** The Crew page: the roster, each member's hat as drawn, and the hat ladder. */
  function view() {
    const v = roster.view(state());
    let mine = null;
    const his = () => (mine ??= shellbyHats());
    const hatsOn = d.wardrobe?.data?.crewOutfits !== false;
    const list = v.members.map(m => ({ ...m, accessories: hatsOn ? hatItem(m.wears, his) : [] }));
    const ladder = roster.HAT_LADDER.map(([level, id]) => ({ level, id, item: publicItem(d.wardrobe?.item(id)) }));
    return { ...v, members: list, ladder, hatsOn };
  }

  function rename(type, name) {
    const before = state();
    save(roster.rename(before, type, name), before);
    return view();
  }

  function setHat(type, hat) {
    const before = state();
    save(roster.setHat(before, type, hat), before);
    return view();
  }

  /** One member's look and level (and its bug specialty), or null. */
  const member = type => roster.memberOf(state(), type);

  /** These members helped beat a bug of this type. */
  function beat(types, bugType) {
    const before = state();
    save(roster.recordBeat(before, types, bugType), before);
  }

  return { dress, endedNow, stampNow, onItem, rename, setHat, view, member, beat };
}

module.exports = { wireCrew };
