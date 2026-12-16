'use strict';
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const login = { username: 'browser-admin', password: 'synthetic-browser-password-2026' };
const books = Array.from(
  { length: 8 },
  (_, i) => ({ title: 'Entry ' + i, group: 'Home', url: 'https://test.invalid/' + i, icon: '@home' }),
);
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
async function start(page, links = books) {
  const c = page.request;
  if ((await (await c.get('/api/bootstrap')).json()).setup.required) {
    await c.post('/api/setup/register', {
      data: {
        ...login,
        passwordConfirm: login.password,
        displayName: 'Browser Admin',
        setupSecret: 'synthetic-playwright-setup-secret',
      },
    });
  }
  const sign = await c.post('/api/login', { data: login });
  expect(sign.ok()).toBe(true);
  if (links) {
    const headers = { 'X-CSRF-Token': (await sign.json()).csrfToken };
    expect((await c.put('/api/admin/links', { data: { links }, headers })).ok()).toBe(true);
  }
  await page.context().route('https://**', (r) => r.abort());
  await page.goto('/');
  await expect(page.locator('#bookmarks')).toBeVisible();
}
async function account(p) {
  await p.click('[data-action=profile]');
  await p.click('[data-sheet-account]');
  await p.fill('[name=currentPassword]', login.password);
}
async function personal(p) {
  await p.click('[data-action=profile]');
  await p.click('[data-personal]');
}
test('search in bulk selection never submits changes, and weather retry is accessible', async ({ page }) => {
  let retry = false;
  await page.route(
    'https://api.open-meteo.com/**',
    (route) =>
      route.fulfill(
        retry ? { json: { current: { temperature_2m: 12, weather_code: 0, is_day: 1 } } } : { status: 503, json: {} },
      ),
  );
  await start(page);
  await expect(page.locator('#retry-weather')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  retry = true;
  await page.click('#retry-weather');
  await expect(page.locator('#weather .reading')).toContainText('12');
  await expect(page.locator('#retry-weather')).toBeHidden();
  await page.click('[data-manage]');
  await page.click('[data-bulk]');
  await page.check('[data-option="1"]');
  await page.fill('[name=query]', 'Entry 2');
  await page.press('[name=query]', 'Enter');
  await expect(page.locator('[data-hidden]')).toContainText('1 selected');
  await page.click('[data-show]');
  await expect(page.locator('[data-option="1"]')).toBeChecked();
  expect((await (await page.request.get('/api/data')).json()).links[1].group).toBe('Home');
});
test('different device edits merge and a stale undo is discarded after changing the profile', async ({ page, browser }) => {
  await start(page);
  const other = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    await start(other, null);
    await page.locator('[data-index="1"]').press('Shift+F10');
    await page.click('[data-pin]');
    await expect(page.locator('[data-undo]')).toBeVisible();
    await other.reload();
    await other.locator('[data-index="2"]').press('Shift+F10');
    await other.click('[data-pin]');
    await expect(other.locator('[data-undo]')).toBeVisible();
    await account(page);
    await account(other);
    await other.fill('[name=displayName]', 'Other session');
    await other.click('#account-form [type=submit]');
    await expect(other.locator('[data-sheet-account]')).toBeVisible();
    await page.fill('[name=email]', 'demo@example.test');
    await page.click('#account-form [type=submit]');
    await expect(page.locator('[data-sheet-account]')).toContainText('Other session');
    await page.click('[data-close]');
    await expect(page.locator('[data-undo]')).toHaveCount(0);
    const saved = await (await page.request.get('/api/data')).json();
    expect(saved.links.filter((l) => l.pinned)).toHaveLength(2);
    expect(saved.user.email).toBe('demo@example.test');
    expect(saved.settings.name).toBe('Other session');
    expect((await (await page.request.get('/api/admin/settings/history')).json()).versions.length).toBeGreaterThan(0);
  } finally {
    await other.close();
  }
});
test('lost acknowledgement reconciles saved data without resubmitting', async ({ page }) => {
  await start(page);
  let writes = 0;
  await page.route('**/api/admin/links', async (r) => {
    writes++;
    await r.fetch();
    await r.abort();
  });
  await page.click('.bookmarks-head [data-add]');
  await page.fill('[name=url]', 'https://files.test/');
  await page.fill('[name=title]', 'Files');
  await page.click('#bookmark-form [type=submit]');
  await expect(page.locator('#bookmark-form')).toHaveCount(0);
  expect(writes).toBe(1);
  expect((await (await page.request.get('/api/data')).json()).links).toHaveLength(9);
});
test('tab choices coexist and history navigation protects a draft', async ({ page, context }) => {
  await start(page);
  const b = await context.newPage();
  await b.goto('/');
  await personal(page);
  await personal(b);
  await page.check('[name=shelf]');
  await b.check('[name=sections]');
  await b.click('[data-done]');
  await page.reload();
  await personal(page);
  await expect(page.locator('[name=shelf]')).toBeChecked();
  await expect(page.locator('[name=sections]')).toBeChecked();
  await page.click('[data-done]');
  await page.click('[data-action=profile]');
  await page.click('[data-sheet-admin]');
  await page.fill('[name=name]', 'Draft');
  page.once('dialog', (d) => d.dismiss());
  await page.click('[data-tab=account]');
  await expect(page.locator('[name=name]')).toHaveValue('Draft');
  page.once('dialog', (d) => d.accept());
  await page.click('[data-action=start]');
  await page.click('.bookmarks-head [data-add]');
  await page.fill('[name=title]', 'Bookmark draft');
  page.once('dialog', (d) => d.dismiss());
  await page.goBack();
  await expect(page.locator('#bookmark-form [name=title]')).toHaveValue('Bookmark draft');
});

async function studio(page, name) {
  await page.locator('.design-tools summary').filter({ hasText: name }).click();
}
test('phone presets, custom sections, device view and floating search at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await start(page, Array.from({ length: 36 }, (_, i) => ({ ...books[i % 8], title: 'Example ' + i })));
  await personal(page);
  await studio(page, 'Layout');
  await page.click('[data-preset-name="Wall display"]');
  await expect(page.locator('#search-form')).toBeHidden();
  await page.click('[data-preset-name=Phone]');
  await page.click('[data-preview-part=links] [data-step="-1"]');
  await page.uncheck('[name=showDate]');
  await page.selectOption('[name=clockFormat]', '12');
  await studio(page, 'Cards');
  await page.selectOption('[name=localView]', 'list');
  await page.check('[name=shortEditor]');
  await expect(page.locator('#personal')).toBeVisible();
  expect(await page.locator('#personal').evaluate((x) => x.scrollWidth - x.clientWidth)).toBeLessThan(2);
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.click('[data-done]');
  await page.reload();
  await expect(page.locator('#time')).toContainText(/[ap]m/);
  await expect(page.locator('#date')).toBeHidden();
  await expect(page.locator('.dashboard > :not([hidden])').first()).toHaveAttribute('data-widget', 'search');
  await expect(page.locator('#bookmarks + [data-widget=weather]')).toBeVisible();
  await expect(page.locator('.list-view')).toBeVisible();
  expect((await (await page.request.get('/api/data')).json()).settings.display.linkView).toBe('grid');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.tap('#floating-search');
  await expect(page.locator('#search-input')).toBeFocused();
  await page.click('[data-add]');
  await expect(page.locator('[name=position]')).toBeHidden();
  await page.click('.editor-advanced summary');
  await expect(page.locator('[name=position]')).toBeVisible();
});
test('alternate address, icon, recent visits and local-only search remain on one browser', async ({ page }) => {
  await start(page);
  await personal(page);
  await studio(page, 'Cards');
  await page.check('[name=recent]');
  await page.check('[name=showActions]');
  await page.selectOption('[name=destination]', 'alternate');
  await page.selectOption('[name=searchMode]', 'only');
  await page.click('[data-done]');
  await page.click('[data-index="1"] + [data-more]');
  await page.click('#quick summary');
  await page.fill('[name=alternate]', 'http://home.test:8080/');
  await page.setInputFiles('[name=picture]', 'public/assets/icons/icon-192.png');
  await expect(page.locator('#local-target img')).toBeVisible();
  await page.click('#local-target [type=submit]');
  const card = page.locator('a[data-index="1"]');
  await expect(card).toHaveAttribute('href', 'http://home.test:8080/');
  await expect(card.locator('img')).toHaveAttribute('src', /^data:image\/png/);
  expect((await (await page.request.get('/api/data')).json()).links[1].url).toBe(books[1].url);
  const navigations = [];
  await page.route(/home\.test|duckduckgo\.com|youtube\.com/, (r) => {
    navigations.push(r.request().url());
    return r.abort();
  });
  for (const q of ['!yt private', 'https://home.test/', 'no such service']) {
    await page.fill('#search-input', q);
    await page.press('#search-input', 'Enter');
    await expect(page.locator('#psu-toast-host')).toContainText('No local bookmark');
  }
  expect(navigations).toEqual([]);
  await card.evaluate((a) => a.addEventListener('click', (e) => e.preventDefault()));
  await card.click();
  await expect(page.locator('nav[aria-label="Recently opened"] a')).toBeVisible();
  await page.reload();
  await expect(page.locator('nav[aria-label="Recently opened"] a')).toHaveAttribute('href', 'http://home.test:8080/');
  await expect(card.locator('img')).toBeVisible();
});
test('group ordering stays local and merging updates the shared list with undo', async ({ page }) => {
  await start(page, [...books, { ...books[0], group: 'Cloud' }]);
  await personal(page);
  await page.check('[name=sections]');
  await page.click('[data-done]');
  await page.click('[data-fold]');
  await expect(page.locator('.bookmark-group[open]')).toHaveCount(0);
  await page.click('[data-fold]');
  await page.click('[data-groups]');
  await page.selectOption('[name=rank]', { value: '1' });
  await page.selectOption('[name=mark]', '◆');
  await page.click('#group-order button');
  await expect(page.locator('.bookmark-group').first()).toHaveAttribute('data-group', 'Cloud');
  await page.click('[data-groups]');
  await page.fill('#group-label [name=group]', 'Home');
  page.once('dialog', (d) => d.accept());
  await page.click('#group-label button');
  await expect(page.locator('.bookmark-group')).toHaveCount(1);
  await page.click('[data-undo]');
  await expect(page.locator('.bookmark-group')).toHaveCount(2);
});
test('restore only selected missing addresses without taking over newer shortcuts', async ({ page }) => {
  await start(page, books.map((l, i) => i === 1 ? { ...l, shortcut: 'nas' } : l));
  await start(page, [{ ...books[0], title: 'Edited', shortcut: 'nas' }]);
  await page.click('[data-action=profile]');
  await page.click('[data-recovery]');
  await page.click('[data-inspect="0"]');
  await expect(page.locator('#partial-restore')).toContainText('7 missing');
  await expect(page.locator('#partial-restore')).toContainText('Shortcut in use');
  await page.check('#partial-restore input[value="0"]');
  await page.click('#partial-restore [type=submit]');
  await expect(page.locator('[data-index="1"]')).toBeVisible();
  const saved = (await (await page.request.get('/api/data')).json()).links;
  expect(saved).toHaveLength(2);
  expect(saved[0].title).toBe('Edited');
  expect(saved[0].shortcut).toBe('nas');
  expect(saved[1].title).toBe('Entry 1');
  expect(saved[1].shortcut).toBeFalsy();
});

test('layout backup only transfers visual choices, validates the file and keeps search private', async ({ page }) => {
  await start(page);
  await personal(page);
  await studio(page, 'Layout');
  await page.selectOption('[name=localTheme]', 'sky');
  await page.selectOption('[name=localMode]', 'dark');
  await page.selectOption('[name=searchMode]', 'only');
  await page.click('summary:has-text("Layout backup")');
  const download = page.waitForEvent('download');
  await page.click('[data-save-layout]');
  const file = await (await download).path();
  const data = JSON.parse(await require('node:fs/promises').readFile(file, 'utf8'));
  expect(data.layout.localTheme).toBe('sky');
  expect(data.layout.searchMode).toBeUndefined();
  expect(data.layout.pins).toBeUndefined();
  expect(data.layout.providers).toBeUndefined();
  page.once('dialog', (d) => d.accept());
  await page.click('[data-default-layout]');
  await expect(page.locator('[name=localTheme]')).toHaveValue('shared');
  await page.setInputFiles('[data-load-layout]', {
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...data, layout: { ...data.layout, providers: [] } })),
  });
  await expect(page.locator('#personal [role=alert]')).toContainText('valid Nestiku layout');
  page.once('dialog', (d) => d.accept());
  await page.setInputFiles('[data-load-layout]', file);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'sky');
  await expect(page.locator('[name=searchMode]')).toHaveValue('only');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  await expect(page.locator('#engine')).toBeHidden();
});

test('all local results, provider hints, group navigation and draft-safe tab updates', async ({ page, context }) => {
  await start(page, books.map((l, i) => ({ ...l, group: 'Team ' + i })));
  await page.fill('#search-input', 'Entry');
  await page.click('#suggestions li:last-child');
  await expect(page.locator('#suggestions li')).toHaveCount(8);
  await page.fill('#search-input', '!');
  await page.click('#suggestions li:first-child');
  await expect(page.locator('#search-input')).toHaveValue('!yt ');
  await personal(page);
  await page.check('[name=sections]');
  await page.click('[data-done]');
  await page.selectOption('[name=groupJump]', { value: '7' });
  await expect(page.locator('[data-group="Team 7"] summary')).toBeFocused();
  await page.locator('[data-group="Team 7"] [data-return-groups]').click();
  await expect(page.locator('[name=groupJump]')).toBeFocused();
  const second = await context.newPage();
  await second.goto('/');
  await page.click('.bookmarks-head [data-add]');
  await page.fill('#bookmark-form [name=title]', 'Unfinished');
  await second.locator('[data-index="0"]').press('Shift+F10');
  await second.click('[data-pin]');
  await expect(page.locator('#dashboard-update')).toBeVisible();
  await expect(page.locator('#bookmark-form [name=title]')).toHaveValue('Unfinished');
});

test('remembering a page and sorting the favorite bar do not change shared order', async ({ page }) => {
  await start(page, books.map((l, i) => ({ ...l, pinned: i < 3 })));
  await personal(page);
  await page.check('[name=shelf]');
  await studio(page, 'Cards');
  await page.check('[name=resume]');
  await page.click('[data-done]');
  await page.locator('[data-favorite="2"]').press('Shift+F10');
  await page.click('#quick summary');
  await page.fill('[name=pinPosition]', '1');
  await page.click('#local-target [type=submit]');
  await expect(page.locator('[data-favorite]').first()).toHaveAttribute('data-favorite', '2');
  await page.click('[data-page="1"]');
  await page.reload();
  await expect(page.locator('[data-index="6"]')).toBeVisible();
  expect((await (await page.request.get('/api/data')).json()).links[0].title).toBe('Entry 0');
});
