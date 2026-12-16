import { manageGroups, orderGroups } from './groups.js';
import { copyOptions, destination, details, favoriteOrder, recentKeys, remember } from './navigation.js';
import { deviceKey, favorite, localPin, personal, savePersonal, sorted } from './personal.js';
import { bindQuick, bulk, localIcon, localPicker } from './organize.js';
import { displayStatus } from './recovery.js';
import { transfer } from './transfer.js';
import {
  $,
  $$,
  directUrl,
  domain,
  escapeAttr as attr,
  escapeHTML as html,
  field,
  iconOrText,
  initials,
  selectField,
  toast,
} from './js/dom.js';
import { icon } from './js/icons.js';
import { state } from './js/state.js';
import { api } from './js/api.js';
import { closeSheet, openSheet, sheetHeader } from './js/sheets.js';
import { feedback, savePreferences, submission } from './actions.js';

const sizes = { '2x2': 4, '3x2': 6, '4x2': 8, '3x3': 9, '3x4': 12 };
const collapsed = new Set();
function loadCollapsed(keys) {
  collapsed.clear();
  try {
    const names = JSON.parse(localStorage.getItem('nestiku-folded'));
    if (Array.isArray(names)) { for (const name of names) collapsed.add(name); }
    const known = JSON.parse(localStorage.getItem('nestiku-known-groups'));
    if (personal.startFolded) {
      for (const key of keys) if (!Array.isArray(known) || !known.includes(key)) collapsed.add(key);
    }
  } catch {}
}
let filter = '';
let undo = null;
let pending = false;
let resume = true;
const positionKey = 'nestiku-last-view';
function savePosition() {
  try {
    if (!personal.resume) {
      localStorage.removeItem(positionKey);
      return;
    }
    const current = filter === 'pinned' ? 'pinned' : filter ? deviceKey({ url: 'group', title: filter.slice(2) }) : '';
    localStorage.setItem(positionKey, JSON.stringify({ current, page: state.linkPage }));
  } catch {}
}

export function resetBookmarks() {
  collapsed.clear();
  resume = true;
  filter = '';
  undo = null;
  pending = false;
  state.linkPage = 0;
  state.editingLinks = false;
}

export function layout(display) {
  const preset = Object.hasOwn(sizes, display.gridPreset)
    ? display.gridPreset
    : Object.keys(sizes).find((k) => sizes[k] === display.linksPerPage) || '3x2';
  const list =
    (!state.editingLinks && ['grid', 'list'].includes(personal.localView) ? personal.localView : display.linkView) ===
      'list';
  const count = list
    ? Math.max(1, Math.min(15, Number(display.listPerPage || display.linksPerPage) || 6))
    : sizes[preset];
  return { list, preset, count };
}

export function move(links, from, to) {
  const next = links.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function visible() {
  const entries = state.links.map((link, index) => ({ link, index })).filter(({ link }) =>
    !filter || (filter === 'pinned' ? favorite(link) : link.group === filter.slice(2))
  );
  return state.editingLinks ? entries : sorted(entries);
}

function tile({ link, index }) {
  const url = state.editingLinks ? link.url : destination(link);
  const image = !state.editingLinks && details(link).image;
  const label = attr(link.title);
  const title = html(link.title);
  const content = `<span class="link-icon c${Number(link.color) || 0}">${
    image ? `<img src="${attr(image)}" alt="">` : localIcon(link.icon) || iconOrText(link.icon, link.title)
  }</span>
    <span class="link-text"><span class="link-title">${
    personal.showStar && favorite(link) ? '<span aria-label="Pinned" role="img">★ </span>' : ''
  }${title}</span>
    <span class="link-domain">${html(domain(url))}</span>${
    link.group ? `<span class="link-group">${html(link.group)}</span>` : ''
  }<span class="monitor" data-monitor="${index}" hidden></span></span>`;
  if (!state.editingLinks) {
    const tileLink = `<a class="link-card card" aria-keyshortcuts="Shift+F10" data-index="${index}" target="${
      document.documentElement.dataset.newTab === 'true' ? '_blank' : '_self'
    }" href="${attr(url)}" title="${label} · ${attr(domain(url))}" rel="noopener noreferrer">${content}</a>`;
    return personal.showActions
      ? `<div class="tile-shell">${tileLink}<button type="button" class="icon-button" data-more aria-label="Quick actions for ${label}">•••</button></div>`
      : tileLink;
  }
  return `<button type="button" class="link-card card editable-link" draggable="${!filter}" data-index="${index}" aria-label="Edit ${label}">
    ${content}<span class="edit-chip">${icon('edit')} Edit</span></button>`;
}

// Leave vertical scrolling, zoom and system edge gestures to the browser.
function bindPaging(grid, page, pages, go) {
  if (!grid || pages <= 1) return;
  let start;
  grid.addEventListener('touchstart', (event) => {
    const touch = event.touches[0];
    start = event.touches.length === 1 && touch.clientX > 24 && touch.clientX < window.innerWidth - 24 ? touch : null;
  }, { passive: true });
  grid.addEventListener('touchcancel', () => {
    start = null;
  });
  grid.addEventListener('touchend', (event) => {
    const origin = start;
    start = null;
    if (!origin || event.touches.length || window.getSelection()?.toString()) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - origin.clientX;
    const dy = end.clientY - origin.clientY;
    if (Math.abs(dx) < Math.max(56, grid.clientWidth * 0.18) || Math.abs(dx) < 2 * Math.abs(dy)) return;
    const next = page + (dx < 0 ? 1 : -1);
    if (event.cancelable) event.preventDefault();
    if (next >= 0 && next < pages) go(next);
  }, { passive: false });
}

function pager(page, pages) {
  if (pages <= 1) return '';
  return `<form class="pager" aria-label="Bookmark pages">
    <button class="icon-button tonal-icon" type="button" data-page="${page - 1}" aria-label="Previous page" ${
    !page ? 'disabled' : ''
  }>${icon('back')}</button>
    <label>Page <input name="page" type="number" inputmode="numeric" min="1" max="${pages}" required value="${
    page + 1
  }"> of ${pages}</label>
    <button class="icon-button tonal-icon forward" type="button" data-page="${page + 1}" aria-label="Next page" ${
    page + 1 === pages ? 'disabled' : ''
  }>${icon('back')}</button>
  </form>`;
}

function grouped(entries, classes) {
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.link.group || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  loadCollapsed([...groups.keys()]);
  return `<div class="group-tools"><button class="button text" type="button" data-fold>${
    [...groups.keys()].some((k) => !collapsed.has(k)) ? 'Collapse all' : 'Expand all'
  }</button>
    <button class="button text" type="button" data-groups>Manage groups</button></div>${
    groups.size > 2
      ? `<div class="jump-groups">${
        selectField('Jump to group', 'groupJump', [
          ['', 'Choose a group'],
          ...orderGroups(groups).map(([k, items], i) => [String(i), (k || 'Ungrouped') + ' (' + items.length + ')']),
        ], '')
      }</div>`
      : ''
  }` +
    orderGroups(groups).map(([key, items, mark]) =>
      `<details class="bookmark-group" data-group="${attr(key)}" ${collapsed.has(key) ? '' : 'open'}>
    <summary>${mark ? '<span aria-hidden="true">' + mark + '</span> ' : ''}${
        html(key || 'Ungrouped')
      } <span>${items.length}</span></summary>
    <div class="${classes}">${items.map(tile).join('')}</div>
    ${groups.size > 2 ? '<button class="button text" type="button" data-return-groups>Back to groups</button>' : ''}
    </details>`
    ).join('');
}
function shelf(links) {
  if (state.editingLinks) return '';
  const entries = links.map((link, index) => ({ link, index }));
  const pinned = personal.shelf && filter !== 'pinned'
    ? favoriteOrder(sorted(entries.filter(({ link }) => favorite(link))))
    : [];
  const recent = personal.recent
    ? recentKeys().map((key) => entries.find(({ link }) => deviceKey(link) === key)).filter(Boolean)
    : [];
  function row(items, name, mark, mode) {
    if (!items.length) return '';
    return `<nav class="favorites" aria-label="${name}" data-kind="${mode}">${
      items.map(({ link, index }) =>
        `<a class="button tonal" data-favorite="${index}" href="${attr(destination(link))}" title="${
          attr(link.title)
        }" rel="noopener noreferrer" target="${
          document.documentElement.dataset.newTab === 'true' ? '_blank' : '_self'
        }"><span aria-hidden="true">${mark}</span><span>${html(link.title)}</span></a>`
      ).join('')
    }</nav>`;
  }
  return row(pinned, 'Favorites', '★', personal.favoriteStyle === 'grid' ? 'grid' : 'strip') +
    row(recent, 'Recently opened', '↶', 'strip');
}

export function renderBookmarks(focus) {
  const host = $('#bookmarks');
  if (!host) return;
  const { list, preset, count } = layout(state.settings.display);
  if (undo && undo.revision !== state.linksRevision) undo = null;
  const links = state.links;
  const groups = [...new Set(links.map((l) => l.group).filter(Boolean))].sort();
  const filters = [['', 'All'], ['pinned', 'Pinned'], ...groups.map((g) => ['g:' + g, g])];
  if (resume && personal.resume) {
    try {
      const previous = JSON.parse(localStorage.getItem(positionKey));
      const name = groups.find((g) => deviceKey({ url: 'group', title: g }) === previous?.current);
      filter = previous?.current === 'pinned' && links.some(favorite) ? 'pinned' : name ? 'g:' + name : '';
      if (Number.isInteger(previous?.page) && (!previous.current || filter)) state.linkPage = previous.page;
    } catch {}
  }
  resume = false;
  if (!filters.some(([k]) => k === filter)) filter = '';
  const entries = visible();
  const sections = personal.sections && !state.editingLinks && !filter && groups.length > 0;
  const classes = `links-grid grid-preset-${preset} ${list ? 'list-view' : ''}`;
  const pages = sections ? 1 : Math.ceil(entries.length / count);
  const page = state.linkPage = Math.max(0, Math.min(state.linkPage, pages - 1));
  const editing = state.editingLinks;
  const hasFilters = groups.length || links.some(favorite) || filter;
  const limit = links.length >= 200;
  const add = `<button type="button" class="button filled" aria-label="Add bookmark" data-add ${
    limit ? 'disabled' : ''
  }>${icon('plus')}<span>Add bookmark</span></button>`;
  host.innerHTML = `${shelf(links)}<div class="section-head bookmarks-head"><div><h2 tabindex="-1">Bookmarks</h2>
      <p role="status">${
    limit
      ? '200 bookmark limit reached'
      : filter
      ? entries.length + ' of ' + links.length
      : links.length + (links.length === 1 ? ' bookmark' : ' bookmarks')
  }</p></div>
      ${
    links.length
      ? `<button class="button text" type="button" data-manage aria-pressed="${editing}">${
        editing ? 'Done' : 'Edit'
      }</button>${add}`
      : ''
  }</div>
    ${
    undo
      ? `<div class="undo"><span role="status">${
        html(undo.message)
      }</span><button class="button text" type="button" data-undo>Undo</button></div>`
      : ''
  }
    ${
    links.length
      ? `<div class="bookmark-tools">
      <div role="group" aria-label="Bookmark view" class="segmented">
        <button type="button" data-view="grid" aria-label="Icons" title="Icons" aria-pressed="${!list}">${
        icon('grid')
      }<span>Icons</span></button>
        <button type="button" data-view="list" aria-label="List" title="List" aria-pressed="${list}">${
        icon('list')
      }<span>List</span></button>
      </div>
      ${
        links.some(favorite)
          ? `<button type="button" class="button tonal pin-toggle" aria-label="Pinned" title="Pinned" data-pins aria-pressed="${
            filter === 'pinned'
          }"><span aria-hidden="true">★</span><span>Pinned</span></button>`
          : ''
      }
      ${hasFilters ? selectField('Filter', 'filter', filters, filter) : ''}
    </div>`
      : ''
  }
    ${
    editing && links.length
      ? `<div class="edit-options">
      <button type="button" class="button tonal" data-bulk>Select multiple</button>
      <details class="device-settings" data-edit-layout><summary>Shared layout</summary>
      <span class="support">Select a bookmark to edit or move it. Grid size sets the bookmarks per page. Columns adapt to your screen.</span>
      ${
        list
          ? `<label class="field"><span class="label">Items per page</span><input type="number" class="input" min="1" max="15" value="${count}" name="count" required></label>`
          : selectField('Grid', 'preset', Object.keys(sizes).map((k) => [k, k.replace('x', ' × ')]), preset)
      }
    </details></div>`
      : ''
  }
    ${
    !links.length
      ? `<div class="empty tonal-card"><h3 class="card-title">Keep your favorite sites here</h3>${add}</div>`
      : !entries.length
      ? '<p>Pin a bookmark in its editor to show it here.</p>'
      : sections
      ? grouped(entries, classes)
      : `<div class="${classes}">${entries.slice(page * count, (page + 1) * count).map(tile).join('')}
      ${
        editing && !limit && entries.length % count && page === pages - 1
          ? `<button type="button" class="card link-card add-link-card" data-add>${icon('plus')}Add bookmark</button>`
          : ''
      }</div>`
  }
    ${pager(page, pages)}
    <p id="status-caption" class="support" hidden></p>
    ${
    editing || !links.length ? '<button type="button" data-transfer class="button text">Import and export</button>' : ''
  }`;
  $$('[data-add]', host).forEach((b) => b.onclick = () => editor());
  const manageButton = $('[data-groups]', host);
  if (manageButton) manageButton.onclick = () => manageGroups(links, commit, () => renderBookmarks('[data-groups]'));
  const all = $$('[data-group]', host), fold = $('[data-fold]', host);
  if (fold) {
    fold.onclick = () => {
      const open = !all.some((item) => item.open);
      for (const item of all) item.open = open;
    };
  }
  const jump = $('[name=groupJump]', host);
  if (jump) {
    jump.onchange = () => {
      if (!jump.value) return;
      const item = all[Number(jump.value)];
      jump.value = '';
      item.open = true;
      $('summary', item).focus({ preventScroll: true });
      item.scrollIntoView({ block: 'start' });
    };
    for (const back of $$('[data-return-groups]', host)) {
      back.onclick = () => {
        jump.focus();
        jump.scrollIntoView({ block: 'center' });
      };
    }
  }
  for (const group of all) {
    group.ontoggle = () => {
      if (!group.isConnected) return;
      fold.textContent = all.some((item) => item.open) ? 'Collapse all' : 'Expand all';
      if (group.open === !collapsed.has(group.dataset.group)) return;
      if (group.open) collapsed.delete(group.dataset.group);
      else collapsed.add(group.dataset.group);
      try {
        localStorage.setItem('nestiku-known-groups', JSON.stringify([...groups, '']));
        localStorage.setItem(
          'nestiku-folded',
          JSON.stringify([...collapsed].filter((n) => groups.includes(n) || n === '')),
        );
      } catch {}
    };
  }
  if (!editing) {
    for (const card of $$('a[data-index],a[data-favorite]', host)) {
      const index = Number(card.dataset.index ?? card.dataset.favorite);
      const quick = bindQuick(card, index, editor, commit, () => renderBookmarks('h2'));
      if (card.nextElementSibling?.matches('[data-more]')) card.nextElementSibling.onclick = quick;
      const visit = (e) => {
        if (!e.defaultPrevented && e.button <= 1) remember(links[index]);
      };
      card.addEventListener('click', visit);
      card.addEventListener('auxclick', visit);
    }
  }
  displayStatus();
  const select = $('[data-bulk]', host);
  if (select) select.onclick = () => bulk(links, commit);
  const transferButton = $('[data-transfer]', host);
  if (transferButton) transferButton.onclick = () => transfer(commit);
  const manage = $('[data-manage]', host);
  if (manage) {
    manage.onclick = () => {
      state.editingLinks = !editing;
      renderBookmarks('[data-manage]');
    };
  }
  const go = (n) => {
    state.linkPage = n;
    savePosition();
    renderBookmarks('h2');
  };
  if (!editing) bindPaging($('.links-grid', host), page, pages, go);
  $$('[data-page]', host).forEach((b) => b.onclick = () => go(Number(b.dataset.page)));
  const form = $('.pager', host);
  if (form) {
    form.onsubmit = (e) => {
      e.preventDefault();
      go(Number(form.elements.page.value) - 1);
    };
    form.elements.page.onchange = () => {
      if (form.checkValidity()) form.requestSubmit();
    };
  }
  const pins = $('[data-pins]', host);
  if (pins) {
    pins.onclick = () => {
      filter = filter === 'pinned' ? '' : 'pinned';
      state.linkPage = 0;
      savePosition();
      renderBookmarks('[data-pins]');
    };
  }
  const pick = $('[name=filter]', host);
  if (pick) {
    pick.onchange = () => {
      filter = pick.value;
      state.linkPage = 0;
      savePosition();
      renderBookmarks('[name=filter]');
    };
  }
  $$('[data-view]', host).forEach((b) =>
    b.onclick = () => changeLayout({ linkView: b.dataset.view }, '[data-view="' + b.dataset.view + '"]')
  );
  const grid = $('[name=preset]', host);
  if (grid) {
    grid.onchange = () => changeLayout({ gridPreset: grid.value, linksPerPage: sizes[grid.value] }, '[name=preset]');
  }
  const size = $('[name=count]', host);
  if (size) {
    size.onchange = () => {
      if (size.reportValidity()) changeLayout({ listPerPage: Number(size.value) }, '[name=count]');
    };
  }
  let drag;
  $$('.editable-link', host).forEach((card) => {
    const i = Number(card.dataset.index);
    card.onclick = () => editor(i);
    if (filter) return;
    card.ondragstart = (e) => {
      drag = i;
      e.dataTransfer.effectAllowed = 'move';
    };
    card.ondragenter = () => {
      if (drag !== undefined && drag !== i) card.classList.add('drop-target');
    };
    card.ondragleave = (e) => {
      if (!card.contains(e.relatedTarget)) card.classList.remove('drop-target');
    };
    card.ondragend = () => {
      $$('.drop-target', host).forEach((item) => item.classList.remove('drop-target'));
      drag = undefined;
    };
    card.ondragover = (e) => {
      if (drag !== undefined) e.preventDefault();
    };
    card.ondrop = (e) => {
      e.preventDefault();
      if (drag !== undefined && drag !== i) commit(move(links, drag, i), i, 'Bookmark moved.', false, drag);
    };
  });
  const restore = $('[data-undo]', host);
  if (restore) restore.onclick = () => commit(undo.links, undo.index, 'Changes undone.', true);
  $$('img', host).forEach((image) => {
    image.onerror = () => {
      if (image.isConnected) {
        image.parentElement.textContent = initials(links[image.closest('[data-index]').dataset.index].title);
      }
    };
  });
  if (focus) {
    const target = $(focus, host) || $('h2', host);
    const group = target.closest('details');
    if (group) group.open = true;
    target.focus();
  }
}

async function changeLayout(patch, focus) {
  if (pending) return;
  const host = $('#bookmarks');
  const first = state.linkPage * layout(state.settings.display).count;
  pending = host.inert = true;
  try {
    if (!state.editingLinks && patch.linkView && ['list', 'grid'].includes(personal.localView)) {
      savePersonal({ localView: patch.linkView });
    } else await savePreferences({ ...state.settings, display: { ...state.settings.display, ...patch } });
    state.linkPage = Math.floor(first / layout(state.settings.display).count);
    host.inert = false;
    renderBookmarks(focus);
  } catch (error) {
    host.inert = false;
    renderBookmarks();
    feedback(host, error);
  } finally {
    pending = host.inert = false;
  }
}

function sameLinks(actual, expected) {
  const normalize = (
    link,
  ) => [link.title, link.url, link.icon, link.color, !!link.pinned, link.group || '', link.shortcut || ''];
  return Array.isArray(actual) && JSON.stringify(actual.map(normalize)) === JSON.stringify(expected.map(normalize));
}

async function commit(links, index, message, restoring = false, original = index, edited = false) {
  if (pending) return;
  const host = $('#bookmarks');
  const form = $('#bookmark-form, #bookmark-transfer, #bulk, #quick, #groups-manager');
  pending = host.inert = true;
  if (form) form.inert = true;
  try {
    const body = { links, revision: restoring ? undo.revision : state.linksRevision };
    let result;
    try {
      result = await api('/api/admin/links', { method: 'PUT', body });
    } catch (error) {
      if (error.code === 'REPAIR_REQUIRED' && window.confirm(error.message)) {
        result = await api('/api/admin/links', { method: 'PUT', body: { ...body, repair: true } });
      } else if (error.code === 'UNCONFIRMED' && body.revision) {
        const fresh = await api('/api/data').catch(() => null);
        if (!fresh?.linksRevision || !sameLinks(fresh.links, links)) throw error;
        result = { links: fresh.links, revision: fresh.linksRevision };
      } else throw error;
    }
    const previousFilter = undo?.filter || '';
    const previous = edited ? state.links[original] : null;
    const updated = result.links[index];
    if (
      previous && updated && deviceKey(previous) !== deviceKey(updated) &&
      state.links.filter((x) => deviceKey(x) === deviceKey(previous)).length === 1 &&
      result.links.filter((x) => deviceKey(x) === deviceKey(updated)).length === 1
    ) {
      try {
        copyOptions(previous, updated);
        if (Object.hasOwn(personal.pins, deviceKey(previous))) localPin(updated, favorite(previous));
      } catch {
        toast('Saved, but device options could not be updated.', 'error');
      }
    }
    undo = restoring ? null : { links: state.links, index: original, message, filter, revision: result.revision };
    state.links = result.links;
    state.linksRevision = result.revision;
    if (restoring) filter = previousFilter;
    if (!result.links.length) state.editingLinks = false;
    let position = visible().findIndex((entry) => entry.index === index);
    if (position < 0) {
      filter = '';
      position = Math.max(0, visible().findIndex((entry) => entry.index === index));
    }
    state.linkPage = Math.floor(position / layout(state.settings.display).count);
    if (form?.isConnected) closeSheet(false);
    host.inert = false;
    renderBookmarks('[data-index="' + index + '"]');
    $('#search-input')?.dispatchEvent(new Event('input'));
    if (!undo) toast(message);
  } catch (error) {
    if (form) form.inert = false;
    else host.inert = false;
    feedback(form || host, error);
  } finally {
    pending = false;
    host.inert = false;
  }
}

function editor(index = -1) {
  if (pending) return;
  const links = state.links;
  const isNew = index < 0;
  const link = links[index] ||
    {
      title: '',
      url: '',
      icon: '',
      color: 0,
      pinned: filter === 'pinned',
      group: filter.startsWith('g:') ? filter.slice(2) : '',
    };
  const target = isNew ? links.length : index;
  const groups = [...new Set(links.map((l) => l.group).filter(Boolean))];
  let dirty = false;
  openSheet(
    `${sheetHeader(isNew ? 'Add bookmark' : 'Edit bookmark')}
    <form class="form" id="bookmark-form">
    <div class="form editor-fields">
      ${field('URL', 'url', 'text', 'off', true, link.url, 'https:// or http://')}
      <div class="support" id="duplicate" role="status"></div>
      ${field('Title', 'title', 'text', 'off', true, link.title)}
      <label class="toggle-row list-row"><span aria-hidden="true">★</span>Pin on all devices<input type="checkbox" name="pinned" ${
      link.pinned ? 'checked' : ''
    }></label>
      <div class="form-row">${field('Group', 'group', 'text', 'off', false, link.group)}
        ${field('Shortcut', 'shortcut', 'text', 'off', false, link.shortcut)}</div>
      <datalist id="groups">${groups.map((g) => `<option value="${attr(g)}"></option>`).join('')}</datalist>
      <details class="device-settings editor-advanced" ${
      personal.shortEditor ? '' : 'open'
    }><summary>Icon, color &amp; position</summary><div class="form">
      <div class="favicon-line">${field('Icon or image path', 'icon', 'text', 'off', false, link.icon)}
        <button type="button" class="button tonal" data-fetch>Find icon</button></div>
      <div class="symbols" role="group" aria-label="Local icon">
        ${
      [['⌂', 'Home'], ['▤', 'Storage'], ['☁', 'Cloud'], ['♫', 'Music'], ['▶', 'Media'], ['⚙', 'Tools']].map((
        [symbol, name],
      ) =>
        `<button class="icon-button tonal-icon" type="button" data-symbol="${symbol}" aria-label="Use ${name} icon">${symbol}</button>`
      ).join('')
    }
      </div>
      ${localPicker()}
      <span class="support">Leave blank for initials. Find icon contacts the site and may use DuckDuckGo.</span>
      <div class="color-grid" role="group" aria-label="Accent color">${
      Array.from({ length: 10 }, (_, i) =>
        `<button class="color-dot c${i}" aria-pressed="${
          i === link.color
        }" type="button" data-color="${i}" aria-label="Accent ${i + 1}"></button>`).join('')
    }</div>
      <label class="field"><span class="label">Position in all bookmarks</span><input class="input" type="number" name="position" min="1" max="${
      links.length + Number(isNew)
    }" value="${target + 1}" required></label>
      </div></details>
      ${isNew ? '' : '<button type="button" class="button text remove" data-delete>Delete bookmark</button>'}
    </div>
      <div class="actions">
        <button type="submit" class="button filled">Save bookmark</button>
        <button type="button" class="button text" data-cancel>Cancel</button>
      </div>
    </form>`,
    { dismiss: () => !pending && (!dirty || window.confirm('Discard changes?')) },
  );
  const form = $('#bookmark-form');
  const fields = form.elements;
  const warn = (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = true;
  };
  window.addEventListener('beforeunload', warn);
  form.closest('.psu-backdrop').addEventListener('sheetclose', () => window.removeEventListener('beforeunload', warn), {
    once: true,
  });
  form.addEventListener('invalid', (e) => {
    const panel = e.target.closest('details');
    if (panel) panel.open = true;
  }, true);
  fields.group.setAttribute('list', 'groups');
  fields.url.enterKeyHint = 'next';
  fields.url.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && window.matchMedia?.('(pointer: coarse)').matches) {
      event.preventDefault();
      fields.title.focus();
      fields.title.select();
    }
  });
  fields.url.inputMode = 'url';
  fields.url.autocapitalize = 'none';
  fields.url.spellcheck = false;
  fields.shortcut.autocapitalize = 'none';
  fields.shortcut.spellcheck = false;
  fields.position.inputMode = 'numeric';
  fields.shortcut.title = 'Use 1 to 20 letters, digits, hyphens or underscores.';
  fields.shortcut.pattern = '[a-zA-Z0-9_\\-]{1,20}';
  form.oninput = () => {
    dirty = true;
  };
  let autoTitle = isNew;
  fields.title.oninput = () => {
    autoTitle = false;
  };
  fields.url.oninput = () => {
    fields.url.setCustomValidity('');
    const url = directUrl(fields.url.value.trim());
    if (autoTitle) fields.title.value = url ? domain(url).slice(0, 100) : '';
    const existing = links.find((l, i) => i !== index && l.url === url);
    $('#duplicate', form).textContent = existing
      ? 'Already saved as ' + existing.title + '. You can save another copy.'
      : '';
  };
  let color = link.color;
  const colors = $$('[data-color]', form);
  colors.forEach((b) =>
    b.onclick = () => {
      dirty = true;
      color = Number(b.dataset.color);
      colors.forEach((dot) => dot.setAttribute('aria-pressed', String(dot === b)));
    }
  );
  $$('[data-symbol]', form).forEach((button) =>
    button.onclick = () => {
      fields.icon.value = button.dataset.symbol;
      dirty = true;
      fields.icon.focus();
    }
  );
  const fetchButton = $('[data-fetch]', form);
  fetchButton.onclick = async () => {
    const url = directUrl(fields.url.value.trim());
    if (!url) return feedback(form, new Error('Enter a valid website address first.'));
    const old = fields.icon.value;
    fetchButton.disabled = true;
    try {
      const result = await api('/api/admin/favicon?url=' + encodeURIComponent(url));
      if (form.isConnected && !pending && directUrl(fields.url.value.trim()) === url && fields.icon.value === old) {
        fields.icon.value = result.icon;
        dirty = true;
        toast('Icon loaded.');
      }
    } catch (error) {
      feedback(form, error);
    } finally {
      fetchButton.disabled = false;
    }
  };
  $('[data-cancel]', form).onclick = () => {
    if (!pending) closeSheet();
  };
  if (!isNew) {
    $('[data-delete]', form).onclick = () =>
      commit(
        links.filter((_, i) => i !== index),
        Math.max(0, Math.min(index, links.length - 2)),
        'Deleted ' + link.title + '.',
        false,
        index,
      );
  }
  form.onsubmit = submission(async () => {
    const url = directUrl(fields.url.value.trim());
    if (!url || url.length > 2048) {
      fields.url.setCustomValidity(
        url ? 'Encoded address exceeds 2,048 characters.' : 'Enter a valid HTTP or HTTPS address.',
      );
      fields.url.reportValidity();
      return;
    }
    const title = fields.title.value.trim();
    if (!title) throw new Error('Enter a title.');
    const shortcut = fields.shortcut.value.trim().toLowerCase();
    if (shortcut && links.some((l, i) => i !== index && l.shortcut === shortcut)) {
      throw new Error('This shortcut is already in use.');
    }
    const item = {
      url,
      title,
      color,
      icon: fields.icon.value.trim() || initials(title),
      shortcut,
      group: fields.group.value.trim(),
      pinned: fields.pinned.checked,
    };
    const next = links.slice();
    next[target] = item;
    const position = Number(fields.position.value) - 1;
    await commit(
      move(next, target, position),
      position,
      'Saved ' + title + '.',
      false,
      isNew ? Math.max(0, position - 1) : index,
      !isNew,
    );
  });
  (isNew ? fields.url : fields.title).focus();
}
