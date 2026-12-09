// Shorthand for quick-add, list import, CSV and backups.
(function () {
  'use strict';
  const ST = window.ST;

  const TYPE_ALIASES = {
    feat: 'feature', feature: 'feature', bug: 'bug', fix: 'bug', debt: 'debt', refactor: 'debt', chore: 'debt',
    spike: 'spike', research: 'spike', eval: 'eval', evals: 'eval', exp: 'experiment', experiment: 'experiment',
    infra: 'infra', ops: 'ops', oncall: 'ops',
  };
  const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  ST.SHORTHAND_HINT = '#bug !p1 2d @claude ^epic >fri';

  /** "fri", "tomorrow", "+3d", "2026-12-18" → a date, or ''. */
  ST.parseWhen = (raw) => {
    const s = String(raw).toLowerCase();
    if (ST.parse(s)) return s;
    const t = ST.today();
    if (s === 'today') return t;
    if (s === 'tomorrow' || s === 'tmr') return ST.addDays(t, 1);
    const plus = /^\+(\d{1,3})d?$/.exec(s);
    if (plus) return ST.addDays(t, Number(plus[1]));
    const wd = WEEKDAYS.indexOf(s.slice(0, 3));
    if (wd >= 0 && s.length >= 3) {
      const now = ST.parse(t).getDay();
      return ST.addDays(t, ((wd - now + 7) % 7) || 7);
    }
    return '';
  };

  function findEpic(name, epics) {
    const s = name.toLowerCase().replace(/[-_]+/g, ' ');
    return epics.find((e) => e.title.toLowerCase().startsWith(s)) || epics.find((e) => e.title.toLowerCase().includes(s));
  }

  /** One line of shorthand → the fields it sets, plus the title that's left. */
  ST.parseQuick = (text, epics) => {
    const out = {};
    const words = [];
    const line = String(text).trim().replace(/^[-*+]\s+/, '').replace(/^\[[ xX]\]\s*/, '');
    line.split(/\s+/).filter(Boolean).forEach((w) => {
      let m;
      if ((m = /^#([a-z-]+)$/i.exec(w)) && TYPE_ALIASES[m[1].toLowerCase()]) out.type = TYPE_ALIASES[m[1].toLowerCase()];
      else if ((m = /^!p?([0-3])$/i.exec(w))) out.priority = 'P' + m[1];
      else if ((m = /^(\d{1,2}(?:\.\d)?)d$/i.exec(w))) out.estimate = Number(m[1]);
      else if (/^@(me|you|i)$/i.test(w)) out.owner = 'you';
      else if (/^@claude$/i.test(w)) out.owner = 'claude';
      else if ((m = /^\^(.+)$/.exec(w)) && findEpic(m[1], epics || [])) out.epic = findEpic(m[1], epics).id;
      else if ((m = /^>(.+)$/.exec(w)) && ST.parseWhen(m[1])) out.end = ST.parseWhen(m[1]);
      else words.push(w);
    });
    out.title = words.join(' ').trim();
    return out;
  };

  /** A pasted list → shorthand per line. Skips headings and empty lines. */
  ST.parseLines = (text, epics) => String(text).split(/\r?\n/)
    .map((l) => l.trim()).filter((l) => l && !/^#{1,6}\s/.test(l))
    .map((l) => ST.parseQuick(l, epics)).filter((x) => x.title).slice(0, 200);

  const CSV_COLS = [
    ['Title', 'title'], ['Type', 'type'], ['Priority', 'priority'], ['Status', 'status'], ['Owner', 'owner'],
    ['Sprint', 'sprintName'], ['Epic', 'epicName'], ['Start', 'start'], ['Due', 'end'], ['Estimate (days)', 'estimate'],
    ['Progress (%)', 'progress'], ['Confidence', 'confidence'], ['Committed due', 'baseEnd'], ['Ticket', 'ticket'],
    ['PR', 'pr'], ['Branch', 'branch'], ['Metric', 'metric'], ['Metric now', 'metricNow'], ['Summary', 'summary'],
  ];
  const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

  ST.toCSV = (features, sprints, epics) => {
    const sName = (id) => (sprints.find((s) => s.id === id) || {}).name || 'Backlog';
    const eName = (id) => (epics.find((e) => e.id === id) || {}).title || '';
    const rows = features.map((f) => ({ ...f, sprintName: sName(f.sprint), epicName: eName(f.epic), owner: ST.ownerLabel(f.owner), progress: ST.progressOf(f) }));
    return [CSV_COLS.map((c) => c[0]).join(',')].concat(rows.map((r) => CSV_COLS.map((c) => cell(r[c[1]])).join(','))).join('\n');
  };

  // Jira's CSV importer (System › External system import › CSV): map each column to the Jira field of the same name.
  const JIRA_TYPE = { bug: 'Bug', spike: 'Spike', eval: 'Task', experiment: 'Task', infra: 'Task', ops: 'Task', debt: 'Task', unplanned: 'Task', feature: 'Story' };
  const JIRA_PRIO = { P0: 'Highest', P1: 'High', P2: 'Medium', P3: 'Low' };
  const JIRA_STATUS = { planned: 'To Do', doing: 'In Progress', review: 'In Review', blocked: 'Blocked', done: 'Done' };
  ST.toJiraCSV = (features, sprints, epics) => {
    const sName = (id) => (sprints.find((s) => s.id === id) || {}).name || '';
    const eName = (id) => (epics.find((e) => e.id === id) || {}).title || '';
    const label = (s) => String(s || '').trim().replace(/\s+/g, '-');
    const head = ['Summary', 'Issue Type', 'Priority', 'Status', 'Description', 'Original Estimate', 'Due Date', 'Sprint', 'Labels', 'Labels', 'External ID'];
    const rows = features.filter((f) => !f.ticket).map((f) => {
      const desc = [f.summary, ST.criteria(f).length ? 'Done when:\n' + ST.criteria(f).map((c) => '* ' + c.text).join('\n') : '', f.metric ? 'Metric: ' + f.metric : ''].filter(Boolean).join('\n\n');
      // Original Estimate is in seconds for the importer: a working day is 8 hours.
      const secs = ST.estimateOf(f) ? Math.round(ST.estimateOf(f) * 8 * 3600) : '';
      return [f.title, JIRA_TYPE[f.type] || 'Task', JIRA_PRIO[f.priority] || 'Medium', JIRA_STATUS[f.status] || 'To Do', desc, secs, f.end || '', sName(f.sprint), label(eName(f.epic)), label(ST.labelOf(ST.TYPES, f.type)), f.id];
    });
    return [head.join(',')].concat(rows.map((r) => r.map(cell).join(','))).join('\n');
  };

  const BACKUP_KEYS = ['sprints', 'features', 'milestones', 'epics', 'retros', 'settings', 'activity'];
  ST.toBackup = (state) => JSON.stringify({ app: 'shellby-sprint-plan', version: 1, at: new Date().toISOString(), data: Object.fromEntries(BACKUP_KEYS.map((k) => [k, state[k]])) }, null, 2);

  /** A pasted backup → its data, or an error in words. */
  ST.fromBackup = (text) => {
    let j;
    try { j = JSON.parse(text); } catch (_) { return { error: 'That isn\'t a backup: it isn\'t JSON.' }; }
    const d = j && j.data;
    if (!d || j.app !== 'shellby-sprint-plan' || !Array.isArray(d.features) || !Array.isArray(d.sprints)) return { error: 'That isn\'t a Sprint Plan backup.' };
    const out = {};
    BACKUP_KEYS.forEach((k) => { if (d[k] !== undefined) out[k] = d[k]; });
    return { data: out };
  };
})();
