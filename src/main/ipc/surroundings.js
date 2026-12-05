// The world around him: Claude Code sessions elsewhere, PC health, telling you
// when you're away (channels/index.js), the stream overlay (obs.js), the Stream Deck
// keys (deck.js), desk lighting (rgb.js), your Discord profile (discord.js),
// music, typing, the weather, the shellby command and the crab card.
// Kept out of main.js, which only wires it up.
const { ID, obj, opt, str, text } = require('../ipc-args');
const { app, clipboard, ClipboardItem, nativeImage, shell } = require('electron');
const { openSafe } = require('../safe-open');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const channels = require('../channels');
const { OpenRgbClient } = require('../rgb');

// What a Copy button may put on the clipboard. Prompts, plans and code blocks run
// to tens of thousands of characters; this only stops something absurd.
const MAX_COPY_CHARS = 1_000_000;
// A card's pixels, as the renderer sends them (card.js): what the handlers' Buffer.from takes.
const isBytes = v => v instanceof Uint8Array;

// What a card may be called after: anything else is just a card. The moments are
// moment-card.js's MOMENT_KINDS (a test keeps the two lists together).
const CARD_KINDS = Object.freeze(['crab', 'tank', 'week', 'wrapped', 'wrapped-friends', 'beach',
  'shiny', 'medal', 'board', 'egg', 'trophy', 'level', 'molt', 'sticker', 'catch', 'streak', 'skin']);
// A card's file name as card:save makes it: the only files card:post-discord will send.
const CARD_FILE = /^shellby-[a-z]+(?:-[a-z]+)*-\d{8}-\d{6}\.(?:png|mp4|webm)$/;
// A moment's clip (moment-clip.js): four seconds of canvas, far under this.
const CLIP_MAX_BYTES = 5 * 1024 * 1024;
const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const DOC_TYPE = Buffer.from([0x42, 0x82]); // EBML's DocType element
// The brands an MP4 that MediaRecorder (or anything ordinary) writes opens with.
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'M4V ', 'mp4v']);
// A WebM: EBML's magic, then a DocType of "webm" in its header (a one-byte size, as MediaRecorder writes it).
function isWebm(buf) {
  if (!buf.subarray(0, 4).equals(EBML)) return false;
  const at = buf.subarray(0, 64).indexOf(DOC_TYPE, 4);
  return at > 0 && buf[at + 2] === 0x84 && buf.subarray(at + 3, at + 7).toString('latin1') === 'webm';
}
// An MP4: an ftyp box first, as long as it says and inside the file, with a brand we know.
function isMp4(buf) {
  const size = buf.readUInt32BE(0);
  return buf.subarray(4, 8).toString('latin1') === 'ftyp' && size >= 16 && size <= buf.length
    && MP4_BRANDS.has(buf.subarray(8, 12).toString('latin1'));
}
// Is it plausibly the container it says it is? Not a full parse: enough that it's a clip, not any bytes at all.
const isClip = (buf, ext) => buf.length > 16 && buf.length <= CLIP_MAX_BYTES && (ext === 'mp4' ? isMp4(buf) : isWebm(buf));

/**
 * @param {import('../ipc-guard').GuardedIpc} ipcMain  main's, behind ipc-guard.js
 * @param d  what main shares with its IPC (main.js ipcDeps)
 * @param {{ fetchImpl?: any }} [net]  tests stand in for the network (Post to Discord)
 */
function registerSurroundingsIpc(ipcMain, d, { fetchImpl = undefined } = {}) {
  // ---- Claude Code sessions elsewhere
  ipcMain.on('clipboard:text', (_e, text) => { if (typeof text === 'string' && text.length > 0 && text.length <= MAX_COPY_CHARS) clipboard.writeText(text).catch(e => d.log.warn("couldn't copy text", e?.message)); }, [opt(text(MAX_COPY_CHARS))]);
  ipcMain.handle('external:get', () => d.externalView());
  ipcMain.handle('external:set', (_e, enabled) => {
    d.config.set({ externalSessions: !!enabled });
    if (enabled) d.external.start(); else d.external.stop();
    return d.externalView();
  }, [opt(v => typeof v === 'boolean')]);

  // ---- health
  ipcMain.handle('health:get', () => d.health.view());
  ipcMain.handle('health:set', (_e, patch) => d.health.setSettings(patch && typeof patch === 'object' ? patch : {}), [opt(obj())]);
  ipcMain.handle('health:recheck', () => d.health.recheck());
  ipcMain.handle('health:ask', (_e, checkId) => (d.isStr(checkId) ? d.health.ask(checkId) : { ok: false, error: 'Unknown reading.' }), [opt(text(300))]);
  ipcMain.handle('health:hogs', (_e, metric) => d.health.hogs(d.isStr(metric) ? metric : null), [opt(text(300))]);
  ipcMain.handle('health:end-task', (_e, pid) => d.health.endTask(Number.isInteger(pid) ? pid : null), [opt(Number.isInteger)]);
  ipcMain.handle('health:end-group', (_e, name) => d.health.endGroup(d.isStr(name) ? name : null), [opt(text(300))]);
  ipcMain.handle('health:ask-processes', () => d.health.askProcesses());
  ipcMain.handle('health:startup', (_e, force) => d.health.startupItems({ force: force === true }), [opt(v => typeof v === 'boolean')]);
  ipcMain.handle('health:ask-startup', () => d.health.askStartup());
  ipcMain.handle('health:set-startup', (_e, id, off) => d.health.setStartup(d.isStr(id) ? id : null, off === true), [opt(text(1000)), opt(v => typeof v === 'boolean')]);
  ipcMain.handle('health:lhm-update', (_e, force) => d.health.lhmUpdate(force === true), [opt(v => typeof v === 'boolean')]);
  ipcMain.handle('health:clear-log', () => { d.config.set({ healthLog: [] }); return d.health.view(); });
  ipcMain.on('health:viewed', () => d.stat('health-viewed'));

  // ---- telling you when you're away (channels/index.js)
  ipcMain.handle('channels:get', () => d.channelsView());
  ipcMain.handle('channels:set', async (_e, patch) => {
    const next = channels.normalizeChannelSettings(d.channelSettings(), patch && typeof patch === 'object' ? patch : {});
    // ntfy needs nothing but a topic, so Shellby picks one nobody will guess
    // instead of asking you to invent it.
    // A topic Shellby made up himself, with no answering back, needs no
    // question: nobody but him could have chosen it.
    if (next.enabled && next.provider === 'ntfy' && !next.target) {
      next.target = channels.randomTopic();
      if (!next.replies) d.config.set({ channelsConfirmed: d.channelPlace(next) });
    }
    d.config.set({ channels: next });
    await d.confirmChannelPlace();
    d.refreshPhoneTasks(); // somewhere else now: the phone's yes to start tasks doesn't carry over
    return d.channelsView();
  }, [opt(obj())]);
  ipcMain.handle('channels:findChat', async () => {
    if (d.channelSettings().provider !== 'telegram') return { ...d.channelsView(), found: { error: 'That only works for Telegram.' } };
    const found = await channels.findTelegramChat(d.channelSecret);
    if (found.chatId) {
      d.config.set({ channels: channels.normalizeChannelSettings(d.channelSettings(), { target: found.chatId }) });
      await d.confirmChannelPlace();
      d.refreshPhoneTasks();
    }
    return { ...d.channelsView(), found };
  });
  ipcMain.handle('channels:secret', async (_e, secret) => {
    d.saveChannelSecret(typeof secret === 'string' ? secret.trim().slice(0, 400) : '');
    await d.confirmChannelPlace();
    d.refreshPhoneTasks();
    return d.channelsView();
  }, [opt(text(10_000))]);

  // ---- starting a task from your phone (channels/phone-tasks.js): turning it on asks
  // in the confirmation window, and the folder only comes from the picker.
  ipcMain.handle('phoneTasks:get', () => d.phoneTasksView());
  ipcMain.handle('phoneTasks:set', (_e, patch) => d.setPhoneTasks({
    ...(patch?.enabled === true || patch?.enabled === false ? { enabled: patch.enabled } : {}),
    ...(patch?.newPassphrase === true ? { newPassphrase: true } : {}),
  }), [opt(obj())]);
  ipcMain.handle('phoneTasks:pickFolder', () => d.pickPhoneTasksFolder());
  ipcMain.handle('channels:test', async () => {
    const built = channels.buildRequest(d.channelSettings(), d.channelSecret,
      { kind: 'done', project: 'Shellby', tools: 0, seconds: 0, at: Date.now() });
    if (!built.request) return { ok: false, error: built.error };
    // Even a test only goes somewhere you've said yes to.
    if (!(await d.confirmChannelPlace({ testing: true }))) return { ok: false, error: 'Not sent: that destination isn\'t confirmed.' };
    const r = await channels.deliver(built.request);
    // A test that gets through clears the last error in Settings.
    if (r.ok) d.noteDelivery?.(r, d.channelSettings(), d.channelPlace());
    return r;
  });

  // ---- the browser source (obs.js)
  ipcMain.handle('obs:get', () => d.obsView());
  ipcMain.handle('obs:set', (_e, patch) => {
    const prev = d.obsSettings();
    const next = { ...prev };
    if (patch && 'enabled' in patch) next.enabled = !!patch.enabled;
    if (patch && 'port' in patch) {
      const n = Number(patch.port);
      if (Number.isInteger(n) && n >= 1024 && n <= 65535) next.port = n;
    }
    d.config.set({ obs: next });
    if (d.obsServer && (next.port !== prev.port || !next.enabled)) d.obsServer.stop();
    if (next.enabled) { d.obsServer.port = next.port; d.obsServer.start(); }
    return d.obsView();
  }, [opt(obj())]);

  // ---- the Stream Deck keys (deck.js)
  ipcMain.handle('deck:get', () => d.deckView());
  ipcMain.handle('deck:set', (_e, patch) => d.setDeck(patch && typeof patch === 'object' ? patch : {}), [opt(obj())]);
  ipcMain.handle('deck:add', () => d.addToStreamDeck());

  // ---- Shellby on your phone (wiring/pocket.js): turning it on asks in the
  // confirmation window; the panel only ever names a phone to forget by its id.
  ipcMain.handle('pocket:get', () => d.pocketView());
  ipcMain.handle('pocket:set', (_e, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    if (p.enabled === true || p.enabled === false) return d.setPocket({ enabled: p.enabled });
    if (p.notify && typeof p.notify === 'object') return d.setPocket({ notify: p.notify });
    if (p.allow && typeof p.allow === 'object') return d.setPocket({ allow: p.allow });
    if (p.quiet && typeof p.quiet === 'object') return d.setPocket({ quiet: p.quiet });
    // A phone's rights: named by its id, as Forget names it.
    if (p.device && typeof p.device === 'object') return d.setPocket({ device: { id: typeof p.device.id === 'string' ? p.device.id.slice(0, 40) : '', rights: p.device.rights } });
    return d.pocketView();
  }, [opt(obj())]);
  ipcMain.handle('pocket:pair', () => d.newPocketCode());
  ipcMain.handle('pocket:forget', (_e, id) => d.forgetPocketDevice(typeof id === 'string' ? id.slice(0, 40) : ''), [opt(text(300))]);
  ipcMain.handle('pocket:test', () => d.testPocketPush());
  // Continue on phone, from a tab's menu: one conversation, to the phones that may carry it on.
  ipcMain.handle('pocket:send-tab', (_e, tabId) => d.sendTabToPhone(tabId), [ID]);

  // ---- the desk lighting (rgb.js)
  ipcMain.handle('rgb:get', () => d.rgbView());
  ipcMain.handle('rgb:set', (_e, patch) => {
    const prev = d.rgbSettings();
    const next = { ...prev };
    if (patch && 'enabled' in patch) next.enabled = !!patch.enabled;
    if (patch && 'port' in patch) {
      const n = Number(patch.port);
      if (Number.isInteger(n) && n >= 1 && n <= 65535) next.port = n;
    }
    d.config.set({ rgb: next });
    const old = d.rgbClient;
    d.rgbClient = new OpenRgbClient({ port: next.port });
    d.lastRgbColor = '';
    // Switching off hands the user's lighting back, through the port it was painted on.
    if (prev.enabled && !next.enabled) return d.restoreLights(old || d.rgbClient).then(r => ({ ...d.rgbView(), ...(r.ok ? {} : { error: `Couldn't put your lighting back: ${r.error}` }) }));
    // Only switching it on starts OpenRGB; any other change just repaints.
    if (next.enabled && !prev.enabled) return d.ensureOpenRgb().then(r => ({ ...d.rgbView(), ...r }));
    if (next.enabled) d.paintLights();
    return d.rgbView();
  }, [opt(obj())]);
  ipcMain.handle('rgb:test', async () => ({ ...d.rgbView(), ...(await d.ensureOpenRgb()) }));
  ipcMain.handle('rgb:install', () => d.confirmAndInstallOpenRgb());

  // ---- on your Discord profile (discord.js)
  ipcMain.handle('discord:get', () => d.presenceView());
  ipcMain.handle('discord:set', (_e, patch) => {
    const prev = d.presenceSettings();
    const next = { ...prev };
    for (const k of ['enabled', 'task']) if (patch && typeof patch === 'object' && k in patch) next[k] = patch[k] === true;
    d.config.set({ discord: next });
    if (next.enabled && !prev.enabled) d.presence.start();
    else if (!next.enabled && prev.enabled) d.presence.stop();
    d.updatePresence();
    return d.presenceView();
  }, [opt(obj())]);

  // ---- listening along (media.js)
  ipcMain.handle('nowplaying:get', () => d.mediaView());
  ipcMain.handle('nowplaying:set', (_e, patch) => {
    const next = { ...d.mediaSettings() };
    for (const k of ['enabled', 'headphones', 'remarks']) if (patch && k in patch) next[k] = !!patch[k];
    d.config.set({ nowPlaying: next });
    if (next.enabled && d.media.status === 'off') d.media.start();
    if (!next.enabled && d.media.status !== 'off') { d.media.stop(); d.nowPlaying = null; }
    d.broadcastSkin();
    return d.mediaView();
  }, [opt(obj())]);

  // ---- typing along (typing.js)
  ipcMain.handle('typing:get', () => d.typing.view());
  ipcMain.handle('typing:set', (_e, patch) => {
    const next = d.typingSettings();
    for (const k of ['enabled', 'remarks']) if (patch && typeof patch === 'object' && k in patch) next[k] = !!patch[k];
    d.config.set({ typing: next });
    d.typing.sync();
    return d.typing.view();
  }, [opt(obj())]);

  // ---- the weather outside (weather/service.js)
  ipcMain.handle('weather:get', () => d.weatherView());
  ipcMain.handle('weather:set', (_e, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    d.weatherSvc.set({
      ...('enabled' in p ? { enabled: !!p.enabled } : {}),
      ...('remarks' in p ? { remarks: !!p.remarks } : {}),
      ...('place' in p ? { place: p.place } : {}), // checked by weather.normalizePlace
    });
    // A town south of the equator moves the seasons; switching off takes the sou'wester off.
    d.wardrobe?.collectSeasonals();
    d.broadcastWardrobe();
    return d.weatherView();
  }, [opt(obj())]);
  ipcMain.handle('weather:search', (_e, query) => d.weatherSvc.search(typeof query === 'string' ? query : ''), [opt(text(300))]);
  ipcMain.handle('weather:check', async () => { await d.weatherSvc.check(); return d.weatherView(); });

  // ---- the shellby command (clipath.js)
  ipcMain.handle('cli:get', () => d.cliView());
  ipcMain.handle('cli:install', async () => ({ ...(await d.installCli()), ...d.cliView() }));
  ipcMain.handle('cli:remove', async () => ({ ...(await d.removeCli()), ...d.cliView() }));
  ipcMain.on('cli:reveal', () => { try { shell.openPath(d.cliBinDir()); } catch { /* nothing to show */ } });


  // ---- shareable crab card: the renderer draws it; main checks it's a PNG,
  // picks the path itself, saves it and puts it on the clipboard.
  /** @type {string | null} */
  let lastCard = null;
  const kinds = new Set(CARD_KINDS);
  // Isolated dev/test runs keep cards in their throwaway profile and never touch the clipboard.
  const isolated = !app.isPackaged && !!process.env.SHELLBY_USER_DATA;
  const cardsDir = () => path.join(isolated ? app.getPath('userData') : app.getPath('pictures'), 'Shellby');
  // The Discord webhook your notifications use, if there is one and it's switched
  // on and confirmed (wiring/channels.js confirmChannelPlace): the share sheet offers Post to Discord.
  const discordUrl = () => channels.discordWebhook(d.config.get('channels'), { confirmed: d.channelConfirmed?.() === true });
  const cardImage = bytes => {
    const buf = Buffer.from(bytes instanceof Uint8Array ? bytes : []);
    const isPng = buf.length > 8 && buf.length <= d.CARD_MAX_BYTES && buf.subarray(0, 8).equals(d.PNG_SIGNATURE);
    const img = isPng ? nativeImage.createFromBuffer(buf) : null;
    return img && !img.isEmpty() ? { buf, img } : null;
  };
  // Electron 44's clipboard is the W3C one: no writeImage, a ClipboardItem of PNG bytes instead.
  const copyCard = async buf => {
    if (isolated) return true;
    try {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]);
      return true;
    } catch (e) { d.log.warn("couldn't copy a crab card", e?.message); return false; }
  };
  // opts: { size: 'wide' | 'square' (in the name when square), again: the same
  // card in another size, saved but not counted as another share, video: 'mp4'
  // or 'webm' for a moment's clip, checked to be that container and saved
  // as it (video can't go on the clipboard) }.
  ipcMain.handle('card:save', async (_e, bytes, kind, opts) => {
    const video = opts?.video === 'mp4' || opts?.video === 'webm' ? opts.video : null;
    const raw = Buffer.from(bytes instanceof Uint8Array ? bytes : []);
    const card = video ? (isClip(raw, video) ? { buf: raw } : null) : cardImage(bytes);
    if (!card) return { ok: false, error: video ? "That clip didn't come out right." : "That card didn't come out right." };
    const square = opts?.size === 'square';
    try {
      const dir = cardsDir();
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      lastCard = path.join(dir, `shellby-${kinds.has(kind) ? kind : 'card'}${square ? '-square' : ''}-${stamp}.${video || 'png'}`);
      fs.writeFileSync(lastCard, card.buf);
    } catch (e) {
      d.log.warn("couldn't save a crab card", e?.message);
      return { ok: false, error: "Couldn't save the card to Pictures." };
    }
    // Show-Off's one stat, and beside it which kind of card it was (card-shared:<kind>).
    if (opts?.again !== true) { d.stat('card-shared'); d.stat(`card-shared:${kinds.has(kind) ? kind : 'card'}`); d.cardSaved?.(kind); } // cardSaved: a Wrapped card in Wrapped week, that year's trim (wiring/yearbook.js)
    if (kind === 'tank') d.questDone?.('tank-share'); // the Tank's 📸: "Share the tank"
    const where = { name: path.join('Pictures', 'Shellby', path.basename(lastCard)), path: lastCard, discord: !!discordUrl() };
    if (video) return { ok: true, video: true, ...where };
    // The file is the save; the clipboard is a bonus. Another app holding the
    // clipboard (clipboard history, a screenshot tool) mustn't turn a saved
    // card into a "couldn't save" — the sheet's Copy button can try again.
    const copied = await copyCard(card.buf);
    return { ok: true, copied, ...where };
  }, [isBytes, opt(ID), opt(obj())]);
  ipcMain.handle('card:copy', async (_e, bytes) => {
    const card = cardImage(bytes);
    return { ok: !!card && await copyCard(card.buf) };
  }, [isBytes]);
  // A card Shellby saved (the sheet's picture or its clip), else the last one saved.
  const savedCard = file => {
    const full = typeof file === 'string' && file.length < 1024 ? path.resolve(file) : null;
    return full && path.dirname(full) === cardsDir() && CARD_FILE.test(path.basename(full)) && fs.existsSync(full) ? full : null;
  };
  ipcMain.on('card:reveal', (_e, file) => {
    const shown = savedCard(file) || lastCard;
    if (shown && fs.existsSync(shown)) shell.showItemInFolder(shown);
  }, [opt(text(32_767))]);

  // ---- a saved card, posted to your Discord webhook (channels/index.js cardUpload).
  // The panel names a file card:save made (the bytes came from the panel then,
  // checked to be a PNG or a clip); only to a Discord channel that's switched on
  // and confirmed for notifications; asked once per exact webhook URL, in
  // Shellby's own confirm window, Cancel by default, before the first post.
  const webhookId = url => crypto.createHash('sha256').update(url).digest('hex').slice(0, 16);
  // Where it goes, in words the webhook didn't choose: its host and its id.
  const webhookPlace = url => {
    try {
      const u = new URL(url);
      const id = /^\/api\/webhooks\/(\d{1,25})\//.exec(u.pathname)?.[1];
      return `${u.host}${id ? `, webhook ${id}` : ''}`;
    } catch { return 'Discord'; }
  };
  async function webhookName(url) {
    try {
      const r = await (fetchImpl || fetch)(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
      const name = r.ok ? (await r.json())?.name : null;
      return typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : null;
    } catch { return null; }
  }
  ipcMain.handle('card:post-discord', async (_e, file, text) => {
    const url = discordUrl();
    if (!url) return { ok: false, error: 'Set up Discord under Settings → Alerts first.' };
    const full = savedCard(file);
    if (!full) return { ok: false, error: "That isn't a card Shellby saved." };
    if (d.config.get('cardDiscordOk') !== webhookId(url)) {
      const name = await webhookName(url);
      const response = await d.askOnce?.({
        icon: '📸', title: name ? `Post your cards to “${name}”?` : 'Post your cards to Discord?',
        message: `Post to Discord sends the card you made, with its words, to the Discord webhook your notifications use (${webhookPlace(url)}).`,
        detail: 'Only when you press it, never by itself, and it never pings anyone. The name above is the one the webhook gave itself.',
        buttons: [{ label: 'Post', style: 'primary' }, { label: 'Cancel' }], defaultId: 1, cancelId: 1,
      });
      if (response !== 0) return { ok: false, canceled: true };
      d.config.set({ cardDiscordOk: webhookId(url) });
    }
    let bytes;
    try { bytes = new Uint8Array(fs.readFileSync(full)); } catch { return { ok: false, error: "Couldn't read the card." }; }
    const built = channels.cardUpload(d.config.get('channels'), { name: path.basename(full), bytes, text: typeof text === 'string' ? text : '' }, { confirmed: d.channelConfirmed?.() === true });
    if (!built.request) return { ok: false, error: built.error };
    const r = await channels.deliver(built.request, { fetchImpl, timeoutMs: 20000 });
    if (!r.ok) { d.log.warn("couldn't post a card to Discord", r.error); return { ok: false, error: channels.cardPostError(r) }; }
    return { ok: true };
  }, [opt(text(32_767)), opt(text(10_000))]);

  // ---- misc
  ipcMain.on('open-external', (_e, url) => {
    if (typeof url === 'string' && url.startsWith('https:')) openSafe(url);
  }, [str()]);
  ipcMain.on('feedback:problem', () => d.reportProblem?.());
  ipcMain.on('feedback:idea', () => d.suggestIdea?.());
  ipcMain.on('open-data-folder', () => shell.openPath(app.getPath('userData')));
}

module.exports = { registerSurroundingsIpc, MAX_COPY_CHARS, CARD_KINDS, CLIP_MAX_BYTES };
