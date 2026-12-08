// Pixel crab for the Office mockups. Drawn from assets/icon.png's shape.
// Usage in markup:  <i class="crab" data-kind="classic" data-px="3"></i>
//   data-kind: classic | fiddler | coconut | porcelain | spider | slate | rose
//   data-px:   pixel size (default 3)
//   data-flip: present to face left
//   data-busy: present to bob gently (respects reduced motion)
// Or from JS: crabSvg({ kind, px, flip }) -> svg string.
/* global document, window */
(function () {
  const MAP = [
    '....SSSS.......kw.kw.',
    '...SsllsS.......b..b.',
    '..SsllllsS......b..b.',
    '.SslSSSlssS..BBBBB...',
    '.SslsSSslsSBBBBBBBB..',
    'SslsSllSlsSBBBBBBbpp.',
    'SslsSlSSlsSBBBBBbppp.',
    'SslsSSslssSBBBBBbppb.',
    'SsllsssslsSBBBBBbbb..',
    '.SslllllsSbbbbbbb....',
    '..SSssssSS.b.b..b....',
    '....SSSS...b...b.....',
  ];
  const W = Math.max(...MAP.map(r => r.length));
  const KINDS = {
    classic:   { S: '#1e5f58', s: '#3fb9a4', l: '#a8ecd9', B: '#ff7a5c', b: '#c9452c', p: '#ffa58a' },
    fiddler:   { S: '#1e5f58', s: '#3fb9a4', l: '#a8ecd9', B: '#f0a52c', b: '#b8731a', p: '#ffd27a' },
    coconut:   { S: '#3f3a78', s: '#7f76c9', l: '#c4bdf2', B: '#4f7fe0', b: '#2f52a8', p: '#8fb0ff' },
    porcelain: { S: '#8a4f6b', s: '#e59bbd', l: '#f9d3e4', B: '#eadfcb', b: '#a89a82', p: '#fff6e6' },
    spider:    { S: '#6b5428', s: '#b8975a', l: '#e2cc94', B: '#9a5a3a', b: '#663822', p: '#c98a66' },
    slate:     { S: '#2e3c46', s: '#6e8796', l: '#b9cbd6', B: '#7fd6c2', b: '#3f9c88', p: '#c4f2e6' },
    rose:      { S: '#7a2f3a', s: '#d0606f', l: '#f5b0b8', B: '#ffc15e', b: '#c48a2a', p: '#ffe2a6' },
  };
  const FIXED = { k: '#0c1719', w: '#fff3df' };

  function crabSvg({ kind = 'classic', px = 3, flip = false } = {}) {
    const pal = Object.assign({}, KINDS[kind] || KINDS.classic, FIXED);
    let rects = '';
    MAP.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const c = pal[row[x]];
        if (c) rects += `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${c}"/>`;
      }
    });
    const t = flip ? ` transform="translate(${W} 0) scale(-1 1)"` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${MAP.length}" width="${W * px}" height="${MAP.length * px}" shape-rendering="crispEdges" aria-hidden="true"><g${t}>${rects}</g></svg>`;
  }

  function paint(root) {
    (root || document).querySelectorAll('i.crab:not([data-done])').forEach(el => {
      el.innerHTML = crabSvg({ kind: el.dataset.kind, px: Number(el.dataset.px) || 3, flip: 'flip' in el.dataset });
      el.dataset.done = '';
    });
  }

  window.crabSvg = crabSvg;
  window.CRAB_KINDS = Object.keys(KINDS);
  window.paintCrabs = paint;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => paint());
  else paint();
})();
