// The example plan a new page starts with: a closed sprint, the current one, the next, epics and a backlog.
(function () {
  'use strict';
  const ST = window.ST;
  ST.seed = () => {
    const mon = ST.mondayOf(ST.today());
    const d = (n) => ST.addDays(mon, n);
    const ep = (title, color, due, summary) => ({ id: ST.uid('e'), title, color, due, summary, status: 'active' });
    const E = {
      ret: ep('Retrieval v2', '#7fd6c2', d(25), 'Customers get better search answers, proven on our eval set.'),
      ent: ep('Enterprise readiness', '#7fb8ff', d(39), 'Big customers sign in with SSO and can audit what admins do.'),
      evl: ep('Eval platform', '#ffc15e', d(32), 'Anyone on the team can see model quality without asking.'),
      hlt: ep('Tech health', '#c3b6f2', '', 'Less toil: fewer flaky tests, simpler code, cheaper to run.'),
    };
    const s0 = { id: ST.uid('s'), name: 'Sprint 13', goal: 'Query rewriting live and the embedding service on GPUs.', start: d(-14), end: d(-3), daysOff: 1, meetingLoad: 15, committedAt: d(-14), closedAt: d(-3) };
    const s1 = { id: ST.uid('s'), name: 'Sprint 14', goal: 'Ship retrieval v2 behind a flag and cut search p95 latency under 400ms.', start: d(0), end: d(11), daysOff: 0, meetingLoad: 15, committedAt: d(0), closedAt: '' };
    const s2 = { id: ST.uid('s'), name: 'Sprint 15', goal: 'Retrieval v2 to 100% and eval dashboards for the team.', start: d(14), end: d(25), daysOff: 0, meetingLoad: 20, committedAt: '', closedAt: '' };
    const ids = {};
    const f = (key, sp, x) => {
      ids[key] = ST.uid('f');
      const dated = x.a != null;
      const committed = sp && sp.committedAt && dated ? { baseStart: x.baseStart || d(x.a), baseEnd: x.baseEnd || d(x.b) } : { baseStart: '', baseEnd: '' };
      const item = Object.assign({
        id: ids[key], sprint: sp ? sp.id : '', epic: '', summary: '', priority: 'P2', status: 'planned', owner: 'you', confidence: 'high', progress: 0,
        deps: [], blocker: '', needsHelp: false, branch: '', pr: '', ticket: '', metric: '', metricNow: '', criteria: [], done_at: '', slipReason: '', notes: '', carried: 0,
        start: dated ? d(x.a) : '', end: dated ? d(x.b) : '',
      }, committed, x);
      delete item.a;
      delete item.b;
      return item;
    };
    const c = (text, done) => ({ text, done: !!done });
    const features = [
      // Sprint 13, closed
      f('gpu', s0, { a: -14, b: -10, title: 'Embedding service on GPUs', type: 'infra', priority: 'P1', status: 'done', done_at: d(-10), estimate: 3, epic: E.ret.id, summary: 'Embeddings 6x faster, which makes the new search affordable.' }),
      f('rewrite', s0, { a: -11, b: -6, baseEnd: d(-7), title: 'Query rewriting with an LLM', type: 'feature', priority: 'P0', status: 'done', owner: 'claude', done_at: d(-6), estimate: 3, epic: E.ret.id, summary: 'Vague searches get rewritten into ones that find the right document.', slipReason: 'Waited a day on the model quota increase.' }),
      f('timeouts', s0, { a: -13, b: -13, title: 'Fix ingestion timeouts', type: 'bug', priority: 'P1', status: 'done', done_at: d(-13), estimate: 1, epic: E.hlt.id, summary: 'Large PDFs no longer fail to index.' }),
      f('golden', s0, { a: -8, b: -4, title: 'Label the golden eval set', type: 'eval', priority: 'P1', status: 'done', owner: 'claude', done_at: d(-4), estimate: 2, epic: E.evl.id, summary: '312 real queries with known good answers to test against.' }),
      // Sprint 14, now
      f('spike', s1, { a: 0, b: 0, title: 'Spike: compare rerankers', type: 'spike', priority: 'P1', status: 'done', done_at: d(0), estimate: 1, epic: E.ret.id, summary: 'Picked the reranker that gives the best quality for the latency.', ticket: 'ENG-2201' }),
      f('harness', s1, { a: 0, b: 1, title: 'Retrieval eval harness', type: 'eval', priority: 'P1', status: 'done', owner: 'claude', done_at: d(1), estimate: 2, epic: E.evl.id, summary: 'A repeatable test so we can prove v2 is better before it ships.', branch: 'feat/retrieval-evals', pr: '#476', metric: 'golden set ≥ 300 queries', metricNow: '312' }),
      f('v2', s1, { a: 1, b: 8, baseEnd: d(4), title: 'Retrieval v2 behind a flag', type: 'feature', priority: 'P0', status: 'doing', progress: 55, estimate: 3, confidence: 'med', epic: E.ret.id, summary: 'Better search answers for customers, rolled out safely behind a flag.', branch: 'feat/retrieval-v2', pr: '#482', ticket: 'ENG-2190', metric: 'recall@10 ≥ 0.85', metricNow: '0.81', slipReason: 'Reranker adds more latency than the spike measured; batching it.', criteria: [c('Behind the retrieval_v2 flag', true), c('Eval harness passes on the golden set'), c('Latency dashboard and alert')] }),
      f('cache', s1, { a: 1, b: 3, title: 'Cache query embeddings', type: 'infra', priority: 'P1', status: 'review', owner: 'claude', progress: 90, estimate: 2, epic: E.ret.id, summary: 'Repeat searches skip the embedding call: faster and cheaper.', branch: 'perf/embedding-cache', pr: '#479', metric: 'p95 < 400ms', metricNow: '430ms' }),
      f('dupe', s1, { a: 1, b: 2, title: 'Fix duplicate tool calls in agent loop', type: 'bug', priority: 'P0', status: 'doing', owner: 'claude', progress: 40, estimate: 1, epic: E.hlt.id, summary: 'The assistant stops repeating actions, which was double-sending emails.', branch: 'fix/agent-dup-calls', ticket: 'ENG-2214' }),
      f('sso', s1, { a: 4, b: 8, title: 'SSO for the admin console', type: 'feature', priority: 'P1', status: 'blocked', progress: 15, estimate: 2, confidence: 'low', carried: 1, epic: E.ent.id, summary: 'Enterprise admins sign in with their company account.', blocker: 'Need an IdP test tenant from IT', needsHelp: true, ticket: 'ENG-2150' }),
      f('oncall', s1, { a: 7, b: 8, title: 'On-call', type: 'ops', priority: 'P1', estimate: 1, summary: 'Primary on-call for the search service.' }),
      f('prompts', s1, { a: 7, b: 9, title: 'Move prompts to a versioned registry', type: 'debt', owner: 'claude', estimate: 2, epic: E.hlt.id, summary: 'Prompt changes get reviewed and can be rolled back like code.' }),
      f('rollout', s1, { a: 9, b: 11, title: 'Roll out v2 to 10% and watch it', type: 'experiment', priority: 'P0', estimate: 1, confidence: 'med', epic: E.ret.id, summary: 'First real users on the new search, with a quick rollback if quality drops.', metric: 'CSAT ≥ baseline', criteria: [c('Flag at 10%'), c('No error-rate regression for 48h')] }),
      // Sprint 15, next
      f('ramp', s2, { a: 14, b: 17, title: 'Ramp retrieval v2 to 100%', type: 'experiment', priority: 'P0', estimate: 2, epic: E.ret.id, summary: 'Everyone gets the new search.' }),
      f('dash', s2, { a: 15, b: 21, title: 'Eval dashboards', type: 'eval', priority: 'P1', owner: 'claude', estimate: 4, epic: E.evl.id, summary: 'The team can see model quality over time without asking me.' }),
      f('cleanup', s2, { a: 21, b: 24, title: 'Delete the v1 retrieval path', type: 'debt', priority: 'P2', owner: 'claude', estimate: 2, epic: E.hlt.id, summary: 'Less code to maintain once v2 is everywhere.' }),
      // Backlog
      f('hybrid', null, { title: 'Hybrid search (keywords + vectors)', type: 'feature', priority: 'P1', estimate: 3, epic: E.ret.id, summary: 'Exact product names and codes always match.' }),
      f('audit', null, { title: 'Audit log for admin actions', type: 'feature', priority: 'P2', estimate: 3, epic: E.ent.id, summary: 'Security teams can see who changed what.' }),
      f('redteam', null, { title: 'Prompt-injection red-team evals', type: 'eval', priority: 'P1', owner: 'claude', estimate: 2, epic: E.evl.id, summary: 'We catch jailbreaks before customers do.' }),
      f('flaky', null, { title: 'Fix flaky integration tests in CI', type: 'bug', priority: 'P2', owner: 'claude', estimate: 1, epic: E.hlt.id, summary: 'Fewer reruns, faster merges.' }),
      f('sdk', null, { title: 'Upgrade to the new model SDK', type: 'debt', priority: 'P3', owner: 'claude', estimate: 1, epic: E.hlt.id }),
    ];
    const byKey = (k) => features.find((x) => x.id === ids[k]);
    byKey('v2').deps = [ids.harness, ids.spike];
    byKey('rollout').deps = [ids.v2, ids.cache];
    byKey('ramp').deps = [ids.rollout];
    byKey('cleanup').deps = [ids.ramp];
    const r = (kind, text, done) => ({ id: ST.uid('r'), sprint: s0.id, kind, text, done: !!done });
    const at = (n, h) => { const x = ST.parse(d(n)); x.setHours(h); return x.toISOString(); };
    return {
      sprints: [s0, s1, s2],
      epics: Object.values(E),
      features,
      milestones: [
        { id: ST.uid('m'), title: 'Sprint 14 demo', date: d(11), kind: 'demo' },
        { id: ST.uid('m'), title: 'Code freeze', date: d(23), kind: 'freeze' },
        { id: ST.uid('m'), title: 'Release 3.2', date: d(25), kind: 'release' },
      ],
      retros: [
        r('well', 'The golden set caught two regressions before review'),
        r('well', 'Pairing with Claude on query rewriting went fast'),
        r('improve', 'The reranker spike underestimated latency'),
        r('improve', 'Wednesday meetings ate the whole day'),
        r('action', 'Every spike measures p95 latency, not just quality'),
        r('action', 'Block Wednesday mornings for focus', true),
      ],
      settings: { team: 'Search & AI platform', name: '', sprintDays: 14, meetingLoad: 15, reviewShare: 25, remind: true, notifiedOn: '' },
      activity: [
        { id: ST.uid('a'), at: at(-3, 17), by: 'you', text: 'Closed Sprint 13: 1 item carried over to Sprint 14' },
        { id: ST.uid('a'), at: at(0, 9), by: 'you', text: 'Committed the dates for Sprint 14 (9 items)' },
        { id: ST.uid('a'), at: at(1, 16), by: 'claude', text: '“Retrieval eval harness” is now done', item: ids.harness },
        { id: ST.uid('a'), at: new Date().toISOString(), by: 'claude', text: 'Set up an example plan: replace it with yours from ⋯ › Start empty, or ask me to plan from your repos' },
      ],
    };
  };
})();
