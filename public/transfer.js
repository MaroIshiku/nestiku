import { $, directUrl, domain, escapeHTML, initials, isImage, safeColor } from './js/dom.js';
import { state } from './js/state.js';
import { openSheet, sheetHeader } from './js/sheets.js';
import { feedback } from './actions.js';

export function preview(existing, records) {
  if (records.length > 10000) throw new Error('Import at most 10,000 rows at once.');
  const seen = new Set(existing.map((item) => item.url));
  const shortcuts = new Set(existing.map((item) => item.shortcut).filter(Boolean));
  const additions = [];
  let invalid = 0, duplicates = 0;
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
    if (shortcut && (!/^[a-z0-9_-]{1,20}$/.test(shortcut) || shortcuts.has(shortcut))) {
      invalid++;
      continue;
    }
    if (shortcut) shortcuts.add(shortcut);
    const title = (typeof record.title === 'string' && record.title.trim() || domain(url)).slice(0, 100);
    const icon = typeof record.icon === 'string' && !isImage(record.icon) ? record.icon.slice(0, 12) : '';
    additions.push({
      title,
      url,
      icon: icon || initials(title),
      color: safeColor(record.color),
      ...(record.pinned === true ? { pinned: true } : {}),
      ...(typeof record.group === 'string' && record.group ? { group: record.group.slice(0, 48) } : {}),
      ...(shortcut ? { shortcut } : {}),
    });
    seen.add(url);
  }
  return { additions, duplicates, invalid, excess: Math.max(existing.length + additions.length - 200, 0) };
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
  return [...template.content.querySelectorAll('a[href]')].map((a) => ({
    title: a.textContent,
    url: a.getAttribute('href'),
  }));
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
      const { additions, duplicates, invalid, excess } = preview(initial, recordsFromFile(text));
      if (!additions.length && !duplicates && !invalid) throw new Error('No bookmarks found in this file.');
      summary.innerHTML = `<p>${additions.length} new · ${duplicates} duplicate · ${invalid} invalid</p>
        ${excess ? 'Over the limit by ' + excess + '. No bookmarks will be imported.' : ''}
        <ol>${
        additions.slice(0, 200).map((l) => `<li>${escapeHTML(l.title)} · ${escapeHTML(domain(l.url))}</li>`).join('')
      }</ol>`;
      button.disabled = !additions.length || Boolean(excess);
      button.onclick = () =>
        commit(initial.concat(additions), initial.length, 'Imported ' + additions.length + ' bookmarks.', false, 0);
    } catch (error) {
      if (input.files[0] !== file) return;
      feedback(scope, error instanceof SyntaxError ? new Error('Invalid JSON. Choose a bookmark export file.') : error);
    }
  };
}
