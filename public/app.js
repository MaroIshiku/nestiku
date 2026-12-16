import { stopFloating } from './studio.js';
import { paintDevice, personal, personalize, readPersonal } from './personal.js';
import { recovery, startStatus, stopStatus } from './recovery.js';
import { applyDeviceOptions, bindDeviceOptions, deviceControls, preferences } from './preferences.js';
import { api, resetApi } from './js/api.js';
import { $, $$, app, debounce, escapeAttr, escapeHTML, field, initials, selectField, toast } from './js/dom.js';
import { icon } from './js/icons.js';
import { closeSheet, mayLeaveSheet, openSheet, sheetHeader } from './js/sheets.js';
import { MODE_LABELS, state, THEME_LABELS } from './js/state.js';
import { applyTheme, initTheme, preference, storePreference } from './js/theme.js';
import { accountUpdate, feedback, savePreferences, submission } from './actions.js';
import { layout, renderBookmarks, resetBookmarks } from './bookmarks.js';
import { bindSearch, searchMarkup, startDashboard, stopDashboard } from './dashboard.js';

const LAST_LOGIN_KEY = 'nestiku-last-login';

initTheme();
applyDeviceOptions(preferences());
document.documentElement.classList.toggle('compact', preference('nestiku-compact') === 'true');
// Notify siblings without putting account or bookmark content in the message.
let updates;
try {
  updates = new BroadcastChannel('nestiku-dashboard');
  updates.onmessage = checkRevisions;
} catch {}
window.addEventListener('dashboardchange', () => updates?.postMessage('changed'));
document.addEventListener('visibilitychange', checkRevisions);
async function checkRevisions() {
  if (document.hidden || !state.authenticated) return;
  const links = state.linksRevision, settings = state.settingsRevision;
  try {
    const status = await api('/api/bootstrap?revisions=1');
    if (!status.authenticated && state.authenticated) return window.dispatchEvent(new Event('sessionexpired'));
    const banner = $('#dashboard-update');
    if (!banner || links !== state.linksRevision || settings !== state.settingsRevision) return;
    const changed = Boolean(
      status.linksRevision && links && status.linksRevision !== links ||
        status.settingsRevision && settings && status.settingsRevision !== settings,
    );
    banner.hidden = !changed;
    if (changed) {
      $('button', banner).onclick = () => {
        if ($('.psu-sheet') || $('#bookmarks')?.inert || !mayLeaveAdmin()) return;
        location.reload();
      };
    }
  } catch {
    // Network failures are not sign-outs. Authenticated writes still require a valid session.
  }
}
window.addEventListener('recentchange', () => {
  const host = $('#bookmarks');
  if (!host || host.inert || state.editingLinks || $('.psu-sheet')) return;
  const active = document.activeElement;
  const focus = active?.closest('a[data-index]')?.dataset.index;
  renderBookmarks(focus !== undefined ? '[data-index="' + focus + '"]' : undefined);
});
let activeHash = location.hash;
function dirtyAdmin() {
  return $('#settings-form[data-dirty], .settings-panel #account-form[data-dirty]');
}
function mayLeaveAdmin() {
  const form = dirtyAdmin();
  if (!form) return true;
  if (form.getAttribute('aria-busy') === 'true') {
    toast('Please wait for saving to finish.');
    return false;
  }
  return window.confirm('Discard unsaved changes?');
}
window.addEventListener('beforeunload', (event) => {
  if (dirtyAdmin() || $('#account-sheet [data-dirty]')) {
    event.preventDefault();
    event.returnValue = true;
  }
});
window.addEventListener('hashchange', () => {
  if (!mayLeaveSheet() || !mayLeaveAdmin()) {
    history.replaceState(null, '', location.pathname + location.search + activeHash);
    return;
  }
  handleHashRoute();
});
window.addEventListener('storage', (event) => {
  if (!state.authenticated || !event.key?.startsWith('nestiku-') || event.key === 'nestiku-last-login') return;
  if (event.key === 'nestiku-last-view') return;
  const before = { ...personal };
  readPersonal();
  if (state.settings && (before.localTheme !== personal.localTheme || before.localMode !== personal.localMode)) {
    paintColors();
  }
  applyDeviceOptions(preferences());
  document.documentElement.classList.toggle('compact', preference('nestiku-compact') === 'true');
  if (!$('#bookmarks') || $('.psu-sheet')) return;
  const changed = document.documentElement.classList.contains('minimal') !== personal.minimal;
  paintDevice();
  renderBookmarks();
  if (changed || ['clockFormat', 'dateStyle', 'showWeather'].some((k) => before[k] !== personal[k])) {
    stopDashboard();
    startDashboard();
  }
  if (before.status !== personal.status) startStatus(personal.status);
});
window.addEventListener('sessionexpired', () => {
  signedOut();
  toast('Your session ended. Sign in again.', 'error');
});
window.addEventListener('keydown', (event) => {
  if (
    event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing &&
    !event.target.closest('input,textarea,select,[contenteditable]') && !$('.psu-sheet') &&
    $('#search-input')?.getClientRects().length
  ) {
    event.preventDefault();
    $('#search-input').focus();
  }
});
boot();

async function boot() {
  app().innerHTML = '<main class="main" role="status">Loading Nestiku…</main>';
  try {
    const initial = await loadBootstrap(true);
    if (state.setup?.required) return renderSetup();
    if (!state.authenticated) return renderLogin();
    await loadAppData(initial);
    handleHashRoute();
  } catch (error) {
    if (error.code === 'AUTH_REQUIRED') return;
    app().innerHTML =
      '<main class="main"><section class="card"><h1>Could not load Nestiku</h1><button class="button filled" type="button">Retry</button></section></main>';
    $('main button').onclick = boot;
    feedback($('main section'), error);
  }
}

async function loadBootstrap(includeDashboard = false) {
  const data = await api(includeDashboard ? '/api/bootstrap?dashboard=1' : '/api/bootstrap');
  Object.assign(state, {
    app: data.app,
    setup: data.setup,
    authenticated: data.authenticated,
    user: data.user,
    searchEngines: data.searchEngines || {},
    themes: data.themes || state.themes,
    modes: data.modes || state.modes,
  });
  return data;
}

async function loadAppData(initial) {
  const data = initial?.settings && Array.isArray(initial.links) ? initial : await api('/api/data');
  readPersonal();
  const settings = data.settings || {};
  const display = settings.display || {};
  settings.display = {
    theme: 'lavender',
    mode: 'system',
    searchEngine: 'duckduckgo',
    ...display,
    gridPreset: layout(display).preset,
  };
  Object.assign(state, {
    app: data.app,
    user: data.user,
    settings,
    links: data.links || [],
    linksRevision: data.linksRevision,
    settingsRevision: data.settingsRevision,
    statusAvailable: data.statusAvailable,
    searchEngines: data.searchEngines || {},
  });
  paintColors();
}
function paintColors() {
  const { theme, mode } = state.settings.display;
  applyTheme(
    state.themes.includes(personal.localTheme) ? personal.localTheme : theme,
    state.modes.includes(personal.localMode) ? personal.localMode : mode,
  );
}

function shell(content, actions = '') {
  return `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="logo-box" aria-hidden="true"><img src="/assets/icons/icon-64.png" alt=""></div>
        <div class="title-stack">
          <h1>Nestiku</h1>
          <p>Personal Startpage</p>
        </div>
        <div class="spacer"></div>
        ${actions}
      </div>
    </header>
    <main class="main"><div id="dashboard-update" role="status" class="undo" hidden><span>Newer dashboard available.</span><button type="button" class="button tonal">Reload</button></div>${content}</main>
  `;
}

function renderSetup() {
  const error = state.setup?.configured ? '' : `
    <div class="tonal-card">
      <h2 class="card-title">Setup is not ready</h2>
      <p class="card-text">${escapeHTML(state.setup?.error || 'Setup secret is missing.')}</p>
    </div>
  `;
  app().innerHTML = `
    <main class="auth-screen">
      <section class="card auth-window" role="dialog" aria-modal="true" aria-labelledby="setup-title">
        <div class="brand">
          <div class="logo-large" aria-hidden="true"><img src="/assets/icons/icon-128.png" alt=""></div>
          <div>
            <h1 id="setup-title">Set up admin</h1>
            <p>Create the first administrator account for Nestiku.</p>
          </div>
        </div>
        ${error}
        <form class="form" id="setup-form">
          ${field('Setup secret', 'setupSecret', 'password', 'one-time-code')}
          ${field('Display name', 'displayName', 'text', 'name')}
          ${field('Admin username', 'username', 'text', 'username')}
          ${field('Email (optional)', 'email', 'email', 'email', false)}
          ${field('Admin password', 'password', 'password', 'new-password')}
          ${field('Repeat password', 'passwordConfirm', 'password', 'new-password')}
          <div class="tonal-card card-text">Use at least 12 characters. Do not reuse the setup secret, username or app name.</div>
          <button class="button filled full" type="submit" ${
    state.setup?.configured ? '' : 'disabled'
  }>Create admin account</button>
        </form>
      </section>
    </main>
  `;
  $('#setup-form')?.addEventListener('submit', submission(submitSetup));
  $('[name="setupSecret"]')?.focus();
}

async function submitSetup(event) {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.currentTarget).entries());
  if (body.password !== body.passwordConfirm) return toast('Passwords do not match.', 'error');
  if ((body.password || '').length < 12) return toast('Password is too short.', 'error');
  await api('/api/setup/register', { method: 'POST', body });
  rememberLoginName(body.username);
  toast('Admin account created.');
  await boot();
}

function renderLogin() {
  const lastLogin = preference(LAST_LOGIN_KEY) || '';
  app().innerHTML = `
    <main class="auth-screen">
      <section class="card auth-window" aria-labelledby="login-title">
        <div class="brand">
          <div class="logo-large" aria-hidden="true"><img src="/assets/icons/icon-128.png" alt=""></div>
          <div>
            <h1 id="login-title">Nestiku</h1>
            <p>Personal Startpage</p>
          </div>
        </div>
        <form class="form" id="login-form">
          ${field('Username', 'username', 'text', 'username', true, lastLogin)}
          ${field('Password', 'password', 'password', 'current-password')}
          <div class="setup-actions">
            <button class="button filled full" type="submit">Sign in</button>
          </div>
        </form>
      </section>
    </main>
  `;
  $('#login-form').addEventListener('submit', submission(submitLogin));
  $('[name="username"]').focus();
  if (lastLogin) {
    const clear = document.createElement('button');
    clear.className = 'button text';
    clear.type = 'button';
    clear.textContent = 'Forget saved username';
    clear.onclick = () => {
      storePreference(LAST_LOGIN_KEY, '');
      renderLogin();
    };
    $('#login-form').append(clear);
  }
}

async function submitLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  const body = Object.fromEntries(new FormData(form).entries());
  submit.disabled = true;
  try {
    await api('/api/login', { method: 'POST', body });
    rememberLoginName(body.username);
    form.reset();
    await boot();
  } catch (error) {
    toast(error.message || 'Sign in failed.', 'error');
  } finally {
    submit.disabled = false;
  }
}

function renderStart() {
  closeSheet();
  stopDashboard();
  app().innerHTML = shell(
    `
    <div class="dashboard">
      <section class="hero-card hero" aria-label="Start page">
        <div class="summary-row">
          <div class="today">
            <p class="time" id="time">--:--</p>
            <div class="welcome">
              <h2 class="greeting" id="greeting">Hello</h2>
              <p class="date" id="date"></p>
            </div>
          </div>
          ${
      state.settings.weather.enabled
        ? '<details id="outlook"><summary><span id="weather"></span><span class="forecast-label"><span class="forecast-full">Next 6 hours</span><span class="forecast-short">6h</span></span></summary><div role="status"></div></details><button class="button tonal" type="button" id="retry-weather" hidden>Retry weather</button>'
        : '<span id="weather" hidden></span>'
    }
        </div>
        ${searchMarkup()}
        <p class="search-hint"><kbd>/</kbd> Focus search · <kbd>↑</kbd> <kbd>↓</kbd> Select · <kbd>Enter</kbd> Open</p>
      </section>
      <section class="card bookmarks" id="bookmarks" aria-label="Bookmarks"></section>
    </div>
  `,
    `
    <button class="avatar-button" type="button" data-action="profile" aria-label="Profile">${
      escapeHTML(initials(state.user?.displayName || state.user?.username))
    }</button>
  `,
  );
  bindGlobalActions();
  paintDevice();
  renderBookmarks();
  startStatus(personal.status);
  bindSearch();
  startDashboard();
}

function renderAdmin() {
  stopFloating();
  document.documentElement.classList.remove('slim');
  stopStatus();
  closeSheet();
  stopDashboard();
  state.activeAdminTab ||= 'settings';
  app().innerHTML = shell(
    `
    <section class="settings-hero">
      <div>
        <h2>Settings</h2>
        <p>Profile, search, location, weather and account controls.</p>
      </div>
      <div class="actions">
        <button class="icon-button tonal-icon" type="button" data-action="start" aria-label="Close settings">${
      icon('close')
    }</button>
      </div>
    </section>
    <div class="settings-layout">
      <nav class="settings-nav" aria-label="Settings sections">
        ${tabButton('settings', 'General', 'Profile, search, location')}
        ${tabButton('account', 'Account', 'Profile and password')}
      </nav>
      <section class="card settings-panel">${adminPanel()}</section>
    </div>
  `,
    `
    <button class="icon-button" type="button" data-action="info" aria-label="Info">${icon('info')}</button>
    <button class="avatar-button" type="button" data-action="profile" aria-label="Profile">${
      escapeHTML(initials(state.user?.displayName || state.user?.username))
    }</button>
  `,
  );
  bindGlobalActions();
  bindAdmin();
  window.scrollTo?.(0, 0);
}

function tabButton(id, label, support = '') {
  return `<button type="button" data-tab="${id}" aria-pressed="${
    state.activeAdminTab === id
  }"><strong>${label}</strong>${support ? `<span>${support}</span>` : ''}</button>`;
}

function adminPanel() {
  if (state.activeAdminTab === 'account') return accountPanel();
  return settingsPanel();
}

function settingsPanel() {
  const s = state.settings;
  return `
    <div class="section-head"><div><h2>General</h2><p>Name, location, weather and default search</p></div></div>
    <form class="form" id="settings-form">
      <div class="settings-group">
        <h3>Profile</h3>
        ${field('Greeting name', 'name', 'text', 'name', true, s.name || '')}
      </div>
      <div class="settings-group">
        <h3>Location</h3>
        ${field('Search location', 'locationSearch', 'search', 'off', false, '', 'Search for a city')}
        <div id="geocode-results" role="status" class="list"></div>
        <div class="form-row">
          ${field('Latitude', 'latitude', 'number', 'off', true, s.location.latitude)}
          ${field('Longitude', 'longitude', 'number', 'off', true, s.location.longitude)}
        </div>
        ${field('Location name', 'locationName', 'text', 'off', false, s.location.name || '')}
        ${field('Timezone', 'timezone', 'text', 'off', true, s.location.timezone || 'Europe/Berlin')}
      </div>
      <div class="settings-group">
        <h3>Weather and search</h3>
        <div class="form-row">
          ${
    selectField('Weather unit', 'weatherUnit', [['celsius', 'Celsius'], ['fahrenheit', 'Fahrenheit']], s.weather.unit)
  }
          ${field('Refresh minutes', 'weatherRefresh', 'number', 'off', true, s.weather.refreshMinutes)}
        </div>
        <label class="list-row toggle-row"><span></span><span><strong>Show weather</strong><span class="support">Send the selected coordinates to Open-Meteo for current conditions</span></span><input type="checkbox" name="weatherEnabled" ${
    s.weather.enabled ? 'checked' : ''
  }></label>
        ${
    selectField(
      'Search engine',
      'searchEngine',
      Object.entries(state.searchEngines).map(([key, value]) => [key, value.name]),
      s.display.searchEngine,
    )
  }
      </div>
      <div class="actions"><button class="button filled" type="submit">Save</button></div>
    </form>
  `;
}

function accountPanel(sheet = false) {
  return `
    ${sheet ? '' : '<div class="section-head"><div><h2>Account</h2><p>Profile and password</p></div></div>'}
    <form class="form" id="account-form">
      ${field('Current password', 'currentPassword', 'password', 'current-password')}
      ${field('Display name', 'displayName', 'text', 'name', true, state.user.displayName || '')}
      ${field('Email (optional)', 'email', 'email', 'email', false, state.user.email || '')}
      ${field('Username', 'username', 'text', 'username', true, state.user.username || '')}

      <div class="form-row">
        ${field('New password', 'password', 'password', 'new-password', false)}
        ${field('Repeat password', 'passwordConfirm', 'password', 'new-password', false)}
      </div>
      <div class="tonal-card card-text">Use at least 12 characters for a new password. Leave both fields empty to keep it. Changing your password or username signs out other devices.</div>
      <div class="actions"><button class="button filled" type="submit">Save account</button></div>
    </form>
  `;
}

function trackForm(form) {
  if (!form) return;
  form.addEventListener('input', () => form.dataset.dirty = 'true');
}
function bindAdmin() {
  trackForm($('#settings-form, #account-form'));
  $$('[data-tab]').forEach((button) =>
    button.addEventListener('click', () => {
      if (button.dataset.tab === state.activeAdminTab || !mayLeaveAdmin()) return;
      state.activeAdminTab = button.dataset.tab;
      renderAdmin();
    })
  );
  $('#settings-form')?.addEventListener('submit', submission(saveSettings));
  $('#account-form')?.addEventListener('submit', submission(saveAccount));
  const city = $('[name=locationSearch]');
  if (city) {
    city.oninput = () => $('#geocode-results').replaceChildren();
    city.addEventListener('input', debounce(geocode, 350));
    city.onkeydown = (e) => {
      if (!['ArrowDown', 'Enter'].includes(e.key) || e.isComposing) return;
      e.preventDefault();
      const first = $('[data-place]');
      if (first) first.focus();
      else if (city.value.trim().length > 1) geocode(e);
    };
  }
}

async function saveSettings(event) {
  event.preventDefault();
  const target = event.currentTarget;
  const form = new FormData(target);
  if (form.get('locationSearch').trim()) throw new Error('Select a location from the results or clear the search.');
  const changedEngine = state.settings.display.searchEngine !== form.get('searchEngine');
  const settings = {
    name: form.get('name'),
    location: {
      latitude: form.get('latitude'),
      longitude: form.get('longitude'),
      name: form.get('locationName'),
      timezone: form.get('timezone'),
    },
    weather: {
      enabled: form.get('weatherEnabled') === 'on',
      unit: form.get('weatherUnit'),
      refreshMinutes: form.get('weatherRefresh'),
    },
    display: { ...state.settings.display, searchEngine: form.get('searchEngine') },
  };
  target.inert = true;
  try {
    await savePreferences(settings);
    if (changedEngine) state.tabEngine = null;
    delete target.dataset.dirty;
    if (target.isConnected) target.elements.namedItem('name').value = state.settings.name;
    if ($('#bookmarks')) renderStart();
    toast('Settings saved.');
  } finally {
    target.inert = false;
  }
}

async function saveAccount(event) {
  const body = accountUpdate(Object.fromEntries(new FormData(event.currentTarget).entries()));
  const target = event.currentTarget;
  body.original = {};
  for (const name of ['displayName', 'username', 'email']) {
    const old = target.elements[name].defaultValue;
    if (body[name] === old) delete body[name];
    else body.original[name] = old;
  }
  const result = await api('/api/admin/credentials', { method: 'PUT', body });
  delete target.dataset.dirty;
  target.reset();
  rememberLoginName(result.username || state.user.username);
  const inSheet = Boolean($('#account-sheet'));
  await loadAppData();
  if (inSheet && $('#account-sheet')) {
    if ($('#bookmarks')) renderStart();
    else renderAdmin();
    openProfileSheet();
  } else renderAdmin();
  toast(body.changePassword ? 'Password updated.' : 'Account saved.');
}

function rememberLoginName(value) {
  const login = String(value || '').trim();
  if (login) storePreference(LAST_LOGIN_KEY, login);
}

async function geocode(event) {
  if (!event.target.isConnected) return;
  const q = event.target.value.trim();
  const host = $('#geocode-results');
  if (!host) return;
  if (q.length < 2) return host.replaceChildren();
  try {
    const data = await api(`/api/admin/geocode?q=${encodeURIComponent(q)}`);
    if (!host.isConnected || event.target.value.trim() !== q) return;
    if (!data.results.length) {
      host.textContent = 'No matching locations.';
      return;
    }
    host.innerHTML = data.results.map((item) => `
      <button class="list-row" type="button" data-place='${escapeAttr(JSON.stringify(item))}'>
        ${icon('search')}<span><strong>${escapeHTML(item.label)}</strong><span class="support">${
      escapeHTML(item.timezone || '')
    }</span></span><span></span>
      </button>
    `).join('');
    $$('[data-place]', host).forEach((button) =>
      button.addEventListener('click', () => {
        const item = JSON.parse(button.dataset.place);
        $('[name=locationSearch]').value = '';
        $('[name="latitude"]').value = item.latitude;
        $('[name="longitude"]').value = item.longitude;
        $('[name="locationName"]').value = item.label;
        $('[name="timezone"]').value = item.timezone || 'Europe/Berlin';
        event.target.value = item.label;
        host.replaceChildren();
      })
    );
  } catch (error) {
    if (!host.isConnected || event.target.value.trim() !== q) return;
    host.innerHTML = `<div class="tonal-card card-text">${escapeHTML(error.message)}</div>`;
  }
}

function bindGlobalActions() {
  $('[data-action="start"]')?.addEventListener('click', () => navigate('start'));
  $$('[data-action="profile"]').forEach((el) => el.addEventListener('click', openProfileSheet));
  $$('[data-action="info"]').forEach((el) => el.addEventListener('click', openInfoSheet));
}

function bindAppearanceControls() {
  const panel = $('[data-menu-panel="appearance"]');
  bindDeviceOptions(panel);
  panel.addEventListener('change', (e) => {
    if (e.target.matches('[data-pref=clock],[data-pref=greeting]')) paintDevice();
  });
  const density = $('[data-compact]', panel);
  density.onchange = () => {
    document.documentElement.classList.toggle('compact', density.checked);
    storePreference('nestiku-compact', String(density.checked));
  };
  const controls = $$('[data-theme-choice],[data-mode-choice]', panel);
  controls.forEach((button) =>
    button.onclick = async () => {
      const display = state.settings.display;
      const theme = button.dataset.themeChoice || display.theme;
      const mode = button.dataset.modeChoice || display.mode;
      if (panel.getAttribute('aria-busy') === 'true') return;
      panel.setAttribute('aria-busy', 'true');
      try {
        await savePreferences({ ...state.settings, display: { ...display, theme, mode } });
        paintColors();
        controls.forEach((b) => {
          const chosen = b.dataset.themeChoice === theme || b.dataset.modeChoice === mode;
          b.setAttribute('aria-pressed', String(chosen));
          b.classList.toggle('selected', chosen);
        });
        toast('Appearance saved.');
      } catch (error) {
        feedback(panel, error);
      } finally {
        panel.removeAttribute('aria-busy');
      }
    }
  );
}

async function loadSessions(host) {
  host.textContent = 'Loading sessions…';
  try {
    const { sessions } = await api('/api/admin/sessions');
    if (!host.isConnected) return;
    host.innerHTML = sessions.map((device) =>
      `<div class="session-row">
      <div><strong>${escapeHTML(device.device)}</strong><span class="support">Signed in ${
        new Date(device.createdAt).toLocaleString('en-GB')
      } · Last active ${new Date(device.lastSeenAt).toLocaleString('en-GB')}</span></div>
      ${
        device.current
          ? '<span>Current</span>'
          : `<button type="button" class="button tonal" data-revoke="${escapeAttr(device.key)}">Sign out</button>`
      }
    </div>`
    ).join('');
    $$('[data-revoke]', host).forEach((button) =>
      button.onclick = async () => {
        button.disabled = true;
        try {
          await api('/api/admin/sessions/' + button.dataset.revoke, { method: 'DELETE' });
          await loadSessions(host);
          toast('Device signed out.');
        } catch (error) {
          button.disabled = false;
          feedback(host, error);
        }
      }
    );
  } catch (error) {
    host.textContent = '';
    feedback(host, error);
  }
}

function openProfileSheet() {
  openSheet(`
    ${sheetHeader('Profile')}
    <button class="account-card profile-card-button" type="button" data-sheet-account><div class="account-avatar">${
    escapeHTML(initials(state.user.displayName || state.user.username))
  }</div><div><h3 class="card-title">${
    escapeHTML(state.user.displayName || state.user.username)
  }</h3><p class="card-text">@${escapeHTML(state.user.username)}</p></div><span class="support">›</span></button>
    <div class="profile-accordion">
      <button class="profile-section-trigger" type="button" data-personal><span><strong>Start page</strong><span class="support">Groups, favorites, backgrounds and shortcuts</span></span>${
    icon('grid')
  }</button>
      ${profileSection('appearance', 'Appearance', 'Theme and color mode', appearanceSheetBody(), true)}
      ${profileSection('sessions', 'Sessions', 'Manage signed-in devices', '<div data-sessions></div>', false)}
      <button class="profile-section-trigger" type="button" data-sheet-admin><span><strong>Settings</strong><span class="support">Administration</span></span>${
    icon('settings')
  }</button>
      <button class="profile-section-trigger" type="button" data-recovery><span><strong>Restore</strong><span class="support">Previous bookmarks and settings</span></span>${
    icon('back')
  }</button>
      ${profileSection('about', 'About', 'Version, paths and health endpoints', aboutSheetBody(), false)}
      <button class="profile-signout-button" type="button" data-logout>${icon('logout')}<span>Log out</span></button>
    </div>
  `);
  $('[data-sheet-account]').addEventListener('click', openAccountSheet);
  $('[data-sheet-admin]').addEventListener('click', () => {
    if (!mayLeaveAdmin()) return;
    if (dirtyAdmin()) delete dirtyAdmin().dataset.dirty;
    closeSheet();
    state.activeAdminTab = 'settings';
    navigate('admin');
  });
  $('[data-personal]').onclick = () =>
    personalize(openProfileSheet, (patch) => {
      if ('localTheme' in patch || 'localMode' in patch) paintColors();
      const changed = document.documentElement.classList.contains('minimal') !== personal.minimal;
      paintDevice();
      if ((changed || ['clockFormat', 'dateStyle', 'showWeather'].some((k) => k in patch)) && $('#bookmarks')) {
        stopDashboard();
        startDashboard();
      }
      if ($('#bookmarks')) {
        state.linkPage = 0;
        renderBookmarks();
        if ('status' in patch) startStatus(personal.status);
      }
    });
  $('[data-recovery]').onclick = () => recovery(openProfileSheet);
  bindProfileAccordion();
  bindAppearanceControls();
  $('[data-logout]').addEventListener('click', logout);
}

function profileSection(id, title, support, body, open = false) {
  return `
    <section class="profile-section" data-menu-section="${id}">
      <button class="profile-section-trigger" type="button" data-menu-trigger="${id}" aria-expanded="${open}">
        <span><strong>${title}</strong><span class="support">${support}</span></span>
        <span aria-hidden="true">⌄</span>
      </button>
      <div class="profile-section-panel" data-menu-panel="${id}" ${open ? '' : 'hidden'}>${body}</div>
    </section>`;
}

function bindProfileAccordion() {
  $$('[data-menu-trigger]').forEach((button) =>
    button.addEventListener('click', () => {
      const id = button.dataset.menuTrigger;
      const shouldOpen = button.getAttribute('aria-expanded') !== 'true';
      if (id === 'sessions' && shouldOpen) loadSessions($('[data-sessions]'));
      $$('[data-menu-section]').forEach((section) => {
        const open = shouldOpen && section.dataset.menuSection === id;
        section.querySelector('[data-menu-trigger]')?.setAttribute('aria-expanded', String(open));
        const panel = section.querySelector('[data-menu-panel]');
        if (panel) panel.hidden = !open;
      });
    })
  );
}

function appearanceSheetBody() {
  return `
    <p class="support">Shared colors for all devices.${
    personal.localTheme !== 'shared' || personal.localMode !== 'shared'
      ? ' This browser has overrides in Start page → Layout &amp; preview.'
      : ''
  }</p>
    <div class="theme-grid" data-theme-picker>
      ${
    state.themes.map((theme) =>
      `<button class="theme-choice ${
        theme === state.settings.display.theme ? 'selected' : ''
      }" type="button" data-theme-choice="${theme}" aria-pressed="${
        theme === state.settings.display.theme
      }"><span class="theme-swatch theme-${theme}"></span><strong>${THEME_LABELS[theme] || theme}</strong></button>`
    ).join('')
  }
    </div>
    <div class="segmented" data-mode-picker>${
    state.modes.map((mode) =>
      `<button type="button" data-mode-choice="${mode}" aria-pressed="${mode === state.settings.display.mode}">${
        MODE_LABELS[mode] || mode
      }</button>`
    ).join('')
  }</div>
    ${deviceControls()}
    <label class="list-row toggle-row"><span aria-hidden="true"></span><span>Compact layout<span class="support">Only on this device</span></span>
    <input type="checkbox" data-compact ${
    document.documentElement.classList.contains('compact') ? 'checked' : ''
  }></label>`;
}

function aboutSheetBody() {
  return `<div class="technical-card">Version: ${escapeHTML(state.app?.version || 'unknown')}<br>Build date: ${
    escapeHTML(state.app?.buildDate || 'unknown')
  }<br>Git SHA: ${
    escapeHTML(state.app?.gitSha || 'unknown')
  }<br>Internal port: 8080<br>Health: /healthz<br>Ready: /readyz<br>Data path: /data<br>Image: ghcr.io/maroishiku/nestiku</div>`;
}

function openAccountSheet() {
  if ($('#settings-form') && !mayLeaveAdmin()) return;
  if ($('#account-form')) {
    closeSheet();
    $('#account-form input').focus();
    return;
  }
  openSheet(`${sheetHeader('Account', { back: true })}<div id="account-sheet">${accountPanel(true)}</div>`, {
    onBack: openProfileSheet,
    dismiss: () =>
      $('#account-form')?.getAttribute('aria-busy') !== 'true' &&
      (!$('#account-form[data-dirty]') || window.confirm('Discard unsaved account changes?')),
  });
  trackForm($('#account-form'));
  $('#account-form').addEventListener('submit', submission(saveAccount));
}

function openInfoSheet() {
  openAboutSheet();
}

function openAboutSheet() {
  openSheet(`
    ${sheetHeader('About Nestiku')}
    <div class="empty"><div class="logo-large"><img src="/assets/icons/icon-128.png" alt=""></div><div><h3 class="card-title">Nestiku</h3><p class="card-text">Personal Startpage</p></div></div>
    ${aboutSheetBody()}
  `);
}

function navigate(route) {
  if (location.hash === '#' + route) handleHashRoute();
  else location.hash = route;
}

function handleHashRoute() {
  if (!state.authenticated || !state.settings) return;
  activeHash = location.hash;
  const route = location.hash.slice(1);
  if (route === 'admin') return renderAdmin();
  state.editingLinks = route === 'edit';
  renderStart();
  if (route === 'profile') openProfileSheet();
}

function signedOut() {
  stopFloating();
  document.documentElement.classList.remove('slim');
  resetApi();
  stopStatus();
  document.documentElement.classList.remove('minimal');
  delete document.documentElement.dataset.background;
  stopDashboard(true);
  state.tabEngine = null;
  resetBookmarks();
  Object.assign(state, { authenticated: false, settings: null, user: null, links: [], activeAdminTab: 'settings' });
  closeSheet(false);
  activeHash = '';
  history.replaceState(null, '', location.pathname);
  renderLogin();
}

async function logout() {
  try {
    await api('/api/logout', { method: 'POST' });
    signedOut();
  } catch (error) {
    if (error.code !== 'AUTH_REQUIRED') toast('Could not sign out. Try again.', 'error');
  }
}
