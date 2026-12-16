import { shortcutSearch } from './personal.js';
import { icon } from './js/icons.js';
import { condition, weatherSymbol } from './conditions.js';
import { $, $$, directUrl, domain, escapeAttr as attr, escapeHTML as html, toast } from './js/dom.js';
import { state } from './js/state.js';

export function matches(links, input) {
  const q = input.trim().toLowerCase();
  if (!q) return [];
  return links.map((link) => {
    const title = link.title.toLowerCase();
    const host = domain(link.url).toLowerCase();
    const rank = link.shortcut === q
      ? 0
      : title === q
      ? 1
      : title.startsWith(q)
      ? 2
      : title.split(/\s+/).some((word) => word.startsWith(q))
      ? 3
      : [title, host, link.group, link.shortcut].some((s) => s?.toLowerCase().includes(q))
      ? 4
      : 5;
    return { link, rank };
  }).filter((x) => x.rank < 5).sort((a, b) => a.rank - b.rank || Number(!!b.link.pinned) - Number(!!a.link.pinned))
    .slice(0, 5).map((x) => x.link);
}

export function exactShortcut(links, q) {
  return links.find((link) => link.shortcut && link.shortcut === q.trim().toLowerCase());
}

function openBookmark(link) {
  if (document.documentElement.dataset.newTab === 'true') window.open(link.url, '_blank', 'noopener,noreferrer');
  else location.assign(link.url);
}

export function bindSearch() {
  const input = $('#search-input');
  const choices = $('#suggestions');
  const engine = $('#engine');
  const label = $('#engine-label');
  const updateEngine = () => {
    const selected = state.searchEngines[engine.value];
    label.textContent = selected.label || selected.name;
    engine.title = selected.name;
  };
  engine.onchange = updateEngine;
  updateEngine();
  let results = [];
  let active = -1;
  const close = () => {
    choices.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  function update() {
    close();
    results = matches(state.links, input.value);
    if (!results.length || document.activeElement !== input) return;
    choices.innerHTML = results.map((r, i) =>
      `<li id="result-${i}" role="option" aria-selected="false">
      <strong>${html(r.title)}</strong><span>${html(domain(r.url))}${
        [r.group, r.shortcut].filter(Boolean).map((part) => ' · ' + html(part)).join('')
      }</span></li>`
    ).join('');
    choices.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    $$('li', choices).forEach((option, i) => {
      option.onpointerdown = (e) => e.preventDefault();
      option.onclick = () => openBookmark(results[i]);
    });
  }
  input.oninput = update;
  input.onfocus = update;
  input.onblur = close;
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && !choices.hidden) {
      e.preventDefault();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    if (choices.hidden) update();
    if (choices.hidden) return;
    e.preventDefault();
    active = e.key === 'ArrowDown' ? (active + 1) % results.length : active <= 0 ? results.length - 1 : active - 1;
    input.setAttribute('aria-activedescendant', 'result-' + active);
    const option = choices.children[active];
    if (option.offsetTop < choices.scrollTop) choices.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > choices.scrollTop + choices.clientHeight) {
      choices.scrollTop = option.offsetTop + option.offsetHeight - choices.clientHeight;
    }
    $$('li', choices).forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
  };
  $('#search-form').onsubmit = (e) => {
    e.preventDefault();
    if (active >= 0) return openBookmark(results[active]);
    const q = input.value.trim();
    if (!q) return;
    try {
      const search = shortcutSearch(q);
      if (search) return location.assign(search);
    } catch (error) {
      return toast(error.message, 'error');
    }
    const alias = exactShortcut(state.links, q);
    if (alias) return openBookmark(alias);
    const direct = directUrl(q);
    if (direct) return location.assign(direct);
    if (/^[a-z][\w+.-]*:\/\/|^localhost[:/]|^\[.*\]|^[\w-]+:\d+/i.test(q)) {
      return toast('Check the local address. Use HTTP or HTTPS.', 'error');
    }
    const selected = state.searchEngines[engine.value] || state.searchEngines.duckduckgo;
    const url = new URL(selected.url);
    url.searchParams.set(selected.param, q);
    location.assign(url.href);
  };
}

export function searchMarkup() {
  return `<form id="search-form" class="search-row" role="search">
    <label class="visually-hidden" for="search-input">Search bookmarks, the web or enter a URL</label>
    <input class="input" type="search" enterkeyhint="search"  role="combobox" id="search-input" placeholder="Search or URL" aria-expanded="false" aria-controls="suggestions" aria-autocomplete="list" autocomplete="off" autocapitalize="off" spellcheck="false">
    <div class="engine-picker">
    <select id="engine" class="select" aria-label="Search engine for this tab">${
    Object.entries(state.searchEngines).map(([key, v]) =>
      `<option value="${attr(key)}" ${state.settings.display.searchEngine === key ? 'selected' : ''}>${
        html(v.name)
      }</option>`
    ).join('')
  }</select>
    <span aria-hidden="true"><span id="engine-label"></span>${icon('down')}</span>
    </div>
    <button class="button filled" type="submit" aria-label="Search">${icon('search')}<span>Search</span></button>
    <ul class="suggestions" id="suggestions" role="listbox" aria-label="Matching bookmarks" hidden></ul>
  </form>`;
}

let lastWeather;
let forecastController;
let controller;
let interval;
let clock;
let visible;
export function stopDashboard(reset = false) {
  clearTimeout(clock);
  clearTimeout(interval);
  controller?.abort();
  forecastController?.abort();
  if (visible) document.removeEventListener('visibilitychange', visible);
  if (reset) lastWeather = null;
}

export function startDashboard() {
  const { weather, location: place, name } = state.settings;
  const key = JSON.stringify([place.latitude, place.longitude, place.timezone, weather.unit]);
  if (!weather.enabled || lastWeather?.key !== key) lastWeather = null;
  const options = {
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  };
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: place.timezone });
  } catch {
    fmt = new Intl.DateTimeFormat('en-GB', options);
  }
  const time = $('#time');
  function tick() {
    clearTimeout(clock);
    if (!time.isConnected || document.hidden) return;
    const p = Object.fromEntries(fmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
    const greeting = p.hour < 5
      ? 'Good night'
      : p.hour < 11
      ? 'Good morning'
      : p.hour < 18
      ? 'Good afternoon'
      : p.hour < 22
      ? 'Good evening'
      : 'Good night';
    time.textContent = p.hour + ':' + p.minute;
    $('#greeting').textContent = name ? greeting + ', ' + name : greeting;
    $('#date').textContent = `${p.weekday}, ${p.day}.${p.month}.${p.year}`;
    clock = setTimeout(tick, 60000 - Date.now() % 60000);
  }
  const host = $('#weather');
  const outlook = $('#outlook');
  if (outlook && weather.enabled) {
    forecastController = new AbortController();
    bindOutlook(outlook, place, weather, forecastController.signal);
  }
  const ttl = Math.max(5, weather.refreshMinutes || 30) * 60000;
  let inFlight = false;
  async function refresh(force = false) {
    if (
      !weather.enabled || document.documentElement.classList.contains('minimal') || !host?.isConnected ||
      document.hidden || inFlight
    ) return;
    clearTimeout(interval);
    const remaining = (lastWeather?.at || 0) + ttl - Date.now();
    const label = place.name || 'Local weather';
    const show = () => {
      const { shape, label: description } = condition(lastWeather.code, lastWeather.day);
      host.innerHTML = `${weatherSymbol(shape)}<span class="reading">${lastWeather.temp}${
        weather.unit === 'fahrenheit' ? ' °F' : ' °C'
      }</span><span class="weather-place">${html(label)} · ${html(description)}</span>`;
      host.title = 'Updated ' +
        new Date(lastWeather.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    };
    if (!force && remaining > 0) {
      show();
      interval = setTimeout(refresh, remaining);
      return;
    }
    controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const query = new URLSearchParams({
      latitude: place.latitude,
      longitude: place.longitude,
      current: 'temperature_2m,weather_code,is_day',
      temperature_unit: weather.unit,
      timezone: place.timezone || 'auto',
    });
    inFlight = true;
    host.textContent = label + ' · Updating…';
    try {
      const response = await fetch('https://api.open-meteo.com/v1/forecast?' + query, { signal });
      const data = await response.json();
      if (!response.ok || !Number.isFinite(data.current?.temperature_2m)) throw new Error();
      if (!host.isConnected || signal.aborted) return;
      lastWeather = {
        key,
        code: data.current.weather_code,
        day: data.current.is_day,
        at: Date.now(),
        temp: Math.round(data.current.temperature_2m),
      };
      show();
    } catch {
      if (!host.isConnected || signal.reason?.name === 'AbortError') return;
      host.textContent = label + ' · Weather unavailable ';
      host.title = '';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'button text';
      retry.textContent = 'Retry';
      retry.onclick = (event) => {
        event.preventDefault();
        refresh(true);
      };
      host.append(retry);
    } finally {
      inFlight = false;
      if (host.isConnected && signal.reason?.name !== 'AbortError') interval = setTimeout(refresh, ttl);
    }
  }
  visible = () => {
    tick();
    refresh();
  };
  document.addEventListener('visibilitychange', visible);
  visible();
}

function bindOutlook(outlook, place, weather, signal) {
  const body = $('div', outlook);
  let busy = false;
  let loaded = 0;
  outlook.ontoggle = async () => {
    if (!outlook.open || busy || Date.now() - loaded < 15 * 60000) return;
    busy = true;
    body.textContent = 'Loading forecast…';
    const query = new URLSearchParams({
      latitude: place.latitude,
      longitude: place.longitude,
      hourly: 'temperature_2m,precipitation_probability,weather_code,is_day',
      forecast_hours: '6',
      temperature_unit: weather.unit,
      timezone: place.timezone || 'auto',
    });
    try {
      const response = await fetch('https://api.open-meteo.com/v1/forecast?' + query, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      });
      const { hourly } = await response.json();
      if (!response.ok || !hourly?.time?.length) throw new Error();
      const rows = hourly.time.slice(0, 6).map((value, index) => {
        const row = document.createElement('div');
        const temp = hourly.temperature_2m[index];
        const rain = hourly.precipitation_probability[index];
        const { shape, label } = condition(hourly.weather_code?.[index], hourly.is_day?.[index]);
        const degrees = Number.isFinite(temp)
          ? Math.round(temp) + (weather.unit === 'fahrenheit' ? ' °F' : ' °C')
          : '—';
        row.innerHTML = `<time>${html(String(value).slice(11, 16))}</time>${weatherSymbol(shape)}<span>${
          html(label)
        }</span><strong>${degrees}</strong><span>${Number.isFinite(rain) ? rain + '% rain' : '—'}</span>`;
        return row;
      });
      if (signal.aborted) return;
      body.replaceChildren(...rows);
      loaded = Date.now();
    } catch {
      body.textContent = 'Forecast unavailable. Reopen to retry.';
    } finally {
      busy = false;
    }
  };
}
