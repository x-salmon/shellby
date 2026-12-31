/* Shellby on your phone — one conversation (#/tab/<id>), live, with its
   prompt, its changes, a reply box and the buttons for its turn; and what one
   of its turns changed, file by file (#/diff/<id>/<after>). pocket.js hands in
   what it shares with the other screens. */
'use strict';
(function (root) {
  root.PocketTab = ({ S, L, D, N, h, icon, live, tabOf, go, toast, buzz, act, actButton, topbar, offlineBanner, promptCard, confirmSheet, celebrate, shortPath, modePicker, shareTurn, openSheet, photoButton, freshPhotos, canAct, lookOnly, wake, later, checksCard }) => {
    // ---------------------------------------------------------------- a transcript, drawn

    const GLYPH = { running: '◌', ok: '✓', error: '✕', stopped: '⊘' };
    const toolRow = r => h('div', { class: `tool ${r.state}` },
      h('span', { class: 'tool-g', 'aria-hidden': 'true', text: GLYPH[r.state] }),
      h('span', { class: 'tool-l', text: r.label }), h('span', { class: 'tool-d', text: r.detail }));

    // Pictures: one you attached, or one a step handed Claude (a screenshot it read).
    // Asked for once they scroll into view, as a data URL (the token rides in a header,
    // so an <img> can't fetch them itself), and kept for the redraws the stream brings.
    // A tap shows one at full width.
    const pics = new Map(); // tab + ref -> Promise<url | null>
    const picUrl = (tabId, ref) => {
      const key = `${tabId}\n${JSON.stringify(ref)}`;
      if (!pics.has(key)) {
        pics.set(key, N.get('picture', { tab: tabId, ...ref }).then(r => (r?.ok && typeof r.url === 'string' && r.url.startsWith('data:image/') ? r.url : null), () => null));
        pics.get(key).then(url => { if (!url) pics.delete(key); });
      }
      return pics.get(key);
    };
    function pictureStrip(tabId, refs, label) {
      if (!tabId || !refs.length) return null;
      const strip = h('div', { class: 'pics' });
      for (const ref of refs) {
        const img = h('img', { alt: label, decoding: 'async' });
        const btn = h('button', { type: 'button', class: 'pic', 'aria-label': `${label}: show bigger`, 'aria-pressed': 'false' }, img);
        btn.addEventListener('click', () => btn.setAttribute('aria-pressed', String(btn.classList.toggle('big'))));
        btn.ref = ref;
        strip.append(btn);
      }
      const load = () => {
        for (const btn of [...strip.children]) {
          picUrl(tabId, btn.ref).then(url => {
            if (url) btn.firstChild.src = url; else btn.remove();
            if (!strip.children.length) strip.remove();
          });
        }
      };
      if (typeof IntersectionObserver !== 'function') { load(); return strip; }
      const seen = new IntersectionObserver(entries => {
        if (!entries.some(e => e.isIntersecting)) return;
        seen.disconnect();
        load();
      }, { rootMargin: '200px' });
      seen.observe(strip);
      return strip;
    }

    // ctx: { tabId, md(text, at), readOnly }. Read-only (a closed conversation from
    // History) has no turn to open a diff of, so its changes have no link.
    function drawBlock(b, i, all, ctx) {
      switch (b.type) {
        // Yours, in a live conversation that may act: tap it to try again or branch from it.
        case 'user': {
          const strip = b.pics ? pictureStrip(ctx.tabId, Array.from({ length: b.pics }, (_, n) => ({ turn: b.turnId, i: n })), 'A picture you attached') : null;
          const msg = ctx.onUser && b.turnId
            ? h('button', { type: 'button', class: 'msg-user tappable', 'aria-label': `Your message: ${b.text}. Try again or branch from here`, onclick: () => ctx.onUser(b) }, h('p', { text: b.text }))
            : h('div', { class: 'msg-user' }, h('p', { text: b.text }));
          return strip ? h('div', { class: 'msg-user-wrap' }, strip, msg) : msg;
        }
        case 'text': return h('div', { class: 'msg-claude' }, ctx.md(b.text, i));
        case 'tools': {
          const many = b.tools.length > 4 && i < all.length - 1;
          const shown = many ? b.tools.slice(-2) : b.tools;
          const rows = shown.map(toolRow);
          // Every step's pictures, folded ones too, under the group: they're seen as the work goes.
          const strip = pictureStrip(ctx.tabId, b.tools.flatMap(t => (t.pics || []).map(pic => ({ pic }))).slice(-8), 'A picture from a step');
          if (!many) return h('div', { class: 'tools' }, ...rows, strip);
          const det = h('details', { class: 'tools-more' }, h('summary', { text: `${L.plural(b.tools.length - 2, 'step')} before these` }), ...b.tools.slice(0, -2).map(toolRow));
          return h('div', { class: 'tools' }, det, ...rows, strip);
        }
        case 'crew': return h('div', { class: 'crew' }, ...b.lanes.map((lane, n) => laneCard(lane, n, ctx)));
        case 'asked': return h('div', { class: `asked ${b.decision || 'open'}` }, h('span', { text: b.decision ? `${b.decision === 'deny' ? 'Denied' : 'Allowed'}${b.via === 'pocket' ? ' from your phone' : b.via === 'phone' ? ' from a notification' : b.via === 'deck' ? ' on the Stream Deck' : ''}: ` : 'Asked: ' }), h('span', { class: 'mono', text: [b.label, b.detail].filter(Boolean).join(' ') }));
        case 'end': return b.ok || b.interrupted
          ? h('div', { class: 'turn-end', text: L.endLine(b) })
          : h('div', { class: 'trouble' }, h('b', { text: 'He hit a problem' }), h('p', { text: b.error || 'The turn ended with an error.' }), h('span', { class: 'turn-end', text: L.endLine(b) }));
        case 'changes': return changesCard(b, ctx);
        case 'checks': return h('div', { class: `note checks ${b.status}`, text: b.summary || `Checks: ${b.status}` });
        case 'note': return h('div', { class: `note ${b.what || ''}`, text: b.text });
        default: return null;
      }
    }

    // A helper: one line until tapped, then the job it was given, its step, its last
    // words and how it came out. The feed redraws on every stream event, so which
    // lanes are open lives in ctx.openLanes (a Set kept per conversation).
    function laneCard(lane, n, ctx) {
      const hue = D.helperHue(n);
      const line = lane.state === 'running' ? (lane.activity || lane.description) : (lane.summary || lane.description);
      const det = h('details', { class: `lane ${lane.state} hue-${hue}` },
        h('summary', { 'aria-label': `${lane.type}: ${line}. Show more` },
          D.crab({ px: 1.4, state: lane.state === 'running' ? 'working' : lane.state === 'ok' ? 'success' : 'idle', hue, label: '' }),
          h('div', { class: 'lane-words' }, h('b', { text: lane.type }), h('span', { text: line })),
          h('span', { class: 'tool-g', 'aria-hidden': 'true', text: GLYPH[lane.state] })),
        h('dl', { class: 'lane-more' }, ...L.laneRows(lane).flatMap(r => [h('dt', { text: r.label }), h('dd', { class: r.key === 'step' ? 'mono' : '', text: r.text })])));
      const open = ctx.openLanes;
      if (open?.has(lane.id)) det.open = true;
      if (open) det.addEventListener('toggle', () => { if (det.open) open.add(lane.id); else open.delete(lane.id); });
      return det;
    }

    function changesCard(b, ctx) {
      const files = b.files.slice(0, 6).map(f => h('li', {}, h('span', { class: 'mono', text: shortPath(f.path) }), h('span', { class: 'add', text: f.binary ? 'bin' : `+${f.added}` }), h('span', { class: 'del', text: f.binary ? '' : `−${f.removed}` })));
      const more = b.files.length + (b.more || 0) - 6;
      return h('div', { class: `changes${b.undone ? ' undone' : ''}` },
        h('div', { class: 'changes-head' }, icon('files'), h('b', { text: b.undone ? 'Changed, then undone' : `Changed ${L.plural(b.files.length + (b.more || 0), 'file')}` }), h('span', { class: 'add', text: `+${b.added}` }), h('span', { class: 'del', text: `−${b.removed}` })),
        h('ul', { class: 'changes-files' }, ...files, more > 0 ? h('li', { class: 'muted', text: `and ${more} more` }) : null),
        b.undone || ctx.readOnly ? null : h('a', { class: 'btn ghost', href: `#/diff/${encodeURIComponent(ctx.tabId)}/${encodeURIComponent(b.after)}`, text: 'See the changes' }));
    }

    /** Phone items -> the elements of a transcript. ctx as drawBlock's; md defaults to a plain render. */
    function transcript(items, ctx = {}) {
      const blocks = L.fold(items);
      const full = { md: text => D.markdown(text), readOnly: false, tabId: null, ...ctx };
      return blocks.map((b, i) => drawBlock(b, i, blocks, full)).filter(Boolean);
    }

    // Try again from one of your messages, or branch from after its turn (branching.js on the PC):
    // a new conversation from that point, in a copy with the files as they were then.
    function branchSheet(tabId, b) {
      return { label: 'From here', build: close => {
        const go1 = (at, label, okText) => actButton({
          label, cls: at === 'before' ? 'go big' : 'ghost big', iconName: 'branch',
          run: async () => {
            const r = await act('branch-from', { tabId, turnId: b.turnId, at, key: L.newKey() }, { okText, timeoutMs: 180000 });
            if (r.ok) { close(); if (r.tabId) go(`#/tab/${encodeURIComponent(r.tabId)}`); }
          },
        });
        return { el: h('div', { class: 'confirm' },
          h('h2', { class: 'sheet-title', text: 'From this message' }),
          h('p', { class: 'quote', text: b.text.length > 300 ? `${b.text.slice(0, 299)}…` : b.text }),
          go1('before', 'Try it again', 'Trying it again, side by side.'),
          h('p', { class: 'muted small', text: 'Sends this message again in a new conversation, with the files as they were before it. This one stays as it is.' }),
          go1('after', 'Branch from after it', 'Branched.'),
          h('p', { class: 'muted small', text: 'A new conversation that picks up once he’d answered it, for taking things another way.' })) };
      } };
    }

    const EFFORTS = [['', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']];

    // Keep awake: the screen stays on while this conversation is open, for every
    // conversation after it too, until it's turned off (pocket-bits.js wake).
    function awakeButton() {
      if (!wake?.can()) return null;
      const b = h('button', { type: 'button', class: 'btn ghost slim', 'aria-pressed': wake.wanted() ? 'true' : 'false' }, icon('sun'), h('span', { class: 'btn-label', text: 'Keep awake' }));
      b.addEventListener('click', async () => {
        const on = b.getAttribute('aria-pressed') !== 'true';
        const held = await wake.set(on, true);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (on && !held) toast('This phone won’t keep its screen on just now.', { tone: 'warn' });
        else toast(on ? 'The screen stays on while a conversation is open.' : 'The screen sleeps as usual again.');
      });
      return b;
    }

    // Its name, its effort, a look over its changes and closing it: what the desk's tab menu has.
    function tabMenu(tabId, t) {
      return { label: 'This conversation', build: close => {
        const name = h('input', { class: 'name-in', type: 'text', value: t.title, maxlength: '120', 'aria-label': 'Name', enterkeyhint: 'done' });
        const rename = actButton({
          label: 'Rename', cls: 'slim',
          run: async () => { const r = await act('rename', { tabId, title: name.value }, { okText: 'Renamed.' }); if (r.ok) close(); },
        });
        const effort = h('select', { class: 'mode-pick', 'aria-label': 'Effort' }, ...EFFORTS.map(([value, text]) => h('option', { value, text })));
        effort.value = t.effort || '';
        effort.addEventListener('change', () => act('effort', { tabId, effort: effort.value }, { okText: 'Set. It counts from his next turn.' }));
        // The desk's shield, on this conversation's own folder: its copy's branch when it has one.
        const lookKey = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
        const look = actButton({
          label: 'Look over these changes', cls: 'ghost', iconName: 'shield',
          run: async () => {
            const r = await act('look-over', { tabId, key: lookKey }, { okText: 'He’s reading it over.', timeoutMs: 60000 });
            if (r.ok) { close(); if (r.tabId) go(`#/tab/${encodeURIComponent(r.tabId)}`); }
          },
        });
        const shut = actButton({
          label: 'Close this conversation', cls: 'danger-ghost',
          run: () => confirmSheet({
            title: 'Close it?', text: `${t.busy ? 'He stops where he is. ' : ''}It stays in History, and More → History opens it again.`, yes: 'Close it', danger: true,
            then: async () => { const r = await act('close', { tabId }, { okText: 'Closed.' }); if (r.ok) go('#/'); },
          }),
        });
        return { el: h('div', { class: 'tab-menu' },
          h('h2', { class: 'sheet-title', text: 'This conversation' }),
          h('div', { class: 'field' }, h('span', { text: 'Name' }), h('div', { class: 'reply' }, name, rename)),
          h('label', { class: 'mode-row' }, h('span', { text: 'Effort' }), effort),
          h('p', { class: 'rule' }, icon('shield'), h('span', { text: 'In the reply box, /compact, /context and /goal work from here. Other commands run at the desk.' })),
          look,
          h('p', { class: 'muted small', text: 'A read-only security review of what’s uncommitted and unpushed here, in a new conversation in Ask first.' }),
          shut) };
      } };
    }

    // ---------------------------------------------------------------- one conversation

    const DRAFTS_KEY = 'shellby.pocket.replies';
    function drafts() { try { return L.draftsOf(JSON.parse(N.store.get(DRAFTS_KEY) || '[]')); } catch { return []; } }

    const saveDraft = (tabId, text) => N.store.set(DRAFTS_KEY, JSON.stringify(L.draftPut(drafts(), tabId, text)));
    const pictures = new Map(); // tabId -> pictures picked for a reply and not sent yet, kept while the app is open
    const tried = new Map(); // tabId -> { text, pics, key }: a reply with pictures whose answer never came, sent again under the same key
    const onItsWay = new Map(); // tabId -> a reply still being sent: a box opened meanwhile doesn't offer it again
    /** @type {{ tabId: string, input: HTMLTextAreaElement, fit: () => void } | null} */
    let box = null; // the reply box on the screen now

    function tabScreen(tabId) {
      S.feeds.set(tabId, S.feeds.get(tabId) || { items: [], loaded: false });
      const header = h('div', { class: 'tab-head' });
      const feedEl = h('div', { class: 'feed', 'aria-live': 'off' });
      const asks = h('div', { class: 'feed-asks' });
      const shortSlot = h('div', { class: 'short-slot' }); // "Short version", under a long finished reply
      const scroll = h('div', { class: 'scroll' }, header, feedEl, shortSlot, asks);
      const foot = h('div', { class: 'foot' });
      const footParts = h('div', { class: 'foot-parts' });
      const el = h('div', { class: 'screen tab-screen' }, topbar({ back: '#/' }), h('div', { class: 'offline-slot' }), scroll, foot);

      // The reply box is made once, so what you've typed stays while he works.
      const input = h('textarea', { class: 'reply-in', rows: '1', placeholder: 'Reply…', 'aria-label': 'Reply', maxlength: '4000', enterkeyhint: 'enter' });
      const fit = () => { input.style.height = 'auto'; input.style.height = `${Math.min(160, input.scrollHeight)}px`; };
      // What you've typed is kept on the phone: leaving the conversation, or iOS reloading the app, loses nothing.
      input.value = L.afterSend(L.draftFor(drafts(), tabId), onItsWay.get(tabId) || '');
      box = { tabId, input, fit };
      if (input.value) requestAnimationFrame(fit);
      input.addEventListener('input', () => { fit(); saveDraft(tabId, input.value); });
      // Pictures go to the PC as they're picked (photoButton), and the reply names them.
      const photos = pictures.get(tabId) || /** @type {any} */ ([]);
      pictures.set(tabId, photos);
      const strip = h('div', { class: 'photo-strip', 'aria-label': 'Pictures' });
      // Offline too: it waits on the phone and goes when the PC answers (pocket-later.js).
      const send = actButton({
        label: 'Send', cls: 'go icon-only', iconName: 'send', aria: 'Send', offlineOk: true,
        run: async () => {
          const typed = input.value;
          const text = typed.trim();
          // Not the ones a reply is taking now: you may have left and come back meanwhile.
          const going = photos.filter(p => !p.going);
          if (!text && !going.length) return;
          if (going.some(p => !p.id)) { toast('A picture is still on its way. One moment.'); return; }
          if (!live() && going.length) { toast('Pictures go once your PC answers. Send the words now, or wait.', { tone: 'warn' }); return; }
          const last = tried.get(tabId);
          const key = last && last.text === text && last.pics.length === going.length && last.pics.every(p => going.includes(p)) ? last.key : L.newKey();
          for (const p of going) p.going = true;
          photos.draw();
          onItsWay.set(tabId, typed);
          let r;
          try {
            const stale = await freshPhotos(going);
            r = stale ? { ok: false, error: stale } : await later.send('reply', { key, tabId, text, mode: mode.value, photos: going.map(p => p.id) }, { label: `${tabOf(tabId)?.title || 'A conversation'}: ${L.promptChip(text)}` });
          } finally {
            onItsWay.delete(tabId);
            for (const p of going) p.going = false;
            photos.draw();
          }
          if (!r.ok && going.length) tried.set(tabId, { text, pics: going, key }); else tried.delete(tabId);
          // The PC used up the pictures it was named, whatever it said: they go to it again next time.
          if (!r.ok) for (const p of going) p.at = 0;
          // You left and came back while it was going, and it didn't go: into the box you have now.
          const open = box;
          if (!r.ok && open && open.tabId === tabId && open.input !== input) {
            open.input.value = [typed, open.input.value].filter(Boolean).join('\n');
            open.fit();
            saveDraft(tabId, open.input.value);
          }
          if (!r.ok) { if (r.error) toast(r.error, { tone: 'warn', ms: 4800 }); return; }
          input.value = L.afterSend(input.value, typed);
          input.style.height = '';
          if (input.value) fit();
          saveDraft(tabId, L.afterSend(L.draftFor(drafts(), tabId), typed));
          for (const p of going) {
            URL.revokeObjectURL(p.url);
            if (photos.includes(p)) photos.splice(photos.indexOf(p), 1);
          }
          photos.draw();
          if (r.queued) toast('Queued. He reads it at his next step.', { tone: 'ok' });
          else if (!r.kept) buzz(8);
        },
      });
      // It follows the conversation's own mode until you pick another: a task just
      // started isn't in the view yet when this is made, and would read as Ask.
      const mode = modePicker(tabOf(tabId)?.mode);
      let picked = false;
      mode.addEventListener('change', () => { picked = true; });
      const followMode = t => {
        if (mode.value === t.mode) picked = false; // it runs in what you picked: follow it again
        else if (t.mode && !picked) mode.value = t.mode;
      };
      const replyRow = h('div', { class: 'reply-box' }, strip, h('div', { class: 'reply-tools' }, mode, photoButton(photos, strip)), h('div', { class: 'reply' }, input, send));
      const stop = actButton({
        label: 'Stop', cls: 'stop', iconName: 'stop', aria: 'Stop this turn',
        run: () => confirmSheet({ title: 'Stop him?', text: 'The turn ends where it is. Anything he changed so far stays, and Undo can take it back.', yes: 'Stop', danger: true, then: () => act('stop', { tabId }, { okText: 'Stopped.' }) }),
      });

      let stick = true;
      let asked = new Set();
      let asksDrawn = '';
      // Your thumb on the conversation, or it's still coasting from one: a redraw then
      // stops the scroll dead on an iPhone, so his next words wait until it's still.
      const feel = { touching: false, movedAt: 0 };
      let coasting = false; // only a scroll your thumb started counts, not our own to the bottom
      /** @type {ReturnType<typeof setTimeout> | null} */ let feedWaits = null;
      scroll.addEventListener('scroll', () => {
        stick = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
        if (coasting && L.holdRedraw(feel)) feel.movedAt = Date.now(); else coasting = false;
      }, { passive: true });
      const lift = () => { feel.touching = false; feel.movedAt = Date.now(); };
      scroll.addEventListener('touchstart', e => {
        feel.touching = true;
        coasting = true;
        // On what was touched, not the list: if a redraw takes it away, its touchend never reaches the list.
        for (const type of ['touchend', 'touchcancel']) e.target?.addEventListener(type, lift, { passive: true, once: true });
      }, { passive: true });
      /** Whether a redraw has to wait; the feed and the title are drawn once it's still. */
      function held() {
        if (feedWaits) return true;
        if (!L.holdRedraw(feel)) return false;
        feedWaits = setTimeout(() => {
          feedWaits = null;
          if (!scroll.isConnected) return;
          const t = tabOf(tabId);
          if (t && !held()) drawHeader(t);
          drawFeed();
        }, L.SETTLE_MS);
        return true;
      }
      const toBottom = () => { if (stick) requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; }); };

      function drawHeader(t) {
        const chips = [];
        if (t.mode) chips.push(h('span', { class: `pill ${t.mode === 'ask' ? 'dim' : t.mode === 'autonomous' ? 'coral' : ''}`, text: L.modeLabel(t.mode) }));
        if (t.copy) chips.push(h('span', { class: 'pill', text: 'own copy' }), h('span', { class: 'pill dim mono', text: t.copy.branch }));
        else if (t.folder) chips.push(h('span', { class: 'pill dim', text: t.folder }));
        if (t.fromPhone) chips.push(h('span', { class: 'pill dim', text: '📱 from your phone' }));
        if (L.mixedAgents(S.view)) chips.push(D.agent(t.harness));
        const tools = [];
        if (S.view?.allow?.files) tools.push(h('a', { class: 'btn ghost slim', href: `#/files/${encodeURIComponent(tabId)}/` }, icon('folder'), h('span', { class: 'btn-label', text: 'Files' })));
        // The whole branch against where it started: what Bring it home would bring (pocket-find.js).
        if (t.copy) tools.push(h('a', { class: 'btn ghost slim', href: `#/branch/${encodeURIComponent(tabId)}` }, icon('files'), h('span', { class: 'btn-label', text: 'See everything' })), h('a', { class: 'btn ghost slim', href: `#/commits/${encodeURIComponent(tabId)}` }, icon('files'), h('span', { class: 'btn-label', text: 'Commits' })));
        if (['review', 'finished'].includes(t.standing) && t.outcome !== 'error') tools.push(h('button', { type: 'button', class: 'btn ghost slim', onclick: () => shareTurn(t) }, icon('share'), h('span', { class: 'btn-label', text: 'Share' })));
        if (canAct()) tools.push(h('button', { type: 'button', class: 'btn ghost slim', 'aria-label': 'Rename, effort, look over or close', onclick: () => openSheet(tabMenu(tabId, t)) }, icon('more'), h('span', { class: 'btn-label', text: 'Options' })));
        const awake = awakeButton();
        if (awake) tools.push(awake);
        const speak = later.speakButton(tabId);
        if (speak) tools.push(speak);
        header.replaceChildren(h('h2', { class: 'tab-title', text: t.title }), h('div', { class: 'chips' }, ...chips), h('div', { class: 'tab-tools' }, ...tools), contextBar(t) || '', checksCard?.(tabId, t) || '');
      }

      // A reply only this conversation's rules allow: a phone that may act, a box it may reply in, nothing asking.
      const mayReply = t => canAct() && !!t?.canReply && !t.pending;
      const ask = (text, label) => later.send('reply', { tabId, text, mode: tabOf(tabId)?.mode || 'ask', photos: [] }, { label: `${tabOf(tabId)?.title || 'A conversation'}: ${label}` });

      // How full its context is, as the desk's meter reads it, and Compact once it's filling.
      function contextBar(t) {
        const m = L.contextMeter(t.context);
        if (!m) return null;
        const compact = m.compact && mayReply(t) && !t.busy && !t.compacting ? actButton({
          label: 'Compact', cls: 'ghost slim', iconName: 'files', aria: 'Compact this conversation',
          run: async () => { const r = await ask('/compact', 'compact'); if (r?.ok) toast('Compacting. He keeps a summary and carries on.', { tone: 'ok' }); else if (r?.error) toast(r.error, { tone: 'warn', ms: 4800 }); },
        }) : null;
        return h('div', { class: `ctx-meter ${m.level}` },
          h('div', { class: 'ctx-bar', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': m.pct, 'aria-label': 'Context used' }, h('i', { class: `w${Math.round(m.pct / 5) * 5}` })),
          h('span', { class: 'ctx-l', text: m.label }), compact);
      }

      // Under a long finished reply: ask for it in a few sentences.
      function shortVersion(t, blocks) {
        if (t.busy || !mayReply(t)) return null;
        const last = blocks.findLastIndex(b => b.type === 'text');
        if (last < 0 || blocks.slice(last + 1).some(b => b.type === 'user') || !L.longReply(blocks[last].text)) return null;
        return actButton({
          label: 'Short version', cls: 'ghost slim short-version', iconName: 'send', offlineOk: true,
          run: async () => { const r = await ask(L.SHORT_VERSION_ASK, 'the short version'); if (r?.error) toast(r.error, { tone: 'warn', ms: 4800 }); },
        });
      }

      function drawShort() {
        const t = tabOf(tabId);
        const feed = S.feeds.get(tabId);
        shortSlot.replaceChildren((t && feed?.loaded && !S.partial.get(tabId) && shortVersion(t, L.fold(feed.items))) || '');
      }

      // Each reply's elements are kept between redraws, by where it is and what it says:
      // the same words twice in a conversation are two replies, not one moved.
      const mdCache = new Map();
      const md = (text, at) => {
        const key = `${at}\n${text}`;
        let node = mdCache.get(key);
        if (!node) { node = D.markdown(text); mdCache.set(key, node); if (mdCache.size > 400) mdCache.delete(mdCache.keys().next().value); }
        return node;
      };

      const openLanes = new Set(); // helper lanes tapped open, kept across redraws

      function drawFeed() {
        if (held()) return;
        const feed = S.feeds.get(tabId);
        if (!feed.loaded) { feedEl.replaceChildren(h('div', { class: 'loading small' }, D.crab({ px: 2.5, state: 'working' }), h('p', { text: 'Fetching the conversation…' }))); return; }
        const nodes = transcript(feed.items, { tabId, md, openLanes, onUser: canAct() ? b => openSheet(branchSheet(tabId, b)) : null });
        const typing = S.partial.get(tabId);
        if (typing) nodes.push(h('div', { class: 'msg-claude typing' }, D.markdown(typing), h('span', { class: 'caret', 'aria-hidden': 'true' })));
        if (!nodes.length) nodes.push(h('p', { class: 'muted pad', text: 'Nothing said yet.' }));
        feedEl.replaceChildren(...nodes);
        drawShort();
        toBottom();
      }

      function drawFoot(t) {
        const parts = [];
        const prompts = (S.view?.prompts || []).filter(p => p.tabId === tabId);
        // A new question waits at the bottom: it comes into view, however far up you'd scrolled.
        if (prompts.some(p => !asked.has(p.requestId))) stick = true;
        asked = new Set(prompts.map(p => p.requestId));
        const may = canAct();
        // Only when one changed: a redraw puts a long command you're reading back to its first line.
        const now = JSON.stringify([may, prompts.map(p => [p, S.answering.get(p.requestId)])]);
        if (now !== asksDrawn) { asksDrawn = now; asks.replaceChildren(...prompts.map(p => promptCard(p, { inTab: true }))); }
        if (t.busy) {
          const doing = h('div', { class: `working-line${t.compacting ? ' compacting' : ''}` }, D.crab({ px: 1.5, state: 'working', label: '' }), h('span', { class: 'doing', text: L.doingLine(t) }),
            t.busySince ? h('span', { class: 'mono since', dataset: { since: t.busySince }, text: L.duration((Date.now() - t.busySince) / 1000) }) : null);
          parts.push(h('div', { class: 'foot-row' }, doing, may ? stop : null));
        }
        const reviewing = t.ready && !t.busy && !t.pending;
        // A phone that may only look gets the line instead of the buttons.
        if (reviewing) parts.push(may ? reviewBar(t) : lookOnly());
        // While he works, what you send waits in the queue for his next step, in the mode
        // the turn already has: a pick then would change the running turn. While he asks,
        // the question comes first.
        const replying = may && !t.pending && t.canReply;
        if (!t.pending && !t.canReply && !t.busy && !reviewing) parts.push(h('p', { class: 'foot-note', text: 'It’s in a terminal on your PC now. Reply there.' }));
        footParts.replaceChildren(...parts);
        // The box itself stays put, so the keyboard and what's typed survive every update.
        input.placeholder = t.busy ? 'Queue for his next step…' : 'Reply…';
        mode.hidden = !!t.busy;
        replyRow.hidden = !replying;
        foot.hidden = !replying && !parts.length;
        if (replyRow.parentNode !== foot) foot.replaceChildren(footParts, replyRow);
      }

      function reviewBar(t) {
        const undo = actButton({
          label: 'Undo turn', cls: 'ghost', iconName: 'undo',
          run: () => confirmSheet({ title: 'Undo this turn?', text: `Puts back every file it changed (${L.plural(t.ready.files, 'file')}). The conversation stays.`, yes: 'Undo it', danger: true, then: () => act('undo', { tabId, after: t.ready.after }, { okText: 'Undone. The files are back.' }) }),
        });
        const home = t.copy ? actButton({
          label: 'Bring it home', cls: 'go', iconName: 'home',
          run: () => confirmSheet({
            title: 'Bring it home?', text: `Merges ${t.copy.branch} into ${t.copy.base}, then tidies the copy away and moves the conversation to Done. Never a force-push: your checkout keeps its history.`, yes: 'Bring it home',
            then: async () => {
              const r = await act('home', { tabId }, { timeoutMs: 600000 });
              if (r.ok) { celebrate(t.title); toast(r.merged ? `Home in ${r.base || t.copy.base}${r.commits ? `, ${L.plural(r.commits, 'commit')}` : ''}.` : 'Nothing new to bring home.', { tone: 'ok', ms: 4200 }); } else if (r.red) confirmSheet({ title: 'His checks are red', text: `${r.error} Bring it home anyway?`, yes: 'Bring it home anyway', danger: true, then: () => act('home', { tabId, force: true }, { okText: 'Brought home.', timeoutMs: 600000 }) });
              else if (r.conflict) sortItOut(t);
            },
          }),
        }) : actButton({ label: 'Looks good', cls: 'go', iconName: 'check', run: () => act('reviewed', { tabId, after: t.ready.after }, { okText: 'Marked as looked at.' }) });
        return h('div', { class: 'review-bar' },
          h('a', { class: 'btn ghost', href: `#/diff/${encodeURIComponent(tabId)}/${encodeURIComponent(t.ready.after)}` }, icon('files'), h('span', { text: 'Changes' }), h('span', { class: 'add', text: `+${t.ready.added}` }), h('span', { class: 'del', text: `−${t.ready.removed}` })),
          undo, home, pushHome(t));
      }

      // Bring it home clashed with where the copy started: he can merge it in,
      // sort out the clashes and run the tests, and then it comes home cleanly.
      function sortItOut(t) {
        const base = t.copy.base;
        confirmSheet({
          title: `It clashes with ${base}`,
          text: `${base} has moved on in ways that clash with this copy, so nothing was merged. He can merge ${base} into the copy, sort out the clashes so both sides' changes survive, and run the tests. Then bring it home again.`,
          yes: 'Ask him to sort it out',
          then: () => later.send('reply', { tabId, text: L.clashPrompt(base), mode: t.mode || 'ask', photos: [] }, { label: `${t.title || 'A conversation'}: sort out the clash` }),
        });
      }

      // Bring it home and push, when Settings allows the phone to push. The desk's
      // secret scan and its question about other people's commits still come first.
      function pushHome(t) {
        if (!t.copy || !S.view?.allow?.push) return null;
        return actButton({
          label: 'Home and push', cls: 'ghost', iconName: 'send',
          run: () => confirmSheet({
            title: 'Bring it home and push?', text: `Merges ${t.copy.branch} into ${t.copy.base}, pushes ${t.copy.base}, and moves the conversation to Done. If your PC needs to ask you something first, it asks there.`, yes: 'Home and push',
            then: async () => {
              const r = await act('home', { tabId, push: true }, { timeoutMs: 600000 });
              if (!r.ok) { if (r.conflict) sortItOut(t); return; }
              celebrate(t.title);
              toast(r.pushed ? `Home in ${r.base || t.copy.base}, and pushed.` : `Home in ${r.base || t.copy.base}, but the push didn’t go${r.pushError ? `: ${r.pushError}` : '.'}`, { tone: r.pushed ? 'ok' : 'warn', ms: 6000 });
            },
          }),
        });
      }

      function update() {
        el.replaceChild(topbar({ back: '#/' }), el.firstChild);
        el.querySelector('.offline-slot').replaceChildren(offlineBanner() || '');
        const t = tabOf(tabId);
        if (!t) {
          header.replaceChildren(h('h2', { class: 'tab-title', text: S.view ? 'That conversation has closed' : 'Finding your PC…' }));
          foot.replaceChildren();
          asks.replaceChildren();
          asksDrawn = '';
          if (S.view) feedEl.replaceChildren(h('p', { class: 'muted pad', text: 'It’s in History on your PC.' }), h('a', { class: 'btn', href: '#/', text: 'Back to the beach' }));
          return;
        }
        if (!held()) drawHeader(t);
        followMode(t);
        drawFoot(t);
        drawShort();
        toBottom();
      }

      drawFeed();
      update();
      return { el, update, feed: drawFeed, tabId, title: tabOf(tabId)?.title || 'Conversation' };
    }

    // ---------------------------------------------------------------- a word on one line

    // "Rename this", "why?": a reply that names the file and the line, in the mode the conversation has.
    function commentSheet(tabId, path, row) {
      return { label: 'About this line', build: close => {
        const said = h('textarea', { class: 'task-in', rows: '3', maxlength: '3000', placeholder: 'Rename this, or why is it here?', 'aria-label': 'What about this line' });
        const n = row.kind === 'del' ? row.a : row.b;
        const send = actButton({
          label: 'Send', cls: 'go big', offlineOk: true,
          run: async () => {
            if (!said.value.trim()) { said.focus(); toast('Say what about it first.'); return; }
            const t = tabOf(tabId);
            const r = await later.send('reply', { tabId, text: L.lineComment({ path, row, said: said.value }), mode: t?.mode || 'ask', photos: [] }, { label: n != null ? `${shortPath(path)}:${n}` : shortPath(path) });
            if (!r.ok) { if (r.error) toast(r.error, { tone: 'warn', ms: 4800 }); return; }
            close();
            if (r.kept) return;
            toast(r.queued ? 'Queued. He reads it at his next step.' : 'Sent.', { tone: 'ok' });
          },
        });
        setTimeout(() => said.focus(), 260);
        return { el: h('div', { class: 'new-task' },
          h('h2', { class: 'sheet-title', text: 'About this line' }),
          h('p', { class: 'cmd-file', text: `${shortPath(path)}${n != null ? ` · line ${n}` : ''}` }),
          h('pre', { class: `cmd line-${row.kind}`, text: row.text || ' ' }),
          said, send) };
      } };
    }

    // ---------------------------------------------------------------- what a turn changed

    function diffScreen(tabId, after) {
      const scroll = h('div', { class: 'scroll' });
      const bar = () => topbar({ back: `#/tab/${encodeURIComponent(tabId)}`, backLabel: 'Conversation' });
      const el = h('div', { class: 'screen' }, bar(), h('div', { class: 'offline-slot' }), scroll);
      const feed = S.feeds.get(tabId);
      const t = tabOf(tabId);
      // Opened straight from a link, before the transcript: the tab's own "ready" has the totals.
      const block = (feed ? L.fold(feed.items).find(b => b.type === 'changes' && b.after === after) : null)
        || (t?.ready?.after === after ? { added: t.ready.added, removed: t.ready.removed, files: (t.ready.paths || []).map(path => ({ path, added: 0, removed: 0 })), fromReady: true } : null);
      const head = h('div', { class: 'tab-head' }, h('h2', { class: 'tab-title', text: t?.title || 'Changes' }),
        block ? h('p', { class: 'muted' }, h('span', { class: 'add', text: `+${block.added}` }), ' ', h('span', { class: 'del', text: `−${block.removed}` }), ` · ${L.plural(block.fromReady ? t.ready.files : block.files.length, 'file')}`) : null);
      const list = h('div', { class: 'files' });
      scroll.append(head, list);
      // The per-file counts come with the transcript; without it, the whole diff at once.
      const files = block?.files?.length && !block.fromReady ? block.files : null;
      async function load(path, body, row) {
        body.replaceChildren(h('p', { class: 'muted small pad', text: 'Loading…' }));
        const r = await N.get('diff', { tab: tabId, after, ...(path ? { file: path } : {}) });
        if (!r.ok) { body.replaceChildren(h('p', { class: 'warn small pad', text: r.error || "Couldn't read that change." })); return; }
        const parsed = L.parsePatch(r.patch);
        const one = path ? parsed.find(f => f.path === path) || parsed[0] : null;
        // A tap on a line: a word about it, sent as a reply (only where a reply could go).
        const tap = file => (canAct() && tabOf(tabId)?.canReply ? { onRow: row => openSheet(commentSheet(tabId, file.path, row)) } : {});
        body.replaceChildren(...(path ? [one ? D.diffFile(one, tap(one)) : h('p', { class: 'muted small pad', text: 'No line changes.' })] : parsed.map(f => h('div', {}, h('p', { class: 'file-name mono', text: f.path }), D.diffFile(f, tap(f))))));
        if (r.truncated) body.append(h('p', { class: 'muted small pad', text: 'That’s as much as fits on a phone. The rest is on your PC.' }));
        row?.classList.add('loaded');
      }
      if (!files) {
        const body = h('div', { class: 'file-body' });
        list.append(body);
        load(null, body, null);
      } else {
        for (const f of files) {
          const body = h('div', { class: 'file-body' });
          const det = h('details', { class: 'file' },
            h('summary', {}, h('span', { class: 'mono file-path', text: shortPath(f.path) }), h('span', { class: 'add', text: f.binary ? 'bin' : `+${f.added}` }), h('span', { class: 'del', text: f.binary ? '' : `−${f.removed}` })),
            body);
          det.addEventListener('toggle', () => { if (det.open && !det.classList.contains('loaded')) load(f.path, body, det); });
          list.append(det);
        }
        if (files.length <= 3) list.querySelectorAll('details').forEach(d => { d.open = true; });
      }
      return { el, update: () => { el.replaceChild(bar(), el.firstChild); el.querySelector('.offline-slot').replaceChildren(offlineBanner() || ''); }, title: 'Changes' };
    }

    return { tabScreen, diffScreen, transcript };
  };
})(window);
