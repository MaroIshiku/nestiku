import { $, $$, toast } from './js/dom.js';
import { icon } from './js/icons.js';
import { MODE_LABELS, THEME_LABELS } from './js/state.js';
import { state } from './js/state.js';
import { feedback } from './actions.js';

const parts = { today: 'Clock & date', weather: 'Weather', search: 'Search', links: 'Bookmarks' };
const layouts = {
  today: ['today', 'weather', 'search', 'links'],
  search: ['search', 'today', 'weather', 'links'],
  links: ['links', 'today', 'weather', 'search'],
};
const presets = {
  Phone: {
    order: 'search',
    size: 'small',
    shortHeader: true,
    shelf: true,
    sections: true,
    showDomain: false,
    showGroup: false,
    favoriteStyle: 'strip',
    quickSearch: true,
  },
  Desktop: {
    order: 'today',
    size: 'normal',
    shortHeader: false,
    shelf: true,
    sections: true,
    showDomain: true,
    showGroup: false,
    favoriteStyle: 'strip',
  },
  'Wall display': {
    order: 'today',
    size: 'large',
    shortHeader: true,
    shelf: true,
    sections: false,
    showGroup: false,
    showDomain: false,
    favoriteStyle: 'grid',
    showSearch: false,
  },
};
export const studioDefaults = {
  shortHeader: false,
  shortEditor: false,
  localTheme: 'shared',
  localMode: 'shared',
  showStar: true,
  showDate: true,
  showWeather: true,
  showSearch: true,
  showDomain: true,
  showGroup: true,
  quickSearch: true,
  showActions: false,
  favoriteStyle: 'strip',
  clockFormat: '24',
  dateStyle: 'numeric',
  dim: '0',
  focal: 'center',
  searchMode: 'web',
  recent: false,
  resume: false,
  stack: 'today,weather,search,links',
  destination: 'default',
  localView: 'shared',
  startFolded: false,
};
function order(p) {
  const custom = p.stack.split(',');
  return p.order === 'custom' && custom.length === 4 && Object.keys(parts).every((k) => custom.includes(k))
    ? custom
    : Object.hasOwn(layouts, p.order)
    ? layouts[p.order]
    : layouts.today;
}

export function previewSettings(p, choice, toggle) {
  return `<details class="device-settings design-tools">
  <summary>Layout &amp; preview</summary>
  <div class="form"><div class="presets">${
    Object.keys(presets).map((n) => `<button type="button" class="button tonal" data-preset-name="${n}">${n}</button>`)
      .join('')
  }</div>
  <p class="support">Apply a preset or move sections. Changes are saved on this browser.</p>
  <div data-preview-layout aria-label="Layout preview"></div>
  <button type="button" data-undo-layout class="button text">Restore opening layout</button>
  ${toggle('shortHeader', 'Slim header')}
  ${
    choice('localTheme', 'Color on this browser', [
      ['shared', 'Shared color'],
      ...state.themes.map((t) => [t, THEME_LABELS[t] || t]),
    ])
  }
  ${
    choice('localMode', 'Mode on this browser', [
      ['shared', 'Shared mode'],
      ...state.modes.map((t) => [t, MODE_LABELS[t] || t]),
    ])
  }
  <p class="support">Clock and greeting visibility follow Appearance → Customize this device.</p>
  ${toggle('showDate', 'Show date')}
  ${toggle('showWeather', 'Show weather panel')}
  ${toggle('showSearch', 'Show search')}
  ${toggle('quickSearch', 'Floating search when out of view')}
  ${choice('clockFormat', 'Clock', [['24', '24 hours'], ['12', '12 hours']])}
  ${
    choice('dateStyle', 'Date', [['numeric', 'Wednesday, 16.12.2026'], ['long', 'Wednesday, 16 December'], [
      'short',
      'Wed, 16 Dec',
    ]])
  }
  </div></details>
  <details class="device-settings design-tools"><summary>Cards &amp; groups</summary><div class="form">
  ${
    choice('localView', 'On this browser', [['shared', 'Shared view'], ['grid', 'Always icons'], [
      'list',
      'Always list',
    ]])
  }
  ${choice('favoriteStyle', 'Favorite display', [['strip', 'Single row'], ['grid', 'Small grid']])}
  ${toggle('shortEditor', 'Compact bookmark editor')}
  ${toggle('showStar', 'Show favorite stars')}
  ${toggle('showDomain', 'Show site addresses')}
  ${toggle('showGroup', 'Show group on each card')}
  ${toggle('showActions', 'Show quick action buttons')}
  ${toggle('startFolded', 'Start new groups collapsed')}
  ${toggle('resume', 'Remember last filter and page')}
  ${toggle('recent', 'Recent bookmarks on this browser')}
  <button type="button" class="button text" data-clear-recent>Clear recent bookmarks</button>
  ${
    choice('destination', 'Open links with', [['default', 'Shared addresses'], [
      'alternate',
      'Alternate addresses when set',
    ]])
  }
  <p class="support">Use Quick actions on a bookmark to set a second address or a local icon. Browser data is accessible to anyone using this profile.</p>
  </div></details>
  ${
    choice('searchMode', 'Search behavior', [['web', 'Web search by default'], [
      'first',
      'Open exact local matches first',
    ], ['only', 'Local bookmarks only']])
  }`;
}
function appearance(p) {
  const keys = [...Object.keys(studioDefaults), 'order', 'shelf', 'sections', 'size', 'sort', 'minimal'];
  return Object.fromEntries(
    keys.filter((k) => !['recent', 'resume', 'destination', 'searchMode'].includes(k)).map((k) => [k, p[k]]),
  );
}
function hidden(p, k) {
  return (k === 'today' && document.documentElement.dataset.greeting === 'false' &&
    document.documentElement.dataset.clock === 'false' && !p.showDate) ||
    (k === 'search' && !p.showSearch) ||
    ((k === 'today' || k === 'weather') && p.minimal) ||
    (k === 'weather' && (!p.showWeather || !state.settings.weather?.enabled));
}
export function bindPreview(scope, p, change, defaults) {
  const original = appearance(p);
  const box = $('[data-preview-layout]', scope);
  function show() {
    const labels = order(p);
    box.innerHTML = labels.map((k, i) =>
      `<div class="preview-row" data-preview-part="${k}">
 <span class="preview-sample" data-shape="${k}" aria-hidden="true">${
        k === 'today' ? '08:25' : k === 'links' ? icon('grid') : k === 'weather' ? '14°' : icon('search')
      }</span>
 <span>${parts[k]}${hidden(p, k) ? ' · hidden' : ''}</span>
 <button type="button" class="icon-button" data-step="-1" aria-label="Move ${parts[k]} up" ${
        !i ? 'disabled' : ''
      }>↑</button>
 <button type="button" class="icon-button" data-step="1" aria-label="Move ${parts[k]} down" ${
        i === 3 ? 'disabled' : ''
      }>↓</button></div>`
    ).join('');
  }
  function apply(patch) {
    if (!change(patch)) return;
    for (const c of $$('select,input[type=checkbox]', scope)) {
      if (c.name in patch) c[c.type === 'checkbox' ? 'checked' : 'value'] = p[c.name];
    }
    show();
  }
  box.onclick = (e) => {
    const b = e.target.closest('button[data-step]');
    if (!b) return;
    const k = b.closest('[data-preview-part]').dataset.previewPart;
    const labels = [...order(p)], i = labels.indexOf(k), j = i + Number(b.dataset.step);
    if (j < 0 || j >= labels.length) return;
    [labels[i], labels[j]] = [labels[j], labels[i]];
    apply({ stack: labels.join(','), order: 'custom' });
    box.querySelector('[data-preview-part="' + k + '"] button:not(:disabled)')?.focus();
  };
  for (const b of $$('[data-preset-name]', scope)) {
    b.onclick = () => apply({ showSearch: true, minimal: false, ...presets[b.dataset.presetName] });
  }
  $('[data-undo-layout]', scope).onclick = () => apply(original);
  $('[data-clear-recent]', scope).onclick = () => {
    try {
      localStorage.removeItem('nestiku-recents');
      change({ recent: false });
      $('[name=recent]', scope).checked = false;
      toast('Cleared recent bookmarks.');
    } catch (e) {
      feedback(scope, e);
    }
  };
  $('[data-save-layout]', scope).onclick = () => {
    const blob = new Blob([JSON.stringify({ format: 'nestiku-layout-v1', layout: appearance(p) }, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'nestiku-layout.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('[data-default-layout]', scope).onclick = () => {
    if (window.confirm('Reset this browser’s layout, card options and color overrides?')) apply(appearance(defaults));
  };
  const upload = $('[data-load-layout]', scope);
  upload.onchange = async () => {
    const file = upload.files[0];
    if (!file) return;
    try {
      if (file.size > 16384) throw new Error();
      const raw = JSON.parse(await file.text());
      if (!scope.isConnected || upload.files[0] !== file) return;
      if (raw.format !== 'nestiku-layout-v1') throw new Error();
      const patch = raw.layout;
      const allowed = appearance(defaults);
      if (!patch || Object.keys(patch).length !== Object.keys(allowed).length) throw new Error();
      for (const [key, base] of Object.entries(allowed)) {
        const value = patch[key];
        if (typeof base !== typeof value) throw new Error();
        if (key === 'stack') {
          const keys = value.split(',');
          if (keys.length !== 4 || !Object.keys(parts).every((k) => keys.includes(k))) throw new Error();
        } else if (
          typeof base === 'string' &&
          ![...$('select[name="' + key + '"]', scope).options].some((o) => o.value === value)
        ) throw new Error();
      }
      if (window.confirm('Apply this layout on this browser? Bookmarks and search settings stay unchanged.')) {
        apply(patch);
      }
    } catch {
      feedback(scope, new Error('Choose a valid Nestiku layout file.'));
    } finally {
      if (upload.files[0] === file) upload.value = '';
    }
  };
  scope.addEventListener('change', show);
  show();
}

let observer;
export function stopFloating() {
  observer?.disconnect();
  observer = null;
  $('#floating-search')?.remove();
}
export function arrange(root, p) {
  stopFloating();
  const dashboard = $('.dashboard'), hero = $('.hero:not([data-widget])');
  if (!dashboard || !hero) return;
  root.classList.toggle('slim', p.shortHeader);
  const summary = $('.summary-row'), today = $('.today'), weather = $('#outlook'), retry = $('#retry-weather');
  const search = $('#search-form'), hint = $('.search-hint'), links = $('#bookmarks');
  // Move the existing nodes, preserving their keyboard order and event handlers.
  const wrappers = $$('[data-widget]', dashboard);
  summary.prepend(today);
  if (weather) summary.append(weather, retry);
  hero.append(summary, search, hint);
  wrappers.forEach((w) => w.remove());
  $('#date').hidden = !p.showDate;
  $('.welcome').hidden = root.dataset.greeting === 'false' && !p.showDate;
  today.hidden = hidden(p, 'today');
  if (weather) {
    weather.hidden = hidden(p, 'weather');
    if (weather.hidden) {
      retry.hidden = true;
      weather.open = false;
    }
  }
  summary.hidden = hidden(p, 'today') && hidden(p, 'weather');
  search.hidden = hidden(p, 'search');
  const local = p.searchMode === 'only';
  search.dataset.localOnly = String(local);
  $('.engine-picker', search).hidden = local;
  $('#search-input').placeholder = local ? 'Find a bookmark' : 'Search or URL';
  $('#search-input').setAttribute(
    'aria-label',
    local ? 'Search local bookmarks only' : 'Search bookmarks, the web or enter a URL',
  );
  $('.search-hint').textContent = local
    ? 'Local only · Select a bookmark or type its exact name.'
    : '/ Focus search · ↑ ↓ Select · Enter Open';
  hint.hidden = search.hidden;
  hero.hidden = (summary.hidden && search.hidden) || p.order === 'custom';
  dashboard.dataset.stack = p.order === 'custom' ? 'custom' : 'standard';
  dashboard.dataset.domains = String(p.showDomain);
  dashboard.dataset.labels = String(p.showGroup);
  dashboard.style.setProperty('--photo-shade', Math.max(0, Math.min(0.8, Number(p.dim) || 0)));
  dashboard.style.setProperty('--photo-focus', ['top', 'center', 'bottom'].includes(p.focal) ? p.focal : 'center');
  if (p.order === 'custom') {
    for (const k of order(p)) {
      if (k === 'links') {
        dashboard.append(links);
        continue;
      }
      if (hidden(p, k)) continue;
      const panel = document.createElement('section');
      panel.className = 'hero hero-card widget';
      panel.dataset.widget = k;
      panel.setAttribute('aria-label', parts[k]);
      if (k === 'today') panel.append(today);
      if (k === 'weather') panel.append(weather, retry);
      if (k === 'search') panel.append(search, hint);
      dashboard.append(panel);
    }
  } else {
    if (p.order === 'links') dashboard.append(hero);
    else dashboard.prepend(hero);
    if (p.order === 'search') hero.append(summary);
  }
  if (!p.quickSearch || search.hidden || !window.IntersectionObserver) return;
  const jump = document.createElement('button');
  jump.id = 'floating-search';
  jump.type = 'button';
  jump.className = 'button filled';
  jump.setAttribute('aria-label', 'Jump to search');
  jump.innerHTML = icon('search');
  jump.hidden = true;
  jump.onclick = () => {
    const old = window.scrollY;
    search.scrollIntoView({ block: 'center' });
    const input = $('#search-input');
    input.focus({ preventScroll: true });
    const returnToCards = (e) => {
      if (e.key === 'Escape' && !input.value) {
        input.blur();
        window.scrollTo(0, old);
      }
    };
    input.addEventListener('keydown', returnToCards);
    input.addEventListener('blur', () => input.removeEventListener('keydown', returnToCards), { once: true });
  };
  dashboard.append(jump);
  observer = new IntersectionObserver(([entry]) => {
    jump.hidden = entry.isIntersecting;
  }, { rootMargin: '-72px 0px 0px', threshold: 0 });
  observer.observe($('#search-input'));
}
