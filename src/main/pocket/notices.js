// Shellby on your phone: the notifications a paired phone gets, through its
// own push service (pocket/push.js signs and encrypts them). wiring/pocket.js
// hands in its settings and its list of phones.
const channels = require('../channels');
const focus = require('../focus');
const { composeMessage } = require('../channels/messages');
const push = require('./push');
const { inQuietHours } = require('./quiet');
const { rightsOf } = require('./rights');
const { appCaution, appDeskOnlyReason, deskOnlyReason } = require('../channels/replies');

const PUSH_SUBJECT = 'https://getshellby.com/';
const ID_RE = /^[\w-]{1,100}$/;

/**
 * Where a tap on the notification opens: a permission prompt straight onto its
 * own screen (the app checks it's still waiting), anything else about a
 * conversation onto that conversation. No token rides along: the installed
 * app has its own.
 */
function urlFor(event) {
  const tab = ID_RE.test(String(event?.tabId ?? '')) ? event.tabId : null;
  if (!tab) return '/';
  if (event.kind === 'asking' && ID_RE.test(String(event.requestId ?? ''))) return `/#/prompt/${encodeURIComponent(tab)}/${encodeURIComponent(event.requestId)}`;
  return `/#/tab/${encodeURIComponent(tab)}`;
}

/**
 * A prompt the notification itself may answer, with Allow and Deny on it
 * (Android shows them; an iPhone opens the prompt's own screen): what the app
 * would answer with those two buttons, so not a question, a plan, or anything
 * that waits for the desk. -> { tabId, requestId } | null.
 */
function answerable(event, item) {
  if (event?.kind !== 'asking' || !item) return null;
  if (!ID_RE.test(String(event.tabId ?? '')) || !ID_RE.test(String(event.requestId ?? ''))) return null;
  if (['AskUserQuestion', 'ExitPlanMode'].includes(item.toolName) || appDeskOnlyReason(item) || appCaution(item)) return null;
  // A notification shows a line, not the whole command: a long one is answered in the app, where it's all there.
  if (deskOnlyReason(item)) return null;
  return { tabId: event.tabId, requestId: event.requestId };
}

// Control and direction marks gone, so a title can't pass for something it isn't.
const plainText = v => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, ' ').trim();

const ok = extra => ({ ok: true, ...extra });
const no = error => ({ ok: false, error });

/**
 * settings(), devices(), saveDevices(list), vapidKeys(), waitingPrompts():
 * as wiring/pocket.js keeps them. changed(): a phone's notifications went, for Settings.
 */
function createPocketNotices(d, { settings, devices, saveDevices, vapidKeys, waitingPrompts, changed }) {
  // The app icon's count: the prompts waiting. Only sent with a notification,
  // since a push that shows nothing is one iOS stops allowing.
  let promptsWaiting = 0;
  function badge(n) { promptsWaiting = n; }

  /**
   * One event from tellChannel (wiring/channels.js), to every paired phone that
   * asked for notifications. Its own settings, the same rules: Guard my focus,
   * the quick-task cut-off, and "always" for what the phone itself started.
   * Quiet hours (pocket/quiet.js) hold everything but a permission prompt,
   * which comes quietly, so the icon's badge still counts it.
   */
  function notify(event, { always = false } = {}) {
    const s = settings();
    if (!s.enabled || !d.config) return false;
    const targets = devices().filter(dv => dv.push);
    if (!targets.length) return false;
    const now = Date.now();
    const quiet = inQuietHours(s.quiet, now);
    if (quiet && event?.kind !== 'asking') return false;
    const tab = event?.tabId ? d.manager?.tabs.get(event.tabId) : null;
    const forced = always || !!tab?.fromPocket;
    if (!channels.shouldSend(event, s.notify, { focused: focus.guarding(d.config.get('focus'), now), always: forced })) return false;
    const keys = vapidKeys();
    if (!keys) return false;
    const m = composeMessage(event);
    const prompts = event.kind === 'asking' ? Math.max(promptsWaiting, waitingPrompts().length) : waitingPrompts().length;
    // Only once Settings allows it: a notification's buttons can work from a locked phone.
    const answer = s.allow?.notifyAnswers ? answerable(event, tab?.session?.pending?.get(event.requestId)) : null;
    const payload = {
      title: m.title, body: m.body,
      tag: event.tabId ? `${event.kind === 'asking' ? 'ask' : 'tab'}-${event.tabId}` : `shellby-${event.kind}`,
      url: urlFor(event),
      badge: prompts,
      at: now,
      ...(quiet ? { silent: true } : {}),
    };
    // Buttons only for a phone that may answer: a read-only one gets the plain notification.
    const forPhone = dv => (answer && rightsOf(dv) === 'full' ? { ...payload, answer } : payload);
    sendToPhones(targets, forPhone, { keys, ttl: event.kind === 'asking' ? 30 * 60 : 6 * 3600, urgency: m.priority === 'high' ? 'high' : 'normal' });
    return true;
  }

  // payload: the same for every phone, or each phone's own (dv => payload).
  function sendToPhones(targets, payload, { keys, ttl, urgency }) {
    for (const dv of targets) {
      const built = push.buildPushRequest(dv.push, typeof payload === 'function' ? payload(dv) : payload, { keys, subject: PUSH_SUBJECT, ttl, urgency });
      if (built.error) { d.log.info(`pocket push: ${built.error}`); continue; }
      push.sendPush(built).then(r => {
        if (r.gone) {
          // The phone dropped it (notifications turned off, app removed): forget it, quietly,
          // unless it subscribed again while this was on its way.
          saveDevices(devices().map(x => (x.id === dv.id && x.push?.endpoint === dv.push.endpoint ? { ...x, push: null } : x)));
          changed();
        } else if (!r.ok) d.log.info(`pocket push: ${r.error || r.status}`);
      }).catch(err => d.log.info(`pocket push: ${err.message}`));
    }
  }

  // "Working on it", quietly, for a task the phone started, when Settings asks
  // for it: the "done" for the same conversation (same tag) takes its place.
  const working = new Set();
  function noticeWork() {
    const s = settings();
    for (const [id, tab] of d.manager?.tabs || []) {
      const busy = d.manager.isBusy(id);
      if (!busy) { working.delete(id); continue; }
      if (working.has(id) || !(tab.fromPocket || tab.fromPhone)) continue;
      working.add(id);
      if (!s.enabled || !s.notify.enabled || !s.notify.working || inQuietHours(s.quiet)) continue;
      const targets = devices().filter(dv => dv.push);
      const keys = targets.length ? vapidKeys() : null;
      if (!keys) continue;
      sendToPhones(targets, {
        title: String(tab.title || 'Shellby').slice(0, 120), body: 'He’s working on it…', silent: true,
        tag: `tab-${id}`, url: `/#/tab/${encodeURIComponent(id)}`, badge: waitingPrompts().length, at: Date.now(),
      }, { keys, ttl: 30 * 60, urgency: 'low' });
    }
  }

  /**
   * A page's notify (or an agent's write to a page that asked for notify), to
   * every phone: named after the page, so you can tell a page talking from
   * Shellby himself. Tapping opens the page. Held in quiet hours and while
   * Guard my focus is on, like the rest; pocket/pages.js keeps it to one a
   * minute per page. -> whether it went.
   */
  function notifyPage({ id, name, title, body }) {
    const s = settings();
    if (!s.enabled || !s.notify.enabled || !ID_RE.test(String(id))) return false;
    const now = Date.now();
    if (inQuietHours(s.quiet, now) || focus.guarding(d.config?.get('focus'), now)) return false;
    const targets = devices().filter(dv => dv.push);
    const keys = targets.length ? vapidKeys() : null;
    if (!keys) return false;
    // Named as a page (plainText): a page called "Shellby" can't pass for Shellby's own prompt.
    sendToPhones(targets, {
      title: `Page · ${plainText(name) || 'untitled'}`.slice(0, 120), body: plainText(body ? `${title}: ${body}` : title).slice(0, 600),
      tag: `page-${id}`, url: `/#/page/${encodeURIComponent(id)}`, badge: waitingPrompts().length, at: now,
    }, { keys, ttl: 6 * 3600, urgency: 'normal' });
    return true;
  }

  /**
   * Continue on phone: the desk hands one conversation to every phone that may
   * act on it (full rights, notifications on). A tap opens it there. Asked for
   * there and then, so quiet hours and Guard my focus don't hold it.
   * -> { ok, phones } | { ok: false, error }
   */
  function sendTab(tabId) {
    const s = settings();
    if (!s.enabled) return no('Shellby on your phone is off. Turn it on in Settings → Alerts → On your phone.');
    if (s.notify?.enabled === false) return no('Phone notifications are off. Turn them on in Settings → Alerts → On your phone.');
    if (!ID_RE.test(String(tabId ?? ''))) return no('Which conversation?');
    const tab = d.manager?.tabs.get(tabId);
    if (!tab) return no('That conversation has closed.');
    const paired = devices();
    if (!paired.length) return no('No phone is paired yet. Pair one in Settings → Alerts → On your phone.');
    const targets = paired.filter(dv => dv.push && rightsOf(dv) === 'full');
    if (!targets.length) return no('No phone that can carry on has notifications on. Turn them on in the app, on a phone with full rights.');
    const keys = vapidKeys();
    if (!keys) return no("Windows can't keep the notification key safe on this PC.");
    sendToPhones(targets, {
      title: 'Carry on here', body: (plainText(tab.title) || 'Your conversation').slice(0, 200),
      tag: `tab-${tabId}`, url: urlFor({ kind: 'handoff', tabId }), badge: waitingPrompts().length, at: Date.now(),
    }, { keys, ttl: 30 * 60, urgency: 'high' });
    return ok({ phones: targets.length });
  }

  async function testPush() {
    const targets = devices().filter(dv => dv.push);
    if (!targets.length) return no('No paired phone has notifications on yet. Turn them on in the app.');
    const keys = vapidKeys();
    if (!keys) return no("Windows can't keep the notification key safe on this PC.");
    const results = await Promise.all(targets.map(dv => {
      const built = push.buildPushRequest(dv.push, { title: 'Shellby', body: "That's me, on your phone. 🦀", tag: 'shellby-test', url: '/', badge: waitingPrompts().length }, { keys, subject: PUSH_SUBJECT, ttl: 600 });
      return built.error ? { ok: false, error: built.error } : push.sendPush(built);
    }));
    const bad = results.find(r => !r.ok);
    return bad ? no(bad.gone ? 'That phone has turned notifications off.' : `It didn't go: ${bad.error || bad.status}`) : ok();
  }

  return { notify, notifyPage, noticeWork, testPush, sendTab, badge };
}

module.exports = { createPocketNotices, PUSH_SUBJECT, answerable, urlFor };
