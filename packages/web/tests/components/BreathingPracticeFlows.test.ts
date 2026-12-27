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
const addSetMock = vi.fn();
const addExtendedHoldMock = vi.fn();
const completeSessionMock = vi.fn();
const updateSessionMock = vi.fn();
const createConfigMock = vi.fn();
const setSessionCheckInMock = vi.fn();
const sessionsRef = ref<Session[]>([]);

let speakMock: ReturnType<typeof vi.fn>;
let loadVoicesMock: ReturnType<typeof vi.fn>;
let setVoiceMock: ReturnType<typeof vi.fn>;
let setTtsEnabledMock: ReturnType<typeof vi.fn>;
let hasNativeSupportMock: ReturnType<typeof vi.fn>;

const cancelSessionMock = vi.fn();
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
            addSetToSession: addSetMock,
            addExtendedHoldToSet: addExtendedHoldMock,
            completeSession: completeSessionMock,
            cancelSession: cancelSessionMock,
            updateSession: updateSessionMock,
            setSessionCheckIn: setSessionCheckInMock,
            createConfig: createConfigMock,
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
  // Provide a fake timer object that allows tests to trigger callbacks
  return {
    useBreathingTimer: (config: BreathingConfig, opts: Record<string, unknown>) => {
      if (useRealPracticeServices) return actual.useBreathingTimer(config, opts);
      const phase = ref('IDLE');
      const pausedPhase = ref<string | null>(null);
      const isRunning = ref(false);
      const isPaused = ref(false);
      const currentSet = ref(1);
      const currentRepetition = ref(0);
      const currentTime = ref(0);
      const totalPhaseTime = ref(0);
      const breathingScale = ref(1);
      const extendedHoldElapsed = ref(0);
      const isFirstExtendedHold = ref(true);

      return {
        phase,
        pausedPhase,
        isRunning,
        isPaused,
        currentSet,
        currentRepetition,
        currentTime,
        totalPhaseTime,
        breathingScale,
        extendedHoldElapsed,
        isFirstExtendedHold,
        start: () => {
          isRunning.value = true;
        },
        pause: () => {
          if (!isRunning.value || isPaused.value) return;
          pausedPhase.value = phase.value;
          isPaused.value = true;
          phase.value = 'PAUSED';
        },
        stop: () => {
          isRunning.value = false;
          phase.value = 'IDLE';
        },
        nextSet: () => {
          currentSet.value += 1;
          phase.value = 'INHALE';
        },
        finish: () => {
          isRunning.value = false;
          phase.value = 'SESSION_COMPLETE';
          (opts.onSessionComplete as ((data: Record<string, unknown>) => void) | undefined)?.({});
        },
        endExtendedHold: () => {
          // simulate ending an extended hold (default values)
          (
            opts.onExtendedHoldEnd as
              ((duration: number, type: string, data: Record<string, unknown>) => void) | undefined
          )?.(12, 'INHALE', {});
        },
        // Test helpers that the test can call via wrapper.vm.timer
        triggerSetComplete: (setNum = 1) => {
          (
            opts.onSetComplete as
              ((setNum: number, data: Record<string, unknown>) => void) | undefined
          )?.(setNum, {});
          phase.value = 'SET_COMPLETE';
        },
        triggerSessionComplete: () => {
          (opts.onSessionComplete as ((data: Record<string, unknown>) => void) | undefined)?.({});
          phase.value = 'SESSION_COMPLETE';
        },
        triggerTimedRestComplete: () => {
          currentSet.value += 1;
          currentRepetition.value = 1;
          phase.value = 'INHALE';
          (
            opts.onPhaseChange as
              ((phase: string, data: Record<string, unknown>) => void) | undefined
          )?.('INHALE', {
            currentSet: currentSet.value,
            currentRepetition: currentRepetition.value,
          });
        },
      };
    },
  };
});

vi.mock('@/services/ttsService', () => ({
  ttsService: {
    stop: vi.fn(),
    get speak() {
      speakMock = speakMock ?? vi.fn();
      return speakMock;
    },
    get loadVoices() {
      loadVoicesMock = loadVoicesMock ?? vi.fn().mockResolvedValue([]);
      return loadVoicesMock;
    },
    get setVoiceByUri() {
      setVoiceMock = setVoiceMock ?? vi.fn();
      return setVoiceMock;
    },
    get setEnabled() {
      setTtsEnabledMock = setTtsEnabledMock ?? vi.fn();
      return setTtsEnabledMock;
    },
    get hasNativeSupport() {
      hasNativeSupportMock = hasNativeSupportMock ?? vi.fn().mockReturnValue(false);
      return hasNativeSupportMock;
    },
  },
}));

type Wrapper = ReturnType<typeof mount>;

// Clicking Start opens the optional pre-session check-in before any session is
// created. These helpers drive that prompt so existing flows and new ones can
// resolve it explicitly.
function findByText(wrapper: Wrapper, text: string) {
  return wrapper.findAll('button').find((b) => b.text().toLowerCase().includes(text));
}

async function skipBeforeCheckIn(_wrapper: Wrapper) {
  const skip = document.body.querySelector<HTMLElement>('[data-testid="checkin-skip"]');
  if (skip) {
    skip.click();
    await nextTick();
  }
}

async function clickCheckInControl(testId: string) {
  const control = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  expect(control).not.toBeNull();
  control?.click();
  await nextTick();
}

async function startPracticeAndSkip(wrapper: Wrapper) {
  const startBtn = findByText(wrapper, 'start practice');
  if (startBtn) await startBtn.trigger('click');
  await nextTick();
  await skipBeforeCheckIn(wrapper);
}

describe('BreathingPractice flows', () => {
  beforeEach(() => {
    localStorage.removeItem(SKIP_CHECK_INS_STORAGE_KEY);
    createSessionMock.mockReset();
    addSetMock.mockReset();
    addExtendedHoldMock.mockReset();
    completeSessionMock.mockReset();
    updateSessionMock.mockReset();
    createConfigMock.mockReset();
    setSessionCheckInMock.mockReset();
    setSessionCheckInMock.mockReturnValue({ id: 'saved-check-in' });
    cancelSessionMock.mockReset();
    sessionsRef.value = [];

    speakMock = vi.fn();
    loadVoicesMock = vi.fn().mockResolvedValue([]);
    setVoiceMock = vi.fn();
    setTtsEnabledMock = vi.fn();
    hasNativeSupportMock = vi.fn().mockReturnValue(false);
  });

  it('creates a session when starting practice and adds a set on set-complete', async () => {
    // createSession should return a session object
    createSessionMock.mockReturnValue({ id: 'sess-1', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: {
          selectedConfig: ref(null),
          clearSelectedConfig: vi.fn(),
        },
        stubs: ['BreathingVisualizer'],
      },
    });

    // Click Start practice button, then dismiss the optional pre-session check-in
    await startPracticeAndSkip(wrapper);

    expect(createSessionMock).toHaveBeenCalled();
    // simulate set complete via the mocked timer helper
    const vm = wrapper.vm as unknown as Record<string, unknown>;
    (vm as { timer: { triggerSetComplete: (n?: number) => void } }).timer.triggerSetComplete(1);
    // wait for DOM to update
    await (vm as { $nextTick: () => Promise<void> }).$nextTick();
    expect(addSetMock).toHaveBeenCalled();
  });

  it('opens a fresh set record when timed rest starts the next set automatically', async () => {
    createSessionMock.mockReturnValue({ id: 'sess-rest', sets: [] });
    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    await startPracticeAndSkip(wrapper);

    const vm = wrapper.vm as unknown as {
      timer: {
        triggerSetComplete: (setNumber?: number) => void;
        triggerTimedRestComplete: () => void;
      };
      currentSetData: { setNumber: number } | null;
    };
    vm.timer.triggerSetComplete(1);
    vm.timer.triggerTimedRestComplete();
    await nextTick();

    expect(vm.currentSetData?.setNumber).toBe(2);
    wrapper.unmount();
  });

  it('blocks starting practice when timing settings are invalid', async () => {
    const wrapper = mount(BreathingPractice, {
      global: {
        provide: {
          selectedConfig: ref(null),
          clearSelectedConfig: vi.fn(),
        },
        stubs: ['BreathingVisualizer'],
      },
    });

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

  it('records extended hold when ending hold', async () => {
    createSessionMock.mockReturnValue({ id: 'sess-2', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    // start session
    await startPracticeAndSkip(wrapper);

    // Call endExtendedHold which calls into the mocked timer.endExtendedHold
    // The release hold button only appears when phase is an EXTENDED_* state, so call the timer helper directly
    const vm = wrapper.vm as unknown as Record<string, unknown>;
    (vm as { timer: { endExtendedHold: () => void } }).timer.endExtendedHold();

    // Hold should be stored on the current set data, not persisted yet
    const currentSetData = (vm as { currentSetData?: { extendedHolds?: unknown[] } })
      .currentSetData;
    expect(currentSetData?.extendedHolds?.length ?? 0).toBe(1);
    expect(addExtendedHoldMock).not.toHaveBeenCalled();

    // Persist when set completes
    (vm as { timer: { triggerSetComplete: (n?: number) => void } }).timer.triggerSetComplete(1);
    await (vm as { $nextTick: () => Promise<void> }).$nextTick();
    expect(addSetMock).toHaveBeenCalled();
  });

  it('ends a session finished by hand on the same summary as any other', async () => {
    createSessionMock.mockReturnValue({ id: 'sess-3', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSetComplete: (n?: number) => void };
      finishSession: () => void;
    };
    vm.timer.triggerSetComplete(1);
    await nextTick();
    vm.finishSession();
    await nextTick();

    expect(completeSessionMock).toHaveBeenCalledOnce();
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="session-dialog"] .session-summary')?.textContent
    ).toContain('Saved to your Journal');
    wrapper.unmount();
  });

  it('save preset requires a name and then saves', async () => {
    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
      },
      attachTo: document.body,
    });

    await nextTick(); // Wait for component to render

    // Open config modal directly
    const vm = wrapper.vm as unknown as Record<string, unknown>;
    (vm as { showConfigModal?: boolean }).showConfigModal = true;
    await nextTick(); // Wait for modal DOM to render

    // Modal should be visible in document.body (Teleported)
    expect(document.body.textContent).toContain('Practice settings');

    // Find Save routine button in document.body (Teleported)
    let buttons = document.body.querySelectorAll('button');
    let saveBtn = Array.from(buttons).find((b) =>
      b.textContent?.includes('Save routine')
    ) as HTMLElement;
    expect(saveBtn).toBeTruthy();
    saveBtn.click();
    await nextTick();

    // Check that error modal appears in document.body
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'Give your routine a name first.'
    );

    // Close the error modal
    const okBtn = document.body.querySelector('[role="alert"] button') as HTMLElement;
    expect(okBtn).toBeTruthy();
    okBtn.click();
    await nextTick();

    // Fill in a name and click again - find input in document.body
    const nameInput = document.body.querySelector('#routine-name') as HTMLInputElement;
    expect(nameInput).toBeTruthy();
    nameInput.value = 'Morning';
    nameInput.dispatchEvent(new Event('input'));
    await nextTick();

    // Find save button again
    buttons = document.body.querySelectorAll('button');
    saveBtn = Array.from(buttons).find((b) =>
      b.textContent?.includes('Save routine')
    ) as HTMLElement;
    expect(saveBtn).toBeTruthy();
    saveBtn.click();
    await nextTick();

    expect(createConfigMock).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('keeps the settings title and actions in view while the form scrolls', async () => {
    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="open-practice-settings"]').trigger('click');
    await nextTick();

    const body = document.querySelector('[data-testid="configure-practice-body"]');
    const header = document.querySelector('[data-testid="configure-practice-header"]');
    expect(body?.classList.contains('overflow-y-auto')).toBe(true);
    expect(body?.contains(header ?? null)).toBe(false);
    expect(body?.nextElementSibling?.textContent).toContain('Use these settings');
    expect(header?.querySelector('[data-testid="close-practice-settings"]')).not.toBeNull();
    wrapper.unmount();
  });

  it('does not add a set when onSetComplete is called and no current set data exists', async () => {
    // do not start session
    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    // Call the mocked timer helper directly via vm.timer
    const vm = wrapper.vm as unknown as Record<string, unknown>;
    (vm as { timer: { triggerSetComplete: (n?: number) => void } }).timer.triggerSetComplete(1);
    // allow DOM updates
    await (vm as { $nextTick: () => Promise<void> }).$nextTick();

    expect(addSetMock).not.toHaveBeenCalled();
  });

  it('startNextSet populates new currentSetData and advances the timer set', async () => {
    createSessionMock.mockReturnValue({ id: 'sess-10', sets: [] });
    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    // start a session
    await startPracticeAndSkip(wrapper);
    // call startNextSet method directly
    const vm = wrapper.vm as unknown as Record<string, unknown>;
    (vm as { startNextSet: () => void }).startNextSet();
    await (vm as { $nextTick: () => Promise<void> }).$nextTick();

    // currentSetData should be populated
    expect((vm as { currentSetData?: unknown }).currentSetData).not.toBeNull();
    // timer currentSet should be > 1
    expect(
      (vm as { timer: { currentSet: { value: number } } }).timer.currentSet.value
    ).toBeGreaterThanOrEqual(1);
  });

  it('resetExercise stops the timer and clears session and set data', async () => {
    createSessionMock.mockReturnValue({ id: 'sess-11', sets: [] });
    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    // start then reset
    await startPracticeAndSkip(wrapper);
    // call resetExercise
    const vm = wrapper.vm as unknown as Record<string, unknown>;
    (vm as { resetExercise: () => void }).resetExercise();
    await (vm as { $nextTick: () => Promise<void> }).$nextTick();

    // session and set data cleared
    expect((vm as { currentSession?: unknown }).currentSession).toBeNull();
    expect((vm as { currentSetData?: unknown }).currentSetData).toBeNull();
  });

  it('saveSessionNotes does nothing when no session is active', async () => {
    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    // ensure no session
    const vm = wrapper.vm as unknown as Record<string, unknown>;
    (vm as { sessionNotes?: string }).sessionNotes = 'test';
    // call saveSessionNotes directly
    (vm as { saveSessionNotes?: () => void }).saveSessionNotes?.();

    expect(updateSessionMock).not.toHaveBeenCalled();
  });

  it('remembers skip every time, bypasses both prompts, and allows re-enabling in settings', async () => {
    createSessionMock.mockReturnValue({ id: 'skip-always', sets: [] });
    const options = {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    };
    let wrapper = mount(BreathingPractice, options);
    await findByText(wrapper, 'start practice')!.trigger('click');
    await clickCheckInControl('checkin-skip-always');
    await skipBeforeCheckIn(wrapper);
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    (
      wrapper.vm as unknown as { timer: { triggerSessionComplete: () => void } }
    ).timer.triggerSessionComplete();
    await nextTick();
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
    wrapper.unmount();

    wrapper = mount(BreathingPractice, options);
    await findByText(wrapper, 'start practice')!.trigger('click');
    expect(createSessionMock).toHaveBeenCalledTimes(2);
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).toBeNull();
    wrapper.unmount();

    wrapper = mount(BreathingPractice, { ...options, props: { openSettings: true } });
    await nextTick();
    const setting = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="show-session-checkins"]'
    )!;
    expect(setting.getAttribute('aria-checked')).toBe('false');
    setting.click();
    await nextTick();
    wrapper.unmount();

    wrapper = mount(BreathingPractice, options);
    await findByText(wrapper, 'start practice')!.trigger('click');
    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).not.toBeNull();
    expect(createSessionMock).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('skipping the pre-session prompt starts immediately with no check-in attached', async () => {
    createSessionMock.mockReturnValue({ id: 'skip-before', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    const startBtn = findByText(wrapper, 'start practice');
    await startBtn!.trigger('click');
    await nextTick();

    // No session is created until the check-in resolves.
    expect(createSessionMock).not.toHaveBeenCalled();

    await skipBeforeCheckIn(wrapper);

    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(setSessionCheckInMock).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('shows a retryable start error even when check-ins are disabled', async () => {
    localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, 'true');
    createSessionMock.mockImplementationOnce(() => {
      throw new Error('Your session could not be saved.');
    });
    const wrapper = mount(BreathingPractice, {
      global: { stubs: ['BreathingVisualizer'] },
    });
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
      const wrapper = mount(BreathingPractice, {
        global: { stubs: ['BreathingVisualizer'] },
        attachTo: document.body,
      });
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

  it.each(['manual', 'automatic'] as const)(
    'retains a %s completion after a failed save and retries before leaving',
    async (completion) => {
      localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, 'true');
      createSessionMock.mockReturnValue({ id: 'retry-completion', sets: [] });
      completeSessionMock.mockImplementationOnce(() => {
        throw new Error('Completed session could not be saved.');
      });
      const wrapper = mount(BreathingPractice, {
        global: { stubs: ['BreathingVisualizer'] },
      });
      await findByText(wrapper, 'start practice')!.trigger('click');
      const vm = wrapper.vm as unknown as {
        currentSession: { id: string } | null;
        finishSession: () => void;
        resetExercise: () => void;
        timer: { triggerSessionComplete: () => void; triggerSetComplete: () => void };
      };
      if (completion === 'automatic') vm.timer.triggerSessionComplete();
      else {
        vm.timer.triggerSetComplete();
        vm.finishSession();
      }
      await nextTick();
      expect(vm.currentSession?.id).toBe('retry-completion');
      expect(document.body.textContent).toContain('Completed session could not be saved.');
      expect(completeSessionMock).toHaveBeenCalledTimes(1);

      // System Back and the button both retry; leaving is a separate step.
      if (completion === 'automatic') vm.resetExercise();
      else vm.finishSession();
      await nextTick();
      expect(completeSessionMock).toHaveBeenCalledTimes(2);
      expect(document.body.querySelector('.session-summary')).not.toBeNull();
      vm.resetExercise();
      expect(vm.currentSession).toBeNull();
    }
  );

  it('retains an unsaved completed set and retries it before recording session completion', async () => {
    localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, 'true');
    createSessionMock.mockReturnValue({ id: 'retry-set', sets: [] });
    addSetMock.mockImplementation(() => {
      throw new Error('Set could not be saved.');
    });
    const wrapper = mount(BreathingPractice, { global: { stubs: ['BreathingVisualizer'] } });
    await findByText(wrapper, 'start practice')!.trigger('click');
    const vm = wrapper.vm as unknown as {
      currentSession: { id: string } | null;
      resetExercise: () => void;
      timer: { triggerSetComplete: () => void; triggerSessionComplete: () => void };
    };
    expect(() => vm.timer.triggerSetComplete()).not.toThrow();
    vm.timer.triggerSessionComplete();
    await nextTick();
    expect(completeSessionMock).not.toHaveBeenCalled();
    expect(vm.currentSession?.id).toBe('retry-set');
    expect(document.body.textContent).toContain('Set could not be saved.');

    addSetMock.mockReturnValue({ id: 'retry-set', sets: [{ setNumber: 1 }] });
    vm.resetExercise();
    await nextTick();
    expect(addSetMock).toHaveBeenLastCalledWith(
      'retry-set',
      expect.objectContaining({ setNumber: 1 })
    );
    expect(completeSessionMock).toHaveBeenCalledOnce();
    expect(document.body.querySelector('.session-summary')).not.toBeNull();
  });

  it('attaches a submitted pre-score to the session created by that start', async () => {
    createSessionMock.mockReturnValue({ id: 'attach-before', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    const startBtn = findByText(wrapper, 'start practice');
    await startBtn!.trigger('click');
    await nextTick();

    await clickCheckInControl('feeling-score-2');
    await clickCheckInControl('checkin-submit');

    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(createSessionMock).toHaveBeenCalledWith(expect.any(Object), { before: 2 });
    expect(setSessionCheckInMock).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('keeps the pre-session response available for retry when session storage fails', async () => {
    createSessionMock.mockImplementationOnce(() => {
      throw new Error('Your session could not be saved.');
    });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });
    await findByText(wrapper, 'start practice')!.trigger('click');
    await nextTick();
    await clickCheckInControl('feeling-score-2');
    await clickCheckInControl('checkin-submit');

    expect(document.body.querySelector('[data-testid="feeling-checkin"]')).not.toBeNull();
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'could not be saved'
    );

    createSessionMock.mockReturnValueOnce({ id: 'retry-before', sets: [] });
    await clickCheckInControl('checkin-submit');
    expect(createSessionMock).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('persists no orphan check-in when the start is rejected', async () => {
    // A rejected start yields no session, so a submitted pre-score has nothing
    // to attach to.
    createSessionMock.mockReturnValue(undefined);

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    const startBtn = findByText(wrapper, 'start practice');
    await startBtn!.trigger('click');
    await nextTick();

    await clickCheckInControl('feeling-score-2');
    await clickCheckInControl('checkin-submit');

    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(setSessionCheckInMock).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('persists completion before showing the post-session prompt', async () => {
    createSessionMock.mockReturnValue({ id: 'post-order', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSessionComplete: () => void };
    };
    vm.timer.triggerSessionComplete();
    await nextTick();

    // Completion is persisted first; only then does the post prompt appear.
    expect(completeSessionMock).toHaveBeenCalledWith('post-order');
    expect(document.body.querySelector('[data-testid="checkin-skip"]')).not.toBeNull();
    wrapper.unmount();
  });

  it('cancels a pending start on system Back instead of starting without a score', async () => {
    const wrapper = mount(BreathingPractice, {
      attachTo: document.body,
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });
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

    const wrapper = mount(BreathingPractice, {
      attachTo: document.body,
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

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

    wrapper.unmount();
  });

  it('saves post-session data without completing the session again', async () => {
    createSessionMock.mockReturnValue({ id: 'post-save', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSessionComplete: () => void };
    };
    vm.timer.triggerSessionComplete();
    await nextTick();
    expect(completeSessionMock).toHaveBeenCalledTimes(1);

    await clickCheckInControl('feeling-score-4');
    await clickCheckInControl('checkin-submit');

    expect(setSessionCheckInMock).toHaveBeenCalledWith('post-save', { after: 4 });
    // Dismissing the prompt must never re-run completion.
    expect(completeSessionMock).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('keeps a post-session response available until a failed save is retried', async () => {
    createSessionMock.mockReturnValue({ id: 'post-retry', sets: [] });
    setSessionCheckInMock
      .mockImplementationOnce(() => {
        throw new Error('Check-in could not be saved.');
      })
      .mockReturnValueOnce({ id: 'post-retry' });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });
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
    wrapper.unmount();
  });

  it('skipping the post-session prompt leaves completion intact', async () => {
    createSessionMock.mockReturnValue({ id: 'post-skip', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSessionComplete: () => void };
    };
    vm.timer.triggerSessionComplete();
    await nextTick();
    expect(completeSessionMock).toHaveBeenCalledTimes(1);

    await skipBeforeCheckIn(wrapper);

    expect(setSessionCheckInMock).not.toHaveBeenCalled();
    expect(completeSessionMock).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('keeps the header exit confirmation for an active session', async () => {
    createSessionMock.mockReturnValue({ id: 'active-header-exit', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    await startPracticeAndSkip(wrapper);

    const headerExit = document.body.querySelector<HTMLElement>(
      '[data-testid="session-header-exit"]'
    );
    expect(headerExit).not.toBeNull();
    expect(headerExit?.textContent?.trim()).toBe('Stop');

    headerExit?.click();
    await nextTick();

    expect(document.body.querySelector('[data-testid="session-dialog"]')).not.toBeNull();
    expect(
      document.body.querySelector<HTMLElement>('[data-testid="stop-confirmation"]')?.style.display
    ).not.toBe('none');
  });

  it('returns to the Practice screen from the primary completion action', async () => {
    createSessionMock.mockReturnValue({ id: 'post-return-primary', sets: [] });

    const wrapper = mount(BreathingPractice, {
      global: {
        provide: { selectedConfig: ref(null), clearSelectedConfig: vi.fn() },
        stubs: ['BreathingVisualizer'],
      },
    });

    await startPracticeAndSkip(wrapper);
    const vm = wrapper.vm as unknown as {
      timer: { triggerSessionComplete: () => void };
    };
    vm.timer.triggerSessionComplete();
    await nextTick();
    await skipBeforeCheckIn(wrapper);

    const backButton = document.body.querySelector<HTMLElement>('[data-testid="back-to-practice"]');
    expect(backButton).not.toBeNull();
    expect(backButton?.textContent?.trim()).toBe('Done');
    // One way out: the header keeps only the name.
    expect(document.body.querySelector('[data-testid="session-header-exit"]')).toBeNull();

    backButton?.click();
    await nextTick();

    expect(document.body.querySelector('[data-testid="session-dialog"]')).toBeNull();
    expect(findByText(wrapper, 'start practice')).toBeTruthy();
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
    speakMock = vi.fn();
    loadVoicesMock = vi.fn().mockResolvedValue([]);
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
    wrapper = mount(BreathingPractice, { global: { stubs: ['BreathingVisualizer'] } });
    await flushPromises();
    await findByText(wrapper, 'start practice')!.trigger('click');
    return wrapper.vm as unknown as {
      timer: ReturnType<typeof useBreathingTimer>;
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

  function rejectSessionWrites(predicate: (session: Session) => boolean) {
    const write = localStorage.setItem.bind(localStorage);
    return vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === SESSIONS_STORAGE_KEY && JSON.parse(value).some(predicate)) {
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
    await clickBodyButton('Try saving again');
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
    speakMock.mockClear();
    await advanceGuide(9_000);
    expect(speakMock).not.toHaveBeenCalled();
    expect(useStorage().sessions.value).toHaveLength(0);
  });

  it('leaves newer saved settings alone when only the shared sound theme changes', async () => {
    wrapper = mount(BreathingPractice, { global: { stubs: ['BreathingVisualizer'] } });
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
    expect(speakMock).toHaveBeenLastCalledWith('Full Breath Out', expect.any(Object));
    speakMock.mockClear();
    await clickBodyButton('Voice');
    expect(setTtsEnabledMock).toHaveBeenLastCalledWith(false);
    await clickBodyButton('Pause');
    await clickBodyButton('Resume');
    expect(setMetronomeEnabled).toHaveBeenLastCalledWith(false);
    await advanceGuide(4_000);
    expect(speakMock).not.toHaveBeenCalled();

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
    expect(speakMock).not.toHaveBeenCalled();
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
      const cues = speakMock.mock.calls.length;

      // Nothing starts again while the problem is on screen.
      await advanceGuide(11_000);
      expect(vm.timer.currentSet.value).toBe(1);
      expect(vm.timer.phase.value).toBe('SESSION_COMPLETE');
      expect(soundService.playClick).toHaveBeenCalledTimes(clicks);
      expect(speakMock).toHaveBeenCalledTimes(cues);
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
    await skipBeforeCheckIn(wrapper);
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
    expect(setVoiceMock).toHaveBeenLastCalledWith('kokoro:af_bella');
    wrapper.unmount();
  });

  it('starts the recommended routine with the chosen voice', async () => {
    const wrapper = mountWithGoal('RELAX', 'kokoro:bf_emma');
    expect(await startedWith(wrapper, 'start-recommended')).toMatchObject({
      name: 'Stress Relief (Quick)',
      ttsVoice: 'kokoro:bf_emma',
    });
    expect(setVoiceMock).toHaveBeenLastCalledWith('kokoro:bf_emma');
    wrapper.unmount();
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
    wrapper.unmount();
  });

  it('suggests a pulse reading when that is the goal', async () => {
    const wrapper = mountWithGoal('EXPLORE_PULSE_VARIABILITY');
    await click(wrapper, 'open-lab');
    expect(wrapper.emitted('switch-tab')).toEqual([['lab']]);
    wrapper.unmount();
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
