// The time tracker's moving parts: every 15 seconds it looks at the window in
// front, how long since you touched the keyboard, and where Claude is working,
// and gives the moment to a project (timetrack/index.js decides which). Once a
// minute it checks the git reflogs of the projects it knows, so a commit,
// checkout or pull counts as a sign of where you are. It keeps the day's
// seconds in memory and writes them to settings every couple of minutes and on
// quit, plus the Time page's view, edits and exports (CSV, PDF, clipboard).
//
// Nothing here leaves the PC. A window's title is matched and dropped; only
// project, day and seconds are kept. With "Sync my hours" on, github/sync.js
// carries those to your other PCs (sync/hours.js), and the Time page adds
// theirs in. main.js passes in what it owns.
const fs = require('fs');
const path = require('path');
const tt = require('./index');
const daywrite = require('./daywrite');
const { timesheetHtml, exportName } = require('./timesheet');
const gitinfo = require('../gitinfo');
const syncHours = require('../sync/hours');

const TICK_MS = 15 * 1000;
const GIT_EVERY_MS = 60 * 1000;
const SAVE_EVERY_MS = 2 * 60 * 1000;
const GIT_FRESH_MS = 3 * 60 * 1000;   // a reflog that moved this recently is "now"
const COMMITS_TTL_MS = 60 * 1000;
const MAX_WATCHED = 30;
const MAX_LOOKUPS = 40;               // projects asked for their commits in one view
const RESOLVE_CACHE = 200;
const RETRY_MS = 60 * 1000;          // a folder git couldn't place (busy, timed out) is asked again after this
const MAX_CHATS_A_DAY = 40;          // conversations looked at when writing up a day
const CHATS_TTL_MS = 60 * 1000;      // a day's conversations are read again after this
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

const caseKey = p => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const folderName = key => key.split(/[\\/]/).filter(Boolean).pop() || key;
// "September 2026" when from..to is exactly one calendar month (the Time page's
// calendar asks for months), so a timesheet over it says so; else null.
const wholeMonth = (from, to) => {
  const [y, m, d] = from.split('-').map(Number);
  const last = new Date(y, m, 0);
  if (d !== 1 || to !== tt.dayKey(last.getTime())) return null;
  return last.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};

class TimeTracker {
  /**
   * deps: {
   *   config, toPanel(channel, payload), now?()
   *   front() -> { pid, exe, title } | null      the window in front (native-windows.frontWindow)
   *   idle() -> { idleMs, locked }
   *   selfPid                                    Shellby's own windows belong to this process
   *   known() -> [{ key, name }]                 projects Shellby has seen (streaks, stickers)
   *   claudeAt() -> { dirs: [dir], names: [folder name] }  where Claude is working right now
   *   resolve(dir) -> Promise<{ root, name } | null>        the project a folder belongs to
   *   commits?(key, fromMs, toMs) -> Promise<[{ at, subject, body? }]> | null  a project's commits read elsewhere (another computer's, timetrack/remote.js); null reads them here
   *   device?() -> this PC's id (progression/xp.js), so its own share of the synced hours isn't counted twice
   *   conversations?(day) -> [{ id, title, home, asks: [{ at, text }], until }]  what you asked Claude that day, and where
   *   draft?() -> runClaudeOnce-shaped runner for daywrite.js, or null when nothing can write
   *   writer?() -> the local model that would write a day up, or null (Claude does)
   *   electron: { dialog, BrowserWindow, clipboard, shell, app }, panel() -> BrowserWindow
   * }
   */
  constructor(deps) {
    this.deps = deps;
    this.now = deps.now || Date.now;
    this.state = tt.normalize(deps.config.get('timeTracking'));
    this.dirty = false;
    this.lastTick = this.now();
    this.lastSave = this.now();
    this.lastGit = 0;
    this.recent = null;           // { key, at }: the last sure sign of a project
    this.current = { key: null, why: 'none' };
    this.resolved = new Map();    // folder -> { key, name, at } | { key: null, at } (a miss is retried after RETRY_MS)
    this.resolving = new Set();
    this.reflogs = new Map();     // file -> mtime last seen
    this.commitCache = new Map(); // `${key}|${from}|${to}` -> { at, list }
    this.gitRun = null;           // the reflog check in progress, so two never overlap
    /** @type {NodeJS.Timeout | null} */
    this.timer = null;
    this.saved = new Set();       // files exported this run: the only ones "Show file" reveals
    this.chatCache = new Map();   // day -> { at, chats }: chatsOn()'s last read
    /** @type {Map<string, Promise<any>>} */
    this.writing = new Map();     // day -> the write-up of it in progress
  }

  toPanel(channel, payload) { this.deps.toPanel(channel, payload); }

  get settings() {
    const { enabled, sync, idleMinutes, roundMinutes, roundMode, currency } = this.state;
    return { enabled, sync, idleMinutes, roundMinutes, roundMode, currency };
  }

  // ---------------------------------------------------------------- your other PCs

  elsewhere() { return this.deps.config.get('timeElsewhere'); }
  device() { return this.deps.device?.() || null; }

  /** This PC's books with your other PCs' hours laid over them (just its own with sync off). */
  combined() {
    return syncHours.combine(this.state, this.elsewhere(), this.device(), this.deps.known().map(p => p.key));
  }

  /** How many of your other PCs have sent hours here. */
  otherPcs() {
    if (!this.state.sync) return 0;
    const device = this.device();
    return Object.entries(syncHours.clean(this.elsewhere()).shares).filter(([dev, sh]) => dev !== device && Object.keys(sh.days).length + Object.keys(sh.manual).length > 0).length;
  }

  /**
   * The day this range's hours from other PCs start being whole, when the range
   * starts before it: older days stayed on those PCs (sync/hours.js SHARE_BYTES).
   * @param {{ from?: string }} range
   */
  shortBefore(range) {
    if (!this.state.sync) return null;
    const from = syncHours.wholeFrom(this.elsewhere(), this.device());
    return from && range?.from && range.from < from ? from : null;
  }

  /** A sync brought newer details for a project (its client, rate, name): take them. */
  adoptSynced() {
    const next = syncHours.adopt(this.state, this.elsewhere());
    if (next !== this.state) this.update(next);
  }

  start() {
    if (this.timer) return;
    this.lastTick = this.now();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stop() {
    clearInterval(this.timer ?? undefined);
    this.timer = null;
    this.save();
  }

  save(force = false) {
    if (!this.dirty && !force) return;
    this.deps.config.set({ timeTracking: this.state });
    this.dirty = false;
    this.lastSave = this.now();
  }

  // ---------------------------------------------------------------- the tick

  /** Every project worth looking for in a title: known ones and the ones on the books, by folder name and by name. */
  projectList() {
    const out = [];
    const seen = new Set();
    const add = (key, name) => {
      const id = `${key}|${String(name).toLowerCase()}`;
      if (!key || !name || seen.has(id) || this.ignored(key)) return;
      seen.add(id);
      out.push({ key, name });
    };
    for (const p of this.deps.known()) { add(p.key, folderName(p.key)); add(p.key, p.name); }
    for (const key of Object.keys(this.state.projects)) add(key, folderName(key));
    return out;
  }

  ignored(key) { return !!tt.projectOf(this.state, key)?.ignored; }

  // The name a project goes by until you rename it: its known name, else its folder.
  nameOf(key) {
    return tt.projectOf(this.state, key)?.name || this.deps.known().find(p => p.key === key)?.name || this.resolvedName(key) || folderName(key);
  }

  // The name resolve() gave a project, "app (host)" for one on another computer: its stand-in folder's name says nothing.
  resolvedName(key) {
    for (const r of this.resolved.values()) if (r.key === key && r.name) return r.name;
    return null;
  }

  rank() {
    const r = {};
    for (const [day, m] of Object.entries(this.state.days)) for (const k of Object.keys(m)) r[k] = Math.max(r[k] || 0, Date.parse(day) || 0);
    if (this.recent) r[this.recent.key] = Infinity;
    return r;
  }

  /** A folder -> its project key, from the cache; looks it up for next time when it isn't there yet. */
  keyOf(dir) {
    if (typeof dir !== 'string' || !dir) return null;
    const k = caseKey(dir);
    const hit = this.resolved.get(k);
    if (hit && (hit.key || this.now() - hit.at < RETRY_MS)) return hit.key;
    if (!this.resolving.has(k)) {
      this.resolving.add(k);
      const miss = () => this.resolved.set(k, { key: null, at: this.now() });
      Promise.resolve(this.deps.resolve(dir)).then(p => {
        if (this.resolved.size > RESOLVE_CACHE) this.resolved.clear();
        if (p) this.resolved.set(k, { key: caseKey(p.root), name: p.name, at: this.now() });
        else miss();
      }).catch(miss).finally(() => this.resolving.delete(k));
    }
    return null;
  }

  /** The one project Claude is working in right now, or null (none, or more than one). */
  claudeProject(projects) {
    const at = this.deps.claudeAt() || {};
    const keys = new Set();
    for (const d of at.dirs || []) { const k = this.keyOf(d); if (k && !this.ignored(k)) keys.add(k); }
    for (const n of at.names || []) {
      const hits = [...new Set(projects.filter(p => p.name.toLowerCase() === String(n).toLowerCase()).map(p => p.key))];
      if (hits.length === 1) keys.add(hits[0]);
    }
    return keys.size === 1 ? [...keys][0] : null;
  }

  /** Something happened in a folder (a task finished there, a push): it's where you are. */
  touch(dir) {
    if (!this.state.enabled) return;
    const k = this.keyOf(dir);
    const note = key => { if (key && !this.ignored(key)) this.recent = { key, at: this.now() }; };
    if (k) note(k);
    else setTimeout(() => note(this.keyOf(dir)), 3000);
  }

  tick() {
    const now = this.now();
    const elapsed = (now - this.lastTick) / 1000;
    this.lastTick = now;
    if (!this.state.enabled) return;
    let idle = { idleMs: 0, locked: false };
    try { idle = this.deps.idle() || idle; } catch { /* keep going as present */ }
    const w = this.deps.front();
    const win = w ? { exe: w.exe, title: w.title, self: w.pid === this.deps.selfPid } : null;
    const projects = this.projectList();
    const claude = this.claudeProject(projects);
    const recent = this.recent && !this.ignored(this.recent.key) ? this.recent : null;
    let r = tt.attribute({ win, ...idle, now, idleMinutes: this.state.idleMinutes, projects, rank: this.rank(), recent, claude });
    if (r.key && this.ignored(r.key)) r = { key: null, why: 'none' };
    if (r.key && r.why !== 'recent') this.recent = { key: r.key, at: now };
    const was = this.current;
    this.current = r;
    if (r.key && elapsed > 0) {
      // A long gap (sleep, a stall) counts one tick at most: idle time resets on
      // the key that woke the PC, so the gap itself says nothing about work.
      const seconds = elapsed > (2 * TICK_MS) / 1000 ? TICK_MS / 1000 : Math.min(elapsed, tt.MAX_CREDIT_S);
      this.state = tt.credit(tt.ensureProject(this.state, r.key, this.nameOf(r.key)), r.key, seconds, now);
      this.dirty = true;
    }
    if (now - this.lastGit >= GIT_EVERY_MS && !this.gitRun) {
      this.lastGit = now;
      this.gitRun = this.watchGit(projects).catch(() => {}).finally(() => { this.gitRun = null; });
    }
    if (now - this.lastSave >= SAVE_EVERY_MS) this.save();
    if (was.key !== r.key || was.why !== r.why || r.key) this.toPanel('time:now', this.nowView());
  }

  // A commit, checkout or pull in a project moves its reflog: that's where you are.
  async watchGit(projects) {
    const keys = [...new Set(projects.map(p => p.key))].slice(0, MAX_WATCHED);
    const now = this.now();
    /** @type {{ key: string, at: number } | null} */
    let newest = null;
    for (const key of keys) {
      for (const file of await gitinfo.headLogs(key)) {
        let mtime;
        try { mtime = (await fs.promises.stat(file)).mtimeMs; } catch { continue; }
        const before = this.reflogs.get(file);
        this.reflogs.set(file, mtime);
        if (before !== undefined && mtime > before && now - mtime < GIT_FRESH_MS && (!newest || mtime > newest.at)) newest = { key, at: mtime };
      }
    }
    if (newest && (!this.recent || newest.at > this.recent.at)) this.recent = newest;
  }

  /** What's being timed right now, for the Time page's header. */
  nowView() {
    const today = tt.dayKey(this.now());
    const day = this.state.days[today] || {};
    const manual = this.state.manual[today] || {};
    const total = Object.keys({ ...day, ...manual }).filter(k => !this.ignored(k)).reduce((n, k) => n + Math.max(0, (day[k] || 0) + (manual[k] || 0)), 0);
    const key = this.current.key;
    return {
      enabled: this.state.enabled,
      key, name: key ? this.nameOf(key) : null, why: this.current.why,
      seconds: key ? Math.max(0, (day[key] || 0) + (manual[key] || 0)) : 0,
      today: total,
    };
  }

  // ---------------------------------------------------------------- the Time page

  rangeOf(id, from, to) {
    const all = tt.ranges(this.now());
    if (id === 'custom' && tt.daysBetween(from, to).length) return { id: 'custom', label: wholeMonth(from, to) || `${from} to ${to}`, from, to };
    // ranges() always has a week
    return all.find(r => r.id === id) || /** @type {typeof all[number]} */ (all.find(r => r.id === 'week'));
  }

  async commitsFor(keys, range) {
    const fromMs = new Date(`${range.from}T00:00:00`).getTime();
    const toD = new Date(`${range.to}T00:00:00`);
    const toMs = new Date(toD.getFullYear(), toD.getMonth(), toD.getDate() + 1).getTime();
    const out = {};
    const queue = [...keys].slice(0, MAX_LOOKUPS);
    const worker = async () => {
      while (queue.length) {
        const key = queue.shift();
        const id = `${key}|${range.from}|${range.to}`;
        const hit = this.commitCache.get(id);
        if (hit && this.now() - hit.at < COMMITS_TTL_MS) { out[key] = hit.list; continue; }
        // A folder on another computer is read over ssh (timetrack/remote.js); the rest here.
        const list = await Promise.resolve(this.deps.commits?.(key, fromMs, toMs) || gitinfo.commitsBetween(key, fromMs, toMs)).catch(() => []);
        if (this.commitCache.size > 200) this.commitCache.clear();
        this.commitCache.set(id, { at: this.now(), list });
        out[key] = list;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return out;
  }

  /**
   * opts: { range, from, to, estimates, only: { key } | { client }, local } -> a summary for that range.
   * local: this PC's hours only, without your other PCs' (what it sends to a time tracker).
   */
  async summary(opts = {}) {
    const range = this.rangeOf(opts.range, opts.from, opts.to);
    const state = opts.local ? this.state : this.combined();
    const known = this.deps.known().filter(p => !this.ignored(p.key));
    const names = Object.fromEntries(known.map(p => [p.key, p.name]));
    // Only folders on this PC have commits to look up.
    const keys = new Set([...Object.keys(this.state.projects).filter(k => !this.ignored(k)), ...known.map(p => p.key)]);
    const commits = await this.commitsFor(keys, range);
    const only = opts.only?.key ? { key: String(opts.only.key) } : opts.only && typeof opts.only.client === 'string' ? { client: opts.only.client } : null;
    return { range, summary: tt.summarize(state, range, { commits, estimates: !!opts.estimates, only, names }) };
  }

  async view(opts = {}) {
    const { range, summary } = await this.summary(opts);
    const s = this.combined();
    return {
      settings: this.settings,
      otherPcs: this.otherPcs(),
      shortBefore: this.shortBefore(range),
      syncable: !!this.deps.syncable?.(),
      now: this.nowView(),
      range, ranges: tt.ranges(this.now()),
      summary,
      choices: { idle: tt.IDLE_CHOICES, round: tt.ROUND_CHOICES, roundModes: tt.ROUND_MODES },
      projects: Object.entries(s.projects).map(([key, p]) => ({ key, ...p, folder: folderName(key) })).sort((a, b) => a.name.localeCompare(b.name)),
      known: this.deps.known().filter(p => !s.projects[p.key]).map(p => ({ key: p.key, name: p.name })),
      clients: [...new Set(Object.values(s.projects).map(p => p.client).filter(Boolean))].sort(),
      windows: !!this.deps.windowsAvailable?.(),
    };
  }

  update(next) {
    this.state = next;
    this.dirty = true;
    this.save();
    this.toPanel('time:now', this.nowView());
  }

  setSettings(patch) {
    const was = this.state.enabled;
    this.update(tt.setSettings(this.state, patch));
    if (!was && this.state.enabled) { this.lastTick = this.now(); this.recent = null; }
    if ('sync' in patch && this.state.sync) this.adoptSynced();
    if (was && !this.state.enabled) this.current = { key: null, why: 'none' };
    return this.settings;
  }

  /** On the books here, known here, or with hours from another PC: one the Time page can change. */
  canEdit(key) {
    return !!(tt.projectOf(this.state, key) || this.deps.known().some(p => p.key === key) || tt.projectOf(this.combined(), key));
  }

  // The name a project goes by, its details from another PC included.
  nameHere(key) { return tt.projectOf(this.state, key)?.name || tt.projectOf(this.combined(), key)?.name || this.nameOf(key); }

  /** A project's client, rate, billable, name or ignored. A known project not yet on the books is put on first. */
  setProject(key, patch) {
    if (typeof key !== 'string') return { ok: false, error: 'Which project?' };
    if (!this.canEdit(key)) return { ok: false, error: "That project isn't one Shellby knows." };
    // Stamped, so the change follows you to your other PCs.
    const at = syncHours.stampFor(this.state, this.elsewhere(), key, this.now());
    this.update(tt.setProject(tt.ensureProject(this.state, key, this.nameHere(key)), key, patch, at));
    return { ok: true };
  }

  removeProject(key) {
    if (!tt.projectOf(this.state, key)) return { ok: false, error: "That project isn't on the books." };
    this.update(tt.removeProject(this.state, key));
    return { ok: true };
  }

  /**
   * Time added or taken off by hand, with an optional note for the invoice line.
   * @param {{ key?: string, day?: any, minutes?: any, note?: string }} [entry]
   */
  addTime({ key, day, minutes, note } = {}) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return { ok: false, error: 'Pick a project and a day.' };
    if (day > tt.dayKey(this.now())) return { ok: false, error: "That day hasn't happened yet." };
    const m = Number(minutes);
    if (!Number.isFinite(m) || Math.abs(m) > 24 * 60) return { ok: false, error: 'Minutes has to be a number, at most a day.' };
    if (!this.canEdit(key)) return { ok: false, error: "That project isn't one Shellby knows." };
    let s = tt.ensureProject(this.state, key, this.nameHere(key));
    // Each PC sends only its own hours to a time tracker, so time another PC
    // kept is taken off there: from here it would still be sent from there.
    if (m < 0) {
      const here = Math.max(0, (s.days[day]?.[key] || 0) + (s.manual[day]?.[key] || 0));
      const there = syncHours.elsewhereOn(this.state, this.elsewhere(), this.device(), key, day, this.deps.known().map(p => p.key));
      if (-m * 60 > here && there > 0) return { ok: false, error: `Only ${tt.duration(here)} of that day was kept on this PC. Take the rest off on the PC that kept it.` };
    }
    if (m) s = tt.adjust(s, day, key, Math.round(m * 60));
    if (typeof note === 'string') s = tt.setNote(s, day, key, note);
    this.update(s);
    return { ok: true };
  }

  /** A folder you work in that Shellby hasn't seen yet. */
  async addFolder(dir) {
    const p = await this.deps.resolve(dir).catch(() => null);
    const root = p?.root || dir;
    const key = caseKey(root);
    this.update(tt.ensureProject(this.state, key, p?.name || path.basename(root), { added: true }));
    return { ok: true, key };
  }

  // ---------------------------------------------------------------- writing up a day (daywrite.js)

  /** A folder -> its project key, waiting for git when it isn't cached yet. */
  async keyFor(dir) {
    const hit = this.keyOf(dir);
    if (hit) return hit;
    const p = await Promise.resolve(this.deps.resolve(dir)).catch(() => null);
    return p?.root ? caseKey(p.root) : null;
  }

  /**
   * What you asked Claude on `day`, by project: key -> [{ id, title, asks, from, to }].
   * Held a moment: reading the day's transcripts is file reads on the main
   * thread, and the open day redraws after every change.
   */
  async chatsOn(day) {
    const hit = this.chatCache.get(day);
    if (hit && this.now() - hit.at < CHATS_TTL_MS) return hit.chats;
    const chats = await this.readChats(day);
    if (this.chatCache.size > 8) this.chatCache.clear();
    this.chatCache.set(day, { at: this.now(), chats });
    return chats;
  }

  async readChats(day) {
    /** @type {Map<string, any[]>} */
    const out = new Map();
    let list;
    try { list = await Promise.resolve(this.deps.conversations?.(day) || []); } catch { return out; }
    for (const c of (Array.isArray(list) ? list : []).slice(0, MAX_CHATS_A_DAY)) {
      const asks = (Array.isArray(c?.asks) ? c.asks : []).filter(a => Number.isFinite(a?.at) && typeof a.text === 'string');
      if (!asks.length || typeof c.id !== 'string' || typeof c.home !== 'string') continue;
      const key = await this.keyFor(c.home);
      if (!key || this.ignored(key)) continue;
      if (!out.has(key)) out.set(key, []);
      out.get(key)?.push({ id: `c:${c.id}`, title: typeof c.title === 'string' ? c.title.slice(0, 80) : '', asks, from: asks[0].at, to: Math.max(asks[asks.length - 1].at, Number(c.until) || 0) });
    }
    return out;
  }

  /**
   * One day as the Time page's "how it was written" view: each project's line,
   * the draft Shellby wrote and what each sentence came from, its commits and
   * conversations, and the quarter hours its time fell in.
   * @param {string} day
   */
  async dayView(day) {
    const { summary } = await this.summary({ range: 'custom', from: day, to: day });
    const chats = await this.chatsOn(day);
    const drafts = this.state.drafts[day] || {};
    const slots = this.state.slots[day] || {};
    const lines = summary.projects.map(p => {
      const r = p.days[0];
      const seen = new Map();
      // A commit's id is its time: the same commit keeps its id when more arrive.
      const commits = r.commits.map(c => {
        const base = `g:${c.at}`;
        const n = (seen.get(base) || 0) + 1;
        seen.set(base, n);
        return { id: n > 1 ? `${base}-${n}` : base, at: c.at, subject: c.subject, ...(c.body ? { body: c.body } : {}) };
      });
      const draft = Object.prototype.hasOwnProperty.call(drafts, p.key) ? drafts[p.key] : null;
      return {
        key: p.key, name: p.name, client: p.client, total: r.total, note: r.note,
        draft: draft ? { ...draft, text: tt.draftText(draft), kept: !!r.note && r.note === tt.draftText(draft) } : null,
        commits, chats: chats.get(p.key) || [],
        slots: tt.slotList(Object.prototype.hasOwnProperty.call(slots, p.key) ? slots[p.key] : ''),
      };
    });
    return { day, lines, writer: this.deps.writer?.() || null };
  }

  /**
   * Shellby writes the lines of a day that have no words of yours yet. Lines
   * with a note are never touched.
   * @param {string} day
   */
  async writeDay(day) {
    if (!DAY_KEY.test(day) || day > tt.dayKey(this.now())) return { ok: false, error: 'Pick a day that has happened.' };
    // One write-up of a day at a time: a second ask waits for the first's answer.
    const running = this.writing.get(day);
    if (running) return running;
    const job = this.writeDayNow(day).finally(() => this.writing.delete(day));
    this.writing.set(day, job);
    return job;
  }

  async writeDayNow(day) {
    const run = this.deps.draft?.();
    if (!run) return { ok: false, error: 'Writing needs Claude Code or a local model. Set one up in Settings.' };
    this.chatCache.delete(day); // what you asked Claude a minute ago counts
    const before = await this.dayView(day);
    const open = before.lines.filter(l => !l.note);
    if (!open.length) return { ok: false, error: before.lines.length ? 'Every line already has your words.' : 'Nothing kept on this day to write up.' };
    const r = await daywrite.ask(day, open.map(l => ({ ...l, seconds: l.total })), run);
    if (!r.ok || !r.lines) return r;
    let s = this.state;
    const at = this.now();
    // A note you wrote while it was writing wins: that line's draft is left out.
    const notes = this.combined().notes[day] || {};
    const fresh = r.lines.filter(l => !Object.prototype.hasOwnProperty.call(notes, l.key));
    for (const l of fresh) s = tt.setDraft(tt.ensureProject(s, l.key, this.nameHere(l.key)), day, l.key, { sentences: l.sentences, by: r.by, at });
    this.update(s);
    return { ok: true, written: fresh.length };
  }

  /**
   * Keep what Shellby wrote: the draft becomes the line on the timesheet. No
   * key keeps every draft of the day that has no note of yours yet.
   * @param {string} day
   * @param {string | null} [key]
   */
  keepDraft(day, key = null) {
    const drafts = DAY_KEY.test(day) ? this.state.drafts[day] || {} : {};
    // Your words, from any PC, are never written over: only lines without a note take a draft.
    const notes = this.combined().notes[day] || {};
    const yours = k => Object.prototype.hasOwnProperty.call(notes, k);
    const keys = (key ? [key] : Object.keys(drafts)).filter(k => !yours(k));
    if (key && yours(key)) return { ok: false, error: 'That line already has your words, so the draft was left out.' };
    let s = this.state;
    let kept = 0;
    for (const k of keys) {
      const d = Object.prototype.hasOwnProperty.call(drafts, k) ? drafts[k] : null;
      if (!d || this.ignored(k)) continue;
      s = tt.setNote(s, day, k, tt.draftText(d));
      kept++;
    }
    if (!kept) return { ok: false, error: 'Nothing written to keep.' };
    this.update(s);
    return { ok: true, kept };
  }

  /** Forget what Shellby wrote for a line (the note, if you kept it, stays). */
  dropDraft(day, key) {
    if (!DAY_KEY.test(day) || typeof key !== 'string') return { ok: false, error: 'Which line?' };
    this.update(tt.setDraft(this.state, day, key, null));
    return { ok: true };
  }

  // ---------------------------------------------------------------- exports

  async exportData(opts = {}) {
    const { range, summary } = await this.summary(opts);
    const only = opts.only?.key ? { project: this.nameOf(opts.only.key) } : opts.only?.client ? { client: opts.only.client } : {};
    return { range, summary, name: exportName(summary, only) };
  }

  async saveAs(defaultName, ext, label) {
    const { dialog, app } = this.deps.electron;
    const dir = path.join(app.getPath('documents'), 'Shellby Timesheets');
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* the dialog still opens */ }
    const r = await dialog.showSaveDialog(this.deps.panel(), {
      title: `Save the ${label}`, defaultPath: path.join(dir, `${defaultName}.${ext}`),
      filters: [{ name: label, extensions: [ext] }],
    });
    return r.canceled || !r.filePath ? null : r.filePath;
  }

  async exportCsv(opts) {
    const { summary, name } = await this.exportData(opts);
    if (!summary.projects.some(p => p.seconds)) return { ok: false, error: 'No time in that range to export.' };
    const file = await this.saveAs(name, 'csv', 'spreadsheet (CSV)');
    if (!file) return { ok: false, canceled: true };
    // A BOM so Excel reads the names and notes as UTF-8.
    await fs.promises.writeFile(file, `﻿${tt.toCsv(summary)}`, 'utf8');
    this.saved.add(file);
    return { ok: true, file };
  }

  async exportPdf(opts) {
    const { range, summary, name } = await this.exportData(opts);
    if (!summary.projects.some(p => p.seconds)) return { ok: false, error: 'No time in that range to put on a timesheet.' };
    const file = await this.saveAs(name, 'pdf', 'timesheet (PDF)');
    if (!file) return { ok: false, canceled: true };
    const html = timesheetHtml(summary, { label: range.label, preparedBy: await gitinfo.userName().catch(() => ''), generatedAt: this.now() });
    await fs.promises.writeFile(file, await this.renderPdf(html));
    this.saved.add(file);
    return { ok: true, file };
  }

  // A hidden window with scripts off, that can't navigate or open anything, renders the page once.
  async renderPdf(html) {
    const { BrowserWindow, app } = this.deps.electron;
    const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, spellcheck: false, partition: 'timesheet-pdf' } });
    try {
      for (const ev of ['will-navigate', 'will-redirect', 'will-attach-webview']) win.webContents.on(ev, e => e.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const letter = /^en-(US|CA)$|^es-MX$/.test(app.getLocale?.() || '');
      return await win.webContents.printToPDF({ printBackground: true, pageSize: letter ? 'Letter' : 'A4' });
    } finally {
      win.destroy();
    }
  }

  wasSaved(file) { return this.saved.has(file); }

  async copyText(opts) {
    const { range, summary } = await this.exportData(opts);
    if (!summary.projects.some(p => p.seconds)) return { ok: false, error: 'No time in that range to copy.' };
    // Electron 44's writeText is a promise: a busy clipboard is a failed copy, not a silent one.
    try { await this.deps.electron.clipboard.writeText(tt.toText(summary, range.label)); } catch {
      return { ok: false, error: "Couldn't copy it: something else is holding the clipboard. Try again." };
    }
    return { ok: true };
  }

  /** `shellby time [range]`: the same summary as text. */
  async cliText(rangeId = 'week', { estimates = false } = {}) {
    if (!this.state.enabled && !Object.keys(this.state.days).length) return 'Time tracking is off. Turn it on in Shellby: History → Time.';
    const { range, summary } = await this.summary({ range: rangeId, estimates });
    if (!summary.projects.some(p => p.seconds)) return `No time tracked ${range.label.toLowerCase()}.`;
    return tt.toText(summary, range.label);
  }
}

module.exports = { TimeTracker, TICK_MS };
