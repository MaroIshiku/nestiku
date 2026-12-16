import { $, directUrl, field, toast } from './js/dom.js';
import { preference } from './js/theme.js';
import { state } from './js/state.js';
import { deviceKey, favorite, personal, sorted } from './personal.js';
import { feedback } from './actions.js';
import { closeSheet } from './js/sheets.js';

const key = (link) => 'nestiku-target-' + deviceKey(link);
const recentKey = 'nestiku-recents';
export function details(link) {
  try {
    const raw = JSON.parse(preference(key(link)));
    if (!raw) return {};
    return {
      address: typeof raw.address === 'string' ? directUrl(raw.address) : '',
      monitor: typeof raw.monitor === 'string' ? raw.monitor : '',
      image: typeof raw.image === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(raw.image)
        ? raw.image
        : '',
    };
  } catch {
    return {};
  }
}
export function destination(link) {
  return personal.destination === 'alternate' ? details(link).address || link.url : link.url;
}
const positionKey = 'nestiku-favorite-order';
export function favoriteOrder(entries) {
  try {
    const values = JSON.parse(preference(positionKey));
    if (!Array.isArray(values)) return entries;
    const ranks = new Map(values.map((k, i) => [k, i]));
    const rank = (e) => ranks.get(deviceKey(e.link)) ?? values.length;
    return entries.slice().sort((a, b) => rank(a) - rank(b));
  } catch {
    return entries;
  }
}
function bar() {
  return favoriteOrder(sorted(state.links.filter(favorite).map((link) => ({ link }))));
}
export function recentKeys() {
  try {
    const keys = JSON.parse(preference(recentKey));
    return Array.isArray(keys) ? keys.slice(0, 6) : [];
  } catch {
    return [];
  }
}
export function remember(link) {
  if (!personal.recent || !link) return;
  const id = deviceKey(link);
  if (recentKeys()[0] === id) return;
  try {
    localStorage.setItem(recentKey, JSON.stringify([id, ...recentKeys().filter((k) => k !== id)].slice(0, 6)));
    setTimeout(() => window.dispatchEvent(new Event('recentchange')), 0);
  } catch {}
}
export function copyOptions(from, to) {
  const value = preference(key(from));
  if (value && !preference(key(to))) localStorage.setItem(key(to), value);
}
export function targetControls(link) {
  const info = details(link);
  const pins = favorite(link) ? bar() : [];
  return `<details class="device-settings"><summary>On this browser</summary>
    <form class="form" id="local-target">
    ${
    pins.length > 1
      ? `<label class="field"><span class="label">Position in favorites bar</span><input class="input" type="number" inputmode="numeric" name="pinPosition" value="${
        pins.findIndex((e) => e.link === link) + 1
      }" min="1" max="${pins.length}" required></label>`
      : ''
  }
    <p class="support">Alternate addresses and icons stay in this browser profile. Never include passwords.</p>
    ${field('Alternate address', 'alternate', 'url', 'off', false, info.address || '', 'https://…')}
    ${
    state.statusAvailable
      ? field('Kuma monitor name', 'monitor', 'text', 'off', false, info.monitor || '', link.title)
      : ''
  }
    <label class="field"><span class="label">Local icon · PNG, WebP or JPEG up to 2 MB</span><input type="file" class="input" name="picture" accept="image/png,image/webp,image/jpeg"></label>
    <img alt="Local icon preview" width="48" height="48" ${info.image ? 'src="' + info.image + '"' : 'hidden'}>
    <button class="button tonal" type="submit">Save on this browser</button>
    <button class="button text" type="button" data-clear-target>Remove local address and icon</button></form></details>`;
}
async function resize(file) {
  if (file.size > 2e6 || !['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
    throw new Error('Choose a supported image under 2 MB.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 24000000) throw new Error('Choose an image under 24 megapixels.');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const scale = 96 / Math.max(bitmap.width, bitmap.height), w = bitmap.width * scale, h = bitmap.height * scale;
    canvas.getContext('2d').drawImage(bitmap, (96 - w) / 2, (96 - h) / 2, w, h);
    return canvas.toDataURL('image/png');
  } finally {
    bitmap.close();
  }
}
export function bindTarget(link, refresh) {
  const form = $('#local-target');
  let image = details(link).image || '';
  const display = $('img', form), pick = form.elements.picture, submit = $('[type=submit]', form);
  pick.onchange = async () => {
    const file = pick.files[0];
    if (!file) {
      submit.disabled = false;
      return;
    }
    submit.disabled = true;
    try {
      const data = await resize(file);
      if (!form.isConnected || pick.files[0] !== file) return;
      display.src = image = data;
      display.hidden = false;
    } catch (error) {
      if (form.isConnected && pick.files[0] === file) feedback(form, error);
    } finally {
      if (pick.files[0] === file) submit.disabled = false;
    }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const raw = form.elements.alternate.value.trim();
    const address = raw ? directUrl(raw) : '';
    if (raw && (!address || address.length > 2048)) {
      return feedback(form, new Error('Use an HTTP or HTTPS address without credentials.'));
    }
    const monitor = form.elements.monitor?.value.trim() ?? details(link).monitor ?? '';
    try {
      const rank = form.elements.pinPosition;
      if (rank && rank.value !== rank.defaultValue) {
        const ids = bar().map((e) => deviceKey(e.link));
        const start = ids.indexOf(deviceKey(link));
        if (start < 0 || ids.length !== Number(rank.max)) throw new Error('Favorites changed. Reopen this menu.');
        ids.splice(Number(rank.value) - 1, 0, ...ids.splice(start, 1));
        localStorage.setItem(positionKey, JSON.stringify(ids));
      }
      if (address || image || monitor) localStorage.setItem(key(link), JSON.stringify({ address, image, monitor }));
      else localStorage.removeItem(key(link));
      closeSheet();
      refresh();
      toast(
        address && personal.destination !== 'alternate'
          ? 'Saved. Enable alternate addresses in Start page.'
          : 'Device options saved.',
      );
    } catch (error) {
      feedback(form, error.name === 'Error' ? error : new Error('Browser storage is full or unavailable.'));
    }
  };
  $('[data-clear-target]', form).onclick = () => {
    if (!window.confirm('Remove this bookmark’s local address, icon and monitor mapping?')) return;
    try {
      localStorage.removeItem(key(link));
      closeSheet();
      refresh();
    } catch (e) {
      feedback(form, e);
    }
  };
}
