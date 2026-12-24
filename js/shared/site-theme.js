/* Persistent shared light/dark theme for Overture site pages and creative tools.
   Emulator HTML documents intentionally do not load this script. */
(() => {
  'use strict';
  const KEY = 'overture-theme';
  const ICON_SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2.2v2.1M12 19.7v2.1M4.98 4.98l1.48 1.48M17.54 17.54l1.48 1.48M2.2 12h2.1M19.7 12h2.1M4.98 19.02l1.48-1.48M17.54 6.46l1.48-1.48"></path></svg>';
  const ICON_MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 15.1A8.2 8.2 0 0 1 8.9 3.8 8.7 8.7 0 1 0 20.2 15.1Z"></path><path d="M16.6 3.2v3.2M15 4.8h3.2"></path></svg>';
  let toggle = null;
  let observer = null;

  const getTheme = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';

  // Icon-only in the OMNI app bar and floating placements; a labelled row in the
  // account dropdown on site pages.
  const renderToggle = () => {
    const theme = getTheme();
    const target = theme === 'light' ? 'dark' : 'light';
    const icon = theme === 'light' ? ICON_MOON : ICON_SUN;
    const inMenu = toggle.classList.contains('site-theme-toggle--menu');
    toggle.innerHTML = inMenu ? `${icon}<span>${target.toUpperCase()} MODE${target === 'light' ? ' (BETA)' : ''}</span>` : icon;
    toggle.setAttribute('aria-label', `Switch to ${target} mode`);
    toggle.title = `Switch to ${target} mode`;
    toggle.setAttribute('aria-pressed', String(theme === 'light'));
    toggle.dataset.mode = theme;
  };

  const setMenuStyle = (inMenu) => {
    if (toggle.classList.contains('site-theme-toggle--menu') === inMenu) return;
    toggle.classList.toggle('site-theme-toggle--menu', inMenu);
    renderToggle();
  };

  const setTheme = (theme, persist = false) => {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta && document.head) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    if (meta) meta.setAttribute('content', next === 'light' ? '#e8edf3' : '#0b0e13');
    if (persist) {
      try { localStorage.setItem(KEY, next); } catch (_err) { /* Keep this session usable if storage is blocked. */ }
    }
    if (toggle) renderToggle();
    window.dispatchEvent(new CustomEvent('overture:themechange', { detail: { theme: next } }));
  };

  const ensureLabNavigation = () => {
    if (!document.body?.dataset.lab || document.querySelector('.site-header')) return;
    const root = document.getElementById('lab-root');
    if (!root) return;
    const header = document.createElement('header');
    header.className = 'site-header site-theme-generated-header';
    header.innerHTML = `
      <a class="site-brand" href="/" aria-label="Overture Instruments home">
        <span class="site-brand__mark"><img src="/ui/Logos/OvertureLogo.png" alt="" width="24" height="24"></span>
        <span class="site-brand__wordmark">OVERTURE INSTRUMENTS</span>
      </a>
      <nav class="main-nav" id="main-nav" aria-label="Main navigation">
        <a href="/about">About</a><a href="/library">Library</a><a href="/omni">OMNI</a><a href="/community">Community</a><a href="/experiments" aria-current="page">Experiments</a>
      </nav>
      <a class="header-account" href="/login" aria-label="Log in to your Overture account"><span class="header-account__label">LOG IN</span></a>
      <button class="menu-toggle" type="button" aria-label="Open navigation" aria-expanded="false" aria-controls="main-nav"><span></span><span></span></button>`;
    const nav = header.querySelector('.main-nav');
    const menu = header.querySelector('.menu-toggle');
    menu.addEventListener('click', () => {
      const opening = menu.getAttribute('aria-expanded') !== 'true';
      menu.setAttribute('aria-expanded', String(opening));
      menu.setAttribute('aria-label', opening ? 'Close navigation' : 'Open navigation');
      nav.classList.toggle('is-open', opening);
    });
    root.classList.add('ex-page--site');
    root.before(header);
  };

  const placeToggle = () => {
    ensureLabNavigation();
    if (!toggle) return;
    const appBar = document.querySelector('.omni-topbar');
    const siteHeader = document.querySelector('.site-header');
    if (!appBar && siteHeader) {
      // Site pages: the control lives in the account dropdown, above Log Out.
      // account-shell.js builds that menu; until it exists, stay out of the page.
      const logout = siteHeader.querySelector('.header-account-menu__panel .header-account-logout');
      if (!logout) return;
      toggle.classList.remove('site-theme-toggle--floating', 'site-theme-toggle--omni');
      setMenuStyle(true);
      if (toggle.nextSibling !== logout) logout.parentElement.insertBefore(toggle, logout);
      return;
    }
    const parent = appBar;
    setMenuStyle(false);
    if (!parent) {
      if (toggle.parentElement !== document.body) document.body.appendChild(toggle);
      toggle.classList.add('site-theme-toggle--floating');
      toggle.classList.remove('site-theme-toggle--omni');
      return;
    }
    const account = appBar?.querySelector('.omni-account');
    // account-shell.js wraps the account anchor after this script creates it.
    // Insert before the direct-child wrapper rather than trying to insert before
    // a nested anchor (which throws NotFoundError and used to hide the theme toggle).
    const accountSlot = account
      ? (account.parentElement === parent ? account : account.closest('.header-account-wrap'))
      : null;
    if (accountSlot?.parentElement === parent) {
      // Do not move an already-correct toggle. The observer below watches
      // subtree mutations, so needless insertions would schedule itself again.
      if (toggle.parentElement !== parent || toggle.nextSibling !== accountSlot) {
        parent.insertBefore(toggle, accountSlot);
      }
    } else if (toggle.parentElement !== parent || toggle.nextSibling !== null) {
      parent.appendChild(toggle);
    }
    toggle.classList.toggle('site-theme-toggle--omni', Boolean(appBar));
    toggle.classList.remove('site-theme-toggle--floating');
  };

  const init = () => {
    // The early <head> bootstrap sets the persisted choice before first paint.
    let saved = 'dark';
    try { saved = localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch (_err) { /* Dark is the fallback. */ }
    document.documentElement.dataset.theme = saved;
    document.documentElement.style.colorScheme = saved;

    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'site-theme-toggle';
    toggle.setAttribute('aria-label', 'Switch to light mode');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.setAttribute('title', 'Switch to light mode');
    toggle.innerHTML = ICON_SUN;
    toggle.addEventListener('click', () => setTheme(getTheme() === 'light' ? 'dark' : 'light', true));
    placeToggle();
    setTheme(getTheme(), false);

    if (document.body && typeof MutationObserver !== 'undefined') {
      let placementQueued = false;
      observer = new MutationObserver(() => {
        if (placementQueued) return;
        placementQueued = true;
        requestAnimationFrame(() => {
          placementQueued = false;
          placeToggle();
        });
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('pageshow', () => {
      let mode = 'dark';
      try { mode = localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch (_err) {}
      setTheme(mode, false);
      placeToggle();
    });
    window.addEventListener('storage', (event) => {
      if (event.key === KEY) setTheme(event.newValue === 'light' ? 'light' : 'dark', false);
    });
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
