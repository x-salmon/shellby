// `npm run screenshots`, 0.106–0.107: Team up splitting a message into parts
// for helpers. Called from capture.js; every name and number here is fake.
// Sprint is shot by captureWide, from the example plan the page starts with.
const path = require('path');

const HOME = 'C:\\Users\\you';
const SETTLE_MS = 1400;

/** A conversation with Team up on: Claude has split the work and asks first. */
const TEAM_TAB = {
  id: 'demo-team', title: 'Add dark mode to the dashboard', cwd: `${HOME}\\code\\tidepool`, busy: true, pending: 1,
  items: [
    { kind: 'user', text: 'Add dark mode to the dashboard: a toggle in the header, the charts and the settings page.' },
    { kind: 'tool', id: 't1', name: 'Glob', label: 'Found', detail: 'src/dashboard/**/*.tsx' },
    { kind: 'tool_result', id: 't1', text: '38 files' },
    { kind: 'text', text: 'This splits cleanly into three parts that touch different files, so three helpers can do them at once, each in its own copy.' },
    {
      kind: 'permission', requestId: 'demo-team-1', toolName: 'AskUserQuestion',
      questions: [{
        header: 'Team up',
        question: 'Three parts, one helper each:\n1. Theme tokens and the header toggle (src/theme, Header.tsx)\n2. Chart colours that follow the theme (src/charts)\n3. The settings page and saving the choice (src/settings)\nThen I merge them here and run the tests.',
        multiSelect: false,
        options: [
          { label: 'Start them', description: 'Start three helpers now' },
          { label: 'Change the split', description: 'Say how you want it split' },
          { label: 'Do it here instead', description: 'One conversation, no helpers' },
        ],
      }],
    },
  ],
};

const wait = ms => new Promise(r => setTimeout(r, ms));

/**
 * @param {{ panel: any, send: Function, out: string, base: object, shot: Function, tabs: Array<{ id: string }> }} d
 */
async function capture107({ panel, send, out, base, shot, tabs }) {
  send(panel, 'demo', { ...base, tabs: [TEAM_TAB, ...tabs], active: TEAM_TAB.id });
  await wait(SETTLE_MS);
  // The chip lights up the way pressing it would (team-up.js in the panel).
  await panel.webContents.executeJavaScript(`{
    const t = SB.activeTab(); if (t) { t.teamUp = true; SB.renderTeamChip(t); }
    document.activeElement?.blur(); 1 }`);
  await wait(300);
  await shot(panel, path.join(out, 'screenshot-team-up.png'));
}

module.exports = { capture107 };
