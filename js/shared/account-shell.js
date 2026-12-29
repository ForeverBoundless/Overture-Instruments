import { supabaseConfigured, configureSupabase } from './supabaseClient.js';

let accountMenuSequence = 0;
let accountClient = null;

const initials = (value) => String(value || 'OI').trim().split(/[\\s._-]+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'OI';

// Every row in the account dropdown is an icon followed by a Title Case label.
const MENU_ICONS = {
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"></path><circle cx="15" cy="7" r="2"></circle><circle cx="9" cy="17" r="2"></circle>',
  contributions: '<path d="M12 3 3 8l9 5 9-5-9-5Z"></path><path d="m3 13 9 5 9-5"></path>',
  logout: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"></path>',
};

function setMenuItem(item, icon, text) {
  item.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[icon]}</svg><span></span>`;
  item.querySelector('span').textContent = text;
}

function safeAvatarUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

function initialsAvatar(label) {
  const avatar = document.createElement('span');
  avatar.className = 'header-account__avatar header-account__avatar--initials';
  avatar.textContent = initials(label);
  return avatar;
}

function closeAccountMenu(wrapper, toggle) {
  wrapper.classList.remove('is-menu-open');
  toggle.setAttribute('aria-expanded', 'false');
}

function ensureAccountMenu(anchor) {
  let wrapper = anchor.parentElement?.classList.contains('header-account-wrap')
    ? anchor.parentElement
    : null;

  if (!wrapper) {
    wrapper = document.createElement('div');
    wrapper.className = 'header-account-wrap';
    anchor.before(wrapper);
    wrapper.append(anchor);
  }

  let toggle = wrapper.querySelector('.header-account-menu-toggle');
  let menu = wrapper.querySelector('.header-account-menu');
  let accountSettings = wrapper.querySelector('.header-account-menu__link--settings');
  let contributions = wrapper.querySelector('.header-account-menu__link--contributions');
  let logout = wrapper.querySelector('.header-account-logout');
  let status = wrapper.querySelector('.header-account-menu__status');

  if (!toggle || !menu || !accountSettings || !contributions || !logout || !status) {
    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'header-account-menu-toggle';
    toggle.setAttribute('aria-label', 'Open account menu');
    toggle.setAttribute('aria-haspopup', 'true');
    toggle.setAttribute('aria-expanded', 'false');

    menu = document.createElement('div');
    menu.className = 'header-account-menu';
    menu.id = `header-account-menu-${++accountMenuSequence}`;
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', 'Account options');
    toggle.setAttribute('aria-controls', menu.id);
    toggle.innerHTML = '<span aria-hidden="true"></span>';

    const panel = document.createElement('div');
    panel.className = 'header-account-menu__panel';

    accountSettings = document.createElement('a');
    accountSettings.className = 'header-account-menu__link header-account-menu__link--settings';
    accountSettings.href = '/account';
    setMenuItem(accountSettings, 'settings', 'Account Settings');

    contributions = document.createElement('a');
    contributions.className = 'header-account-menu__link header-account-menu__link--contributions';
    contributions.href = '/contributions';
    setMenuItem(contributions, 'contributions', 'My Contributions');

    logout = document.createElement('button');
    logout.type = 'button';
    logout.className = 'header-account-logout';
    setMenuItem(logout, 'logout', 'Log Out');

    status = document.createElement('p');
    status.className = 'header-account-menu__status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    panel.append(accountSettings, contributions, logout, status);
    menu.append(panel);
    wrapper.append(toggle, menu);

    toggle.addEventListener('click', () => {
      const open = !wrapper.classList.contains('is-menu-open');
      wrapper.classList.toggle('is-menu-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    });

    wrapper.addEventListener('mouseenter', () => {
      toggle.setAttribute('aria-expanded', 'true');
    });
    wrapper.addEventListener('mouseleave', () => {
      if (!wrapper.matches(':focus-within')) closeAccountMenu(wrapper, toggle);
    });
    wrapper.addEventListener('focusin', () => {
      toggle.setAttribute('aria-expanded', 'true');
    });
    wrapper.addEventListener('focusout', () => {
      window.setTimeout(() => {
        if (!wrapper.matches(':focus-within')) closeAccountMenu(wrapper, toggle);
      }, 0);
    });
    wrapper.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeAccountMenu(wrapper, toggle);
        anchor.focus();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      if (!wrapper.contains(event.target)) closeAccountMenu(wrapper, toggle);
    });

    logout.addEventListener('click', async () => {
      logout.disabled = true;
      setMenuItem(logout, 'logout', 'Signing Out…');
      status.textContent = '';
      try {
        const supabase = accountClient;
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
        closeAccountMenu(wrapper, toggle);
      } catch (error) {
        status.textContent = error?.message || 'Could not sign out. Please try again.';
      } finally {
        logout.disabled = false;
        setMenuItem(logout, 'logout', 'Log Out');
      }
    });
  }

  return { wrapper, toggle, menu, logout, status };
}

function setHeaderAccount(anchor, user, profile) {
  if (!anchor) return;
  const { wrapper, toggle, menu, logout, status } = ensureAccountMenu(anchor);
  anchor.replaceChildren();
  // Site headers and the OMNI app bar keep the dropdown when signed out
  // so the light/dark option stays reachable in either navigation layout.
  const siteMenu = Boolean(anchor.closest('.site-header, .omni-topbar'));
  wrapper.classList.toggle('has-menu', siteMenu);
  wrapper.querySelectorAll('.header-account-menu__link, .header-account-logout')
    .forEach(item => { item.hidden = !user; });

  if (!user) {
    wrapper.classList.remove('is-signed-in', 'is-menu-open');
    toggle.hidden = !siteMenu;
    menu.hidden = !siteMenu;
    toggle.setAttribute('aria-expanded', 'false');
    const currentPath = window.location.pathname;
    const returnTo = currentPath === '/login' || currentPath === '/login/'
      ? null
      : currentPath + window.location.search + window.location.hash;
    anchor.href = returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login';
    anchor.classList.remove('is-signed-in');
    const label = document.createElement('span');
    label.className = 'header-account__label';
    label.textContent = 'LOG IN';
    anchor.append(label);
    anchor.setAttribute('aria-label', 'Log in to your Overture account');
    anchor.title = 'Log in to Overture';
    return;
  }

  const username = String(
    profile?.username || user.user_metadata?.user_name || user.email?.split('@')[0] || 'Account'
  ).trim().replace(/^@+/, '') || 'Account';
  const displayName = profile?.display_name || username;
  const avatarUrl = safeAvatarUrl(
    profile?.avatar_url || user.user_metadata?.avatar_url || user.user_metadata?.picture || ''
  );

  wrapper.classList.add('is-signed-in');
  toggle.hidden = false;
  menu.hidden = false;
  logout.disabled = false;
  setMenuItem(logout, 'logout', 'Log Out');
  status.textContent = '';
  anchor.href = '/account';
  anchor.classList.add('is-signed-in');

  if (avatarUrl) {
    const avatar = document.createElement('img');
    avatar.className = 'header-account__avatar';
    avatar.src = avatarUrl;
    avatar.alt = '';
    avatar.width = 27;
    avatar.height = 27;
    avatar.decoding = 'async';
    avatar.referrerPolicy = 'no-referrer';
    avatar.addEventListener('error', () => {
      if (avatar.isConnected) avatar.replaceWith(initialsAvatar(displayName));
    }, { once: true });
    anchor.append(avatar);
  } else {
    anchor.append(initialsAvatar(displayName));
  }

  const label = document.createElement('span');
  label.className = 'header-account__label';
  label.textContent = `@${username}`;
  label.title = `@${username}`;
  anchor.append(label);
  anchor.setAttribute('aria-label', `Account settings for @${username}`);
  anchor.title = `Account settings for @${username}`;
}

async function loadProfile(supabase, user) {
  if (!user) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('username,display_name,avatar_url')
    .eq('id', user.id)
    .maybeSingle();
  if (error) {
    console.warn('Could not load Overture profile:', error.message);
    return null;
  }
  return data;
}

// Draw the signed-out control straight away: the theme option must not depend on
// the Supabase SDK loading. Headers injected later are picked up too.
function mountSiteMenus() {
  document.querySelectorAll('.site-header .header-account, .omni-topbar .header-account').forEach(anchor => {
    if (anchor.parentElement?.classList.contains('header-account-wrap')) return;
    setHeaderAccount(anchor, null, null);
  });
}

async function init() {
  mountSiteMenus();
  const earlyObserver = new MutationObserver(mountSiteMenus);
  earlyObserver.observe(document.body, { childList: true, subtree: true });
  if (!supabaseConfigured) return;
  let supabase;
  try {
    supabase = await configureSupabase();
  } catch (error) {
    console.warn('Overture account status is unavailable:', error.message);
    return;
  }
  if (!supabase) return;
  window.__overtureSupabase = supabase;
  accountClient = supabase;
  earlyObserver.disconnect();

  let generation = 0;
  let currentSession = (await supabase.auth.getSession()).data?.session || null;
  const update = async (session) => {
    currentSession = session;
    const current = ++generation;
    const user = session?.user || null;
    const profile = user ? await loadProfile(supabase, user) : null;
    if (current !== generation) return;
    document.querySelectorAll('.header-account').forEach(anchor => {
      setHeaderAccount(anchor, user, profile);
    });
  };

  await update(currentSession);
  supabase.auth.onAuthStateChange((_event, session) => {
    window.setTimeout(() => { void update(session); }, 0);
  });
  window.addEventListener('overture:profilechange', () => {
    void supabase.auth.getSession().then(({ data }) => update(data?.session || null));
  });

  // Static and dynamically inserted headers all use the same account control.
  const observer = new MutationObserver(() => {
    document.querySelectorAll('.header-account:not([data-account-ready])').forEach(anchor => {
      anchor.dataset.accountReady = 'true';
      void update(currentSession);
    });
  });
  document.querySelectorAll('.header-account').forEach(anchor => {
    anchor.dataset.accountReady = 'true';
  });
  observer.observe(document.body, { childList: true, subtree: true });

  window.addEventListener('pageshow', () => {
    void supabase.auth.getSession().then(({ data }) => update(data?.session || null));
  });
}

init();
