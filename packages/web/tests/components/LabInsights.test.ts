import { afterEach, describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import LabInsights from '../../src/components/LabInsights.vue';
import type { HrvMeasurement } from '../../src/composables/useHrvStorage';
import type { AssessmentResult } from '@breath-in-flow/shared';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeMeasurement(
  overrides: Partial<HrvMeasurement> & { daysAgo?: number; hoursAgo?: number; rmssd?: number } = {}
): HrvMeasurement {
  const { daysAgo = 0, hoursAgo = 0, rmssd = 35, ...rest } = overrides;
  const completedAt = new Date(Date.now() - daysAgo * 86400000 - hoursAgo * 3600000);
  return {
    id: `m-${Math.random().toString(36).slice(2)}`,
    type: 'quick-check',
    startedAt: new Date(completedAt.getTime() - 300000),
    completedAt,
    durationSeconds: 300,
    sensorMode: 'none',
    eligibility: {
      eligible: true,
      reasons: [],
      warnings: [],
      availableMetrics: ['average-pulse', 'rmssd', 'pnn50', 'sdnn-short-recording'],
      artifactPercentage: 1,
      meanQuality: 0.95,
      detectedBeatCount: 200,
      observedDurationSeconds: 300,
    },
    analysis: {
      timeDomain: {
        meanRR: 900,
        sdnn: 45,
        rmssd,
        pnn50: 20,
        meanHR: 67,
        minHR: 55,
        maxHR: 80,
        hrRange: 25,
      },
      frequencyDomain: {
        available: true,
        value: {
          lfPowerNorm: 60,
          hfPowerNorm: 40,
          lfHfRatio: 1.5,
          lfPeak: 0.1,
          hfPeak: 0.25,
          spectrum: [],
        },
      },
      poincare: { available: true, value: { points: [] } },
      resonance: {
        available: true,
        value: {
          peakToTroughAmplitude: 12,
          waveformSmoothness: 0.8,
          phaseSynchrony: 0.75,
          lfPeakCount: 1,
          lfPeakAmplitude: 60,
        },
      },
      quality: {
        totalSamples: 200,
        artifactsDetected: 2,
        artifactPercentage: 1,
        meanSignalQuality: 0.95,
      },
      raw: { rrIntervals: [], timestamps: [], instantaneousHR: [] },
    },
    ...rest,
  };
}

function makeAssessment(selectedRate = 5.5): AssessmentResult {
  return {
    id: 'assessment-1',
    trials: [],
    selectedRate,
    completedAt: new Date(),
    config: {
      warmupDurationSeconds: 120,
      warmupRate: 6.0,
      restDurationSeconds: 120,
    },
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('LabInsights', () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('shows "no data" message with fewer than 3 measurements', () => {
    const wrapper = mount(LabInsights, {
      props: { measurements: [], latestAssessment: null },
    });
    expect(wrapper.find('[data-testid="no-data-card"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('three comparable Pulse Variability measurements');
  });

  it('shows "no data" with exactly 2 measurements', () => {
    const wrapper = mount(LabInsights, {
      props: {
        measurements: [makeMeasurement({ daysAgo: 1 }), makeMeasurement({ daysAgo: 2 })],
        latestAssessment: null,
      },
    });
    expect(wrapper.find('[data-testid="no-data-card"]').exists()).toBe(true);
  });

  it('shows the assessment insight without repeating first-use measurement guidance', () => {
    const wrapper = mount(LabInsights, {
      props: { measurements: [], latestAssessment: makeAssessment(), showEmptyGuidance: false },
    });
    expect(wrapper.get('[data-testid="insight-card-rf-recommendation"]').text()).toContain(
      '5.5 BPM'
    );
    expect(wrapper.find('[data-testid="no-data-card"]').exists()).toBe(false);
  });

  it('does not show "no data" card with 3 or more measurements', () => {
    const measurements = [
      makeMeasurement({ daysAgo: 1 }),
      makeMeasurement({ daysAgo: 2 }),
      makeMeasurement({ daysAgo: 3 }),
    ];
    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: null },
    });
    expect(wrapper.find('[data-testid="no-data-card"]').exists()).toBe(false);
  });

  it('shows RF recommendation when assessment exists', () => {
    const measurements = Array.from({ length: 5 }, (_, i) => makeMeasurement({ daysAgo: i + 1 }));
    const assessment = makeAssessment(5.5);

    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: assessment },
    });

    expect(wrapper.find('[data-testid="insight-card-rf-recommendation"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('5.5 BPM');
    expect(wrapper.text()).not.toContain('Apply');
  });

  it('does not expose a dead Apply action for an assessment recommendation', () => {
    const measurements = Array.from({ length: 5 }, (_, i) => makeMeasurement({ daysAgo: i + 1 }));
    const assessment = makeAssessment(5.0);

    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: assessment },
    });

    const applyBtn = wrapper.find('[data-testid="action-btn-rf-recommendation"]');
    expect(applyBtn.exists()).toBe(false);
    expect(wrapper.emitted('apply-rf')).toBeUndefined();
  });

  it('dismiss button hides the RF recommendation card', async () => {
    const measurements = Array.from({ length: 5 }, (_, i) => makeMeasurement({ daysAgo: i + 1 }));
    const assessment = makeAssessment(5.5);

    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: assessment },
    });

    expect(wrapper.find('[data-testid="insight-card-rf-recommendation"]').exists()).toBe(true);

    const dismissBtn = wrapper.find('[data-testid="dismiss-btn-rf-recommendation"]');
    expect(dismissBtn.exists()).toBe(true);
    await dismissBtn.trigger('click');

    expect(wrapper.find('[data-testid="insight-card-rf-recommendation"]').exists()).toBe(false);
  });

  it('remembers a dismissed assessment card until there is a newer assessment', async () => {
    const card = '[data-testid="insight-card-rf-recommendation"]';
    const open = (latestAssessment: AssessmentResult) =>
      mount(LabInsights, { props: { measurements: [], latestAssessment } });
    const first = open(makeAssessment());
    await first.get('[data-testid="dismiss-btn-rf-recommendation"]').trigger('click');
    first.unmount();

    expect(open(makeAssessment()).find(card).exists()).toBe(false);
    expect(
      open({ ...makeAssessment(), id: 'assessment-2' })
        .find(card)
        .exists()
    ).toBe(true);
  });

  it('shows a higher within-person RMSSD comparison', () => {
    const recent = Array.from({ length: 7 }, (_, i) => makeMeasurement({ daysAgo: i, rmssd: 50 }));
    const previous = Array.from({ length: 7 }, (_, i) =>
      makeMeasurement({ daysAgo: i + 7, rmssd: 30 })
    );

    const wrapper = mount(LabInsights, {
      props: {
        measurements: [...recent, ...previous],
        latestAssessment: null,
      },
    });

    const card = wrapper.find('[data-testid="insight-card-rmssd-comparison"]');
    expect(card.exists()).toBe(true);
    expect(wrapper.text()).toContain('higher than your recent comparable measurements');
  });

  it('shows a lower within-person RMSSD comparison', () => {
    const recent = Array.from({ length: 7 }, (_, i) => makeMeasurement({ daysAgo: i, rmssd: 20 }));
    const previous = Array.from({ length: 7 }, (_, i) =>
      makeMeasurement({ daysAgo: i + 7, rmssd: 50 })
    );

    const wrapper = mount(LabInsights, {
      props: {
        measurements: [...recent, ...previous],
        latestAssessment: null,
      },
    });

    const card = wrapper.find('[data-testid="insight-card-rmssd-comparison"]');
    expect(card.exists()).toBe(true);
    expect(wrapper.text()).toContain('lower than your recent comparable measurements');
  });

  it('shows a neutral comparison when RMSSD is within ten percent', () => {
    const all = Array.from(
      { length: 14 },
      (_, i) => makeMeasurement({ daysAgo: i, rmssd: 35 + (i % 2) }) // tiny variation
    );

    const wrapper = mount(LabInsights, {
      props: {
        measurements: all,
        latestAssessment: null,
      },
    });

    const card = wrapper.find('[data-testid="insight-card-rmssd-comparison"]');
    expect(card.exists()).toBe(true);
    expect(wrapper.text()).toContain('close to your recent comparable measurements');
  });

  it('shows measurement streak with consecutive daily measurements', () => {
    // 5 consecutive days including today
    const measurements = Array.from({ length: 5 }, (_, i) => makeMeasurement({ daysAgo: i }));

    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: null },
    });

    const card = wrapper.find('[data-testid="insight-card-measurement-streak"]');
    expect(card.exists()).toBe(true);
    expect(wrapper.text()).toContain('5 days in a row');
  });

  it.each([
    // In most of the US, clocks went forward on 8 March 2026, so that day had 23 hours.
    ['across a clock change', new Date(2026, 2, 10, 9), [10, 9, 8, 7, 6]],
    ["before today's reading", new Date(2026, 2, 11, 7), [10, 9, 8, 7, 6]],
  ])('keeps the measurement streak %s', (_case, now, days) => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.useFakeTimers({ toFake: ['Date'], now });
    const measurements = days.map((day) =>
      makeMeasurement({ completedAt: new Date(2026, 2, day, 8) })
    );
    const wrapper = mount(LabInsights, { props: { measurements, latestAssessment: null } });

    expect(wrapper.text()).toContain('5 days in a row');
    vi.unstubAllEnvs();
  });

  it('ends the measurement streak after a missed day', () => {
    const measurements = [2, 3, 4].map((daysAgo) => makeMeasurement({ daysAgo }));
    const wrapper = mount(LabInsights, { props: { measurements, latestAssessment: null } });
    expect(wrapper.find('[data-testid="insight-card-measurement-streak"]').exists()).toBe(false);
  });

  it('does not show streak when days are not consecutive', () => {
    const measurements = [0, 2, 4, 6].map((daysAgo) => makeMeasurement({ daysAgo }));
    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: null },
    });

    expect(wrapper.find('[data-testid="insight-card-measurement-streak"]').exists()).toBe(false);
  });

  it('does not label the time with higher RMSSD as medically best', () => {
    const morningMeasurements = Array.from({ length: 8 }, (_, i) => {
      const completedAt = new Date();
      completedAt.setDate(completedAt.getDate() - i);
      completedAt.setHours(8, 0, 0, 0);
      return makeMeasurement({ rmssd: 50, completedAt });
    });
    const eveningMeasurements = Array.from({ length: 4 }, (_, i) => {
      const completedAt = new Date();
      completedAt.setDate(completedAt.getDate() - i - 8);
      completedAt.setHours(20, 0, 0, 0);
      return makeMeasurement({ rmssd: 30, completedAt });
    });

    const wrapper = mount(LabInsights, {
      props: {
        measurements: [...morningMeasurements, ...eveningMeasurements],
        latestAssessment: null,
      },
    });

    const card = wrapper.find('[data-testid="insight-card-best-time"]');
    expect(card.exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Best Time');
  });

  it('does not show best time of day with fewer than 10 measurements', () => {
    const measurements = Array.from({ length: 8 }, (_, i) => makeMeasurement({ daysAgo: i }));

    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: null },
    });

    expect(wrapper.find('[data-testid="insight-card-best-time"]').exists()).toBe(false);
  });

  it('shows the measurement streak without an assessment recommendation', () => {
    const measurements = Array.from({ length: 5 }, (_, i) => makeMeasurement({ daysAgo: i }));
    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: null },
    });
    expect(wrapper.get('[data-testid="insight-card-measurement-streak"]').text()).toContain(
      '5 days in a row'
    );
    expect(wrapper.find('[data-testid="insight-card-rf-recommendation"]').exists()).toBe(false);
  });

  it('describes eligible within-person comparisons without recovery or causation claims', () => {
    const measurements = [
      makeMeasurement({ daysAgo: 3, rmssd: 30 }),
      makeMeasurement({ daysAgo: 2, rmssd: 32 }),
      makeMeasurement({ daysAgo: 1, rmssd: 50 }),
    ];
    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: null },
    });

    expect(wrapper.find('[data-testid="insight-card-rmssd-comparison"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('higher than your recent comparable measurements');
    expect(wrapper.text()).toContain('same protocol, duration, sensor, and conditions');
    expect(wrapper.text()).not.toContain('recovery');
    expect(wrapper.text()).not.toContain('paying off');
    expect(wrapper.text()).not.toContain('Best Time');
  });

  it.each([
    { latest: 50, prior: 30, direction: 'higher' },
    { latest: 20, prior: 50, direction: 'lower' },
    { latest: 35, prior: 34, direction: 'close to' },
  ])('uses neutral styling when the latest value is $direction', ({ latest, prior }) => {
    const wrapper = mount(LabInsights, {
      props: {
        measurements: [
          makeMeasurement({ daysAgo: 3, rmssd: prior }),
          makeMeasurement({ daysAgo: 2, rmssd: prior }),
          makeMeasurement({ daysAgo: 1, rmssd: latest }),
        ],
        latestAssessment: null,
      },
    });

    const card = wrapper.get('[data-testid="insight-card-rmssd-comparison"]');
    expect(card.classes()).toContain('border-l-muted/50');
    expect(card.html()).toContain('text-muted');
    expect(card.html()).not.toContain('border-l-sage/50');
    expect(card.html()).not.toContain('border-l-sand/50');
  });

  it('does not generate a false comparison when older v2 readings precede a new v3 reading', () => {
    const mixedVersionMeasurements = [
      makeMeasurement({ daysAgo: 5, rmssd: 60, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 4, rmssd: 62, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 3, rmssd: 58, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 1, rmssd: 30, algorithmVersion: 3 }),
    ];

    const wrapper = mount(LabInsights, {
      props: { measurements: mixedVersionMeasurements, latestAssessment: null },
    });

    expect(wrapper.find('[data-testid="insight-card-rmssd-comparison"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="no-data-card"]').exists()).toBe(true);
  });

  it('compares only matching v3 readings once three v3 readings exist alongside older v2 readings', () => {
    const measurements = [
      makeMeasurement({ daysAgo: 6, rmssd: 65, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 5, rmssd: 65, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 3, rmssd: 30, algorithmVersion: 3 }),
      makeMeasurement({ daysAgo: 2, rmssd: 31, algorithmVersion: 3 }),
      makeMeasurement({ daysAgo: 1, rmssd: 30, algorithmVersion: 3 }),
    ];

    const wrapper = mount(LabInsights, {
      props: { measurements, latestAssessment: null },
    });

    expect(wrapper.find('[data-testid="no-data-card"]').exists()).toBe(false);
    const card = wrapper.get('[data-testid="insight-card-rmssd-comparison"]');
    expect(card.text()).toContain('close to your recent comparable measurements');
    expect(card.text()).not.toContain('lower than');
  });
});
