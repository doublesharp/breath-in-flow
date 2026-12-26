import { afterEach, describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import LabInsights from '../../src/components/LabInsights.vue';
import type { HrvMeasurement } from '../../src/composables/useHrvStorage';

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

const show = (measurements: HrvMeasurement[]) => mount(LabInsights, { props: { measurements } });
const card = (wrapper: ReturnType<typeof show>, id: string) =>
  wrapper.find(`[data-testid="insight-card-${id}"]`);

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('LabInsights', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([0, 2])('explains what comes next with %i readings', (count) => {
    const wrapper = show(
      Array.from({ length: count }, (_, i) => makeMeasurement({ daysAgo: i + 1 }))
    );
    expect(card(wrapper, 'getting-started').text()).toContain('After three comparable readings');
    expect(card(wrapper, 'rmssd-comparison').exists()).toBe(false);
  });

  it.each([
    { latest: 50, prior: 30, comparison: 'higher than' },
    { latest: 20, prior: 50, comparison: 'lower than' },
    { latest: 35, prior: 34, comparison: 'close to' },
  ])(
    'says when the latest RMSSD is $comparison earlier readings, without judging it',
    ({ latest, prior, comparison }) => {
      const wrapper = show([
        makeMeasurement({ daysAgo: 3, rmssd: prior }),
        makeMeasurement({ daysAgo: 2, rmssd: prior }),
        makeMeasurement({ daysAgo: 1, rmssd: latest }),
      ]);

      const insight = card(wrapper, 'rmssd-comparison');
      expect(insight.text()).toContain(
        `Your latest RMSSD was ${comparison} your recent comparable readings.`
      );
      // The same color each time: neither direction is good or bad on its own.
      expect(insight.get('svg').classes()).toContain('text-muted');
      expect(wrapper.text()).not.toMatch(/recovery|paying off|best time/i);
      expect(card(wrapper, 'getting-started').exists()).toBe(false);
    }
  );

  it('counts consecutive days with a reading', () => {
    const wrapper = show(Array.from({ length: 5 }, (_, i) => makeMeasurement({ daysAgo: i })));
    expect(card(wrapper, 'measurement-streak').text()).toContain('5 days in a row');
  });

  it.each([
    // In most of the US, clocks went forward on 8 March 2026, so that day had 23 hours.
    ['across a clock change', new Date(2026, 2, 10, 9), [10, 9, 8, 7, 6]],
    ["before today's reading", new Date(2026, 2, 11, 7), [10, 9, 8, 7, 6]],
  ])('keeps the measurement streak %s', (_case, now, days) => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.useFakeTimers({ toFake: ['Date'], now });
    const wrapper = show(
      days.map((day) => makeMeasurement({ completedAt: new Date(2026, 2, day, 8) }))
    );

    expect(wrapper.text()).toContain('5 days in a row');
    vi.unstubAllEnvs();
  });

  it.each([
    ['after a missed day', [2, 3, 4]],
    ['when days are not consecutive', [0, 2, 4, 6]],
  ])('shows no streak %s', (_case, days) => {
    const wrapper = show(days.map((daysAgo) => makeMeasurement({ daysAgo })));
    expect(card(wrapper, 'measurement-streak').exists()).toBe(false);
  });

  it('does not generate a false comparison when older v2 readings precede a new v3 reading', () => {
    const wrapper = show([
      makeMeasurement({ daysAgo: 5, rmssd: 60, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 4, rmssd: 62, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 3, rmssd: 58, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 1, rmssd: 30, algorithmVersion: 3 }),
    ]);

    expect(card(wrapper, 'rmssd-comparison').exists()).toBe(false);
    expect(card(wrapper, 'getting-started').exists()).toBe(true);
  });

  it('compares only matching v3 readings once three v3 readings exist alongside older v2 readings', () => {
    const wrapper = show([
      makeMeasurement({ daysAgo: 6, rmssd: 65, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 5, rmssd: 65, algorithmVersion: 2 }),
      makeMeasurement({ daysAgo: 3, rmssd: 30, algorithmVersion: 3 }),
      makeMeasurement({ daysAgo: 2, rmssd: 31, algorithmVersion: 3 }),
      makeMeasurement({ daysAgo: 1, rmssd: 30, algorithmVersion: 3 }),
    ]);

    expect(card(wrapper, 'rmssd-comparison').text()).toContain(
      'close to your recent comparable readings'
    );
  });
});
