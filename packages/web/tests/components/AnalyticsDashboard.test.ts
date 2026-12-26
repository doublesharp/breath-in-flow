import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BREATHING_CONFIG, type SessionStatus } from '@breath-in-flow/shared';
import AnalyticsDashboard from '@/components/AnalyticsDashboard.vue';
import PracticeTotals from '@/components/PracticeTotals.vue';
import SessionStatusBadge from '@/components/SessionStatusBadge.vue';
import WearableInsights from '@/components/WearableInsights.vue';
import HoldTimeChart from '@/components/charts/HoldTimeChart.vue';
import SessionsPerWeekChart from '@/components/charts/SessionsPerWeekChart.vue';
import StressChart from '@/components/charts/StressChart.vue';
import { resetStorageForTesting, useStorage } from '@/composables/useStorage';
import type { SessionBiometrics } from '@/services/wearables/types';
import { garminService } from '@/services/wearables/garmin';

vi.mock('@/services/wearables/garmin', () => ({
  garminService: { isConnected: vi.fn(), getSessionBiometrics: vi.fn() },
}));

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
  shallowMount(AnalyticsDashboard, {
    global: { stubs: { PracticeTotals: false, SessionStatusBadge: false } },
  });
type Analytics = ReturnType<typeof mountAnalytics>;

const totals = (wrapper: Analytics) =>
  wrapper
    .findAll('.practice-totals > div')
    .map((item) => [item.get('dt').text(), item.get('dd').text()]);
const ranges = (wrapper: Analytics) =>
  wrapper.findAll('.duration-strip button').map((button) => button.text());

describe('AnalyticsDashboard.vue', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    localStorage.clear();
    resetStorageForTesting();
    vi.resetAllMocks();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('limits charts and totals to completed sessions while listing every recent one', () => {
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

    const recent = wrapper.findAll('.recent-sessions li');
    expect(recent.map((row) => row.get('p').text())).toEqual([
      'Current routine',
      'Cancelled routine',
      'Completed routine',
    ]);
    expect(recent[2].text()).toContain('4s · 4s');
    // A finished session is the normal case, so only the others carry a label.
    expect(
      wrapper.findAllComponents(SessionStatusBadge).map((badge) => badge.props('status'))
    ).toEqual(['IN_PROGRESS', 'CANCELLED']);
  });

  it('offers a new user a practice instead of empty charts', async () => {
    const wrapper = mountAnalytics();
    expect(wrapper.text()).toContain('Your charts start with one practice');
    expect(wrapper.findComponent(PracticeTotals).exists()).toBe(false);
    expect(wrapper.findComponent(SessionsPerWeekChart).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Recent sessions');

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

  it('keeps wearables out of a normal build', () => {
    addSession('Recent practice', 'COMPLETED');
    const wrapper = mountAnalytics();
    expect(wrapper.text()).not.toContain('Wearable');
    expect(garminService.isConnected).not.toHaveBeenCalled();
  });
});

describe('WearableInsights.vue', () => {
  const biometrics = (sessionStart: Date, sessionEnd: Date): SessionBiometrics => {
    const empty = { stress: [], heartRate: [], hrv: [], spo2: [] };
    return {
      sessionId: 'session-biometrics',
      sessionStart,
      sessionEnd,
      preSession: empty,
      duringSession: {
        ...empty,
        stress: [{ timestamp: sessionStart, value: 25, source: 'garmin' }],
      },
      postSession: empty,
      averages: {},
    };
  };

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    localStorage.clear();
    resetStorageForTesting();
    vi.resetAllMocks();
    vi.mocked(garminService.getSessionBiometrics).mockImplementation(async (start, end) =>
      biometrics(start, end)
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const mountWearables = () =>
    mount(WearableInsights, { global: { stubs: { StressChart: true } } });

  it.each([
    ['COMPLETED', completedAt],
    ['IN_PROGRESS', new Date('2026-07-20T12:10:00Z')],
  ] as const)('reads the stored start and expected end of a %s session', async (status, end) => {
    addSession('Recent practice', status);
    vi.mocked(garminService.isConnected).mockReturnValue(true);
    const wrapper = mountWearables();
    await flushPromises();

    expect(garminService.getSessionBiometrics).toHaveBeenCalledExactlyOnceWith(startedAt, end);
    expect(wrapper.getComponent(StressChart).props('duringData')).toHaveLength(1);
  });

  it('uses a sample window when there is no session, and clears it on disconnect', async () => {
    const wrapper = mountWearables();
    await flushPromises();
    expect(garminService.getSessionBiometrics).not.toHaveBeenCalled();

    await wrapper.get('li button').trigger('click');
    await flushPromises();
    expect(garminService.getSessionBiometrics).toHaveBeenCalledExactlyOnceWith(
      new Date('2026-07-22T11:30:00Z'),
      new Date('2026-07-22T11:50:00Z')
    );
    expect(wrapper.text()).toContain('Garmin Connect connected');

    await wrapper.get('button').trigger('click');
    expect(wrapper.findComponent(StressChart).exists()).toBe(false);
    expect(wrapper.findAll('li')).toHaveLength(3);
  });
});
