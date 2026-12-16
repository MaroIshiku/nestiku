import { $, $$, directUrl, domain, escapeHTML, initials, isImage, safeColor } from './js/dom.js';
import { state } from './js/state.js';
import { openSheet, sheetHeader } from './js/sheets.js';
import { feedback } from './actions.js';

export function preview(existing, records) {
  if (records.length > 10000) throw new Error('Import at most 10,000 rows at once.');
  const seen = new Set(existing.map((item) => item.url));
  const shortcuts = new Set(existing.map((item) => item.shortcut).filter(Boolean));
  const additions = [];
  let invalid = 0, duplicates = 0;
  const conflicts = [], rows = [];
  for (const record of records) {
    const raw = typeof record?.url === 'string' ? record.url.trim() : '';
    const url = /^https?:\/\//i.test(raw) && directUrl(raw);
    if (!url || url.length > 2048) {
      invalid++;
      continue;
    }
    if (seen.has(url)) {
      duplicates++;
      continue;
    }
    const shortcut = typeof record.shortcut === 'string' ? record.shortcut.toLowerCase() : '';
    if (shortcut && !/^[a-z0-9_-]{1,20}$/.test(shortcut)) {
      invalid++;
      continue;
    }
    const clash = shortcut && shortcuts.has(shortcut);
    if (shortcut) shortcuts.add(shortcut);
    const title = (typeof record.title === 'string' && record.title.trim() || domain(url)).slice(0, 100);
    const icon = typeof record.icon === 'string' && !isImage(record.icon) ? record.icon.slice(0, 12) : '';
    const link = {
      title,
      url,
      icon: icon || initials(title),
      color: safeColor(record.color),
      ...(record.pinned === true ? { pinned: true } : {}),
      ...(typeof record.group === 'string' && record.group ? { group: record.group.slice(0, 48) } : {}),
      ...(shortcut && !clash ? { shortcut } : {}),
    };
    rows.push({ link, shortcut, clash: !!clash });
    if (clash) conflicts.push({ link, shortcut });
    else additions.push(link);
    seen.add(url);
  }
  return {
    additions,
    conflicts,
    rows,
    duplicates,
    invalid,
    excess: Math.max(existing.length + additions.length - 200, 0),
  };
}

export function recordsFromFile(text) {
  if (/^\s*[\[{]/.test(text)) {
    const data = JSON.parse(text);
    const records = Array.isArray(data) ? data : data.links;
    if (!Array.isArray(records)) throw new Error('Expected a bookmark list.');
    return records;
  }
  // An inert template keeps imported browser markup and network resources out of the page.
  const template = document.createElement('template');
  template.innerHTML = text;
  return [...template.content.querySelectorAll('a[href]')].map((a) => {
    const folder = a.closest('dl')?.previousElementSibling;
    return {
      title: a.textContent,
      url: a.getAttribute('href'),
      group: folder?.matches('h3') ? folder.textContent.trim() : '',
    };
  });
}

export function chosenRows(existing, rows, selected) {
  const used = new Set(existing.map((l) => l.shortcut).filter(Boolean));
  return rows.map(({ link, shortcut }, i) => {
    const item = { ...link };
    if (shortcut && used.has(shortcut)) delete item.shortcut;
    else if (shortcut) {
      item.shortcut = shortcut;
      if (selected.has(i)) used.add(shortcut);
    }
    return item;
  });
}

export function transfer(commit) {
  const initial = state.links;
  openSheet(
    `${sheetHeader('Import and export')}
    <div class="form" id="bookmark-transfer">
    <p class="card-text">Export includes private bookmark URLs and labels. Keep the file private. Images are replaced with initials on import.</p>
    <button class="button tonal" type="button" data-export>Export bookmarks</button>
    <label class="field"><span class="label">Browser HTML or Nestiku JSON · up to 5 MB</span>
      <input type="file" accept=".htm,.html,.json" class="input" data-file></label>
    <div data-preview role="status"></div>
    <button class="button filled" type="button" data-import disabled>Import bookmarks</button></div>`,
    { dismiss: () => !$('#bookmark-transfer')?.inert },
  );
  const scope = $('#bookmark-transfer');
  $('[data-export]', scope).onclick = () => {
    const blob = new Blob([JSON.stringify({ links: initial }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nestiku-bookmarks.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const button = $('[data-import]', scope);
  const summary = $('[data-preview]', scope);
  const input = $('[data-file]', scope);
  input.onchange = async () => {
    button.disabled = true;
    summary.replaceChildren();
    $('[data-error]', scope)?.remove();
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 5000000) throw new Error('Choose a file smaller than 5 MB.');
      const text = await file.text();
      if (!scope.isConnected || input.files[0] !== file) return;
      const { additions, conflicts, duplicates, invalid, rows } = preview(initial, recordsFromFile(text));
      if (!rows.length && !duplicates && !invalid) throw new Error('No bookmarks found in this file.');
      const safe = rows.flatMap((row, i) => row.clash ? [] : [i]);
      const selected = new Set(safe);
      let page = 0;
      const limit = 200 - initial.length;
      summary.innerHTML = `<p>${additions.length} new · ${duplicates} duplicate · ${invalid} invalid</p>
        ${
        conflicts.length
          ? '<p>' + conflicts.length +
            ' shortcuts in use. Select conflicts to import without a shortcut, or deselect an earlier row to free it.</p>'
          : ''
      }
        <div class="actions"><button type="button" class="button tonal" data-none>Clear selection</button>
        <button type="button" class="button text" data-safe>Select new</button><button type="button" class="button text" data-fit>Fill remaining spaces</button></div>
        <label class="field"><span class="label">Filter by title, address or group</span><input type="search" class="input" data-import-query></label>
        <label class="device-option">Only original shortcut conflicts<input type="checkbox" data-clashes></label>
        <p data-match-count class="support"></p>
        <div class="pick-list" data-rows></div>
        <div class="pager" ${
        rows.length <= 50 ? 'hidden' : ''
      }><button type="button" class="button tonal" data-prev>Previous</button>
          <span data-page-number></span><button type="button" class="button tonal" data-next>Next</button></div>
        <p data-result></p>`;
      const results = $('[data-rows]', scope);
      const update = () => {
        const resolved = chosenRows(initial, rows, selected);
        for (const box of $$('[data-row]', results)) {
          const i = Number(box.dataset.row);
          $('[data-conflict]', box.parentElement).textContent = rows[i].shortcut
            ? (resolved[i].shortcut ? ' · ' + rows[i].shortcut : ' · Skip shortcut ' + rows[i].shortcut)
            : '';
        }
        const oversized = new Blob([JSON.stringify({
          links: initial.concat(resolved.filter((_, i) => selected.has(i))),
          revision: state.linksRevision,
        })]).size > 524288;
        button.disabled = !selected.size || selected.size > limit || oversized;
        $('[data-result]', scope).textContent = selected.size + ' selected · ' + limit + ' spaces left' +
          (selected.size > limit
            ? ' · Deselect ' + (selected.size - limit) + ' to continue.'
            : oversized
            ? ' · Data limit reached. Select fewer entries.'
            : '');
      };
      const draw = () => {
        const q = $('[data-import-query]', scope).value.toLowerCase().trim();
        const conflictsOnly = $('[data-clashes]', scope).checked;
        const matching = rows.flatMap(({ link, clash }, i) =>
          (!conflictsOnly || clash) &&
            (!q || [link.title, link.url, link.group].some((v) => v?.toLowerCase().includes(q)))
            ? [i]
            : []
        );
        const hidden = selected.size - matching.filter((i) => selected.has(i)).length;
        $('[data-match-count]', scope).textContent = matching.length + ' matches · ' + hidden +
          ' selected outside filter. Selection buttons apply to the entire file.';
        $('.pager', scope).hidden = matching.length <= 50;
        results.innerHTML = matching.slice(page * 50, page * 50 + 50).map((i) => {
          const l = rows[i].link;
          return `<label class="device-option"><span>${escapeHTML(l.title)}<span class="support">${
            escapeHTML(domain(l.url))
          }
          ${l.group ? ' · ' + escapeHTML(l.group) : ''}<span data-conflict></span></span></span>
          <input type="checkbox" data-row="${i}" ${selected.has(i) ? 'checked' : ''}></label>`;
        }).join('');
        for (const box of $$('[data-row]', results)) {
          box.onchange = () => {
            if (box.checked) {
              selected.add(Number(box.dataset.row));
            } else selected.delete(Number(box.dataset.row));
            update();
          };
        }
        results.scrollTop = 0;
        $('[data-prev]', scope).disabled = page === 0;
        $('[data-next]', scope).disabled = (page + 1) * 50 >= matching.length;
        $('[data-page-number]', scope).textContent = (page + 1) + ' / ' + Math.ceil(matching.length / 50);
        update();
      };
      const filter = () => {
        page = 0;
        draw();
      };
      $('[data-import-query]', scope).oninput = filter;
      $('[data-clashes]', scope).onchange = filter;
      $('[data-prev]', scope).onclick = () => {
        page--;
        draw();
      };
      $('[data-next]', scope).onclick = () => {
        page++;
        draw();
      };
      $('[data-fit]', scope).onclick = () => {
        selected.clear();
        safe.slice(0, limit).forEach((i) => selected.add(i));
        draw();
      };
      $('[data-none]', scope).onclick = () => {
        selected.clear();
        draw();
      };
      $('[data-safe]', scope).onclick = () => {
        selected.clear();
        safe.forEach((i) => selected.add(i));
        draw();
      };
      draw();
      button.onclick = () => {
        const items = chosenRows(initial, rows, selected).filter((_, i) => selected.has(i));
        if (items.length && items.length <= limit) {
          commit(initial.concat(items), initial.length, 'Imported ' + items.length + ' bookmarks.', false, 0);
        }
      };
    } catch (error) {
      if (input.files[0] !== file) return;
      feedback(scope, error instanceof SyntaxError ? new Error('Invalid JSON. Choose a bookmark export file.') : error);
    }
  };
}
