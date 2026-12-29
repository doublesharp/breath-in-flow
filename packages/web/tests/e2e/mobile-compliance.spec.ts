import { sourceURL } from '../../playwright.config';
import { reviewScreenshot, waitForLayout } from './visual';
import { expect, test, type Locator, type Page } from '@playwright/test';

type GeometryViolation = {
  element: string;
  height: number;
  label: string;
  reason: 'clipped' | 'undersized' | 'unreachable' | 'zooms on focus';
  width: number;
};

async function completeOnboarding(page: Page) {
  await page.goto('/');
  const onboarding = page.getByRole('dialog', { name: 'What brings you here?' });
  await onboarding.getByTestId('goal-relax').check();
  await onboarding.getByTestId('save-goal').click();
  await expect(page.getByTestId('recommended-actions')).toBeVisible();
}

// Save a practice the way a second window would.
async function addJournalSession(page: Page, partialHold = false) {
  await page.evaluate((partial) => {
    const at = new Date().toISOString();
    const configSnapshot = {
      name: 'Evening reset',
      inhaleTime: 4,
      exhaleTime: 6,
      repetitions: 6,
      targetSets: partial ? 2 : 1,
      extendedHoldEnabled: true,
    };
    const hold = {
      type: 'EXHALE',
      mode: 'TOLERANCE',
      actualDuration: partial ? 61 : 32,
      completedAt: at,
    };
    const set = { setNumber: 1, completedRepetitions: 6, startedAt: at, completedAt: at };
    const session = {
      id: crypto.randomUUID(),
      configSnapshot,
      status: partial ? 'CANCELLED' : 'COMPLETED',
      targetSets: partial ? 2 : 1,
      completedSets: 1,
      startedAt: at,
      completedAt: at,
      checkIn: { before: 2, after: 4, comment: 'Shoulders let go by the end' },
      sets: [
        { ...set, extendedHolds: [hold] },
        ...(partial
          ? [
              {
                setNumber: 2,
                completedRepetitions: 6,
                startedAt: at,
                extendedHolds: [],
                partialHold: { ...hold, actualDuration: 35.42 },
              },
            ]
          : []),
      ],
    };
    localStorage.setItem('breath-in-flow-sessions', JSON.stringify([session]));
    dispatchEvent(new StorageEvent('storage', { key: 'breath-in-flow-sessions' }));
  }, partialHold);
}

async function assertMobileCompliance(page: Page, surface: string) {
  await waitForLayout(page);
  const result = await page.evaluate(() => {
    const visibleDialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(
      (dialog) => {
        const rect = dialog.getBoundingClientRect();
        const style = getComputedStyle(dialog);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden'
        );
      }
    );
    const root = visibleDialogs.at(-1) ?? document.body;
    const candidates = root.querySelectorAll<HTMLElement>(
      'button, a[href], select, input, textarea, [role="button"], [role="radio"], [role="checkbox"]'
    );
    const violations: GeometryViolation[] = [];
    const hasVerticalScrollContainer = (element: HTMLElement) => {
      let current: HTMLElement | null = element.parentElement;
      while (current) {
        const currentStyle = getComputedStyle(current);
        const scrolls =
          /(auto|scroll)/.test(currentStyle.overflowY) &&
          current.scrollHeight > current.clientHeight;
        if (scrolls) return true;
        current = current.parentElement;
      }
      return document.documentElement.scrollHeight > document.documentElement.clientHeight;
    };
    const canScrollIntoViewHorizontally = (element: HTMLElement, rect: DOMRect) => {
      let parent = element.parentElement;
      while (parent) {
        const bounds = parent.getBoundingClientRect();
        if (
          /^(auto|scroll)$/.test(getComputedStyle(parent).overflowX) &&
          parent.scrollWidth > parent.clientWidth &&
          bounds.left >= -1 &&
          bounds.right <= window.innerWidth + 1 &&
          rect.width <= parent.clientWidth &&
          rect.left >= bounds.left - parent.scrollLeft - 1 &&
          rect.right <= bounds.left - parent.scrollLeft + parent.scrollWidth + 1
        ) {
          return true;
        }
        parent = parent.parentElement;
      }
      return false;
    };

    for (const element of candidates) {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        rect.width === 0 ||
        rect.height === 0
      )
        continue;
      if (element.closest('[inert]')) continue;

      let effectiveRect = rect;
      const inputType = element.getAttribute('type');
      if (element.tagName === 'INPUT' && /^(checkbox|radio|file)$/.test(inputType ?? '')) {
        const label =
          element.closest('label') ??
          (element.id ? root.querySelector(`label[for="${element.id}"]`) : null);
        if (label) effectiveRect = label.getBoundingClientRect();
      }

      const report = (reason: GeometryViolation['reason']) =>
        violations.push({
          element: element.tagName.toLowerCase(),
          height: Math.round(effectiveRect.height),
          label: (
            element.getAttribute('aria-label') ||
            element.textContent ||
            element.id ||
            element.getAttribute('name') ||
            ''
          )
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, 80),
          reason,
          width: Math.round(effectiveRect.width),
        });

      if (effectiveRect.width < 44 || effectiveRect.height < 44) report('undersized');
      if (
        (effectiveRect.left < -1 || effectiveRect.right > window.innerWidth + 1) &&
        !canScrollIntoViewHorizontally(element, effectiveRect)
      )
        report('clipped');
      const verticallyOutside =
        effectiveRect.bottom <= 0 || effectiveRect.top >= window.innerHeight;
      if (verticallyOutside && !hasVerticalScrollContainer(element)) report('unreachable');
      // An iPhone zooms the whole page when a field with smaller text takes focus.
      const isField = element.matches(
        'select, textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"])'
      );
      if (isField && parseFloat(style.fontSize) < 16) report('zooms on focus');
    }

    // A dialog's own scroll area must not move sideways either.
    const movesSideways = [...document.querySelectorAll('html, body *')]
      .filter(
        (element) =>
          element.scrollWidth > element.clientWidth + 1 &&
          (element === document.documentElement ||
            /(auto|scroll)/.test(getComputedStyle(element).overflowX))
      )
      .map((element) => element.className || element.tagName);
    return { movesSideways, violations };
  });

  expect(result.movesSideways, `${surface}: scrolls sideways`).toEqual([]);
  expect(result.violations, `${surface}: controls`).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
});

test('practice starts above the fold and the routine library opens settings directly', async ({
  page,
}, testInfo) => {
  if (testInfo.project.name === 'desktop-chromium')
    await page.setViewportSize({ width: 1280, height: 720 });
  await completeOnboarding(page);
  const start = page.getByRole('button', { name: 'Start practice', exact: true });
  await expect(start).toBeInViewport({ ratio: 1 });
  const startIsUncovered = await start.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    return button.contains(
      document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    );
  });
  expect(startIsUncovered).toBe(true);
  await page.getByRole('button', { name: 'Routines', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search routines' }).fill('five-second');
  await expect(page.getByTestId('search-results')).toHaveText('1 routine');
  await page.getByTestId('load-coherent-breathing').click();
  await expect(page.getByTestId('practice-panel').getByRole('heading')).toHaveText(
    'Coherent Breathing'
  );
  await expect(page.getByTestId('practice-panel')).toContainText('1m');
  await page.getByRole('button', { name: 'Routines', exact: true }).click();
  await page.getByTestId('create-preset').click();
  const configuration = page.getByRole('dialog', { name: 'Practice settings' });
  await expect(configuration).toBeVisible();
  await configuration.getByRole('button', { name: 'Close practice settings' }).click();
  await expect(configuration).not.toBeVisible();
  await page.getByRole('button', { name: 'Routines', exact: true }).click();
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page.getByTestId('practice-panel')).toBeVisible();
  await expect(configuration).not.toBeVisible();

  await page.setViewportSize({ width: 768, height: 1024 });
  await waitForLayout(page);
  const artwork = await page.locator('.lake-cover').boundingBox();
  expect(artwork?.y, 'the artwork meets the top edge on a tablet').toBe(0);

  // A large tablet gives the header its own row, below the status bar.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 32 } });
  await page.setViewportSize({ width: 1032, height: 1376 });
  await waitForLayout(page);
  const overflow = () => document.documentElement.scrollHeight - innerHeight;
  expect(await page.evaluate(overflow), 'a page that fits does not scroll').toBe(0);
});

test('Android navigation leaves the resistance routine and its settings buttons clear', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'android-phone', 'Android system bars');
  await page.setViewportSize({ width: 360, height: 740 });
  await completeOnboarding(page);

  // Capacitor writes these on the root even when the WebView reports a zero CSS env() inset.
  const setBottom = (pixels: number) =>
    page.evaluate((px) => {
      document.documentElement.style.setProperty('--safe-area-inset-bottom', px + 'px');
    }, pixels);
  const clearance = (button: Locator) =>
    button.evaluate((el) => innerHeight - el.getBoundingClientRect().bottom);

  const routines = page.getByTestId('mobile-navigation').getByRole('button', { name: 'Routines' });
  const gap = await clearance(routines);
  await setBottom(48);
  expect(await clearance(routines)).toBeCloseTo(48 + gap);
  await routines.tap();
  await page.getByTestId('load-diaphragm-resistance-starter').tap();
  await page.getByRole('button', { name: 'Adjust rhythm' }).tap();
  const settings = page.getByRole('dialog', { name: 'Practice settings' });
  const save = settings.getByRole('button', { name: 'Save routine' });
  const apply = settings.getByRole('button', { name: 'Use these settings' });
  await settings.getByLabel('Routine name').fill('Resistance practice');
  await waitForLayout(page);
  expect(await clearance(save)).toBeGreaterThan(48);
  const buttonClearance = await clearance(apply);
  expect(buttonClearance).toBeGreaterThan(48);
  await save.tap();
  await expect(settings.getByRole('status')).toHaveText('Saved to Routines');

  // Switching to gestures should give the space back without reopening the dialog.
  await setBottom(24);
  expect(await clearance(apply)).toBeCloseTo(buttonClearance - 24);
  await apply.tap();
  await expect(settings).toBeHidden();
  await expect(page.getByTestId('practice-panel').getByRole('heading')).toHaveText(
    'Resistance practice'
  );

  // A natively padded WebView supplies zero. Without a native value, use the browser inset.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34 } });
  await setBottom(0);
  expect(await clearance(routines)).toBeCloseTo(gap);
  await page.evaluate(() =>
    document.documentElement.style.removeProperty('--safe-area-inset-bottom')
  );
  expect(await clearance(routines)).toBeCloseTo(34 + gap);
});

test('the birds in the artwork stay clear of the app name, with and without a notch', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'android-phone', 'On desktop the name is above the artwork');
  // A stand-in picture of the same size, with only the area around the birds painted.
  await page.route('**/alpine-dawn*', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="852"><rect x="237" y="207" width="114" height="83" fill="#f0f"/></svg>',
    })
  );
  await completeOnboarding(page);
  const devtools = await page.context().newCDPSession(page);

  for (const [width, height, notch] of [
    [320, 568, 0],
    [375, 667, 20],
    [390, 844, 47],
    [402, 874, 62],
    [440, 956, 62],
    [640, 900, 24],
    [744, 1133, 24],
    [1000, 1300, 24],
  ]) {
    await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: notch } });
    await page.setViewportSize({ width, height });
    await waitForLayout(page);
    const name = (await page.locator('.app-brand').boundingBox())!;
    const clip = { x: name.x, y: name.y, width: name.width + 6, height: name.height };
    const painted = await page.evaluate(
      async (source) => {
        const picture = new Image();
        picture.src = source;
        await picture.decode();
        const canvas = new OffscreenCanvas(picture.width, picture.height);
        const context = canvas.getContext('2d')!;
        context.drawImage(picture, 0, 0);
        const { data } = context.getImageData(0, 0, picture.width, picture.height);
        let count = 0;
        for (let at = 0; at < data.length; at += 4) {
          if (data[at] > 170 && data[at + 1] < 110 && data[at + 2] > 170) count += 1;
        }
        return count;
      },
      `data:image/png;base64,${(await page.screenshot({ clip })).toString('base64')}`
    );
    expect(painted, `${width} by ${height} with a ${notch} px notch`).toBe(0);
  }
});

test('a page keeps its place behind a dialog', async ({ page }) => {
  await completeOnboarding(page);
  await page.getByRole('button', { name: 'Routines', exact: true }).click();
  await expect(page.getByTestId('recommended-actions')).toHaveCount(0);
  const routine = page.getByText('Coherent Breathing', { exact: true });
  const place = async () => Math.round((await routine.boundingBox())!.y);
  // Down, then up a little, which brings the header back.
  for (const top of [240, 180]) {
    await page.evaluate((to) => scrollTo(0, to), top);
    await waitForLayout(page);
  }
  const before = await place();

  await page.getByRole('button', { name: 'Open settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('heading', { name: 'Settings' }).hover();
  await page.mouse.wheel(0, 120);
  // A wheel keeps scrolling for a moment.
  await page.waitForTimeout(500);
  expect(await place()).toBe(before);

  await settings.getByRole('button', { name: 'Close settings' }).click();
  await expect(settings).toBeHidden();
  await waitForLayout(page);
  expect(await place()).toBe(before);
  await expect(page.getByRole('button', { name: 'Open settings' })).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, 60);
  await expect.poll(place).toBe(before - 60);
});

test('preset editing and local data erasure stay usable on a narrow phone', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'android-phone', 'Phone-only compliance path');
  await page.setViewportSize({ width: 360, height: 740 });
  await completeOnboarding(page);

  const configuration = page.getByRole('dialog', { name: 'Practice settings' });
  const name = configuration.getByRole('textbox', { name: 'Routine name' });
  await page.getByRole('button', { name: 'Adjust rhythm' }).click();
  await name.fill('Evening reset');
  await configuration.getByRole('button', { name: 'Save routine' }).click();
  await expect(configuration.getByRole('status')).toHaveText('Saved to Routines');
  await configuration.getByRole('button', { name: 'Close practice settings' }).click();

  const checkTarget = async (target: ReturnType<Page['locator']>) => {
    await expect(target).toBeVisible();
    await expect
      .poll(() =>
        target.evaluate((element) => {
          const { width, height } = element.getBoundingClientRect();
          return Math.min(width, height);
        })
      )
      .toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
    ).toBe(0);
  };

  await page.getByRole('button', { name: 'Routines', exact: true }).click();
  const edit = page.getByRole('button', { name: 'Edit Evening reset' });
  await checkTarget(edit);
  // The header leaves while the page scrolls down. Practice opens with it, and has nothing to scroll.
  const openSettings = page.getByRole('button', { name: 'Open settings' });
  await page.evaluate(() => scrollTo(0, 60));
  await expect(openSettings).not.toBeInViewport();
  await edit.click();
  await expect(name).toHaveValue('Evening reset');
  await configuration.getByRole('button', { name: 'Close practice settings' }).click();

  await openSettings.click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  // The dialog cuts off whatever reaches past its edge, a focus ring included.
  const close = settings.getByRole('button', { name: 'Close settings' });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS('outline-style', 'solid');
  const ringTop = await close.evaluate((button) => {
    const { outlineOffset, outlineWidth } = getComputedStyle(button);
    return (
      button.getBoundingClientRect().top - parseFloat(outlineOffset) - parseFloat(outlineWidth)
    );
  });
  expect(ringTop).toBeGreaterThan((await settings.boundingBox())!.y);
  const policy = settings.getByRole('link', { name: 'Read the privacy policy' });
  await checkTarget(policy);
  const [policyPage] = await Promise.all([page.waitForEvent('popup'), policy.click()]);
  await expect(
    policyPage.getByRole('heading', { name: 'Privacy Policy & Wellness Safety' })
  ).toBeVisible();
  await policyPage.setViewportSize({ width: 568, height: 320 });
  await policyPage.addStyleTag({ content: 'html { --safe-area-inset-right: 48px }' });
  await expect(policyPage.locator('main')).toHaveCSS('padding-right', '48px');
  await policyPage.close();

  const erase = settings.getByTestId('erase-all-data');
  await checkTarget(erase);
  await erase.click();
  const confirmation = settings.getByRole('alertdialog', { name: 'Erase all local data?' });
  const cancel = confirmation.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await checkTarget(cancel);
  await page.keyboard.press('Escape');
  await expect(confirmation).toBeHidden();
  await expect(settings).toBeVisible();
  await expect(erase).toBeFocused();
  await erase.click();
  const confirm = confirmation.getByRole('button', { name: 'Erase data' });
  await checkTarget(confirm);
  await confirm.click();
  await expect(settings.getByRole('status')).toHaveText('All local data was erased.');
  await settings.getByRole('button', { name: 'Close settings' }).click();

  const onboarding = page.getByRole('dialog', { name: 'What brings you here?' });
  await expect(onboarding).toBeVisible();
  await onboarding.getByTestId('goal-relax').check();
  await onboarding.getByTestId('save-goal').click();
  await page.getByRole('button', { name: 'Routines', exact: true }).click();
  await expect(page.getByText('None yet')).toBeVisible();
});

test('gradient follows breathing pressure and freezes on pause or reduced motion', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-09-12T12:00:00Z') });
  await page.clock.pauseAt(new Date('2026-09-12T12:00:01Z'));
  await page.goto(`${sourceURL}/animation-demo.html`);
  const field = page.getByTestId('breathing-pressure-field');
  const energy = page.getByTestId('pressure-energy');
  const circle = page.locator('.breathing-circle');
  const appearance = async () => ({
    opacity: await energy.getAttribute('opacity'),
    radius: await energy.getAttribute('r'),
    transform: await circle.evaluate(async (element) => {
      // The installed clock does not drive CSS transitions, so let the last glide finish.
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
      return getComputedStyle(element).transform;
    }),
  });
  const advance = async (seconds: number) => {
    for (let second = 0; second < seconds; second += 1) await page.clock.runFor(1_000);
  };
  await advance(1);
  const earlyInhale = Number(await energy.getAttribute('opacity'));
  await advance(1);
  expect(Number(await energy.getAttribute('opacity'))).toBeGreaterThan(earlyInhale);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const paused = await appearance();
  await advance(2);
  expect(await appearance()).toEqual(paused);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await advance(2);
  await expect(field).toHaveAttribute('data-pressure-state', 'neutral');
  const neutralHold = await energy.getAttribute('opacity');
  await advance(2);
  const earlyExhale = Number(await energy.getAttribute('opacity'));
  await advance(3);
  expect(Number(await energy.getAttribute('opacity'))).toBeLessThan(earlyExhale);
  await advance(3);
  await expect(field).toHaveAttribute('data-pressure-state', 'neutral');
  await expect(energy).toHaveAttribute('opacity', neutralHold!);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  const reduced = await appearance();
  await advance(8);
  expect(await appearance()).toEqual(reduced);
  await expect(page.getByText('Exhale', { exact: true })).toBeVisible();
});

test('primary phone surfaces meet the mobile interaction contract', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'android-phone', 'Phone-only compliance path');
  await completeOnboarding(page);
  await assertMobileCompliance(page, 'Practice home');
  await reviewScreenshot(page, testInfo, 'mobile-practice-home');

  await page.getByRole('button', { name: 'Adjust rhythm' }).click();
  const configuration = page.getByRole('dialog', { name: 'Practice settings' });
  await expect(configuration).toBeVisible();
  await assertMobileCompliance(page, 'Practice settings');
  await reviewScreenshot(page, testInfo, 'mobile-configure-practice');
  await configuration.getByRole('button', { name: 'Close practice settings' }).click();

  await page.getByRole('button', { name: 'Pulse', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pulse Variability' })).toBeVisible();
  await assertMobileCompliance(page, 'Pulse Variability home');
  await reviewScreenshot(page, testInfo, 'mobile-pulse-variability');

  await page.getByTestId('protocol-quick-check').click();
  const preparation = page.getByTestId('prep-dialog');
  await expect(preparation).toBeVisible();
  await assertMobileCompliance(page, 'Pulse Variability preparation');
  await preparation.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Journal', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Journal', exact: true })).toBeVisible();
  await assertMobileCompliance(page, 'Empty journal');
  await addJournalSession(page);
  await page.getByTestId('session-card').click();
  const details = page.getByRole('dialog', { name: 'Evening reset' });
  await expect(details).toContainText('Shoulders let go by the end');
  await assertMobileCompliance(page, 'Journal session');
  await details.getByRole('button', { name: 'Done' }).click();
  await assertMobileCompliance(page, 'Journal');

  await page.getByRole('button', { name: 'Routines', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your routines' })).toBeVisible();
  await assertMobileCompliance(page, 'Presets');

  await page.getByRole('button', { name: 'Journal', exact: true }).click();
  await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Analytics', exact: true })).toBeVisible();
  await assertMobileCompliance(page, 'Analytics');

  await page.getByRole('button', { name: 'Open help' }).click();
  const help = page.getByRole('dialog', { name: 'Help' });
  await expect(help).toBeVisible();
  await assertMobileCompliance(page, 'Help');
  const frame = await help.boundingBox();
  for (const topic of await help
    .getByRole('group', { name: 'Help topics' })
    .getByRole('button')
    .all()) {
    await expect(topic).toBeInViewport({ ratio: 1 });
    await topic.click();
    expect(await help.boundingBox(), 'every topic keeps the window in place').toEqual(frame);
  }
  await expect(help.getByRole('heading', { name: 'Building your practice' })).toBeVisible();
  await help.getByRole('button', { name: 'Close help' }).click();

  await page.getByRole('button', { name: 'Open settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await assertMobileCompliance(page, 'Settings');
});

test('wide header and Practice settings spacing remain responsive', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop-only visual review');
  await completeOnboarding(page);
  await assertMobileCompliance(page, 'Wide Practice home');
  await reviewScreenshot(page, testInfo, 'desktop-header');

  // Avoid subpixel rounding differences from scaling the SVG curve on entry.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Adjust rhythm' }).click();
  await expect(page.getByRole('dialog', { name: 'Practice settings' })).toBeVisible();
  await assertMobileCompliance(page, 'Wide Practice settings');
  const textSize = (name: string) =>
    page
      .getByRole('heading', { name, exact: true })
      .evaluate((heading) => parseFloat(getComputedStyle(heading).fontSize));
  const title = await textSize('Practice settings');
  for (const section of ['Your rhythm', 'Extended hold', 'Sets', 'During practice'])
    expect(await textSize(section), section).toBeLessThanOrEqual(title);
  await reviewScreenshot(page, testInfo, 'desktop-configure-practice');
});

test('Practice settings remains usable in landscape with enlarged text', async ({ page }) => {
  test.skip(test.info().project.name !== 'android-phone', 'Phone-only landscape audit');
  await page.setViewportSize({ width: 844, height: 390 });
  await completeOnboarding(page);
  await page.addStyleTag({
    content: 'html { font-size: 20px !important; --safe-area-inset-right: 48px; }',
  });
  await page.getByRole('button', { name: 'Adjust rhythm' }).click();

  const configuration = page.getByRole('dialog', { name: 'Practice settings' });
  await expect(configuration).toBeVisible();
  await expect(
    configuration.getByRole('button', { name: 'Close practice settings' })
  ).toBeInViewport();
  const apply = configuration.getByRole('button', { name: 'Use these settings' });
  await expect(apply).toBeInViewport({ ratio: 1 });
  expect(
    await apply.evaluate((el) => innerWidth - el.getBoundingClientRect().right)
  ).toBeGreaterThan(48);
  await assertMobileCompliance(page, 'Landscape Practice settings');
});

test('an invalid field stays editable above the system bars on a short phone', async ({ page }) => {
  test.skip(test.info().project.name !== 'android-phone', 'Phone-only landscape audit');
  await page.setViewportSize({ width: 568, height: 320 });
  await completeOnboarding(page);
  await page.addStyleTag({
    content: 'html { --safe-area-inset-top: 24px; --safe-area-inset-right: 48px }',
  });
  await page.getByRole('button', { name: 'Adjust rhythm' }).click();
  const inhale = page.locator('#practice-inhale');
  await inhale.fill('');
  await expect(page.getByTestId('config-validation-error')).toBeVisible();
  await inhale.scrollIntoViewIfNeeded();
  await expect(inhale).toBeInViewport({ ratio: 1 });
  await inhale.fill('4');
  await page.getByRole('button', { name: 'Use these settings' }).tap();
  await expect(page.getByTestId('practice-panel')).toBeVisible();
});

test('Journal fits all five totals for a practice stopped during a hold', async ({ page }) => {
  test.skip(test.info().project.name !== 'android-phone', 'Compact phone');
  await page.setViewportSize({ width: 320, height: 568 });
  await completeOnboarding(page);
  await addJournalSession(page, true);
  await page.getByRole('button', { name: 'Journal', exact: true }).tap();
  await page.getByTestId('session-card').tap();
  const totals = page.getByTestId('session-details').locator('.session-totals');
  await expect(totals.locator('dd')).toHaveCount(5);
  await expect(totals.getByText('35.42s')).toBeInViewport({ ratio: 1 });
  expect(await totals.evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);
});

test('both Pulse start buttons reveal camera permission failures without scrolling', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'android-phone', 'Phone-only landscape audit');
  await page.setViewportSize({ width: 568, height: 320 });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Camera permission denied', 'NotAllowedError');
    };
  });
  await completeOnboarding(page);
  await page.getByRole('button', { name: 'Pulse', exact: true }).tap();
  await page.getByTestId('protocol-quick-check').tap();
  const prep = page.getByTestId('prep-dialog');
  await prep.getByRole('button', { name: 'Start', exact: true }).tap();
  await expect(prep.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await prep.getByRole('button', { name: 'Cancel' }).tap();

  await page.getByRole('button', { name: 'Estimate my breathing response' }).tap();
  await page.getByTestId('assessment-sensor-camera').tap();
  await page.getByTestId('start-btn').tap();
  const notice = page.getByTestId('assessment-dialog').getByText(/Camera access is off/);
  await expect(notice).toBeInViewport({ ratio: 1 });
});

test('session controls fit beside the practice name at every width', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'android-phone', 'One project covers every width');
  await completeOnboarding(page);
  await page.getByRole('button', { name: 'Sound and voice settings' }).click();
  await page.getByLabel('Soundscape', { exact: true }).selectOption('rain');
  await page.getByRole('button', { name: 'Use these settings' }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await page.getByTestId('checkin-skip').click();
  const bar = page.getByTestId('session-dialog').locator('.session-bar');
  await expect(bar.getByRole('button', { name: 'Soundscape' })).toBeVisible();

  for (const width of [360, 744, 834, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await waitForLayout(page);
    const edges = await bar.evaluate((header) =>
      [...header.querySelectorAll('button, h1')].flatMap((item) => {
        const { left, right } = item.getBoundingClientRect();
        return [left, right];
      })
    );
    expect(edges, `${width}: nothing overlaps`).toEqual([...edges].sort((a, b) => a - b));
    expect(edges.at(-1), `${width}: nothing is cut off`).toBeLessThanOrEqual(width);
  }
});

test('a breathing trial held sideways shows its whole guide beside its name', async ({ page }) => {
  test.skip(test.info().project.name !== 'android-phone', 'Phone-only landscape audit');
  // A camera that sees no pulse shows the longest advice under the signal.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.getContext('2d')!.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.captureStream(30);
    };
  });
  await page.clock.install();
  await completeOnboarding(page);
  await page.getByRole('button', { name: 'Pulse', exact: true }).click();
  await page.getByRole('button', { name: 'Estimate my breathing response' }).click();
  await page.getByTestId('assessment-sensor-camera').click();
  // The shortest warm-up, because every simulated second takes real time.
  await page.getByLabel('Warm-up', { exact: true }).selectOption({ index: 0 });
  await page.getByRole('button', { name: 'Start assessment' }).click();

  for (const [step, guidePart] of [
    ['Warm-up', '.breath-orbit'],
    ['Trial 1 of 5', '.trial-guide > *'],
  ]) {
    const heading = page.getByRole('heading', { name: step });
    await expect(async () => {
      await page.clock.runFor(5_000);
      await expect(heading).toBeVisible({ timeout: 100 });
    }).toPass();
    await page.setViewportSize({ width: 390, height: 844 });
    await assertMobileCompliance(page, step);
    for (const [width, height, right] of [
      [844, 390, 0],
      [667, 375, 0],
      [568, 320, 48],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((inset) => {
        document.documentElement.style.setProperty('--safe-area-inset-right', inset + 'px');
      }, right);
      await waitForLayout(page);
      const name = (await heading.boundingBox())!;
      const actions = (await page.locator('.task-actions').boundingBox())!;
      const status = page.locator('.trial-step header [role="status"]');
      if (step === 'Trial 1 of 5') {
        await expect(status).toHaveText('Waiting for a pulse');
        const message = (await status.boundingBox())!;
        expect(message.y).toBeGreaterThanOrEqual(name.y + name.height);
        expect(message.y + message.height).toBeLessThanOrEqual(actions.y);
      }
      for (const part of await page.locator(guidePart).all()) {
        const guide = (await part.boundingBox())!;
        expect(guide.y, `${step}, ${width}: top of the guide`).toBeGreaterThanOrEqual(0);
        expect(guide.y + guide.height, `${step}, ${width}: end of the guide`).toBeLessThanOrEqual(
          actions.y
        );
        expect(name.x + name.width, `${step}, ${width}: the name`).toBeLessThanOrEqual(guide.x);
      }
    }
    await page.evaluate(() =>
      document.documentElement.style.removeProperty('--safe-area-inset-right')
    );
  }
});

test('an engine too old for the styles says how to update instead of opening a broken app', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const { supports } = CSS;
    CSS.supports = (...condition: string[]) =>
      !condition.join(' ').includes('color-mix') && Reflect.apply(supports, CSS, condition);
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Update to start breathing' })).toBeVisible();
  await expect(page.getByText('update Chrome and Android System WebView')).toBeInViewport();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Help topics fit in one row on tablet and desktop', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Tablet and desktop widths');
  await completeOnboarding(page);
  await page.getByRole('button', { name: 'Open help' }).click();
  const help = page.getByRole('dialog', { name: 'Help' });
  const topics = help.getByRole('group', { name: 'Help topics' }).getByRole('button');
  await expect(topics).toHaveCount(8);

  for (const width of [768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        topics.evaluateAll(
          (all) => new Set(all.map((topic) => topic.getBoundingClientRect().top)).size
        )
      )
      .toBe(1);
    for (const topic of await topics.all()) await expect(topic).toBeInViewport({ ratio: 1 });
  }
});
