import { afterEach, describe, it, expect, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import LabInsights from '../../src/components/LabInsights.vue';
import type { HrvMeasurement } from '../../src/composables/useHrvStorage';

import { makeMeasurement } from './hrv/fixtures';

enableAutoUnmount(afterEach);

const show = (measurements: HrvMeasurement[]) => mount(LabInsights, { props: { measurements } });
const card = (wrapper: ReturnType<typeof show>, id: string) =>
  wrapper.find(`[data-testid="insight-card-${id}"]`);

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
        `Your latest eligible Quick Check measured ${latest.toFixed(1)} ms, ${comparison} the average of your 2 earlier comparable readings.`
      );
      // The same color each time: neither direction is good or bad on its own.
      expect(insight.get('svg').classes()).toContain('text-muted');
      expect(wrapper.text()).not.toMatch(/recovery|paying off|best time/i);
      expect(card(wrapper, 'getting-started').exists()).toBe(false);
    }
  );

  it('identifies the eligible result when a newer reading is excluded', () => {
    const excluded = makeMeasurement({ rmssd: 110 });
    excluded.eligibility!.warnings = ['elevated-artifacts'];
    const wrapper = show([
      excluded,
      makeMeasurement({ daysAgo: 1, rmssd: 60 }),
      makeMeasurement({ daysAgo: 45, rmssd: 80 }),
      makeMeasurement({ daysAgo: 90, rmssd: 80 }),
    ]);
    expect(card(wrapper, 'rmssd-comparison').text()).toContain(
      'Your latest eligible Quick Check measured 60.0 ms, lower than the average of your 2 earlier comparable readings.'
    );
  });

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
      'close to the average of your 2 earlier comparable readings'
    );
  });

  it('recomputes the streak when the local day advances on visibilitychange', async () => {
    vi.useFakeTimers({ now: new Date(2026, 6, 20, 23, 0), toFake: ['Date'] });
    try {
      const wrapper = show([makeMeasurement({ daysAgo: 1 }), makeMeasurement({ daysAgo: 0 })]);
      expect(card(wrapper, 'measurement-streak').exists()).toBe(true);

      // Advance two days so the streak is now broken.
      vi.setSystemTime(new Date(2026, 6, 22, 9, 0));
      document.dispatchEvent(new Event('visibilitychange'));
      await wrapper.vm.$nextTick();
      expect(card(wrapper, 'measurement-streak').exists()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
