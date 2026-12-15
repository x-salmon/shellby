// A fresh tab with a summary Shellby writes himself. When a conversation's
// context is well filled and what you're typing reads like a new topic, the
// panel offers to carry on in a new tab that starts with a summary of this one:
// where it worked (folder, branch, uncommitted files), the goal it started
// with, what you asked since, where Claude left off, the to-dos still open,
// the files it changed and its commits. Built here from the transcript alone, no model
// call, so it costs nothing and you can edit it before it goes. Unlike "Start
// fresh with a summary" (context.js), which has Claude write the handoff in
// the same tab, this one keeps the old conversation as it was.
//
// "New topic" is a cheap heuristic: few of the message's words appear in the
// last few turns, and none of the files it names were touched here.
// Pure functions: no Electron, no I/O — see test/freshtab.test.js.

const todos = require('../renderer/shared/todos');

// Past this the context is "well filled": worth a fresh tab for a new topic.
const HANDOFF_PCT = 60;
const HANDOFF_TOKENS = 60000; // what the chat itself added past its fixed setup (session contextBase)
const MIN_WORDS = 4;        // a message with fewer content words is a follow-up, not a topic
const OVERLAP_MAX = 0.2;    // this share of the message's words seen lately, or fewer, reads as new
const REPLY_WEIGHT = 0.5;   // a word seen only in Claude's replies, not in your asks, counts this much
const RECENT_TURNS = 4;     // the asks (and the replies after them) that count as "lately"
const REPLY_CHARS = 2000;   // of each reply
const MAX_ASKS = 8;         // the asks the summary quotes after the goal, newest last
const ASK_CHARS = 500;
const GOAL_CHARS = 1500;    // of the first ask: what the conversation set out to do
const LEFT_OFF_CHARS = 3000; // of Claude's last reply, kept from its end, where the conclusions are
const MAX_DIRTY = 20;       // uncommitted files named
const MAX_FILES = 20;
const MAX_COMMITS = 10;
const MAX_TODOS = 15;
const MAX_SUMMARY = 14000;  // characters: a summary is for carrying on, not for reading the whole thing again
const CHARS_PER_TOKEN = 4;

// Words that say nothing about the topic.
const STOP = new Set(('the a an and or but of to in on at for with from by as is are was were be been being it its this that these those i you we they he she '
  + 'them us me my your our their his her do does did done can could should would will shall may might must have has had having not no yes please just also '
  + 'then than so if when where what which who whom how why all any some more most much many few each every very really about into over under again further '
  + 'once here there up down out off own same too only now new let make use using used want need like get go see look take put add set change fix run try '
  + 'thing things way still back one two first last next sure ok okay thanks thank right good great fine '
  // How people talk, not what about: contractions (apostrophe dropped, see words) and fillers.
  + 'dont didnt doesnt isnt arent wasnt werent cant couldnt wont wouldnt shouldnt havent hasnt hadnt '
  + 'thats whats lets youre youll youve youd theyre theyll theyve theyd ill ive weve well yeah yep nope maybe '
  + 'cannot think feel even anyway anyways though actually literally basically kind lot lots stuff '
  + 'something anything everything nothing else properly '
  // Carrying the work out, whatever it was about.
  + 'git commit commits committed push pushed pushing pull merge main branch ship ahead finished done ready keep going continue').split(/\s+/));

const EXT = 'js|ts|tsx|jsx|mjs|cjs|json|md|css|scss|html|py|rs|go|java|kt|cs|rb|php|yml|yaml|toml|sh|ps1|sql|txt|xml|svg|png|c|h|cpp|hpp|vue|svelte';
// A path (something with a separator in it) or a file name with a familiar extension (routines.test.js too).
const FILE_RE = new RegExp(`(?:^|[\\s"'\`(\\[@])((?:[\\w.-]+[\\\\/])+[\\w.-]+|[\\w.-]+\\.(?:${EXT}))(?=$|[\\s"'\`)\\],:;!?]|\\.(?:\\s|$))`, 'g');
const PATH_CHARS = 200;     // of a path in the summary

const str = v => (typeof v === 'string' ? v : '');
const oneLine = (s, n) => {
  const t = str(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

// A contraction's apostrophe ("don’t", "they'll"), dropped so it reads as one stop word, not "don" and "t".
const CONTRACTION_RE = /(\p{L})['’](t|s|ll|re|ve|d|m)(?![\p{L}\p{N}_])/gu;

/** The content words of a text: lowercase, three letters or more, not a stop word, not a number. */
function words(text) {
  const out = new Set();
  for (const w of str(text).toLowerCase().replace(CONTRACTION_RE, '$1$2').split(/[^\p{L}\p{N}_]+/u)) {
    if (w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)) out.add(w);
  }
  return out;
}

/** The files a message names: paths and file names, as written. */
function filesIn(text) {
  const out = [];
  for (const m of str(text).slice(0, 10000).matchAll(FILE_RE)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

const norm = p => str(p).replace(/\\/g, '/').toLowerCase().replace(/^\.\//, '');
const base = p => norm(p).split('/').pop() || '';

/** Where the conversation Claude has now began: after the last fresh start or /clear. */
function sinceBoundary(items) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  const at = list.findLastIndex(i => i.kind === 'fresh' || i.kind === 'cleared');
  return list.slice(at + 1);
}

/** A tool item's file, if it has one: an edit's, a whole read's, or what describeTool named. */
const toolFile = i => str(i.editPath || i.readPath || i.file);

/**
 * What the conversation has been about lately, for looksNewTopic: the last few
 * asks with the replies after them, and every file touched since it began.
 * -> { asks: string[], replies: string[], files: string[] }
 */
function recentOf(items) {
  const list = sinceBoundary(items);
  const asks = [];
  const replies = [];
  const files = new Set();
  for (const i of list) {
    if (i.kind === 'user' && !i.routine && !i.workflow) {
      asks.push(str(i.text));
      replies.push('');
    } else if (i.kind === 'text' && !i.sub && replies.length) {
      replies[replies.length - 1] += `\n${str(i.text).slice(0, REPLY_CHARS)}`;
    } else if (i.kind === 'changes') {
      for (const f of i.files || []) if (f?.path) files.add(f.path);
    } else if (i.kind === 'tool' && toolFile(i)) {
      files.add(toolFile(i));
    }
  }
  return { asks: asks.slice(-RECENT_TURNS), replies: replies.slice(-RECENT_TURNS), files: [...files] };
}

const TITLE_CHARS = 60;

/** The new tab's name: what was asked, on one line, or where it came from when nothing was. */
function titleFor(ask, from) {
  const t = oneLine(ask, TITLE_CHARS);
  return t || `Fresh: ${oneLine(from, TITLE_CHARS - 7) || 'a conversation'}`;
}

/**
 * Does a message read like a new topic? -> { fresh, why, overlap, files }
 * why: 'short' (too few words to say), 'files' (it names a file this
 * conversation touched), 'same' (too many of its words came up lately) or 'new'.
 * @param {string} text
 * @param {{ asks?: string[], replies?: string[], files?: string[] }} recent
 */
function looksNewTopic(text, recent) {
  const mine = words(text);
  if (mine.size < MIN_WORDS) return { fresh: false, why: 'short', overlap: null, files: [] };
  const touched = (recent?.files || []).map(norm);
  const names = new Set(touched.map(p => p.split('/').pop()));
  const hit = filesIn(text).filter(f => touched.includes(norm(f)) || touched.some(t => t.endsWith(`/${norm(f)}`)) || names.has(base(f)));
  if (hit.length) return { fresh: false, why: 'files', overlap: null, files: hit };
  // Your own asks (and the files touched) say what the conversation is about; Claude's
  // replies use a wide vocabulary, so a word only they used counts for less.
  const asked = words([...(recent?.asks || []), ...touched.map(base)].join(' '));
  const replied = words((recent?.replies || []).join(' '));
  let shared = 0;
  for (const w of mine) shared += asked.has(w) ? 1 : replied.has(w) ? REPLY_WEIGHT : 0;
  const overlap = shared / mine.size;
  return { fresh: overlap <= OVERLAP_MAX, why: overlap <= OVERLAP_MAX ? 'new' : 'same', overlap: Math.round(overlap * 100) / 100, files: [] };
}

/** Is the conversation heavy enough to offer a fresh tab? Past HANDOFF_PCT of the window,
 *  or HANDOFF_TOKENS of its own (a 1M window is rarely 60% full, yet every turn re-reads it all). */
const isHeavy = ({ pct, grown }) => (Number.isFinite(pct) && pct >= HANDOFF_PCT) || (Number.isFinite(grown) && grown >= HANDOFF_TOKENS);

/** Offer a fresh tab? Only when heavy, and only for what reads as a new topic. */
const shouldOffer = ({ pct, grown, topic }) => isHeavy({ pct, grown }) && !!topic?.fresh;

const tokensOf = text => Math.ceil(str(text).length / CHARS_PER_TOKEN);

const head = (t, n) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
/** The end of a text, where a reply's conclusions are. */
const tail = (t, n) => (t.length > n ? `…${t.slice(t.length - n + 1).trimStart()}` : t);

/**
 * Where a conversation worked, as list lines: git { cwd, branch, commit,
 * files: [paths] } or null. The receiver may be in another copy, so the
 * uncommitted files are named: it can't see them.
 */
function whereLines(git) {
  if (!git || (!git.cwd && !git.commit)) return [];
  const rows = [];
  if (git.cwd) rows.push(`- Folder: ${oneLine(git.cwd, PATH_CHARS)}`);
  if (git.commit) rows.push(`- ${git.branch ? `Branch ${oneLine(git.branch, 120)}` : 'A detached HEAD'} at commit ${oneLine(git.commit, 40)}`);
  const dirty = Array.isArray(git.files) ? git.files.filter(p => str(p).trim()) : [];
  if (dirty.length) {
    rows.push(`- ${dirty.length} uncommitted ${dirty.length === 1 ? 'file' : 'files'}, only in that folder:`);
    for (const p of dirty.slice(0, MAX_DIRTY)) rows.push(`  - ${oneLine(p, PATH_CHARS)}`);
    if (dirty.length > MAX_DIRTY) rows.push(`  - and ${dirty.length - MAX_DIRTY} more`);
  } else if (git.commit) rows.push('- Nothing uncommitted.');
  return rows;
}

/**
 * What Shellby can vouch for from a transcript: the open to-dos, the files
 * changed with their lines and the commits, as markdown sections. hand_off
 * (wiring/chatlink.js) adds these under the brief Claude wrote.
 * -> { lines: string[], counts: { files, commits, todos } }
 * @param {any[]} items
 */
function facts(items) {
  const list = sinceBoundary(items);
  const files = new Map(); // path -> { added, removed }
  const commits = [];
  for (const i of list) {
    if (i.kind === 'changes') {
      for (const f of i.files || []) {
        if (!f?.path) continue;
        const cur = files.get(f.path) || { added: 0, removed: 0 };
        files.set(f.path, { added: cur.added + (Number(f.added) || 0), removed: cur.removed + (Number(f.removed) || 0) });
      }
    } else if (i.kind === 'tool' && i.commits) {
      const subject = oneLine(i.commitSubject, 120);
      if (subject && !commits.includes(subject)) commits.push(subject);
    }
  }
  const open = todos.fromItems(list).items.filter(t => t.status !== 'completed');
  const lines = [];
  const section = (title, rows) => { if (rows.length) lines.push('', `## ${title}`, ...rows); };
  section('Open to-dos', open.slice(0, MAX_TODOS).map(t => `- [${t.status === 'in_progress' ? '~' : ' '}] ${oneLine(t.subject, 160)}`));
  const changed = [...files.entries()].slice(-MAX_FILES);
  section(`Files changed${files.size > changed.length ? ` (${changed.length} of ${files.size})` : ''}`, changed.map(([p, c]) => `- ${oneLine(p, PATH_CHARS)} (+${c.added} −${c.removed})`));
  section('Commits', commits.slice(-MAX_COMMITS).map(c => `- ${c}`));
  return { lines, counts: { files: files.size, commits: commits.length, todos: open.length } };
}

/**
 * The summary, from the transcript: { text, tokens, counts: { asks, files,
 * commits, todos } }. Everything since the conversation Claude has now began:
 * where it worked, the goal it started with, what was asked since, Claude's
 * last reply (where its findings are), then the facts.
 * git: whereLines'. from: the tab it stays open in; its id only when the
 * receiver can read_chat it.
 * @param {any[]} items
 * @param {{ title?: string, git?: any, from?: { id?: string } | null }} [opts]
 */
function summarize(items, { title = '', git = null, from = null } = {}) {
  const asks = [];
  const replies = []; // Claude's own words after each ask; subagents' left out
  for (const i of sinceBoundary(items)) {
    if (i.kind === 'user' && !i.routine && !i.workflow && str(i.text).trim()) {
      asks.push(str(i.text).trim());
      replies.push('');
    } else if (i.kind === 'text' && !i.sub && replies.length && str(i.text).trim()) {
      const at = replies.length - 1;
      replies[at] = replies[at] ? `${replies[at]}\n\n${str(i.text).trim()}` : str(i.text).trim();
    }
  }
  const f = facts(items);
  const lines = [`# Handoff: ${oneLine(title, 120) || 'a conversation'}`, 'Written by Shellby from the transcript, not by Claude.'];
  if (from) lines.push(`The old conversation stays open in its own tab${from.id ? `: read_chat with id ${from.id} shows its messages when this leaves something out` : ''}.`);
  const section = (name, rows) => { if (rows.length) lines.push('', `## ${name}`, ...rows); };
  section('Where it worked', whereLines(git));
  if (asks.length) section('The goal (first ask)', [head(asks[0], GOAL_CHARS)]);
  const later = asks.slice(1);
  section(`Asked since${later.length > MAX_ASKS ? ` (the last ${MAX_ASKS} of ${later.length})` : ''}`, later.slice(-MAX_ASKS).map(a => `- ${oneLine(a, ASK_CHARS)}`));
  const last = replies.findLast(r => r);
  if (last) section('Where Claude left off (its last reply)', [tail(last, LEFT_OFF_CHARS)]);
  lines.push(...f.lines);
  if (!asks.length && !f.counts.files && !f.counts.commits && !f.counts.todos) lines.push('', 'Nothing was asked, changed or committed in it yet.');
  let text = lines.join('\n');
  if (text.length > MAX_SUMMARY) text = `${text.slice(0, MAX_SUMMARY - 1).trimEnd()}…`;
  return { text, tokens: tokensOf(text), counts: { asks: asks.length, ...f.counts } };
}

/**
 * Tokens a message to the new tab saves over one to this conversation: the
 * context Claude re-reads each turn, less the summary. Null without a reading.
 */
function saved(contextTokens, summaryTokens) {
  if (!Number.isFinite(contextTokens) || contextTokens <= 0) return null;
  return Math.max(0, Math.round(contextTokens - (Number.isFinite(summaryTokens) ? summaryTokens : 0)));
}

/** The new tab's first message: the summary (as edited), then what you were about to ask. */
function firstMessage(summary, ask) {
  const s = str(summary).trim();
  const a = str(ask).trim();
  return [
    'Shellby started this tab fresh to save context. His summary of the conversation so far (he wrote it from what he saw; Claude did not):',
    s || '(nothing to carry over)',
    a ? `---\n\n${a}` : 'Pick up from there, and wait for what is next.',
  ].join('\n\n');
}

module.exports = {
  words, filesIn, recentOf, looksNewTopic, shouldOffer, summarize, facts, whereLines, saved, firstMessage, titleFor, tokensOf,
  HANDOFF_PCT, HANDOFF_TOKENS, isHeavy, MIN_WORDS, OVERLAP_MAX, REPLY_WEIGHT, RECENT_TURNS, MAX_ASKS, ASK_CHARS, GOAL_CHARS, LEFT_OFF_CHARS, MAX_DIRTY, MAX_FILES, MAX_COMMITS, MAX_TODOS, MAX_SUMMARY, CHARS_PER_TOKEN, TITLE_CHARS,
};
