import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const DEMO_URL = `http://localhost:${PORT}/`;
/** Address of a running stack, for example http://localhost:8080. Runs the `live` project instead of the demo. */
const liveUrl = process.env.E2E_BASE_URL;
/** For machines that already have a Chromium of another version than this Playwright expects. */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // The demo generates a week of history at every page load, which takes a few seconds on a busy machine.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: liveUrl
    ? [{ name: 'live', testMatch: 'live.spec.ts', use: { baseURL: liveUrl } }]
    : [
        {
          name: 'demo',
          testMatch: 'demo.spec.ts',
          use: { baseURL: DEMO_URL, viewport: { width: 1440, height: 900 } },
        },
        {
          name: 'demo-mobile',
          testMatch: 'mobile.spec.ts',
          use: { baseURL: DEMO_URL, viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
        },
      ],
  ...(liveUrl
    ? {}
    : {
        webServer: {
          command: 'pnpm build:demo && pnpm preview:demo',
          url: DEMO_URL,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
        },
      }),
});
