/* Shellby panel — the Sprint screen: the built-in "sprint" page
   (src/main/pages/builtin.js) full size, through the same host as Pages
   (pages-host.js), so its data, notifications and Ask Claude work the same. */
'use strict';
(function () {
  const { $, api } = SB;
  const ID = 'sprint';
  /** @type {any} */
  let host = null;

  async function render() {
    const r = await api.pages.list().catch(() => null);
    const off = r?.on === false;
    $('sprintOff').hidden = !off;
    $('sprintHost').hidden = off;
    if (off) return;
    if (!host) {
      host = SB.pageHost.create({ builtin: true });
      $('sprintHost').append(host.el);
    }
    await host.show(ID);
  }

  api.pages.onChanged(ev => {
    if (host && SB.state.view === 'sprint' && ev?.id === ID && ev.kind !== 'data') host.refresh();
  });

  SB.views.sprint = { render, refresh: render };
})();
