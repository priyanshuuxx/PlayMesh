import { test, expect } from '@playwright/test';
test('explore offers individual games in the sports dropdown', async ({ page }) => {
  await page.goto('/explore');
  const sports = page.getByRole('combobox', { name: 'Filter by sport' });
  await expect(sports.locator('option')).toHaveCount(21);
  await sports.selectOption({ label: 'Cricket' });
  await expect(page).toHaveURL(/\bsport=Cricket\b/);
  await sports.selectOption({ label: 'Badminton' });
  await expect(sports).toHaveValue('Badminton');
  await sports.selectOption('');
  await expect(page).toHaveURL(/\/explore$/);
});
test('development server boots the React app under its CSP', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Never Play Alone.' })).toBeVisible();
  expect(response?.headers()['content-security-policy']).toMatch(/script-src[^;]*'unsafe-inline'/);
  expect((await page.request.get('/favicon.svg')).status()).toBe(200);
  expect(errors).toEqual([]);
});
for (const width of [360, 390, 768, 1024, 1440])
  test('discovery at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Never Play Alone.' })).toBeVisible();
    await expect(page.locator('.card').first()).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await page.getByRole('link', { name: 'Explore games', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search games' }).fill('no such fixture');
    await expect(page.getByText('No games match this search')).toBeVisible();
  });
test('registration, join, save and leave', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Court player');
  await page.getByLabel('Email', { exact: true }).fill(crypto.randomUUID() + '@example.test');
  await page.getByLabel('Password (at least 10 characters)').fill(crypto.randomUUID());
  await page.getByLabel('I am 18 or older').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Player profile' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Never Play Alone.' })).toBeVisible();
  await page.goto('/explore');
  await page.locator('.card').first().click();
  await page.getByRole('button', { name: 'Confirm my place' }).click();
  await expect(page.getByText('Your place is confirmed.', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save game', exact: true }).click();
  await page.goto('/saved');
  await expect(page.locator('.card')).toHaveCount(1);
  await page.locator('.card').click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Leave game' }).click();
  await expect(page.getByRole('button', { name: 'Confirm my place' })).toBeVisible();
});
test('owner publishes a venue session, edits price, uploads a real image and opens its lobby', async ({
  page,
}) => {
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Fixture owner');
  await page.getByLabel('Email', { exact: true }).fill(crypto.randomUUID() + '@example.test');
  await page.getByLabel('Password (at least 10 characters)').fill(crypto.randomUUID());
  await page.getByLabel('Account type').selectOption('owner');
  await page.getByLabel('I am 18 or older').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Player profile' })).toBeVisible();
  await page.getByRole('link', { name: 'Choose my playing area' }).click();
  await page.getByLabel('Area name').fill('Fixture City');
  await page.getByRole('button', { name: 'Use this area' }).click();
  await expect(page.getByRole('heading', { name: 'Player profile' })).toBeVisible();
  await page.goto('/venues/new');
  await page.getByLabel('Venue name').fill('Playwright court');
  await page.getByLabel('Public address').fill('North park');
  await page.getByLabel('City', { exact: true }).fill('Fixture City');
  await page.getByLabel('Latitude').fill('22.75');
  await page.getByLabel('Longitude').fill('75.89');
  await page.getByRole('button', { name: 'Add venue' }).click();
  await expect(page.getByRole('heading', { name: 'Playwright court' })).toBeVisible();
  await page.getByRole('button', { name: 'Show location on map' }).click();
  await expect(page.locator('.leaflet-container')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Route directions' })).toHaveAttribute(
    'href',
    /22.75%2C75.89/,
  );
  await page.locator('input[type=file]').setInputFiles('public/assets/images/venues/tennis.jpg');
  await page.getByRole('button', { name: 'Upload photos' }).click();
  await expect(page.getByRole('button', { name: 'Remove photo' })).toBeVisible();
  await page.getByLabel('Session title').fill('Fixture paid session');
  await page.getByLabel('Price per player').fill('80');
  await page.getByRole('button', { name: 'Publish available session' }).click();
  await expect(page.getByRole('heading', { name: 'Fixture paid session' })).toBeVisible();
  await page.goto('/owner');
  await page.getByLabel('Last-minute offer').fill('50');
  await page.getByRole('button', { name: 'Publish lower price' }).click();
  await expect(page.getByText(/₹50/)).toBeVisible();
});
test('guest navigation, image decoding and console checks', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('response', (response) => {
    if (response.status() === 429) errors.push(`HTTP 429 ${response.url()}`);
  });
  for (const path of [
    '/',
    '/explore',
    '/teams',
    '/venues',
    '/gaming',
    '/communities',
    '/about',
    '/privacy',
    '/guidelines',
    '/play-anything',
    '/challenges',
  ]) {
    await page.goto(path);
    await expect(page.locator('main h1').first()).toBeVisible();
    for (const image of await page.locator('main img').all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate((element: HTMLImageElement) => element.decode());
    }
  }
  expect(errors).toEqual([]);
});
