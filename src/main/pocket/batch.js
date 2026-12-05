// Shellby on your phone: "Allow all 3" for prompts that ask the very same
// thing (docs/PHONE.md). Only a plain prompt has a key: one the phone may
// answer with Allow or Deny and nothing else. A question, a plan, one for the
// desk, one the card warns about (allowed once, after reading it) and one
// with any Heads up (it deletes, it reaches outside the project) never does,
// so none is ever answered in a batch. The key covers the tool and its whole
// input, where it runs (the conversation's folder, its copy's when it has one)
// and which helper asks, so two prompts share one only when they would do
// exactly the same thing in the same place. It's an HMAC under a key made
// fresh each run, so the phone learns nothing about an input from it.
// wiring/pocket.js's answer-all checks every prompt again by its key on the
// PC, whatever the phone sent. Pure, but for the key.
const crypto = require('crypto');
const { appDeskOnlyReason, appCaution } = require('../channels/replies');

const MIN_BATCH = 2;
const MAX_BATCH = 20;
const OWN_SHEETS = ['AskUserQuestion', 'ExitPlanMode'];
const SECRET = crypto.randomBytes(32);

// Object keys sorted, so the same input written in another order is the same.
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/**
 * The key prompts asking the same thing in the same place share, or null for one never answered in a batch.
 * @param {any} item the waiting prompt
 * @param {string | null | undefined} cwd where its conversation runs (tab.session.cwd: its copy's folder when it has one)
 */
function batchKey(item, cwd) {
  if (!item || typeof item.toolName !== 'string' || OWN_SHEETS.includes(item.toolName)) return null;
  if (typeof cwd !== 'string' || !cwd) return null;
  if (Array.isArray(item.warnings) && item.warnings.length) return null;
  if (appDeskOnlyReason(item) || appCaution(item)) return null;
  const input = item.input && typeof item.input === 'object' ? item.input : {};
  const helper = typeof item.agent?.type === 'string' ? item.agent.type : '';
  return crypto.createHmac('sha256', SECRET).update(stable([item.toolName, cwd, helper, input])).digest('hex').slice(0, 24);
}

const str = (v, n = 100) => (typeof v === 'string' && v.length > 0 && v.length <= n ? v : null);
const tooFew = () => ({ error: `Answer between ${MIN_BATCH} and ${MAX_BATCH} at once.` });

/**
 * Which prompts a batch answers. body: { decision, prompts: [{ tabId, requestId }] }.
 * pendingOf(tabId, requestId) -> { item, cwd } for a waiting prompt, or undefined.
 * skipped: the ones answered meanwhile.
 * @returns {{ error: string, decision?: undefined, items?: undefined, skipped?: undefined } | { error?: undefined, decision: string, items: { tabId: string, requestId: string }[], skipped: number }}
 */
function planBatch(body, pendingOf) {
  const b = body && typeof body === 'object' ? body : {};
  if (!['allow', 'deny'].includes(b.decision)) return { error: 'That answer is not one the phone can give.' };
  const list = Array.isArray(b.prompts) ? b.prompts : null;
  if (!list || list.length < MIN_BATCH || list.length > MAX_BATCH) return tooFew();
  const seen = new Set();
  /** @type {string | null} */ let key = null;
  const items = [];
  let skipped = 0;
  for (const p of list) {
    const tabId = str(p?.tabId, 200);
    const requestId = str(p?.requestId);
    if (!tabId || !requestId) return { error: "That answer wasn't one Shellby takes." };
    if (seen.has(`${tabId}\n${requestId}`)) continue;
    seen.add(`${tabId}\n${requestId}`);
    const found = pendingOf(tabId, requestId);
    if (!found?.item) { skipped++; continue; } // answered meanwhile: the rest still go
    const k = batchKey(found.item, found.cwd);
    if (!k) return { error: 'One of those needs its own answer. Answer them one at a time.' };
    if (key && k !== key) return { error: "Those don't all ask the same thing. Answer them one at a time." };
    key = k;
    items.push({ tabId, requestId });
  }
  // Counted once the same prompt sent twice is one: a batch is never a single answer in disguise.
  if (seen.size < MIN_BATCH) return tooFew();
  if (!items.length) return { error: 'Those were already answered.' };
  return { decision: b.decision, items, skipped };
}

module.exports = { MAX_BATCH, MIN_BATCH, batchKey, planBatch };
