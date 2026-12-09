// Claude and Shellby running the plan: the first-run welcome ("Let Claude build
// my sprint"), the bar that says what Shellby is tracking on its own, branches
// it noticed that aren't in the plan, and the morning update.
// Shellby (wiring/sprint.js) writes repos, autoSuggest, autoSeenAt and standup;
// this page writes autoDismissed and autoRequest.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;
  const $ = (id) => document.getElementById(id);
  const A = (ST.app = ST.app || {});
  const S = () => ST.state;
  const wrap = (tag, cls, ...kids) => { const e = el(tag, cls); e.append(...kids); return e; };

  const ago = (iso) => {
    const ms = Date.now() - new Date(iso).getTime();
    if (!(ms >= 0)) return '';
    const m = Math.round(ms / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    return h < 24 ? h + 'h ago' : Math.round(h / 24) + 'd ago';
  };
  const btn = (text, cls, onClick, title) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (title) b.title = title;
    b.addEventListener('click', onClick);
    return b;
  };
  const ask = (prompt, sent) => Promise.resolve(shellby.ask(prompt))
    .then(() => A.toast(sent || 'Sent. Start it from the card above.'))
    .catch((err) => A.toast('Couldn\'t ask Claude: ' + (err && err.message ? err.message : 'try again')));

  function repoLines() {
    const repos = S().auto.repos;
    if (!repos.length) return ['Shellby doesn\'t know any of my projects yet: ask me which repos to plan from before you start.'];
    return ['My projects (from Shellby):'].concat(repos.map((r) => '- ' + r.name + (r.remote ? ' (github.com/' + r.remote + ')' : '') + ': ' + r.root + (r.branch ? ', on ' + r.branch : '')));
  }

  /** The one prompt that builds the whole plan from my real work. */
  function buildPrompt() {
    const st = S().settings;
    return [
      'Build my sprint plan in my Shellby page "Sprint" (page id "sprint") from my real work. Don\'t change any code.',
      '',
      ...repoLines(),
      '',
      'For each project, look at: open branches and how far along they are, recent commits (last 3 weeks), open PRs and issues if gh works, TODO/FIXME comments, failing or skipped tests, and any plan or roadmap docs.',
      'Then read_page sprint (its "guide" key has the format) and write_page:',
      '1. epics: 2-5 themes the work falls into, each with a due date if one is clear.',
      '2. sprints: the current sprint (' + (st.sprintDays || 14) + ' days, starting the Monday of this week) with a one-sentence goal, and the next one.',
      '3. features: what I\'m actually doing now (set "branch" to its git branch, so Shellby keeps it up to date by itself, and "pr" if there is one) with honest status and progress, then what should come next, in the current or next sprint, and everything else in the backlog (sprint "").',
      '   Each item: a title, a one-line summary my manager understands, type, priority, estimate in days, start/end on weekdays, epic, deps, and 2-4 "criteria" ({ text, done }) saying when it\'s done.',
      '4. Fit the current sprint to my capacity: about ' + Math.round(100 - (st.meetingLoad || 20)) + '% of my days are for this work. Push the rest to the next sprint or the backlog.',
      '5. milestones: any release, demo or deadline you find.',
      '6. activity: one entry { id, at, by: "claude", text } saying what you built.',
      'Set "seeded" to true at the end. Tell me in two or three lines what you planned and what you weren\'t sure about.',
    ].join('\n');
  }
  A.buildPrompt = buildPrompt;

  // ---------------------------------------------------------------- first run
  A.renderWelcome = (view) => {
    const box = el('section', 'welcome');
    const art = el('div', 'wl-art');
    art.setAttribute('aria-hidden', 'true');
    ['planned', 'doing', 'review', 'done'].forEach((s, i) => { const b = el('span', 'wl-bar ' + s); b.style.setProperty('--w', (40 + i * 14) + '%'); b.style.setProperty('--d', i * 0.08 + 's'); art.append(b); });
    const repos = S().auto.repos;
    const list = el('ul', 'wl-repos');
    repos.slice(0, 6).forEach((r) => list.append(el('li', null, r.name + (r.branch ? ' · ' + r.branch : ''))));
    if (repos.length > 6) list.append(el('li', 'muted', '+ ' + (repos.length - 6) + ' more'));
    const build = btn('Let Claude build my sprint', 'btn big', () => {
      ask(buildPrompt(), 'Sent. Start it from the card above: Claude reads your repos and fills this in.');
      Promise.resolve(shellby.data.set({ building: new Date().toISOString() })).catch(() => {});
    });
    box.append(
      art,
      el('h2', null, 'Your sprint, planned from your real work'),
      el('p', 'wl-lead', 'Claude reads your branches, commits, PRs, issues and TODOs, then lays out epics, this sprint and the next, and a backlog with estimates. After that, Shellby keeps it up to date by itself as you commit, open PRs and merge.'),
      repos.length ? el('p', 'label', 'It will look at') : el('p', 'wl-note', 'Shellby hasn\'t found your projects yet. Open one in Shellby first, or Claude will ask which repos to use.'),
      repos.length ? list : el('span'),
      wrap('div', 'wl-actions', build,
        btn('Show me an example', 'btn ghost', () => A.seedExample()),
        btn('Start empty', 'btn ghost', () => A.write(() => shellby.data.set({ seeded: true }), null).then(() => A.openSprint(null)))),
      S().auto.building ? el('p', 'wl-note', 'Asked Claude ' + ago(S().auto.building) + '. If you didn\'t start it, press the button again.') : el('span'),
      el('p', 'wl-fine', 'Building it is one Claude conversation. Keeping it up to date afterwards uses git only, not your Claude usage.'));
    view.append(box);
  };

  // ---------------------------------------------------------------- the auto bar
  function addFromBranch(s) {
    const sp = A.sprintById(A.currentSprintId());
    const f = A.blankItem({ title: s.title || s.branch, branch: s.branch, pr: s.pr || '', status: s.pr ? 'review' : 'doing', sprint: sp && !sp.closedAt ? sp.id : '', progress: 20 });
    A.write(() => shellby.data.append('features', f), 'Added “' + f.title + '” from ' + s.branch, f.id)
      .then(() => dismiss(s, true))
      .then(() => { const g = S().features.find((x) => x.id === f.id); if (g) A.openFeature(g); });
  }
  function dismiss(s, quiet) {
    const next = S().auto.dismissed.concat(s.branch).slice(-200);
    const left = S().auto.suggest.filter((x) => x.branch !== s.branch);
    return A.write(() => shellby.data.set({ autoDismissed: next, autoSuggest: left }), quiet ? null : 'Won’t suggest ' + s.branch + ' again');
  }

  A.renderAuto = () => {
    const bar = $('autoBar');
    const a = S().auto;
    $('autoPop').hidden = S().welcome;
    if (S().welcome) { bar.hidden = true; return; }
    // The status: a dot and "checked 2 min ago" by the sprint name; the rest opens from it.
    const linked = S().features.filter((f) => f.branch && f.status !== 'done').length;
    $('autoSum').querySelector('.auto-dot').classList.toggle('on', !!a.seenAt);
    $('autoWhen').textContent = a.seenAt ? 'checked ' + ago(a.seenAt) : 'starting';
    $('autoSum').title = 'Auto-tracking';
    const status = el('p', 'auto-status', a.seenAt
      ? 'Tracking ' + a.repos.length + (a.repos.length === 1 ? ' repo' : ' repos') + ', ' + linked + (linked === 1 ? ' item' : ' items') + ' linked to a branch.'
      : 'Auto-tracking starts a minute after Shellby opens.');
    const how = el('p', 'auto-how', 'Items with a branch move by themselves: commits mean In progress, a PR means In review, merged means Done.');
    const acts = el('div', 'auto-acts');
    acts.append(btn('Check now', 'link', () => A.write(() => shellby.data.set({ autoRequest: { kind: 'now', at: new Date().toISOString() } }), null).then(() => A.toast('Checking your branches…'))));
    if (!S().settings.morningAsked) {
      acts.append(btn('☀ Morning update', 'chip add', () => {
        A.write(() => shellby.data.set({ autoRequest: { kind: 'morning', at: new Date().toISOString() }, settings: { ...S().settings, morningAsked: true } }), null)
          .then(() => A.toast('Shellby will ask you to confirm the routine.'));
      }, 'Each weekday at 8:45, Claude updates progress, flags slips and blockers, and drafts your standup. One short conversation a day.'));
    }
    $('autoCard').replaceChildren(status, how, acts);
    const rows = [];
    const sumParts = [];
    if (a.suggest.length) sumParts.push(a.suggest.length + (a.suggest.length === 1 ? ' branch' : ' branches') + ' not in the plan');
    if (a.reviews.length) sumParts.push(a.reviews.length + (a.reviews.length === 1 ? ' review' : ' reviews') + ' waiting on you');
    if (a.issues.length) sumParts.push(a.issues.length + (a.issues.length === 1 ? ' issue' : ' issues') + ' assigned to you');
    if (a.suggest.length) {
      const chips = el('div', 'auto-sugg');
      chips.append(el('span', 'label', 'Not in the plan yet'));
      a.suggest.forEach((s) => {
        const c = el('span', 'sugg');
        c.title = s.repo + ' · ' + s.ahead + (s.ahead === 1 ? ' commit' : ' commits') + (s.pr ? ' · PR ' + s.pr : '');
        c.append(el('code', null, s.branch), el('span', 'muted', s.ahead + (s.ahead === 1 ? ' commit' : ' commits') + (s.pr ? ' · ' + s.pr : '')),
          btn('Add', 'link', () => addFromBranch(s), 'Add “' + s.title + '” to the current sprint'),
          btn('×', 'chip-x', () => dismiss(s), 'Not sprint work'));
        chips.append(c);
      });
      rows.push(chips);
    }
    // Review requests: work you owe teammates, counted against your capacity.
    if (a.reviews.length) {
      const oldest = Math.max(...a.reviews.map((x) => Date.now() - (x.at || Date.now())));
      const days = Math.floor(oldest / 86400000);
      const line = el('details', 'auto-rev');
      const sum = el('summary', null, a.reviews.length + (a.reviews.length === 1 ? ' review waiting on you' : ' reviews waiting on you') + (days >= 1 ? ', oldest ' + days + 'd' : ''));
      if (days >= 2) sum.classList.add('overdue-rev');
      const ul = el('ul');
      a.reviews.forEach((x) => ul.append(el('li', null, x.repo + '#' + x.number + ' · ' + x.title)));
      line.append(sum, ul);
      rows.push(line);
    }
    if (a.issues.length) {
      const chips = el('div', 'auto-sugg issues');
      chips.append(el('span', 'label', 'Assigned to you'));
      a.issues.slice(0, 6).forEach((i) => {
        const c = el('span', 'sugg');
        c.title = i.repo + '#' + i.number;
        c.append(el('span', null, i.title.length > 48 ? i.title.slice(0, 47) + '…' : i.title), el('span', 'muted', '#' + i.number), btn('Add', 'link', () => addIssue(i), 'Add to the backlog'));
        chips.append(c);
      });
      if (a.issues.length > 6) chips.append(el('span', 'muted', '+ ' + (a.issues.length - 6) + ' more'));
      rows.push(chips);
    }
    // Everything waiting on you folds into one line that opens when you want it.
    if (!rows.length) { bar.hidden = true; bar.replaceChildren(); return; }
    const wasOpen = !!(bar.querySelector('details.inbox') || {}).open;
    const box = el('details', 'inbox');
    box.open = wasOpen;
    box.append(el('summary', null, sumParts.join(', ')), wrap('div', 'inbox-b', ...rows));
    bar.hidden = false;
    bar.replaceChildren(box);
  };

  /** Undo one of Shellby's moves: the item goes back, and the log says so. It moves again only on new evidence. */
  A.undoAuto = (a) => {
    const f = S().features.find((x) => x.id === a.item);
    if (!f || !a.undo) return;
    const back = { ...f, status: a.undo.status || f.status, progress: Number(a.undo.progress) || 0, done_at: a.undo.done_at || '' };
    delete back.sprintName;
    A.write(async () => {
      await shellby.data.edit('features', { id: f.id }, back);
      await shellby.data.edit('activity', { id: a.id }, { ...a, undone: true });
    }, 'Undid: ' + a.text, f.id);
  };

  function addIssue(i) {
    const f = A.blankItem({ title: i.title, ticket: i.url || (i.repo + '#' + i.number), type: 'bug', sprint: '', summary: '' });
    A.write(() => shellby.data.append('features', f), 'Added issue ' + i.repo + '#' + i.number + ' to the backlog', f.id)
      .then(() => A.write(() => shellby.data.set({ autoIssues: S().auto.issues.filter((x) => x.url !== i.url) }), null));
  }

  A.seedExample = () => {
    const seed = ST.seed();
    return A.write(() => shellby.data.set({ ...seed, seeded: true }), null);
  };
})();
