import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export const VIEWS = [
  { link: 'Overview', heading: 'Power right now' },
  { link: 'Devices', heading: 'Devices' },
  { link: 'Anomalies', heading: 'Anomalies' },
  { link: 'Pipeline', heading: 'Pipeline' },
];

export async function openView(page: Page, { link, heading }: (typeof VIEWS)[number]): Promise<void> {
  await page.getByRole('navigation').getByRole('link', { name: link }).click();
  await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
}

export async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => ({ id, nodes: nodes.map((node) => node.html) }))).toEqual([]);
}

/** Collects what the browser reports as errors; a finished page has none. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}
