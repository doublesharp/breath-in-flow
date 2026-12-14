import { createHash } from 'node:crypto';
import { expect, type Page, type TestInfo } from '@playwright/test';

export async function waitForLayout(page: Page) {
  // Vue applies the transition classes before the browser starts animating.
  await expect(page.locator('[class*="-enter-active"], [class*="-leave-active"]')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Wait for finite entrance animations without blocking on looping guides.
    const animations = document
      .getAnimations()
      .filter(
        (animation) =>
          animation.playState === 'running' &&
          Number.isFinite(animation.effect?.getComputedTiming().endTime)
      );
    await Promise.allSettled(animations.map((animation) => animation.finished));
  });
}

// Keep the actual screenshot in the Playwright report and only the expected
// fingerprint in source. Wait for two identical frames to avoid loading states.
export async function reviewScreenshot(page: Page, testInfo: TestInfo, name: string) {
  await waitForLayout(page);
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
