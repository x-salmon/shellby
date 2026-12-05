// "He looks stuck": a turn that runs the same tool on the same thing over and
// over, or one that's busy and hasn't moved for a long while. Pure: it's told
// each conversation's items and asked now and then; wiring/stuck.js tells your
// phone (the 'stuck' event), once per turn.

// The same tool on the same thing this many times in one turn.
const STUCK_REPEATS = 6;
// Busy, not waiting on you, and nothing new for this long.
const STUCK_QUIET_MS = 15 * 60 * 1000;

const signature = item => `${String(item.name ?? '')}\n${String(item.detail ?? item.label ?? '')}`;

/**
 * now(): the clock. -> { onItem(tabId, item) -> stuck | null, sweep(busy, waiting) -> [stuck], forget(tabId) }
 * where stuck = { tabId, reason: 'repeat' | 'quiet', tool?, times?, minutes? }.
 * @param {{ now?: () => number, repeats?: number, quietMs?: number }} [o] */
function createStuckWatch({ now = Date.now, repeats = STUCK_REPEATS, quietMs = STUCK_QUIET_MS } = {}) {
  /** @type {Map<string, { counts: Map<string, number>, open: Set<string>, last: number, told: boolean }>} */
  const turns = new Map();

  const turnOf = tabId => {
    let t = turns.get(tabId);
    if (!t) { t = { counts: new Map(), open: new Set(), last: now(), told: false }; turns.set(tabId, t); }
    return t;
  };

  function onItem(tabId, item) {
    if (!item || typeof item !== 'object' || !tabId) return null;
    if (item.kind === 'user') { turns.set(tabId, { counts: new Map(), open: new Set(), last: now(), told: false }); return null; }
    if (item.kind === 'result') { turns.delete(tabId); return null; }
    // A helper's tools count too: one going round in circles keeps the turn going round with it.
    const t = turnOf(tabId);
    t.last = now();
    // A tool still running (a long build, a test run) is him at work, not him stuck.
    if (item.kind === 'tool_result') { t.open.delete(String(item.id ?? '')); return null; }
    if (item.kind !== 'tool') return null;
    if (item.id) t.open.add(String(item.id));
    const key = signature(item);
    const times = (t.counts.get(key) || 0) + 1;
    t.counts.set(key, times);
    if (t.told || times < repeats) return null;
    t.told = true;
    return { tabId, reason: 'repeat', tool: String(item.label || item.name || 'a tool'), times };
  }

  /**
   * busy: tab ids at work. waiting(tabId): a prompt is waiting on you, which isn't him being stuck.
   * @param {string[]} busy @param {(tabId: string) => boolean} [waiting]
   */
  function sweep(busy, waiting = () => false) {
    const out = [];
    const at = now();
    for (const tabId of busy) {
      const t = turns.get(tabId);
      if (!t || t.told) continue;
      if (waiting(tabId) || t.open.size) { t.last = at; continue; }
      if (at - t.last < quietMs) continue;
      t.told = true;
      out.push({ tabId, reason: 'quiet', minutes: Math.round((at - t.last) / 60000) });
    }
    for (const id of [...turns.keys()]) if (!busy.includes(id)) turns.delete(id);
    return out;
  }

  return { onItem, sweep, forget: tabId => turns.delete(tabId) };
}

/** What the notification says about it. */
function stuckBody(s) {
  if (s?.reason === 'repeat') return `${s.tool}, ${s.times} times this turn. He may be going round in circles.`;
  return `Nothing new for ${s?.minutes || 0} minutes. He may be stuck.`;
}

module.exports = { createStuckWatch, stuckBody, STUCK_REPEATS, STUCK_QUIET_MS };
