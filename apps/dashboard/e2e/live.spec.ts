import { expect, test } from '@playwright/test';
import { openView, VIEWS } from './helpers';

test.setTimeout(90_000);

test('shows values from the real stack and updates them over the stream', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('complementary', { name: 'About this demo' })).toHaveCount(0);
  const total = page.getByTestId('total-supply');
  await expect(total).toContainText(/\d (W|kW|MW)$/, { timeout: 30_000 });
  const before = (await total.textContent())!;
  await expect(total).not.toHaveText(before, { timeout: 45_000 });
});

test('loads a device with its charts', async ({ page }) => {
  await page.goto('./#/devices');
  await page.getByLabel('Type').selectOption('smart_meter');
  await page.getByRole('link', { name: /meter/ }).first().click();
  await expect(page.getByRole('group', { name: /^Voltage of .+, chart$/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('latest-voltage_v')).toContainText(' V');
});

test('reports the state of the pipeline', async ({ page }) => {
  await page.goto('./');
  for (const view of VIEWS) await openView(page, view);
  await expect(page.getByTestId('stage-TimescaleDB')).toHaveText(/^[1-9][\d,]*$/, { timeout: 30_000 });
  await expect(page.getByText('Simulated')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Values stored per second, chart' })).toBeVisible({
    timeout: 30_000,
  });
});
