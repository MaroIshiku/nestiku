'use strict';

const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const viewports = [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

const themes = ['lavender', 'mint', 'sky', 'amber', 'rose', 'graphite'];
const modes = ['light', 'dark'];

test('WCAG, responsive, theme, and modal keyboard contracts', async ({ page }) => {
  await page.route(
    'https://api.open-meteo.com/**',
    (route) => route.fulfill({ json: { current: { temperature_2m: 14 } } }),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Set up admin' })).toBeVisible();
  await assertAxe(page, 'first-run setup');

  const setup = await page.request.post('/api/setup/register', {
    data: {
      setupSecret: 'synthetic-playwright-setup-secret',
      displayName: 'Browser Admin',
      username: 'browser-admin',
      email: '',
      password: 'synthetic-browser-password-2026',
      passwordConfirm: 'synthetic-browser-password-2026',
    },
  });
  expect(setup.ok()).toBeTruthy();
  const { csrfToken } = await setup.json();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Nestiku' })).toBeVisible();
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBeTruthy();
    await assertAxe(page, `${viewport.width}x${viewport.height}`);
  }

  const appData = await (await page.request.get('/api/data')).json();
  for (const theme of themes) {
    for (const mode of modes) {
      const response = await page.request.put('/api/admin/settings', {
        headers: { 'X-CSRF-Token': csrfToken },
        data: {
          ...appData.settings,
          display: { ...appData.settings.display, theme, mode },
        },
      });
      expect(response.ok()).toBeTruthy();
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('html')).toHaveAttribute('data-resolved-mode', mode);
      await assertAxe(page, `${theme}/${mode}`);
    }
  }

  await page.getByRole('button', { name: 'Profile' }).click();
  await expect(page.getByText('Sessions', { exact: true })).toBeVisible();
  await expect(page.getByText('Administration', { exact: true })).toBeVisible();
  const close = page.getByRole('button', { name: 'Close' });
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Log out' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(close).toBeHidden();
});

async function assertAxe(page, context) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations, `axe violations in ${context}`).toEqual([]);
}

test('manage a full page, restore a deletion and find a bookmark on another page', async ({ page }) => {
  let weather = 0;
  await page.route('https://api.open-meteo.com/**', (route) => {
    weather++;
    return route.fulfill({ json: { current: { temperature_2m: 14 } } });
  });
  const bootstrap = await (await page.request.get('/api/bootstrap')).json();
  const account = { username: 'browser-admin', password: 'synthetic-browser-password-2026' };
  const signed = bootstrap.setup.required
    ? await page.request.post('/api/setup/register', {
      data: {
        ...account,
        displayName: 'Browser Admin',
        passwordConfirm: account.password,
        setupSecret: 'synthetic-playwright-setup-secret',
      },
    })
    : await page.request.post('/api/login', { data: account });
  expect(signed.ok()).toBeTruthy();
  const headers = { 'X-CSRF-Token': (await signed.json()).csrfToken };
  const links = Array.from(
    { length: 200 },
    (_, i) => ({
      title: 'Example service ' + (i + 1),
      url: 'http://lab.test:' + (8000 + i),
      icon: 'EX',
      color: i % 10,
    }),
  );
  links[0].title = 'Long'.repeat(25);
  links[199].shortcut = 'lab';
  const seed = async (count) =>
    expect((await page.request.put('/api/admin/links', { headers, data: { links: links.slice(0, count) } })).ok())
      .toBeTruthy();
  await seed(6);
  await page.goto('/');
  await page.getByRole('button', { name: 'Add bookmark' }).click();
  await page.locator('[name=url]').fill('http://nas:8080');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('[data-index]')).toHaveCount(6);
  await page.getByRole('button', { name: 'Add bookmark' }).click();
  await page.locator('[name=url]').fill('http://nas:8080');
  await page.locator('[name=title]').fill('NAS');
  await page.locator('[name=pinned]').check();
  await page.locator('[name=group]').fill('Home');
  await page.locator('[name=shortcut]').fill('files');
  await page.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(page.locator('[data-index="6"]')).toContainText('nas:8080');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('[data-index="6"]').click();
  await page.getByRole('button', { name: 'Delete bookmark' }).click();
  await expect(page.locator('[data-index]')).toHaveCount(6);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('[data-index="6"]')).toContainText('NAS');
  await expect.poll(() => weather).toBe(1);
  await page.reload();
  await page.getByRole('button', { name: 'Profile' }).click();
  await page.getByText('Customize this device').click();
  await page.locator('[name=deviceLayout]').selectOption('wide');
  await page.locator('[data-pref=clock]').uncheck();
  await page.locator('[data-pref=newTab]').check();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-layout', 'wide');
  await expect(page.locator('html')).toHaveAttribute('data-clock', 'false');
  await expect(page.locator('a[data-index]').first()).toHaveAttribute('target', '_blank');
  await page.locator('#search-input').fill('files');
  await expect(page.getByRole('option', { name: /NAS/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await seed(200);
  await page.reload();
  await expect(page.locator('.pager')).toContainText('34');
  await expect(page.locator('[data-add]')).toBeDisabled();
  for (const viewport of [{ width: 320, height: 700 }, ...viewports]) {
    await page.setViewportSize(viewport);
    for (const theme of themes) {
      for (const mode of modes) {
        await page.evaluate(([theme, mode]) => {
          document.documentElement.dataset.theme = theme;
          document.documentElement.dataset.resolvedMode = mode;
        }, [theme, mode]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      }
    }
  }
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('[data-index="0"]').click();
  await assertAxe(page, 'bookmark editor');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-index="0"]')).toBeFocused();
  await page.locator('#search-input').fill('lab');
  await expect(page.locator('#result-0')).toContainText('Example service 200');
  await seed(0);
});

test('bulk editing, selective import and restore round-trip with the server', async ({ page }) => {
  await page.route('https://api.open-meteo.com/**', (r) => r.fulfill({ json: { current: { temperature_2m: 14 } } }));
  const auth = { username: 'browser-admin', password: 'synthetic-browser-password-2026' };
  const bootstrap = await (await page.request.get('/api/bootstrap')).json();
  const login = bootstrap.setup.required
    ? await page.request.post('/api/setup/register', {
      data: {
        ...auth,
        displayName: 'Browser Admin',
        passwordConfirm: auth.password,
        setupSecret: 'synthetic-playwright-setup-secret',
      },
    })
    : await page.request.post('/api/login', { data: auth });
  const headers = { 'X-CSRF-Token': (await login.json()).csrfToken };
  const seed = [{ title: 'Media', url: 'http://local.test:8080', shortcut: 'media', icon: '@video' }];
  expect((await page.request.put('/api/admin/links', { headers, data: { links: seed } })).ok()).toBe(true);
  await page.goto('/');
  await page.locator('[data-manage]').click();
  await page.locator('[data-transfer]').click();
  await page.locator('[data-file]').setInputFiles({
    name: 'links.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([
      { title: 'New', url: 'http://new.test' },
      { title: 'Other', url: 'http://other.test', shortcut: 'media' },
    ])),
  });
  await page.locator('[data-row="1"]').check();
  await page.locator('[data-row="0"]').uncheck();
  await page.locator('[data-import]').click();
  await expect(page.locator('[data-index="1"]')).toContainText('Other');
  await page.locator('[data-bulk]').click();
  await page.locator('[data-all]').check();
  await page.locator('#bulk [name=group]').fill('Shared');
  await page.locator('#bulk [type=submit]').click();
  await expect(page.locator('.link-group')).toHaveCount(2);
  await page.locator('[data-action=profile]').click();
  await page.locator('[data-recovery]').click();
  page.once('dialog', (d) => d.accept());
  await page.locator('[data-version="0"]').click();
  await expect(page.locator('[data-versions]')).toHaveCount(0);
  await expect(page.locator('[data-index]')).toHaveCount(2);
  await expect(page.locator('.link-group')).toHaveCount(0);
  const links = (await (await page.request.get('/api/data')).json()).links;
  expect(links[0].shortcut).toBe('media');
  expect(links[1].shortcut).toBeUndefined();
});
