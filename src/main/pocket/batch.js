// Shellby on your phone: "Allow all 3" for prompts that ask the very same
// thing (docs/PHONE.md). Only a plain prompt has a key: one the phone may
// answer with Allow or Deny and nothing else. A question, a plan, one for the
// desk and one the card warns about (allowed once, after reading it) never
// does, so none is ever answered in a batch. The key is the tool and its whole
// input, so two prompts share one only when they would do exactly the same
// thing. wiring/pocket.js's answer-all checks every prompt again by its key
// on the PC, whatever the phone sent. Pure.
const crypto = require('crypto');
const { appDeskOnlyReason, appCaution } = require('../channels/replies');

const MIN_BATCH = 2;
const MAX_BATCH = 20;
const OWN_SHEETS = ['AskUserQuestion', 'ExitPlanMode'];

// Object keys sorted, so the same input written in another order is the same.
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** The key prompts that ask the same thing share, or null for one never answered in a batch. */
function batchKey(item) {
  if (!item || typeof item.toolName !== 'string' || OWN_SHEETS.includes(item.toolName)) return null;
  if (appDeskOnlyReason(item) || appCaution(item)) return null;
  const input = item.input && typeof item.input === 'object' ? item.input : {};
  return crypto.createHash('sha256').update(`${item.toolName}\n${stable(input)}`).digest('hex').slice(0, 24);
}

const str = (v, n = 100) => (typeof v === 'string' && v.length > 0 && v.length <= n ? v : null);

/**
 * Which prompts a batch answers. body: { decision, prompts: [{ tabId, requestId }] }.
 * pendingOf(tabId, requestId) -> the waiting prompt or undefined.
 * -> { decision, items: [{ tabId, requestId }] } | { error }
 * @returns {{ error: string, decision?: undefined, items?: undefined } | { error?: undefined, decision: string, items: { tabId: string, requestId: string }[] }}
 */
function planBatch(body, pendingOf) {
  const b = body && typeof body === 'object' ? body : {};
  if (!['allow', 'deny'].includes(b.decision)) return { error: 'That answer is not one the phone can give.' };
  const list = Array.isArray(b.prompts) ? b.prompts : null;
  if (!list || list.length < MIN_BATCH || list.length > MAX_BATCH) return { error: `Answer between ${MIN_BATCH} and ${MAX_BATCH} at once.` };
  const seen = new Set();
  /** @type {string | null} */ let key = null;
  const items = [];
  for (const p of list) {
    const tabId = str(p?.tabId, 200);
    const requestId = str(p?.requestId);
    if (!tabId || !requestId) return { error: "That answer wasn't one Shellby takes." };
    if (seen.has(`${tabId}\n${requestId}`)) continue;
    seen.add(`${tabId}\n${requestId}`);
    const item = pendingOf(tabId, requestId);
    if (!item) continue; // answered meanwhile: the rest still go
    const k = batchKey(item);
    if (!k) return { error: 'One of those needs its own answer. Answer them one at a time.' };
    if (key && k !== key) return { error: "Those don't all ask the same thing. Answer them one at a time." };
    key = k;
    items.push({ tabId, requestId });
  }
  if (!items.length) return { error: 'Those were already answered.' };
  return { decision: b.decision, items };
}

module.exports = { MAX_BATCH, MIN_BATCH, batchKey, planBatch };
