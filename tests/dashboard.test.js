'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const links = Array.from({ length: 200 }, (_, i) => ({
  title: 'Bookmark ' + (i + 1),
  url: 'http://lab.test:' + (8000 + i) + '/',
  icon: 'BM',
  color: 1,
}));

test('bookmark search ranks shortcuts and exact titles across every page', async () => {
  const { matches } = await import('../public/dashboard.js');
  const sample = links.slice(0, -1).concat({ ...links.at(-1), shortcut: 'ha', group: 'Home' });
  assert.equal(matches(sample, ' HA ')[0], sample.at(-1));
  assert.equal(matches(sample, 'home')[0], sample.at(-1));
  assert.equal(matches(sample, 'lab.test:8199')[0], sample.at(-1));
  assert.equal(matches(sample, 'bookmark 2')[0], sample[1]);
  assert.equal(matches(sample, 'book').length, 5);
  assert.deepEqual(matches(sample, ' '), []);
});

test('direct navigation distinguishes local hosts, ports, addresses and web queries', async () => {
  const { directUrl, domain } = await import('../public/js/dom.js');
  for (
    const [q, url] of [
      ['http://nas:8080', 'http://nas:8080/'],
      ['http://[::1]:8080', 'http://[::1]:8080/'],
      ['localhost:8080', 'https://localhost:8080/'],
      ['lab:8080/path', 'https://lab:8080/path'],
      ['example.com', 'https://example.com/'],
      ['https://intranet', 'https://intranet/'],
      ['home assistant', ''],
      ['foo', ''],
      ['ftp://lab.test', ''],
    ]
  ) assert.equal(directUrl(q), url);
  assert.equal(domain(links[1].url), 'lab.test:8001');
});

test('page size compatibility and moving a bookmark across pages without mutating the source', async () => {
  const { layout, move } = await import('../public/bookmarks.js');
  for (const linksPerPage of [4, 6, 8, 9, 12]) assert.equal(layout({ linksPerPage }).count, linksPerPage);
  assert.equal(layout({ linkView: 'list', listPerPage: 1, gridPreset: '3x4' }).count, 1);
  const next = move(links, 5, 6);
  assert.equal(next[6], links[5]);
  assert.deepEqual(move(next, 6, 5), links);
});

test('the password action is a boolean and profile-only requests omit new credentials', async () => {
  const { accountUpdate } = await import('../public/actions.js');
  const profile = { displayName: 'Sample', username: 'demo', currentPassword: 'synthetic-example' };
  const data = accountUpdate({ ...profile, password: '', passwordConfirm: '' });
  assert.equal(data.changePassword, false);
  assert.equal('password' in data, false);
  assert.throws(() => accountUpdate({ ...profile, password: 'synthetic-changed' }));
  const result = accountUpdate({ ...profile, password: 'synthetic-changed', passwordConfirm: 'synthetic-changed' });
  assert.equal(result.changePassword, true);
});

test('import preview is additive, counts duplicates, skips invalid addresses and reports overflow', async () => {
  const { preview, recordsFromFile } = await import('../public/transfer.js');
  const rows = recordsFromFile(JSON.stringify({ links: [links[0], links[1], links[1], { url: 'not a link' }, null] }));
  const result = preview([links[0]], rows);
  assert.deepEqual([result.additions.length, result.duplicates, result.invalid], [1, 2, 2]);
  assert.equal(preview(links, [{ url: 'https://extra.test' }]).excess, 1);
  assert.equal(preview([], links).excess, 0);
  assert.equal(preview([], [{ ...links[0], icon: 'https://image.test/image.png' }]).additions[0].icon, 'B1');
});

test('exact aliases and weather conditions retain ordinary web search behavior', async () => {
  const { exactShortcut } = await import('../public/dashboard.js');
  const { condition, weatherSymbol } = await import('../public/conditions.js');
  const pages = [{ title: 'Remote library', shortcut: 'lib' }];
  assert.equal(exactShortcut(pages, ' LIB '), pages[0]);
  assert.equal(exactShortcut(pages, 'lib reviews'), undefined);
  assert.equal(condition(0, 0).shape, 'moon');
  assert.equal(condition(1, 1).shape, 'sun');
  assert.equal(condition(61).shape, 'rain');
  assert.equal(condition(95).shape, 'storm');
  assert.equal(condition(null).shape, 'cloud');
  assert.match(weatherSymbol('snow'), /svg/);
});

test('device preferences retain defaults without local storage and reject unknown layouts', async () => {
  const { preferences } = await import('../public/preferences.js');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('Unavailable');
      },
    });
    assert.deepEqual(preferences(), { layout: 'center', clock: true, greeting: true, newTab: false, adaptive: true });
    const values = { 'nestiku-layout': 'other', 'nestiku-clock': 'false', 'nestiku-newTab': 'true' };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key) => values[key] } });
    assert.equal(preferences().layout, 'center');
    assert.equal(preferences().clock, false);
    assert.equal(preferences().newTab, true);
    values['nestiku-layout'] = 'wide';
    assert.equal(preferences().layout, 'wide');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});
