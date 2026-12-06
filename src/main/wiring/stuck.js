// "He looks stuck" on your phone (stuck.js): a conversation going round in
// circles, or busy and silent for a long while. Goes through tellChannel, so it
// follows the 'stuck' event's tick, Guard my focus and quiet hours like the rest.
const { createStuckWatch, stuckBody } = require('../stuck');

const SWEEP_MS = 60 * 1000;

function wireStuck(d) {
  const watch = createStuckWatch();
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;

  // Routines and workflows report for themselves; a conversation of yours is the one to hear about.
  const counts = tab => !!tab && !tab.routineId && !tab.workflowRunId;

  function tell(s) {
    const tab = d.manager?.tabs.get(s.tabId);
    if (!counts(tab)) return;
    d.tellChannel?.({ kind: 'stuck', project: tab.title, body: stuckBody(s), tabId: s.tabId });
  }

  function watchStuck() {
    if (timer || !d.manager?.on) return;
    d.manager.on('item', (tabId, item) => {
      const s = watch.onItem(tabId, item);
      if (s) tell(s);
    });
    timer = setInterval(() => {
      const busy = [...(d.manager.tabs?.keys() || [])].filter(id => d.manager.isBusy(id));
      const waiting = id => (d.manager.tabs.get(id)?.session?.pending?.size || 0) > 0;
      for (const s of watch.sweep(busy, waiting)) tell(s);
    }, SWEEP_MS);
    timer?.unref?.();
  }

  return { watchStuck };
}

module.exports = { wireStuck };
