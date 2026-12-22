import { expect, test } from '@playwright/test';
import { expectAccessible, openView, VIEWS } from './helpers';

test('fits a 360 px screen in every view', async ({ page }) => {
  await page.goto('./');
  const views = [...VIEWS.map((view) => () => openView(page, view)), () => page.goto('./#/devices/ulm-hp-1')];
  for (const open of views) {
    await open();
    await expect(page.getByText(/^Loading/)).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `sideways scrolling on ${page.url()}`).toBeLessThanOrEqual(0);
    await expectAccessible(page);
  }
});
