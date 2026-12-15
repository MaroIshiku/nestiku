'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');

test('local design implementation matches the versioned lock', () => {
  const root = path.resolve(__dirname, '..');
  const lock = JSON.parse(readFileSync(path.join(root, '.ishiku/design-system.lock')));
  assert.equal(lock.application.id, 'nestiku');
  for (const name of ['public/styles.css', 'public/js/theme.js', 'public/design-system/tokens.css']) {
    const entry = lock.implementation.find((item) => item.path === name);
    assert.ok(entry, name);
    assert.equal(createHash('sha256').update(readFileSync(path.join(root, name))).digest('hex'), entry.sha256, name);
  }
});
