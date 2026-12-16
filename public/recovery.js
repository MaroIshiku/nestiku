import { $, $$, escapeHTML as html } from './js/dom.js';
import { openSheet, sheetHeader } from './js/sheets.js';
import { state } from './js/state.js';
import { feedback } from './actions.js';
import { api } from './js/api.js';

export function recovery(back) {
  let pending = false;
  openSheet(
    `${sheetHeader('Restore', { back: true })}
    <div id="versions" class="form"><p class="card-text">Nestiku saves the last ten versions of each list on this server. Restoring replaces only the selected data. The current version will be saved first.</p>
    <div class="segmented"><button type="button" data-kind="links">Bookmarks</button><button type="button" data-kind="settings">Settings</button></div>
    <div data-versions role="status"></div>
    <p class="support">Account, passwords, device preferences and image files are excluded. Keep a separate backup of your data directory.</p></div>`,
    { onBack: back, dismiss: () => !pending },
  );
  const scope = $('#versions'), host = $('[data-versions]', scope);
  let current;
  async function load(kind) {
    current = kind;
    for (const b of $$('[data-kind]', scope)) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    host.textContent = 'Loading…';
    try {
      const { versions } = await api('/api/admin/' + kind + '/history');
      if (!scope.isConnected || current !== kind) return;
      host.innerHTML = versions.map((v, i) =>
        `<div class="session-row"><div><strong>${
          html(new Date(v.at).toLocaleString('en-GB'))
        }</strong><span class="support">${html(v.summary)}</span></div>
        <button type="button" class="button tonal" data-version="${i}">Restore</button></div>`
      ).join('') || 'No previous versions yet.';
      for (const b of $$('[data-version]', host)) {
        b.onclick = async () => {
          const item = versions[Number(b.dataset.version)];
          if (
            pending ||
            !window.confirm(
              'Replace current ' + (kind === 'links' ? 'bookmarks' : 'settings') + ' with the version from ' +
                new Date(item.at).toLocaleString('en-GB') + '?',
            )
          ) {
            return;
          }
          pending = scope.inert = true;
          try {
            await api('/api/admin/' + kind, {
              method: 'PUT',
              body: { revision: state[kind + 'Revision'], restore: item.id },
            });
            location.reload();
          } catch (error) {
            pending = scope.inert = false;
            feedback(scope, error);
          }
        };
      }
    } catch (error) {
      if (current === kind) {
        host.replaceChildren();
        feedback(scope, error);
      }
    }
  }
  for (const b of $$('[data-kind]', scope)) b.onclick = () => load(b.dataset.kind);
  load('links');
}

let timer, generation = 0;
export function stopStatus() {
  clearTimeout(timer);
  generation++;
  state.monitors = null;
}
export function displayStatus() {
  for (const el of $$('[data-monitor]')) {
    const name = state.links[Number(el.dataset.monitor)]?.title.trim().toLowerCase();
    const status = state.monitors?.get(name);
    el.hidden = !status;
    el.textContent = status || '';
    el.dataset.health = status || '';
  }
}
export function startStatus(enabled) {
  stopStatus();
  displayStatus();
  if (!enabled || !state.statusAvailable) return;
  const active = generation;
  async function check() {
    if (active !== generation) return;
    if (document.hidden) {
      timer = setTimeout(check, 30000);
      return;
    }
    try {
      const { monitors } = await api('/api/admin/status');
      if (active !== generation) return;
      state.monitors = new Map(monitors);
    } catch {
      if (active !== generation) return;
      state.monitors = null;
    }
    displayStatus();
    timer = setTimeout(check, 60000);
  }
  check();
}
