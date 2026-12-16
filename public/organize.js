import { bindTarget, destination, targetControls } from './navigation.js';
import { $, $$, domain, escapeAttr as attr, escapeHTML as html, field, selectField, toast } from './js/dom.js';
import { state } from './js/state.js';
import { deviceKey, favorite, localPin, personal } from './personal.js';
import { closeSheet, openSheet, sheetHeader } from './js/sheets.js';
import { feedback } from './actions.js';

// Local pictograms, drawn here so a private host never needs an external icon lookup.
const symbols = {
  photos: ['Photos · Immich', 'M3 4h18v16H3z M3 17l6-6 4 4 3-3 5 5 M16 8h.1'],
  video: ['Video · Jellyfin', 'M3 5h18v14H3z M10 9l5 3-5 3z'],
  home: ['Home Assistant', 'M2 11l10-9 10 9 M5 9v12h14V9 M12 21v-8l-3-3 M12 16l4-4 M9 10h.1 M16 12h.1'],
  server: ['Server · Proxmox', 'M3 3h18v7H3z M3 14h18v7H3z M7 6.5h.2 M7 17.5h.2 M14 6.5h3 M14 17.5h3'],
  pulse: ['Uptime Kuma', 'M2 13h5l3-9 4 16 3-10 2 3h3'],
  vault: ['Vaultwarden', 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3'],
  docs: ['Paperless', 'M5 2h10l4 4v16H5z M14 2v5h5 M9 12h6 M9 16h6'],
  audio: ['Audiobookshelf', 'M3 15v-3a9 9 0 0 1 18 0v3 M3 13h4v7H3z M17 13h4v7h-4z'],
};
export function localIcon(key) {
  const match = typeof key === 'string' && Object.hasOwn(symbols, key.slice(1)) && key.startsWith('@') &&
    symbols[key.slice(1)];
  return match
    ? `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${
      match[1]
    }"/></svg>`
    : '';
}
export function localPicker() {
  const cached = new Map();
  for (const { icon, title } of state.links) {
    if (/^\/user-icons\/[0-9a-f]{64}\.(png|svg|jpg|webp|ico)$/.test(icon) && !cached.has(icon)) cached.set(icon, title);
  }
  const reuse = cached.size
    ? `<details class="device-settings"><summary>Reuse saved icons</summary>
    <div class="service-picker">${
      [...cached].map(([path, title]) =>
        `<button type="button" class="button tonal" data-symbol="${attr(path)}"><img loading="lazy" src="${
          attr(path)
        }" alt="">${html(title)}</button>`
      ).join('')
    }</div></details>`
    : '';
  return `<details class="device-settings"><summary>Service icons</summary><div class="service-picker">${
    Object.entries(symbols).map(([key, [label]]) =>
      `<button type="button" class="button tonal" data-symbol="@${key}">${localIcon('@' + key)}${label}</button>`
    ).join('')
  }</div></details>${reuse}`;
}

export function bindQuick(card, index, editor, commit, refresh) {
  const link = state.links[index];
  const quick = () => {
    if (!card.isConnected || state.links[index] !== link || $('.psu-sheet')) return;
    card.focus({ preventScroll: true });
    const url = destination(link);
    const override = Object.hasOwn(personal.pins, deviceKey(link));
    openSheet(
      `${sheetHeader('Quick actions')}<div class="form" id="quick">
      <strong>${html(link.title)}</strong><span class="support">${html(domain(url))}</span>
      <button class="button filled" type="button" data-edit> Edit bookmark</button>
      <button class="button tonal" type="button" data-move>Move in shared order</button>
      <button class="button tonal" type="button" data-local>${favorite(link) ? 'Unpin' : 'Pin'} on this device</button>
      ${override ? '<button class="button text" type="button" data-shared>Use shared favorite setting</button>' : ''}
      <button class="button tonal" type="button" data-pin>${link.pinned ? 'Unpin' : 'Pin'} for all devices</button>
      <button class="button tonal" type="button" data-copy>Copy address</button>
      ${targetControls(link)}
      </div>`,
      { dismiss: () => !$('#quick')?.inert },
    );
    const scope = $('#quick');
    bindTarget(link, refresh);
    $('[data-edit]', scope).onclick = () => editor(index);
    $('[data-move]', scope).onclick = () => {
      editor(index);
      const position = $('#bookmark-form [name=position]');
      position.closest('details').open = true;
      position.focus();
      position.scrollIntoView({ block: 'center' });
    };
    const setLocal = (value) => {
      try {
        localPin(link, value);
        closeSheet();
        refresh();
        toast('Device favorites updated.');
      } catch (error) {
        feedback(scope, error);
      }
    };
    $('[data-local]', scope).onclick = () => setLocal(!favorite(link));
    if (override) $('[data-shared]', scope).onclick = () => setLocal(undefined);
    $('[data-pin]', scope).onclick = () => {
      const next = state.links.slice();
      next[index] = { ...link, pinned: !link.pinned };
      commit(next, index, link.pinned ? 'Unpinned bookmark.' : 'Pinned bookmark.');
    };
    $('[data-copy]', scope).onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
        if (scope.isConnected) {
          closeSheet();
          toast('Address copied.');
        }
      } catch {
        if (!scope.isConnected) return;
        if (!$('#copy-address', scope)) {
          scope.insertAdjacentHTML(
            'beforeend',
            `<label class="field">Copy manually<input class="input" id="copy-address" readonly value="${
              attr(url)
            }"></label>`,
          );
        }
        $('#copy-address', scope).select();
      }
    };
  };
  let timer, origin;
  const cancel = () => {
    clearTimeout(timer);
    origin = null;
  };
  card.addEventListener('pointerdown', (e) => {
    cancel();
    if (e.pointerType !== 'touch' || !e.isPrimary || e.button !== 0) return;
    origin = e;
    timer = setTimeout(() => {
      cancel();
      quick();
    }, 500);
  });
  card.addEventListener('pointermove', (e) => {
    if (origin && Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) > 10) cancel();
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) card.addEventListener(name, cancel);
  card.addEventListener('contextmenu', (e) => {
    if (origin || e.pointerType === 'touch' || $('#quick')) {
      e.preventDefault();
      cancel();
      quick();
    }
  });
  // Consume the release of a long press before it can activate the sheet underneath.
  card.addEventListener('touchend', (event) => {
    if (!$('#quick')) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  }, { passive: false });
  card.addEventListener('click', (e) => {
    if ($('#quick')) e.preventDefault();
  });
  card.addEventListener('keydown', (e) => {
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      quick();
    }
  });
  return quick;
}

export function changeMany(links, indices, action, value) {
  const selected = new Set(indices);
  const rest = links.filter((_, i) => !selected.has(i));
  if (action === 'delete') return rest;
  if (action === 'move') {
    const target = Number(value) - 1;
    if (!Number.isInteger(target) || target < 0 || target > rest.length) {
      throw new Error('Choose a position from 1 to ' + (rest.length + 1) + '.');
    }
    rest.splice(target, 0, ...links.filter((_, i) => selected.has(i)));
    return rest;
  }
  return links.map((link, index) =>
    !selected.has(index)
      ? link
      : action === 'group' || action === 'clear'
      ? { ...link, group: action === 'clear' ? '' : value.trim() }
      : { ...link, pinned: action === 'pin' }
  );
}

export function bulk(links, commit) {
  openSheet(
    `${sheetHeader('Select bookmarks')}
    <form class="form" id="bulk">
      ${field('Find bookmarks', 'query', 'search', 'off', false)}
      <label class="device-option">Select matching bookmarks<input type="checkbox" data-all></label>
      <div class="pick-list">${
      links.map((link, i) =>
        `<label class="device-option"><span>${html(link.title)}
      <span class="support">${html(domain(link.url))} · ${
          html(link.group || 'Ungrouped')
        }</span></span><input type="checkbox" data-option="${i}"></label>`
      ).join('')
    }</div>
      ${
      selectField('Action', 'operation', [
        ['group', 'Set group'],
        ['clear', 'Remove from group'],
        ['move', 'Move together'],
        ['pin', 'Pin'],
        [
          'unpin',
          'Unpin',
        ],
        ['delete', 'Delete'],
      ], 'group')
    }
      ${field('New group', 'group', 'text', 'off', false)}
      ${field('First position', 'position', 'number', 'off', false, '1')}
      <div class="actions selection-actions"><span class="support" role="status" data-hidden></span><button type="button" class="button tonal" data-show hidden>Show all</button><button type="submit" class="button filled" disabled>Apply</button></div>
    </form>`,
    { dismiss: () => !$('#bulk')?.inert },
  );
  const form = $('#bulk'), fields = form.elements, all = $('[data-all]', form), choices = $$('[data-option]', form);
  const submit = $('[type=submit]', form);
  fields.group.maxLength = 48;
  let selected = [];
  const update = () => {
    const query = fields.query.value.toLowerCase().trim();
    const matching = choices.filter((b) => {
      const match = b.parentElement.textContent.toLowerCase().includes(query);
      b.parentElement.hidden = !match;
      return match;
    });
    all.checked = !!matching.length && matching.every((b) => b.checked);
    all.indeterminate = !all.checked && matching.some((b) => b.checked);
    all.disabled = !matching.length;
    selected = choices.filter((b) => b.checked).map((b) => Number(b.dataset.option));
    const hidden = selected.filter((i) => choices[i].parentElement.hidden).length;
    $('[data-hidden]', form).textContent = hidden ? hidden + ' selected outside this filter' : '';
    $('[data-show]', form).hidden = !hidden;
    fields.group.required = fields.operation.value === 'group';
    fields.group.parentElement.hidden = fields.group.disabled = fields.operation.value !== 'group';
    fields.position.parentElement.hidden = fields.position.disabled = fields.operation.value !== 'move';
    fields.position.required = !fields.position.disabled;
    fields.position.min = 1;
    fields.position.max = links.length - selected.length + 1;
    submit.disabled = !selected.length;
    submit.textContent = 'Apply to ' + selected.length + ' selected';
  };
  fields.query.onkeydown = (e) => {
    if (e.key === 'Enter') e.preventDefault();
  };
  $('[data-show]', form).onclick = () => {
    fields.query.value = '';
    update();
  };
  all.onchange = () => {
    for (const b of choices) if (!b.parentElement.hidden) b.checked = all.checked;
    update();
  };
  form.oninput = (event) => {
    if (event.target !== all) update();
  };
  fields.operation.onchange = update;
  update();
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!selected.length) return;
    const action = fields.operation.value;
    if (action === 'group' && !fields.group.value.trim()) {
      return feedback(form, new Error('Enter a group name or choose Remove from group.'));
    }
    if (action === 'clear' && !window.confirm('Remove ' + selected.length + ' selected bookmarks from their groups?')) {
      return;
    }
    if (action === 'delete' && !window.confirm('Delete ' + selected.length + ' selected bookmarks?')) return;
    const next = changeMany(links, selected, action, action === 'move' ? fields.position.value : fields.group.value);
    const target = action === 'move'
      ? Number(fields.position.value) - 1
      : Math.max(0, Math.min(selected[0], next.length - 1));
    commit(next, target, 'Updated ' + selected.length + ' bookmarks.', false, selected[0]);
  };
}
