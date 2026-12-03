import { test, expect } from '@playwright/test';

test('choose a locality, zoom, move the pin and save the device location', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 22.72, longitude: 75.86, accuracy: 9 });
  const place = { city: 'Indore', label: 'Palasia, Indore', lat: 22.728, lng: 75.889 };
  await page.route('https://tile.openstreetmap.org/**', (r) =>
    r.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6xoAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  );
  await page.route('**/api/places/search?**', (r) =>
    r.fulfill({ json: { places: [place], offline: false } }),
  );
  await page.route('**/api/places/reverse?**', (r) =>
    r.fulfill({ json: { city: 'Indore', label: 'Selected locality, Indore' } }),
  );
  await page.goto('/location');
  await page.getByLabel('Search city or locality').fill('Palasia');
  await page.getByRole('button', { name: 'Search places' }).click();
  await page.getByRole('button', { name: place.label }).click();
  await expect(page.getByLabel('Latitude')).toHaveValue('22.728');
  await page.locator('.leaflet-control-zoom-in').click();
  await page.locator('.leaflet-container').click({ position: { x: 180, y: 100 } });
  await expect(page.getByText('Selected locality, Indore', { exact: true })).toBeVisible();
  const before = await page.getByLabel('Longitude').inputValue();
  const pin = page.locator('.playing-pin');
  await pin.scrollIntoViewIfNeeded();
  const box = await pin.boundingBox();
  if (!box) throw Error('Missing selected pin');
  await page.mouse.move(box.x + 12, box.y + 15);
  await page.mouse.down();
  await page.mouse.move(box.x + 52, box.y + 30, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel('Longitude')).not.toHaveValue(before);
  await page.getByRole('button', { name: 'Use current location' }).click();
  await expect(page.getByLabel('Latitude')).toHaveValue('22.72');
  await expect(page.getByText(/Device accuracy about 9 m/)).toBeVisible();
  await page.getByRole('button', { name: 'Use this area' }).click();
  await expect(page).toHaveURL(/explore/);
  await page.reload();
  await expect(page.getByText(/Around Selected locality, Indore/)).toBeVisible();
});

test('tile refusal and denied location keep manual selection available', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: (_: unknown, deny: (e: { code: number }) => void) => deny({ code: 1 }),
      },
    }),
  );
  await page.route('https://tile.openstreetmap.org/**', (r) =>
    r.fulfill({ status: 403, body: 'Access blocked' }),
  );
  await page.goto('/location');
  await expect(page.getByRole('button', { name: 'Retry map' })).toBeVisible();
  await page.getByRole('button', { name: 'Use current location' }).click();
  await expect(page.getByText(/Location permission denied/)).toBeVisible();
  await page.getByLabel('Area name').fill('Manual area');
  await page.getByLabel('Latitude').fill('0');
  await page.getByLabel('Longitude').fill('0');
  await page.getByRole('button', { name: 'Use this area' }).click();
  await expect(page.getByText(/Around Manual area/)).toBeVisible();
});

test('discovery, Gaming Hub and team challenges render their maps', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ status: 204 }));
  for (const path of ['/explore?view=map&radius=1', '/gaming?view=map&radius=15', '/challenges']) {
    await page.goto(path);
    if (path === '/challenges')
      await page.getByRole('button', { name: 'Show challenge map' }).click();
    await expect(page.locator('.leaflet-control-zoom-in')).toBeVisible();
    await expect(
      page.locator('.leaflet-control-attribution a[href*="openstreetmap.org/copyright"]'),
    ).toBeVisible();
  }
});
