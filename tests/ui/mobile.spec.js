'use strict';

const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 915 }, reducedMotion: 'reduce' });

const sizes = [[320, 568], [360, 800], [390, 844], [412, 915], [768, 1024], [844, 390], [1440, 900], [1920, 1080]];
const themes = ['lavender', 'mint', 'sky', 'amber', 'rose', 'graphite'];

async function start(page, count = 8, statusAvailable = false) {
  const bootstrap = await (await page.request.get('/api/bootstrap')).json();
  const user = { username: 'preview', displayName: 'Alex' };
  const links = ['Photos', 'Music', 'Storage', 'Calendar', 'Books', 'Cloud', 'Notes', 'Recipes'].slice(0, count)
    .map((title, i) => ({
      title,
      url: 'https://' + title.toLowerCase() + '.test/',
      icon: title.slice(0, 2).toUpperCase(),
      color: i,
      group: i === 1 ? 'Media' : '',
      pinned: i === 0,
    }));
  const settings = {
    name: 'Alex',
    display: { gridPreset: '3x2', linkView: 'grid', searchEngine: 'duckduckgo', mode: 'light', theme: 'lavender' },
    weather: { enabled: true, refreshMinutes: 30, unit: 'celsius' },
    location: { name: 'Hamburg, Germany', timezone: 'Europe/Berlin', latitude: 53.55, longitude: 10 },
  };
  await page.clock.setFixedTime(new Date('2026-03-19T07:25:00Z'));
  await page.route('**/api/bootstrap*', (route) =>
    route.fulfill({
      json: {
        ...bootstrap,
        setup: { required: false },
        authenticated: true,
        user,
      },
    }));
  await page.route('**/api/data', (route) =>
    route.fulfill({
      json: {
        app: bootstrap.app,
        user,
        searchEngines: bootstrap.searchEngines,
        settings,
        links,
        statusAvailable,
      },
    }));
  await page.route(
    'https://api.open-meteo.com/**',
    (route) => route.fulfill({ json: { current: { temperature_2m: 14, weather_code: 2, is_day: 1 } } }),
  );
  await page.goto('/');
  await expect(page.locator('#weather .reading')).toBeVisible();
}

async function shot(page, name) {
  const { width, height } = page.viewportSize();
  await page.screenshot({
    path: `.ishiku/reports/views/${width}x${height}-${name}.jpg`,
    animations: 'disabled',
    quality: 80,
    scale: 'css',
  });
}

async function fits(page) {
  const overflow = await page.evaluate(() => {
    const nodes = [
      document.documentElement,
      ...document.querySelectorAll(
        '.nestiku-sheet, .settings-panel, .hero, .bookmarks, .sheet-head, .profile-section-panel, .form',
      ),
    ];
    return nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map(
      (n) => [n.className, n.clientWidth, n.scrollWidth],
    );
  });
  expect(overflow, JSON.stringify(page.viewportSize())).toEqual([]);
}

async function accessible(page) {
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
}

test('phone dashboard keeps primary actions visible and touch targets usable', async ({ page }) => {
  await start(page);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await fits(page);
    await shot(page, 'dashboard');
    if (width <= 560) {
      const small = await page.locator('button, select, input, summary, a[data-index]').evaluateAll((nodes) =>
        nodes.filter((n) => n.getClientRects().length && (n.offsetWidth < 44 || n.offsetHeight < 44))
          .map((n) => [n.outerHTML.slice(0, 100), n.offsetWidth, n.offsetHeight])
      );
      expect(small, String(width)).toEqual([]);
      const search = await page.locator('#search-input').boundingBox();
      const submit = await page.locator('#search-form button').boundingBox();
      expect(Math.abs(search.y - submit.y)).toBeLessThan(3);
      await expect(page.locator('[data-index="0"]')).toBeInViewport({ ratio: 1 });
      if (width >= 390) await expect(page.locator('[data-index="5"]')).toBeInViewport({ ratio: 1 });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await accessible(page);
  await page.locator('#engine').selectOption('brave');
  await expect(page.locator('#engine-label')).toHaveText('BRV');
  await page.locator('#search-input').fill('photos');
  await expect(page.getByRole('option', { name: /Photos/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('[data-pins]').tap();
  await expect(page.locator('[data-index]')).toHaveCount(1);
  await page.locator('[data-pins]').tap();
  await page.locator('[data-action=profile]').tap();
  await page.locator('[data-compact]').check();
  await page.locator('[data-close]').tap();
  await shot(page, 'compact');
  await expect(page.locator('.links-grid')).toHaveCSS('grid-template-columns', /^\S+ \S+ \S+$/);
});

test('touch paging preserves vertical scrolling, taps and edit mode', async ({ page }) => {
  await start(page);
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (dx, dy) => {
    const grid = await page.locator('.links-grid').boundingBox();
    const x = grid.x + grid.width / 2;
    const y = grid.y + 48;
    for (let i = 0; i <= 6; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: i === 0 ? 'touchStart' : 'touchMove',
        touchPoints: [{ x: x + dx * i / 6, y: y + dy * i / 6 }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipe(-120, 4);
  await expect(page.locator('[data-index="6"]')).toBeVisible();
  await swipe(120, 0);
  await expect(page.locator('[data-index="0"]')).toBeVisible();
  await swipe(-20, -90);
  await expect(page.locator('[name=page]')).toHaveValue('1');
  await page.locator('[data-manage]').tap();
  await swipe(-120, 0);
  await expect(page.locator('[name=page]')).toHaveValue('1');
  await page.locator('[data-index="0"]').tap();
  await expect(page.locator('#bookmark-form [name=title]')).toHaveValue('Photos');
});

test('sheet actions remain reachable in a short viewport and settings reflow', async ({ page }) => {
  await start(page);
  await page.locator('.bookmarks-head [data-add]').tap();
  await page.locator('[name=url]').fill('http://nas:8080');
  await page.keyboard.press('Enter');
  await expect(page.locator('[name=title]')).toBeFocused();
  for (const [width, height] of [[412, 915], [390, 380], [320, 320], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await fits(page);
    await expect(page.locator('[name=title]')).toBeInViewport({ ratio: 1 });
    await shot(page, 'editor');
    await expect(page.locator('#bookmark-form [type=submit]')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-cancel]')).toBeInViewport({ ratio: 1 });
  }
  await page.locator('[name=position]').tap();
  await expect(page.locator('[name=position]')).toBeInViewport({ ratio: 1 });
  await page.locator('[data-cancel]').tap();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('[data-action=profile]').tap();
  await page.getByText('Customize this device').tap();
  await fits(page);
  await shot(page, 'profile');
  await page.locator('[data-sheet-admin]').tap();
  await expect(page.locator('#settings-form')).toBeVisible();
  await fits(page);
  await expect(page.locator('[data-action=start]')).toBeInViewport({ ratio: 1 });
  await shot(page, 'settings');
  await page.locator('[data-tab=account]').tap();
  await fits(page);
  await page.locator('[data-action=start]').tap();
  await expect(page.locator('[data-index]')).toHaveCount(6);
});

test('capture deterministic theme, empty and error states', async ({ page }) => {
  test.setTimeout(120000);
  await start(page, 0);
  await page.setViewportSize({ width: 320, height: 568 });
  const add = page.locator('.empty [data-add]');
  await expect(add).toBeVisible();
  expect((await add.boundingBox()).height).toBeLessThanOrEqual(48);
  await shot(page, 'empty');
  for (const [width, height] of sizes.filter(([w]) => [390, 412, 768, 1440, 1920].includes(w))) {
    await page.setViewportSize({ width, height });
    for (const theme of themes) {
      for (const mode of ['light', 'dark']) {
        await page.evaluate(([t, m]) => {
          document.documentElement.dataset.theme = t;
          document.documentElement.dataset.resolvedMode = m;
        }, [theme, mode]);
        await fits(page);
        await shot(page, `empty-${theme}-${mode}`);
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/data', (route) => route.fulfill({ status: 503, json: { message: 'Please retry.' } }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await fits(page);
  await shot(page, 'error');
});

test('personal layout, local favorites, grouped sections and quick actions survive reload', async ({ page }) => {
  await start(page);
  await page.locator('[data-action=profile]').tap();
  await page.locator('[data-personal]').tap();
  await page.locator('[name=shelf]').check();
  await page.locator('[name=sections]').check();
  await page.locator('[name=order]').selectOption('search');
  await page.locator('[name=background]').selectOption('dawn');
  await page.locator('[name=sort]').selectOption('title');
  await page.locator('[name=size]').selectOption('small');
  await fits(page);
  await shot(page, 'personal');
  await accessible(page);
  await page.locator('[data-done]').tap();
  await expect(page.locator('.bookmark-group')).toHaveCount(2);
  await expect(page.locator('[data-favorite]')).toHaveCount(1);
  const card = page.locator('[data-index="1"]');
  await card.scrollIntoViewIfNeeded();
  const bounds = await card.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: bounds.x + 24, y: bounds.y + 24 }],
  });
  await expect(page.locator('#quick')).toBeVisible({ timeout: 3000 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.locator('[data-local]').tap();
  await page.reload();
  await expect(page.locator('[data-favorite]')).toHaveCount(2);
  await expect(page.locator('.hero > :first-child')).toHaveId('search-form');
  await expect(page.locator('html')).toHaveAttribute('data-background', 'dawn');
  await page.locator('[data-group="Media"] summary').tap();
  await expect(card).toBeHidden();
  await page.locator('[data-group="Media"] summary').tap();
  await expect(card).toBeVisible();
  for (const [width, height] of [[320, 568], [412, 915], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await fits(page);
    await shot(page, 'groups');
  }
  await accessible(page);
  await page.locator('[data-manage]').click();
  await page.locator('[data-bulk]').click();
  await page.locator('[name=query]').fill('photos');
  await page.locator('[data-all]').check();
  await expect(page.locator('#bulk [type=submit]')).toHaveText('Apply to 1 selected');
  await page.keyboard.press('Escape');
  await page.locator('[data-index="0"]').click();
  await page.locator('[name=title]').fill('Unsaved');
  page.once('dialog', (d) => d.dismiss());
  await page.keyboard.press('Escape');
  await expect(page.locator('[name=title]')).toHaveValue('Unsaved');
});

test('photo stays in the browser, custom search only navigates on submit', async ({ page }) => {
  await start(page);
  await page.locator('[data-action=profile]').tap();
  await page.locator('[data-personal]').tap();
  await page.locator('[name=background]').selectOption('photo');
  await page.locator('[data-photo] input').setInputFiles('public/assets/icons/icon-128.png');
  await expect.poll(() =>
    page.evaluate(() => localStorage.getItem('nestiku-wallpaper')?.startsWith('data:image/jpeg;'))
  ).toBe(true);
  await page.getByText('Search shortcuts', { exact: true }).tap();
  await page.locator('[name=alias]').fill('lib');
  await page.locator('[name=template]').fill('https://books.test/?query={q}');
  await page.getByRole('button', { name: 'Add shortcut' }).tap();
  await page.locator('[data-done]').tap();
  await page.reload();
  await expect(page.locator('.dashboard')).toHaveCSS('isolation', 'isolate');
  await shot(page, 'photo');
  let visits = 0;
  await page.route('https://books.test/**', (route) => {
    visits++;
    return route.fulfill({ body: 'ok' });
  });
  await page.locator('#search-input').fill('!lib sea & sky');
  expect(visits).toBe(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('https://books.test/?query=sea%20%26%20sky');
  expect(visits).toBe(1);
});

test('mobile editor preserves edits across a lost connection and reuses a saved icon', async ({ page }) => {
  await start(page, 1);
  let attempts = 0;
  const path = '/user-icons/' + 'a'.repeat(64) + '.png';
  await page.route('**/api/admin/favicon*', (route) => route.fulfill({ json: { icon: path, color: 2 } }));
  await page.route('**/user-icons/*', (route) => route.fulfill({ path: 'public/assets/icons/icon-64.png' }));
  await page.route('**/api/admin/links', (route) => {
    if (++attempts === 1) return route.abort();
    return route.fulfill({ json: { links: route.request().postDataJSON().links, revision: '2' } });
  });
  const add = page.locator('.bookmarks-head [data-add]');
  await add.tap();
  await page.locator('[name=url]').fill('https://files.test/');
  await page.locator('[name=title]').fill('Files');
  await page.locator('[data-fetch]').tap();
  await expect(page.locator('[name=icon]')).toHaveValue(path);
  const save = page.locator('#bookmark-form [type=submit]');
  await save.tap();
  await expect(page.locator('#bookmark-form [role=alert]')).toContainText('Could not confirm');
  await expect(page.locator('[name=title]')).toHaveValue('Files');
  await expect(page.locator('[name=icon]')).toHaveValue(path);
  await save.tap();
  await expect(page.locator('[data-index="1"]')).toContainText('Files');
  expect(attempts).toBe(2);
  await add.tap();
  await page.getByText('Reuse saved icons').tap();
  await page.locator('[data-symbol^="/user-icons/"]').tap();
  await expect(page.locator('[name=icon]')).toHaveValue(path);
  await page.getByText('Service icons', { exact: true }).tap();
  await page.locator('[data-symbol="@photos"]').tap();
  await expect(page.locator('[name=icon]')).toHaveValue('@photos');
  await fits(page);
});

test('service status requires opt-in and weather resumes after leaving minimal mode', async ({ page }) => {
  let checks = 0;
  await page.route('**/api/admin/status', (route) => {
    checks++;
    return route.fulfill({ json: { monitors: [['photos', 'Up']] } });
  });
  await start(page, 2, true);
  const preferences = async () => {
    await page.locator('[data-action=profile]').tap();
    await page.locator('[data-personal]').tap();
  };
  await preferences();
  expect(checks).toBe(0);
  await page.locator('[name=minimal]').check();
  await page.locator('[name=status]').check();
  await page.locator('[data-done]').tap();
  await expect(page.locator('[data-monitor="0"]')).toHaveText('Up');
  await expect(page.locator('[data-monitor="1"]')).toBeHidden();
  await page.reload();
  await expect(page.locator('[data-monitor="0"]')).toBeVisible();
  await expect(page.locator('#outlook')).toBeHidden();
  await preferences();
  await page.locator('[name=status]').uncheck();
  await page.locator('[name=minimal]').uncheck();
  await page.locator('[data-done]').tap();
  await expect(page.locator('[data-monitor="0"]')).toBeHidden();
  await expect(page.locator('#weather .reading')).toBeVisible();
});
