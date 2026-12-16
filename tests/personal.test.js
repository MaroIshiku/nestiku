'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('search commands encode the query and reject unsafe or unknown providers', async () => {
  const { shortcutSearch, validateProvider } = await import('../public/personal.js');
  assert.equal(shortcutSearch('ordinary text'), null);
  assert.equal(shortcutSearch('!yt dogs & cats'), 'https://www.youtube.com/results?search_query=dogs%20%26%20cats');
  assert.equal(
    shortcutSearch('!LIB garden #1', [['lib', 'http://books.test:1234/?search={q}']]),
    'http://books.test:1234/?search=garden%20%231',
  );
  assert.throws(() => shortcutSearch('!unknown private'));
  for (
    const url of [
      'javascript:{q}',
      'https://{q}/',
      'https://user:pass@example.org/{q}',
      'https://example.org',
      'https://test/{q}/{q}',
    ]
  ) assert.throws(() => validateProvider('test', url));
});

test('bulk moves preserve selection order, original arrays and metadata', async () => {
  const { changeMany, localIcon } = await import('../public/organize.js');
  const links = ['A', 'B', 'C', 'D'].map((title) => ({ title, icon: '@home', group: 'Old' }));
  const result = changeMany(links, [3, 1], 'move', 1);
  assert.deepEqual(result.map((l) => l.title), ['B', 'D', 'A', 'C']);
  assert.throws(() => changeMany(links, [1, 3], 'move', 4));
  assert.equal(changeMany(links, [1, 2], 'delete').length, 2);
  assert.equal(changeMany(links, [2], 'group', ' Home ')[2].group, 'Home');
  assert.equal(links[2].group, 'Old');
  assert.match(localIcon('@home'), /^<svg/);
  assert.equal(localIcon('@constructor'), '');
});
test('importing a shortcut collision requires an explicit selection without that shortcut', async () => {
  const { preview } = await import('../public/transfer.js');
  const result = preview([{ url: 'https://one.test/', shortcut: 'web' }], [
    { url: 'https://two.test/', shortcut: 'WEB', icon: '@photos' },
    { url: 'https://two.test/' },
  ]);
  assert.equal(result.duplicates, 1);
  assert.equal(result.additions.length, 0);
  assert.equal(result.conflicts[0].link.icon, '@photos');
  assert.equal('shortcut' in result.conflicts[0].link, false);
});

test('selected imports retain file order and release unclaimed shortcuts', async () => {
  const { preview, chosenRows } = await import('../public/transfer.js');
  const records = ['alpha', 'beta', 'gamma'].map((title, i) => ({
    title,
    url: 'https://' + title + '.test/',
    shortcut: i < 2 ? 'x' : '',
  }));
  const { rows } = preview([], records);
  const picked = chosenRows([], rows, new Set([1, 2]));
  assert.equal(picked[1].shortcut, 'x');
  assert.deepEqual(picked.map((l) => l.title), ['alpha', 'beta', 'gamma']);
  assert.equal(chosenRows([], rows, new Set([0, 1]))[1].shortcut, undefined);
});
