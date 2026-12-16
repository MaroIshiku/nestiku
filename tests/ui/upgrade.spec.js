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
