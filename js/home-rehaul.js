/* Homepage lockup animations: front-panel rearranging, the Experiments bench
   and the Community globe. Each loop only runs while it is on screen. */
(() => {
  'use strict';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    drawStaticBench();
    commons(true);
    return;
  }

  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

  // Resolves once the element is visible in a foreground tab.
  function visibility(element) {
    let onScreen = !('IntersectionObserver' in window);
    const waiting = [];
    const flush = () => {
      if (onScreen && !document.hidden) waiting.splice(0).forEach((resolve) => resolve());
    };
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; flush(); }).observe(element);
    }
    document.addEventListener('visibilitychange', flush);
    const ready = () => (onScreen && !document.hidden
      ? Promise.resolve()
      : new Promise((resolve) => waiting.push(resolve)));
    ready.now = () => onScreen && !document.hidden;
    return ready;
  }

  frontPanel();
  commons();
  bench();

  /* ---------- OMNI front panel: a pointer drags controls, they snap ---------- */
  async function frontPanel() {
    const board = document.querySelector('[data-front-panel]');
    if (!board) return;
    const ready = visibility(board);
    const cursor = board.querySelector('.rig-cursor');
    const target = board.querySelector('.fp-target');
    const parts = new Map([...board.querySelectorAll('.fp-part')].map((el) => [el.dataset.id, {
      el, col: +el.dataset.col, row: +el.dataset.row, w: +el.dataset.w, h: +el.dataset.h,
    }]));

    const place = (part, col, row) => {
      part.col = col;
      part.row = row;
      part.el.style.setProperty('--col', col);
      part.el.style.setProperty('--row', row);
    };
    const point = (col, row, w, h) => {
      cursor.style.left = `${(col + w / 2) * 12.5}%`;
      cursor.style.top = `${(row + h / 2) * (100 / 7)}%`;
    };
    const isFree = (col, row, part) => [...parts.values()].every((other) => other === part
      || col >= other.col + other.w || col + part.w <= other.col
      || row >= other.row + other.h || row + part.h <= other.row);
    const freeSpot = (part) => {
      const spots = [];
      for (let row = 0; row + part.h <= 7; row += 1) {
        for (let col = 0; col + part.w <= 8; col += 1) {
          if ((col !== part.col || row !== part.row) && isFree(col, row, part)) spots.push([col, row]);
        }
      }
      return spots[Math.floor(Math.random() * spots.length)];
    };

    async function drag(id, other) {
      const part = parts.get(id);
      const partner = other && parts.get(other);
      const spot = partner ? [partner.col, partner.row] : freeSpot(part);
      if (!spot) return;
      point(part.col, part.row, part.w, part.h);
      await sleep(900);
      cursor.classList.add('is-down');
      part.el.classList.remove('is-snapped');
      part.el.classList.add('is-held');
      Object.assign(target.style, {
        left: `${spot[0] * 12.5}%`, top: `${spot[1] * (100 / 7)}%`,
        width: `${part.w * 12.5}%`, height: `${part.h * (100 / 7)}%`,
      });
      target.classList.add('is-on');
      await sleep(260);
      // Equal-sized controls trade places, so the panel never overlaps itself.
      if (partner) place(partner, part.col, part.row);
      place(part, spot[0], spot[1]);
      point(spot[0], spot[1], part.w, part.h);
      await sleep(880);
      cursor.classList.remove('is-down');
      part.el.classList.remove('is-held');
      part.el.classList.add('is-snapped');
      target.classList.remove('is-on');
      await sleep(340);
    }

    const script = [['k1', 'dial'], ['sq'], ['fv1', 'fv2'], ['bars', 'lcd'], ['pill'], ['rk', 'leds'],
      ['rd'], ['oled', 'pads'], ['k2'], ['whl', 'tg'], ['fh'], ['k3', 'sq']];
    for (let i = 0; ; i = (i + 1) % script.length) {
      await ready();
      await drag(...script[i]);
    }
  }

  /* ---------- Community: a turning globe of players passing sounds around ---------- */
  function commons(still = false) {
    const canvas = document.querySelector('[data-commons]');
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const ready = still ? null : visibility(canvas);
    const TAU = Math.PI * 2;
    // Evenly spread surface dots (Fibonacci sphere), plus a handful of "players".
    const sphere = (count) => Array.from({ length: count }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / count;
      const r = Math.sqrt(1 - y * y);
      const a = i * Math.PI * (3 - Math.sqrt(5));
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    });
    const dots = sphere(520);
    const players = sphere(22);
    const tones = ['--hx-violet', '--hx-cyan', '--hx-green', '--hx-amber'];
    let palette = [];
    const readPalette = () => {
      const style = getComputedStyle(document.documentElement);
      palette = tones.map((name) => style.getPropertyValue(name).trim() || '#c493ff');
    };
    let width = 0; let height = 0;
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    const project = (p, spin, lift = 1) => {
      const x = p[0] * Math.cos(spin) + p[2] * Math.sin(spin);
      const z = p[2] * Math.cos(spin) - p[0] * Math.sin(spin);
      const tilt = 0.38;
      const y = p[1] * Math.cos(tilt) - z * Math.sin(tilt);
      const depth = z * Math.cos(tilt) + p[1] * Math.sin(tilt);
      const radius = Math.min(width, height) * 0.4;
      return [width / 2 + x * radius * lift, height / 2 + y * radius * lift, depth];
    };
    const between = (a, b, t) => {
      const v = [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t);
      const length = Math.hypot(...v) || 1;
      return v.map((n) => n / length);
    };
    const disc = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); };

    const arcs = [];
    let turn = 0;
    const launch = (start) => {
      const spin = start / 5200;
      const facing = players.map((p, i) => [i, project(p, spin)[2]]).filter((p) => p[1] > 0.05).map((p) => p[0]);
      if (facing.length < 2) return;
      const from = facing[(turn * 7) % facing.length];
      let to = facing[(turn * 3 + 2) % facing.length];
      if (to === from) to = facing[(facing.indexOf(from) + 1) % facing.length];
      arcs.push({ from: players[from], to: players[to], start, tone: turn % tones.length });
      turn += 1;
    };

    const draw = (now) => {
      const spin = now / 5200;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = palette[0];
      for (const dot of dots) {
        const [x, y, z] = project(dot, spin);
        ctx.globalAlpha = z > 0 ? 0.22 + z * 0.55 : 0.07;
        disc(x, y, z > 0 ? 1.1 + z * 0.8 : 0.9);
      }
      for (let i = arcs.length - 1; i >= 0; i -= 1) {
        const arc = arcs[i];
        const t = (now - arc.start) / 2600;
        if (t > 1) { arcs.splice(i, 1); continue; }
        const head = Math.min(t / 0.65, 1);
        const tail = Math.max((t - 0.3) / 0.65, 0);
        ctx.strokeStyle = ctx.fillStyle = palette[arc.tone];
        ctx.lineWidth = 2.4; ctx.lineCap = 'round';
        let last = null;
        for (let step = 0; step <= 30; step += 1) {
          const k = tail + (head - tail) * (step / 30);
          const point = project(between(arc.from, arc.to, k), spin, 1 + Math.sin(k * Math.PI) * 0.24);
          if (last) {
            ctx.globalAlpha = (0.2 + 0.8 * (step / 30)) * (point[2] > -0.1 ? 1 : 0.2);
            ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(point[0], point[1]); ctx.stroke();
          }
          last = point;
        }
        if (head < 1) { ctx.globalAlpha = 1; disc(last[0], last[1], 3.6); }
        if (t > 0.65) {
          const [x, y, z] = project(arc.to, spin);
          const wave = (t - 0.65) / 0.35;
          ctx.globalAlpha = (1 - wave) * (z > 0 ? 1 : 0.2);
          ctx.beginPath(); ctx.arc(x, y, 5 + wave * 22, 0, TAU); ctx.stroke();
        }
      }
      players.forEach((player, i) => {
        const [x, y, z] = project(player, spin);
        if (z <= 0) return;
        ctx.fillStyle = palette[i % tones.length];
        ctx.globalAlpha = z * 0.22; disc(x, y, 9 + Math.sin(now / 420 + i) * 2);
        ctx.globalAlpha = 0.35 + z * 0.65; disc(x, y, 2.6 + z * 2);
      });
      ctx.globalAlpha = 1;
    };

    readPalette();
    resize();
    new MutationObserver(() => { readPalette(); if (still) draw(1800); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('resize', () => { resize(); if (still) draw(1800); });
    if (still) {
      launch(900); launch(500);
      draw(1800);
      return;
    }
    let next = 0;
    const frame = async () => {
      await ready();
      const now = performance.now();
      if (width !== canvas.clientWidth || height !== canvas.clientHeight) resize();
      if (now > next) { launch(now); next = now + 520; }
      draw(now);
      window.requestAnimationFrame(frame);
    };
    frame();
  }

  /* ---------- Experiments: a pointer plays a small synth bench ---------- */
  async function bench() {
    const model = createBench();
    if (!model) return;
    const { rig, state, set, press, draw } = model;
    const ready = visibility(rig);
    const mouse = rig.querySelector('.xp-mouse');
    const pointer = { x: 320, y: 300 };
    const movePointer = () => mouse.setAttribute('transform', `translate(${pointer.x.toFixed(1)} ${pointer.y.toFixed(1)})`);

    const frame = (time) => {
      if (ready.now()) draw(time);
      window.requestAnimationFrame(frame);
    };
    movePointer();
    window.requestAnimationFrame(frame);

    const tween = (duration, step) => new Promise((resolve) => {
      const start = performance.now();
      const tick = (time) => {
        const t = Math.min(1, Math.max(0, (time - start) / duration));
        step(t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);
        if (t < 1) window.requestAnimationFrame(tick);
        else resolve();
      };
      window.requestAnimationFrame(tick);
    });
    const travel = (x, y) => {
      const from = { ...pointer };
      return tween(620, (k) => {
        pointer.x = from.x + (x - from.x) * k;
        pointer.y = from.y + (y - from.y) * k;
        movePointer();
      });
    };

    async function turn(id, value) {
      const el = rig.querySelector(`[data-ctl="${id}"]`);
      const x = +el.dataset.x;
      const y = +el.dataset.y;
      const slider = el.classList.contains('xp-slider');
      const height = (v) => (slider ? y + (1 - v) * 120 : y + 18 - v * 30);
      const from = state[id];
      await travel(x, height(from));
      await sleep(150);
      await tween(1250, (k) => {
        const v = from + (value - from) * k;
        set(id, v);
        pointer.y = height(v);
        movePointer();
      });
      await sleep(250);
    }
    async function click(id) {
      const el = rig.querySelector(`[data-ctl="${id}"]`);
      await travel(+el.dataset.x, +el.dataset.y + 4);
      el.classList.add('is-pressed');
      press(id);
      await sleep(220);
      el.classList.remove('is-pressed');
      await sleep(700);
    }

    const script = [
      () => turn('cutoff', 0.12), () => turn('res', 0.85), () => turn('cutoff', 0.8),
      () => turn('attack', 0.9), () => turn('sustain', 0.25), () => click('square'),
      () => turn('release', 0.95), () => turn('res', 0.2), () => turn('attack', 0.1),
      () => turn('decay', 0.85), () => click('sine'), () => turn('sustain', 0.75),
      () => click('saw'), () => turn('cutoff', 0.55), () => turn('decay', 0.45), () => turn('release', 0.4),
    ];
    for (let i = 0; ; i = (i + 1) % script.length) {
      await ready();
      await script[i]();
    }
  }

  function drawStaticBench() {
    createBench()?.draw(0);
  }

  // Controls and the maths that drives the three displays: the oscillator wave
  // (after filtering), the low-pass response and the ADSR envelope.
  function createBench() {
    const rig = document.querySelector('[data-experiment-rig]');
    if (!rig) return null;
    const state = { wave: 'saw' };
    rig.querySelectorAll('.xp-slider, .xp-dial').forEach((el) => { state[el.dataset.ctl] = +el.dataset.value; });
    const plot = (name) => rig.querySelector(`[data-plot="${name}"]`);
    const path = (points) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

    // Two-pole low-pass at ratio r = frequency / cutoff.
    const response = (r) => {
      const q = 0.6 + state.res * 6;
      const re = 1 - r * r;
      const im = r / q;
      return { gain: 1 / Math.hypot(re, im), phase: -Math.atan2(im, re) };
    };
    const cutoff = () => 2 ** (state.cutoff * 5); // in multiples of the note frequency

    const harmonic = (n) => {
      if (state.wave === 'sine') return n === 1 ? 1 : 0;
      if (state.wave === 'square') return n % 2 ? 1.1 / n : 0;
      return (n % 2 ? 0.7 : -0.7) * (1.25 / n);
    };

    const envelope = () => {
      const a = 6 + state.attack * 36;
      const d = 6 + state.decay * 36;
      const r = 6 + state.release * 46;
      const top = 58;
      const base = 224;
      const level = base - state.sustain * (base - top);
      const x0 = 434;
      return [[x0, base], [x0 + a, top], [x0 + a + d, level], [x0 + a + d + 30, level], [x0 + a + d + 30 + r, base]];
    };

    let env = envelope();
    function redrawStatic() {
      const fc = cutoff();
      const curve = [];
      for (let i = 0; i <= 80; i += 1) {
        const f = 0.5 * (128 ** (i / 80));
        const db = 20 * Math.log10(response(f / fc).gain);
        curve.push([238 + (i / 80) * 164, Math.min(232, Math.max(44, 112 - db * 3.2))]);
      }
      plot('filter').setAttribute('d', path(curve));
      plot('filter-fill').setAttribute('d', `${path(curve)}L402 238L238 238Z`);
      env = envelope();
      plot('env').setAttribute('d', path(env));
    }
    function drawWave(time) {
      const fc = cutoff();
      const terms = [];
      for (let n = 1; n <= 24; n += 1) {
        const amp = harmonic(n);
        if (!amp) continue;
        const { gain, phase } = response(n / fc);
        terms.push([n, amp * gain, phase]);
      }
      const offset = time * 0.0025;
      const points = [];
      for (let i = 0; i <= 120; i += 1) {
        const theta = (i / 120) * Math.PI * 4 + offset;
        const y = terms.reduce((sum, [n, amp, phase]) => sum + amp * Math.sin(n * theta + phase), 0);
        points.push([40 + (i / 120) * 166, 140 - Math.max(-1.45, Math.min(1.45, y)) * 62]);
      }
      plot('wave').setAttribute('d', path(points));
    }
    function drawHead(time) {
      const span = env[env.length - 1][0] - env[0][0];
      const x = env[0][0] + ((time * 0.05) % span);
      let i = 1;
      while (i < env.length - 1 && env[i][0] < x) i += 1;
      const [x1, y1] = env[i - 1];
      const [x2, y2] = env[i];
      plot('head').setAttribute('cx', x.toFixed(1));
      plot('head').setAttribute('cy', (y1 + ((y2 - y1) * (x - x1)) / (x2 - x1 || 1)).toFixed(1));
    }

    function set(id, value) {
      state[id] = value;
      const el = rig.querySelector(`[data-ctl="${id}"]`);
      if (el.classList.contains('xp-slider')) {
        el.querySelector('.xp-thumb').setAttribute('y', (+el.dataset.y + (1 - value) * 120 - 8).toFixed(1));
      } else {
        el.querySelector('.xp-pointer').setAttribute('transform', `rotate(${(-135 + 270 * value).toFixed(1)})`);
      }
      redrawStatic();
    }
    function press(id) {
      state.wave = id;
      rig.querySelectorAll('.xp-button').forEach((el) => el.classList.toggle('is-on', el.dataset.ctl === id));
    }

    redrawStatic();
    return { rig, state, set, press, draw: (time) => { drawWave(time); drawHead(time); } };
  }
})();
