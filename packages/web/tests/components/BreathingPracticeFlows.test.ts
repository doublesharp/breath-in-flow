import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { advanceGuide } from '../timing';
import { ref, nextTick } from 'vue';
import BreathingPractice from '@/components/BreathingPractice.vue';
import {
  LAST_CONFIG_STORAGE_KEY,
  PREFERENCES_STORAGE_KEY,
  RESTART_SIGNAL_KEY,
  SESSIONS_STORAGE_KEY,
  SKIP_CHECK_INS_STORAGE_KEY,
} from '@/constants/storageKeys';
import { resetStorageForTesting, useStorage } from '@/composables/useStorage';
import { reloadPreferencesForTesting } from '@/composables/usePreferences';
import type { useBreathingTimer } from '@/composables/useBreathingTimer';
import { goBackInModal } from '@/composables/useModalIsolation';
import { soundService } from '@/services/soundService';
import { presetConfig, guidedPresets } from '@/data/guidedPresets';
import {
  DEFAULT_BREATHING_CONFIG,
  type BreathingConfig,
  type Session,
  type UserGoal,
  type UserPreferences,
} from '@breath-in-flow/shared';

enableAutoUnmount(afterEach);

const createSessionMock = vi.fn();
const completeSessionMock = vi.fn();
const updateSessionMock = vi.fn();
const setSessionCheckInMock = vi.fn();
const sessionsRef = ref<Session[]>([]);

const tts = vi.hoisted(() => ({
  stop: vi.fn(),
  speak: vi.fn(),
  loadVoices: vi.fn(),
  setVoiceByUri: vi.fn(),
  setEnabled: vi.fn(),
  hasNativeSupport: vi.fn(),
}));
vi.mock('@/services/ttsService', () => ({ ttsService: tts }));

beforeEach(() => {
  for (const method of Object.values(tts)) method.mockReset();
  tts.loadVoices.mockResolvedValue([]);
  tts.hasNativeSupport.mockReturnValue(false);
});

let useRealPracticeServices = false;

vi.mock('@/composables/useStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/useStorage')>();
  return {
    ...actual,
    useStorage: () =>
      useRealPracticeServices
        ? actual.useStorage()
        : {
            createSession: createSessionMock,
            restoreSession: vi.fn(),
            completeSession: completeSessionMock,
            updateSession: updateSessionMock,
            setSessionCheckIn: setSessionCheckInMock,
            getSoundTheme: vi.fn(() => 'wood'),
            setSoundTheme: vi.fn(),
            soundTheme: ref('wood'),
            practiceResetVersion: ref(0),
            getAllConfigs: vi.fn(() => []),
            getSession: vi.fn(() => ({ id: 'test-session', sets: [] })),
            sessions: sessionsRef,
          },
  };
});

vi.mock('@/composables/useBreathingTimer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/useBreathingTimer')>();
  return {
    useBreathingTimer: (config: BreathingConfig, opts: Record<string, unknown>) => {
      if (useRealPracticeServices) return actual.useBreathingTimer(config, opts);
      const phase = ref('IDLE');
      const isRunning = ref(false);
      return {
        phase,
        isRunning,
        pausedPhase: ref(null),
        isPaused: ref(false),
        currentSet: ref(1),
        currentRepetition: ref(0),
        currentTime: ref(0),
        totalPhaseTime: ref(0),
        breathingScale: ref(1),
        extendedHoldElapsed: ref(0),
        isFirstExtendedHold: ref(true),
        start: () => {
          isRunning.value = true;
        },
        stop: () => {
          isRunning.value = false;
          phase.value = 'IDLE';
        },
        triggerSessionComplete: () => {
          isRunning.value = false;
          (opts.onSessionComplete as ((data: Record<string, unknown>) => void) | undefined)?.({});
          phase.value = 'SESSION_COMPLETE';
        },
      };
    },
  };
});

type Wrapper = ReturnType<typeof mount>;

function mountPracticePanel(
  options: { attachTo?: HTMLElement; props?: { openSettings?: boolean } } = {}
) {
  return mount(BreathingPractice, { global: { stubs: ['BreathingVisualizer'] }, ...options });
}

function findByText(wrapper: Wrapper, text: string) {
  return wrapper.findAll('button').find((b) => b.text().toLowerCase().includes(text));
}

async function skipCheckIn() {
  await clickCheckInControl('checkin-skip');
  expect(document.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
}

async function clickCheckInControl(testId: string) {
  const control = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  expect(control).not.toBeNull();
  control!.click();
  await nextTick();
}

async function startPracticeAndSkip(wrapper: Wrapper) {
  const startBtn = findByText(wrapper, 'start practice');
  expect(startBtn).toBeDefined();
  await startBtn!.trigger('click');
  await skipCheckIn();
}

describe('BreathingPractice flows', () => {
  beforeEach(() => {
    localStorage.removeItem(SKIP_CHECK_INS_STORAGE_KEY);
    createSessionMock.mockReset();
    completeSessionMock.mockReset().mockImplementation((id: string) => ({ id, sets: [] }));
    updateSessionMock.mockReset();
    setSessionCheckInMock.mockReset();
    setSessionCheckInMock.mockReturnValue({ id: 'saved-check-in' });
    sessionsRef.value = [];
  });

  it('blocks starting practice when timing settings are invalid', async () => {
    const wrapper = mountPracticePanel();

    const vm = wrapper.vm as unknown as {
      config: {
        extendedHoldEnabled: boolean;
        extendedHoldMode: 'TIMED' | 'TOLERANCE';
        extendedHoldDuration: number;
      };
    };
    vm.config.extendedHoldEnabled = true;
    vm.config.extendedHoldMode = 'TIMED';
    await nextTick();
    vm.config.extendedHoldDuration = 0;
    await nextTick();

    const validation = wrapper.find('[data-testid="quick-config-validation-error"]');
    expect(validation.exists()).toBe(true);
    expect(validation.text()).toContain('Hold time');

    const startBtn = wrapper
      .findAll('button')
      .find((b) => b.text().toLowerCase().includes('start practice'));
    expect(startBtn?.attributes('disabled')).toBeDefined();
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  it('keeps the settings title and actions in view while the form scrolls', async () => {
    const wrapper = mountPracticePanel({ attachTo: document.body });
    await wrapper.get('[data-testid="open-practice-settings"]').trigger('click');
    await nextTick();

    const body = document.querySelector('[data-testid="configure-practice-body"]');
    const header = document.querySelector('[data-testid="configure-practice-header"]');
    expect(body?.classList.contains('overflow-y-auto')).toBe(true);
    expect(body?.contains(header ?? null)).toBe(false);
    expect(body?.nextElementSibling?.textContent).toContain('Use these settings');
    expect(header).not.toBeNull();
    expect(header!.querySelector('[data-testid="close-practice-settings"]')).not.toBeNull();
  });

  it('does not flush a draft on pagehide when no session is active', async () => {
    const wrapper = mountPracticePanel();

    (wrapper.vm as unknown as { sessionNotes: string }).sessionNotes = 'test';
    await nextTick();
    window.dispatchEvent(new Event('pagehide'));
    expect(updateSessionMock).not.toHaveBeenCalled();
  });

  it('remembers skip every time, bypasses both prompts, and allows re-enabling in settings', async () => {
    createSessionMock.mockReturnValue({ id: 'skip-always', sets: [] });
    let wrapper = mountPracticePanel();
    await findByText(wrapper, 'start practice')!.trigger('click');
    await clickCheckInControl('checkin-skip-always');
    await skipCheckIn();
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    (
      wrapper.vm as unknown as { timer: { triggerSessionComplete: () => void } }
    ).timer.triggerSessionComplete();
    await nextTick();
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
    wrapper.unmount();

    wrapper = mountPracticePanel();
    await findByText(wrapper, 'start practice')!.trigger('click');
    expect(createSessionMock).toHaveBeenCalledTimes(2);
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
    wrapper.unmount();

    wrapper = mountPracticePanel({ props: { openSettings: true } });
    await nextTick();
    const setting = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="show-session-checkins"]'
    )!;
    expect(setting.getAttribute('aria-checked')).toBe('false');
    setting.click();
    await nextTick();
    wrapper.unmount();

    wrapper = mountPracticePanel();
    await findByText(wrapper, 'start practice')!.trigger('click');
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).not.toBeNull();
    expect(createSessionMock).toHaveBeenCalledTimes(2);
  });

  it('skipping the pre-session prompt starts immediately with no check-in attached', async () => {
    createSessionMock.mockReturnValue({ id: 'skip-before', sets: [] });

    const wrapper = mountPracticePanel();

    const startBtn = findByText(wrapper, 'start practice');
    await startBtn!.trigger('click');
    await nextTick();

    // No session is created until the check-in resolves.
    expect(createSessionMock).not.toHaveBeenCalled();

    await skipCheckIn();

    expect(createSessionMock).toHaveBeenCalledExactlyOnceWith(expect.any(Object), undefined);
    expect(setSessionCheckInMock).not.toHaveBeenCalled();
  });

  it('shows a retryable start error even when check-ins are disabled', async () => {
    localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, 'true');
    createSessionMock.mockImplementationOnce(() => {
      throw new Error('Your session could not be saved.');
    });
    const wrapper = mountPracticePanel();
    await findByText(wrapper, 'start practice')!.trigger('click');
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'could not be saved'
    );
    expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();

    createSessionMock.mockReturnValueOnce({ id: 'retry-skipped', sets: [] });
    await clickCheckInControl('checkin-skip');
    expect(createSessionMock).toHaveBeenCalledTimes(2);
    expect(document.body.querySelector('[data-testid="session-dialog"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
  });

  it.each(['Cancel', 'Escape'])(
    'leaves a failed start with %s without writing again',
    async (action) => {
      localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, 'true');
      createSessionMock.mockImplementation(() => {
        throw new Error('Storage full');
      });
      const wrapper = mountPracticePanel({ attachTo: document.body });
      await findByText(wrapper, 'start practice')!.trigger('click');
      await flushPromises();
      expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('Storage full');
      if (action === 'Cancel') await clickCheckInControl('checkin-cancel');
      else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await flushPromises();
      expect(createSessionMock).toHaveBeenCalledOnce();
      expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
      expect(wrapper.element.closest('[inert]')).toBeNull();
    }
  );

  it('attaches a submitted pre-score to the session created by that start', async () => {
    createSessionMock.mockReturnValue({ id: 'attach-before', sets: [] });

    const wrapper = mountPracticePanel();

    const startBtn = findByText(wrapper, 'start practice');
    await startBtn!.trigger('click');
    await nextTick();

    await clickCheckInControl('feeling-score-2');
    await clickCheckInControl('checkin-submit');

    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(createSessionMock).toHaveBeenCalledWith(expect.any(Object), { before: 2 });
    expect(setSessionCheckInMock).not.toHaveBeenCalled();
  });

  it('keeps the pre-session response available for retry when session storage fails', async () => {
    createSessionMock.mockImplementationOnce(() => {
      throw new Error('Your session could not be saved.');
    });

    const wrapper = mountPracticePanel();
    await findByText(wrapper, 'start practice')!.trigger('click');
    await nextTick();
    await clickCheckInControl('feeling-score-2');
    await clickCheckInControl('checkin-submit');

    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).not.toBeNull();
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'could not be saved'
    );

    expect(setSessionCheckInMock).not.toHaveBeenCalled();
    expect(createSessionMock).toHaveBeenCalledExactlyOnceWith(expect.any(Object), { before: 2 });
    createSessionMock.mockReturnValueOnce({ id: 'retry-before', sets: [] });
    await clickCheckInControl('checkin-submit');
    expect(createSessionMock).toHaveBeenCalledTimes(2);
    expect(createSessionMock).toHaveBeenLastCalledWith(expect.any(Object), { before: 2 });
  });

  it('cancels a pending start on system Back instead of starting without a score', async () => {
    const wrapper = mountPracticePanel({ attachTo: document.body });
    await findByText(wrapper, 'start practice')!.trigger('click');
    await flushPromises();
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).not.toBeNull();

    expect(goBackInModal()).toBe(true);
    await flushPromises();
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
    expect(createSessionMock).not.toHaveBeenCalled();
    expect(goBackInModal()).toBe(false);
  });

  it('keeps the post-session prompt outside every inert session layer', async () => {
    createSessionMock.mockReturnValue({ id: 'post-interactive', sets: [] });

    const wrapper = mountPracticePanel({ attachTo: document.body });

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSessionComplete: () => void };
    };
    vm.timer.triggerSessionComplete();
    await nextTick();
    await nextTick();

    const prompt = document.body.querySelector<HTMLElement>('[data-testid="feeling-checkin"]');
    expect(prompt).not.toBeNull();
    expect(prompt?.closest('[inert]')).toBeNull();
  });

  it('saves post-session data without completing the session again', async () => {
    createSessionMock.mockReturnValue({ id: 'post-save', sets: [] });

    const wrapper = mountPracticePanel();

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSessionComplete: () => void };
    };
    vm.timer.triggerSessionComplete();
    await nextTick();
    expect(completeSessionMock).toHaveBeenCalledTimes(1);

    await clickCheckInControl('feeling-score-4');
    await clickCheckInControl('checkin-submit');

    expect(completeSessionMock).toHaveBeenCalledExactlyOnceWith('post-save');
    expect(setSessionCheckInMock).toHaveBeenCalledWith('post-save', { after: 4 });
    expect(completeSessionMock).toHaveBeenCalledBefore(setSessionCheckInMock);
    // Dismissing the prompt must never re-run completion.
    expect(completeSessionMock).toHaveBeenCalledTimes(1);
  });

  it('keeps a post-session response available until a failed save is retried', async () => {
    createSessionMock.mockReturnValue({ id: 'post-retry', sets: [] });
    setSessionCheckInMock
      .mockImplementationOnce(() => {
        throw new Error('Check-in could not be saved.');
      })
      .mockReturnValueOnce({ id: 'post-retry' });

    const wrapper = mountPracticePanel();
    await startPracticeAndSkip(wrapper);
    (
      wrapper.vm as unknown as { timer: { triggerSessionComplete: () => void } }
    ).timer.triggerSessionComplete();
    await nextTick();
    await clickCheckInControl('feeling-score-4');
    await clickCheckInControl('checkin-submit');

    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).not.toBeNull();
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'could not be saved'
    );

    await clickCheckInControl('checkin-submit');
    expect(setSessionCheckInMock).toHaveBeenCalledTimes(2);
    expect(setSessionCheckInMock).toHaveBeenLastCalledWith('post-retry', { after: 4 });
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
  });

  it('skipping the post-session prompt leaves completion intact', async () => {
    createSessionMock.mockReturnValue({ id: 'post-skip', sets: [] });

    const wrapper = mountPracticePanel();

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSessionComplete: () => void };
    };
    vm.timer.triggerSessionComplete();
    await nextTick();
    expect(completeSessionMock).toHaveBeenCalledTimes(1);

    await skipCheckIn();

    expect(setSessionCheckInMock).not.toHaveBeenCalled();
    expect(completeSessionMock).toHaveBeenCalledTimes(1);
  });

  it('returns to the Practice screen from the primary completion action', async () => {
    createSessionMock.mockReturnValue({ id: 'post-return-primary', sets: [] });

    const wrapper = mountPracticePanel();

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSessionComplete: () => void };
    };
    vm.timer.triggerSessionComplete();
    await nextTick();
    await skipCheckIn();
    const state = wrapper.vm as unknown as {
      currentSession: Session | null;
      currentSetData: unknown;
    };
    expect(state.currentSession).not.toBeNull();
    expect(state.currentSetData).not.toBeNull();

    const backButton = document.body.querySelector<HTMLElement>('[data-testid="back-to-practice"]');
    expect(backButton).not.toBeNull();
    expect(backButton?.textContent?.trim()).toBe('Done');
    // One way out: the header keeps only the name.
    expect(document.body.querySelector('[data-testid="session-header-exit"]')).toBeNull();

    backButton?.click();
    await nextTick();

    expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();
    expect(findByText(wrapper, 'start practice')).toBeTruthy();
    expect(state.currentSession).toBeNull();
    expect(state.currentSetData).toBeNull();
    expect(document.body.querySelector('[data-testid="stop-confirmation"]')).toBeNull();
  });
});

describe('BreathingPractice with real timer and storage', () => {
  let wrapper: Wrapper | undefined;

  beforeEach(() => {
    useRealPracticeServices = true;
    vi.useFakeTimers();
    localStorage.clear();
    resetStorageForTesting();
    vi.spyOn(soundService, 'playClick').mockImplementation(() => {});
    localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, 'true');
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = undefined;
    vi.restoreAllMocks();
    vi.useRealTimers();
    resetStorageForTesting();
    localStorage.clear();
    reloadPreferencesForTesting();
    useRealPracticeServices = false;
  });

  function savePreferences(preferences: Partial<UserPreferences>) {
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, goal: 'RELAX', ...preferences })
    );
    reloadPreferencesForTesting();
  }

  async function startRealPractice(overrides: Partial<BreathingConfig> = {}) {
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({
        inhaleTime: 1,
        inhaleHoldTime: 0,
        exhaleTime: 1,
        exhaleHoldTime: 0,
        repetitions: 1,
        extendedHoldEnabled: false,
        targetSets: 0,
        restBetweenSetsSeconds: 1,
        soundEnabled: true,
        ttsEnabled: true,
        ...overrides,
      })
    );
    wrapper = mountPracticePanel();
    await flushPromises();
    await findByText(wrapper, 'start practice')!.trigger('click');
    return wrapper.vm as unknown as {
      timer: ReturnType<typeof useBreathingTimer>;
      storage: ReturnType<typeof useStorage>;
      currentSession: Session | null;
    };
  }

  async function clickBodyButton(label: string) {
    const button = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
      (item) => item.textContent?.replace(/\s+/g, ' ').trim().toLowerCase() === label.toLowerCase()
    );
    expect(button, `Button ${label}`).toBeDefined();
    button!.click();
    await nextTick();
  }

  function rejectSessionWrites(predicate?: (session: Session) => boolean) {
    const write = localStorage.setItem.bind(localStorage);
    return vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === SESSIONS_STORAGE_KEY && (!predicate || JSON.parse(value).some(predicate))) {
        throw new Error('Storage full');
      }
      write(key, value);
    });
  }

  function persistedSession(): Session {
    return JSON.parse(localStorage.getItem(SESSIONS_STORAGE_KEY)!)[0];
  }

  // Another window saves a value, and this one hears about it.
  async function saveElsewhere(key: string, value: unknown) {
    localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new StorageEvent('storage', { key }));
    await nextTick();
  }

  async function typeNotes(text: string) {
    const notes = document.body.querySelector<HTMLTextAreaElement>('#session-notes')!;
    notes.value = text;
    notes.dispatchEvent(new Event('input'));
    await nextTick();
  }

  // The totals on the completion screen, by label.
  function summary() {
    return Object.fromEntries(
      [...document.body.querySelectorAll('.session-summary dl > div')].map((item) => [
        item.querySelector('dt')?.textContent,
        item.querySelector('dd')?.textContent,
      ])
    );
  }

  it.each([false, true])(
    'replays fractional timed holds, second hold enabled %s',
    async (second) => {
      const session = useStorage().createSession({
        ...DEFAULT_BREATHING_CONFIG,
        name: 'Half second',
        inhaleTime: 1,
        exhaleTime: 1,
        repetitions: 1,
        targetSets: 1,
        extendedHoldEnabled: true,
        extendedHoldType: 'EXHALE',
        extendedHoldMode: 'TIMED',
        extendedHoldDuration: 0.5,
        secondExtendedHoldEnabled: second,
        secondExtendedHoldType: 'INHALE',
        secondExtendedHoldMode: 'TIMED',
        secondExtendedHoldDuration: 0.5,
      });
      useStorage().completeSession(session.id!);
      wrapper = mountPracticePanel();
      await wrapper.get('[data-testid="repeat-last"]').trigger('click');
      await clickBodyButton('Continue');
      await advanceGuide(second ? 4000 : 2500);
      const expected = { mode: 'TIMED', targetDuration: 0.5, actualDuration: 0.5 };
      expect(persistedSession()).toMatchObject({
        status: 'COMPLETED',
        configSnapshot: { extendedHoldDuration: 0.5 },
        sets: [{ extendedHolds: second ? [expected, expected] : [expected] }],
      });
    }
  );

  it('retains a submitted score when creation fails after the countdown', async () => {
    localStorage.removeItem(SKIP_CHECK_INS_STORAGE_KEY);
    savePreferences({ prepare: true });
    await startRealPractice();
    await clickCheckInControl('feeling-score-3');
    await clickCheckInControl('checkin-submit');
    const write = rejectSessionWrites(() => true);
    await advanceGuide(3000);
    const selected = document.querySelector<HTMLInputElement>('[data-testid="feeling-score-3"]');
    expect(selected?.checked).toBe(true);
    write.mockRestore();
    await clickCheckInControl('checkin-submit');
    await clickBodyButton('Start now');
    expect(persistedSession().checkIn?.before).toBe(3);
  });

  it('shows completion instead of a stop dialog when Stop crosses the final deadline', async () => {
    await startRealPractice({ targetSets: 1, exhaleTime: 1.05 });
    await advanceGuide(2075);
    await clickCheckInControl('session-header-exit');
    expect(document.querySelector('[data-testid="stop-confirmation"]')).toBeNull();
    expect(document.querySelector('.session-summary')).not.toBeNull();
    expect(persistedSession()).toMatchObject({
      status: 'COMPLETED',
      sets: [{ completedRepetitions: 1 }],
    });
  });

  it('stops stale practice writes as soon as the app is erased', async () => {
    const vm = await startRealPractice({ targetSets: 1 });
    useStorage().clearPracticeData();
    await advanceGuide(2500);
    expect(vm.timer.isRunning.value).toBe(false);
    expect(localStorage.getItem(SESSIONS_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(LAST_CONFIG_STORAGE_KEY)).toBeNull();
  });

  it('persists a released tolerance hold with actual elapsed time', async () => {
    await startRealPractice({
      extendedHoldEnabled: true,
      extendedHoldMode: 'TOLERANCE',
      targetSets: 1,
    });
    await advanceGuide(3250);
    await clickBodyButton('Release hold');
    expect(persistedSession()).toMatchObject({
      status: 'COMPLETED',
      sets: [{ extendedHolds: [{ type: 'EXHALE', mode: 'TOLERANCE', actualDuration: 1.25 }] }],
    });
  });

  it('sums up a finished practice and saves typed notes on the way out', async () => {
    await startRealPractice({ repetitions: 2, targetSets: 2, restBetweenSetsSeconds: 1 });
    await advanceGuide(9_100);
    expect(summary()).toEqual({ Time: '8s', Breaths: '4', Sets: '2' });
    await typeNotes('Quiet room');
    wrapper!.unmount();
    wrapper = undefined;
    expect(persistedSession()).toMatchObject({ status: 'COMPLETED', notes: 'Quiet room' });
  });

  it('combines final set and completion in one Journal write', async () => {
    await startRealPractice({ targetSets: 1 });
    const writes = vi.spyOn(localStorage, 'setItem');
    await advanceGuide(2_000);
    expect(writes.mock.calls.filter(([key]) => key === SESSIONS_STORAGE_KEY)).toHaveLength(1);
    expect(persistedSession()).toMatchObject({
      status: 'COMPLETED',
      completedSets: 1,
      sets: [{ setNumber: 1 }],
    });
  });

  it.each(['addSetToSession', 'completeSession', 'updateSession'] as const)(
    'keeps the set for retry when %s reports a missing session',
    async (method) => {
      const vm = await startRealPractice({
        targetSets: method === 'updateSession' ? 1 : 0,
        restBetweenSetsSeconds: 0,
      });
      vi.spyOn(vm.storage, method).mockReturnValueOnce(undefined);
      await advanceGuide(2000);
      if (method === 'completeSession') await clickBodyButton('Finish practice');
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('could not be saved');
      expect(document.body.textContent).not.toContain('Saved to your Journal');
      expect(persistedSession().status).toBe('IN_PROGRESS');
      await clickBodyButton('OK');
      await clickBodyButton('Try saving again');
      if (method === 'addSetToSession') await clickBodyButton('Finish practice');
      expect(persistedSession()).toMatchObject({
        status: 'COMPLETED',
        sets: [{ setNumber: 1, completedRepetitions: 1 }],
      });
      expect(document.body.textContent).toContain('Saved to your Journal');
    }
  );

  it('keeps the paused session open when cancellation reports a missing session', async () => {
    const vm = await startRealPractice();
    vi.spyOn(vm.storage, 'cancelSession').mockReturnValueOnce(undefined);
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Save and finish');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('could not be saved');
    expect(document.body.textContent).not.toContain('Saved to your Journal');
    expect(vm.timer.isPaused.value).toBe(true);
    await clickBodyButton('OK');
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Save and finish');
    expect(persistedSession()).toMatchObject({ status: 'CANCELLED', sets: [{ setNumber: 1 }] });
    expect(document.body.textContent).toContain('Saved to your Journal');
  });

  it('can finish after a failed nonfinal set write and retry exactly one saved set', async () => {
    await startRealPractice({ targetSets: 2 });
    const write = rejectSessionWrites((session) => session.sets.length > 0);
    await advanceGuide(2000);
    await clickBodyButton('OK');
    await clickBodyButton('Finish practice');
    expect(persistedSession()).toMatchObject({ status: 'IN_PROGRESS', sets: [] });
    await clickBodyButton('OK');
    await flushPromises();
    write.mockRestore();
    expect(goBackInModal()).toBe(true);
    await nextTick();
    expect(persistedSession()).toMatchObject({
      status: 'COMPLETED',
      completedSets: 1,
      sets: [{ setNumber: 1, completedRepetitions: 1 }],
    });
  });

  it('waits for explicit retry before showing a usable post-check-in after a transient final save failure', async () => {
    localStorage.removeItem(SKIP_CHECK_INS_STORAGE_KEY);
    await startRealPractice({ targetSets: 1 });
    await clickCheckInControl('checkin-skip');
    let attempts = 0;
    rejectSessionWrites((session) => session.sets.length > 0 && ++attempts === 1);
    await advanceGuide(2_000);
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
    expect(document.body.querySelector('[role="alert"]')?.hasAttribute('inert')).toBe(false);
    await clickBodyButton('OK');
    await flushPromises();
    expect(goBackInModal()).toBe(true);
    await flushPromises();
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
    expect(
      document.body.querySelector('[data-testid="feeling-checkin"]')?.hasAttribute('inert')
    ).toBe(false);
    await clickCheckInControl('checkin-skip');
    expect(summary()).toEqual({ Time: '2s', Breath: '1' });
  });

  it('flushes the last note before a page hide or visibility loss', async () => {
    await startRealPractice({ targetSets: 1 });
    await advanceGuide(2_000);
    await typeNotes('First draft');
    window.dispatchEvent(new Event('pagehide'));
    expect(persistedSession().notes).toBe('First draft');
    await typeNotes('Second draft');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(persistedSession().notes).toBe('Second draft');
  });

  it('keeps the notes editor open when a deletion conflicts at write time', async () => {
    const vm = await startRealPractice({ targetSets: 1 });
    await advanceGuide(2_000);
    await typeNotes('My earlier note');
    window.dispatchEvent(new Event('pagehide'));
    const save = vi.spyOn(vm.storage, 'updateSession').mockReturnValueOnce(undefined);
    await typeNotes('');
    await clickCheckInControl('back-to-practice');
    expect(save).toHaveBeenCalledExactlyOnceWith(
      persistedSession().id,
      { notes: undefined },
      'My earlier note'
    );
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'changed in another window'
    );
    expect(persistedSession().notes).toBe('My earlier note');
    await clickCheckInControl('back-to-practice');
    expect(persistedSession().notes).toBeUndefined();
    expect(vm.currentSession).toBeNull();
  });

  it('protects a note saved elsewhere before pagehide receives the storage event', async () => {
    await startRealPractice({ targetSets: 1 });
    await advanceGuide(2_000);
    await typeNotes('This draft');
    localStorage.setItem(
      SESSIONS_STORAGE_KEY,
      JSON.stringify([{ ...persistedSession(), notes: 'Other draft' }])
    );
    window.dispatchEvent(new Event('pagehide'));
    await nextTick();
    expect(persistedSession().notes).toBe('Other draft');
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'changed in another window'
    );
  });

  it('does not flush stale draft notes on pagehide after another window signals a restore reload', async () => {
    await startRealPractice({ targetSets: 1 });
    await advanceGuide(2_000);
    await typeNotes('Pre-restore draft');
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    try {
      window.dispatchEvent(
        new StorageEvent('storage', { key: RESTART_SIGNAL_KEY, newValue: 'reload-token' })
      );
      window.dispatchEvent(new Event('pagehide'));
      expect(reload).toHaveBeenCalledOnce();
      expect(persistedSession().notes).toBeUndefined();
    } finally {
      reload.mockRestore();
    }
  });

  it('lets the user leave without losing an earlier saved note when a follow-up note write fails', async () => {
    await startRealPractice({ targetSets: 1 });
    await advanceGuide(2_000);
    await typeNotes('Saved earlier');
    window.dispatchEvent(new Event('pagehide'));
    expect(persistedSession().notes).toBe('Saved earlier');

    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      await typeNotes('Saved earlier plus more');
      await clickCheckInControl('back-to-practice');
      await nextTick();
      expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
        'Your notes could not be saved.'
      );
      await clickBodyButton('Leave without saving');
      await nextTick();
      expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();
    } finally {
      setItem.mockRestore();
    }
    expect(persistedSession().notes).toBe('Saved earlier');
  });

  it('keeps between-set controls and resume visible when SET_REST is paused', async () => {
    const vm = await startRealPractice({
      repetitions: 1,
      targetSets: 3,
      restBetweenSetsSeconds: 30,
    });
    await advanceGuide(2_000);
    expect(vm.timer.phase.value).toBe('SET_REST');

    vm.timer.pause();
    await nextTick();
    expect(document.body.querySelector('.set-break')).not.toBeNull();
    expect(document.body.textContent).toContain('Start set 2');
    expect(document.body.textContent).toContain('Finish practice');
    expect(document.body.querySelector('.play-key')).not.toBeNull();

    await clickBodyButton('Start set 2');
    await nextTick();
    expect(vm.timer.phase.value).toBe('INHALE');
    expect(vm.timer.currentSet.value).toBe(2);
  });

  it('auto-selects a default voice when TTS becomes enabled with no ttsVoice after mount', async () => {
    tts.loadVoices.mockResolvedValue([
      {
        voiceURI: 'kokoro:af_heart',
        name: 'Heart',
        lang: 'en-US',
        default: true,
        localService: true,
      },
    ]);
    wrapper = mountPracticePanel();
    await flushPromises();
    const vm = wrapper.vm as unknown as { config: BreathingConfig };
    expect(vm.config.ttsEnabled).toBe(false);
    expect(vm.config.ttsVoice).toBeUndefined();

    vm.config.ttsEnabled = true;
    await nextTick();
    expect(vm.config.ttsVoice).toBe('kokoro:af_heart');
  });

  it('asks how it felt, then offers one place for notes', async () => {
    localStorage.removeItem(SKIP_CHECK_INS_STORAGE_KEY);
    await startRealPractice({ targetSets: 1 });
    await clickCheckInControl('checkin-skip');
    await advanceGuide(2_100);
    expect(document.body.querySelectorAll('textarea')).toHaveLength(1);
    await clickCheckInControl('feeling-score-4');
    await clickCheckInControl('checkin-submit');
    await typeNotes('Lighter');
    await clickCheckInControl('back-to-practice');
    expect(persistedSession()).toMatchObject({ checkIn: { after: 4 }, notes: 'Lighter' });
  });

  it('pauses and resumes with Space, but not from a button or behind a dialog', async () => {
    const vm = await startRealPractice({ inhaleTime: 4, exhaleTime: 4 });
    const press = (target: EventTarget = document.body, key = ' ') =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press();
    expect(vm.timer.isPaused.value).toBe(true);
    press(document.body, 'Enter');
    expect(vm.timer.isPaused.value).toBe(true);
    press();
    expect(vm.timer.isPaused.value).toBe(false);
    press(document.body.querySelector('.play-key')!);
    expect(vm.timer.isPaused.value).toBe(false);

    await clickCheckInControl('session-header-exit');
    press();
    expect(vm.timer.isPaused.value).toBe(true);
    expect(document.body.querySelector('[data-testid="stop-confirmation"]')).not.toBeNull();
  });

  it('previews exactly one ordinary breath and cancels on an edit or close without touching history', async () => {
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({
        inhaleTime: 2,
        inhaleHoldTime: 1,
        exhaleTime: 3,
        exhaleHoldTime: 1,
        repetitions: 10,
        extendedHoldEnabled: true,
        extendedHoldMode: 'TOLERANCE',
        targetSets: 3,
        soundEnabled: true,
        ttsEnabled: true,
      })
    );
    wrapper = mount(BreathingPractice);
    await flushPromises();
    await wrapper.get('[aria-label="Sound and voice settings"]').trigger('click');
    const preview = () => document.querySelector<HTMLButtonElement>('.preview-button')!;
    await clickBodyButton('Try one breath');
    expect(preview().textContent).toContain('Inhale');
    await advanceGuide(3_100);
    expect(preview().textContent).toContain('Exhale');
    await advanceGuide(4_000);
    expect(preview().textContent).toContain('Try one breath');
    await clickBodyButton('Try one breath');
    document.querySelector<HTMLButtonElement>('[aria-label="Increase Inhale (sec)"]')!.click();
    await nextTick();
    expect(preview().textContent).toContain('Try one breath');
    expect(document.querySelector<HTMLInputElement>('#practice-inhale')?.value).toBe('3');
    await clickBodyButton('Try one breath');
    await clickBodyButton('Use these settings');
    tts.speak.mockClear();
    await advanceGuide(9_000);
    expect(tts.speak).not.toHaveBeenCalled();
    expect(useStorage().sessions.value).toHaveLength(0);
  });

  it('leaves newer saved settings alone when only the shared sound theme changes', async () => {
    wrapper = mountPracticePanel();
    await flushPromises();

    // A restore or another tab saves newer settings and changes the shared theme.
    const newer = JSON.stringify({ ...DEFAULT_BREATHING_CONFIG, name: 'Newer settings' });
    localStorage.setItem(LAST_CONFIG_STORAGE_KEY, newer);
    useStorage().setSoundTheme('water');
    await vi.advanceTimersByTimeAsync(1_000);
    wrapper.unmount();
    wrapper = undefined;

    expect(localStorage.getItem(LAST_CONFIG_STORAGE_KEY)).toBe(newer);
  });

  it('holds progress in the stop dialog and resumes only a running session', async () => {
    const vm = await startRealPractice({ targetSets: 1 });
    await vi.advanceTimersByTimeAsync(500);
    await clickCheckInControl('session-header-exit');
    expect(vm.timer.isPaused.value).toBe(true);
    await advanceGuide(3_000);
    expect(persistedSession().status).toBe('IN_PROGRESS');
    expect(persistedSession().sets).toHaveLength(0);

    await clickCheckInControl('cancel-stop');
    expect(vm.timer.isPaused.value).toBe(false);
    await clickBodyButton('Pause');
    await clickCheckInControl('session-header-exit');
    await clickCheckInControl('cancel-stop');
    expect(vm.timer.isPaused.value).toBe(true);
  });

  it('mutes each cue separately for the current session and keeps the choices across pause', async () => {
    const vm = await startRealPractice({ inhaleTime: 4, exhaleTime: 4 });
    const setMetronomeEnabled = vi.spyOn(soundService, 'setEnabled');
    const metronome = () =>
      document.body.querySelector<HTMLButtonElement>(
        '[data-testid="session-dialog"] [aria-label="Beat"]'
      )!;
    const voice = () =>
      document.body.querySelector<HTMLButtonElement>(
        '[data-testid="session-dialog"] [aria-label="Voice guidance"]'
      )!;
    expect(metronome()?.getAttribute('aria-pressed')).toBe('true');
    expect(voice()?.getAttribute('aria-pressed')).toBe('true');
    await clickBodyButton('Beat');
    expect(setMetronomeEnabled).toHaveBeenLastCalledWith(false);
    expect(voice().getAttribute('aria-pressed')).toBe('true');

    await advanceGuide(4_000);
    expect(tts.speak).toHaveBeenLastCalledWith('Full Breath Out', expect.any(Object));
    tts.speak.mockClear();
    await clickBodyButton('Voice');
    expect(tts.setEnabled).toHaveBeenLastCalledWith(false);
    await clickBodyButton('Pause');
    await clickBodyButton('Resume');
    expect(setMetronomeEnabled).toHaveBeenLastCalledWith(false);
    await advanceGuide(4_000);
    expect(tts.speak).not.toHaveBeenCalled();

    await clickBodyButton('Beat');
    expect(setMetronomeEnabled).toHaveBeenLastCalledWith(true);
    expect(voice().getAttribute('aria-pressed')).toBe('false');
    expect(vm.timer.isRunning.value).toBe(true);
    expect(persistedSession().configSnapshot).toMatchObject({
      soundEnabled: true,
      ttsEnabled: true,
    });
    expect(JSON.parse(localStorage.getItem(LAST_CONFIG_STORAGE_KEY)!)).toMatchObject({
      soundEnabled: true,
      ttsEnabled: true,
    });
  });

  it('keeps the current audio settings when starting a recommended routine', async () => {
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({
        ...fullConfig('Muted practice'),
        soundEnabled: false,
        ttsEnabled: false,
      })
    );
    wrapper = mount(BreathingPractice, {
      props: { goal: 'BUILD_CONSISTENCY' },
      global: { stubs: ['BreathingVisualizer'] },
    });
    await flushPromises();
    await wrapper.get('[data-testid="start-recommended"]').trigger('click');
    expect(persistedSession().configSnapshot).toMatchObject({
      name: 'Coherent Breathing',
      soundEnabled: false,
      ttsEnabled: false,
    });
    expect(tts.speak).not.toHaveBeenCalled();
  });

  it.each(['chip', 'shortcut'] as const)(
    'uses the current audio settings for a built-in routine pinned to the %s',
    async (source) => {
      savePreferences({ pinnedRoutineIds: ['box-breathing'] });
      localStorage.setItem(
        LAST_CONFIG_STORAGE_KEY,
        JSON.stringify({ ...fullConfig('Quiet'), soundEnabled: false, ttsEnabled: false })
      );
      wrapper = mount(BreathingPractice, {
        props: source === 'shortcut' ? { shortcut: 'favorite' } : {},
        global: { stubs: ['BreathingVisualizer'] },
      });
      await flushPromises();
      if (source === 'chip') {
        await wrapper.get('[aria-label="Start Box Breathing"]').trigger('click');
      }
      expect(persistedSession().configSnapshot).toMatchObject({
        name: 'Box Breathing',
        soundEnabled: false,
        ttsEnabled: false,
      });
    }
  );

  it.each(['chip', 'shortcut'] as const)(
    'keeps the audio settings saved in a preset pinned to the %s',
    async (source) => {
      const theme = vi.spyOn(soundService, 'setTheme');
      const { id } = useStorage().createConfig({
        ...presetConfig(guidedPresets[0]),
        name: 'My evening',
        soundTheme: 'wind',
        soundEnabled: true,
        ttsEnabled: false,
      });
      savePreferences({ pinnedRoutineIds: [id!] });
      localStorage.setItem(
        LAST_CONFIG_STORAGE_KEY,
        JSON.stringify({ ...fullConfig('Opposite'), soundEnabled: false, ttsEnabled: true })
      );
      wrapper = mount(BreathingPractice, {
        props: source === 'shortcut' ? { shortcut: 'favorite' } : {},
        global: { stubs: ['BreathingVisualizer'] },
      });
      await flushPromises();
      if (source === 'chip') {
        await wrapper.get('[aria-label="Start My evening"]').trigger('click');
      }
      expect(persistedSession().configSnapshot).toMatchObject({
        name: 'My evening',
        soundTheme: 'wind',
        soundEnabled: true,
        ttsEnabled: false,
      });
      expect(theme).toHaveBeenLastCalledWith('wind');
    }
  );

  it.each(['pin', 'shortcut', 'repeat'])(
    'shows the selected caution before starting from a %s',
    async (source) => {
      const intense = guidedPresets.find(({ id }) => id === 'cyclic-hyperventilation')!;
      savePreferences({ pinnedRoutineIds: [intense.id] });
      if (source === 'repeat') {
        const saved = useStorage().createSession(intense.config);
        useStorage().completeSession(saved.id!);
      }
      wrapper = mount(BreathingPractice, {
        props: source === 'shortcut' ? { shortcut: 'favorite' } : {},
        global: { stubs: ['BreathingVisualizer'] },
      });
      await flushPromises();
      if (source === 'pin')
        await wrapper.get('[aria-label="Start Cyclic Hyperventilation Method"]').trigger('click');
      if (source === 'repeat') await wrapper.get('[data-testid="repeat-last"]').trigger('click');
      expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();
      expect(document.body.querySelector('[role="alertdialog"]')?.textContent).toContain(
        'Sit or lie down'
      );
      if (source === 'shortcut') {
        await clickBodyButton('Cancel');
        expect(useStorage().getAllSessions()).toHaveLength(0);
        return;
      }
      await clickBodyButton('Continue');
      expect(persistedSession().configSnapshot.name).toBe(intense.config.name);
    }
  );

  it.each([
    ['the beat', true, 'off', 1],
    ['a soundscape', false, 'rain', 1],
    ['no sound', false, 'off', 0],
  ] as const)(
    'unlocks audio during the starting tap for %s',
    async (_label, soundEnabled, soundscape, calls) => {
      savePreferences({ prepare: true, soundscape });
      const unlock = vi.spyOn(soundService, 'unlock').mockReturnValue(null);
      const vm = await startRealPractice({ soundEnabled });
      expect(document.body.textContent).toContain('Get ready');
      expect(vm.timer.isRunning.value).toBe(false);
      expect(unlock).toHaveBeenCalledTimes(calls);
    }
  );

  it.each(['checkin-skip', 'checkin-submit'])(
    'unlocks audio on %s before the countdown',
    async (control) => {
      localStorage.removeItem(SKIP_CHECK_INS_STORAGE_KEY);
      savePreferences({ prepare: true, soundscape: 'rain' });
      const unlock = vi.spyOn(soundService, 'unlock').mockReturnValue(null);
      await startRealPractice({ soundEnabled: false });
      expect(unlock).not.toHaveBeenCalled();
      if (control === 'checkin-submit') await clickCheckInControl('feeling-score-3');
      await clickCheckInControl(control);
      expect(unlock).toHaveBeenCalledOnce();
      expect(document.body.textContent).toContain('Get ready');
    }
  );

  it('silences the soundscape under the stop dialog between sets and restores it on Cancel', async () => {
    savePreferences({ soundscape: 'rain' });
    const stop = vi.fn();
    const start = vi
      .spyOn(soundService, 'startAmbience')
      .mockReturnValue({ setVolume: vi.fn(), stop });
    const vm = await startRealPractice({ restBetweenSetsSeconds: 0 });
    await advanceGuide(2_100);
    expect(vm.timer.phase.value).toBe('SET_COMPLETE');
    expect(start).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();

    await clickCheckInControl('session-header-exit');
    expect(stop).toHaveBeenCalledOnce();
    await clickCheckInControl('cancel-stop');
    expect(start).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledOnce();
    expect(vm.timer.phase.value).toBe('SET_COMPLETE');
  });

  it('links sessions only to the preset whose settings are in use', async () => {
    const preset = useStorage().createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'My preset' });
    wrapper = mount(BreathingPractice, {
      props: { goal: 'BUILD_CONSISTENCY' },
      global: { provide: { selectedConfig: ref(preset) }, stubs: ['BreathingVisualizer'] },
    });
    await flushPromises();
    await findByText(wrapper, 'start practice')!.trigger('click');
    expect(persistedSession().configId).toBe(preset.id);
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Discard practice');

    // A built-in routine has no saved preset, so neither it nor a later start is linked.
    await wrapper.get('[data-testid="start-recommended"]').trigger('click');
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Discard practice');
    expect(wrapper.get('#practice-title').text()).toBe('Coherent Breathing');
    await findByText(wrapper, 'start practice')!.trigger('click');
    expect(persistedSession().configSnapshot.name).toBe('Coherent Breathing');
    expect(persistedSession().configId).toBeUndefined();
  });

  it('practices under the name of a preset once these settings are saved as one', async () => {
    wrapper = mount(BreathingPractice, {
      props: { openSettings: true },
      global: { stubs: ['BreathingVisualizer'] },
    });
    await flushPromises();
    const name = document.body.querySelector<HTMLInputElement>('#routine-name')!;
    name.value = 'Evening Reset';
    name.dispatchEvent(new Event('input'));
    await clickBodyButton('Save routine');
    await clickBodyButton('Use these settings');

    expect(wrapper.get('#practice-title').text()).toBe('Evening Reset');
    await findByText(wrapper, 'start practice')!.trigger('click');
    expect(persistedSession()).toMatchObject({
      configId: useStorage().getAllConfigs()[0].id,
      configSnapshot: { name: 'Evening Reset' },
    });
  });

  it('retains a newer version when a stale routine is saved and allows a copy', async () => {
    const existing = useStorage().createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Evening' });
    wrapper = mount(BreathingPractice, {
      props: { openSettings: true, editingPresetId: existing.id },
      global: { provide: { selectedConfig: ref(existing) }, stubs: ['BreathingVisualizer'] },
    });
    await flushPromises();
    const updated = useStorage().updateConfig(existing.id!, { inhaleTime: 7 });
    const exhale = document.body.querySelector<HTMLInputElement>('#practice-exhale')!;
    exhale.value = '8';
    exhale.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(350);
    await saveElsewhere(LAST_CONFIG_STORAGE_KEY, updated);
    await clickBodyButton('Save routine');
    expect(useStorage().getConfig(existing.id!)).toMatchObject({ inhaleTime: 7, exhaleTime: 4 });
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('another window');
    await clickBodyButton('OK');
    const name = document.body.querySelector<HTMLInputElement>('#routine-name')!;
    name.value = 'Evening copy';
    name.dispatchEvent(new Event('input'));
    await clickBodyButton('Save routine');
    expect(useStorage().getAllConfigs()).toMatchObject([
      { name: 'Evening', inhaleTime: 7, exhaleTime: 4 },
      { name: 'Evening copy', inhaleTime: 4, exhaleTime: 8 },
    ]);
  });

  it('keeps typed notes when leaving the completion screen without saving them first', async () => {
    await startRealPractice({ targetSets: 1 });
    await advanceGuide(2_000);
    const notes = () => document.body.querySelector<HTMLTextAreaElement>('#session-notes');
    await typeNotes('Calmer after the second breath');

    const write = rejectSessionWrites(() => true);
    await clickCheckInControl('back-to-practice');
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'notes could not be saved'
    );
    expect(notes()?.value).toBe('Calmer after the second breath');

    write.mockRestore();
    await clickCheckInControl('back-to-practice');
    expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();
    expect(persistedSession()).toMatchObject({
      status: 'COMPLETED',
      notes: 'Calmer after the second breath',
    });
  });

  it.each([
    ['wrote its own note', (session: Session) => [{ ...session, notes: 'Written elsewhere' }]],
    ['deleted the session', () => []],
  ])('keeps a typed note on screen when another window %s', async (_change, change) => {
    await startRealPractice({ targetSets: 1 });
    await advanceGuide(2_000);
    await saveElsewhere(SESSIONS_STORAGE_KEY, change(persistedSession()));
    const stored = localStorage.getItem(SESSIONS_STORAGE_KEY);

    await typeNotes('Typed here');
    await clickCheckInControl('back-to-practice');
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'changed in another window'
    );
    expect(localStorage.getItem(SESSIONS_STORAGE_KEY)).toBe(stored);

    // With nothing left to save here, leaving is safe and changes nothing.
    await typeNotes('');
    await clickCheckInControl('back-to-practice');
    expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();
    expect(localStorage.getItem(SESSIONS_STORAGE_KEY)).toBe(stored);
  });

  it('saves a whole practice even when another window cleared the Journal partway', async () => {
    const vm = await startRealPractice({ targetSets: 2 });
    await advanceGuide(2_000);
    await saveElsewhere(SESSIONS_STORAGE_KEY, []);
    await advanceGuide(3_000);
    expect(vm.timer.phase.value).toBe('SESSION_COMPLETE');
    expect(document.body.textContent).toContain('Saved to your Journal');
    expect(persistedSession()).toMatchObject({
      status: 'COMPLETED',
      completedSets: 2,
      sets: [{ setNumber: 1 }, { setNumber: 2 }],
    });
  });

  it('follows a new goal only until the rhythm is edited or in use', async () => {
    const mountFresh = async () => {
      localStorage.removeItem(LAST_CONFIG_STORAGE_KEY);
      wrapper = mount(BreathingPractice, {
        props: { goal: 'EXPLORE_PULSE_VARIABILITY' },
        global: { stubs: ['BreathingVisualizer'] },
      });
      await flushPromises();
      return (wrapper.vm as unknown as { config: BreathingConfig }).config;
    };

    let config = await mountFresh();
    await findByText(wrapper!, 'start practice')!.trigger('click');
    await wrapper!.setProps({ goal: 'RELAX' });
    expect(config.name).toBe('Quick Practice');
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Discard practice');
    // A shared beat preference is independent of edits to this rhythm.
    useStorage().setSoundTheme('water');
    await wrapper!.setProps({ goal: 'TRAIN_DIAPHRAGM' });
    expect(config.name).not.toBe('Quick Practice');
    expect(config.soundTheme).toBe('water');
    wrapper!.unmount();

    config = await mountFresh();
    config.inhaleTime = 6;
    await wrapper!.setProps({ goal: 'RELAX' });
    expect(config).toMatchObject({ name: 'Quick Practice', inhaleTime: 6 });
  });

  it('retries an unsaved guide choice without reverting it for the current practice', async () => {
    savePreferences({ prepare: false });
    wrapper = mount(BreathingPractice, {
      props: { openSettings: true },
      global: { stubs: ['BreathingVisualizer'] },
    });
    await flushPromises();
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new Error('Storage full');
    });
    const vm = wrapper.vm as unknown as { prepare: boolean };
    vm.prepare = true;
    await nextTick();
    expect(vm.prepare).toBe(true);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('could not be saved');
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).prepare).toBe(false);
    write.mockRestore();
    await clickBodyButton('Retry saving choices');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).prepare).toBe(true);
  });

  it('can retry saving an in-session view change without leaving the guide', async () => {
    savePreferences({ hideCountdown: false });
    await startRealPractice({ targetSets: 1 });
    const view = document.querySelector<HTMLButtonElement>('[aria-label="Hide countdown"]')!;
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new Error('Storage full');
    });
    view.click();
    await nextTick();
    write.mockRestore();
    expect(view.getAttribute('aria-pressed')).toBe('true');
    await clickBodyButton('Retry saving choices');
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).hideCountdown).toBe(true);
    expect(document.body.textContent).not.toContain('Retry saving choices');
  });

  it('defers a check-in preference change until the session ends', async () => {
    await startRealPractice({ targetSets: 1 });
    await saveElsewhere(SKIP_CHECK_INS_STORAGE_KEY, false);
    await advanceGuide(2000);
    expect(document.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
    await clickBodyButton('Done');
    await findByText(wrapper!, 'start practice')!.trigger('click');
    expect(document.querySelector('[data-testid="feeling-checkin"]')).not.toBeNull();
  });

  it('saves one view choice without undoing those made in another window', async () => {
    savePreferences({ horizon: false, prepare: false, ambienceVolume: 35 });
    const vm = (await startRealPractice()) as unknown as {
      horizon: boolean;
      prepare: boolean;
      volume: number;
    };
    const saved = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!);

    // A practice under way keeps its own view, and the next one follows the change.
    await saveElsewhere(PREFERENCES_STORAGE_KEY, { ...saved(), horizon: true });
    expect(vm.horizon).toBe(false);
    vm.volume = 60;
    await nextTick();
    expect(saved()).toMatchObject({ horizon: true, ambienceVolume: 60 });

    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Discard practice');
    expect(vm.horizon).toBe(true);
    await saveElsewhere(PREFERENCES_STORAGE_KEY, { ...saved(), prepare: true });
    expect(vm.prepare).toBe(true);
    expect(saved()).toMatchObject({ horizon: true, prepare: true, ambienceVolume: 60 });
  });

  describe('with practice settings saved in another window', () => {
    const elsewhere = {
      ...DEFAULT_BREATHING_CONFIG,
      name: 'Evening',
      inhaleTime: 9,
      ttsVoice: undefined,
    };
    const saved = () => JSON.parse(localStorage.getItem(LAST_CONFIG_STORAGE_KEY)!);
    const settings = () => (wrapper!.vm as unknown as { config: BreathingConfig }).config;
    async function mountPractice(props = {}) {
      wrapper = mount(BreathingPractice, { props, global: { stubs: ['BreathingVisualizer'] } });
      await flushPromises();
      await vi.advanceTimersByTimeAsync(400);
    }

    it('keeps the confirmation tied to its original name and rhythm across a storage event', async () => {
      const routine = useStorage().createConfig(elsewhere);
      localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(routine));
      await mountPractice();
      await wrapper!.get('[data-testid="open-practice-settings"]').trigger('click');
      settings().inhaleTime = 7;
      await clickBodyButton('Save routine');
      await saveElsewhere(LAST_CONFIG_STORAGE_KEY, { ...elsewhere, name: 'Elsewhere' });
      expect(document.querySelector('#overwrite-preset-title')?.textContent).toContain('Evening');
      await clickBodyButton('Replace');
      expect(useStorage().getConfig(routine.id!)).toMatchObject({ name: 'Evening', inhaleTime: 7 });
      expect(saved().name).toBe('Elsewhere');
    });

    it('keeps the draft when another window updates both the routine and the settings during confirmation', async () => {
      const routine = useStorage().createConfig(elsewhere);
      localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(routine));
      await mountPractice();
      await wrapper!.get('[data-testid="open-practice-settings"]').trigger('click');
      settings().inhaleTime = 7;
      await clickBodyButton('Save routine');
      const remote = useStorage().updateConfig(routine.id!, { inhaleTime: 5 });
      await saveElsewhere(LAST_CONFIG_STORAGE_KEY, remote);
      await clickBodyButton('Replace');
      expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
        'another window'
      );
      await clickBodyButton('OK');
      expect(settings().inhaleTime).toBe(7);
      expect(saved().inhaleTime).toBe(5);
      expect(useStorage().getConfig(routine.id!)?.inhaleTime).toBe(5);
    });

    it('preserves a newer external save while an older draft waits for autosave', async () => {
      const routine = useStorage().createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Mine' });
      localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(routine));
      await mountPractice({ openSettings: true, editingPresetId: routine.id });
      settings().inhaleTime = 7;
      await nextTick();
      await saveElsewhere(LAST_CONFIG_STORAGE_KEY, elsewhere);
      await vi.advanceTimersByTimeAsync(400);
      expect(saved()).toMatchObject({ name: 'Evening', inhaleTime: 9 });
      expect(settings().inhaleTime).toBe(7);
      await clickBodyButton('Use these settings');
      expect(saved()).toMatchObject({ name: 'Mine', inhaleTime: 7 });
    });

    it('checks for remote changes before autosaving even before the storage event', async () => {
      await mountPractice();
      settings().exhaleTime = 6;
      await nextTick();
      localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(elsewhere));
      await vi.advanceTimersByTimeAsync(400);
      expect(saved()).toMatchObject({ name: 'Evening', exhaleTime: 4 });
      expect(settings()).toMatchObject({ name: 'Evening', exhaleTime: 4 });
    });

    it('follows the check-in preference while idle and after a full storage clear', async () => {
      await mountPractice({ openSettings: true });
      const setting = document.querySelector('[data-testid="show-session-checkins"]')!;
      expect(setting.getAttribute('aria-checked')).toBe('false');
      await saveElsewhere(SKIP_CHECK_INS_STORAGE_KEY, false);
      expect(setting.getAttribute('aria-checked')).toBe('true');
      await saveElsewhere(SKIP_CHECK_INS_STORAGE_KEY, true);
      expect(setting.getAttribute('aria-checked')).toBe('false');
      localStorage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
      await nextTick();
      expect(setting.getAttribute('aria-checked')).toBe('true');
    });

    it('follows them at once, so a change here adds to them', async () => {
      await mountPractice();
      settings().ttsVoice = 'chosen-here';
      await vi.advanceTimersByTimeAsync(400);
      await saveElsewhere(LAST_CONFIG_STORAGE_KEY, elsewhere);
      expect(settings()).toMatchObject({ name: 'Evening', inhaleTime: 9, ttsVoice: undefined });
      expect(wrapper!.get('#practice-title').text()).toBe('Evening');

      // Following saves nothing. A late copy could undo the next change made over there.
      const write = vi.spyOn(localStorage, 'setItem');
      await vi.advanceTimersByTimeAsync(1000);
      expect(write).not.toHaveBeenCalled();

      settings().exhaleTime = 7;
      await vi.advanceTimersByTimeAsync(400);
      expect(saved()).toMatchObject({ name: 'Evening', inhaleTime: 9, exhaleTime: 7 });

      // Text that is not a valid setup changes nothing.
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await saveElsewhere(LAST_CONFIG_STORAGE_KEY, { inhaleTime: 'long' });
      expect(settings()).toMatchObject({ inhaleTime: 9, exhaleTime: 7 });
    });

    it('keeps the settings of a practice until it closes', async () => {
      const vm = await startRealPractice({ inhaleTime: 2 });
      await vi.advanceTimersByTimeAsync(400);
      await saveElsewhere(LAST_CONFIG_STORAGE_KEY, elsewhere);
      expect(settings().inhaleTime).toBe(2);
      expect(vm.timer.isRunning.value).toBe(true);

      await clickCheckInControl('session-header-exit');
      await clickBodyButton('Discard practice');
      expect(settings()).toMatchObject({ name: 'Evening', inhaleTime: 9 });
    });

    it('keeps a routine being edited, and a name being typed', async () => {
      const routine = useStorage().createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Mine' })!;
      const typedName = () => document.body.querySelector<HTMLInputElement>('#routine-name')!;
      localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(routine));
      await mountPractice({ openSettings: true, editingPresetId: routine.id });
      await saveElsewhere(LAST_CONFIG_STORAGE_KEY, elsewhere);
      expect(settings()).toMatchObject({ name: 'Mine', inhaleTime: 4 });
      await clickBodyButton('Save routine');
      expect(useStorage().getAllConfigs()).toMatchObject([{ name: 'Mine', inhaleTime: 4 }]);
      await clickBodyButton('Use these settings');
      expect(settings()).toMatchObject({ name: 'Mine', inhaleTime: 4 });
      wrapper!.unmount();

      await mountPractice({ openSettings: true });
      typedName().value = 'New one';
      typedName().dispatchEvent(new Event('input'));
      await saveElsewhere(LAST_CONFIG_STORAGE_KEY, elsewhere);
      expect(settings()).toMatchObject({ name: 'Evening', inhaleTime: 9 });
      expect(typedName().value).toBe('New one');
    });
  });

  it.each([0, 1])(
    'freezes a manual finish with %ss rest when completion cannot be saved, then retries',
    async (rest) => {
      const vm = await startRealPractice({ restBetweenSetsSeconds: rest });
      await advanceGuide(2_000);
      expect(vm.timer.phase.value).toBe(rest ? 'SET_REST' : 'SET_COMPLETE');
      expect(persistedSession().sets).toHaveLength(1);
      const write = rejectSessionWrites((session) => session.status === 'COMPLETED');

      await clickBodyButton('Finish practice');
      expect(document.body.textContent).toContain('could not be saved');
      expect(vm.currentSession).not.toBeNull();
      expect(persistedSession().status).toBe('IN_PROGRESS');
      const clicks = vi.mocked(soundService.playClick).mock.calls.length;
      const cues = tts.speak.mock.calls.length;

      // Nothing starts again while the problem is on screen.
      await advanceGuide(11_000);
      expect(vm.timer.currentSet.value).toBe(1);
      expect(vm.timer.phase.value).toBe('SESSION_COMPLETE');
      expect(soundService.playClick).toHaveBeenCalledTimes(clicks);
      expect(tts.speak).toHaveBeenCalledTimes(cues);
      expect(persistedSession().sets).toHaveLength(1);

      await clickBodyButton('OK');
      const dialog = document.body.querySelector('[data-testid="session-dialog"]')!;
      expect(dialog.querySelector('[data-testid="session-header-exit"]')).toBeNull();
      expect(dialog.textContent).not.toContain('Resume');
      expect(dialog.textContent).not.toContain('Start set');
      expect(dialog.textContent).not.toContain('Saved to your Journal');
      write.mockRestore();
      await clickBodyButton('Try saving again');
      expect(summary()).toEqual({ Time: '2s', Breath: '1', Set: '1' });
      expect(useStorage().getAllSessions()[0]).toMatchObject({
        status: 'COMPLETED',
        completedSets: 1,
      });
      expect(persistedSession()).toMatchObject({ status: 'COMPLETED', completedSets: 1 });
      expect(persistedSession().sets).toHaveLength(1);
      expect(typeof persistedSession().sets[0].completedAt).toBe('string');
      await clickBodyButton('Done');
      expect(vm.currentSession).toBeNull();
      expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();
    }
  );

  it('can leave an unfinished practice when save and discard both fail, without another write', async () => {
    const vm = await startRealPractice();
    const id = persistedSession().id;
    const release = vi.spyOn(vm.storage, 'releaseSession');
    const failure = rejectSessionWrites();
    try {
      await clickCheckInControl('session-header-exit');
      await clickBodyButton('Save and finish');
      await clickBodyButton('OK');
      await clickCheckInControl('session-header-exit');
      await clickBodyButton('Discard practice');
      expect(vm.timer.isPaused.value).toBe(true);
      expect(release).not.toHaveBeenCalled();
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('partial record');
      failure.mockClear();
      await clickBodyButton('Leave without saving');
      expect(failure.mock.calls.some(([key]) => key === SESSIONS_STORAGE_KEY)).toBe(false);
    } finally {
      failure.mockRestore();
    }
    expect(release).toHaveBeenCalledExactlyOnceWith(id);
    expect(vm.currentSession).toBeNull();
    expect(vm.timer.isRunning.value).toBe(false);
    expect(document.querySelector('[data-testid="session-dialog"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(persistedSession().status).toBe('IN_PROGRESS');
  });

  it('releases the practice when another window has already removed the discarded record', async () => {
    const vm = await startRealPractice();
    const id = persistedSession().id;
    const release = vi.spyOn(vm.storage, 'releaseSession');
    await clickCheckInControl('session-header-exit');
    await saveElsewhere(SESSIONS_STORAGE_KEY, []);
    await clickBodyButton('Discard practice');
    expect(release).toHaveBeenCalledExactlyOnceWith(id);
    expect(vm.currentSession).toBeNull();
    expect(vm.timer.isRunning.value).toBe(false);
    expect(useStorage().getAllSessions()).toEqual([]);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('allows leaving even if the Journal cannot delete a failed completion', async () => {
    const vm = await startRealPractice({ targetSets: 1 });
    const failure = rejectSessionWrites();
    await advanceGuide(2000);
    await clickBodyButton('OK');
    await clickBodyButton('Leave without saving');
    failure.mockRestore();
    expect(vm.currentSession).toBeNull();
    expect(document.querySelector('[data-testid="session-dialog"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('partial');
    expect(persistedSession().status).toBe('IN_PROGRESS');
  });

  it('offers a way out when a finished session cannot be saved', async () => {
    const vm = await startRealPractice({ targetSets: 1 });
    const write = rejectSessionWrites((session) => session.status === 'COMPLETED');
    await advanceGuide(2_000);
    expect(vm.timer.phase.value).toBe('SESSION_COMPLETE');
    await clickBodyButton('OK');
    await clickBodyButton('Try saving again');
    await clickBodyButton('OK');

    await clickBodyButton('Leave without saving');
    expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();
    expect(vm.currentSession).toBeNull();
    expect(useStorage().getAllSessions()).toEqual([]);
    write.mockRestore();
  });

  it('saves elapsed time in a partial hold without counting it as a completed set or hold', async () => {
    await startRealPractice({
      targetSets: 2,
      extendedHoldEnabled: true,
      extendedHoldType: 'EXHALE',
      extendedHoldMode: 'TOLERANCE',
    });
    await advanceGuide(3_500);
    await clickCheckInControl('session-header-exit');
    await advanceGuide(5_000);
    await clickBodyButton('Save and finish');
    expect(persistedSession()).toMatchObject({
      status: 'CANCELLED',
      completedSets: 0,
      sets: [
        {
          completedRepetitions: 1,
          extendedHolds: [],
          partialHold: { actualDuration: 1.5, type: 'EXHALE', mode: 'TOLERANCE' },
        },
      ],
    });
  });

  it('replaces a saved partial set after cancellation fails and the same set completes', async () => {
    const vm = await startRealPractice({ repetitions: 2, targetSets: 1 });
    await advanceGuide(2_000);
    const write = rejectSessionWrites((session) => session.status === 'CANCELLED');
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Save and finish');
    expect(document.body.textContent).toContain('could not be saved');
    expect(persistedSession()).toMatchObject({
      status: 'IN_PROGRESS',
      completedSets: 0,
      sets: [{ setNumber: 1, completedRepetitions: 1 }],
    });
    expect(persistedSession().sets[0].completedAt).toBeUndefined();
    write.mockRestore();
    await clickBodyButton('OK');
    expect(vm.timer.isPaused.value).toBe(true);
    await clickBodyButton('Resume');

    await advanceGuide(2_000);
    expect(vm.timer.phase.value).toBe('SESSION_COMPLETE');
    const saved = persistedSession();
    expect(saved.sets).toHaveLength(1);
    expect(saved).toMatchObject({
      status: 'COMPLETED',
      completedSets: 1,
      sets: [{ setNumber: 1, completedRepetitions: 2, completedAt: expect.any(String) }],
    });
    expect(useStorage().getAllSessions()[0].sets).toHaveLength(1);
    expect(useStorage().getAllSessions()[0].sets[0].completedAt).toBeInstanceOf(Date);
    expect(vm.currentSession).toEqual(useStorage().getAllSessions()[0]);
    expect(summary()).toEqual({ Time: '4s', Breaths: '2' });
  });

  it('saves the latest partial progress when cancellation is retried after continuing', async () => {
    const vm = await startRealPractice({ repetitions: 3, targetSets: 1 });
    await advanceGuide(2_000);
    const write = rejectSessionWrites((session) => session.status === 'CANCELLED');
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Save and finish');
    expect(persistedSession().sets[0].completedRepetitions).toBe(1);
    await clickBodyButton('OK');
    await clickBodyButton('Resume');

    await advanceGuide(2_000);
    write.mockRestore();
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Save and finish');
    expect(vm.currentSession).toBeNull();
    expect(vm.timer.isRunning.value).toBe(false);
    expect(persistedSession().sets).toHaveLength(1);
    expect(persistedSession()).toMatchObject({
      status: 'CANCELLED',
      completedSets: 0,
      sets: [{ setNumber: 1, completedRepetitions: 2 }],
    });
    expect(useStorage().getAllSessions()[0].sets[0].completedRepetitions).toBe(2);
    expect(document.body.textContent).toContain('Saved to your Journal');
  });

  it('retains a completed replacement when saving over partial progress also fails', async () => {
    const vm = await startRealPractice({ repetitions: 2, targetSets: 1 });
    await advanceGuide(2_000);
    const cancelWrite = rejectSessionWrites((session) => session.status === 'CANCELLED');
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Save and finish');
    await clickBodyButton('OK');
    cancelWrite.mockRestore();
    const completedWrite = rejectSessionWrites((session) =>
      session.sets.some((set) => !!set.completedAt)
    );
    await clickBodyButton('Resume');

    await advanceGuide(2_000);
    expect(vm.timer.phase.value).toBe('SESSION_COMPLETE');
    expect(vm.currentSession).not.toBeNull();
    expect(persistedSession()).toMatchObject({
      status: 'IN_PROGRESS',
      completedSets: 0,
      sets: [{ setNumber: 1, completedRepetitions: 1 }],
    });
    expect(persistedSession().sets[0].completedAt).toBeUndefined();
    expect(vm.currentSession).toEqual(useStorage().getAllSessions()[0]);
    await clickBodyButton('OK');
    await clickBodyButton('Try saving again');
    expect(persistedSession().sets).toHaveLength(1);
    expect(vm.currentSession).not.toBeNull();

    completedWrite.mockRestore();
    await clickBodyButton('OK');
    await clickBodyButton('Try saving again');
    expect(summary()).toEqual({ Time: '4s', Breaths: '2' });
    expect(persistedSession().sets).toHaveLength(1);
    expect(persistedSession()).toMatchObject({
      status: 'COMPLETED',
      completedSets: 1,
      sets: [{ setNumber: 1, completedRepetitions: 2, completedAt: expect.any(String) }],
    });
    expect(useStorage().getAllSessions()[0].sets[0].completedAt).toBeInstanceOf(Date);
  });

  it('stops between sets after a failed write and retries without duplicating a set', async () => {
    const vm = await startRealPractice({ targetSets: 2 });
    const allSetsWrite = rejectSessionWrites((session) => session.sets.length > 0);
    await advanceGuide(5_000);
    expect(vm.timer.phase.value).toBe('SET_COMPLETE');
    expect(vm.timer.currentSet.value).toBe(1);
    expect(persistedSession().sets).toEqual([]);
    expect(vm.currentSession).toEqual(useStorage().getAllSessions()[0]);
    allSetsWrite.mockRestore();

    const secondSetWrite = rejectSessionWrites((session) => session.sets.length === 2);
    await clickBodyButton('OK');
    await clickBodyButton('Try saving again');
    expect(persistedSession()).toMatchObject({
      status: 'IN_PROGRESS',
      completedSets: 1,
      sets: [{ setNumber: 1 }],
    });
    expect(vm.currentSession).not.toBeNull();
    expect(vm.currentSession).toEqual(useStorage().getAllSessions()[0]);
    await clickBodyButton('Start set 2');
    await advanceGuide(2_100);
    expect(vm.timer.phase.value).toBe('SESSION_COMPLETE');
    expect(persistedSession().sets).toHaveLength(1);
    secondSetWrite.mockRestore();

    await clickBodyButton('OK');
    await clickBodyButton('Try saving again');
    expect(summary()).toMatchObject({ Sets: '2' });
    expect(persistedSession()).toMatchObject({ status: 'COMPLETED', completedSets: 2 });
    expect(persistedSession().sets.map((set) => set.setNumber)).toEqual([1, 2]);
    expect(
      useStorage()
        .getAllSessions()[0]
        .sets.map((set) => set.setNumber)
    ).toEqual([1, 2]);
  });

  it('shows the completed holds after replacing partial progress from a failed cancellation', async () => {
    const vm = await startRealPractice({
      targetSets: 1,
      extendedHoldEnabled: true,
      extendedHoldType: 'EXHALE',
      extendedHoldMode: 'TIMED',
      extendedHoldDuration: 1,
      secondExtendedHoldEnabled: true,
      secondExtendedHoldType: 'INHALE',
      secondExtendedHoldMode: 'TIMED',
      secondExtendedHoldDuration: 1,
    });
    await advanceGuide(3_000);
    expect(vm.timer.phase.value).toBe('INHALE');
    const write = rejectSessionWrites((session) => session.status === 'CANCELLED');
    await clickCheckInControl('session-header-exit');
    await clickBodyButton('Save and finish');
    expect(persistedSession().sets).toHaveLength(1);
    expect(persistedSession().sets[0].extendedHolds).toHaveLength(1);
    write.mockRestore();
    await clickBodyButton('OK');
    await clickBodyButton('Resume');

    await advanceGuide(2_000);
    expect(vm.timer.phase.value).toBe('SESSION_COMPLETE');
    expect(persistedSession().sets[0].extendedHolds).toHaveLength(2);
    expect(vm.currentSession?.sets[0].extendedHolds).toHaveLength(2);
    expect(vm.currentSession).toEqual(useStorage().getAllSessions()[0]);
    expect(summary()).toMatchObject({ 'Longest hold': '1s' });
  });
});

function fullConfig(name: string): BreathingConfig {
  return {
    ...presetConfig(guidedPresets[0]),
    id: '33333333-3333-4333-8333-333333333333',
    name,
  };
}

function completed(id: string, name: string, startedAt: Date): Session {
  return {
    id,
    configSnapshot: fullConfig(name),
    status: 'COMPLETED',
    sets: [],
    targetSets: 0,
    completedSets: 0,
    startedAt,
    completedAt: startedAt,
  };
}

describe('BreathingPractice goal recommendations', () => {
  beforeEach(() => {
    localStorage.removeItem(SKIP_CHECK_INS_STORAGE_KEY);
    createSessionMock.mockReset();
    setSessionCheckInMock.mockReset();
    sessionsRef.value = [];
  });

  // Another routine is selected, so the recommended one is offered beside it.
  function mountWithGoal(goal: UserGoal = 'RELAX', ttsVoice?: string) {
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({ name: 'Evening wind-down', ttsEnabled: true, ttsVoice })
    );
    return mount(BreathingPractice, {
      props: { goal },
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });
  }

  const click = (wrapper: Wrapper, id: string) =>
    wrapper.get(`[data-testid="${id}"]`).trigger('click');

  async function startedWith(wrapper: Wrapper, id: string): Promise<BreathingConfig> {
    createSessionMock.mockReturnValue({ id, sets: [] });
    await click(wrapper, id);
    await skipCheckIn();
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    return createSessionMock.mock.calls[0][0] as BreathingConfig;
  }

  it('repeats the newest completed session with its own voice', async () => {
    const day = (date: string) => new Date(`2026-03-0${date}`);
    const active = completed('a0000000-0000-4000-8000-000000000001', 'Active', day('3'));
    const newest = completed('a0000000-0000-4000-8000-000000000002', 'Newest', day('2'));
    const older = completed('a0000000-0000-4000-8000-000000000003', 'Older', day('1'));
    newest.configSnapshot.ttsVoice = 'kokoro:af_bella';
    // Storage keeps sessions newest-first.
    sessionsRef.value = [
      { ...active, status: 'IN_PROGRESS', completedAt: undefined },
      newest,
      older,
    ];

    const wrapper = mountWithGoal('RELAX', 'kokoro:bf_emma');
    expect(await startedWith(wrapper, 'repeat-last')).toMatchObject({
      name: 'Newest',
      ttsVoice: 'kokoro:af_bella',
    });
    expect(tts.setVoiceByUri).toHaveBeenLastCalledWith('kokoro:af_bella');
  });

  it('starts the recommended routine with the chosen voice', async () => {
    const wrapper = mountWithGoal('RELAX', 'kokoro:bf_emma');
    expect(await startedWith(wrapper, 'start-recommended')).toMatchObject({
      name: 'Stress Relief (Quick)',
      ttsVoice: 'kokoro:bf_emma',
    });
    expect(tts.setVoiceByUri).toHaveBeenLastCalledWith('kokoro:bf_emma');
  });

  it('opens the recommended routine in practice settings', async () => {
    const wrapper = mountWithGoal('RELAX', 'kokoro:bf_emma');
    await click(wrapper, 'adjust-recommended');

    const vm = wrapper.vm as unknown as { config: BreathingConfig; showConfigModal: boolean };
    expect(vm.config).toMatchObject({ name: 'Stress Relief (Quick)', ttsVoice: 'kokoro:bf_emma' });
    expect(vm.showConfigModal).toBe(true);
    expect(createSessionMock).not.toHaveBeenCalled();
    // It is the selected routine now, so it is no longer offered separately.
    expect(wrapper.find('[data-testid="routine-shortcuts"]').exists()).toBe(false);
  });

  it('suggests a pulse reading when that is the goal', async () => {
    const wrapper = mountWithGoal('EXPLORE_PULSE_VARIABILITY');
    await click(wrapper, 'open-lab');
    expect(wrapper.emitted('switch-tab')).toEqual([['lab']]);
  });
});

describe('Android icon shortcuts', () => {
  const main = resolve(process.cwd(), 'android/app/src/main');

  it('open through a forwarding activity outside the task Android clears', () => {
    const shortcuts = readFileSync(resolve(main, 'res/xml/shortcuts.xml'), 'utf8');
    const targets = [...shortcuts.matchAll(/targetClass="([^"]+)"/g)].map((match) => match[1]);
    expect(targets).toEqual(Array(2).fill('com.breathinflow.app.ShortcutActivity'));
    const manifest = readFileSync(resolve(main, 'AndroidManifest.xml'), 'utf8');
    const forwarder = manifest.match(/<activity[^>]*"\.ShortcutActivity"[^>]*>/)?.[0];
    expect(forwarder).toContain('android:taskAffinity=""');
  });
});
