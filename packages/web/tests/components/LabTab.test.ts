import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils';
import { Capacitor } from '@capacitor/core';
import ResonanceAssessment from '@/components/ResonanceAssessment.vue';
import { LAST_CONFIG_STORAGE_KEY } from '@/constants/storageKeys';
import { goBackInModal } from '@/composables/useModalIsolation';
import { resetStorageForTesting, useStorage } from '@/composables/useStorage';
import LabTab from '@/components/LabTab.vue';
import HrTachogram from '@/components/hrv/HrTachogram.vue';
import HrvTrends from '@/components/HrvTrends.vue';
import LabInsights from '@/components/LabInsights.vue';
import { listCameras, ppgService } from '@/services/ppgService';
import { scgService } from '@/services/scgService';
import { sensorFusionService } from '@/services/sensorFusion';
import { requestSensorPermissions } from '@/services/permissionService';
import type { HrvMeasurement } from '@/composables/useHrvStorage';
import type {
  HeartRateEstimate,
  HRVAnalysis,
  IBISample,
  MeasurementEligibility,
  PoincareUnavailableReason,
} from '@breath-in-flow/shared';

afterEach(() => vi.useRealTimers());
enableAutoUnmount(afterEach);

const hrvStorageMock = vi.hoisted(() => ({
  initialize: vi.fn(),
  saveMeasurement: vi.fn(),
  updateMeasurementNotes: vi.fn(),
  getMeasurements: vi.fn(),
  getMeasurementById: vi.fn(),
  deleteMeasurement: vi.fn(),
  getLatestAssessment: vi.fn(),
}));

let lastLifecycleOptions:
  { onInactive: () => void | Promise<void>; onActive: () => void | Promise<void> } | undefined;

vi.mock('@/composables/useAppLifecycle', () => ({
  useAppLifecycle: (options: {
    onInactive: () => void | Promise<void>;
    onActive: () => void | Promise<void>;
  }) => {
    lastLifecycleOptions = options;
  },
}));

vi.mock('@/services/ppgService', () => ({
  ppgService: {
    start: vi.fn().mockResolvedValue({ ok: true }),
    stop: vi.fn(),
  },
  listCameras: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/services/scgService', () => ({
  scgService: {
    start: vi.fn().mockResolvedValue({ ok: true }),
    stop: vi.fn(),
    setCallbacks: vi.fn(),
  },
}));

vi.mock('@/services/permissionService', () => ({
  requestSensorPermissions: vi.fn().mockResolvedValue({
    camera: 'granted',
    motion: 'granted',
  }),
  getPermissionDeniedMessage: vi.fn().mockReturnValue(null),
}));

vi.mock('@/composables/useHrvStorage', () => ({
  useHrvStorage: () => hrvStorageMock,
}));

function analysisWithPoincareUnavailable(reason: PoincareUnavailableReason): HRVAnalysis {
  return {
    timeDomain: {
      meanRR: 1_000,
      sdnn: 20,
      rmssd: 18,
      pnn50: 10,
      meanHR: 60,
      minHR: 58,
      maxHR: 62,
      hrRange: 4,
    },
    frequencyDomain: { available: false, reason: 'protocol-not-supported' },
    poincare: { available: false, reason },
    resonance: { available: false, reason: 'protocol-not-supported' },
    quality: {
      totalSamples: 60,
      artifactsDetected: 0,
      artifactPercentage: 0,
      meanSignalQuality: 0.9,
    },
    raw: {
      rrIntervals: [1_000, 1_010, 990],
      timestamps: [0, 1_000, 2_010],
      instantaneousHR: [60, 59.4, 60.6],
    },
  };
}

// Drawn on canvases, or covered by their own suites.
const chartStubs = {
  HrTachogram: true,
  SignalQualityIndicator: true,
  HrvMetricsDashboard: true,
  ResonanceAssessment: true,
};

function bodyButton(label: string, root: ParentNode = document.body) {
  const button = Array.from(root.querySelectorAll('button')).find(
    (element) => element.textContent?.trim() === label
  );
  if (!button) throw new Error(`Missing button ${label}`);
  return button;
}

function clickBodyButton(label: string, root?: ParentNode) {
  bodyButton(label, root).click();
}

function mountLab() {
  return mount(LabTab, { attachTo: document.body, global: { stubs: chartStubs } });
}

function feedCameraBeats(through: number, from = 2) {
  const { callbacks } = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as {
    callbacks: { onIBI: (sample: IBISample) => void };
  };
  if (from === 2) vi.advanceTimersByTime(1_000);
  for (let second = from; second <= through; second++) {
    vi.advanceTimersByTime(999);
    callbacks.onIBI({
      timestamp: second * 1_000 - 1,
      interval: 1_000 + Math.sin(second / 3) * 20,
      quality: 0.9,
      provenance: { source: 'ppg', method: 'peak-detected' },
    });
    vi.advanceTimersByTime(1);
  }
}

describe('LabTab.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lastLifecycleOptions = undefined;
    hrvStorageMock.saveMeasurement.mockResolvedValue(undefined);
    hrvStorageMock.updateMeasurementNotes.mockResolvedValue(true);
    hrvStorageMock.initialize.mockResolvedValue(undefined);
    hrvStorageMock.getMeasurements.mockResolvedValue([]);
    hrvStorageMock.getLatestAssessment.mockResolvedValue(null);
  });

  it('explains that pulse estimates are for general wellness and personal trends', () => {
    const wrapper = shallowMount(LabTab);
    const footnote = wrapper.get('p.text-muted:last-child');
    expect(footnote.text()).toBe(
      'Pulse estimates are for general wellness and personal trend tracking, not for medical diagnosis.'
    );
  });

  it('awaits storage initialization before exposing a migrated legacy assessment', async () => {
    const migratedAssessment = {
      id: crypto.randomUUID(),
      trials: [],
      selectedRate: 5.5,
      completedAt: new Date('2026-07-20T00:00:00.000Z'),
      config: {
        warmupDurationSeconds: 120,
        warmupRate: 6,
        restDurationSeconds: 120,
      },
    };
    let initialized!: () => void;
    hrvStorageMock.initialize.mockImplementationOnce(async () => {
      await new Promise<void>((done) => {
        initialized = done;
      });
      hrvStorageMock.getLatestAssessment.mockResolvedValue(migratedAssessment);
    });

    const wrapper = shallowMount(LabTab);
    await flushPromises();

    expect(hrvStorageMock.initialize).toHaveBeenCalledOnce();
    expect(hrvStorageMock.getMeasurements).not.toHaveBeenCalled();
    expect(hrvStorageMock.getLatestAssessment).not.toHaveBeenCalled();
    initialized();
    await flushPromises();
    expect(hrvStorageMock.getMeasurements).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain('5.5 breaths/min');
  });

  it('lists every reading with how long it takes', () => {
    const wrapper = shallowMount(LabTab);
    const readings = wrapper.findAll('[data-testid^="protocol-"].choice-row');
    expect(readings.map((reading) => reading.get('b').text())).toEqual([
      'Quick Check',
      'Morning Readiness',
      'Full Analysis',
      'Freeform',
    ]);
    expect(readings.map((reading) => reading.get('span + span').text())).toEqual([
      '2 min',
      '3 min',
      '5 min',
      '1 min or more',
    ]);
  });

  it('presents every supported sensor without Beta treatment', () => {
    const wrapper = shallowMount(LabTab);
    const cameraButton = wrapper.find('[data-testid="sensor-camera"]');

    expect(cameraButton.text()).toContain('Camera');
    expect(cameraButton.attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[data-testid="sensor-description"]').text()).toContain('Recommended');
    expect(wrapper.find('[data-testid="sensor-accelerometer"]').text()).toContain('Chest');
    expect(wrapper.find('[data-testid="sensor-dual"]').text()).toContain('Both');
    expect(wrapper.text()).not.toMatch(/\bBeta\b/i);
  });

  it('takes a reading with the camera alone on a computer, and asks for bright light instead of a flash', async () => {
    const touchPoints = vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(0);
    const wrapper = mount(LabTab, { global: { stubs: chartStubs } });
    expect(wrapper.find('[data-testid="sensor-selection"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="sensor-description"]').text()).toContain(
      'Readings are steadiest on a phone'
    );

    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();
    const preparation = document.body.querySelector('[data-testid="prep-dialog"]')!.textContent;
    expect(preparation).toContain('Sit beside a bright window or lamp.');
    expect(preparation).not.toMatch(/flash|rear|chest/i);
    clickBodyButton('Start');
    await flushPromises();
    expect(ppgService.start).toHaveBeenCalledWith(expect.objectContaining({ torchEnabled: false }));

    clickBodyButton('Stop measurement');
    await flushPromises();
    expect(wrapper.text()).toContain('Try again');
    expect(wrapper.text()).not.toContain('Change sensor');
    touchPoints.mockRestore();
  });

  it.each([
    ['a tablet with a trackpad', { maxTouchPoints: 0 }, true, 3],
    ['a computer with a touchscreen', { userAgent: 'Electron/45.2.1' }, false, 0],
  ])('offers what %s can do in the installed app', (_device, facts, isNative, sensors) => {
    const platform = [
      vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(isNative),
      ...Object.entries(facts).map(([fact, value]) =>
        vi.spyOn(navigator, fact as 'userAgent', 'get').mockReturnValue(value as string)
      ),
    ];
    const wrapper = shallowMount(LabTab);
    expect(wrapper.findAll('[data-testid="sensor-selection"] button')).toHaveLength(sensors);
    platform.forEach((spy) => spy.mockRestore());
  });

  it('labels and isolates the preparation dialog, then restores focus on safe Escape', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    const trigger = wrapper.get<HTMLElement>('[data-testid="protocol-quick-check"]');
    trigger.element.focus();

    await trigger.trigger('click');
    await flushPromises();

    const dialog = document.body.querySelector<HTMLElement>('[data-testid="prep-dialog"]');
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('pulse-prep-dialog-title');
    expect(dialog?.contains(document.activeElement)).toBe(true);
    const background = Array.from(document.body.children).find(
      (element) => element === wrapper.element || element.contains(wrapper.element)
    ) as HTMLElement;
    expect(background.getAttribute('inert')).toBe('');
    expect(background.getAttribute('aria-hidden')).toBe('true');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wrapper.vm.$nextTick();

    expect(document.body.querySelector('[data-testid="prep-dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger.element);
    expect(background.hasAttribute('inert')).toBe(false);
  });

  it('hands isolation from preparation to the capture and releases the page when it ends', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    const background = Array.from(document.body.children).find(
      (element) => element === wrapper.element || element.contains(wrapper.element)
    ) as HTMLElement;
    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    const dialog = document.body.querySelector<HTMLElement>('[data-testid="measurement-dialog"]')!;
    expect(background.hasAttribute('inert')).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);

    Array.from(dialog.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Stop measurement')!
      .click();
    await flushPromises();

    // The recovery actions are on the page, so it must be usable again.
    expect(wrapper.text()).toContain('Change sensor');
    expect(background.hasAttribute('inert')).toBe(false);
    expect(background.hasAttribute('aria-hidden')).toBe(false);
  });

  it('points to the visible actions on system Back instead of ending a capture or losing a result', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    const dialog = () => document.body.querySelector('[data-testid="measurement-dialog"]');
    expect(goBackInModal()).toBe(true);
    await flushPromises();
    expect(ppgService.stop).not.toHaveBeenCalled();
    expect(dialog()!.querySelector('[data-testid="leave-hint"]')?.textContent).toContain(
      'Stop measurement'
    );

    const vm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      showResults: boolean;
      currentAnalysis: HRVAnalysis;
    };
    vm.currentAnalysis = analysisWithPoincareUnavailable('protocol-not-supported');
    vm.showResults = true;
    vm.isMeasuring = false;
    await flushPromises();
    expect(dialog()!.querySelector('[data-testid="leave-hint"]')).toBeNull();

    expect(goBackInModal()).toBe(true);
    await flushPromises();
    expect(vm.showResults).toBe(true);
    expect(dialog()!.querySelector('[data-testid="leave-hint"]')?.textContent).toMatch(
      /save or discard/i
    );
  });

  it('confirms before system Back leaves a started assessment, then returns to the Lab', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    const open = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Estimate my breathing response'))!;
    const dialog = () => document.body.querySelector('[data-testid="assessment-dialog"]');
    const confirmation = () =>
      document.body.querySelector('[data-testid="cancel-assessment-dialog"]');
    const back = async () => {
      expect(goBackInModal()).toBe(true);
      await flushPromises();
    };

    open.element.focus();
    await open.trigger('click');
    await flushPromises();
    await back();
    expect(dialog()).toBeNull();

    await open.trigger('click');
    await flushPromises();
    const assessment = wrapper.getComponent(ResonanceAssessment);
    (assessment.vm as unknown as { phase: string }).phase = 'SCORING';
    await flushPromises();
    await back();
    expect(confirmation()).not.toBeNull();
    await back();
    expect(confirmation()).toBeNull();
    expect(dialog()).not.toBeNull();

    await back();
    hrvStorageMock.getLatestAssessment.mockClear();
    clickBodyButton('End assessment');
    await flushPromises();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(open.element);
    expect(open.element.closest('[inert]')).toBeNull();
    // The assessment may have been saved before its preset failed.
    expect(hrvStorageMock.getLatestAssessment).toHaveBeenCalledOnce();
  });

  it('returns quietly to the Lab when the person cancels while the sensor is starting', async () => {
    let resolveStart!: (result: { ok: true }) => void;
    vi.mocked(ppgService.start).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveStart = resolve;
      })
    );
    const wrapper = mount(LabTab, { attachTo: document.body });
    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();
    clickBodyButton('Cancel');
    resolveStart({ ok: true });
    await flushPromises();

    expect(document.body.querySelector('[data-testid="prep-dialog"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="measurement-dialog"]')).toBeNull();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('start cancelled');
    expect(ppgService.stop).toHaveBeenCalled();
  });

  it('keeps an active capture open on Escape and exposes a visible Stop action', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wrapper.vm.$nextTick();

    const dialog = document.body.querySelector<HTMLElement>('[data-testid="measurement-dialog"]');
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('pulse-measurement-dialog-title');
    expect(dialog?.textContent).toContain('Stop measurement');
    expect((wrapper.vm as unknown as { isMeasuring: boolean }).isMeasuring).toBe(true);
  });

  it('moves focus to the announced Results heading when the open measurement dialog changes phase', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    const vm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      showResults: boolean;
      currentAnalysis: HRVAnalysis | null;
    };
    vm.isMeasuring = true;
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();

    expect(document.activeElement).toBe(
      document.body.querySelector('[data-testid="measurement-phase-heading"]')
    );
    expect(document.activeElement?.textContent).toContain('measurement in progress');

    vm.currentAnalysis = analysisWithPoincareUnavailable('protocol-not-supported');
    vm.showResults = true;
    vm.isMeasuring = false;
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();

    expect(document.activeElement).toBe(
      document.body.querySelector('[data-testid="measurement-phase-heading"]')
    );
    expect(document.activeElement?.textContent).toContain('Pulse Variability results');
  });

  it('shows measurement coverage, artifact cautions, and a nearby non-medical note', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    const vm = wrapper.vm as unknown as {
      showResults: boolean;
      currentAnalysis: HRVAnalysis | null;
      currentEligibility: MeasurementEligibility | null;
    };
    vm.currentAnalysis = analysisWithPoincareUnavailable('protocol-not-supported');
    vm.currentEligibility = {
      eligible: true,
      reasons: [],
      warnings: ['elevated-artifacts', 'limited-coverage'],
      availableMetrics: ['average-pulse', 'rmssd'],
      artifactPercentage: 6.2,
      meanQuality: 0.82,
      detectedBeatCount: 112,
      observedDurationSeconds: 120,
      coveragePercentage: 91,
      maximumGapSeconds: 2.4,
    };
    vm.showResults = true;
    await wrapper.vm.$nextTick();

    const quality = document.body.querySelector('[data-testid="measurement-quality"]');
    expect(quality?.textContent).toContain('91%');
    expect(quality?.textContent).toContain('2.4 s');
    expect(quality?.textContent).toContain('6.2%');
    expect(quality?.textContent).toContain('not a medical measurement');
    expect([...quality!.querySelectorAll('li')].map((row) => row.textContent)).toEqual([
      expect.stringContaining('More beats than usual'),
      expect.stringContaining('less than 95%'),
    ]);
  });

  it('uses conservative breathing-response wording', () => {
    const wrapper = mount(LabTab);

    expect(wrapper.text()).toContain('Estimated Breathing Response');
    expect(wrapper.text()).toContain('suggest a practice rate');
    expect(wrapper.text()).toContain('Estimate my breathing response');
    expect(wrapper.text()).not.toContain('optimal rate');
    expect(wrapper.text()).not.toContain('Your resonance frequency');
  });

  it('labels the duration control and enforces the selected protocol minimum', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    await wrapper.find('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();

    const range = document.body.querySelector(
      '[data-testid="measurement-duration"]'
    ) as HTMLInputElement;
    expect(document.body.querySelector(`label[for="${range.id}"]`)?.textContent).toBe('Length');
    expect(range.min).toBe('120');
    expect(range.value).toBe('120');
    expect(range.getAttribute('aria-valuetext')).toBe('2 minutes');

    range.value = '150';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(range.getAttribute('aria-valuetext')).toBe('2 min 30 sec');
  });

  it('clears a removed camera and ignores enumeration from an earlier dialog', async () => {
    const cameras = [
      { deviceId: 'front', label: 'Front' },
      { deviceId: 'rear', label: 'Rear' },
    ];
    const wrapper = mountLab();
    const open = async () => {
      await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
      await flushPromises();
    };
    let stale!: (value: typeof cameras) => void;
    vi.mocked(listCameras)
      .mockReturnValueOnce(
        new Promise((done) => {
          stale = done;
        })
      )
      .mockResolvedValueOnce(cameras)
      .mockResolvedValueOnce(cameras.slice(0, 1));
    await open();
    clickBodyButton('Cancel');
    await open();
    const camera = document.querySelector<HTMLSelectElement>('#measurement-camera')!;
    camera.value = 'rear';
    camera.dispatchEvent(new Event('change'));
    await flushPromises();
    clickBodyButton('Cancel');
    await open();
    stale(cameras);
    await flushPromises();
    expect(document.querySelector('#measurement-camera')).toBeNull();
    clickBodyButton('Start');
    await flushPromises();
    expect(ppgService.start).toHaveBeenCalledWith(
      expect.objectContaining({ cameraDeviceId: undefined })
    );
  });

  it('keeps the preparation UI busy and noninteractive until sensor startup resolves', async () => {
    let resolveStart!: (result: { ok: true }) => void;
    vi.mocked(ppgService.start).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveStart = resolve;
      })
    );
    const wrapper = mount(LabTab, { attachTo: document.body });
    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();

    const startButton = bodyButton('Start');
    startButton.click();
    await flushPromises();

    expect(document.body.querySelector('[data-testid="prep-dialog"]')).not.toBeNull();
    expect(startButton.disabled).toBe(true);
    expect(startButton.getAttribute('aria-busy')).toBe('true');
    expect(document.body.querySelector('[data-testid="prep-content"]')?.hasAttribute('inert')).toBe(
      true
    );
    expect(document.body.querySelector('[data-testid="measurement-dialog"]')).toBeNull();

    resolveStart({ ok: true });
    await flushPromises();

    expect(document.body.querySelector('[data-testid="prep-dialog"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="measurement-dialog"]')).not.toBeNull();
  });

  it('shows five minutes of usable progress separately from initial sensor acquisition', async () => {
    vi.useFakeTimers();
    const wrapper = mount(LabTab, { attachTo: document.body });
    await wrapper.find('[data-testid="protocol-full-analysis"]').trigger('click');
    await flushPromises();

    const range = document.body.querySelector(
      '[data-testid="measurement-duration"]'
    ) as HTMLInputElement;
    expect(range.value).toBe('300');
    expect(document.getElementById(range.getAttribute('aria-describedby')!)?.textContent).toContain(
      'Allow about 5 min 8 sec after the first beat'
    );

    clickBodyButton('Start');
    await flushPromises();

    expect(document.body.textContent).toContain('/ 5:00');
    expect(document.body.textContent).toContain('Waiting for a pulse');
    feedCameraBeats(160);
    await wrapper.vm.$nextTick();
    expect(
      (document.body.querySelector('[data-testid="measurement-progress"]') as HTMLElement).style
        .width
    ).toBe('50%');
  });

  it('shows the trimmed freeform duration and explains the minimum when stopped early', async () => {
    vi.useFakeTimers();
    const wrapper = mountLab();
    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('at least one minute of usable beats');
    clickBodyButton('Start');
    await flushPromises();
    feedCameraBeats(62);
    await flushPromises();
    expect(document.body.textContent).toContain('0:52 usable');
    clickBodyButton('Stop measurement');
    await flushPromises();
    expect(wrapper.get('[data-testid="measurement-problem"]').text()).toContain(
      '1:00 of usable beats'
    );
  });

  it('waits for a 300-second finalized beat window before auto-stopping Full Analysis', async () => {
    vi.useFakeTimers();
    const wrapper = mount(LabTab, { attachTo: document.body });
    await wrapper.find('[data-testid="protocol-full-analysis"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    feedCameraBeats(308);
    await wrapper.vm.$nextTick();

    const measuringVm = wrapper.vm as unknown as { isMeasuring: boolean };
    expect(measuringVm.isMeasuring).toBe(true);

    feedCameraBeats(310, 309);
    await wrapper.vm.$nextTick();

    const vm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      currentEligibility: { eligible: boolean; observedDurationSeconds: number };
    };
    expect(vm.isMeasuring).toBe(false);
    expect(vm.currentEligibility.eligible).toBe(true);
    expect(vm.currentEligibility.observedDurationSeconds).toBe(300);

    const dialog = document.body.querySelector<HTMLElement>('[data-testid="measurement-dialog"]')!;
    const completedAt = new Date();
    vi.setSystemTime(Date.now() + 86_400_000);
    const notes = dialog.querySelector<HTMLTextAreaElement>('textarea')!;
    notes.value = 'Measured before practice';
    notes.dispatchEvent(new Event('input', { bubbles: true }));
    const save = bodyButton('Save', dialog);

    hrvStorageMock.saveMeasurement.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
    save.click();
    await flushPromises();

    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain(
      'Your measurement could not be saved.'
    );
    expect(notes.value).toBe('Measured before practice');
    expect(save.disabled).toBe(false);
    expect(dialog.isConnected).toBe(true);

    save.click();
    await flushPromises();
    expect(hrvStorageMock.saveMeasurement).toHaveBeenCalledTimes(2);
    expect(hrvStorageMock.saveMeasurement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        durationSeconds: 300,
        notes: 'Measured before practice',
        completedAt,
        algorithmVersion: 4,
      })
    );
    expect(document.body.querySelector('[data-testid="measurement-dialog"]')).toBeNull();
  });

  it('places live beats on both charts by the time they were sensed', async () => {
    vi.useFakeTimers();
    const wrapper = mount(LabTab, {
      attachTo: document.body,
      global: { stubs: { HrTachogram: true, HrvTrends: true } },
    });
    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();
    let finishStarting!: (result: { ok: true }) => void;
    vi.mocked(ppgService.start).mockReturnValueOnce(
      new Promise((resolve) => {
        finishStarting = resolve;
      })
    );
    clickBodyButton('Start');
    await flushPromises();

    const { callbacks } = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as unknown as {
      callbacks: {
        onIBI: (sample: IBISample) => void;
        onRawSignal: (value: number, timestamp: number) => void;
        onHeartRateEstimate: (estimate: HeartRateEstimate) => void;
      };
    };
    const early = { timestamp: performance.now() + 60_000, bpm: 50, quality: 0.5 };
    callbacks.onHeartRateEstimate({ ...early, source: 'ppg', method: 'autocorrelation-estimate' });
    vi.advanceTimersByTime(700);
    finishStarting({ ok: true });
    await flushPromises();
    const start = performance.now();
    const canvas = document.body.querySelector<HTMLCanvasElement>(
      '[data-testid="measurement-dialog"] canvas'
    )!;
    Object.defineProperty(canvas, 'clientWidth', { value: 400 });
    const arc = vi.mocked(canvas.getContext('2d')!.arc);
    arc.mockClear();
    for (let at = 0; at <= 5_000; at += 100) callbacks.onRawSignal(Math.sin(at), start + at);
    for (const at of [1_800, 2_600, 3_400]) {
      callbacks.onIBI({
        timestamp: start + at,
        interval: 800,
        quality: 0.9,
        provenance: { source: 'ppg', method: 'peak-detected' },
      });
    }
    callbacks.onHeartRateEstimate({
      timestamp: start + 3_000,
      bpm: 74,
      quality: 0.6,
      source: 'ppg',
      method: 'autocorrelation-estimate',
    });
    vi.advanceTimersByTime(100);
    await wrapper.vm.$nextTick();

    const points = wrapper.getComponent(HrTachogram).props('hrData') as Array<{
      time: number;
      hr: number;
    }>;
    expect(points.map(({ time }) => Number(time.toFixed(3)))).toEqual([1.8, 2.6, 3, 3.4]);
    expect(points[2].hr).toBe(74);
    // Beats sit at 1.8, 2.6 and 3.4 s of a 5 s signal. The estimate is not a beat.
    const markers = new Set(arc.mock.calls.map(([x]) => Math.round(x)));
    expect([...markers].sort((a, b) => a - b)).toEqual([144, 208, 272]);
  });

  it('times out a stalled capture after five seconds without another beat', async () => {
    vi.useFakeTimers();
    const wrapper = mount(LabTab, { attachTo: document.body });
    await wrapper.find('[data-testid="protocol-full-analysis"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    feedCameraBeats(309);

    vi.advanceTimersByTime(3_000);
    await wrapper.vm.$nextTick();
    const vm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      showRecoveryActions: boolean;
      permissionError: string;
    };
    expect(vm.isMeasuring).toBe(true);
    vi.advanceTimersByTime(2_000);
    await wrapper.vm.$nextTick();
    expect(vm.isMeasuring).toBe(false);
    expect(vm.showRecoveryActions).toBe(true);
    expect(vm.permissionError).toContain('No heartbeat');
  });

  it('hides development diagnostics in test mode', async () => {
    const wrapper = mount(LabTab, { attachTo: document.body });
    (wrapper.vm as unknown as { isMeasuring: boolean }).isMeasuring = true;
    await wrapper.vm.$nextTick();

    expect(document.body.textContent).not.toContain('Show Debug');
  });

  it('offers recovery actions after a measurement cannot produce clean beats', async () => {
    const wrapper = mountLab();
    const failMeasurement = async () => {
      await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
      await flushPromises();
      clickBodyButton('Start');
      await flushPromises();
      clickBodyButton('Stop measurement');
      await flushPromises();
      return wrapper.get('[data-testid="measurement-problem"]');
    };
    const problem = await failMeasurement();
    expect(problem.attributes('role')).toBe('alert');
    expect(problem.text()).toContain('This recording was too short');
    expect(document.activeElement?.textContent).toBe('Try again');
    clickBodyButton('Try again', problem.element);
    await flushPromises();
    expect(document.querySelector('#pulse-prep-dialog-title')?.textContent?.trim()).toBe(
      'Quick Check'
    );
    clickBodyButton('Cancel');
    await flushPromises();

    const next = await failMeasurement();
    clickBodyButton('Change sensor', next.element);
    await flushPromises();
    expect(document.activeElement).toBe(
      wrapper.get('[data-testid="sensor-selection"] [aria-pressed="true"]').element
    );
    const last = await failMeasurement();
    await last.get('[aria-label="Dismiss"]').trigger('click');
    expect(wrapper.find('[data-testid="measurement-problem"]').exists()).toBe(false);
  });

  it.each([
    [JSON.stringify({ ttsVoice: 'kokoro:af_heart' }), 'kokoro:af_heart'],
    [JSON.stringify({}), ''],
    ['{invalid', ''],
  ])(
    'passes the sound theme and voice preference from %s to the assessment',
    async (lastConfig, voice) => {
      const storage = useStorage();
      storage.setSoundTheme('water');
      localStorage.setItem(LAST_CONFIG_STORAGE_KEY, lastConfig);
      const wrapper = mount(LabTab, {
        attachTo: document.body,
        global: { stubs: { ResonanceAssessment: true } },
      });
      try {
        const start = wrapper
          .findAll('button')
          .find((button) => button.text().includes('Estimate my breathing response'));
        expect(start).toBeDefined();
        await start!.trigger('click');
        const assessment = wrapper.getComponent(ResonanceAssessment);
        expect(assessment.props()).toMatchObject({
          soundEnabled: true,
          soundTheme: 'water',
          ttsEnabled: true,
          ttsVoice: voice,
        });
        storage.setSoundTheme('wind');
        await wrapper.vm.$nextTick();
        expect(assessment.props('soundTheme')).toBe('wind');
      } finally {
        wrapper.unmount();
        localStorage.clear();
        resetStorageForTesting();
      }
    }
  );

  it('shows one first-use card and opens the Quick Check preparation dialog', async () => {
    const wrapper = shallowMount(LabTab, {
      global: { stubs: { HrvTrends: false, Teleport: true } },
    });

    const emptyCard = wrapper.get('[data-testid="trends-empty"]');
    expect(emptyCard.text()).toContain('Your pulse trends start here');
    expect(wrapper.findComponent(LabInsights).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Recent results');
    await emptyCard.get('button').trigger('click');
    expect(wrapper.get('[data-testid="prep-dialog"]').text()).toContain('Quick Check');
  });

  it('loads full measurement history and mounts trends and insights', async () => {
    const history = Array.from({ length: 7 }, (_, index) => ({
      id: `measurement-${index}`,
      type: 'quick-check',
      startedAt: new Date(2026, 6, index + 1, 7, 58),
      completedAt: new Date(2026, 6, index + 1, 8),
      durationSeconds: 120,
      sensorMode: 'camera',
      analysis: analysisWithPoincareUnavailable('protocol-not-supported'),
    })) as HrvMeasurement[];
    hrvStorageMock.getMeasurements.mockResolvedValueOnce(history);

    const wrapper = shallowMount(LabTab);
    await flushPromises();

    expect(hrvStorageMock.getMeasurements).toHaveBeenCalledWith();
    expect(wrapper.findComponent(HrvTrends).props('measurements')).toHaveLength(7);
    expect(wrapper.findComponent(LabInsights).props('measurements')).toHaveLength(7);
    expect(wrapper.text()).toContain('Recent results');
  });

  describe('with saved results', () => {
    const saved = Array.from({ length: 7 }, (_, index) => ({
      id: `measurement-${index}`,
      type: 'quick-check',
      startedAt: new Date(2026, 6, 20 - index, 7, 58),
      completedAt: new Date(2026, 6, 20 - index, 8),
      durationSeconds: 120,
      sensorMode: 'camera',
      analysis: analysisWithPoincareUnavailable('protocol-not-supported'),
      notes: index === 0 ? 'After coffee' : undefined,
    })) as HrvMeasurement[];
    const dialog = () =>
      document.body.querySelector<HTMLElement>('[data-testid="measurement-dialog"]');
    const writeNotes = (text: string) => {
      const notes = dialog()!.querySelector('textarea')!;
      notes.value = text;
      notes.dispatchEvent(new Event('input', { bubbles: true }));
    };

    async function openFirstResult() {
      hrvStorageMock.getMeasurements.mockResolvedValue([...saved]);
      const wrapper = mount(LabTab, {
        attachTo: document.body,
        global: { stubs: { ...chartStubs, HrvTrends: true, LabInsights: true } },
      });
      await flushPromises();
      const row = wrapper.get<HTMLElement>('[data-testid="saved-result"]');
      row.element.focus();
      await row.trigger('click');
      await flushPromises();
      return { wrapper, row };
    }

    it('lists the newest five until asked for the rest', async () => {
      const { wrapper } = await openFirstResult();
      expect(wrapper.findAll('[data-testid="saved-result"]')).toHaveLength(5);
      const all = wrapper
        .findAll('button')
        .find((button) => button.text() === 'Show all 7 results')!;
      await all.trigger('click');
      expect(wrapper.findAll('[data-testid="saved-result"]')).toHaveLength(7);
      expect(all.element.isConnected).toBe(false);
    });

    it('reopens a result with its notes and leaves it unchanged on Escape', async () => {
      const { row } = await openFirstResult();
      expect(dialog()!.querySelector('[data-testid="result-context"]')?.textContent).toMatch(
        /^Quick Check · .*2026.* · 2m$/
      );
      expect(dialog()!.querySelector('textarea')!.value).toBe('After coffee');
      expect(dialog()!.textContent).not.toContain('Discard');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flushPromises();
      expect(dialog()).toBeNull();
      expect(hrvStorageMock.updateMeasurementNotes).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(row.element);
    });

    it('saves edited notes on the way out and stays open when they cannot be saved', async () => {
      const { row } = await openFirstResult();
      writeNotes('After tea');
      hrvStorageMock.updateMeasurementNotes.mockRejectedValueOnce(
        new Error('IndexedDB unavailable')
      );
      expect(goBackInModal()).toBe(true);
      await flushPromises();
      expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain(
        'could not be saved'
      );
      expect(dialog()!.querySelector('textarea')!.value).toBe('After tea');

      clickBodyButton('Try again');
      await flushPromises();
      expect(dialog()).toBeNull();
      expect(hrvStorageMock.updateMeasurementNotes).toHaveBeenLastCalledWith(saved[0], 'After tea');
      expect(hrvStorageMock.getMeasurements).toHaveBeenCalledOnce();
      await row.trigger('click');
      await flushPromises();
      expect(dialog()!.querySelector('textarea')!.value).toBe('After tea');
    });

    it('keeps typed notes on screen when another window deleted or changed the result', async () => {
      const { wrapper } = await openFirstResult();
      writeNotes('After tea');
      hrvStorageMock.updateMeasurementNotes.mockResolvedValue(false);
      hrvStorageMock.getMeasurementById.mockResolvedValueOnce(null);
      clickBodyButton('Done');
      await flushPromises();
      expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain('in another window');
      expect(dialog()!.querySelector('textarea')!.value).toBe('After tea');
      expect(dialog()!.textContent).not.toContain('Try again');
      expect(dialog()!.textContent).not.toContain('Replace saved notes');
      expect(goBackInModal()).toBe(true);
      await flushPromises();
      expect(hrvStorageMock.updateMeasurementNotes).toHaveBeenCalledOnce();
      clickBodyButton('Close without saving');
      await flushPromises();
      expect(dialog()).toBeNull();
      expect(hrvStorageMock.getMeasurements).toHaveBeenCalledOnce();
      expect(hrvStorageMock.getMeasurementById).toHaveBeenCalledWith(saved[0].id);
      // The list no longer offers the deleted result, so focus goes to its heading.
      expect(wrapper.findComponent(HrvTrends).props('measurements')).toHaveLength(6);
      expect(document.activeElement?.textContent).toBe('Recent results');
    });

    it('reloads only a conflicting result while preserving the unsaved draft', async () => {
      const { row } = await openFirstResult();
      writeNotes('My unsaved draft');
      hrvStorageMock.updateMeasurementNotes.mockResolvedValueOnce(false);
      hrvStorageMock.getMeasurementById.mockResolvedValueOnce({
        ...saved[0],
        notes: 'From the other window',
      });
      clickBodyButton('Done');
      await flushPromises();
      expect(dialog()!.querySelector('textarea')!.value).toBe('My unsaved draft');
      clickBodyButton('Close without saving');
      await flushPromises();
      await row.trigger('click');
      await flushPromises();
      expect(dialog()!.querySelector('textarea')!.value).toBe('From the other window');
      expect(hrvStorageMock.getMeasurements).toHaveBeenCalledOnce();
    });

    it('uses the latest saved notes as the expected version only on explicit replacement', async () => {
      await openFirstResult();
      writeNotes('My draft');
      const latest = { ...saved[0], notes: 'Other edit' };
      hrvStorageMock.updateMeasurementNotes.mockResolvedValueOnce(false);
      hrvStorageMock.getMeasurementById.mockResolvedValueOnce(latest);
      clickBodyButton('Done');
      await flushPromises();
      expect(dialog()!.textContent).toContain('Other edit');
      expect(dialog()!.querySelector('textarea')!.value).toBe('My draft');
      expect(goBackInModal()).toBe(true);
      await flushPromises();
      expect(hrvStorageMock.updateMeasurementNotes).toHaveBeenCalledOnce();
      clickBodyButton('Replace saved notes');
      await flushPromises();
      expect(hrvStorageMock.updateMeasurementNotes).toHaveBeenLastCalledWith(latest, 'My draft');
      expect(dialog()).toBeNull();
    });

    it('keeps a confirmed deletion out of the list if refreshing fails', async () => {
      const { wrapper } = await openFirstResult();
      hrvStorageMock.getMeasurements.mockRejectedValueOnce(new Error('Unable to read'));
      clickBodyButton('Delete result');
      await flushPromises();
      clickBodyButton('Delete');
      await flushPromises();
      expect(wrapper.text()).toContain('Could not refresh your readings');
      expect(wrapper.text()).toContain('Show all 6 results');
      expect(wrapper.findComponent(HrvTrends).exists()).toBe(false);
      hrvStorageMock.getMeasurements.mockResolvedValueOnce(saved.slice(1));
      clickBodyButton('Retry');
      await flushPromises();
      expect(wrapper.findComponent(HrvTrends).props('measurements')).toEqual(saved.slice(1));
    });

    it.each([
      ['notes are saved', 'Done', hrvStorageMock.updateMeasurementNotes],
      ['the result is deleted', 'Delete', hrvStorageMock.deleteMeasurement],
    ])('takes no typing and stays open while %s', async (_task, button, write) => {
      await openFirstResult();
      writeNotes('After tea');
      if (button === 'Delete') clickBodyButton('Delete result');
      await flushPromises();
      let finish!: (value: boolean) => void;
      write.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      write.mockClear();
      clickBodyButton(button);
      await flushPromises();

      expect(dialog()!.querySelector('textarea')!.readOnly).toBe(true);
      const buttons = [...dialog()!.querySelectorAll<HTMLButtonElement>('.task-actions button')];
      expect(buttons).toHaveLength(button === 'Done' ? 1 : 2);
      expect(buttons.every(({ disabled }) => disabled)).toBe(true);
      expect(goBackInModal()).toBe(true);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flushPromises();
      expect(dialog()!.textContent?.includes('This can’t be undone.')).toBe(button === 'Delete');

      finish(true);
      await flushPromises();
      expect(dialog()).toBeNull();
      expect(write).toHaveBeenCalledOnce();
    });

    it('deletes a result only after confirmation', async () => {
      const { wrapper } = await openFirstResult();
      clickBodyButton('Delete result');
      await flushPromises();
      expect(dialog()!.textContent).toContain('This can’t be undone.');
      expect(document.activeElement?.textContent?.trim()).toBe('Keep');

      // Back only withdraws the question.
      expect(goBackInModal()).toBe(true);
      await flushPromises();
      expect(dialog()!.textContent).not.toContain('This can’t be undone.');
      expect(hrvStorageMock.deleteMeasurement).not.toHaveBeenCalled();

      clickBodyButton('Delete result');
      await flushPromises();
      hrvStorageMock.deleteMeasurement.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
      clickBodyButton('Delete');
      await flushPromises();
      expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain(
        'could not be deleted'
      );
      hrvStorageMock.getMeasurements.mockResolvedValue(saved.slice(1));
      clickBodyButton('Delete');
      await flushPromises();
      expect(hrvStorageMock.deleteMeasurement).toHaveBeenLastCalledWith('measurement-0');
      expect(dialog()).toBeNull();
      expect(wrapper.findComponent(HrvTrends).props('measurements')).toHaveLength(6);
      expect(document.activeElement?.textContent).toBe('Recent results');
    });
  });

  it('reports an unavailable practice rate independently and can retry the read', async () => {
    hrvStorageMock.getLatestAssessment.mockRejectedValueOnce(new Error('Read failed'));
    const wrapper = mountLab();
    await flushPromises();
    expect(wrapper.text()).toContain('Could not load your practice rate');
    expect(wrapper.text()).not.toContain('Could not refresh your readings');
    hrvStorageMock.getLatestAssessment.mockResolvedValueOnce({
      selectedRate: 6,
      completedAt: new Date(),
    });
    clickBodyButton('Retry');
    await flushPromises();
    expect(wrapper.get('dd').text()).toContain('6 breaths/min');
    expect(wrapper.text()).not.toContain('Could not load your practice rate');
  });

  it('shows the chosen rate even before any standalone measurements', async () => {
    hrvStorageMock.getLatestAssessment.mockResolvedValueOnce({
      id: crypto.randomUUID(),
      trials: [],
      selectedRate: 5.5,
      completedAt: new Date('2026-07-20T08:00:00Z'),
      config: { warmupDurationSeconds: 120, warmupRate: 6, restDurationSeconds: 120 },
    });

    const wrapper = shallowMount(LabTab);
    await flushPromises();

    expect(wrapper.get('dd').text()).toContain('5.5 breaths/min');
    expect(wrapper.findComponent(LabInsights).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Recent results');
  });

  it('names the new routine and shows the new rate after an assessment is saved', async () => {
    const wrapper = mount(LabTab, {
      attachTo: document.body,
      global: { stubs: { ResonanceAssessment: true } },
    });
    await flushPromises();
    const open = () =>
      wrapper
        .findAll('button')
        .find((button) => button.text().includes('Estimate my breathing response'))!
        .trigger('click');
    await open();
    hrvStorageMock.getLatestAssessment.mockResolvedValueOnce({
      id: crypto.randomUUID(),
      trials: [],
      selectedRate: 5.5,
      completedAt: new Date('2026-07-20T08:00:00Z'),
      config: { warmupDurationSeconds: 120, warmupRate: 6, restDurationSeconds: 120 },
    });
    wrapper
      .getComponent(ResonanceAssessment)
      .vm.$emit('complete', { name: 'My Resonance Frequency — 5.5 breaths/min' });
    await flushPromises();

    expect(wrapper.get('[data-testid="assessment-notice"]').text()).toContain(
      '“My Resonance Frequency — 5.5 breaths/min” is ready in Routines'
    );
    expect(wrapper.get('dd').text()).toContain('5.5 breaths/min');

    await open();
    expect(wrapper.find('[data-testid="assessment-notice"]').exists()).toBe(false);
  });

  it('collects only the fused beat in dual-sensor mode', async () => {
    vi.useFakeTimers();
    const wrapper = mountLab();

    await wrapper.get('[data-testid="sensor-dual"]').trigger('click');
    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    const startButton = bodyButton('Start');
    startButton.click();
    await flushPromises();

    const ppgStart = vi.mocked(ppgService.start);
    const ppgCallbacks = ppgStart.mock.calls.at(-1)![0] as {
      callbacks: {
        onIBI: (sample: { timestamp: number; interval: number; quality: number }) => void;
        onQualityChange: (quality: number) => void;
      };
    };
    const scgCallbacks = vi.mocked(scgService.setCallbacks).mock.calls.at(-1)![0];
    const sample = {
      timestamp: 1_000,
      interval: 800,
      quality: 0.9,
      provenance: { source: 'ppg' as const, method: 'peak-detected' as const },
    };

    ppgCallbacks.callbacks.onIBI(sample);
    await wrapper.vm.$nextTick();
    expect(document.body.querySelector('hr-tachogram-stub')).toBeNull();

    scgCallbacks.onIBI?.({
      ...sample,
      interval: 805,
      provenance: { source: 'scg', method: 'peak-detected' },
    });
    vi.advanceTimersByTime(200);
    await wrapper.vm.$nextTick();
    expect(wrapper.getComponent(HrTachogram).props('hrData')).toHaveLength(1);
    ppgCallbacks.callbacks.onQualityChange(0.2);
    scgCallbacks.onQualityChange?.(0.1);
    expect(sensorFusionService.getQuality()).toBe(0.2);
    ppgCallbacks.callbacks.onQualityChange(0);
    expect(sensorFusionService.getQuality()).toBe(0.1);
  });

  it('keeps only the chest sensor if the camera ends while motion access is pending', async () => {
    let allowMotion!: (result: { ok: true }) => void;
    vi.mocked(scgService.start).mockReturnValueOnce(
      new Promise((resolve) => {
        allowMotion = resolve;
      })
    );
    const wrapper = mountLab();
    await wrapper.get('[data-testid="sensor-dual"]').trigger('click');
    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    const { callbacks } = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as {
      callbacks: { onError: (error: Error) => void };
    };
    callbacks.onError(new Error('Camera stopped.'));
    allowMotion({ ok: true });
    await flushPromises();

    expect(
      document.body.querySelector('[data-testid="measurement-dialog"]')?.textContent
    ).toContain('chest sensor only');
    expect(ppgService.stop).toHaveBeenCalledOnce();
    expect(scgService.stop).not.toHaveBeenCalled();
  });

  it('ends a reading with both sensors as soon as the camera is taken away', async () => {
    const wrapper = mountLab();
    await wrapper.get('[data-testid="sensor-dual"]').trigger('click');
    await wrapper.get('[data-testid="protocol-quick-check"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();
    expect(document.body.querySelector('[data-testid="measurement-dialog"]')).not.toBeNull();

    const options = vi.mocked(ppgService.start).mock.calls.at(-1)![0] as {
      callbacks: { onError: (error: Error) => void };
    };
    options.callbacks.onError(new Error('The camera stopped. Another app may be using it.'));
    await flushPromises();

    expect(document.body.querySelector('[data-testid="measurement-dialog"]')).toBeNull();
    expect(wrapper.get('[data-testid="measurement-problem"]').text()).toContain(
      'The camera stopped. Another app may be using it.'
    );
    expect(ppgService.stop).toHaveBeenCalled();
    expect(scgService.stop).toHaveBeenCalled();
  });

  it('persists the successfully acquired source when dual mode degrades to camera only', async () => {
    vi.useFakeTimers();
    vi.mocked(scgService.start).mockResolvedValueOnce({
      ok: false,
      reason: 'start-failed',
      message: 'Chest sensor unavailable.',
    });
    const wrapper = mount(LabTab, { attachTo: document.body });

    await wrapper.get('[data-testid="sensor-dual"]').trigger('click');
    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    expect(
      document.body.querySelector('[data-testid="measurement-dialog"]')?.textContent
    ).toContain('camera only');
    feedCameraBeats(71);
    await flushPromises();
    expect(document.body.textContent).toContain('1:00 usable');
    clickBodyButton('Stop measurement');
    await flushPromises();
    clickBodyButton('Save');
    await flushPromises();

    expect(hrvStorageMock.saveMeasurement).toHaveBeenCalledWith(
      expect.objectContaining({
        sensorMode: 'dual',
        acquisitionSources: ['ppg'],
        sampleProvenance: { sources: ['ppg'], detectionMethods: ['peak-detected'] },
        algorithmVersion: 4,
      })
    );
  });

  it('captures chest-sensor beats and surfaces signal feedback before stopping', async () => {
    const wrapper = mountLab();

    await wrapper.get('[data-testid="sensor-accelerometer"]').trigger('click');
    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    const callbacks = vi.mocked(scgService.setCallbacks).mock.calls.at(-1)![0] as {
      onIBI: (sample: IBISample) => void;
      onHeartRateEstimate: (estimate: { timestamp: number; bpm: number; quality: number }) => void;
      onQualityChange: (quality: number) => void;
    };
    callbacks.onQualityChange(0.8);
    await wrapper.vm.$nextTick();
    expect(document.body.textContent).toContain('Pulse detected. Keep still.');
    callbacks.onIBI({
      timestamp: 1_000,
      interval: 800,
      quality: 0.9,
      provenance: { source: 'scg', method: 'peak-detected' },
    });
    await wrapper.vm.$nextTick();
    const chart = wrapper.getComponent(HrTachogram);
    expect(chart.props('hrData')).toMatchObject([{ hr: 75, quality: 0.9, isBeat: true }]);
    callbacks.onHeartRateEstimate({ timestamp: 1_100, bpm: 73, quality: 0.8 });
    await wrapper.vm.$nextTick();
    expect(chart.props('hrData')).toMatchObject([
      { hr: 75, isBeat: true },
      { hr: 73, quality: 0.8, isBeat: false },
    ]);

    clickBodyButton('Stop measurement');
    await wrapper.vm.$nextTick();
    expect(scgService.stop).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain('This recording was too short');
  });

  it('does not begin measurement when the sensor fails to start', async () => {
    vi.mocked(ppgService.start).mockResolvedValueOnce({
      ok: false,
      reason: 'start-failed',
      message: 'Unable to start camera preview.',
    });
    const wrapper = mountLab();

    await wrapper.get('[data-testid="sensor-camera"]').trigger('click');
    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    expect(document.body.textContent).toContain('Unable to start camera preview.');
    expect(document.body.textContent).not.toContain('Stop measurement');

    await lastLifecycleOptions?.onInactive();
    await wrapper.vm.$nextTick();
    expect(document.body.textContent).toContain('Unable to start camera preview.');
    expect(document.body.textContent).not.toContain('Measurement interrupted');
    expect(ppgService.stop).not.toHaveBeenCalled();
  });

  it('interrupts an active capture once on backgrounding without saving partial results', async () => {
    const wrapper = mountLab();

    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    expect((wrapper.vm as unknown as { isMeasuring: boolean }).isMeasuring).toBe(true);
    expect(lastLifecycleOptions).toBeDefined();

    await lastLifecycleOptions?.onInactive();
    await lastLifecycleOptions?.onInactive();
    await wrapper.vm.$nextTick();

    const vm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      showResults: boolean;
      showRecoveryActions: boolean;
      permissionError: string;
    };
    expect(ppgService.stop).toHaveBeenCalledOnce();
    expect(hrvStorageMock.saveMeasurement).not.toHaveBeenCalled();
    expect(vm.isMeasuring).toBe(false);
    expect(vm.showResults).toBe(false);
    expect(vm.showRecoveryActions).toBe(true);
    expect(vm.permissionError).toContain('interrupted');
    expect(wrapper.text()).toContain('Try again');
  });

  it('invalidates a pending permission preflight when the app becomes inactive', async () => {
    let resolvePermissions!: (permissions: { camera: 'granted'; motion: 'granted' }) => void;
    vi.mocked(requestSensorPermissions).mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePermissions = resolve;
      })
    );
    const wrapper = mountLab();

    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    const startButton = bodyButton('Start');
    startButton.click();
    await Promise.resolve();

    expect(requestSensorPermissions).toHaveBeenCalledOnce();
    expect(ppgService.start).not.toHaveBeenCalled();

    await lastLifecycleOptions?.onInactive();
    expect(vi.mocked(requestSensorPermissions).mock.calls[0][1]?.aborted).toBe(true);
    await lastLifecycleOptions?.onActive();
    await wrapper.vm.$nextTick();
    const interruptedVm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      showPrep: boolean;
      permissionError: string;
      isStartPending: boolean;
    };
    expect(interruptedVm.isStartPending).toBe(true);
    const pendingStartButton = bodyButton('Start');
    expect(pendingStartButton.disabled).toBe(true);
    pendingStartButton.click();
    expect(requestSensorPermissions).toHaveBeenCalledOnce();

    resolvePermissions({ camera: 'granted', motion: 'granted' });
    await flushPromises();

    expect(ppgService.start).not.toHaveBeenCalled();
    expect(interruptedVm.isMeasuring).toBe(false);
    expect(interruptedVm.showPrep).toBe(true);
    expect(interruptedVm.permissionError).toContain('interrupted');

    clickBodyButton('Start');
    await flushPromises();

    expect(ppgService.start).toHaveBeenCalledOnce();
    expect((wrapper.vm as unknown as { isMeasuring: boolean }).isMeasuring).toBe(true);
  });

  it('coalesces repeated Start activation while permission preflight is pending', async () => {
    let resolveFirst!: (permissions: { camera: 'granted'; motion: 'granted' }) => void;
    vi.mocked(requestSensorPermissions).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      })
    );
    const wrapper = mountLab();

    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    const startButton = bodyButton('Start');

    startButton.click();
    startButton.click();
    await wrapper.vm.$nextTick();

    expect(requestSensorPermissions).toHaveBeenCalledOnce();

    resolveFirst({ camera: 'granted', motion: 'granted' });
    await flushPromises();

    const vm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      showPrep: boolean;
      permissionError: string | null;
    };
    expect(ppgService.start).toHaveBeenCalledOnce();
    expect(vm.isMeasuring).toBe(true);
    expect(vm.showPrep).toBe(false);
    expect(vm.permissionError).toBeNull();
  });

  it('cancels a pending permission start without reopening prep or starting a sensor', async () => {
    let resolvePermissions!: (permissions: { camera: 'granted'; motion: 'granted' }) => void;
    vi.mocked(requestSensorPermissions).mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePermissions = resolve;
      })
    );
    const wrapper = mountLab();

    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();

    const prepActions = document.body.querySelector('[data-testid="prep-actions"]')!;
    clickBodyButton('Start', prepActions);
    await wrapper.vm.$nextTick();
    expect(requestSensorPermissions).toHaveBeenCalledOnce();

    clickBodyButton('Cancel', prepActions);
    await wrapper.vm.$nextTick();

    expect(vi.mocked(requestSensorPermissions).mock.calls[0][1]?.aborted).toBe(true);
    await lastLifecycleOptions?.onInactive();
    await lastLifecycleOptions?.onActive();
    expect(document.body.querySelector('[data-testid="prep-dialog"]')).toBeNull();
    resolvePermissions({ camera: 'granted', motion: 'granted' });
    await flushPromises();

    const vm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      showPrep: boolean;
      prepProtocol: unknown;
      isStartPending: boolean;
    };
    expect(ppgService.start).not.toHaveBeenCalled();
    expect(vm.isMeasuring).toBe(false);
    expect(vm.showPrep).toBe(false);
    expect(vm.prepProtocol).toBeNull();
    expect(vm.isStartPending).toBe(false);
  });

  it('keeps a reopened prep screen locked until a cancelled sensor start settles', async () => {
    let resolveSensorStart!: (outcome: { ok: true }) => void;
    vi.mocked(ppgService.start).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSensorStart = resolve;
      })
    );
    const wrapper = mountLab();

    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await Promise.resolve();
    expect(ppgService.start).toHaveBeenCalledOnce();

    clickBodyButton('Cancel');
    await wrapper.vm.$nextTick();

    const vm = wrapper.vm as unknown as {
      isMeasuring: boolean;
      isStartPending: boolean;
      showPrep: boolean;
    };
    expect(vm.isStartPending).toBe(true);
    expect(vm.showPrep).toBe(false);
    // Cancellation releases resources even while start() is still unresolved.
    expect(ppgService.stop).toHaveBeenCalledOnce();

    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    const reopenedStart = bodyButton('Start');
    expect(reopenedStart.disabled).toBe(true);
    reopenedStart.click();
    expect(ppgService.start).toHaveBeenCalledOnce();

    resolveSensorStart({ ok: true });
    await flushPromises();

    expect(ppgService.stop).toHaveBeenCalledOnce();
    expect(vm.isStartPending).toBe(false);
    expect(vm.isMeasuring).toBe(false);
    expect(reopenedStart.disabled).toBe(false);
  });

  it('formats measurement metadata defensively for the results list', () => {
    const wrapper = shallowMount(LabTab);
    const vm = wrapper.vm as unknown as {
      formatDuration: (seconds: number) => string;
      formatTimer: (seconds: number) => string;
      formatDate: (date: Date) => string;
      measurementEligibilityMessage: (reasons: string[]) => string;
    };

    expect(vm.formatDuration(60)).toBe('1 minute');
    expect(vm.formatDuration(120)).toBe('2 minutes');
    expect(vm.formatTimer(65)).toBe('1:05');
    expect(vm.formatDate(new Date('invalid'))).toBe('');
    expect(vm.formatDate(new Date(2026, 6, 20))).not.toBe('');
    expect(vm.measurementEligibilityMessage(['low-signal-quality'])).toContain(
      'Signal quality was too low'
    );
    expect(vm.measurementEligibilityMessage(['insufficient-beats'])).toContain(
      'not enough clean detected beats'
    );
  });

  it('ignores a duplicate stopMeasurement call so eligibility and provenance stay intact', async () => {
    let onIBI!: (sample: IBISample) => void;
    vi.mocked(ppgService.start).mockImplementationOnce(async (options) => {
      onIBI = (options as { callbacks: { onIBI: (s: IBISample) => void } }).callbacks.onIBI;
      return { ok: true };
    });
    const wrapper = mountLab();
    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    for (let second = 0; second <= 70; second++) {
      onIBI({
        timestamp: 10_000 + second * 1_000,
        interval: 1_000,
        quality: 0.9,
        provenance: { source: 'ppg', method: 'peak-detected' },
      });
    }

    const vm = wrapper.vm as unknown as {
      stopMeasurement: () => void;
      showResults: boolean;
      currentEligibility: { eligible: boolean } | null;
      permissionError: string | null;
    };
    vm.stopMeasurement();
    vm.stopMeasurement();
    await wrapper.vm.$nextTick();

    expect(vm.showResults).toBe(true);
    expect(vm.currentEligibility?.eligible).toBe(true);
    expect(vm.permissionError).toBeNull();
    clickBodyButton('Save');
    await flushPromises();
    expect(hrvStorageMock.saveMeasurement).toHaveBeenCalledWith(
      expect.objectContaining({
        acquisitionSources: ['ppg'],
        sampleProvenance: { sources: ['ppg'], detectionMethods: ['peak-detected'] },
      })
    );
  });

  it('uses chest guidance and raw signal when dual mode degrades to SCG only', async () => {
    vi.mocked(ppgService.start).mockResolvedValueOnce({
      ok: false,
      reason: 'unavailable',
      message: 'No camera',
    });
    vi.mocked(scgService.start).mockResolvedValueOnce({ ok: true });
    const wrapper = mountLab();
    await wrapper.get('[data-testid="sensor-dual"]').trigger('click');
    await wrapper.get('[data-testid="protocol-freeform"]').trigger('click');
    await flushPromises();
    clickBodyButton('Start');
    await flushPromises();

    const [scgCallbacks] = vi.mocked(scgService.setCallbacks).mock.calls.at(-1)!;
    expect(scgCallbacks.onRawSignal).toBeTypeOf('function');
    const indicator = wrapper.findComponent({ name: 'SignalQualityIndicator' });
    expect(indicator.props('sensorType')).toBe('scg');
    expect(document.body.textContent).toContain('Keep the phone flat on your chest');
  });
});
