import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { enableAutoUnmount, shallowMount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bar, Line } from 'vue-chartjs';
import type { ExtendedHoldType, Session } from '@breath-in-flow/shared';
import { chartColors, paperChartColors } from '@/components/charts/chartColors';
import HoldTimeChart from '@/components/charts/HoldTimeChart.vue';
import SessionsPerWeekChart from '@/components/charts/SessionsPerWeekChart.vue';
import StressChart from '@/components/charts/StressChart.vue';
import type { StressDataPoint } from '@/services/wearables/types';

vi.mock('vue-chartjs', () => ({
  Bar: { name: 'Bar', render: () => null },
  Line: { name: 'Line', render: () => null },
}));

enableAutoUnmount(afterEach);

type HoldInput = [duration: number, type?: ExtendedHoldType];

function makeSession(id: string, startedAt: Date, holds: HoldInput[] = []): Session {
  return {
    id,
    configId: 'config',
    configSnapshot: {} as Record<string, unknown>,
    status: 'COMPLETED',
    sets: holds.map(([actualDuration, type = 'EXHALE'], index) => ({
      setNumber: index + 1,
      completedRepetitions: 1,
      startedAt,
      extendedHolds: [
        {
          completedAt: new Date(+startedAt + (index + 1) * 60_000),
          actualDuration,
          type,
          mode: 'TOLERANCE',
        },
      ],
    })),
    targetSets: 1,
    completedSets: 1,
    startedAt,
    completedAt: startedAt,
  } as unknown as Session;
}

function makeStressPoint(value: number, timestamp: string): StressDataPoint {
  return { value, timestamp: new Date(timestamp), source: 'test' };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Chart.js options are too deep to type usefully here. */
const chartProps = (wrapper: VueWrapper<any>, chart: typeof Bar | typeof Line) =>
  wrapper.getComponent(chart as any).vm.$attrs as { data: any; options: any; plugins: any[] };

function drawPlugin(plugin: any, points: { x: number; y: number }[][]) {
  const ctx = { save: vi.fn(), restore: vi.fn(), fillText: vi.fn() };
  plugin.afterDatasetsDraw({ ctx, getDatasetMeta: (index: number) => ({ data: points[index] }) });
  return ctx.fillText.mock.calls;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const spaced = (text: string) => text.replace(/\s+/g, ' ').trim();
const holdRows = (wrapper: VueWrapper) =>
  wrapper
    .findAll('tbody tr')
    .map((row) => [row.get('th').text(), ...row.findAll('td').map((cell) => spaced(cell.text()))]);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 5, 24, 12), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('chart colors', () => {
  it('match the tokens the rest of each surface uses', () => {
    const tokens = (file: string, selector: string) => {
      const css = readFileSync(resolve(__dirname, '../../src', file), 'utf8');
      const block = css.slice(
        css.indexOf(`${selector} {`),
        css.indexOf('\n}', css.indexOf(`${selector} {`))
      );
      return Object.fromEntries(
        [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value])
      );
    };
    const dark = tokens('style.css', ':root');
    expect(chartColors).toEqual({
      inset: dark['surface-inset'],
      primary: dark['text-primary'],
      muted: dark['text-muted'],
      sage: dark['accent-sage'],
      clay: dark['accent-clay'],
      lineSubtle: dark['line-subtle'],
      lineStrong: dark['line-strong'],
    });

    const paper = tokens('flow.css', '.flow-paper');
    expect(paperChartColors).toMatchObject({
      card: paper['surface-card'],
      primary: tokens('flow.css', ':root').ink,
      muted: paper['text-muted'],
      sage: paper['accent-sage'],
      lineSubtle: paper['line-subtle'],
      lineStrong: paper['line-strong'],
    });
  });
});

describe('HoldTimeChart.vue', () => {
  it('says so when the period has no holds', () => {
    const wrapper = shallowMount(HoldTimeChart, {
      props: { sessions: [makeSession('steady', new Date(2026, 5, 1))] },
    });
    expect(wrapper.text()).toContain('No breath holds in this period.');
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it.each([
    [0, '0s'],
    [30.4, '30s'],
    [59.5, '1m 0s'],
    [60, '1m 0s'],
    [119.5, '2m 0s'],
    [125.4, '2m 5s'],
  ])('rounds a hold of %s seconds to %s', (duration, expected) => {
    const wrapper = shallowMount(HoldTimeChart, {
      props: { sessions: [makeSession('hold', new Date(2026, 5, 1), [[duration]])] },
    });
    expect(holdRows(wrapper)).toEqual([['Exhale', expected, expected, '–']]);
  });

  it('gives each hold type its own line, summary, and place in the list', () => {
    const sessions = [
      makeSession('steady', new Date(2025, 0, 4, 9)),
      makeSession('second', new Date(2025, 0, 3, 9), [[30, 'INHALE']]),
      makeSession('first', new Date(2025, 0, 1, 9), [
        [10, 'INHALE'],
        [20, 'EXHALE'],
      ]),
    ];
    const wrapper = shallowMount(HoldTimeChart, {
      props: { sessions },
      global: { stubs: { FlowIcon: true } },
    });

    expect(holdRows(wrapper)).toEqual([
      ['Exhale', '20s', '20s', '–'],
      ['Inhale', '20s', '30s', 'Up 20s'],
    ]);
    const { data, options } = chartProps(wrapper, Line);
    expect(data).toMatchObject({
      labels: ['Jan 1', 'Jan 1', 'Jan 3'],
      datasets: [
        {
          label: 'Exhale',
          data: [null, 20, null],
          pointStyle: 'circle',
          borderColor: paperChartColors.exhale,
        },
        {
          label: 'Inhale',
          data: [10, null, 30],
          pointStyle: 'triangle',
          borderColor: paperChartColors.inhale,
        },
      ],
    });
    expect(
      wrapper
        .get('[aria-label="Breath hold values"]')
        .findAll('li')
        .map((item) => item.text())
    ).toEqual([
      'Jan 1, 2025 · Inhale hold · 10s',
      'Jan 1, 2025 · Exhale hold · 20s',
      'Jan 3, 2025 · Inhale hold · 30s',
    ]);
    // The session without a hold isn't counted.
    expect(wrapper.get('figcaption').text()).toContain('Holds from 2 sessions.');

    const xScale = { ticks: [{ value: 0 }, { value: 1 }, { value: 2 }] };
    options.scales.x.afterBuildTicks(xScale);
    expect(xScale.ticks).toEqual([{ value: 0 }, { value: 2 }]);
    const { title, label } = options.plugins.tooltip.callbacks;
    expect(title([{ dataIndex: 1 }])).toBe('20s');
    expect(spaced(label({ dataIndex: 1 }))).toBe('Exhale hold · Jan 1, 9:02 AM');
    expect(options.scales.y.ticks.callback(40)).toBe('40s');
  });

  it('labels a middle date when the first, middle, and last days differ', () => {
    const sessions = [1, 2, 3].map((day) =>
      makeSession(`day-${day}`, new Date(2026, 5, day), [[20]])
    );
    const { options } = chartProps(shallowMount(HoldTimeChart, { props: { sessions } }), Line);
    const xScale = { ticks: [{ value: 0 }, { value: 1 }, { value: 2 }] };
    options.scales.x.afterBuildTicks(xScale);
    expect(xScale.ticks).toHaveLength(3);
  });

  it.each([
    [[10, 20], 'Up 10s'],
    [[20, 10], 'Down 10s'],
    [[10, 10], 'Steady'],
    [[20.0371, 20], 'Steady'],
    [[10, 15, 20], 'Up 10s'],
    [[10, 20, 30, 40], 'Up 20s'],
    [[10, 11, 12, 28, 29, 30], 'Up 18s'],
    [[90, 10], 'Down 1m 20s'],
    [[10, 10, 10, 11], 'Up 1s'],
    [[11, 10, 10, 10], 'Down 1s'],
    [[10, 11, 12, 80, 5, 28, 29, 30], 'Up 18s'],
  ])('compares the earliest and latest of %j', (durations, expected) => {
    const session = makeSession(
      'holds',
      new Date(2026, 0, 1),
      durations.map((duration): HoldInput => [duration])
    );
    const wrapper = shallowMount(HoldTimeChart, { props: { sessions: [session] } });
    expect(spaced(wrapper.get('[data-testid="hold-change"]').text())).toBe(expected);
  });

  it('drops the points once they would touch', () => {
    const holds = (count: number) =>
      Array.from({ length: count }, (_, index): HoldInput => [20 + index]);
    const radius = (count: number) => {
      const sessions = [makeSession('many', new Date(2026, 5, 1), holds(count))];
      return chartProps(shallowMount(HoldTimeChart, { props: { sessions } }), Line).data.datasets[0]
        .pointRadius;
    };
    expect(radius(40)).toBeGreaterThan(0);
    expect(radius(41)).toBe(0);
  });

  it('writes the latest value at the end of each line without overlapping them', () => {
    const session = makeSession('mixed', new Date(2026, 5, 1), [
      [40, 'EXHALE'],
      [38, 'INHALE'],
    ]);
    const { plugins, options } = chartProps(
      shallowMount(HoldTimeChart, { props: { sessions: [session] } }),
      Line
    );
    const at = (x: number, y: number) => ({ x, y });
    expect(options.layout.padding.right).toBe(34);
    expect(drawPlugin(plugins[0], [[at(50, 100)], [at(0, 0), at(90, 104)]])).toEqual([
      ['40s', 61, 94],
      ['38s', 101, 110],
    ]);
    expect(drawPlugin(plugins[0], [[at(50, 60)], [at(0, 0), at(90, 104)]])).toEqual([
      ['40s', 61, 60],
      ['38s', 101, 104],
    ]);
  });
});

describe('SessionsPerWeekChart.vue', () => {
  const sessions = [
    makeSession('this-week-1', new Date(2026, 5, 22, 9)),
    makeSession('this-week-2', new Date(2026, 5, 24, 9)),
    makeSession('last-week', new Date(2026, 5, 17, 9)),
    makeSession('too-old', new Date(2026, 2, 1, 9)),
  ];

  it('counts sessions by Monday-based week and highlights the current one', () => {
    const wrapper = shallowMount(SessionsPerWeekChart, { props: { sessions } });
    expect(spaced(wrapper.get('.chart-summary').text())).toBe(
      '2 this week · 0.4 a week on average'
    );
    expect(wrapper.findAll('li').map((item) => item.text())).toEqual([
      'May 4: 0 sessions',
      'May 11: 0 sessions',
      'May 18: 0 sessions',
      'May 25: 0 sessions',
      'Jun 1: 0 sessions',
      'Jun 8: 0 sessions',
      'Jun 15: 1 session',
      'This week: 2 sessions',
    ]);

    const { data, options, plugins } = chartProps(wrapper, Bar);
    expect(wrapper.findComponent(Line).exists()).toBe(false);
    const [bars] = data.datasets;
    expect(bars.data).toEqual([0, 0, 0, 0, 0, 0, 1, 2]);
    expect(new Set(bars.backgroundColor.slice(0, 7))).toEqual(new Set([paperChartColors.quiet]));
    expect(bars.backgroundColor[7]).toBe(paperChartColors.sage);

    for (const [maxWidth, expected] of [
      [170, [0, 7]],
      [280, [0, 2, 5, 7]],
      [512, [0, 1, 2, 3, 4, 5, 6, 7]],
    ] as const) {
      const xScale = { maxWidth, ticks: Array.from({ length: 8 }, (_, value) => ({ value })) };
      options.scales.x.afterBuildTicks(xScale);
      expect(xScale.ticks.map(({ value }) => value)).toEqual(expected);
    }
    const { title, label } = options.plugins.tooltip.callbacks;
    expect(title([{ parsed: { y: 1 } }])).toBe('1 session');
    expect(label({ label: 'Jun 15' })).toBe('Week of Jun 15');
    expect(label({ label: 'This week' })).toBe('This week');

    // Every bar carries its number, so the axis would only repeat them.
    expect(options.scales.y.display).toBe(false);
    const points = bars.data.map((_: number, index: number) => ({ x: index * 10, y: 50 }));
    expect(drawPlugin(plugins[0], [points])).toEqual([
      ['1', 60, 39],
      ['2', 70, 39],
    ]);
  });

  it('averages only the weeks since the first session', () => {
    const wrapper = shallowMount(SessionsPerWeekChart, {
      props: { sessions: sessions.slice(0, 3) },
    });
    expect(wrapper.get('.chart-summary').text()).toContain('1.5 a week on average');
  });

  it('swaps bar numbers for an axis over a full year', () => {
    const wrapper = shallowMount(SessionsPerWeekChart, { props: { sessions, weeks: 52 } });
    expect(spaced(wrapper.get('.chart-summary').text())).toBe(
      '2 this week · 0.2 a week on average'
    );
    const { data, options, plugins } = chartProps(wrapper, Bar);
    expect(data.labels).toHaveLength(52);
    expect(options.scales.y.display).toBe(true);
    const points = data.labels.map((_: string, x: number) => ({ x, y: 50 }));
    expect(drawPlugin(plugins[0], [points])).toEqual([]);
  });

  it('changes motion on mounted charts when the system preference changes', async () => {
    const query = Object.assign(new EventTarget(), { matches: false });
    vi.spyOn(window, 'matchMedia').mockReturnValue(query as MediaQueryList);
    const practice = makeSession('hold', new Date(2026, 5, 20), [[40]]);
    const weekly = shallowMount(SessionsPerWeekChart, { props: { sessions } });
    const holds = shallowMount(HoldTimeChart, { props: { sessions: [practice] } });
    const animations = () =>
      [chartProps(weekly, Bar), chartProps(holds, Line)].map(({ options }) => options.animation);
    const enabled = [{ duration: 450 }, { duration: 450 }];
    expect(animations()).toEqual(enabled);
    query.dispatchEvent(Object.assign(new Event('change'), { matches: true }));
    await weekly.setProps({ sessions: [...sessions, practice] });
    await holds.setProps({ sessions: [...sessions, practice] });
    expect(animations()).toEqual([false, false]);
    query.dispatchEvent(Object.assign(new Event('change'), { matches: false }));
    await weekly.vm.$nextTick();
    expect(animations()).toEqual(enabled);
  });
});

describe('StressChart.vue', () => {
  it('renders empty-state copy when no stress data is available', () => {
    const wrapper = shallowMount(StressChart);

    expect(wrapper.text()).toContain('No data available');
  });

  it('shows stress reduction and legend when pre and post averages improve', () => {
    const wrapper = shallowMount(StressChart, {
      props: {
        preData: [
          makeStressPoint(80, '2026-06-24T08:00:00Z'),
          makeStressPoint(60, '2026-06-24T08:05:00Z'),
        ],
        duringData: [makeStressPoint(50, '2026-06-24T08:30:00Z')],
        postData: [
          makeStressPoint(40, '2026-06-24T09:00:00Z'),
          makeStressPoint(16, '2026-06-24T09:05:00Z'),
        ],
      },
    });

    const text = wrapper.text();
    expect(spaced(text)).toContain('↓ 60.0%');
    const { options } = chartProps(wrapper, Line);
    expect(options.plugins.tooltip.bodyColor).toBe(options.plugins.tooltip.titleColor);
    expect(text).toContain('Pre-session');
    expect(text).toContain('During session');
    expect(text).toContain('Post-session');
  });

  it('shows all phases in the legend but plots only phases with data', () => {
    const wrapper = shallowMount(StressChart, {
      props: {
        duringData: [makeStressPoint(42, '2026-06-24T08:30:00Z')],
      },
    });
    expect(wrapper.text()).toContain('Pre-session');
    expect(wrapper.text()).toContain('Post-session');
    expect(chartProps(wrapper, Line).data.datasets).toMatchObject([
      { label: 'During session', data: [42] },
    ]);
  });

  it('omits the reduction badge when pre-session stress averages zero and plots phases sequentially', () => {
    const wrapper = shallowMount(StressChart, {
      props: {
        preData: [makeStressPoint(0, '2026-06-24T08:00:00Z')],
        duringData: [
          makeStressPoint(30, '2026-06-24T08:05:00Z'),
          makeStressPoint(25, '2026-06-24T08:10:00Z'),
        ],
        postData: [makeStressPoint(10, '2026-06-24T08:15:00Z')],
      },
    });

    expect(wrapper.text()).not.toContain('NaN');
    expect(wrapper.text()).not.toContain('Infinity');
    expect(wrapper.text()).not.toContain('%');

    const { data } = chartProps(wrapper, Line);
    expect(data.labels).toHaveLength(4);
    expect(data.datasets[0].data).toEqual([0, null, null, null]);
    expect(data.datasets[1].data).toEqual([null, 30, 25, null]);
    expect(data.datasets[2].data).toEqual([null, null, null, 10]);
  });
});
