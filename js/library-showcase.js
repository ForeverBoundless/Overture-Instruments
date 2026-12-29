/*
 * Featured-instrument showcase in the Library hero. Panel images live in
 * /ui/Photos/showcase/<instrument id>.webp.
 */
import { INSTRUMENTS } from './data/instruments.js';

const FEATURED = [
  { id: 'prophet-10', image: 'prophet10', title: 'Sequential Prophet-10', specs: '10 voices · Poly-Mod · 400 programs' },
  { id: 'nord-c2d', image: 'nord-c2d', title: 'Nord C2D', specs: 'Dual manual · Drawbars · 4 organ models' },
  { id: 'roland-juno-106', image: 'roland-juno-106', title: 'Roland Juno-106', specs: '6 voices · DCOs · Stereo chorus' },
  { id: 'korg-ms-20', image: 'korg-ms-20', title: 'Korg MS-20', specs: 'Semi-modular · Dual filters · Patch panel' },
  { id: 'little-phatty', image: 'little-phatty', title: 'Moog Little Phatty', specs: 'Monophonic · Ladder filter · 100 presets' },
];

const INTERVAL_MS = 6000;

export function mountShowcase(root) {
  const items = FEATURED.map((item) => ({ ...item, route: INSTRUMENTS.find((entry) => entry.id === item.id).route }));

  root.innerHTML = `<div class="showcase__viewport"><div class="showcase__stage">${items.map((item, i) => `<a class="showcase__slide" href="${item.route}" tabindex="-1" aria-hidden="true"><img src="/ui/Photos/showcase/${item.image}.webp" alt="" decoding="async"${i ? ' loading="lazy"' : ''}></a>`).join('')}</div>
      <button type="button" class="showcase__arrow showcase__arrow--prev" aria-label="Previous instrument"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <button type="button" class="showcase__arrow showcase__arrow--next" aria-label="Next instrument"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
    </div>
    <div class="showcase__caption">
      <div><p class="showcase__eyebrow">Now featuring</p><p class="showcase__title"></p><p class="showcase__specs"></p></div>
      <a class="showcase__play">Play it <span aria-hidden="true">→</span></a>
    </div>
    <div class="showcase__dots">${items.map((item) => `<button type="button" aria-label="Show ${item.title}"></button>`).join('')}</div>`;

  const slides = [...root.querySelectorAll('.showcase__slide')];
  const dots = [...root.querySelectorAll('.showcase__dots button')];
  const title = root.querySelector('.showcase__title');
  const specs = root.querySelector('.showcase__specs');
  const play = root.querySelector('.showcase__play');
  let current = 0;
  let timer = 0;
  let hovered = false;
  let focused = false;

  function show(index) {
    current = index;
    const item = items[index];
    slides.forEach((slide, i) => slide.classList.toggle('is-active', i === index));
    dots.forEach((dot, i) => dot.setAttribute('aria-current', String(i === index)));
    title.textContent = item.title;
    specs.textContent = item.specs;
    play.href = item.route;
    play.setAttribute('aria-label', `Play ${item.title}`);
  }

  // Auto-rotation stops while someone is reading or using the showcase, and
  // never starts for visitors who prefer reduced motion.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function schedule() {
    clearInterval(timer);
    if (hovered || focused || reducedMotion.matches) return;
    timer = setInterval(() => { if (!document.hidden) show((current + 1) % items.length); }, INTERVAL_MS);
  }

  root.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') { hovered = true; schedule(); } });
  root.addEventListener('pointerleave', () => { hovered = false; schedule(); });
  root.addEventListener('focusin', (event) => { focused = event.target.matches(':focus-visible'); schedule(); });
  root.addEventListener('focusout', () => { focused = false; schedule(); });
  reducedMotion.addEventListener('change', schedule);
  dots.forEach((dot, i) => dot.addEventListener('click', () => { show(i); schedule(); }));

  const step = (delta) => { show((current + delta + items.length) % items.length); schedule(); };
  root.querySelector('.showcase__arrow--prev').addEventListener('click', () => step(-1));
  root.querySelector('.showcase__arrow--next').addEventListener('click', () => step(1));

  show(0);
  schedule();
}
