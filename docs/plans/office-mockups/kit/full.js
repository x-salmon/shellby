// Full-screen mockups: a small switcher in the corner (A, B, C … for each
// .screen), keys to move between them, and a way to hide the notes.
//   ← / → or PageUp / PageDown   previous / next variant
//   a letter key                 jump to that variant
//   N                            hide or show the note in the corner
//   F                            browser full screen (F11 works too)
/* global document, location, history, matchMedia, IntersectionObserver, addEventListener */
(function () {
  'use strict';
  const screens = [...document.querySelectorAll('.screen')];
  if (!screens.length) return;

  const bar = document.createElement('nav');
  bar.className = 'picker';
  bar.setAttribute('aria-label', 'Variants');

  const back = document.createElement('a');
  back.href = 'index.html';
  back.textContent = 'All screens';
  bar.append(back);
  bar.append(Object.assign(document.createElement('span'), { className: 'sep' }));

  const links = screens.map((s, i) => {
    const letter = s.dataset.letter || String.fromCharCode(65 + i);
    if (!s.id) s.id = 'v-' + letter.toLowerCase();
    const a = document.createElement('a');
    a.href = '#' + s.id;
    a.textContent = letter;
    a.title = s.dataset.name || letter;
    bar.append(a);
    return a;
  });

  bar.append(Object.assign(document.createElement('span'), { className: 'sep' }));
  const notes = document.createElement('button');
  notes.type = 'button';
  notes.textContent = 'Notes';
  notes.title = 'Hide or show the note about each variant (N)';
  notes.addEventListener('click', () => document.documentElement.classList.toggle('hide-notes'));
  bar.append(notes);
  document.body.append(bar);

  let current = 0;
  const mark = i => {
    current = i;
    links.forEach((a, j) => a.setAttribute('aria-current', String(j === i)));
  };
  const go = i => {
    const n = Math.max(0, Math.min(screens.length - 1, i));
    screens[n].scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    history.replaceState(null, '', '#' + screens[n].id);
    mark(n);
  };

  const io = new IntersectionObserver(entries => {
    entries.forEach(e => { if (e.isIntersecting) mark(screens.indexOf(e.target)); });
  }, { threshold: 0.6 });
  screens.forEach(s => io.observe(s));

  addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(current + 1); return; }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(current - 1); return; }
    if (e.key === 'n' || e.key === 'N') { document.documentElement.classList.toggle('hide-notes'); return; }
    if (e.key === 'f' || e.key === 'F') {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.();
      return;
    }
    const i = screens.findIndex(s => (s.dataset.letter || '').toLowerCase() === e.key.toLowerCase());
    if (i >= 0) go(i);
  });

  const solo = (new URLSearchParams(location.search).get('v') || '').toLowerCase();
  const soloScreen = solo && screens.find(s => (s.dataset.letter || '').toLowerCase() === solo);
  if (soloScreen) {
    document.documentElement.classList.add('solo');
    soloScreen.classList.add('solo-on');
    bar.hidden = true;
    return;
  }

  const start = screens.findIndex(s => '#' + s.id === location.hash);
  mark(start >= 0 ? start : 0);
})();
