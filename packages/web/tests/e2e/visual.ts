import { createHash } from 'node:crypto';
import { expect, type Page, type TestInfo } from '@playwright/test';

// Keep the actual screenshot in the Playwright report and only the expected
// fingerprint in source. Wait for two identical frames to avoid loading states.
export async function reviewScreenshot(page: Page, testInfo: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const path = testInfo.outputPath(name + '.png');
  let previous = '';
  await expect
    .poll(
      async () => {
        const image = await page.screenshot({
          path,
          animations: 'disabled',
          caret: 'hide',
          scale: 'css',
        });
        const digest = createHash('sha256').update(image).digest('hex');
        const settled = previous === digest;
        previous = digest;
        return settled;
      },
      { message: 'Wait for a stable ' + name + ' screen' }
    )
    .toBe(true);
  await testInfo.attach(name, { path, contentType: 'image/png' });
  expect(previous).toMatchSnapshot(name + '.sha256');
}
