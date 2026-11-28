import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/**', route => route.abort());
  await page.route('**/api/observations', route => route.fulfill({ json: {
    air: { status: 'observed', asOf: Date.now(), items: [
      { id: 'sample-air', name: 'Test air station', lat: 13.74, lon: 100.55, value: 22, aqi: 43, measuredAt: Date.now() },
    ] },
    rain: { status: 'stale', asOf: Date.now() - 120 * 60_000, items: [
      { id: 'sample-rain', name: 'Test rain gauge', lat: 13.741, lon: 100.553, value: 0, measuredAt: Date.now() - 120 * 60_000 },
    ] },
    canals: { status: 'observed', asOf: Date.now(), items: [
      { id: 'sample-canal', name: 'Test canal station', lat: 13.742, lon: 100.554, value: 1.22, measuredAt: Date.now(), level: 'normal' },
    ] },
    river: { status: 'observed', asOf: Date.now(), items: [
      { id: 'sample-river', name: 'Test river station', lat: 13.743, lon: 100.555, value: 1.44, measuredAt: Date.now(), delta: 0.03 },
    ] },
    reports: { status: 'observed', asOf: Date.now(), items: [
      { id: 'sample-report', name: 'Test public report', lat: 13.744, lon: 100.556, value: 3, count: 2, measuredAt: Date.now(), unverified: true },
    ] },
  } }));
  await page.route('**/api/weather', route => route.fulfill({ json: {
    status: 'observed', refreshDelayed: false,
    readings: [{ station: 'VTBD', name: 'Don Mueang', celsius: 29, time: Date.now(),
      windKt: 6, ageMinutes: 3, status: 'observed' }],
  } }));
  await page.route('**/api/road-water', route => route.fulfill({ json: {
    status: 'observed', refreshDelayed: false,
    gauges: [{ id: 'fixture', name: 'Test road station', measuredAt: Date.now(),
      lat: 13.74, lon: 100.53, depth: 7, status: 'observed' }],
  } }));
  await page.route('**/api/street-incidents', route => route.fulfill({ json: {
    status: 'observed', asOf: Date.now(), flowEnabled: false,
    items: [{ id: 'fixture', title: 'Bridge diversion report', description: 'Publisher roadwork report',
      lat: 13.73, lon: 100.49, start: Date.now() - 1000, end: Date.now() + 60_000 }],
  } }));
  const snapshot = 'https://camera1.iticfoundation.org/jpeg.cgi?camid=fixture';
  await page.route('**/api/street-cameras', route => route.fulfill({ json: {
    status: 'observed', items: [{ id: 'itic-fixture', name: 'Bridge camera', provider: 'iTIC',
      lat: 13.73, lon: 100.48, kind: 'Street camera snapshot', snapshot, page: 'https://traffic.longdo.com/en/cameralist' }],
  } }));
  await page.route(snapshot + '&*', route => route.fulfill({ contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMioAAAAASUVORK5CYII=', 'base64') }));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#load-message')).toBeHidden();
});

test('flood overview separates sensor observations from unverified public reports', async ({ page }) => {
  await expect(page.locator('#flood-intelligence')).toContainText('Live flood intelligence');
  await expect(page.locator('#flood-intelligence')).toContainText('Chao Phraya');
  await expect(page.locator('#flood-intelligence')).toContainText('Rainfall maxima (1h / 3h / 24h)');
  await expect(page.locator('#flood-intelligence')).toContainText('Public reports · unverified');
  const reports = page.locator('.observation-card').filter({ hasText: 'Public flood reports' });
  await reports.getByRole('button', { name: 'Map public flood reports (unverified)' }).click();
  await expect(page.getByRole('checkbox', { name: 'Public flood reports (unverified)' })).toBeChecked();
  await reports.getByRole('button', { name: 'View readings' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Test public report' }).click();
  await expect(page.getByRole('dialog')).toContainText('UNVERIFIED USER REPORT');
  await expect(page.getByRole('dialog')).toContainText('Knee depth');
});

test('live feed layers show measurement times and open individual records', async ({ page }) => {
  await expect(page.locator('body')).toHaveAttribute('data-scene', 'live');
  await expect(page.getByText('Active model vehicles')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Pause simulation' })).toBeHidden();
  await expect(page.locator('#model-legend')).toBeHidden();
  const air = page.locator('.observation-card').filter({ hasText: 'Air quality' });
  await expect(air).toContainText('1 station reporting');
  await expect(page.locator('.observation-card').filter({ hasText: 'Rain gauges' })).toContainText('Source refresh delayed');
  await air.getByRole('button', { name: 'Map air quality' }).click();
  await expect(page.getByRole('checkbox', { name: 'Air quality' })).toBeChecked();
  await air.getByRole('button', { name: 'View readings' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Test air station' }).click();
  await expect(page.getByRole('dialog')).toContainText('22 µg/m³ PM₂.₅');
  await expect(page.getByRole('dialog')).toContainText('Thai AQI');
  await expect(page.getByRole('dialog')).toContainText('ICT');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Simulation', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause simulation' })).toBeVisible();
  await page.getByRole('button', { name: 'Live feeds' }).click();
  await expect(page.getByRole('checkbox', { name: 'Air quality' })).toBeChecked();
  await expect(page.locator('#feed-health')).toContainText('sensor feeds current');
});

test('public camera, reported traffic, and solutions navigation', async ({ page }) => {
  await page.getByRole('button', { name: 'Street cameras', exact: true }).click();
  await page.route('https://www.youtube-nocookie.com/**', route => route.abort());
  await page.locator('#webcam-choices').getByRole('button', { name: /Vibhavadi/ }).click();
  await expect(page.locator('#webcam-player iframe')).toHaveAttribute('src', /756nk_8aZrc/);
  await page.getByRole('button', { name: 'Close player' }).click();
  await page.route('https://www.highwaytraffic.go.th/**', route => route.fulfill({ body: 'Highway CCTV viewer' }));
  await page.locator('#webcam-choices').getByRole('button', { name: 'Highway CCTV' }).click();
  await expect(page.locator('#webcam-player iframe')).toHaveAttribute('src', /highwaytraffic\.go\.th/);
  await page.getByRole('button', { name: 'Close player' }).click();
  await page.getByRole('searchbox', { name: 'Filter cameras' }).fill('Bridge');
  await page.getByRole('button', { name: /Bridge camera/ }).click();
  await expect(page.getByRole('img', { name: 'Bridge camera' })).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Image retrieved');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Traffic', exact: true }).click();
  await page.getByRole('button', { name: 'Longdo live traffic map' }).click();
  await expect(page.getByRole('dialog')).toContainText('requires a Longdo Map browser key');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Bridge diversion report' }).click();
  await expect(page.getByRole('dialog')).toContainText('Publisher roadwork report');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByText('Map view', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open in Apple Maps' })).toHaveAttribute('href', /^https:\/\/maps.apple.com/);
  await page.getByRole('button', { name: 'Simulation', exact: true }).click();
  await page.locator('#open-solutions').click();
  await page.getByRole('button', { name: 'Test solutions' }).click();
  await expect(page.getByRole('heading', { name: 'Intervention comparison' })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('button', { name: 'View full comparison' })).toBeVisible();
});

test('continuous operations, weather, road controls and analyst sandbox', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('button', { name: 'Simulation', exact: true }).click();
  await expect(page.locator('#open-count')).toHaveText('36,187');
  await expect(page.locator('#clock')).not.toHaveText('—');
  await page.getByRole('button', { name: 'Open live weather observations' }).click();
  await expect(page.getByRole('dialog')).toContainText('Don Mueang');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: '1 fresh road gauges' }).click();
  await expect(page.getByRole('dialog')).toContainText('Test road station');
  await expect(page.getByRole('dialog')).toContainText('7 cm');
  await page.getByRole('button', { name: 'Show gauges on map' }).click();
  await expect(page.getByRole('checkbox', { name: 'Road water gauges' })).toBeChecked();
  await page.getByRole('button', { name: 'Pause simulation' }).click();
  await page.locator('#speed').selectOption('60');
  await expect(page.locator('#speed')).toHaveValue('60');
  await page.locator('#global-query').fill('Asok');
  await page.locator('#global-query').press('Enter');
  await expect(page.locator('#district-detail')).toContainText('Asok');
  await page.getByRole('button', { name: 'Inspect busiest link' }).click();
  await expect(page.locator('#road-detail')).toBeVisible();
  await page.getByRole('button', { name: 'Close link', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reopen link' })).toBeVisible();
  await expect(page.locator('#open-count')).toHaveText('36,186');
  await page.getByRole('button', { name: 'Check live traffic' }).click();
  await expect(page.locator('#road-detail')).toContainText('requires a configured TomTom key');
  await page.locator('#question').fill('If I close this road, can an ambulance reach a hospital?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('#analysis-answer h3')).toHaveText('Hospital accessibility');
  await expect(page.locator('#open-count')).toHaveText('36,186');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.locator('#open-count')).toHaveText('36,187');
  await expect(page.getByRole('button', { name: 'Pause simulation' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('draw a hypothetical flood, dispatch and complete matched demo trials', async ({ page }) => {
  await page.getByRole('button', { name: 'Simulation', exact: true }).click();
  await page.getByRole('button', { name: 'Pause simulation' }).click();
  await page.getByRole('button', { name: 'Flood', exact: true }).click();
  await page.getByRole('button', { name: 'Draw flooded area' }).click();
  await page.mouse.click(470, 340);
  await page.mouse.click(720, 520);
  await expect(page.getByRole('button', { name: 'Clear drawn area' })).toBeVisible();
  await expect(page.locator('#open-count')).not.toHaveText('36,187');
  await page.getByRole('button', { name: 'Clear drawn area' }).click();
  await expect(page.locator('#open-count')).toHaveText('36,187');
  await page.getByRole('button', { name: 'Emergency', exact: true }).click();
  await page.getByRole('button', { name: 'Dispatch', exact: true }).click();
  await expect(page.getByText('EN ROUTE / AWAITING ENTRY')).toBeVisible();
  await page.getByRole('button', { name: 'Start demo', exact: true }).click();
  for (const stage of ['SCHOOL PICKUP', 'FLOODING ACROSS BANGKOK', 'MOTORCYCLE RISK', 'AMBULANCE DISPATCHED', 'EVALUATE INTERVENTIONS']) {
    await page.getByRole('button', { name: 'Next act', exact: true }).click();
    await expect(page.locator('#timeline-name')).toHaveText(stage);
  }
  await page.getByRole('button', { name: 'Optimise city' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-evaluating', 'false');
  await page.getByRole('button', { name: 'Next act', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Intervention comparison' })).toBeVisible();
  await expect(page.getByRole('table')).toContainText('Completed journeys');
  await expect(page.getByRole('table')).toContainText(/\d{2}m \d{2}s/);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Exit demo' }).click();
  await expect(page.locator('#timeline-name')).toHaveText('SCENARIO CLOCK');
  await expect(page.getByRole('button', { name: 'Pause simulation' })).toBeVisible();
});
