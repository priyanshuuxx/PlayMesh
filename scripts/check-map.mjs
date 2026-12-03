import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 780, height: 820 } });
  const received = [];
  page.on('response', async (response) => {
    if (new URL(response.url()).hostname === 'tile.openstreetmap.org') {
      const request = await response.request().allHeaders();
      received.push({
        status: response.status(),
        referer: request.referer ?? null,
        cache: response.headers()['cache-control'],
      });
    }
  });
  page.on('requestfailed', (r) => {
    if (r.url().includes('tile.openstreetmap.org'))
      console.log('Tile request failure', r.failure());
  });
  const doc = await page.goto(
    (process.env.MAP_CHECK_ORIGIN || 'http://127.0.0.1:4173') + '/location',
  );
  console.log('Document referrer policy:', doc.headers()['referrer-policy']);
  await page.locator('.leaflet-container').first().waitFor();
  await page
    .waitForFunction(
      () => [...document.querySelectorAll('.leaflet-tile')].some((i) => i.complete),
      {},
      { timeout: 15000 },
    )
    .catch(() => {});
  await page.waitForTimeout(800);
  if (process.env.MAP_CHECK_IMAGE)
    await page.locator('.leaflet-container').screenshot({ path: process.env.MAP_CHECK_IMAGE });
  console.log('Tile responses', received);
  console.log('Loaded tiles', await page.locator('.leaflet-tile-loaded').count());
  if (
    !received.some((t) => t.status === 200 && t.referer) ||
    received.some((t) => t.status === 403)
  )
    process.exitCode = 1;
} finally {
  await browser.close();
}
