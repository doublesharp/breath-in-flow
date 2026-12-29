import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sourceURL } from '../../playwright.config';
import { reviewScreenshot } from './visual';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.clock.install();
});

test('repeated shaped audio ticks decay to silence in the browser audio engine', async ({
  page,
}) => {
  await page.goto(sourceURL);
  const results = await page.evaluate(async () => {
    const servicePath = '/src/services/soundService.ts';
    const { soundService } = await import(servicePath);
    const results: Array<{ theme: string; signalPeak: number; tailPeak: number }> = [];
    for (const theme of ['wood', 'water', 'wind', 'subtle', 'chimes']) {
      const context = new OfflineAudioContext(1, 44_100 * 3, 44_100);
      soundService.setTheme(theme);
      // Use the production graph with the real Web Audio renderer. The public
      // resume path is tested separately because offline contexts cannot resume.
      for (let beat = 0; beat < 500; beat++) soundService.playTick(context, 1);
      const buffer = await context.startRendering();
      const data = buffer.getChannelData(0);
      let signalPeak = 0;
      let tailPeak = 0;
      for (let i = 0; i < data.length; i++) {
        if (i < 44_100) signalPeak = Math.max(signalPeak, Math.abs(data[i]));
        if (i >= 88_200) tailPeak = Math.max(tailPeak, Math.abs(data[i]));
      }
      results.push({ theme, signalPeak, tailPeak });
    }
    return results;
  });
  for (const result of results) {
    expect(result.signalPeak, `${result.theme} must produce audio`).toBeGreaterThan(0.001);
    expect(result.tailPeak, `${result.theme} must return to silence`).toBeLessThan(0.000001);
  }
});

test('first recommended session completes, saves its check-in, and returns to Practice', async ({
  page,
}, testInfo) => {
  await page.goto('/');

  const onboarding = page.getByRole('dialog', { name: 'What brings you here?' });
  await expect(onboarding).toBeVisible();
  await expect(onboarding.getByTestId('save-goal')).toBeDisabled();
  await reviewScreenshot(page, testInfo, '01-goal-onboarding');

  await onboarding.getByTestId('goal-consistency').check();
  await onboarding.getByTestId('save-goal').click();
  await expect(page.getByTestId('recommended-actions')).toContainText('Coherent Breathing');

  await page.getByTestId('start-recommended').click();
  const beforeCheckIn = page.getByRole('dialog', { name: 'How do you feel right now?' });
  await expect(beforeCheckIn).toBeVisible();
  await beforeCheckIn.getByTestId('feeling-score-3').check();
  await reviewScreenshot(page, testInfo, '02-before-check-in');
  // Freeze between explicit advances: otherwise wall-clock time spent clicking
  // Pause changes the gradient scale and text rasterization in its snapshot.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await beforeCheckIn.getByTestId('checkin-submit').click();

  const session = page.getByTestId('session-dialog');
  const audio = session.getByRole('group', { name: 'Session audio' });
  await expect(audio.getByRole('button', { name: 'Beat' })).toHaveAttribute('aria-pressed', 'true');
  await expect(audio.getByRole('button', { name: 'Voice guidance' })).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  await expect(session).toBeVisible();
  await expect(session).toContainText('5s');
  await expect(session).toContainText('6 breaths');
  await session.getByRole('button', { name: /pause/i }).click();
  await expect(session).toContainText('Paused');
  await reviewScreenshot(page, testInfo, '03-active-practice');
  await session.getByRole('button', { name: /resume/i }).click();

  // Advance in one-second slices so Vue effects and the timer's 100 ms interval
  // can flush between phase transitions, matching real execution ordering.
  for (let second = 0; second < 70; second += 1) {
    await page.clock.fastForward(1_000);
  }

  const afterCheckIn = page.getByRole('dialog', { name: 'How did that feel?' });
  await expect(afterCheckIn).toBeVisible();
  await afterCheckIn.getByTestId('feeling-score-4').check();
  await reviewScreenshot(page, testInfo, '04-after-check-in');
  await afterCheckIn.getByTestId('checkin-submit').click();

  await expect(session).toContainText('Practice complete');
  await expect(session.getByTestId('completion-mark')).toBeVisible();
  await expect(session.getByTestId('back-to-practice')).toBeVisible();
  await session.getByLabel('Notes').fill('Steady and comfortable');
  await expect(session).toContainText('Saving notes…');
  await page.clock.runFor(650);
  await expect(session).toContainText('Saved to your Journal');
  await reviewScreenshot(page, testInfo, '05-session-complete');

  await session.getByTestId('back-to-practice').click();
  await expect(session).toBeHidden();
  await expect(page.getByTestId('recommended-actions')).toBeVisible();
  await expect(page.getByTestId('repeat-last')).toBeVisible();
  await reviewScreenshot(page, testInfo, '06-practice-home-after-session');

  const storedSessions = await page.evaluate(() => {
    const value = localStorage.getItem('breath-in-flow-sessions');
    return value ? JSON.parse(value) : [];
  });
  expect(storedSessions[0]).toMatchObject({
    status: 'COMPLETED',
    completedSets: 1,
    checkIn: { before: 3, after: 4 },
    notes: 'Steady and comfortable',
  });

  // Tab transitions use animation frames, so return control to the browser clock.
  await page.clock.resume();
  await page.getByRole('button', { name: 'Journal', exact: true }).click();
  const card = page.getByTestId('session-card');
  await expect(card).toContainText('Steady and comfortable');
  await expect(page.getByText('1 session in the last seven days')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('journal.png'), animations: 'disabled' });
  await card.click();
  const details = page.getByRole('dialog', { name: 'Coherent Breathing' });
  await details.getByLabel('Notes', { exact: true }).fill('Morning light');
  await page.screenshot({
    path: testInfo.outputPath('journal-session.png'),
    animations: 'disabled',
  });
  await details.getByRole('button', { name: 'Done' }).click();
  await expect(card).toContainText('Morning light');
  await card.click();
  await details.getByRole('button', { name: 'Practice again' }).click();
  await expect(page.getByTestId('practice-panel')).toContainText('6 breaths');
  await page.getByTestId('repeat-last').click();
  const repeatCheckIn = page.getByRole('dialog', { name: 'How do you feel right now?' });
  await expect(repeatCheckIn).toBeVisible();
  await repeatCheckIn.getByTestId('checkin-skip').click();
  await expect(session).toBeVisible();
});

test('onboarding and check-in actions remain reachable in landscape with enlarged text', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  await page.addStyleTag({ content: 'html { font-size: 20px !important; }' });

  const onboarding = page.getByRole('dialog', { name: 'What brings you here?' });
  await onboarding.getByTestId('goal-relax').check();
  const continueButton = onboarding.getByTestId('save-goal');
  await expect(continueButton).toBeInViewport();
  // Radio selection may scroll its container. Capture a deliberate position
  // instead of depending on the browser's automatic focus scrolling.
  await onboarding.getByRole('heading').evaluate((heading) => {
    heading.parentElement?.scrollTo({ top: 0, behavior: 'instant' });
  });
  await expect(onboarding.getByRole('heading')).toBeInViewport();
  await reviewScreenshot(page, testInfo, '06-landscape-large-text-onboarding');
  await continueButton.click();

  await page.getByTestId('start-recommended').click();
  const checkIn = page.getByRole('dialog', { name: 'How do you feel right now?' });
  const skipButton = checkIn.getByTestId('checkin-skip');
  const submitButton = checkIn.getByTestId('checkin-submit');
  await expect(skipButton).toBeInViewport();
  await expect(submitButton).toBeInViewport();
  await reviewScreenshot(page, testInfo, '07-landscape-large-text-check-in');
  const preference = page.getByTestId('checkin-skip-always');
  await preference.scrollIntoViewIfNeeded();
  const box = (await preference.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(
    (await checkIn.getByTestId('checkin-actions').boundingBox())!.y
  );
  await preference.check();
  await expect(preference).toBeChecked();
});

test('Kokoro cues decode locally and real guidance stops when practice pauses', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const clips: HTMLAudioElement[] = [];
    Object.assign(window, { guidanceClips: clips });
    window.Audio = new Proxy(window.Audio, {
      construct(target, args) {
        const clip = Reflect.construct(target, args) as HTMLAudioElement;
        clips.push(clip);
        return clip;
      },
    });
  });
  // Exercise the shipped audio files without allowing any hosted speech service.
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/');
  const decoded = await page.evaluate(async () => {
    const context = new AudioContext();
    try {
      const results = [];
      for (const voice of ['af_heart', 'af_bella', 'am_michael', 'bf_emma']) {
        for (const id of [
          'inhale',
          'exhale',
          'hold',
          'warmup',
          'rest',
          'trial-1',
          'trial-2',
          'trial-3',
          'trial-4',
          'trial-5',
        ]) {
          const response = await fetch(`/audio/kokoro/${voice}/${id}.mp3`);
          if (!response.ok) throw new Error(`${id}: ${response.status}`);
          const clip = await context.decodeAudioData(await response.arrayBuffer());
          const samples = clip.getChannelData(0);
          let energy = 0;
          for (const sample of samples) energy += sample * sample;
          results.push({
            id: `${voice}/${id}`,
            duration: clip.duration,
            rms: Math.sqrt(energy / samples.length),
          });
        }
      }
      return results;
    } finally {
      await context.close();
    }
  });
  expect(decoded).toHaveLength(40);
  for (const clip of decoded) {
    expect(clip.duration, clip.id).toBeGreaterThan(0.3);
    expect(clip.duration, clip.id).toBeLessThan(10);
    expect(clip.rms, `${clip.id} must contain audible samples`).toBeGreaterThan(0.01);
  }
  const onboarding = page.getByRole('dialog', { name: 'What brings you here?' });
  await onboarding.getByTestId('goal-consistency').check();
  await onboarding.getByTestId('save-goal').click();
  await page.getByRole('button', { name: 'Adjust rhythm' }).click();
  const guidance = page.getByRole('switch', { name: 'Voice guidance' });
  await expect(guidance).not.toBeChecked();
  await guidance.click();
  for (const voice of ['af_heart', 'af_bella', 'am_michael', 'bf_emma']) {
    await page.getByLabel('Voice', { exact: true }).selectOption(`kokoro:${voice}`);
    await page.getByRole('button', { name: 'Test voice' }).click();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const clips = (window as unknown as { guidanceClips: HTMLAudioElement[] }).guidanceClips;
          const active = clips.at(-1);
          return {
            path: active ? new URL(active.src).pathname : '',
            playing: active ? !active.paused && active.currentTime > 0 : false,
            rate: active?.playbackRate,
            olderStopped: clips.slice(0, -1).every((clip) => clip.paused),
          };
        })
      )
      .toEqual({
        path: `/audio/kokoro/${voice}/inhale.mp3`,
        playing: true,
        rate: 1,
        olderStopped: true,
      });
  }
  await page.getByRole('button', { name: 'Use these settings' }).click();
  await page.evaluate(() => {
    (window as unknown as { guidanceClips: HTMLAudioElement[] }).guidanceClips.length = 0;
  });
  await page.getByTestId('start-recommended').click();
  await page.getByTestId('checkin-skip').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const clips = (window as unknown as { guidanceClips: HTMLAudioElement[] }).guidanceClips;
        return clips.map((clip) => ({
          file: new URL(clip.src).pathname,
          playing: !clip.paused && clip.currentTime > 0,
          pastLeadIn: clip.currentTime >= 0.21,
          error: clip.error?.message,
        }));
      })
    )
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: '/audio/kokoro/bf_emma/inhale.mp3',
          playing: true,
          pastLeadIn: true,
        }),
      ])
    );
  const session = page.getByTestId('session-dialog');
  await page.setViewportSize({ width: 320, height: 640 });
  const metronome = session.getByRole('button', { name: 'Beat' });
  const voice = session.getByRole('button', { name: 'Voice guidance' });
  for (const control of [metronome, voice]) {
    await expect(control).toBeInViewport({ ratio: 1 });
    expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await voice.click();
  await expect(voice).toHaveAttribute('aria-pressed', 'false');
  await expect(metronome).toHaveAttribute('aria-pressed', 'true');
  const guidanceIsQuiet = () =>
    page.evaluate(() =>
      (window as unknown as { guidanceClips: HTMLAudioElement[] }).guidanceClips.every(
        (clip) => clip.paused
      )
    );
  await expect.poll(guidanceIsQuiet).toBe(true);
  await expect(session.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

  await voice.click();
  await page.clock.fastForward(5_000);
  await expect.poll(guidanceIsQuiet).toBe(false);
  await session.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(guidanceIsQuiet).toBe(true);
  await expect(session).toContainText('Paused');
});

test('adjust a rhythm, preview one breath, and change guides without restarting', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page.getByTestId('goal-consistency').check();
  await page.getByTestId('save-goal').click();
  const duration = page.getByRole('group', { name: 'Practice duration' });
  await duration.getByRole('button', { name: '3m' }).click();
  await expect(page.getByTestId('practice-panel')).toContainText('18 breaths');
  await page.getByRole('button', { name: 'Sound and voice settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Practice settings' });
  await expect(settings.getByRole('button', { name: 'Try one breath' })).toBeInViewport();
  const peak = settings.getByRole('slider', { name: 'Inhale duration' });
  await peak.scrollIntoViewIfNeeded();
  const box = (await peak.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y, { steps: 5 });
  await page.mouse.up();
  const inhale = settings.locator('#practice-inhale');
  const exhale = settings.locator('#practice-exhale');
  expect(Number(await inhale.inputValue())).toBeLessThan(5);
  expect(Number(await inhale.inputValue()) + Number(await exhale.inputValue())).toBe(10);
  await peak.press('Home');
  await peak.press('ArrowRight');
  await expect(inhale).toHaveValue('1.5');
  await expect(exhale).toHaveValue('8.5');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  const preview = settings.getByRole('button', { name: 'Try one breath' });
  await preview.click();
  await expect(settings.getByRole('button', { name: /Stop preview/ })).toContainText('Inhale');
  await page.clock.runFor(1600);
  await expect(settings.getByRole('button', { name: /Stop preview/ })).toContainText('Exhale');
  await page.clock.runFor(8500);
  await expect(preview).toBeVisible();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('breath-in-flow-sessions') ?? '[]'))
  ).toEqual([]);
  await settings.getByRole('button', { name: 'Use these settings' }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await page.getByTestId('checkin-skip').click();
  const session = page.getByTestId('session-dialog');
  await expect(session).toContainText('Breath 1 of 18');
  await session.getByRole('button', { name: 'Horizon view' }).click();
  await session.getByRole('button', { name: 'Hide countdown' }).click();
  await expect(session.getByTestId('phase-time')).toBeHidden();
  await page.clock.runFor(1000);
  const sun = session.locator('.sun');
  await expect(sun).toBeVisible();
  const rising = await sun.getAttribute('style');
  await session.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.clock.runFor(3000);
  expect(await sun.getAttribute('style')).toBe(rising);
  await session.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.runFor(1200);
  await expect(session.getByRole('status')).toHaveText('Exhale');
  await reviewScreenshot(page, testInfo, '08-horizon');
  await session.getByRole('button', { name: 'Hide countdown' }).click();
  await expect(session.getByTestId('phase-time')).toHaveText('8');
  const horizonToggle = session.getByRole('button', { name: 'Horizon view' });
  await horizonToggle.click();
  await expect(session.getByTestId('breathing-pressure-field')).toBeVisible();
  // Touch browsers keep :hover after a tap, which must not make an off toggle look on.
  await expect(horizonToggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(session).toContainText('Breath 1 of 18');
});

test('shortcuts respect onboarding, persistent guide choices, and the cancellable countdown', async ({
  page,
}) => {
  await page.goto('/?practice=three');
  await page.getByTestId('goal-relax').check();
  await page.getByTestId('save-goal').click();
  await page.getByTestId('checkin-skip').click();
  await expect(page.getByTestId('session-dialog')).toContainText('18 breaths');
  await page.getByTestId('session-header-exit').click();
  await page.getByRole('button', { name: 'Discard practice' }).click();
  await page.getByRole('button', { name: 'Adjust rhythm' }).click();
  await page.getByLabel('Breathing guide', { exact: true }).selectOption('forest');
  await page.getByLabel('Soundscape', { exact: true }).selectOption('ocean');
  await page.getByRole('switch', { name: 'Start with a 3-second countdown' }).click();
  await page.getByTestId('close-practice-settings').click();
  await page.getByRole('button', { name: 'Routines', exact: true }).click();
  await page.getByRole('button', { name: 'Pin Box Breathing to Practice' }).click();
  await page.goto('/?practice=favorite');
  await expect(page).toHaveURL(/\/$/);
  await page.getByTestId('checkin-skip').click();
  const ready = page.getByRole('dialog', { name: 'Get ready' });
  await ready.getByRole('button', { name: 'Cancel' }).click();
  await page.clock.fastForward(4000);
  await expect(page.getByTestId('session-dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Start Box Breathing', exact: true }).click();
  await page.getByTestId('checkin-skip').click();
  await ready.getByRole('button', { name: 'Start now' }).click();
  const session = page.getByTestId('session-dialog');
  await expect(session).toContainText('Box Breathing');
  await expect(session).toHaveClass(/scene-forest/);
  await expect(session.getByRole('button', { name: 'Voice guidance' })).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  const sound = session.getByRole('button', { name: 'Soundscape', exact: true });
  await sound.click();
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
});

for (const [scene, width, height, textColor] of [
  ['moon', 390, 844, 'rgb(250, 247, 238)'],
  ['dawn', 640, 360, 'rgb(22, 60, 52)'],
] as const) {
  test(`hold instructions stand out against the ${scene} sky at ${width}×${height}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript((landscape) => {
      localStorage.setItem(
        'breath-in-flow-preferences-v1',
        JSON.stringify({
          version: 1,
          goal: 'RELAX',
          horizon: true,
          landscape,
          pinnedRoutineIds: ['box-breathing'],
        })
      );
    }, scene);
    await page.goto('/?practice=favorite');
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
    await page.getByTestId('checkin-skip').click();
    const session = page.getByTestId('session-dialog');
    await expect(session).toHaveClass(new RegExp('scene-' + scene));
    await page.clock.fastForward(4_100);
    const cue = session.getByRole('status');
    await expect(cue).toHaveText('Hold');
    await expect(cue).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('hold.png'), scale: 'css' });
    await expect(cue).toHaveCSS('color', textColor);
    await expect(session.getByRole('button', { name: 'Voice guidance' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });
}

test('a small phone held sideways keeps every session control on screen', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 320 });
  await page.addInitScript(() => {
    const id = 'aaaaaaaa-0000-4000-8000-000000000001';
    const routine = {
      id,
      name: 'Two short sets',
      repetitions: 2,
      targetSets: 2,
      restBetweenSetsSeconds: 20,
      ...{ inhaleTime: 4, inhaleHoldTime: 0, exhaleTime: 6, exhaleHoldTime: 0 },
      ...{ extendedHoldEnabled: true, extendedHoldType: 'EXHALE', extendedHoldMode: 'TOLERANCE' },
      ...{ createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    };
    localStorage.setItem('breath-in-flow-configs', JSON.stringify([routine]));
    localStorage.setItem(
      'breath-in-flow-preferences-v1',
      JSON.stringify({ version: 1, goal: 'RELAX', horizon: true, pinnedRoutineIds: [id] })
    );
  });
  await page.goto('/?practice=favorite');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  const caution = page.getByRole('alertdialog', { name: 'Two short sets' });
  await expect(caution).toContainText('Sit or lie down');
  await caution.getByRole('button', { name: 'Continue' }).click();
  await page.getByTestId('checkin-skip').click();
  const session = page.getByTestId('session-dialog');
  await page.clock.runFor(22_000);

  for (const view of ['Horizon view', 'circle'] as const) {
    if (view === 'circle') await session.getByRole('button', { name: 'Horizon view' }).click();
    await expect(session.getByRole('status')).toHaveText('Hold');
    for (const [width, right] of [
      [667, 0],
      [568, 48],
    ]) {
      await page.setViewportSize({ width, height: 320 });
      await page.evaluate((inset) => {
        document.documentElement.style.setProperty('--safe-area-inset-right', inset + 'px');
      }, right);
      for (const name of ['Stop', 'Release hold', 'Beat', 'Pause', 'Voice guidance']) {
        const control = session.getByRole('button', { name, exact: true });
        await expect(control, `${name} in the ${view}`).toBeInViewport({ ratio: 1 });
        expect(
          await control.evaluate((el) => el.getBoundingClientRect().right)
        ).toBeLessThanOrEqual(width - right);
      }
    }
  }
  await session.getByRole('button', { name: 'Release hold' }).click();
  for (const name of ['Start set 2', 'Finish practice'])
    await expect(session.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
});

test('only a complete release replaces the download links and both labels', async ({ page }) => {
  const repo = 'doublesharp/breath-in-flow';
  const filenames = [
    'Breath.in.Flow-1.2.3-arm64.dmg',
    'Breath.in.Flow-1.2.3.dmg',
    'Breath.in.Flow.Setup.1.2.3.exe',
    'Breath.in.Flow.1.2.3.exe',
    'breath-in-flow-1.2.3-x86_64.AppImage',
    'breath-in-flow-1.2.3-amd64.deb',
    'breath-in-flow-1.2.3.apk',
  ];
  const api = `https://api.github.com/repos/${repo}/releases/latest`;
  for (const complete of [false, true]) {
    await page.route(
      api,
      (route) =>
        route.fulfill({
          json: {
            tag_name: 'v1.2.3',
            assets: (complete ? filenames : filenames.slice(-1)).map((name) => ({
              name,
              state: 'uploaded',
              size: 1,
            })),
          },
        }),
      { times: 1 }
    );
    const loaded = page.waitForResponse(api);
    await page.goto(pathToFileURL(resolve('../../site/index.html')).href);
    await page.locator('#download').scrollIntoViewIfNeeded();
    await (await loaded).finished();
    const labels = page.locator('[data-version]');
    await expect(labels).toHaveText(complete ? ['v1.2.3', 'v1.2.3'] : ['', '']);
    const links = page.locator('[data-asset]');
    await expect(links).toHaveCount(7);
    for (const [i, name] of filenames.entries()) {
      await expect(links.nth(i)).toHaveAttribute(
        'href',
        `https://github.com/${repo}/releases/` + (complete ? 'download/v1.2.3/' + name : 'latest')
      );
      await expect(links.nth(i).locator('svg')).toBeVisible();
    }
  }
});

test('rain, ocean, and tones fade to silence after a stop', async ({ page }) => {
  await page.goto(sourceURL);
  const samples = await page.evaluate(async () => {
    const path = '/src/services/soundscape.ts';
    const { playSoundscape } = await import(path);
    const peaks = [];
    for (const kind of ['rain', 'ocean', 'tones']) {
      const rate = 44100;
      const audio = new OfflineAudioContext(1, rate, rate);
      const track = playSoundscape(audio, kind, 35);
      const mid = audio.suspend(0.5);
      const finished = audio.startRendering();
      await mid;
      track.stop();
      await audio.resume();
      const data = (await finished).getChannelData(0);
      const peak = (values: Float32Array) => values.reduce((n, x) => Math.max(n, Math.abs(x)), 0);
      peaks.push({
        kind,
        active: peak(data.subarray(0, rate / 2)),
        quiet: peak(data.subarray(rate * 0.75)),
      });
    }
    return peaks;
  });
  for (const { kind, active, quiet } of samples) {
    expect(active, kind).toBeGreaterThan(0.001);
    expect(quiet, kind).toBe(0);
  }
});
test('another window leaves a live practice running and recovers a closed one', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.getByTestId('goal-relax').check();
  await page.getByTestId('save-goal').click();
  await page.getByTestId('start-recommended').click();
  await page.getByTestId('checkin-skip').click();
  await expect(page.getByTestId('session-dialog')).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Journal', exact: true }).click();
  await expect(other.getByTestId('session-card')).toContainText('In progress');
  await page.close();
  await other.reload();
  await other.getByRole('button', { name: 'Journal', exact: true }).click();
  await expect(other.getByTestId('session-card')).toContainText('Ended early');
});

test('erasing in another window prevents a late save before Practice reloads', async ({
  page,
  context,
}) => {
  // Delay storage events to reproduce saving from a suspended window.
  await page.addInitScript(() => {
    window.addEventListener('storage', (event) => event.stopImmediatePropagation());
  });
  await page.goto('/');
  await page.getByTestId('goal-relax').check();
  await page.getByTestId('save-goal').click();
  await page.getByTestId('start-recommended').click();
  await page.getByTestId('checkin-skip').click();
  const session = page.getByTestId('session-dialog');
  await expect(session).toBeVisible();
  await page.clock.runFor(15_000);
  const other = await context.newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Open settings' }).click();
  await other.getByTestId('erase-all-data').click();
  await other.getByTestId('confirm-erase').click();
  await expect(other.getByTestId('erase-status')).toHaveText('All local data was erased.');
  await session.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(session).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('breath-in-flow-sessions'))).toBeNull();
});

test('two Journal windows keep both notes when Done is clicked together', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.evaluate(() => {
    const now = new Date().toISOString();
    const data = [1, 2].map((i) => ({
      id: crypto.randomUUID(),
      configSnapshot: {
        name: 'Trial ' + i,
        inhaleTime: 4,
        exhaleTime: 6,
        repetitions: 6,
        targetSets: 1,
      },
      status: 'COMPLETED',
      targetSets: 1,
      completedSets: 1,
      startedAt: now,
      completedAt: now,
      sets: [{ setNumber: 1, completedRepetitions: 6, startedAt: now, completedAt: now }],
    }));
    localStorage.setItem('breath-in-flow-sessions', JSON.stringify(data));
    localStorage.setItem(
      'breath-in-flow-preferences-v1',
      JSON.stringify({ version: 1, goal: 'RELAX' })
    );
  });
  const tabs = [page, await context.newPage()];
  for (const [index, tab] of tabs.entries()) {
    await tab.goto('/');
    await tab.getByRole('button', { name: 'Journal', exact: true }).click();
    await tab
      .getByTestId('session-card')
      .filter({ hasText: 'Trial ' + (index + 1) })
      .click();
    await tab.locator('#journal-note').fill('note ' + (index + 1));
  }
  // Queue both writes behind one lock so each editor is working off its
  // original snapshot before either change reaches the other tab.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        void navigator.locks.request(
          'breath-in-flow-sessions',
          () =>
            new Promise<void>((unlock) => {
              window.addEventListener(
                'release-journal',
                { handleEvent: () => unlock() },
                { once: true }
              );
              resolve();
            })
        );
      })
  );
  await Promise.all(
    tabs.map((tab) => tab.getByRole('button', { name: 'Done', exact: true }).click())
  );
  for (const tab of tabs)
    await expect(tab.locator('#journal-note')).toHaveJSProperty('readOnly', true);
  await page.evaluate(() => window.dispatchEvent(new Event('release-journal')));
  for (const tab of tabs) await expect(tab.getByTestId('session-details')).toBeHidden();
  await page.reload();
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('breath-in-flow-sessions')!)
  );
  expect(saved.map((row: { notes: string }) => row.notes)).toEqual(['note 1', 'note 2']);
});
