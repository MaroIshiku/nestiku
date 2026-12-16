import { details } from './navigation.js';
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
  async function inspect(item) {
    if (pending) return;
    pending = scope.inert = true;
    try {
      const { links } = await api('/api/admin/links/history?version=' + encodeURIComponent(item.id));
      if (!scope.isConnected) return;
      const present = new Set(state.links.map((l) => l.url));
      const taken = new Set(state.links.map((l) => l.shortcut).filter(Boolean));
      const missing = links.filter((link) => !present.has(link.url));
      const limit = 200 - state.links.length;
      host.innerHTML = `<form class="form" id="partial-restore">
      <strong>${html(new Date(item.at).toLocaleString('en-GB'))}</strong>
      <p class="support">${missing.length} missing · ${
        links.length - missing.length
      } already present by address · ${limit} spaces left. Current bookmarks stay unchanged.</p>
      <div class="pick-list">${
        missing.map((link, i) =>
          `<label class="device-option"><span>${html(link.title)}
      <span class="support">${html(link.url)}${
            taken.has(link.shortcut) ? ' · Shortcut in use, will be omitted' : ''
          }</span></span>
      <input type="checkbox" value="${i}"></label>`
        ).join('')
      }</div>
      <button class="button filled" type="submit" disabled>Restore selected</button>
      <button class="button text" type="button" data-return>All versions</button></form>`;
      const form = $('#partial-restore'), submit = $('[type=submit]', form);
      const picks = () => $$('input:checked', form).map((c) => missing[Number(c.value)]);
      form.onchange = () => {
        const count = picks().length;
        submit.disabled = !count || count > limit;
        submit.textContent = count > limit ? 'Too many selected' : 'Restore selected (' + count + ')';
      };
      $('[data-return]', form).onclick = () => load('links');
      form.onsubmit = async (e) => {
        e.preventDefault();
        const selected = picks();
        if (pending || !selected.length || selected.length > limit) return;
        pending = scope.inert = true;
        const recovered = selected.map((link) => {
          if (!taken.has(link.shortcut)) return link;
          const copy = { ...link };
          delete copy.shortcut;
          return copy;
        });
        try {
          await api('/api/admin/links', {
            method: 'PUT',
            body: { links: [...state.links, ...recovered], revision: state.linksRevision },
          });
          location.reload();
        } catch (error) {
          pending = scope.inert = false;
          feedback(form, error);
        }
      };
    } catch (error) {
      feedback(scope, error);
    } finally {
      pending = scope.inert = false;
    }
    $('#partial-restore input, [data-return]', host)?.focus();
  }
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
        ${
          kind === 'links'
            ? `<button type="button" class="button text" data-inspect="${i}">Choose bookmarks</button>`
            : ''
        }
        <button type="button" class="button tonal" data-version="${i}">Restore</button></div>`
      ).join('') || 'No previous versions yet.';
      for (const b of $$('[data-inspect]', host)) {
        b.onclick = () =>
          inspect(versions[Number(b.dataset.inspect)]);
      }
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

let timer, generation = 0, caption = '';
export function stopStatus() {
  clearTimeout(timer);
  generation++;
  caption = '';
  state.monitors = null;
}
export function displayStatus() {
  const label = $('#status-caption');
  if (label) {
    label.textContent = caption;
    label.hidden = !caption;
  }
  for (const el of $$('[data-monitor]')) {
    const link = state.links[Number(el.dataset.monitor)];
    const name = (details(link).monitor || link.title).trim().toLowerCase();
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
      const { monitors, checkedAt } = await api('/api/admin/status');
      if (active !== generation) return;
      state.monitors = new Map(monitors);
      caption = 'Kuma · Checked ' +
        new Date(checkedAt || Date.now()).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) +
        ' · Unmatched sites have no badge.';
    } catch {
      if (active !== generation) return;
      state.monitors = null;
      caption = 'Kuma unavailable · Service status unknown.';
    }
    displayStatus();
    timer = setTimeout(check, 60000);
  }
  check();
}
