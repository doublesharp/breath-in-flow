import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BREATHING_CONFIG, type SessionStatus } from '@breath-in-flow/shared';
import AnalyticsDashboard from '@/components/AnalyticsDashboard.vue';
import PracticeTotals from '@/components/PracticeTotals.vue';
import WearableInsights from '@/components/WearableInsights.vue';
import HoldTimeChart from '@/components/charts/HoldTimeChart.vue';
import SessionsPerWeekChart from '@/components/charts/SessionsPerWeekChart.vue';
import StressChart from '@/components/charts/StressChart.vue';
import { resetStorageForTesting, useStorage } from '@/composables/useStorage';
import { waitForUpdate } from '../timing';

enableAutoUnmount(afterEach);

const storage = useStorage();
const now = new Date('2026-07-22T12:00:00Z');
const startedAt = new Date('2026-07-20T12:00:00Z');
const completedAt = new Date('2026-07-20T12:05:00Z');

function addSession(name: string, status: SessionStatus, holds: number[] = [], start = startedAt) {
  const session = storage.createSession({ ...DEFAULT_BREATHING_CONFIG, name });
  holds.forEach((actualDuration, index) => {
    storage.addSetToSession(session.id!, {
      setNumber: index + 1,
      completedRepetitions: 4,
      extendedHolds: [{ type: 'EXHALE', mode: 'TOLERANCE', actualDuration, completedAt }],
      startedAt: start,
      completedAt,
    });
  });
  return storage.updateSession(session.id!, {
    status,
    startedAt: start,
    completedAt: status === 'IN_PROGRESS' ? undefined : completedAt,
  })!;
}

const mountAnalytics = () =>
  shallowMount(AnalyticsDashboard, { global: { stubs: { PracticeTotals: false } } });
type Analytics = ReturnType<typeof mountAnalytics>;

const totals = (wrapper: Analytics) =>
  wrapper
    .findAll('.practice-totals > div')
    .map((item) => [item.get('dt').text(), item.get('dd').text()]);
const ranges = (wrapper: Analytics) =>
  wrapper.findAll('.duration-strip button').map((button) => button.text());

beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ['Date'] });
  localStorage.clear();
  resetStorageForTesting();
  vi.resetAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('AnalyticsDashboard.vue', () => {
  it('limits charts and totals to completed sessions', () => {
    const completed = addSession('Completed routine', 'COMPLETED', [30, 90]);
    addSession('Cancelled routine', 'CANCELLED', [250]);
    addSession('Current routine', 'IN_PROGRESS');

    const wrapper = mountAnalytics();
    expect(wrapper.get('h2').text()).toBe('Analytics');
    expect(wrapper.getComponent(SessionsPerWeekChart).props('sessions')).toEqual([completed]);
    expect(wrapper.getComponent(HoldTimeChart).props('sessions')).toEqual([completed]);
    expect(totals(wrapper)).toEqual([
      ['Session', '1'],
      ['Sets', '2'],
      ['Average hold', '1m 0s'],
      ['Longest hold', '1m 30s'],
    ]);
  });

  it('offers a new user a practice instead of empty charts', async () => {
    const wrapper = mountAnalytics();
    expect(wrapper.text()).toContain('Your charts start with one practice');
    expect(wrapper.findComponent(PracticeTotals).exists()).toBe(false);
    expect(wrapper.findComponent(SessionsPerWeekChart).exists()).toBe(false);

    await wrapper.get('.empty-state button').trigger('click');
    expect(wrapper.emitted('practice')).toHaveLength(1);
  });

  it('leaves out hold results until a hold is recorded', () => {
    addSession('Steady breathing', 'COMPLETED');
    const wrapper = mountAnalytics();
    expect(wrapper.findComponent(SessionsPerWeekChart).exists()).toBe(true);
    expect(wrapper.findComponent(HoldTimeChart).exists()).toBe(false);
    expect(totals(wrapper).map(([label]) => label)).toEqual(['Session', 'Sets']);
  });

  it.each([
    [30.4, '30s'],
    [59.5, '1m 0s'],
    [119.5, '2m 0s'],
    [125.4, '2m 5s'],
  ])('formats a completed hold of %s seconds as %s', (duration, expected) => {
    addSession('Timed hold', 'COMPLETED', [duration]);
    expect(
      totals(mountAnalytics())
        .slice(2)
        .map(([, value]) => value)
    ).toEqual([expected, expected]);
  });

  it('applies the chosen range to both charts', async () => {
    const recent = addSession('This month', 'COMPLETED', [20]);
    const older = addSession('Six weeks ago', 'COMPLETED', [15], new Date('2026-06-10T12:00:00Z'));
    const oldest = addSession('Last winter', 'COMPLETED', [10], new Date('2026-01-10T12:00:00Z'));

    const wrapper = mountAnalytics();
    expect(ranges(wrapper)).toEqual(['4 weeks', '8 weeks', '12 weeks', '1 year']);
    const held = () => wrapper.getComponent(HoldTimeChart).props('sessions');
    const weeks = () => wrapper.getComponent(SessionsPerWeekChart).props('weeks');
    expect(weeks()).toBe(8);
    expect(held()).toEqual(expect.arrayContaining([recent, older]));
    expect(held()).toHaveLength(2);

    const [month, , , year] = wrapper.findAll('.duration-strip button');
    await month.trigger('click');
    expect(month.attributes('aria-pressed')).toBe('true');
    expect(weeks()).toBe(4);
    expect(held()).toEqual([recent]);

    await year.trigger('click');
    expect(weeks()).toBe(52);
    expect(held()).toEqual(expect.arrayContaining([recent, older, oldest]));
  });

  it.each([
    ['2026-07-20T12:00:00Z', []],
    ['2026-06-20T12:00:00Z', ['4 weeks', '8 weeks']],
    ['2026-05-20T12:00:00Z', ['4 weeks', '8 weeks', '12 weeks']],
  ])('offers only the ranges that history since %s can fill', (first, expected) => {
    addSession('First practice', 'COMPLETED', [], new Date(first));
    const wrapper = mountAnalytics();
    expect(ranges(wrapper)).toEqual(expected);
    if (!expected.length) expect(wrapper.getComponent(SessionsPerWeekChart).props('weeks')).toBe(4);
  });

  it('keeps the same Monday-based upper bound for holds and weekly counts', () => {
    const sunday = addSession('Sunday', 'COMPLETED', [20], new Date(2026, 6, 26, 23, 59));
    addSession('Next Monday', 'COMPLETED', [40], new Date(2026, 6, 27));
    const wrapper = mount(AnalyticsDashboard);
    expect(wrapper.getComponent(HoldTimeChart).props('sessions')).toEqual([sunday]);
    expect(wrapper.getComponent(SessionsPerWeekChart).text()).toContain('1 this week');
  });

  it('leaves wearables unmounted by default', async () => {
    addSession('Recent practice', 'COMPLETED');
    const wrapper = mount(AnalyticsDashboard);
    await flushPromises();
    expect(wrapper.findComponent(WearableInsights).exists()).toBe(false);
  });

  it('loads the optional demo when wearables are enabled', async () => {
    vi.stubEnv('VITE_WEARABLES', 'true');
    try {
      const wrapper = mount(AnalyticsDashboard);
      await waitForUpdate(() =>
        expect(wrapper.getComponent(WearableInsights).text()).toContain('Wearable demo')
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('WearableInsights.vue', () => {
  it('offers only a labeled demo and never restores or saves a device connection', async () => {
    const legacy = JSON.stringify({ connected: true, mockMode: true });
    localStorage.setItem('garmin_connection', legacy);
    const wrapper = mount(WearableInsights);
    expect(wrapper.get('h3').text()).toBe('Wearable demo');
    expect(wrapper.text()).toContain('simulated readings');
    expect(wrapper.text()).not.toMatch(/connected|synced|Garmin|Apple Health|Fitbit/i);
    expect(wrapper.findComponent(StressChart).exists()).toBe(false);
    expect(wrapper.findAll('button')).toHaveLength(1);
    const toggle = wrapper.get('button');
    expect(toggle.text()).toBe('Show demo chart');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(toggle.text()).toBe('Hide demo chart');
    expect(wrapper.getComponent(StressChart).text()).toContain('Simulated stress levels');
    expect(wrapper.text()).not.toMatch(/connected|synced|last session/i);
    expect(mount(WearableInsights).findComponent(StressChart).exists()).toBe(false);
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(wrapper.findComponent(StressChart).exists()).toBe(false);
    expect(localStorage.getItem('garmin_connection')).toBe(legacy);
  });

  it('uses the same bounded sample with or without a century-long practice in history', async () => {
    const sample = async () => {
      const wrapper = mount(WearableInsights);
      await wrapper.get('button').trigger('click');
      const chart = wrapper.getComponent(StressChart);
      return [chart.props('preData'), chart.props('duringData'), chart.props('postData')];
    };
    const baseline = await sample();
    expect(baseline.map((points) => points?.length)).toEqual([2, 4, 2]);
    const session = addSession(
      'Imported practice',
      'COMPLETED',
      [],
      new Date('1901-01-01T00:00:00Z')
    );
    expect(session.startedAt).toEqual(new Date('1901-01-01T00:00:00Z'));
    expect(await sample()).toEqual(baseline);
    expect(localStorage.getItem('garmin_connection')).toBeNull();
  });
});
