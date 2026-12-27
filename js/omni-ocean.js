// Pixel-art ocean behind the OMNI launcher wordmark and along the foot of the
// homepage OMNI section. On the launcher it attaches whenever the hero renders.
const CELL = 5; // on-screen size of one "pixel"
const root = document.getElementById('omni-root');
const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Back-to-front swells: resting height (fraction of the hero), size, speed and colour.
const LAYERS = [
  { rest: .66, amp: 2.2, length: 46, speed: .50, dark: '#12395a', light: '#1b5a82' },
  { rest: .72, amp: 2.8, length: 34, speed: -.72, dark: '#0f466b', light: '#1f749f' },
  { rest: .79, amp: 3.2, length: 56, speed: .95, dark: '#0d5075', light: '#2a93bd' },
  { rest: .87, amp: 2.6, length: 30, speed: -1.25, dark: '#0a3d60', light: '#38b4d9' },
  { rest: .94, amp: 2.0, length: 40, speed: 1.6, dark: '#072a46', light: '#4fd2f0' },
];
// Light mode draws the same sea in greys.
const GREYS = [
  ['#8a8a8a', '#b4b4b4'], ['#767676', '#a4a4a4'], ['#626262', '#949494'], ['#4e4e4e', '#848484'], ['#383838', '#747474'],
];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function attach(hero, touch = hero) {
  const canvas = document.createElement('canvas');
  canvas.className = 'omni-ocean';
  canvas.setAttribute('aria-hidden', 'true');
  hero.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let cols = 0; let rows = 0; let pointer = null; let visible = true; let last = 0;
  const stars = [];
  const resize = () => {
    cols = Math.max(1, Math.ceil(hero.clientWidth / CELL));
    rows = Math.max(1, Math.ceil(hero.clientHeight / CELL));
    canvas.width = cols; canvas.height = rows;
    stars.length = 0;
    for (let i = 0; i < cols / 3; i += 1) {
      stars.push([(i * 73 + 11) % cols, (i * 37 + (i % 5) * 3) % Math.max(1, Math.floor(rows * .55)), i * 1.7]);
    }
  };
  const dot = (x, y, colour, alpha = 1) => {
    ctx.globalAlpha = alpha; ctx.fillStyle = colour; ctx.fillRect(x, y, 1, 1);
  };

  const draw = (time) => {
    const t = time / 1000;
    const mono = document.documentElement.dataset.theme === 'light';
    const ink = (colour, grey) => (mono ? grey : colour);
    ctx.clearRect(0, 0, cols, rows);
    for (const [x, y, phase] of stars) {
      const shine = Math.sin(t * 1.6 + phase);
      if (shine > .1) dot(x, y, ink('#bff1ff', '#bbbbbb'), shine * .7);
      if (shine > .93) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) dot(x + dx, y + dy, ink('#7de4ff', '#cccccc'), .4);
    }
    LAYERS.forEach((layer, index) => {
      for (let x = 0; x < cols; x += 1) {
        const phase = (x / layer.length) * Math.PI * 2 + t * layer.speed * 1.6 + index * 1.9;
        let height = Math.sin(phase) * layer.amp + Math.sin(phase * 2.3 - t * .9) * layer.amp * .35;
        if (pointer) {
          // The sea swells toward the cursor and ripples away from it.
          const distance = Math.abs(x - pointer);
          if (distance < 28) height += Math.cos(distance * .42 - t * 7) * (1 - distance / 28) * 3.4;
        }
        const crest = Math.round(rows * layer.rest - height);
        const steep = Math.cos(phase);
        for (let y = Math.max(0, crest); y < rows; y += 1) {
          const depth = y - crest;
          const lit = depth === 0 || (depth < 7 && BAYER[(x & 3) + (y & 3) * 4] > depth * 2.4);
          dot(x, y, lit ? ink(layer.light, GREYS[index][1]) : ink(layer.dark, GREYS[index][0]));
        }
        // Foam breaks along the top of each swell, with spray above the nearest ones.
        if (height > layer.amp * .72) {
          dot(x, crest, ink('#e9fbff', '#e8e8e8'));
          if ((x + index) % 2 === 0) dot(x, crest + 1, ink('#aeeaff', '#c4c4c4'));
          const spray = Math.sin(x * 12.9898 + Math.floor(t * 6) * 4.1 + index);
          if (spray > .86) dot(x, crest - 2 - Math.floor((spray - .86) * 30), ink('#d8f7ff', '#aaaaaa'), .8);
        } else if (steep > .9 && x % 3 === 0) {
          dot(x, crest, ink('#aeeaff', '#c4c4c4'), .75);
        }
      }
      // Glints of the wordmark's light on the water.
      const middle = cols / 2;
      for (let n = 0; n < 9; n += 1) {
        const y = Math.round(rows * layer.rest) + 3 + (n % 4) * 2;
        const x = Math.round(middle + Math.sin(t * (1 + n * .13) + n * 2.4 + index) * (6 + n * 2.6));
        if (Math.sin(t * 3 + n + index * 2) > .2 && y < rows) { dot(x, y, ink('#9ff0ff', '#d0d0d0'), .7); dot(x + 1, y, ink('#9ff0ff', '#d0d0d0'), .45); }
      }
    });
    ctx.globalAlpha = 1;
  };

  const frame = (time) => {
    if (!canvas.isConnected) { observers.forEach((o) => o.disconnect()); return; }
    if (visible && !document.hidden && time - last > 50) { last = time; draw(time); }
    window.requestAnimationFrame(frame);
  };
  const resizer = new ResizeObserver(() => { resize(); draw(performance.now()); });
  const watcher = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
  const observers = [resizer, watcher];
  resize();
  resizer.observe(hero);
  watcher.observe(hero);
  touch.addEventListener('pointermove', (event) => { pointer = (event.clientX - hero.getBoundingClientRect().left) / CELL; });
  touch.addEventListener('pointerleave', () => { pointer = null; });
  window.addEventListener('overture:themechange', () => draw(still ? 2400 : performance.now()));
  if (still) draw(2400); else window.requestAnimationFrame(frame);
}

function mount() {
  const hero = root?.querySelector('.omni-wordmark-hero');
  if (hero && !hero.querySelector('.omni-ocean')) attach(hero);
}
if (root) {
  new MutationObserver(mount).observe(root, { childList: true, subtree: true });
  mount();
}

// Static hosts on ordinary pages; the pointer is read from the surrounding section.
for (const host of document.querySelectorAll('[data-ocean]')) attach(host, host.parentElement);

// Homepage shore: the foot of the ocean runs on downward, breaking into ripples
// and drips before the next section. Colours match the sea above in both themes.
function shore(host) {
  const canvas = host.appendChild(document.createElement('canvas'));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let cols = 0; let rows = 0; let visible = false; let last = 0;
  // Back to front. Dark mode steps down the ocean's blues; light mode uses the greys
  // the ocean shows on screen, paling toward the white page below.
  const GREY_BANDS = ['#8b8b8b', '#7f7f7f', '#757575', '#6e6e6e', '#696969'];

  const draw = (time) => {
    const t = time / 1000;
    const mono = document.documentElement.dataset.theme === 'light';
    const water = (index) => (mono ? GREY_BANDS[index] : LAYERS[index].light);
    ctx.clearRect(0, 0, cols, rows);
    // Palest water reaches furthest; each darker swell overlaps the one before.
    LAYERS.forEach((layer, index) => {
      const reach = rows * (.78 - index * .15);
      for (let x = 0; x < cols; x += 1) {
        const phase = (x / layer.length) * Math.PI * 2 + t * layer.speed * 1.6 + index * 1.9;
        const edge = Math.round(reach + Math.sin(phase) * layer.amp * .8 + Math.sin(phase * 2.3 - t * .9) * layer.amp * .3);
        for (let y = 0; y <= edge; y += 1) {
          const rim = edge - y;
          const threshold = BAYER[(x & 3) + (y & 3) * 4];
          if (rim < 3 && threshold > 4 + rim * 5) continue; // ragged, dithered lip
          ctx.fillStyle = rim < 5 && threshold > rim * 3 && !mono ? LAYERS[index].dark : water(index);
          ctx.fillRect(x, y, 1, 1);
        }
      }
    });
    // Drops that break away and fall.
    for (let n = 0; n < cols / 9; n += 1) {
      const x = (n * 53 + 7) % cols;
      const fall = (t * (.28 + (n % 5) * .06) + n * .37) % 1;
      const y = Math.round(rows * (.55 + fall * .45));
      ctx.globalAlpha = 1 - fall;
      ctx.fillStyle = water(2 + (n % 3));
      ctx.fillRect(x, y, 1, fall > .5 ? 1 : 2);
      ctx.globalAlpha = 1;
    }
  };

  const resize = () => {
    cols = Math.max(1, Math.ceil(host.clientWidth / CELL));
    rows = Math.max(1, Math.ceil(host.clientHeight / CELL));
    canvas.width = cols; canvas.height = rows;
    draw(still ? 2400 : performance.now());
  };
  const frame = (time) => {
    if (visible && !document.hidden && time - last > 50) { last = time; draw(time); }
    window.requestAnimationFrame(frame);
  };
  new ResizeObserver(resize).observe(host);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe(host);
  window.addEventListener('overture:themechange', () => draw(still ? 2400 : performance.now()));
  resize();
  if (!still) window.requestAnimationFrame(frame);
}
for (const host of document.querySelectorAll('[data-shore]')) shore(host);
