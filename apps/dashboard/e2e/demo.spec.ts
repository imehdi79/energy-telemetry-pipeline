import { expect, test } from '@playwright/test';
import { expectAccessible, openView, VIEWS, watchErrors } from './helpers';

test('opens every view without an error and says that it is a demo', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./');
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  for (const view of VIEWS) {
    await openView(page, view);
    const banner = page.getByRole('complementary', { name: 'About this demo' });
    await expect(banner).toContainText(
      "Demo: the data is generated in your browser by the project's device models. No backend is running.",
    );
    await expect(banner.getByRole('link')).toHaveAttribute(
      'href',
      'https://github.com/imehdi79/energy-telemetry-pipeline',
    );
  }
  expect(errors).toEqual([]);
});

test('live values change by themselves', async ({ page }) => {
  await page.goto('./');
  const total = page.getByTestId('total-supply');
  await expect(total).toContainText(/\d (k?W|MW)$/);
  const before = (await total.textContent())!;
  await expect(total).not.toHaveText(before, { timeout: 30_000 });
});

test('filters devices and opens one with a chart per metric', async ({ page }) => {
  await page.goto('./#/devices');
  await page.getByLabel('Site').selectOption('kiel');
  await page.getByLabel('Type').selectOption('heat_pump');
  await expect(page.getByText('1 of 55 devices')).toBeVisible();
  await expect(page).toHaveURL(/site=kiel&type=heat_pump/);
  await page.getByRole('link', { name: 'kiel-hp-1' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('kiel-hp-1');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  for (const metric of ['Electrical power', 'Thermal power', 'Flow temperature', 'Return temperature']) {
    await expect(page.getByRole('group', { name: `${metric} of kiel-hp-1, chart` })).toBeVisible();
  }
  await page.getByRole('button', { name: '7 days' }).click();
  await expect(page.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
});

test('lists the sub-meters with their own charts', async ({ page }) => {
  await page.goto('./#/devices?type=sub_meter');
  await expect(page.getByText('5 of 55 devices')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Sub-meter', exact: true })).toHaveCount(5);
  await page.getByRole('row').nth(1).getByRole('link').click();
  for (const metric of ['Sub-meter power', 'Sub-meter energy']) {
    await expect(page.getByRole('group', { name: new RegExp(`^${metric} of eo-.+, chart$`) })).toBeVisible();
  }
});

test('shows the offline device', async ({ page }) => {
  await page.goto('./#/devices');
  await page.getByRole('button', { name: 'Offline' }).click();
  await expect(page.getByText('1 of 55 devices')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByText('55 devices', { exact: true })).toBeVisible();
});

test('reads chart values with the keyboard and as a table', async ({ page }) => {
  await page.goto('./#/devices/ulm-meter-1');
  const chart = page.getByRole('group', { name: 'Voltage of ulm-meter-1, chart' });
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  const tooltip = chart.getByRole('status');
  await expect(tooltip).toContainText(/\d+\.\d V/);
  const text = (await tooltip.textContent())!;
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(tooltip).not.toHaveText(text);
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();

  const panel = page.getByRole('region', { name: 'Voltage', exact: true });
  await panel.getByText('Show as table').click();
  await expect(panel.getByRole('columnheader', { name: 'Highest' })).toBeVisible();
  await expect(panel.getByRole('row').nth(1)).toContainText(' V');
});

test('goes from an anomaly to the device at that time and back to now', async ({ page }) => {
  await page.goto('./#/anomalies');
  await page.getByLabel('Kind').selectOption('low_cop');
  await page.getByRole('button', { name: 'Critical' }).click();
  await page.getByRole('row').nth(1).getByRole('link').click();
  await expect(page.getByText(/^Showing 1 h around/)).toBeVisible();
  await expect(page.locator('.chart-plot .severity-critical').first()).toBeVisible();
  await page.getByRole('button', { name: 'Back to now' }).click();
  await expect(page.getByText(/^Showing 1 h around/)).toBeHidden();
});

test('counts messages and marks invented numbers as simulated', async ({ page }) => {
  await page.goto('./#/pipeline');
  const stored = page.getByTestId('stage-Browser memory');
  const before = (await stored.textContent())!;
  await expect(stored).not.toHaveText(before, { timeout: 15_000 });
  for (const name of ['Kafka', 'All steps']) {
    const step = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name }) });
    await expect(step.getByText('Simulated')).toBeVisible();
  }
  await expect(page.getByRole('group', { name: 'Messages waiting, simulated, chart' })).toBeVisible();
});

test('explains unknown pages and devices', async ({ page }) => {
  await page.goto('./#/nowhere');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await page.goto('./#/devices/nobody');
  await expect(page.getByRole('alert')).toContainText('There is no device "nobody"');
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility violations in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('./');
    for (const view of VIEWS) {
      await openView(page, view);
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
      await expectAccessible(page);
    }
    await page.goto('./#/devices/ulm-meter-1');
    await page.getByText('Show as table').first().click();
    await expectAccessible(page);
  });
}
