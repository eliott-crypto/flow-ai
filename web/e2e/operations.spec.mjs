import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/**', route => route.abort());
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
  const measuredAt = Date.now() - 5 * 60_000;
  const reading = { id: 'fixture', name: 'Test POPNIX station', lat: 13.76, lon: 100.63,
    measuredAt, ageMinutes: 5, status: 'observed', staleAfter: 3_600_000 };
  await page.route('**/api/popnix/canals', route => route.fulfill({ json: { status: 'observed', lastSuccessAt: Date.now(), readings: [{ ...reading, level: 1.23, unit: 'm MSL', trend: 'up' }] } }));
  await page.route('**/api/popnix/river', route => route.fulfill({ json: { status: 'observed', lastSuccessAt: Date.now(), readings: [{ ...reading, id: 'river', name: 'Test river', lat: 13.84, lon: 100.75, level: 1.8, unit: 'm MSL', trend: 'up' }] } }));
  await page.route('**/api/popnix/rain', route => route.fulfill({ json: { status: 'observed', lastSuccessAt: Date.now(), readings: [{ ...reading, id: 'rain', name: 'Test rain', lat: 13.9, lon: 100.84, r1h: 2, r3h: 4, r24h: 8, unit: 'mm' }] } }));
  await page.route('**/api/popnix/reports', route => route.fulfill({ json: { status: 'observed', lastSuccessAt: Date.now(), readings: [{ ...reading, id: 'report', name: 'Test public report', lat: 13.96, lon: 100.93, depth: 3, count: 2, verified: false }] } }));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#load-message')).toBeHidden();
});

test('POPNIX observation layers render clickable measured and unverified map markers', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await expect(page.locator('#desk-content')).toContainText('Live flood intelligence');
  await expect(page.locator('#desk-content')).toContainText('fresh');
  await expect(page.locator('#desk-content')).toContainText('unverified');
  for (const label of ['Canal water levels', 'Chao Phraya levels', 'Rainfall stations', 'Public reports (unverified)']) {
    const toggle = page.getByRole('checkbox', { name: label });
    await toggle.evaluate(element => { element.checked = true; element.dispatchEvent(new Event('change', { bubbles: true })); });
    await expect(toggle).toBeChecked();
  }
  const marker = page.locator('button.popnix-marker.canals').filter({ hasText: '1.23m' });
  await expect(marker).toBeVisible();
  await marker.evaluate(element => element.click());
  await expect(page.getByRole('dialog')).toContainText('Test POPNIX station');
  await expect(page.getByRole('dialog')).toContainText('m MSL');
  await expect(page.getByRole('dialog')).toContainText('MEASURED OBSERVATION');
  expect(errors).toEqual([]);
});

test('continuous operations, weather, road controls and analyst sandbox', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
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
