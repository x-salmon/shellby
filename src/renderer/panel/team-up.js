/* Shellby panel — Team up (src/main/taskboard/team-up.js).
 *
 * The chip under the box, for the next message only: Claude splits its work
 * into parts for helper conversations on the task board, shows them on a
 * question card, and starts them once you agree. Main adds Claude's note to
 * the message unseen (ipc/tabs.js task:send); tab-send.js passes the flag and
 * calls teamUpUsed once the message has gone, which turns the chip off.
 *
 * Only where it can work: a Claude Code conversation (not another agent's CLI
 * or a local model), with the task board and "Tell Claude it's running in
 * Shellby" on. */
'use strict';
(function () {
  const { state, $ } = SB;

  /** Can this conversation team up at all? */
  const canTeam = tab => !!tab
    && (tab.harness || 'claude') === 'claude'
    && !tab.local
    && state.settings?.taskBoard !== false
    && state.settings?.selfAware !== false
    && !state.settings?.crabOnly;

  SB.renderTeamChip = tab => {
    const can = canTeam(tab);
    if (!can && tab) tab.teamUp = false;
    const on = can && !!tab?.teamUp;
    $('teamChip').hidden = !can;
    $('teamChip').classList.toggle('on', on);
    $('teamChip').setAttribute('aria-pressed', String(on));
    $('teamNote').hidden = !on;
  };

  // The message has gone with it: the chip is for one message.
  SB.teamUpUsed = tab => {
    tab.teamUp = false;
    if (tab === SB.activeTab()) SB.renderTeamChip(tab);
  };

  $('teamChip').addEventListener('click', () => {
    const tab = SB.activeTab();
    if (!canTeam(tab)) return;
    tab.teamUp = !tab.teamUp;
    SB.renderTeamChip(tab);
    $('input').focus();
  });
})();
