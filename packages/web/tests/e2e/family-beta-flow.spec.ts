import { reviewScreenshot } from './visual';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.clock.install();
});

test('repeated shaped audio ticks decay to silence in the browser audio engine', async ({
  page,
}) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const servicePath = '/src/services/soundService.ts';
    const { soundService } = await import(servicePath);
    const results: Array<{ theme: string; signalPeak: number; tailPeak: number }> = [];
    for (const theme of ['water', 'wind', 'chimes']) {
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
  await expect(audio.getByRole('button', { name: 'Metronome' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(audio.getByRole('button', { name: 'Voice guidance' })).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  await expect(session).toBeVisible();
  await expect(session).toContainText('5s');
  await expect(session).toContainText('6 reps');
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
  await afterCheckIn.getByTestId('checkin-comment').fill('Steady and comfortable');
  await reviewScreenshot(page, testInfo, '04-after-check-in');
  await afterCheckIn.getByTestId('checkin-submit').click();

  await expect(session).toContainText('Session Complete!');
  await expect(session.getByTestId('completion-mark')).toBeVisible();
  await expect(session.getByTestId('back-to-practice')).toBeVisible();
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
    checkIn: {
      before: 3,
      after: 4,
      comment: 'Steady and comfortable',
    },
  });

  // Tab transitions use animation frames, so return control to the browser clock.
  await page.clock.resume();
  await page.getByRole('button', { name: 'View session history' }).click();
  const card = page.getByTestId('session-card');
  await expect(card).toContainText('Steady and comfortable');
  await expect(page.getByText('1 session completed')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('journal.png'), animations: 'disabled' });
  await card.getByRole('button', { name: 'Repeat Coherent Breathing' }).click();
  await expect(page.getByTestId('practice-panel')).toContainText('6 reps');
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
  await onboarding.getByTestId('goal-onboarding-card').evaluate((card) => {
    card.scrollTop = 0;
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
  await page.getByRole('button', { name: 'Configure practice' }).click();
  // Voice guidance is off by default. Enable it using the adjacent label.
  await page
    .getByText('Voice guidance (TTS)', { exact: true })
    .locator('..')
    .getByRole('button')
    .click();
  for (const voice of ['af_heart', 'af_bella', 'am_michael', 'bf_emma']) {
    await page.getByLabel('Voice', { exact: true }).selectOption(`kokoro:${voice}`);
    await page.getByRole('button', { name: 'Preview voice' }).click();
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
  const metronome = session.getByRole('button', { name: 'Metronome' });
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
  await expect(page.getByTestId('practice-panel')).toContainText('18 reps');
  await page.getByRole('button', { name: 'Sound and voice settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Configure Practice' });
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
  await page.getByRole('button', { name: 'Start Practice' }).click();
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
  await session.getByRole('button', { name: 'Horizon view' }).click();
  await expect(session.getByTestId('breathing-pressure-field')).toBeVisible();
  await expect(session).toContainText('Breath 1 of 18');
});
