import { preference, storePreference } from './js/theme.js';
import { $, $$, selectField } from './js/dom.js';

const layouts = [['center', 'Centered'], ['split', 'Side by side'], ['wide', 'Wide desktop']];
const options = [
  ['adaptive', 'Adaptive columns', 'Fit up to six bookmarks across'],
  ['clock', 'Show clock', ''],
  ['greeting', 'Show greeting', ''],
  ['newTab', 'Open bookmarks in a new tab', ''],
];

export function preferences() {
  const saved = preference('nestiku-layout');
  return {
    layout: layouts.some(([key]) => key === saved) ? saved : 'center',
    adaptive: preference('nestiku-adaptive') !== 'false',
    clock: preference('nestiku-clock') !== 'false',
    greeting: preference('nestiku-greeting') !== 'false',
    newTab: preference('nestiku-newTab') === 'true',
  };
}

export function applyDeviceOptions(settings) {
  const root = document.documentElement;
  root.dataset.layout = settings.layout;
  for (const [key] of options) root.dataset[key] = String(settings[key]);
  for (const anchor of $$('a[data-index],a[data-favorite]')) anchor.target = settings.newTab ? '_blank' : '_self';
}

export function deviceControls() {
  const current = document.documentElement.dataset;
  return `<details class="device-settings">
    <summary>Customize this device</summary>
    <div class="form">
      ${selectField('Start page layout', 'deviceLayout', layouts, current.layout)}
      ${
    options.map(([key, label, help]) =>
      `<label class="device-option">
        <span>${label}${help ? `<span class="support">${help}</span>` : ''}</span>
        <input type="checkbox" data-pref="${key}" ${current[key] === 'true' ? 'checked' : ''}>
      </label>`
    ).join('')
  }
    </div>
  </details>`;
}

export function bindDeviceOptions(panel) {
  const layout = $('[name=deviceLayout]', panel);
  const fields = $$('[data-pref]', panel);
  const update = () => {
    const settings = { layout: layout.value };
    for (const field of fields) settings[field.dataset.pref] = field.checked;
    for (const [key, value] of Object.entries(settings)) storePreference('nestiku-' + key, String(value));
    applyDeviceOptions(settings);
  };
  layout.onchange = update;
  for (const field of fields) field.onchange = update;
}
