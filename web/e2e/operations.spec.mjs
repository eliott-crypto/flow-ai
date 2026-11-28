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
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#load-message')).toBeHidden();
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
