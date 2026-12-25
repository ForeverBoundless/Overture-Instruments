import { INSTRUMENTS } from './data/instruments.js';

const normalizeSearchText = (value) => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const spec = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
const routes = {
  'little-phatty': '/html/little-phatty',
  'sub-37': '/html/sub37',
  'prophet-10': '/html/prophet10',
  'nord-c2d': '/html/nord-c2d',
};

function buildTile(instrument) {
  const tile = document.createElement('article');
  tile.className = 'catalog-entry';
  const href = instrument.route || routes[instrument.id];
  // Keep the original miniature for browsers that cannot decode the preview.
  const art = instrument.id === 'mellotron-m400'
      ? '<div class="m400-tile-art" aria-hidden="true"><span class="m400-tile-reel m400-tile-reel--one"></span><span class="m400-tile-reel m400-tile-reel--two"></span><i></i></div>'
      : instrument.id === 'oberheim-eight-voice'
        ? '<div class="eight-voice-tile-art" aria-hidden="true"><span><i></i></span><span><i></i></span><span><i></i></span><span><i></i></span><span><i></i></span><span><i></i></span><span><i></i></span><span><i></i></span></div>'
        : '';
  tile.innerHTML = `
    <button type="button" class="catalog-select" aria-expanded="false"
            aria-controls="details-${instrument.id}" aria-label="Select ${instrument.name}">
      <span class="panel-preview">
        <img src="/ui/Panels/${instrument.id}.webp" alt="" loading="lazy">
      </span>
      <span class="maker">${instrument.manufacturer}</span>
      <span class="model">${instrument.name}</span>
      <span class="edition">${instrument.model}</span>
    </button>
    <p id="details-${instrument.id}" hidden>${instrument.description}</p>
    <dl>
      ${spec('Voice', instrument.voiceMode)}
      ${spec('Presets', instrument.presets)}
      ${spec('Keybed', instrument.keys)}
    </dl>
    <div class="catalog-actions">
      <button type="button" class="details">Details</button>
      <a href="${href}" aria-label="Launch ${instrument.name}">Launch
        <svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg>
      </a>
    </div>`;
  const preview = tile.querySelector('.panel-preview');
  preview.querySelector('img').addEventListener('error', () => {
    preview.classList.add('instrument-tile--' + instrument.id);
    preview.innerHTML = `<span class="instrument-tile__visual">${art}<span class="instrument-tile__keys"></span></span>`;
  }, { once: true });

  const select = tile.querySelector('.catalog-select');
  const details = tile.querySelector('.details');
  const panel = tile.querySelector('p');
  details.setAttribute('aria-controls', panel.id);
  details.setAttribute('aria-expanded', 'false');
  const toggle = () => {
    panel.hidden = !panel.hidden;
    select.setAttribute('aria-expanded', String(!panel.hidden));
    details.setAttribute('aria-expanded', String(!panel.hidden));
    details.textContent = panel.hidden ? 'Details' : 'Hide details';
    tile.classList.toggle('is-selected', !panel.hidden);
  };
  tile.addEventListener('click', (event) => {
    if (!event.target.closest('a')) toggle();
  });
  return tile;
}

import './shared/supabase-config.js';
import './shared/account-shell.js?v=20261102-contributions-menu';

const page = document.getElementById('launcher-page');
page.innerHTML = `<header class="site-header" id="top">
  <a class="site-brand" href="/" aria-label="Overture Instruments home">
    <span class="site-brand__mark"><img src="/ui/Logos/OvertureLogo.png" alt="" width="24" height="24"></span>
    <span class="site-brand__wordmark">Overture Instruments</span>
  </a>
  <nav class="main-nav" id="main-nav" aria-label="Main navigation">
    <a href="/about">About</a>
    <a href="/library" aria-current="page">Library</a>
    <a href="/omni">OMNI</a>
    <a href="/community">Community</a>
    <a href="/experiments">Experiments</a>
  </nav>
  <a class="header-account" href="/account" aria-label="Log in to your Overture account"><span class="header-account__label">LOG IN</span></a>
  <button class="menu-toggle" type="button" aria-label="Open navigation" aria-expanded="false" aria-controls="main-nav"><span></span><span></span></button>
</header><section class="catalog-intro" aria-labelledby="launcher-title">
  <div class="catalog-text">
    <p class="catalog-lead">An expanding collection of MIDI-playable classics</p>

    <h1 id="launcher-title">
      Choose your instrument.
    </h1>

    <p class="catalog-description">
      <span>Explore OI's library of instrument emulators, built with obsessive realism and attention to every detail. Here you'll find plug-and-play versions of all your favourite sounds from legendary brands.</span><br>
      <b>The difference? These are free.</b>
    </p>
  </div>

  <div class="catalog-brands" aria-label="Emulated instrument brands">
    <div class="manufacturer">
      <img src="/ui/Logos/Moog_Music_logo.png" alt="Moog">
    </div>

    <div class="manufacturer">
      <img src="/ui/Logos/Roland_logo.png" alt="Roland">
    </div>

    <div class="manufacturer">
      <img src="/ui/Logos/Sequential_logo.png" alt="Sequential">
    </div>

    <div class="manufacturer">
      <img src="/ui/Logos/Yamaha_logo.png" alt="Yamaha">
    </div>

    <div class="manufacturer">
      <img src="/ui/Logos/Nord_logo.png" alt="Nord">
    </div>

    <div class="manufacturer">
      <img src="/ui/Logos/Korg_logo.png" alt="Korg">
    </div>
  </div>
</section><section class="catalog-search library-search--entering" role="search" aria-label="Search the instrument library">
  <div class="search-box">
    <label class="search-label" for="instrument-search">Search instruments</label>
    <svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
    <input id="instrument-search" type="search" autocomplete="off" spellcheck="false" placeholder="Search brands, instruments, voices, features..." aria-describedby="instrument-search-status">
    <button class="clear-search" type="button" aria-label="Clear search" hidden><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
  </div>
  <div class="search-meta">
    <span class="library-search__hint">Search by brand, model, voice, or feature</span>
    <span id="instrument-search-status" class="library-search__status" role="status" aria-live="polite"></span>
  </div>
</section><section class="catalog-grid" aria-label="Available instruments"></section>`;
{
  const nav = page.querySelector('#main-nav');
  const toggle = page.querySelector('.menu-toggle');
  if (nav && toggle) {
    toggle.addEventListener('click', () => {
      const opening = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(opening));
      toggle.setAttribute('aria-label', opening ? 'Close navigation' : 'Open navigation');
      nav.classList.toggle('is-open', opening);
    });
  }
}
const grid = page.querySelector('.catalog-grid');
const searchableInstruments = INSTRUMENTS.map((instrument) => {
  const tile = buildTile(instrument);
  grid.appendChild(tile);

  // Search the complete card metadata, not only its visible title. Include
  // field names so terms such as "brand", "voice", and "keybed" are useful too.
  const searchableValues = [
    instrument.id,
    instrument.name,
    instrument.model,
    'model subtitle',
    instrument.manufacturer,
    'brand',
    instrument.voiceMode,
    'voice voice mode',
    instrument.presets,
    'presets programs patches patterns',
    instrument.keys,
    'keys keybed',
    instrument.presetProvenance,
    instrument.description,
  ];
  const searchText = normalizeSearchText(searchableValues.join(' '));

  return {
    tile,
    searchText,
    compactText: searchText.replace(/\s+/g, ''),
  };
});

const searchInput = page.querySelector('#instrument-search');
const searchClear = page.querySelector('.clear-search');
const searchStatus = page.querySelector('#instrument-search-status');
const emptyState = document.createElement('div');
emptyState.className = 'library-search__empty';
emptyState.hidden = true;
emptyState.innerHTML = `<strong>No instruments found</strong><p>Try another brand, model, voice type, or feature.</p>`;
grid.prepend(emptyState);

function updateInstrumentSearch() {
  const rawQuery = searchInput.value.trim();
  const normalizedQuery = normalizeSearchText(rawQuery);
  const terms = normalizedQuery.split(' ').filter(Boolean);
  const compactQuery = normalizedQuery.replace(/\s+/g, '');
  let visibleCount = 0;

  searchableInstruments.forEach(({ tile, searchText, compactText }) => {
    const matches = !terms.length
      || terms.every((term) => searchText.includes(term))
      || Boolean(compactQuery && compactText.includes(compactQuery));

    tile.hidden = !matches;
    if (matches) visibleCount += 1;
  });

  emptyState.hidden = visibleCount !== 0;
  searchClear.hidden = !rawQuery;
  searchStatus.textContent = !normalizedQuery
    ? `${INSTRUMENTS.length} instruments available`
    : visibleCount
      ? `${visibleCount} of ${INSTRUMENTS.length} instruments`
      : `No matches for “${rawQuery}”`;
}

updateInstrumentSearch();
searchInput.addEventListener('input', updateInstrumentSearch);
searchClear.addEventListener('click', () => {
  searchInput.value = '';
  updateInstrumentSearch();
  searchInput.focus();
});

const comingSoon = document.createElement('aside');
comingSoon.className = 'catalog-future';
comingSoon.setAttribute('aria-label', 'More instruments coming soon');
comingSoon.innerHTML = `<div><strong>More is coming soon!</strong><span>New instruments are already in development.<br>Check out the GitHub to stay tuned!</span></div><a class="catalog-external" href="https://github.com/ForeverBoundless/Overture-Instruments" target="_blank" rel="noopener noreferrer" aria-label="Visit the Overture Instruments GitHub repository">↗</a>`;
grid.insertAdjacentElement('afterend', comingSoon);

const footerTemplate = document.getElementById('site-footer-template');
if (footerTemplate) {
  const footerContent = footerTemplate.content.cloneNode(true);
  const contactModal = footerContent.querySelector('#contact-modal');
  if (contactModal) contactModal.remove();

  page.append(footerContent);

  if (contactModal) {
    document.body.append(contactModal);
  }
}
