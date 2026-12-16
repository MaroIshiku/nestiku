import { $, $$, escapeHTML as html, field, selectField, toast } from './js/dom.js';
import { preference } from './js/theme.js';
import { closeSheet, openSheet, sheetHeader } from './js/sheets.js';
import { feedback } from './actions.js';
import { state } from './js/state.js';

const key = 'nestiku-personal-v1';
const defaults = {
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
  const hero = $('.hero');
  if (!dashboard || !hero) return;
  if (personal.order === 'links') dashboard.append(hero);
  else dashboard.prepend(hero);
  const summary = $('.summary-row', hero);
  if (personal.order === 'search') hero.append(summary);
  else hero.prepend(summary);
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
    ${choice('order', 'Show first', [['today', 'Clock and weather'], ['search', 'Search'], ['links', 'Bookmarks']])}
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
    <label class="field"><span class="label">Photo · up to 6 MB</span><input class="input" type="file" accept="image/png,image/jpeg,image/webp"></label>
    <button class="button tonal" type="button" data-clear>Remove photo</button></div>
    <details class="device-settings"><summary>Search shortcuts</summary>
      <p class="card-text">!yt YouTube · !wiki Wikipedia · !gh GitHub</p>
      <div data-providers></div>
      <form class="form" id="provider-form">
      ${field('Shortcut without !', 'alias', 'text', 'off', true, '', 'books')}
      ${field('Search address with {q}', 'template', 'text', 'off', true, '', 'https://example.org/search?q={q}')}
      <button class="button tonal">Add shortcut</button></form></details>
    <button type="button" class="button text" data-reset>Reset device favorites</button>
    <button type="button" class="button filled" data-done>Done</button></div>`,
    { onBack: back },
  );
  const scope = $('#personal');
  function change(patch) {
    try {
      const choosingPhoto = $('[name=background]', scope).value === 'photo' && patch.background === undefined;
      savePersonal(patch);
      $('[data-error]', scope)?.remove();
      $('[data-photo]', scope).hidden = !choosingPhoto && personal.background !== 'photo';
      refresh();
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
  const input = $('input[type=file]', scope);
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
  function list() {
    $('[data-providers]', scope).innerHTML = personal.providers.map(([name], i) =>
      `<button type="button" data-remove-provider="${i}" class="button text">Remove !${html(name)}</button>`
    ).join('');
    for (const b of $$('[data-remove-provider]', scope)) {
      b.onclick = () => {
        const name = personal.providers[Number(b.dataset.removeProvider)]?.[0];
        readPersonal();
        if (change({ providers: personal.providers.filter((pair) => pair[0] !== name) })) list();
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
      if ([...providers, ...personal.providers].some((p) => p[0] === alias)) {
        throw new Error('Shortcut already in use.');
      }
      if (change({ providers: [...personal.providers, [alias, url]] })) {
        form.reset();
        list();
      }
    } catch (err) {
      feedback(form, err);
    }
  };
  $('[data-reset]', scope).onclick = () => {
    if (change({ pins: {} })) toast('Using shared favorites.');
  };
  $('[data-done]', scope).onclick = () => closeSheet();
}
