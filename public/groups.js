import { $, field, selectField, toast } from './js/dom.js';
import { preference } from './js/theme.js';
import { closeSheet, openSheet, sheetHeader } from './js/sheets.js';
import { feedback } from './actions.js';
import { deviceKey } from './personal.js';

const storage = 'nestiku-group-order';
const id = (name) => deviceKey({ url: 'group', title: name });
const marks = ['', '◆', '●', '★', '♥', '▲', '☁', '♫', '⌂', '⚙'];
function saved() {
  try {
    const rows = JSON.parse(preference(storage));
    return new Map(rows.filter(([key, mark]) => typeof key === 'string' && marks.includes(mark)));
  } catch {
    return new Map();
  }
}
export function orderGroups(groups) {
  const items = saved(), order = [...items.keys()];
  const rank = (k) => order.includes(id(k)) ? order.indexOf(id(k)) : order.length;
  return [...groups].sort(([a], [b]) => rank(a) - rank(b)).map(([k, v]) => [k, v, items.get(id(k)) || '']);
}
export function manageGroups(links, commit, refresh) {
  const groups = orderGroups(new Map(links.filter((l) => l.group).map((l) => [l.group, true])));
  const choices = groups.map(([k]) => [k, k]);
  openSheet(
    `${sheetHeader('Manage groups')}
 <div class="form" id="groups-manager">
 ${selectField('Group', 'selectedGroup', choices, choices[0][0])}
 <form class="form settings-group" id="group-order">
 <strong>On this browser</strong>
 ${selectField('Symbol', 'mark', marks.map((m) => [m, m || 'No symbol']), '')}
 ${selectField('Position', 'rank', groups.map((_, i) => [String(i), String(i + 1)]), '0')}
 <button class="button tonal">Save group layout</button></form>
 <form class="form" id="group-label"><strong>On all devices</strong>
 ${field('Group name', 'group', 'text', 'off', false)}
 <p class="support">Use an existing name to merge groups. Leave blank to ungroup the bookmarks.</p>
 <button class="button filled">Update group</button></form></div>`,
    { dismiss: () => !$('#groups-manager')?.inert },
  );
  const select = $('[name=selectedGroup]'), order = $('#group-order'), rename = $('#group-label');
  function update() {
    const i = select.selectedIndex;
    order.elements.mark.value = groups[i][2];
    order.elements.rank.value = String(i);
    rename.elements.group.value = select.value;
  }
  select.onchange = update;
  update();
  order.onsubmit = (e) => {
    e.preventDefault();
    const rows = groups.map(([k, , m]) => [id(k), m]);
    rows.splice(select.selectedIndex, 1);
    rows.splice(Number(order.elements.rank.value), 0, [id(select.value), order.elements.mark.value]);
    try {
      localStorage.setItem(storage, JSON.stringify(rows));
      closeSheet();
      refresh();
      toast('Group layout saved.');
    } catch (error) {
      feedback(order, error);
    }
  };
  rename.onsubmit = (e) => {
    e.preventDefault();
    const from = select.value,
      to = rename.elements.group.value.trim(),
      n = links.filter((l) => l.group === from).length;
    if (from === to) return feedback(rename, new Error('Choose a different name.'));
    const action = !to
      ? 'Ungroup'
      : groups.some(([k]) => k === to)
      ? 'Merge into “' + to + '” and move'
      : 'Rename to “' + to + '” for';
    if (!window.confirm(action + ' ' + n + ' bookmarks on all devices?')) return;
    commit(
      links.map((l) => l.group === from ? { ...l, group: to } : l),
      links.findIndex((l) => l.group === from),
      'Group updated.',
    );
  };
}
