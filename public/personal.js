import { $, $$, escapeHTML as html, field, selectField, toast } from './js/dom.js';
import { preference } from './js/theme.js';
import { closeSheet, openSheet, sheetHeader } from './js/sheets.js';
import { feedback } from './actions.js';
import { state } from './js/state.js';

import { arrange, bindPreview, previewSettings, studioDefaults } from './studio.js';

const key = 'nestiku-personal-v1';
const defaults = {
  ...studioDefaults,
  shelf: false,
  sections: false,
  minimal: false,
  status: false,
  sort: 'shared',
  size: 'normal',
  background: 'soft',
  order: 'today',
  pins: {},
  providers: [],
};
export const personal = structuredClone(defaults);

export function readPersonal() {
  let saved;
  try {
    saved = JSON.parse(preference(key));
  } catch {}
  Object.assign(personal, structuredClone(defaults));
  for (const [name, value] of Object.entries(defaults)) {
    if (typeof value !== 'object' && typeof saved?.[name] === typeof value) personal[name] = saved[name];
  }
  if (Array.isArray(saved?.providers)) {
    personal.providers = saved.providers.filter((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((s) => typeof s === 'string')) return false;
      try {
        validateProvider(...pair);
        return true;
      } catch {
        return false;
      }
    });
  }
  if (saved?.pins && typeof saved.pins === 'object') {
    personal.pins = Object.fromEntries(
      Object.entries(saved.pins).filter(([id, value]) =>
        /^[a-z0-9]+-[a-z0-9]+$/.test(id) && typeof value === 'boolean'
      ),
    );
  }
}
export function savePersonal(patch) {
  readPersonal();
  const next = { ...personal, ...patch };
  localStorage.setItem(key, JSON.stringify(next));
  Object.assign(personal, next);
}

// Avoid storing private bookmark URLs or titles in device preferences.
export function deviceKey(link) {
  let a = 2166136261, b = 5381;
  for (const c of link.url + '\n' + link.title) {
    a = Math.imul(a ^ c.codePointAt(0), 16777619);
    b = Math.imul(b, 33) ^ c.codePointAt(0);
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}
export function favorite(link) {
  return personal.pins[deviceKey(link)] ?? Boolean(link.pinned);
}
export function localPin(link, value) {
  readPersonal();
  const pins = { ...personal.pins };
  if (value === undefined) delete pins[deviceKey(link)];
  else pins[deviceKey(link)] = value;
  savePersonal({ pins });
}
export function sorted(entries) {
  if (personal.sort === 'title') {
    return entries.slice().sort((a, b) => a.link.title.localeCompare(b.link.title, 'en', { numeric: true }));
  }
  if (personal.sort === 'pins') {
    return entries.slice().sort((a, b) => Number(favorite(b.link)) - Number(favorite(a.link)));
  }
  return entries;
}

export function paintDevice() {
  const root = document.documentElement;
  root.dataset.tiles = personal.size;
  root.dataset.background = personal.background;
  root.classList.toggle('minimal', personal.minimal);
  const dashboard = $('.dashboard');
  if (!dashboard) return;
  arrange(root, personal);
  const photo = personal.background === 'photo' && preference('nestiku-wallpaper');
  if (photo && /^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(photo)) {
    dashboard.style.setProperty('--photo', 'url("' + photo + '")');
  } else dashboard.style.removeProperty('--photo');
}

export const providers = [
  ['yt', 'https://www.youtube.com/results?search_query={q}'],
  ['wiki', 'https://en.wikipedia.org/wiki/Special:Search?search={q}'],
  ['gh', 'https://github.com/search?q={q}'],
];

export function validateProvider(alias, template) {
  if (!/^[a-z0-9_-]{1,16}$/.test(alias)) throw new Error('Use 1–16 letters, numbers, underscores or hyphens.');
  let url;
  try {
    url = new URL(template);
  } catch {}
  if (
    !url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
    !/^https?:\/\/[^/?#{}]+[/?#]/i.test(template) || template.split('{q}').length !== 2
  ) {
    throw new Error('Use an HTTP or HTTPS address with one {q} in the path or query. Do not include credentials.');
  }
}
export function shortcutSearch(input, extra = personal.providers) {
  if (!input.startsWith('!')) return null;
  const match = input.match(/^!([a-z0-9_-]+)\s+(.+)$/i);
  if (!match) throw new Error('Try !yt music, !wiki travel or !gh nestiku.');
  const alias = match[1].toLowerCase();
  const provider = [...providers, ...extra].find((item) => item[0] === alias);
  if (!provider) throw new Error('Unknown search shortcut. Configure it under Profile → Start page.');
  validateProvider(alias, provider[1]);
  return provider[1].replace('{q}', encodeURIComponent(match[2].trim()));
}

async function makeWallpaper(file) {
  if (!['image/jpeg', 'image/webp', 'image/png'].includes(file.type) || file.size > 6000000) {
    throw new Error('Choose a JPEG, PNG or WebP up to 6 MB.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 24000000) throw new Error('Choose a photo under 24 megapixels.');
    const ratio = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    bitmap.close();
  }
}

export function personalize(back, refresh) {
  const choice = (name, label, values) => selectField(label, name, values, personal[name]);
  const toggle = (name, label) =>
    `<label class="device-option">${label}<input type="checkbox" name="${name}" ${
      personal[name] ? 'checked' : ''
    }></label>`;
  openSheet(
    `${sheetHeader('Start page', { back: true })}
    <div id="personal" class="form">
    <p class="card-text">Changes apply only to this browser. Anyone using it can access stored preferences and photos.</p>
    ${previewSettings(personal, choice, toggle)}
    ${
      choice('order', 'Show first', [['today', 'Clock and weather'], ['search', 'Search'], ['links', 'Bookmarks'], [
        'custom',
        'Custom order',
      ]])
    }
    ${
      choice('sort', 'Bookmark order', [['shared', 'Shared order'], ['title', 'Title A–Z'], [
        'pins',
        'Favorites first',
      ]])
    }
    ${choice('size', 'Tile size', [['small', 'Small'], ['normal', 'Standard'], ['large', 'Large']])}
    <div class="settings-group">
      ${toggle('shelf', 'Favorites bar')}
      ${toggle('sections', 'Collapsible groups')}
      ${toggle('minimal', 'Minimal view')}
      ${state.statusAvailable ? toggle('status', 'Show service status') : ''}
    </div>
    ${
      choice('background', 'Background', [['soft', 'Soft glow'], ['plain', 'Solid'], ['dawn', 'Sunrise'], [
        'photo',
        'Local photo',
      ]])
    }
    <div data-photo class="form">
    ${choice('dim', 'Shade', [['0', 'None'], ['0.2', 'Light'], ['0.45', 'Medium'], ['0.65', 'Strong']])}
    ${choice('focal', 'Photo focus', [['top', 'Top'], ['center', 'Center'], ['bottom', 'Bottom']])}
    <label class="field"><span class="label">Photo · up to 6 MB</span><input class="input" type="file" accept="image/png,image/jpeg,image/webp"></label>
    <button class="button tonal" type="button" data-clear>Remove photo</button></div>
    <details class="device-settings"><summary>Search shortcuts</summary>
      <p class="card-text">!yt YouTube · !wiki Wikipedia · !gh GitHub</p>
      <div data-providers></div>
      <form class="form" id="provider-form">
      ${field('Shortcut without !', 'alias', 'text', 'off', true, '', 'books')}
      ${field('Search address with {q}', 'template', 'text', 'off', true, '', 'https://example.org/search?q={q}')}
      <button class="button tonal">Add shortcut</button></form></details>
    <details class="device-settings"><summary>Layout backup &amp; reset</summary><div class="form">
      <p class="support">Only the layout, card options and color overrides from Start page are included. Photos, addresses, favorites and searches stay private.</p>
      <button type="button" class="button tonal" data-save-layout>Export layout</button>
      <label class="field"><span class="label">Import a Nestiku layout file</span><input type="file" accept=".json" data-load-layout class="input"></label>
      <button type="button" class="button text" data-default-layout>Reset layout and colors</button>
      <button type="button" class="button text" data-clear-targets>Clear local addresses, icons and monitor names</button>
    </div></details>
    <button type="button" class="button text" data-reset>Reset device favorites</button>
    <button type="button" class="button filled" data-done>Done</button></div>`,
    { onBack: back },
  );
  const scope = $('#personal');
  function change(patch) {
    try {
      const choosingPhoto = $('[name=background]', scope).value === 'photo' && patch.background === undefined;
      savePersonal(patch);
      if (patch.resume === false) localStorage.removeItem('nestiku-last-view');
      $('[data-error]', scope)?.remove();
      $('[data-photo]', scope).hidden = !choosingPhoto && personal.background !== 'photo';
      refresh(patch);
      return true;
    } catch (error) {
      feedback(scope, new Error('Could not save your device preferences. Check browser storage.'));
      return false;
    }
  }
  $('[data-photo]', scope).hidden = personal.background !== 'photo';
  for (const control of $$('select, input[type=checkbox]', scope)) {
    control.onchange = () => {
      const field = control.type === 'checkbox' ? 'checked' : 'value';
      if (control.name === 'background' && control.value === 'photo' && !preference('nestiku-wallpaper')) {
        $('[data-photo]', scope).hidden = false;
        return;
      }
      if (!change({ [control.name]: control[field] })) control[field] = personal[control.name];
    };
  }
  bindPreview(scope, personal, change, defaults);
  $('[data-clear-targets]', scope).onclick = () => {
    if (!window.confirm('Delete local addresses, icons and monitor names for all bookmarks in this browser?')) return;
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith('nestiku-target-')) localStorage.removeItem(key);
      change({ destination: 'default' });
      $('[name=destination]', scope).value = personal.destination;
      toast('Local bookmark options cleared.');
    } catch (error) {
      feedback(scope, error);
    }
  };
  const input = $('[data-photo] input[type=file]', scope);
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const data = await makeWallpaper(file);
      if (!scope.isConnected || input.files[0] !== file || $('[name=background]', scope).value !== 'photo') return;
      localStorage.setItem('nestiku-wallpaper', data);
      change({ background: 'photo' });
    } catch (err) {
      $('[name=background]', scope).value = personal.background;
      $('[data-photo]', scope).hidden = personal.background !== 'photo';
      feedback(
        scope,
        new Error('Could not save this photo. Try a smaller JPEG, PNG or WebP and check browser storage.'),
      );
    }
  };
  $('[data-clear]', scope).onclick = () => {
    try {
      localStorage.removeItem('nestiku-wallpaper');
    } catch (err) {
      return feedback(scope, err);
    }
    input.value = '';
    if (change({ background: 'soft' })) $('[name=background]', scope).value = 'soft';
  };
  const form = $('#provider-form');
  let editing;
  function list() {
    $('[data-providers]', scope).innerHTML = personal.providers.map(([name], i) =>
      `<div><button type="button" data-edit-provider="${i}" class="button tonal">Edit !${html(name)}</button>
        <button type="button" data-remove-provider="${i}" class="button text">Remove !${html(name)}</button></div>`
    ).join('');
    for (const b of $$('[data-edit-provider]', scope)) {
      b.onclick = () => {
        editing = personal.providers[Number(b.dataset.editProvider)];
        [form.elements.alias.value, form.elements.template.value] = editing;
        $('button', form).textContent = 'Update shortcut';
        form.elements.alias.focus();
      };
    }
    for (const b of $$('[data-remove-provider]', scope)) {
      b.onclick = () => {
        const name = personal.providers[Number(b.dataset.removeProvider)]?.[0];
        readPersonal();
        if (change({ providers: personal.providers.filter((pair) => pair[0] !== name) })) {
          if (editing?.[0] === name) {
            editing = undefined;
            form.reset();
            $('button', form).textContent = 'Add shortcut';
          }
          list();
        }
      };
    }
  }
  list();
  form.onsubmit = (e) => {
    e.preventDefault();
    const alias = form.elements.alias.value.trim().toLowerCase(), url = form.elements.template.value.trim();
    try {
      readPersonal();
      validateProvider(alias, url);
      if (editing && !personal.providers.some(([name, t]) => name === editing[0] && t === editing[1])) {
        throw new Error('Shortcut changed in another tab. Reopen Start page.');
      }
      const remaining = personal.providers.filter(([key]) => key !== editing?.[0]);
      if ([...providers, ...remaining].some((p) => p[0] === alias)) {
        throw new Error('Shortcut already in use.');
      }
      if (change({ providers: [...remaining, [alias, url]] })) {
        editing = undefined;
        $('button', form).textContent = 'Add shortcut';
        form.reset();
        list();
      }
    } catch (err) {
      feedback(form, err);
    }
  };
  $('[data-reset]', scope).onclick = () => {
    try {
      localStorage.removeItem('nestiku-favorite-order');
      if (change({ pins: {} })) toast('Using shared favorites.');
    } catch (e) {
      feedback(scope, e);
    }
  };
  $('[data-done]', scope).onclick = () => closeSheet();
}
