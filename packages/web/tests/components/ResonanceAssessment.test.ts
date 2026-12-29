import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { advanceGuide } from '../timing';
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import ResonanceAssessment, {
  buildAssessmentTrials,
} from '../../src/components/ResonanceAssessment.vue';
import {
  ASSESSMENT_TRIALS,
  DEFAULT_BREATHING_CONFIG,
  MAX_TRIAL_NOTES_LENGTH,
  type HRVAnalysis,
} from '@breath-in-flow/shared';
import HrOscillation from '../../src/components/hrv/HrOscillation.vue';
import { resetStorageForTesting, useStorage } from '../../src/composables/useStorage';
import { CONFIGS_STORAGE_KEY } from '../../src/constants/storageKeys';
import { soundService } from '../../src/services/soundService';
import { ttsService } from '../../src/services/ttsService';
import { scgService } from '../../src/services/scgService';
import { ppgService, type PPGCallbacks } from '../../src/services/ppgService';
import type { IBISample } from '@breath-in-flow/shared';

const { saveAssessment, getAssessments, requestSensorPermissions, getPermissionDeniedMessage } =
  vi.hoisted(() => ({
    saveAssessment: vi.fn(),
    getAssessments: vi.fn(),
    requestSensorPermissions: vi.fn(),
    getPermissionDeniedMessage: vi.fn(),
  }));

let lastLifecycleOptions:
  { onInactive: () => void | Promise<void>; onActive: () => void | Promise<void> } | undefined;

vi.mock('../../src/composables/useAppLifecycle', () => ({
  useAppLifecycle: (options: {
    onInactive: () => void | Promise<void>;
    onActive: () => void | Promise<void>;
  }) => {
    lastLifecycleOptions = options;
  },
}));

vi.mock('../../src/composables/useHrvStorage', () => ({
  useHrvStorage: () => ({ saveAssessment, getAssessments }),
}));

vi.mock('@capacitor-community/keep-awake', () => ({
  KeepAwake: { keepAwake: vi.fn(), allowSleep: vi.fn() },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

vi.mock('../../src/services/ttsService', () => ({
  ttsService: { speak: vi.fn(), stop: vi.fn(), setEnabled: vi.fn(), setVoiceByUri: vi.fn() },
}));

vi.mock('../../src/services/permissionService', () => ({
  requestSensorPermissions,
  getPermissionDeniedMessage,
}));

vi.mock('../../src/services/soundService', () => ({
  soundService: {
    playClick: vi.fn(),
    playPhaseCue: vi.fn(),
    setEnabled: vi.fn(),
    setTheme: vi.fn(),
  },
}));

vi.mock('../../src/services/ppgService', () => ({
  ppgService: { start: vi.fn(), stop: vi.fn(), setCallbacks: vi.fn() },
}));

vi.mock('../../src/services/scgService', () => ({
  scgService: { start: vi.fn(), stop: vi.fn(), setCallbacks: vi.fn() },
}));

vi.mock('../../src/services/sensorFusion', () => ({
  sensorFusionService: {
    reset: vi.fn(),
    setCallbacks: vi.fn(),
    addPPGSample: vi.fn(),
    addSCGSample: vi.fn(),
    setSourceQuality: vi.fn(),
  },
}));

function resonanceAnalysis(available = true): HRVAnalysis {
  return {
    timeDomain: {
      meanRR: 1_000,
      sdnn: 20,
      rmssd: 18,
      pnn50: 5,
      meanHR: 60,
      minHR: 55,
      maxHR: 68,
      hrRange: 13,
    },
    frequencyDomain: { available: false, reason: 'protocol-not-supported' },
    poincare: { available: false, reason: 'protocol-not-supported' },
    resonance: available
      ? {
          available: true,
          value: {
            peakToTroughAmplitude: 12,
            waveformSmoothness: 0.8,
            phaseSynchrony: 0.7,
            lfPeakCount: 1,
            lfPeakAmplitude: 80,
          },
        }
      : { available: false, reason: 'protocol-not-supported' },
    quality: {
      totalSamples: 120,
      artifactsDetected: 0,
      artifactPercentage: 0,
      meanSignalQuality: 0.9,
    },
    raw: {
      rrIntervals: [1_000, 980, 1_020],
      timestamps: [0, 1_000, 1_980],
      instantaneousHR: [60, 61.2, 58.8],
    },
  };
}

type Assessment = VueWrapper<InstanceType<typeof ResonanceAssessment>>;

/** The component's own state, for tests that start partway through a 25-minute assessment. */
function stateOf(wrapper: Assessment) {
  return wrapper.vm as unknown as {
    phase: 'INTRO' | 'WARMUP' | 'TRIAL_BREATHING' | 'TRIAL_REST' | 'SCORING' | 'RESULT';
    trialAnalyses: (HRVAnalysis | null)[];
    startTrial: (index: number) => Promise<void>;
  };
}

async function showPhase(wrapper: Assessment, phase: ReturnType<typeof stateOf>['phase']) {
  stateOf(wrapper).phase = phase;
  await wrapper.vm.$nextTick();
}

const phaseHeading = (wrapper: Assessment) =>
  wrapper.get<HTMLElement>('[data-assessment-phase-heading]');
const chooseSensor = (wrapper: Assessment, sensor: 'camera' | 'accelerometer' | 'dual' | 'none') =>
  wrapper.get(`[data-testid="assessment-sensor-${sensor}"]`).trigger('click');
const TRIAL_GOES_ON = 'Keep breathing with the guide, and rate this trial by how it felt.';
const buttonNamed = (wrapper: Assessment, name: string) =>
  wrapper.findAll('button').find((button) => button.text() === name)!;
const trialCards = (wrapper: Assessment) => wrapper.findAll('[data-testid="trial-card"]');
const timeLeft = (wrapper: Assessment) => wrapper.get('[data-testid="time-left"]');
const openTrialDetails = (wrapper: Assessment, index: number) =>
  trialCards(wrapper)[index].get('[data-testid="trial-details-toggle"]').trigger('click');

function deferPermission() {
  let resolve!: (permissions: { camera: 'granted'; motion: 'granted' }) => void;
  requestSensorPermissions.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  return () => resolve({ camera: 'granted', motion: 'granted' });
}

// The longest trials include hundreds of simulated seconds with real Vue flushes between them.
describe('ResonanceAssessment', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetStorageForTesting();
    localStorage.clear();
    saveAssessment.mockReset().mockResolvedValue(undefined);
    getAssessments.mockReset().mockResolvedValue([]);
    lastLifecycleOptions = undefined;
    requestSensorPermissions.mockResolvedValue({ camera: 'granted', motion: 'granted' });
    getPermissionDeniedMessage.mockReturnValue(null);
    vi.mocked(ppgService.start).mockResolvedValue({ ok: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  enableAutoUnmount(afterEach);

  it('restores guidance, cues camera-trial breathing, and stops the voice on unmount', async () => {
    ttsService.setEnabled(false);
    const wrapper = mount(ResonanceAssessment, {
      props: { ttsEnabled: true, ttsVoice: 'kokoro:af_heart', soundTheme: 'water' },
    });
    expect(ttsService.setEnabled).toHaveBeenLastCalledWith(true);
    expect(ttsService.setVoiceByUri).toHaveBeenLastCalledWith('kokoro:af_heart');
    expect(soundService.setTheme).toHaveBeenLastCalledWith('water');

    await wrapper.get('select').setValue('60');
    await wrapper.get('[data-testid="assessment-audio-check"]').trigger('click');
    expect(ttsService.speak).toHaveBeenLastCalledWith('Full Breath In');
    vi.mocked(ttsService.speak).mockClear();
    vi.mocked(ttsService.setEnabled).mockClear();
    await wrapper.get('[data-testid="start-btn"]').trigger('click');
    await flushPromises();
    expect(ttsService.setEnabled).toHaveBeenLastCalledWith(true);
    expect(ttsService.speak).toHaveBeenCalledWith('Full Breath In', {
      targetDurationSeconds: expect.any(Number),
    });
    const trial = ASSESSMENT_TRIALS[0];
    vi.mocked(ttsService.speak).mockClear();
    vi.mocked(soundService.playClick).mockClear();
    vi.mocked(soundService.playPhaseCue).mockClear();
    vi.advanceTimersByTime(60_000);
    await flushPromises();
    expect(wrapper.text()).toContain('Follow the audio breathing cues');
    expect(wrapper.find('[data-testid="breathing-visualizer"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="sensor-breathing-phase"]').text()).toBe('Inhale');
    expect(ttsService.speak).toHaveBeenLastCalledWith('Full Breath In', {
      targetDurationSeconds: trial.inhaleTime,
    });
    const clicksAtTrialStart = vi.mocked(soundService.playClick).mock.calls.length;
    expect(soundService.playPhaseCue).toHaveBeenCalled();

    vi.advanceTimersByTime(trial.inhaleTime * 1_000 + 100);
    await flushPromises();
    expect(wrapper.get('[data-testid="sensor-breathing-phase"]').text()).toBe('Exhale');
    expect(ttsService.speak).toHaveBeenLastCalledWith('Full Breath Out', {
      targetDurationSeconds: trial.exhaleTime,
    });
    expect(vi.mocked(soundService.playClick).mock.calls.length).toBeGreaterThan(clicksAtTrialStart);

    await wrapper.setProps({
      ttsEnabled: false,
      ttsVoice: undefined,
      soundEnabled: false,
      soundTheme: 'wind',
    });
    expect(ttsService.setEnabled).toHaveBeenLastCalledWith(false);
    expect(ttsService.setVoiceByUri).toHaveBeenLastCalledWith('');
    expect(soundService.setTheme).toHaveBeenLastCalledWith('wind');
    expect(soundService.setEnabled).toHaveBeenLastCalledWith(false);
    vi.mocked(ttsService.speak).mockClear();
    vi.advanceTimersByTime(trial.exhaleTime * 1_000 + 100);
    expect(ttsService.speak).not.toHaveBeenCalled();

    await wrapper.setProps({ ttsEnabled: true });
    vi.mocked(ttsService.stop).mockClear();
    wrapper.unmount();
    expect(ttsService.stop).toHaveBeenCalledOnce();
    expect(ttsService.setEnabled).toHaveBeenLastCalledWith(false);
  });

  it('builds every configured trial to last at least two minutes', () => {
    const trials = buildAssessmentTrials(ASSESSMENT_TRIALS);

    expect(trials).toHaveLength(ASSESSMENT_TRIALS.length);
    for (const trial of trials) {
      const cycleSeconds = trial.inhaleTime + trial.exhaleTime;
      expect(trial.repetitions * cycleSeconds).toBeGreaterThanOrEqual(120);
      expect((trial.repetitions - 1) * cycleSeconds).toBeLessThan(120);
    }
  });

  it('does not render general frequency-domain power for short resonance trials', async () => {
    const wrapper = mount(ResonanceAssessment);
    stateOf(wrapper).trialAnalyses[0] = {
      ...resonanceAnalysis(),
      frequencyDomain: {
        available: true,
        value: {
          lfPowerNorm: 70,
          hfPowerNorm: 30,
          lfHfRatio: 2.3,
          lfPeak: 0.1,
          hfPeak: 0.25,
          spectrum: [{ frequency: 0.1, power: 100 }],
        },
      },
    };
    await showPhase(wrapper, 'SCORING');
    await openTrialDetails(wrapper, 0);

    expect(wrapper.text()).toContain('LF peak share');
    expect(wrapper.findComponent({ name: 'FrequencySpectrum' }).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('LF power');
  });

  it('renders INTRO phase by default', () => {
    const wrapper = mount(ResonanceAssessment);
    expect(phaseHeading(wrapper).text()).toBe('Estimated Breathing Response');
    expect(wrapper.text()).toContain('Start assessment');
  });

  it.each([
    ['WARMUP', 'Warm-up'],
    ['SCORING', 'Rate your trials'],
    ['RESULT', 'Your chosen rate'],
  ] as const)('focuses and politely announces the %s heading', async (phase, title) => {
    const wrapper = mount(ResonanceAssessment, { attachTo: document.body });
    await showPhase(wrapper, phase);
    await wrapper.vm.$nextTick();

    const heading = phaseHeading(wrapper);
    expect(heading.text()).toBe(title);
    expect(heading.attributes('aria-live')).toBe('polite');
    expect(document.activeElement).toBe(heading.element);
  });

  it('paces the warm-up at the chosen rate and for the chosen time', async () => {
    const wrapper = mount(ResonanceAssessment);
    await chooseSensor(wrapper, 'none');
    await wrapper.get('#warmup-duration').setValue('60');
    await wrapper.get('#warmup-rate').setValue('5.5');
    await wrapper.get('[data-testid="start-btn"]').trigger('click');
    await flushPromises();
    expect(phaseHeading(wrapper).text()).toBe('Warm-up');
    expect(wrapper.text().replace(/\s+/g, ' ')).toContain('5.5 breaths/min · 4.4s in · 6.5s out');
    expect(timeLeft(wrapper).text()).toBe('1:06 left');

    await advanceGuide(67_000);
    expect(phaseHeading(wrapper).text()).toBe('Trial 1 of 5');
  });

  it('emits cancel when back button clicked on INTRO', async () => {
    const wrapper = mount(ResonanceAssessment);
    await wrapper.find('[data-testid="cancel-btn"]').trigger('click');
    expect(wrapper.emitted('cancel')).toBeTruthy();
  });

  it('transitions to WARMUP when Start assessment clicked', async () => {
    const wrapper = mount(ResonanceAssessment);
    await wrapper.find('[data-testid="start-btn"]').trigger('click');
    await flushPromises();
    expect(phaseHeading(wrapper).text()).toBe('Warm-up');
    expect(wrapper.find('[data-testid="breathing-visualizer"]').exists()).toBe(true);
  });

  it('invalidates pending permission after inactive then active and requires another Start', async () => {
    const grant = deferPermission();
    const wrapper = mount(ResonanceAssessment);

    await wrapper.find('[data-testid="start-btn"]').trigger('click');
    expect(requestSensorPermissions).toHaveBeenCalledOnce();

    await lastLifecycleOptions?.onInactive();
    expect(requestSensorPermissions.mock.calls[0][1].aborted).toBe(true);
    await lastLifecycleOptions?.onActive();
    grant();
    await flushPromises();

    expect(wrapper.text()).toContain('Start assessment');
    expect(wrapper.text()).toContain('interrupted');
    expect(wrapper.find('[data-testid="breathing-visualizer"]').exists()).toBe(false);

    await wrapper.find('[data-testid="start-btn"]').trigger('click');
    await flushPromises();
    expect(requestSensorPermissions).toHaveBeenCalledTimes(2);
    expect(phaseHeading(wrapper).text()).toBe('Warm-up');
  });

  it.each(['camera', 'dual', 'accelerometer'] as const)(
    'asks for %s permission from the Start tap',
    async (mode) => {
      const grant = deferPermission();
      const wrapper = mount(ResonanceAssessment);
      await chooseSensor(wrapper, mode);

      const started = wrapper.get('[data-testid="start-btn"]').trigger('click');
      expect(requestSensorPermissions).toHaveBeenCalledWith(mode, expect.any(AbortSignal));
      await started;
      const options = wrapper.get('[data-testid="sensor-selection"]').findAll('button');
      expect(options).toHaveLength(4);
      expect(wrapper.findAll('select')).toHaveLength(2);
      expect(options.every((option) => option.element.disabled)).toBe(true);
      expect(wrapper.findAll('select').every((select) => select.element.disabled)).toBe(true);
      expect(wrapper.text()).toContain('Start assessment');
      expect(wrapper.find('[data-testid="breathing-visualizer"]').exists()).toBe(false);

      grant();
      await flushPromises();
      expect(phaseHeading(wrapper).text()).toBe('Warm-up');
    }
  );

  it.each(['camera', 'dual', 'accelerometer'] as const)(
    'explains a denied %s permission in setup',
    async (mode) => {
      const motion = mode === 'accelerometer';
      requestSensorPermissions.mockResolvedValueOnce(
        motion ? { camera: 'granted', motion: 'denied' } : { camera: 'denied', motion: 'granted' }
      );
      const message = motion ? 'Motion sensor permission denied.' : 'Camera permission denied.';
      getPermissionDeniedMessage.mockReturnValueOnce(message);
      const wrapper = mount(ResonanceAssessment);
      await chooseSensor(wrapper, mode);
      await wrapper.get('[data-testid="start-btn"]').trigger('click');
      await flushPromises();
      expect(wrapper.text()).toContain('Start assessment');
      expect(wrapper.text()).toContain(message);
      expect(wrapper.text()).not.toContain(TRIAL_GOES_ON);
      expect(wrapper.find('[data-testid="breathing-visualizer"]').exists()).toBe(false);
      expect(ppgService.start).not.toHaveBeenCalled();
      expect(scgService.start).not.toHaveBeenCalled();
    }
  );

  it('pauses and resumes an active warmup', async () => {
    const wrapper = mount(ResonanceAssessment, { props: { soundEnabled: true } });
    await wrapper.find('[data-testid="start-btn"]').trigger('click');

    const pauseButton = buttonNamed(wrapper, 'Pause');
    await pauseButton!.trigger('click');
    expect(wrapper.text()).toContain('Resume');
    expect(soundService.setEnabled).toHaveBeenLastCalledWith(false);
    const paused = timeLeft(wrapper).text();
    await advanceGuide(3000);
    expect(timeLeft(wrapper).text()).toBe(paused);

    const resumeButton = buttonNamed(wrapper, 'Resume');
    await resumeButton!.trigger('click');
    expect(wrapper.text()).toContain('Pause');
    expect(soundService.setEnabled).toHaveBeenLastCalledWith(true);
    await advanceGuide(3000);
    expect(timeLeft(wrapper).text()).not.toBe(paused);
  });

  it('cleans up and emits cancel when active cancellation is confirmed', async () => {
    const wrapper = mount(ResonanceAssessment);
    await wrapper.find('[data-testid="start-btn"]').trigger('click');
    await wrapper.find('[data-testid="cancel-btn"]').trigger('click');

    expect(wrapper.text()).toContain('End the assessment?');
    await buttonNamed(wrapper, 'End assessment').trigger('click');
    expect(soundService.setEnabled).toHaveBeenLastCalledWith(false);

    expect(wrapper.emitted('cancel')).toBeTruthy();
    expect(wrapper.text()).not.toContain('End the assessment?');
  });

  it('releases an active trial sensor once and returns to a restart state on backgrounding', async () => {
    const wrapper = mount(ResonanceAssessment);
    await wrapper.find('[data-testid="start-btn"]').trigger('click');
    await flushPromises();

    await advanceGuide(125_000);
    expect(ppgService.start).toHaveBeenCalledOnce();
    expect(lastLifecycleOptions).toBeDefined();

    await lastLifecycleOptions?.onInactive();
    await lastLifecycleOptions?.onInactive();
    await wrapper.vm.$nextTick();

    expect(ppgService.stop).toHaveBeenCalledOnce();
    expect(soundService.setEnabled).toHaveBeenLastCalledWith(false);
    expect(saveAssessment).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Start assessment');
    expect(wrapper.text()).toContain('interrupted');
  });

  it('returns to a restart state when the computer slept through part of a trial', async () => {
    const wrapper = mount(ResonanceAssessment);
    await wrapper.find('[data-testid="start-btn"]').trigger('click');
    await flushPromises();
    await advanceGuide(125_000);
    expect(ppgService.start).toHaveBeenCalledOnce();

    const afterSleep = performance.now() + 3_600_000;
    vi.spyOn(performance, 'now').mockImplementation(() => afterSleep);
    await advanceGuide(100);

    expect(ppgService.stop).toHaveBeenCalledOnce();
    expect(soundService.setEnabled).toHaveBeenLastCalledWith(false);
    expect(saveAssessment).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Start assessment');
    expect(wrapper.text()).toContain('interrupted');
  });

  it('does not resume a trial when sensor startup finishes after background interruption', async () => {
    let finishSensorStart!: (result: { ok: true }) => void;
    vi.mocked(ppgService.start).mockReturnValueOnce(
      new Promise((resolve) => {
        finishSensorStart = resolve;
      })
    );
    const wrapper = mount(ResonanceAssessment);
    await wrapper.find('[data-testid="start-btn"]').trigger('click');
    await flushPromises();
    await advanceGuide(125_000);

    expect(ppgService.start).toHaveBeenCalledOnce();
    await lastLifecycleOptions?.onInactive();
    expect(ppgService.stop).toHaveBeenCalledOnce();
    finishSensorStart({ ok: true });
    await flushPromises();

    expect(ppgService.stop).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain('Start assessment');
    expect(wrapper.text()).toContain(
      'Assessment interrupted when the app became inactive. Return to setup and restart when ready.'
    );
    expect(wrapper.text()).not.toContain(TRIAL_GOES_ON);
  });

  it('ignores the outcome of an older interrupted startup after a replacement trial starts', async () => {
    let settle!: (result: { ok: true }) => void;
    vi.mocked(ppgService.start).mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      })
    );
    const wrapper = mount(ResonanceAssessment);
    const state = stateOf(wrapper);
    const first = state.startTrial(0);
    await lastLifecycleOptions?.onInactive();
    await lastLifecycleOptions?.onActive();
    await state.startTrial(0);
    settle({ ok: true });
    await first;
    await flushPromises();
    expect(ppgService.stop).toHaveBeenCalledOnce();
    expect(state.phase).toBe('TRIAL_BREATHING');
    expect(wrapper.text()).toContain('Keep your fingertip over the rear camera');
    expect(wrapper.text()).not.toContain(TRIAL_GOES_ON);
  });

  it('offers the four ways to follow a pulse and explains the chosen one', async () => {
    const wrapper = mount(ResonanceAssessment);
    const choices = wrapper.get('[data-testid="sensor-selection"]').findAll('button');
    const chosen = () =>
      choices
        .filter((button) => button.attributes('aria-pressed') === 'true')
        .map((button) => button.text());
    const description = () => wrapper.get('[data-testid="sensor-description"]').text();
    expect(choices.map((button) => button.text())).toEqual(['Camera', 'Chest', 'Both', 'None']);
    expect(chosen()).toEqual(['Camera']);
    expect(description()).toContain('fingertip over the rear camera');

    await chooseSensor(wrapper, 'accelerometer');
    expect(chosen()).toEqual(['Chest']);
    expect(description()).toContain('flat on your chest');
    await chooseSensor(wrapper, 'none');
    expect(description()).toContain('Rate each trial by how it feels');

    // A computer can't lie on a chest and has no flash, so it starts without a sensor.
    vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(0);
    const onComputer = mount(ResonanceAssessment);
    expect(
      onComputer
        .get('[data-testid="sensor-selection"]')
        .findAll('button')
        .map((button) => [button.text(), button.attributes('aria-pressed')])
    ).toEqual([
      ['Camera', 'false'],
      ['None', 'true'],
    ]);
  });

  it('isolates and names the cancel confirmation while focusing the safe action', async () => {
    const wrapper = mount(ResonanceAssessment, { attachTo: document.body });
    await wrapper.get('[data-testid="start-btn"]').trigger('click');
    await flushPromises();
    const cancel = wrapper.get<HTMLElement>('[data-testid="cancel-btn"]');
    cancel.element.focus();
    await cancel.trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();

    const dialog = wrapper.get('[data-testid="cancel-assessment-dialog"]');
    expect(dialog.attributes('role')).toBe('alertdialog');
    expect(dialog.attributes('aria-modal')).toBe('true');
    expect(dialog.attributes('aria-labelledby')).toBe('cancel-assessment-title');
    expect(document.activeElement?.textContent).toBe('Keep going');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="cancel-assessment-dialog"]').exists()).toBe(false);
    expect(document.activeElement).toBe(cancel.element);
    wrapper.unmount();
  });

  describe('Scoring phase', () => {
    it('marks the chosen symptoms and lets them be cleared', async () => {
      const wrapper = mount(ResonanceAssessment);
      await showPhase(wrapper, 'SCORING');
      expect(trialCards(wrapper)).toHaveLength(5);

      const dizzy = buttonNamed(wrapper, 'Dizzy');
      expect(dizzy.attributes('aria-pressed')).toBe('false');
      await dizzy.trigger('click');
      expect(dizzy.attributes('aria-pressed')).toBe('true');
      await dizzy.trigger('click');
      expect(dizzy.attributes('aria-pressed')).toBe('false');
    });

    it('lets a pulse observation be set and cleared', async () => {
      const wrapper = mount(ResonanceAssessment);
      await showPhase(wrapper, 'SCORING');
      await openTrialDetails(wrapper, 0);
      for (const name of ['Small', 'Very smooth']) {
        const choice = buttonNamed(wrapper, name);
        await choice.trigger('click');
        expect(choice.attributes('aria-pressed')).toBe('true');
        await choice.trigger('click');
        expect(choice.attributes('aria-pressed')).toBe('false');
      }
    });

    it('shows the measured pulse response, or says why there is none', async () => {
      const wrapper = mount(ResonanceAssessment);
      stateOf(wrapper).trialAnalyses[0] = resonanceAnalysis();
      stateOf(wrapper).trialAnalyses[1] = resonanceAnalysis(false);
      await showPhase(wrapper, 'SCORING');

      await openTrialDetails(wrapper, 0);
      const response = trialCards(wrapper)[0].text();
      expect(response).toContain('12.0 BPM');
      expect(response).toContain('0.80');
      expect(response).toContain('80.0%');

      await openTrialDetails(wrapper, 1);
      expect(trialCards(wrapper)[1].text()).toContain(
        'Automatic breathing-response metrics were unavailable for this trial.'
      );
    });

    it('limits trial notes to the length an assessment can store', async () => {
      const wrapper = mount(ResonanceAssessment);
      await showPhase(wrapper, 'SCORING');
      await openTrialDetails(wrapper, 2);
      expect(wrapper.get('textarea').attributes('maxlength')).toBe(String(MAX_TRIAL_NOTES_LENGTH));
    });

    it('explains a trial without automatic data only when a sensor was used', async () => {
      const wrapper = mount(ResonanceAssessment);
      stateOf(wrapper).trialAnalyses[0] = resonanceAnalysis();
      await showPhase(wrapper, 'SCORING');
      const explained = () =>
        trialCards(wrapper).map((card) =>
          card.text().includes('did not produce enough clean beats')
        );
      expect(explained()).toEqual([false, true, true, true, true]);

      await showPhase(wrapper, 'INTRO');
      await chooseSensor(wrapper, 'none');
      await showPhase(wrapper, 'SCORING');
      expect(explained()).toEqual([false, false, false, false, false]);
    });

    it('names every rating group and note field', async () => {
      const wrapper = mount(ResonanceAssessment, { attachTo: document.body });
      await showPhase(wrapper, 'SCORING');
      for (const [index, card] of trialCards(wrapper).entries()) {
        await openTrialDetails(wrapper, index);
        const names = card
          .findAll('[role="group"]')
          .map((group) => wrapper.get(`[id="${group.attributes('aria-labelledby')}"]`).text());
        expect(names).toEqual([
          'Comfort',
          'Symptoms',
          'Pulse swing with each breath',
          'Shape of the pulse wave',
        ]);
        expect(card.get(`label[for="${card.get('textarea').attributes('id')}"]`).text()).toContain(
          'Notes'
        );
      }
    });

    it('calculates a result only after every trial has a comfort rating', async () => {
      const wrapper = mount(ResonanceAssessment);
      await showPhase(wrapper, 'SCORING');

      const calculate = buttonNamed(wrapper, 'See your result');
      expect(calculate.attributes('disabled')).toBeDefined();

      expect(wrapper.text()).toContain('Rate comfort for all 5 trials to continue');

      expect(trialCards(wrapper)).toHaveLength(5);
      for (const card of trialCards(wrapper)) {
        expect(calculate.attributes('disabled')).toBeDefined();
        await card
          .findAll('button')
          .find((button) => button.text() === '5')!
          .trigger('click');
      }
      expect(calculate.attributes('disabled')).toBeUndefined();
      expect(wrapper.text()).not.toContain('Rate comfort for all 5 trials to continue');
      const step = wrapper.get<HTMLElement>('.task-body').element;
      step.scrollTop = 900;
      await calculate.trigger('click');

      expect(phaseHeading(wrapper).text()).toBe('Suggested rate');
      expect(step.scrollTop).toBe(0);
      const rates = wrapper.get('[role="group"][aria-label="Practice rate"]').findAll('button');
      expect(rates).toHaveLength(5);
      await rates[0].trigger('click');
      expect(rates.map((rate) => rate.attributes('aria-pressed'))).toEqual([
        'true',
        'false',
        'false',
        'false',
        'false',
      ]);
      expect(wrapper.get('[data-testid="selected-rate"]').text()).toContain('6.5');
    });
  });

  it.each([
    ['cannot start', 'The camera is busy.'],
    ['finds no pulse', 'No heartbeat was detected.'],
    ['stops partway', 'The camera stopped. Another app may be using it.'],
  ])('goes on with a trial without its sensor when it %s', async (when, reason) => {
    if (when === 'cannot start')
      vi.mocked(ppgService.start).mockResolvedValueOnce({
        ok: false,
        reason: 'start-failed',
        message: reason,
      });
    const wrapper = mount(ResonanceAssessment);
    const state = stateOf(wrapper);
    await state.startTrial(1);
    await flushPromises();
    if (when === 'finds no pulse') {
      expect(wrapper.text()).toContain('Keep your fingertip over the rear camera');
      await advanceGuide(10_000);
    }
    if (when === 'stops partway') {
      const { onError } = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as PPGCallbacks;
      onError!(new Error(reason));
    }
    await wrapper.vm.$nextTick();

    // The finger can leave the camera, so the trial looks and pauses like one without a sensor.
    expect(wrapper.get('[role="status"]').text()).toBe(`${reason} ${TRIAL_GOES_ON}`);
    expect(wrapper.find('[data-testid="breathing-visualizer"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Keep your fingertip over the rear camera');
    expect(buttonNamed(wrapper, 'Pause')).toBeDefined();

    await advanceGuide((when === 'finds no pulse' ? 110 : 120) * 1_000 - 500);
    expect(state.phase).toBe('TRIAL_BREATHING');
    await advanceGuide(1_000);
    expect(state.phase).toBe('TRIAL_REST');
    expect(wrapper.text()).toContain('That trial did not produce enough clean beats');

    await advanceGuide(120_000);
    expect(state.phase).toBe('TRIAL_BREATHING');
    await flushPromises();
    expect(ppgService.start).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('Keep your fingertip over the rear camera');
    expect(wrapper.text()).not.toContain(TRIAL_GOES_ON);
  });

  it('says why a sensor trial has no pause, and pauses manual trials and rests', async () => {
    const wrapper = mount(ResonanceAssessment);
    const reason = 'This trial can’t pause while it records your pulse.';
    await showPhase(wrapper, 'WARMUP');
    expect(wrapper.text()).not.toContain(reason);
    expect(buttonNamed(wrapper, 'Pause')).toBeDefined();
    await showPhase(wrapper, 'TRIAL_BREATHING');

    expect(wrapper.text()).toContain('Keep your fingertip over the rear camera and stay still.');
    expect(wrapper.text()).toContain(reason);
    expect(buttonNamed(wrapper, 'Pause')).toBeUndefined();

    await showPhase(wrapper, 'INTRO');
    await chooseSensor(wrapper, 'none');
    await showPhase(wrapper, 'TRIAL_BREATHING');
    expect(wrapper.text()).not.toContain(reason);
    await buttonNamed(wrapper, 'Pause').trigger('click');
    expect(wrapper.text()).toContain('Resume');
    await buttonNamed(wrapper, 'Resume').trigger('click');

    await showPhase(wrapper, 'TRIAL_REST');
    expect(wrapper.text()).toContain('Rest quietly');
    expect(wrapper.text()).toContain('Next: trial 2 of 5, at 6 breaths/min');
    await buttonNamed(wrapper, 'Pause').trigger('click');
    expect(wrapper.text()).toContain('Resume');
  });

  it.each([
    { rate: 6, trialIndex: 1, phaseOffset: Math.PI / 3 },
    { rate: 5, trialIndex: 3, phaseOffset: Math.PI / 2 },
  ])(
    'paces the $rate breaths/min sensor trial until a finalized 120-second detected-beat window is available',
    async ({ rate, trialIndex, phaseOffset }) => {
      const wrapper = mount(ResonanceAssessment);
      const state = stateOf(wrapper);
      await state.startTrial(trialIndex);
      await flushPromises();

      const callbacks = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as {
        onIBI: (sample: IBISample) => void;
      };
      let beatTimestamp = 10_000;
      callbacks.onIBI({
        timestamp: beatTimestamp,
        interval: 1_000,
        quality: 0.9,
        provenance: { source: 'ppg', method: 'peak-detected' },
      });

      let elapsedSeconds = 0;
      let sawFinishingState = false;
      while (elapsedSeconds < 132 && state.phase === 'TRIAL_BREATHING') {
        elapsedSeconds += 1;
        await advanceGuide(1_000);
        if (state.phase !== 'TRIAL_BREATHING') break;
        const interval =
          1_000 + Math.sin(phaseOffset + 2 * Math.PI * (rate / 60) * (beatTimestamp / 1_000)) * 45;
        beatTimestamp += interval;
        callbacks.onIBI({
          timestamp: beatTimestamp,
          interval,
          quality: 0.9,
          provenance: { source: 'ppg', method: 'peak-detected' },
        });
        if (elapsedSeconds >= 120) {
          await wrapper.vm.$nextTick();
          const finishingState = wrapper.find('[data-testid="finishing-trial-data"]');
          sawFinishingState ||=
            finishingState.exists() &&
            finishingState.text().includes('Almost done. Keep breathing with the cues.');
        }
      }
      await flushPromises();

      expect(elapsedSeconds).toBe(131);
      expect(state.phase).toBe('TRIAL_REST');
      expect(ppgService.stop).toHaveBeenCalledOnce();
      const analysis = state.trialAnalyses[trialIndex];
      expect(analysis).not.toBeNull();
      expect(analysis!.raw.timestamps.at(-1)! - analysis!.raw.timestamps[0]).toBeGreaterThanOrEqual(
        120_000
      );
      expect(analysis!.resonance.available).toBe(true);
      expect(sawFinishingState).toBe(true);
    }
  );

  it('times the plotted beats from the first paced breath, so inhales are shaded where they happened', async () => {
    const wrapper = mount(ResonanceAssessment);
    const state = stateOf(wrapper);
    await advanceGuide(3_000);
    await state.startTrial(1);
    const pacingStartedAt = performance.now();
    const callbacks = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as {
      onIBI: (sample: IBISample) => void;
    };
    const { inhaleTime, exhaleTime } = ASSESSMENT_TRIALS[1];
    let beatAt = pacingStartedAt + 200;
    for (let second = 0; second < 140 && state.phase === 'TRIAL_BREATHING'; second++) {
      const breath = (2 * Math.PI * (beatAt - pacingStartedAt)) / 1_000 / (inhaleTime + exhaleTime);
      const interval = 1_000 + Math.sin(breath) * 45;
      beatAt += interval;
      callbacks.onIBI({
        timestamp: beatAt,
        interval,
        quality: 0.9,
        provenance: { source: 'ppg', method: 'peak-detected' },
      });
      await advanceGuide(1_000);
    }
    const analysis = state.trialAnalyses[1]!;
    await showPhase(wrapper, 'SCORING');
    await openTrialDetails(wrapper, 1);

    const chart = wrapper.getComponent(HrOscillation);
    expect(chart.props()).toMatchObject({ inhaleSeconds: inhaleTime, exhaleSeconds: exhaleTime });
    const firstBeat = chart.props('hrData')[0].time;
    expect(firstBeat).toBeGreaterThan(5);
    expect(firstBeat).toBeCloseTo((analysis.raw.timestamps[0] - pacingStartedAt) / 1_000, 3);
  });

  it('switches to manual ratings if the motion sensor fails in a combined trial', async () => {
    const wrapper = mount(ResonanceAssessment);
    await chooseSensor(wrapper, 'dual');
    vi.mocked(scgService.start).mockResolvedValueOnce({ ok: true });
    await stateOf(wrapper).startTrial(1);
    const [callbacks] = vi.mocked(scgService.setCallbacks).mock.calls.at(-1)!;
    callbacks.onError?.(new Error('Motion stopped.'));
    await flushPromises();
    expect(wrapper.text()).toContain('Motion stopped.');
    expect(wrapper.text()).toContain(TRIAL_GOES_ON);
    expect(scgService.stop).toHaveBeenCalledOnce();
    expect(ppgService.stop).toHaveBeenCalledOnce();
  });

  it('waits for acquisition before counting the two minutes of a sensor trial', async () => {
    const wrapper = mount(ResonanceAssessment);
    const state = stateOf(wrapper);
    await state.startTrial(1);
    const { onIBI } = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as PPGCallbacks;
    await advanceGuide(5_000);
    expect(wrapper.text()).toContain('Waiting for a pulse');
    for (let t = 5_000; t < 137_000 && state.phase === 'TRIAL_BREATHING'; t += 800) {
      onIBI!({
        timestamp: t,
        interval: 800,
        quality: 1,
        provenance: { source: 'ppg', method: 'peak-detected' },
      });
      await advanceGuide(800);
    }
    expect(state.phase).toBe('TRIAL_REST');
    expect(
      state.trialAnalyses[1]!.raw.timestamps.at(-1)! - state.trialAnalyses[1]!.raw.timestamps[0]
    ).toBeGreaterThanOrEqual(120_000);
  });

  it('stops a sensor trial at the derived hard cap when detected timestamps cannot fill the clean window', async () => {
    const wrapper = mount(ResonanceAssessment);
    const state = stateOf(wrapper);
    await state.startTrial(1);
    await flushPromises();
    const callbacks = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as {
      onIBI: (sample: IBISample) => void;
    };
    let timestamp = 10_000;
    callbacks.onIBI({
      timestamp,
      interval: 1_000,
      quality: 0.9,
      provenance: { source: 'ppg', method: 'peak-detected' },
    });

    await wrapper.vm.$nextTick();
    expect(timeLeft(wrapper).text()).toBe('2:00 left');
    let elapsedSeconds = 0;
    while (elapsedSeconds < 140 && state.phase === 'TRIAL_BREATHING') {
      elapsedSeconds += 1;
      await advanceGuide(1_000);
      if (state.phase !== 'TRIAL_BREATHING') break;
      // The sample clock has advanced by only 5.9 seconds at 60 s and 12.4 seconds at 125 s.
      if (elapsedSeconds === 60) expect(timeLeft(wrapper).text()).toBe('2:00 left');
      if (elapsedSeconds === 125) expect(timeLeft(wrapper).text()).toBe('1:56 left');
      timestamp += 100;
      callbacks.onIBI({
        timestamp,
        interval: 1_000,
        quality: 0.9,
        provenance: { source: 'ppg', method: 'peak-detected' },
      });
    }
    await flushPromises();

    expect(elapsedSeconds).toBe(134);
    expect(ppgService.stop).toHaveBeenCalledOnce();
    expect(state.trialAnalyses[1]).toBeNull();
    // Say so during the rest, while the sensor can still be repositioned.
    expect(state.phase).toBe('TRIAL_REST');
    expect(wrapper.get('[role="status"]').text()).toContain('did not produce enough clean');
  });

  it('advances a manual assessment through warmup, trial, rest, and the next trial', async () => {
    const wrapper = mount(ResonanceAssessment);
    await chooseSensor(wrapper, 'none');
    await wrapper.get('[data-testid="start-btn"]').trigger('click');
    await flushPromises();

    expect(phaseHeading(wrapper).text()).toBe('Warm-up');
    expect(requestSensorPermissions).not.toHaveBeenCalled();

    await advanceGuide(130_000);
    expect(wrapper.text()).toContain('Trial 1 of 5');
    expect(wrapper.find('[data-testid="breathing-visualizer"]').exists()).toBe(true);

    await advanceGuide(140_000);
    expect(wrapper.text()).toContain('Rest quietly');

    await advanceGuide(121_000);
    expect(wrapper.text()).toContain('Trial 2 of 5');
  });

  describe('Result phase', () => {
    function addEarlierRoutine(name = 'My Resonance Frequency — 5 breaths/min') {
      const routine = useStorage().createConfig({ ...DEFAULT_BREATHING_CONFIG, name });
      getAssessments.mockResolvedValue([
        {
          selectedRate: 5,
          createdPresetId: routine.id,
          generatedPresetRevision: Number(routine.updatedAt),
        },
      ]);
      return routine;
    }

    async function rateTrialsAndShowResult() {
      const wrapper = mount(ResonanceAssessment);
      await showPhase(wrapper, 'SCORING');
      for (const trial of trialCards(wrapper)) {
        await trial.get('[data-testid="comfort-rating"] button').trigger('click');
      }
      await buttonNamed(wrapper, 'See your result').trigger('click');
      return { wrapper, save: buttonNamed(wrapper, 'Save as routine') };
    }

    it.each(['create', 'update'])(
      'links the assessment to a routine after a successful %s',
      async (operation) => {
        const storage = useStorage();
        const prior = operation === 'update' ? addEarlierRoutine() : undefined;
        const { wrapper, save } = await rateTrialsAndShowResult();
        await save.trigger('click');
        await flushPromises();

        const [preset] = storage.getAllConfigs();
        expect(storage.getAllConfigs()).toHaveLength(1);
        expect(preset.id).toBeDefined();
        if (prior) expect(preset.id).toBe(prior.id);
        expect(preset.name).toBe('My Resonance Frequency — 4.5 breaths/min');
        // On reaching the result, and with the link to its routine: always the same assessment.
        expect(saveAssessment).toHaveBeenCalledTimes(2);
        const [assessment] = saveAssessment.mock.calls[0];
        expect(saveAssessment).toHaveBeenLastCalledWith({
          ...assessment,
          createdPresetId: preset.id,
          generatedPresetRevision: Number(preset.updatedAt),
        });
        expect(wrapper.emitted('complete')).toEqual([[preset]]);
      }
    );

    it.each(['create', 'update'])(
      'shows an inline error when the routine %s fails and links on retry',
      async (operation) => {
        const storage = useStorage();
        if (operation === 'update') addEarlierRoutine();
        vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
          throw new Error('Storage full');
        });
        const { wrapper, save } = await rateTrialsAndShowResult();

        await save.trigger('click');
        await flushPromises();

        expect(wrapper.get('[role="alert"]').text()).toContain(
          'the practice routine could not be saved'
        );
        expect(wrapper.emitted('complete')).toBeUndefined();
        expect(storage.getAllConfigs()).toHaveLength(operation === 'create' ? 0 : 1);

        await save.trigger('click');
        await flushPromises();
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        expect(saveAssessment).toHaveBeenLastCalledWith(
          expect.objectContaining({
            id: saveAssessment.mock.calls[0][0].id,
            createdPresetId: storage.getAllConfigs()[0].id,
          })
        );
      }
    );

    it('creates a separate routine when a newer revision arrives before the storage event', async () => {
      const prior = addEarlierRoutine();
      const { save, wrapper } = await rateTrialsAndShowResult();
      localStorage.setItem(
        CONFIGS_STORAGE_KEY,
        JSON.stringify([{ ...prior, inhaleTime: 7, updatedAt: new Date(Date.now() + 1000) }])
      );
      await save.trigger('click');
      await flushPromises();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(useStorage().getConfig(prior.id!)?.inhaleTime).toBe(7);
      expect(useStorage().getAllConfigs()).toHaveLength(2);
    });

    it('updates a legacy routine only when every generated setting still matches', async () => {
      const prior = useStorage().createConfig({
        ...DEFAULT_BREATHING_CONFIG,
        name: 'My Resonance Frequency — 5 breaths/min',
        inhaleTime: 4.8,
        exhaleTime: 7.2,
        repetitions: 50,
        soundEnabled: false,
      });
      getAssessments.mockResolvedValue([{ selectedRate: 5, createdPresetId: prior.id }]);
      const { save } = await rateTrialsAndShowResult();
      await save.trigger('click');
      await flushPromises();
      expect(useStorage().getAllConfigs()).toHaveLength(1);
      expect(useStorage().getConfig(prior.id!)?.name).toBe(
        'My Resonance Frequency — 4.5 breaths/min'
      );
    });

    it.each([true, false])(
      'keeps a customized routine with its original name (revision present: %s)',
      async (withRevision) => {
        const prior = addEarlierRoutine();
        if (!withRevision)
          getAssessments.mockResolvedValue([{ selectedRate: 5, createdPresetId: prior.id }]);
        vi.advanceTimersByTime(1_000);
        const changed = useStorage().updateConfig(prior.id!, {
          soundTheme: 'water',
          inhaleTime: 7,
        });
        const { save } = await rateTrialsAndShowResult();
        await save.trigger('click');
        await flushPromises();
        expect(useStorage().getConfig(prior.id!)).toEqual(changed);
        expect(useStorage().getAllConfigs()).toHaveLength(2);
      }
    );

    it.each([
      ['was renamed', 'Evening breathing', true],
      ['only has a similar name', 'My Resonance Frequency — evening', false],
    ])('leaves a routine that %s alone', async (_reason, name, isLinked) => {
      const own = addEarlierRoutine(name);
      if (!isLinked) getAssessments.mockResolvedValue([]);
      const { save } = await rateTrialsAndShowResult();
      await save.trigger('click');
      await flushPromises();
      expect(useStorage().getAllConfigs()).toHaveLength(2);
      expect(useStorage().getConfig(own.id!)).toEqual(own);
    });

    it('keeps the result, with the rate that was picked, when leaving without a routine', async () => {
      const { wrapper } = await rateTrialsAndShowResult();
      const rates = wrapper.findAll('[aria-label="Practice rate"] button');
      expect(rates.map((rate) => rate.text().replace(/\s+/g, ' '))).toEqual([
        '6.5 breaths/minComfort 1 of 5',
        '6 breaths/minComfort 1 of 5',
        '5.5 breaths/minComfort 1 of 5',
        '5 breaths/minComfort 1 of 5',
        '4.5 breaths/minComfort 1 of 5Best match',
      ]);
      expect(phaseHeading(wrapper).text()).toBe('Suggested rate');
      await rates[1].trigger('click');
      expect(phaseHeading(wrapper).text()).toBe('Your chosen rate');
      await buttonNamed(wrapper, 'Done').trigger('click');
      await flushPromises();
      expect(saveAssessment).toHaveBeenLastCalledWith({
        ...saveAssessment.mock.calls[0][0],
        selectedRate: 6,
      });
      expect(wrapper.emitted('complete')).toEqual([[]]);
      expect(wrapper.emitted('cancel')).toBeUndefined();
      expect(useStorage().getAllConfigs()).toEqual([]);
    });

    it('retries linking a saved routine without creating a second assessment or routine', async () => {
      saveAssessment
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('IndexedDB unavailable'));
      const { wrapper, save } = await rateTrialsAndShowResult();

      await save.trigger('click');
      await flushPromises();

      const storage = useStorage();
      const [preset] = storage.getAllConfigs();
      expect(wrapper.get('[role="alert"]').text()).toContain(
        'could not be linked to the assessment'
      );
      expect(wrapper.emitted('complete')).toBeUndefined();

      await save.trigger('click');
      await flushPromises();

      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(storage.getAllConfigs()).toHaveLength(1);
      expect(new Set(saveAssessment.mock.calls.map(([{ id }]) => id)).size).toBe(1);
      expect(saveAssessment).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: saveAssessment.mock.calls[0][0].id,
          createdPresetId: preset.id,
        })
      );
    });

    it('leaves the routine it just saved alone once another window has changed it', async () => {
      saveAssessment
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('IndexedDB unavailable'));
      const { wrapper, save } = await rateTrialsAndShowResult();
      await save.trigger('click');
      await flushPromises();

      const [routine] = JSON.parse(localStorage.getItem(CONFIGS_STORAGE_KEY)!);
      const changed = {
        ...routine,
        name: 'Evening breathing',
        inhaleTime: 9,
        updatedAt: new Date(Date.now() + 60_000).toISOString(),
      };
      localStorage.setItem(CONFIGS_STORAGE_KEY, JSON.stringify([changed]));
      window.dispatchEvent(new StorageEvent('storage', { key: CONFIGS_STORAGE_KEY }));

      await save.trigger('click');
      await flushPromises();
      const routines = useStorage().getAllConfigs();
      expect(routines).toHaveLength(2);
      expect(routines.find(({ id }) => id === routine.id)).toMatchObject({
        name: 'Evening breathing',
        inhaleTime: 9,
      });
      const made = routines.find(({ id }) => id !== routine.id)!;
      expect(made.name).toBe('My Resonance Frequency — 4.5 breaths/min');
      expect(wrapper.emitted('complete')).toEqual([[made]]);
    });

    it('says when the result could not be saved on arrival, and saves it on another try', async () => {
      saveAssessment.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
      const { wrapper } = await rateTrialsAndShowResult();
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toContain('assessment could not be saved');
      const leave = wrapper.get('[data-testid="cancel-btn"]');
      expect(leave.text()).toBe('Close without saving');
      expect(buttonNamed(wrapper, 'Save as routine')).toBeUndefined();

      await buttonNamed(wrapper, 'Try again').trigger('click');
      await flushPromises();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(buttonNamed(wrapper, 'Save as routine')).toBeDefined();
      expect(leave.text()).toBe('Done');
      await leave.trigger('click');
      expect(saveAssessment).toHaveBeenCalledTimes(2);
      expect(wrapper.emitted('complete')).toEqual([[]]);
    });

    it('persists a reverted result before allowing dismissal during an outstanding write', async () => {
      const { wrapper } = await rateTrialsAndShowResult();
      await flushPromises();
      const loaded = saveAssessment.mock.calls[0][0];
      expect(loaded.selectedRate).toBe(4.5);
      await buttonNamed(wrapper, 'Edit ratings').trigger('click');
      const ratings = () => trialCards(wrapper)[1].findAll('[data-testid="comfort-rating"] button');
      await ratings()[4].trigger('click');
      let finish!: () => void;
      saveAssessment.mockReturnValueOnce(
        new Promise<void>((done) => {
          finish = done;
        })
      );
      await buttonNamed(wrapper, 'See your result').trigger('click');
      expect(saveAssessment.mock.calls[1][0].selectedRate).toBe(6);
      await buttonNamed(wrapper, 'Edit ratings').trigger('click');
      await ratings()[0].trigger('click');
      await buttonNamed(wrapper, 'See your result').trigger('click');
      await wrapper.get('[data-testid="cancel-btn"]').trigger('click');
      expect(wrapper.emitted('complete')).toBeUndefined();
      finish();
      await flushPromises();
      expect(saveAssessment.mock.calls.map(([r]) => r.selectedRate)).toEqual([4.5, 6, 4.5]);
      expect(saveAssessment.mock.calls[2][0]).toMatchObject({
        id: loaded.id,
        completedAt: loaded.completedAt,
      });
      expect(wrapper.emitted('complete')).toEqual([[]]);
    });

    it('asks before dropping a new choice that could not be saved, and keeps the saved result', async () => {
      const { wrapper } = await rateTrialsAndShowResult();
      await flushPromises();
      const pick = (index: number) =>
        wrapper.findAll('[aria-label="Practice rate"] button')[index].trigger('click');
      const leave = wrapper.get('[data-testid="cancel-btn"]');
      saveAssessment.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
      await pick(1);
      await leave.trigger('click');
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toContain('assessment could not be saved');

      await leave.trigger('click');
      expect(wrapper.get('[data-testid="cancel-assessment-dialog"]').text()).toContain(
        'Your latest changes will be lost. The result saved earlier stays.'
      );
      await buttonNamed(wrapper, 'Keep going').trigger('click');

      // Going back to the saved rate leaves nothing to lose, or to report.
      await pick(4);
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      await pick(1);
      await leave.trigger('click');
      await flushPromises();
      expect(saveAssessment).toHaveBeenLastCalledWith(expect.objectContaining({ selectedRate: 6 }));
      expect(wrapper.emitted('complete')).toEqual([[]]);
    });

    it('leaves the ratings at once unless they changed since the result was saved', async () => {
      const { wrapper } = await rateTrialsAndShowResult();
      await flushPromises();
      await buttonNamed(wrapper, 'Edit ratings').trigger('click');
      const comfort = trialCards(wrapper)[0].findAll('[data-testid="comfort-rating"] button');
      await comfort[3].trigger('click');
      await wrapper.get('[data-testid="cancel-btn"]').trigger('click');
      expect(wrapper.get('[data-testid="cancel-assessment-dialog"]').text()).toContain(
        'The result saved earlier stays.'
      );
      await buttonNamed(wrapper, 'Keep going').trigger('click');

      await comfort[0].trigger('click');
      await wrapper.get('[data-testid="cancel-btn"]').trigger('click');
      expect(wrapper.find('[data-testid="cancel-assessment-dialog"]').exists()).toBe(false);
      expect(wrapper.emitted('complete')).toEqual([[]]);
      expect(saveAssessment).toHaveBeenCalledOnce();
    });

    it('can return to the ratings or leave when the result cannot be saved', async () => {
      let rejectAssessment!: (error: Error) => void;
      saveAssessment.mockRejectedValueOnce(new Error('IndexedDB unavailable')).mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          rejectAssessment = reject;
        })
      );
      const { wrapper } = await rateTrialsAndShowResult();
      await flushPromises();
      const leave = wrapper.get('[data-testid="cancel-btn"]');
      await buttonNamed(wrapper, 'Try again').trigger('click');
      expect(leave.attributes('disabled')).toBeDefined();
      rejectAssessment(new Error('IndexedDB unavailable'));
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toContain('assessment could not be saved');
      expect(leave.text()).toBe('Close without saving');

      await buttonNamed(wrapper, 'Edit ratings').trigger('click');
      expect(wrapper.text()).toContain('Rate your trials');

      await wrapper.get('[data-testid="cancel-btn"]').trigger('click');
      expect(wrapper.get('[data-testid="cancel-assessment-dialog"]').text()).toContain(
        'Your progress so far will be lost.'
      );
      await buttonNamed(wrapper, 'End assessment').trigger('click');
      expect(wrapper.emitted('cancel')).toHaveLength(1);
    });

    it('leaves without asking when only the routine failed, because the assessment is saved', async () => {
      const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new Error('Storage full');
      });
      try {
        const { wrapper, save } = await rateTrialsAndShowResult();
        await save.trigger('click');
        await flushPromises();
        expect(wrapper.get('[role="alert"]').text()).toContain('Your assessment was saved');

        await buttonNamed(wrapper, 'Done').trigger('click');
        expect(wrapper.find('[data-testid="cancel-assessment-dialog"]').exists()).toBe(false);
        expect(wrapper.emitted('complete')).toEqual([[]]);
      } finally {
        setItemSpy.mockRestore();
      }
    });

    it('does not create a routine when authoritative assessment persistence fails', async () => {
      localStorage.removeItem(CONFIGS_STORAGE_KEY);
      let rejectAssessment!: (error: Error) => void;
      saveAssessment.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          rejectAssessment = reject;
        })
      );
      const { wrapper, save } = await rateTrialsAndShowResult();
      await flushPromises();
      saveAssessment.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
      await save.trigger('click');
      expect(localStorage.getItem(CONFIGS_STORAGE_KEY)).toBeNull();
      expect(wrapper.emitted('complete')).toBeUndefined();

      rejectAssessment(new Error('IndexedDB unavailable'));
      await flushPromises();
      expect(wrapper.text()).toContain('could not be saved');
      expect(localStorage.getItem(CONFIGS_STORAGE_KEY)).toBeNull();
    });

    it('serializes rate changes and routine saves against the initial background result save', async () => {
      let resolveInitial!: () => void;
      saveAssessment
        .mockReturnValueOnce(new Promise<void>((resolve) => (resolveInitial = resolve)))
        .mockResolvedValue(undefined);
      const { wrapper, save } = await rateTrialsAndShowResult();
      expect(saveAssessment).toHaveBeenCalledTimes(1);

      // Change the chosen rate and immediately click Save as routine while write #1 is in flight.
      const rateButtons = wrapper.findAll('[aria-label="Practice rate"] button');
      await rateButtons[1].trigger('click');
      const saveClick = save.trigger('click');
      await Promise.resolve();
      // Must wait for the initial save instead of overlapping IndexedDB transactions.
      expect(saveAssessment).toHaveBeenCalledTimes(1);

      resolveInitial();
      await saveClick;
      await flushPromises();

      const writes = saveAssessment.mock.calls.map(([record]) => record);
      expect(writes.map((record) => record.selectedRate)).toEqual([4.5, 6, 6]);
      expect(writes[2]).toMatchObject({ createdPresetId: expect.any(String) });
      expect(new Set(writes.map((record) => record.id)).size).toBe(1);
      expect(useStorage().getConfig(writes[2].createdPresetId)?.name).toContain('6 breaths/min');
      expect(wrapper.emitted('complete')).toHaveLength(1);
    });
  });

  it('resets trial progress and reveals the interruption notice on INTRO after backgrounding', async () => {
    const scrollIntoView = vi
      .spyOn(Element.prototype, 'scrollIntoView')
      .mockImplementation(() => {});
    const wrapper = mount(ResonanceAssessment, { attachTo: document.body });
    const state = stateOf(wrapper);
    await state.startTrial(2);
    await flushPromises();

    await lastLifecycleOptions?.onInactive();
    await flushPromises();
    await wrapper.vm.$nextTick();

    expect(state.phase).toBe('INTRO');
    expect(scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(phaseHeading(wrapper).element);

    // Restarting must begin warm-up with zero completed trial bars.
    await lastLifecycleOptions?.onActive();
    await wrapper.get('[data-testid="start-btn"]').trigger('click');
    await flushPromises();
    expect(state.phase).toBe('WARMUP');
    expect(wrapper.findAll('ol li.bg-sage')).toHaveLength(0);
    wrapper.unmount();
  });

  it('shows Waiting for a pulse during sensor startup and chest guidance when dual degrades to SCG', async () => {
    let resolvePpg!: (outcome: { ok: false; reason: 'unavailable'; message: string }) => void;
    vi.mocked(ppgService.start).mockReturnValueOnce(
      new Promise((resolve) => (resolvePpg = resolve))
    );
    vi.mocked(scgService.start).mockResolvedValueOnce({ ok: true });
    const wrapper = mount(ResonanceAssessment);
    await chooseSensor(wrapper, 'dual');
    const trialPromise = stateOf(wrapper).startTrial(0);
    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain('Waiting for a pulse');
    expect(wrapper.text()).not.toContain('Letting the signal settle');

    resolvePpg({ ok: false, reason: 'unavailable', message: 'No camera' });
    await trialPromise;
    await flushPromises();

    expect(wrapper.text()).toContain('Keep the phone flat on your chest');
  });
}, 30_000);
