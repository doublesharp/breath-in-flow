import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT || 4174);
const baseURL = `http://127.0.0.1:${port}`;
const site = `test-results/site-${port}`;

/** The dev server, for the tests that import a source module or open the animation demo. */
export const sourceURL = `http://127.0.0.1:${port + 100}`;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',
  snapshotPathTemplate: '{testDir}/{testFileDir}/{testFileName}-snapshots/{arg}{ext}',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    colorScheme: 'dark',
  },
  projects: [
    {
      name: 'android-phone',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
      },
    },
    {
      name: 'desktop-chromium',
      testMatch: /mobile-compliance\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: [
    {
      // Test what people get. Minified styles can differ from the dev server's.
      command: `pnpm exec vite build --mode e2e --outDir ${site} && pnpm exec vite preview --outDir ${site} --host 127.0.0.1 --port ${port} --strictPort`,
      url: baseURL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `pnpm dev --mode e2e --host 127.0.0.1 --port ${port + 100} --strictPort`,
      url: sourceURL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
