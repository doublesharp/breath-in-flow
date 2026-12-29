import { describe, it, expect, vi, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import HrvTrends from '../../src/components/HrvTrends.vue';
import type { HrvMeasurement } from '../../src/composables/useHrvStorage';

import { makeMeasurement } from './hrv/fixtures';
import { resizeCanvas } from './hrv/canvas';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const frequencyEligibility = {
  ...makeMeasurement().eligibility!,
  availableMetrics: [
    'average-pulse',
    'rmssd',
    'pnn50',
    'sdnn',
    'frequency-domain',
    'poincare',
  ] as NonNullable<HrvMeasurement['eligibility']>['availableMetrics'],
};

describe('HrvTrends', () => {
  it('labels phone measurements as average pulse rather than resting heart rate', () => {
    const wrapper = mount(HrvTrends, {
      props: { measurements: [makeMeasurement()] },
    });

    expect(wrapper.text()).toContain('Average pulse');
    expect(wrapper.text()).not.toContain('Resting Heart Rate');
  });

  it('offers the Quick Check until a measurement is saved', async () => {
    const wrapper = mount(HrvTrends, {
      props: { measurements: [] },
    });
    expect(wrapper.get('[data-testid="trends-empty"]').text()).toContain('2-minute Quick Check');
    expect(wrapper.text()).toContain('Repeat it under similar conditions');
    expect(wrapper.findAll('canvas')).toHaveLength(0);
    expect(wrapper.find('[data-testid="range-btn-7"]').exists()).toBe(false);

    await wrapper.setProps({ measurements: [makeMeasurement()] });
    await flushPromises();
    expect(wrapper.find('[data-testid="trends-empty"]').exists()).toBe(false);
    const context = wrapper
      .get<HTMLCanvasElement>('[data-testid="rmssd-canvas"]')
      .element.getContext('2d');
    expect(context?.fillText).toHaveBeenCalled();
  });

  it('offers four ranges and marks the one in use', () => {
    const wrapper = mount(HrvTrends, {
      props: { measurements: [makeMeasurement()] },
    });
    const buttons = wrapper.get('[data-testid="time-range-selector"]').findAll('button');
    expect(buttons.map((button) => button.text())).toEqual(['7 days', '30 days', '90 days', 'All']);
    expect(buttons.map((button) => button.attributes('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
      'false',
    ]);
  });

  it('adds a chart only once there is a reading for it', async () => {
    const chartIds = () =>
      wrapper
        .findAll('[data-testid$="-chart-container"]')
        .map((chart) => chart.attributes('data-testid')!.replace('-chart-container', ''));
    const quickCheck = makeMeasurement({ daysAgo: 1 });
    const wrapper = mount(HrvTrends, { props: { measurements: [quickCheck] } });
    expect(chartIds()).toEqual(['rmssd', 'hr']);

    await wrapper.setProps({
      measurements: [
        quickCheck,
        makeMeasurement({ type: 'full-analysis', daysAgo: 2, eligibility: frequencyEligibility }),
        makeMeasurement({ type: 'morning-readiness', daysAgo: 3 }),
      ],
    });
    expect(chartIds()).toEqual(['rmssd', 'hr', 'readiness', 'lf-power']);
  });

  it('provides screen-reader-accessible date, value, and metric data for every trend canvas', () => {
    const fullAnalysis = makeMeasurement({
      id: 'full-analysis',
      type: 'full-analysis',
      startedAt: new Date(2026, 6, 18, 11, 55),
      completedAt: new Date(2026, 6, 18, 12),
      eligibility: frequencyEligibility,
    });
    const morningReadiness = makeMeasurement({
      id: 'morning-readiness',
      type: 'morning-readiness',
      startedAt: new Date(2026, 6, 17, 11, 55),
      completedAt: new Date(2026, 6, 17, 12),
    });
    const wrapper = mount(HrvTrends, {
      props: { measurements: [fullAnalysis, morningReadiness], days: 0 },
    });

    const alternatives = [
      {
        canvasTestId: 'rmssd-canvas',
        tableId: 'rmssd-trend-data',
        metric: 'RMSSD (ms)',
        date: '2026-07-18',
        value: '35 ms',
      },
      {
        canvasTestId: 'lf-power-canvas',
        tableId: 'lf-power-trend-data',
        metric: 'LF share (%)',
        date: '2026-07-18',
        value: '60.0 %',
      },
      {
        canvasTestId: 'hr-canvas',
        tableId: 'hr-trend-data',
        metric: 'Average pulse (BPM)',
        date: '2026-07-18',
        value: '67 BPM',
      },
      {
        canvasTestId: 'readiness-canvas',
        tableId: 'readiness-trend-data',
        metric: 'Morning Readiness RMSSD (ms)',
        date: '2026-07-17',
        value: '35 ms',
      },
    ];

    for (const alternative of alternatives) {
      expect(
        wrapper.get(`[data-testid="${alternative.canvasTestId}"]`).attributes('aria-describedby')
      ).toBe(alternative.tableId);
      const table = wrapper.get(`#${alternative.tableId}`);
      expect(table.element.tagName).toBe('TABLE');
      // Hiding the table itself leaves it at full width, which widens the page on a narrow phone.
      expect(table.classes()).not.toContain('sr-only');
      expect(table.element.parentElement?.className).toBe('sr-only');
      expect(table.get('thead').text()).toContain(alternative.metric);
      expect(table.get('tbody').text()).toContain(alternative.date);
      expect(table.get('tbody').text()).toContain(alternative.value);
    }
  });

  it.each([
    ['one late reading', [new Date(2026, 6, 18, 23, 30)], ['7/18']],
    ['one early reading', [new Date(2026, 6, 18, 6)], ['7/18']],
    ['two readings on one day', [new Date(2026, 6, 18, 7), new Date(2026, 6, 18, 21)], ['7/18']],
    [
      'readings across the end of daylight saving time',
      [new Date(2026, 9, 30, 8), new Date(2026, 10, 3, 8)],
      ['10/31', '11/1', '11/2', '11/3'],
    ],
  ])('labels %s with local dates on the axis and in the table', async (_case, dates, labels) => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    const { DateTimeFormat } = Intl;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (_locale, options) {
      return new DateTimeFormat('en-US', options);
    } as typeof Intl.DateTimeFormat);
    const measurements = dates.map((completedAt) => makeMeasurement({ completedAt }));
    const wrapper = mount(HrvTrends, { props: { measurements, days: 0 } });
    await flushPromises();

    const context = wrapper
      .get<HTMLCanvasElement>('[data-testid="rmssd-canvas"]')
      .element.getContext('2d')!;
    const axisDates = vi
      .mocked(context.fillText)
      .mock.calls.map(([text]) => text)
      .filter((text) => text.includes('/'));
    expect([...new Set(axisDates)]).toEqual(labels);

    const localDay = (date: Date) =>
      `2026-${date.getMonth() + 1}-${date.getDate()}`.replace(/-(\d)\b/g, '-0$1');
    expect(wrapper.findAll('#rmssd-trend-data time').map((time) => time.text())).toEqual(
      dates.map(localDay)
    );
  });

  it('writes axis dates in the order the device uses', async () => {
    const { DateTimeFormat } = Intl;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (_locale, options) {
      return new DateTimeFormat('en-GB', options);
    } as typeof Intl.DateTimeFormat);
    const wrapper = mount(HrvTrends, {
      props: {
        measurements: [makeMeasurement({ completedAt: new Date(2026, 6, 18, 6) })],
        days: 0,
      },
    });
    await flushPromises();

    const context = wrapper
      .get<HTMLCanvasElement>('[data-testid="rmssd-canvas"]')
      .element.getContext('2d')!;
    const labels = vi.mocked(context.fillText).mock.calls.map(([text]) => text);
    expect(labels).toContain('18/07');
    expect(labels).not.toContain('7/18');
  });

  it('thins the date labels so that a long history stays readable on a phone', async () => {
    const width = 300;
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width,
      height: 160,
    } as DOMRect);
    const measurements = Array.from({ length: 24 }, (_, month) =>
      makeMeasurement({ completedAt: new Date(2025, month, 5, 8) })
    );
    const wrapper = mount(HrvTrends, { props: { measurements, days: 0 } });
    await flushPromises();

    const context = wrapper
      .get<HTMLCanvasElement>('[data-testid="rmssd-canvas"]')
      .element.getContext('2d')!;
    const calls = vi.mocked(context.fillText).mock.calls.filter(([text]) => text.includes('/'));
    const positions = [...new Set(calls.map(([, x]) => Math.round(x)))];
    expect(positions.length).toBeGreaterThan(2);
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i] - positions[i - 1]).toBeGreaterThanOrEqual(36);
    }
  });

  it('redraws at the new size when the window is resized', async () => {
    const wrapper = mount(HrvTrends, { props: { measurements: [makeMeasurement()] } });
    await flushPromises();
    const canvas = wrapper.get<HTMLCanvasElement>('[data-testid="rmssd-canvas"]').element;
    const { arc } = canvas.getContext('2d')!;
    expect(vi.mocked(arc).mock.calls.at(-1)?.slice(0, 2)).toEqual([213, 93]);
    await resizeCanvas(canvas);
    expect(vi.mocked(arc).mock.calls.at(-1)?.slice(0, 2)).toEqual([263, 143]);
  });

  it('shows distinct pulse labels even when all readings are the same', () => {
    const wrapper = mount(HrvTrends, { props: { measurements: [makeMeasurement()] } });
    const canvas = wrapper.get<HTMLCanvasElement>('[data-testid="hr-canvas"]').element;
    const labels = vi
      .mocked(canvas.getContext('2d')!.fillText)
      .mock.calls.filter(([, x]) => x === 36)
      .map(([text]) => text);
    expect(labels).toEqual(['66', '67', '68']);
  });

  it('explains why saved readings cannot be plotted and omits the range selector', () => {
    const excluded = makeMeasurement();
    excluded.eligibility!.warnings = ['elevated-artifacts'];
    const wrapper = mount(HrvTrends, { props: { measurements: [excluded] } });
    expect(wrapper.text()).toContain('Recent results');
    expect(wrapper.text()).toContain('clear pulse data');
    expect(wrapper.find('[data-testid="time-range-selector"]').exists()).toBe(false);
    expect(wrapper.find('canvas').exists()).toBe(false);
  });

  it('includes today and six earlier local days throughout the day, including after remount', () => {
    const measurements = [
      new Date(2026, 6, 16, 12),
      new Date(2026, 6, 17),
      new Date(2026, 6, 23),
      new Date(2026, 6, 24),
    ].map((completedAt) => makeMeasurement({ completedAt }));
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const hour of [0, 18]) {
      vi.setSystemTime(new Date(2026, 6, 23, hour));
      const wrapper = mount(HrvTrends, { props: { measurements, days: 7 } });
      expect(wrapper.findAll('#rmssd-trend-data time').map((time) => time.text())).toEqual([
        '2026-07-17',
        '2026-07-23',
      ]);
      wrapper.unmount();
    }
  });

  it('shows one empty message per chart when the filtered range has no measurements', async () => {
    const measurements = [makeMeasurement({ daysAgo: 60 })];
    const wrapper = mount(HrvTrends, {
      props: { measurements },
    });
    await flushPromises();
    const charts = wrapper.findAll('[data-testid$="chart-container"]');
    expect(charts).toHaveLength(2);
    for (const chart of charts) {
      expect(chart.text().match(/No readings in this range/g)).toHaveLength(1);
    }
    const context = wrapper.get('canvas').element.getContext('2d');
    expect(context?.fillText).not.toHaveBeenCalled();
  });

  it('counts only the readings in the chosen range', async () => {
    const measurements = [
      makeMeasurement({ daysAgo: 5 }),
      makeMeasurement({ daysAgo: 20 }),
      makeMeasurement({ daysAgo: 60 }),
    ];
    const wrapper = mount(HrvTrends, { props: { measurements } });
    const count = () => wrapper.get('[data-testid="rmssd-comparable-count"]').text();
    expect(count()).toBe('2 Quick Check readings');

    await wrapper.get('[data-testid="range-btn-7"]').trigger('click');
    expect(count()).toBe('1 Quick Check reading');
    await wrapper.get('[data-testid="range-btn-0"]').trigger('click');
    expect(count()).toBe('3 Quick Check readings');
  });

  it('shows the reading under the finger, and keeps it up after the finger lifts', async () => {
    const reading = (daysAgo: number, rmssd: number) => makeMeasurement({ daysAgo, rmssd });
    const wrapper = mount(HrvTrends, {
      props: { measurements: [reading(1, 52), reading(6, 41), reading(3, 47)] },
    });
    await flushPromises();
    const chart = wrapper.get('[data-testid="rmssd-chart-container"]');
    const readout = () => wrapper.get('[data-testid="rmssd-readout"]').text();
    expect(readout()).toBe('52 ms');
    expect(chart.text()).toContain('Latest');

    // happy-dom takes no pointer position, so set it on the event.
    const point = (type: string, offsetX: number, pointerType: string) => {
      const event = new Event(type);
      Object.assign(event, { offsetX, pointerType });
      chart.get('canvas').element.dispatchEvent(event);
      return wrapper.vm.$nextTick();
    };
    await point('pointerdown', 40, 'touch');
    expect(readout()).toBe('41 ms');
    expect(chart.text()).not.toContain('Latest');
    await point('pointerleave', 0, 'touch');
    expect(readout()).toBe('41 ms');

    await point('pointermove', 5_000, 'mouse');
    expect(readout()).toBe('52 ms');
    await point('pointermove', 40, 'mouse');
    await point('pointerleave', 0, 'mouse');
    expect(readout()).toBe('52 ms');
    expect(chart.text()).toContain('Latest');

    await point('pointerdown', 40, 'touch');
    await wrapper.get('[data-testid="range-btn-90"]').trigger('click');
    expect(readout()).toBe('52 ms');
  });

  it('adds an average line and its legend after seven readings', async () => {
    const measurements = [10, 20, 30, 40, 50, 60, 70, 80].map((rmssd, day) =>
      makeMeasurement({ daysAgo: 7 - day, rmssd })
    );
    const wrapper = mount(HrvTrends, { props: { measurements: measurements.slice(0, 6) } });
    const chart = wrapper.get('[data-testid="rmssd-chart-container"]');
    const ctx = chart.get('canvas').element.getContext('2d')!;
    expect(chart.text()).not.toContain('Average of the last');
    expect(ctx.setLineDash).not.toHaveBeenCalled();
    await wrapper.setProps({ measurements: measurements.slice(0, 7) });
    expect(chart.text()).toContain('Average of the last 7 readings');
    await wrapper.setProps({ measurements });
    expect(vi.mocked(ctx.setLineDash).mock.calls.slice(-2)).toEqual([[[6, 3]], [[]]]);
    const y = (value: number) => 172 - ((value - 3) / 84) * 158;
    expect(vi.mocked(ctx.moveTo).mock.calls.at(-1)?.[1]).toBeCloseTo(y(10));
    const averages = vi
      .mocked(ctx.lineTo)
      .mock.calls.slice(-7)
      .map(([, at]) => at);
    expect(averages).toEqual([15, 20, 25, 30, 35, 40, 50].map((value) => expect.closeTo(y(value))));
  });

  it('gives morning readings their own chart unless the first chart already shows them', async () => {
    const morning = [
      makeMeasurement({ type: 'morning-readiness', daysAgo: 3 }),
      makeMeasurement({ type: 'morning-readiness', daysAgo: 2 }),
    ];
    const wrapper = mount(HrvTrends, {
      props: { measurements: [...morning, makeMeasurement({ daysAgo: 1 })] },
    });
    expect(wrapper.get('[data-testid="readiness-comparable-count"]').text()).toBe(
      '2 Morning Readiness readings'
    );

    await wrapper.setProps({ measurements: morning });
    expect(wrapper.find('[data-testid="readiness-chart-container"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="rmssd-comparable-count"]').text()).toBe(
      '2 Morning Readiness readings'
    );
  });

  it('uses within-person comparison guidance without generic targets or recovery claims', () => {
    const wrapper = mount(HrvTrends, {
      props: {
        measurements: [
          makeMeasurement({ daysAgo: 3 }),
          makeMeasurement({ daysAgo: 2 }),
          makeMeasurement({ daysAgo: 1 }),
        ],
      },
    });

    expect(wrapper.text()).toContain('same protocol, duration, sensor, and conditions');
    expect(wrapper.text()).not.toContain('Target:');
    expect(wrapper.text()).not.toContain('Lower = better recovery');
    expect(wrapper.text()).not.toContain('training effect');
  });

  it('keeps independent LF and morning series when a newer quick check exists', () => {
    const measurements = [
      makeMeasurement({ type: 'full-analysis', daysAgo: 5, eligibility: frequencyEligibility }),
      makeMeasurement({ type: 'full-analysis', daysAgo: 4, eligibility: frequencyEligibility }),
      makeMeasurement({ type: 'morning-readiness', daysAgo: 3 }),
      makeMeasurement({ type: 'morning-readiness', daysAgo: 2 }),
      makeMeasurement({ type: 'quick-check', daysAgo: 0 }),
    ];

    const wrapper = mount(HrvTrends, { props: { measurements, days: 0 } });

    expect(wrapper.get('[data-testid="rmssd-comparable-count"]').text()).toBe(
      '1 Quick Check reading'
    );
    expect(wrapper.get('[data-testid="lf-power-comparable-count"]').text()).toBe(
      '2 Full Analysis readings'
    );
    expect(wrapper.get('[data-testid="readiness-comparable-count"]').text()).toBe(
      '2 Morning Readiness readings'
    );
  });

  it('separates average pulse when a reading uses the corrected sensor timing', () => {
    const measurements = [2, 3, 4].map((algorithmVersion) =>
      makeMeasurement({
        id: String(algorithmVersion),
        daysAgo: 5 - algorithmVersion,
        algorithmVersion,
        eligibility: { ...frequencyEligibility, availableMetrics: ['average-pulse'] },
      })
    );
    const wrapper = mount(HrvTrends, { props: { measurements, days: 30 } });
    expect(wrapper.get('[data-testid="hr-comparable-count"]').text()).toMatch(/^1 /);
    expect(wrapper.get('[data-testid="algorithm-version-notice"]').text()).toContain(
      'Average pulse'
    );
  });

  it('isolates RMSSD and LF share by algorithmVersion while keeping average pulse continuous', () => {
    const measurements = [
      makeMeasurement({
        id: 'v2-older',
        type: 'full-analysis',
        daysAgo: 10,
        algorithmVersion: 2,
        eligibility: frequencyEligibility,
      }),
      makeMeasurement({
        id: 'v2-recent',
        type: 'full-analysis',
        daysAgo: 5,
        algorithmVersion: 2,
        eligibility: frequencyEligibility,
      }),
      makeMeasurement({
        id: 'v3-latest',
        type: 'full-analysis',
        daysAgo: 1,
        algorithmVersion: 3,
        eligibility: frequencyEligibility,
      }),
    ];

    const wrapper = mount(HrvTrends, { props: { measurements, days: 30 } });

    const count = (chart: string) =>
      wrapper.get(`[data-testid="${chart}-comparable-count"]`).text();
    expect(count('rmssd')).toBe('1 Full Analysis reading');
    expect(count('lf-power')).toBe('1 Full Analysis reading');
    expect(count('hr')).toBe('3 Full Analysis readings');
    expect(wrapper.get('[data-testid="comparison-guidance"]').text()).toBe(
      'Compare readings collected with the same protocol, duration, sensor, and conditions.'
    );

    const notice = wrapper.find('[data-testid="algorithm-version-notice"]');
    expect(notice.exists()).toBe(true);
    expect(notice.text()).toContain('pulse-timing version');
    expect(notice.text()).not.toContain('Average pulse');
  });

  it('shows the algorithm version notice only when excluded readings fall within the selected range', async () => {
    const measurements = [
      makeMeasurement({ id: 'v2-older', daysAgo: 20, algorithmVersion: 2 }),
      makeMeasurement({ id: 'v3-recent', daysAgo: 2, algorithmVersion: 3 }),
    ];

    const wrapper = mount(HrvTrends, { props: { measurements, days: 30 } });
    expect(wrapper.find('[data-testid="algorithm-version-notice"]').exists()).toBe(true);

    await wrapper.get('[data-testid="range-btn-7"]').trigger('click');
    expect(wrapper.find('[data-testid="algorithm-version-notice"]').exists()).toBe(false);

    await wrapper.get('[data-testid="range-btn-0"]').trigger('click');
    expect(wrapper.find('[data-testid="algorithm-version-notice"]').exists()).toBe(true);
  });

  it('shows the algorithm version notice when only morning protocol RMSSD has separated versions', () => {
    const measurements = [
      makeMeasurement({
        id: 'morning-v2',
        type: 'morning-readiness',
        daysAgo: 10,
        algorithmVersion: 2,
      }),
      makeMeasurement({
        id: 'morning-v3',
        type: 'morning-readiness',
        daysAgo: 5,
        algorithmVersion: 3,
      }),
      makeMeasurement({
        id: 'quick-v3',
        type: 'quick-check',
        daysAgo: 1,
        algorithmVersion: 3,
      }),
    ];

    const wrapper = mount(HrvTrends, { props: { measurements, days: 30 } });

    expect(wrapper.get('[data-testid="readiness-comparable-count"]').text()).toBe(
      '1 Morning Readiness reading'
    );
    expect(wrapper.find('[data-testid="algorithm-version-notice"]').exists()).toBe(true);
  });

  it('hides the algorithm version notice when all readings match version or differ by protocol', () => {
    const sameVersionWrapper = mount(HrvTrends, {
      props: {
        measurements: [
          makeMeasurement({ daysAgo: 5, algorithmVersion: 3 }),
          makeMeasurement({ daysAgo: 1, algorithmVersion: 3 }),
        ],
        days: 30,
      },
    });
    expect(sameVersionWrapper.find('[data-testid="algorithm-version-notice"]').exists()).toBe(
      false
    );

    const differentProtocolWrapper = mount(HrvTrends, {
      props: {
        measurements: [
          makeMeasurement({ type: 'full-analysis', daysAgo: 5, algorithmVersion: 2 }),
          makeMeasurement({ type: 'quick-check', daysAgo: 1, algorithmVersion: 3 }),
        ],
        days: 30,
      },
    });
    expect(differentProtocolWrapper.find('[data-testid="algorithm-version-notice"]').exists()).toBe(
      false
    );
  });
});
