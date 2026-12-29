import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { nextTick, ref } from 'vue';
import {
  DEFAULT_BREATHING_CONFIG,
  MAX_PRESET_NAME_LENGTH,
  MAX_SESSION_NOTES_LENGTH,
  type SoundTheme,
} from '@breath-in-flow/shared';
import { LAST_CONFIG_STORAGE_KEY, SKIP_CHECK_INS_STORAGE_KEY } from '@/constants/storageKeys';
import { soundService } from '@/services/soundService';
import { goBackInModal } from '@/composables/useModalIsolation';
import BreathingPractice from '@/components/BreathingPractice.vue';

const { keepAwakeMock, allowSleepMock, addAppListener, removeAppListener, isNativePlatform } =
  vi.hoisted(() => ({
    keepAwakeMock: vi.fn(),
    allowSleepMock: vi.fn(),
    addAppListener: vi.fn(),
    removeAppListener: vi.fn(),
    isNativePlatform: vi.fn(),
  }));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform, getPlatform: () => 'ios' },
}));

vi.mock('@capacitor/app', () => ({
  App: { addListener: addAppListener },
}));

vi.mock('@capacitor-community/keep-awake', () => ({
  KeepAwake: { keepAwake: keepAwakeMock, allowSleep: allowSleepMock },
}));

enableAutoUnmount(afterEach);

const startMock = vi.fn();
const pauseMock = vi.fn();
const resumeMock = vi.fn();
const stopMock = vi.fn();
const nextSetMock = vi.fn();
const finishMock = vi.fn();
const endExtendedHoldMock = vi.fn();
const isRunning = ref(false);
const timerIsPaused = ref(false);
const timerPhase = ref('IDLE');
const timerPausedPhase = ref<string | null>(null);
const timerCurrentTime = ref(0);
const timerTotalPhaseTime = ref(0);

const createSessionMock = vi.fn();
const addSetMock = vi.fn();
const completeSessionMock = vi.fn();
const cancelSessionMock = vi.fn();
const updateSessionMock = vi.fn();
const createConfigMock = vi.fn();
const updateConfigMock = vi.fn();
const deleteConfigMock = vi.fn();
const deleteSessionMock = vi.fn();
const getAllConfigsMock = vi.fn(() => [] as Array<{ id?: string; name: string }>);
const getSessionMock = vi.fn(() => ({
  id: 'test-session',
  sets: [] as Array<{ setNumber: number }>,
}));
const soundTheme = ref<SoundTheme>('wood');
const setSoundThemeMock = vi.fn((theme: SoundTheme) => {
  soundTheme.value = theme;
});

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

let lastTimerOptions: Record<string, unknown> | undefined;
let changeAppState: (state: { isActive: boolean }) => void;

vi.mock('@/composables/useStorage', () => ({
  useStorage: () => ({
    sessions: ref([]),
    createSession: createSessionMock,
    restoreSession: vi.fn(),
    releaseSession: vi.fn(),
    addSetToSession: addSetMock,
    completeSession: completeSessionMock,
    cancelSession: cancelSessionMock,
    updateSession: updateSessionMock,
    withJournalWrite: (write: () => void) => write(),
    createConfig: createConfigMock,
    updateConfig: updateConfigMock,
    deleteConfig: deleteConfigMock,
    deleteSession: deleteSessionMock,
    getSoundTheme: () => soundTheme.value,
    setSoundTheme: setSoundThemeMock,
    soundTheme,
    practiceResetVersion: ref(0),
    getAllConfigs: getAllConfigsMock,
    getSession: getSessionMock,
  }),
}));

const hasAnyMeasurementsMock = vi.fn().mockResolvedValue(false);

vi.mock('@/composables/useHrvStorage', () => ({
  useHrvStorage: () => ({
    hasAnyMeasurements: hasAnyMeasurementsMock,
  }),
}));

vi.mock('@/composables/useBreathingTimer', () => {
  return {
    useBreathingTimer: (_config: unknown, options: Record<string, unknown>) => {
      lastTimerOptions = options;
      return {
        phase: timerPhase,
        pausedPhase: timerPausedPhase,
        currentTime: timerCurrentTime,
        totalPhaseTime: timerTotalPhaseTime,
        isRunning,
        breathingScale: ref(1.0),
        currentRepetition: ref(1),
        currentSet: ref(1),
        extendedHoldElapsed: ref(0),
        isFirstExtendedHold: ref(true),
        start: startMock,
        pause: pauseMock,
        resume: resumeMock,
        nextSet: nextSetMock,
        finish: finishMock,
        endExtendedHold: endExtendedHoldMock,
        stop: stopMock,
        isPaused: timerIsPaused,
      };
    },
  };
});

function mountPanel({ attach = false, selected = false } = {}) {
  return mount(BreathingPractice, {
    attachTo: attach ? document.body : undefined,
    global: {
      stubs: ['BreathingVisualizer'],
      provide: { selectedConfig: ref(selected ? {} : null) },
    },
  });
}

const page = new DOMWrapper(document.body);
const settingsSelector = '[aria-labelledby="configure-practice-title"]';

function buttonWithText(root: Pick<DOMWrapper<Element>, 'findAll'>, label: string) {
  const button = root.findAll('button').find((candidate) => candidate.text() === label);
  expect(button, `Missing button "${label}"`).toBeDefined();
  return button!;
}

/** A settings switch, found by its accessible name. */
function settingSwitch(name: string) {
  const setting = page
    .findAll('button[role="switch"]')
    .find((item) => page.get(`#${item.attributes('aria-labelledby')}`).text() === name);
  expect(setting, `Missing switch "${name}"`).toBeDefined();
  return setting!;
}

describe('BreathingPractice.vue', () => {
  beforeEach(() => {
    document.body.style.overflow = '';
    localStorage.clear();
    vi.clearAllMocks();
    lastTimerOptions = undefined;
    isNativePlatform.mockReturnValue(true);
    removeAppListener.mockResolvedValue(undefined);
    addAppListener.mockImplementation(async (_event, callback) => {
      changeAppState = callback;
      return { remove: removeAppListener };
    });
    isRunning.value = false;
    timerIsPaused.value = false;
    pauseMock.mockImplementation(() => {
      timerIsPaused.value = true;
    });
    resumeMock.mockImplementation(() => {
      timerIsPaused.value = false;
    });
    timerPhase.value = 'IDLE';
    timerPausedPhase.value = null;
    timerCurrentTime.value = 0;
    timerTotalPhaseTime.value = 0;
    soundTheme.value = 'wood';
    setSoundThemeMock.mockImplementation((theme) => {
      soundTheme.value = theme;
    });
    getAllConfigsMock.mockReturnValue([]);
    getSessionMock.mockReturnValue({ id: 'test-session', sets: [] });
    for (const save of [addSetMock, completeSessionMock, cancelSessionMock, updateSessionMock]) {
      save.mockImplementation((id: string) => ({ id, sets: [] }));
    }
    deleteSessionMock.mockReturnValue(true);
    keepAwakeMock.mockResolvedValue(undefined);
    allowSleepMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    document.body.style.overflow = '';
    vi.resetAllMocks();
  });

  it('shows a named breathing pattern and per-set timing before starting', async () => {
    const wrapper = mount(BreathingPractice);
    await flushPromises();
    const summary = wrapper.get('[data-testid="practice-panel"]');
    expect(summary.get('h2').text()).toBe('Quick Practice');
    expect(summary.findAll('dl > div').map((phase) => phase.text())).toEqual([
      'Inhale4s',
      'Exhale4s',
    ]);
    expect(summary.text()).toContain('32s / set');
    expect(summary.text()).toContain('Open-ended');
    expect(summary.find('[data-testid="phase-time"]').exists()).toBe(false);
  });

  it('consumes a preset creation request by opening settings on mount', async () => {
    const wrapper = mount(BreathingPractice, {
      props: { openSettings: true },
      attachTo: document.body,
    });
    await flushPromises();
    expect(
      document.body.querySelector('[aria-labelledby="configure-practice-title"]')
    ).not.toBeNull();
    expect(wrapper.emitted('settingsOpened')).toEqual([[]]);
    document.body
      .querySelector<HTMLButtonElement>('[data-testid="close-practice-settings"]')!
      .click();
    await nextTick();
    expect(document.body.querySelector('[aria-labelledby="configure-practice-title"]')).toBeNull();
  });

  it('preserves a saved device voice while only Kokoro is available', async () => {
    localStorage.setItem(
      'herb_breathing_last_config',
      JSON.stringify({ ttsVoice: 'saved-device', ttsEnabled: true })
    );
    tts.loadVoices.mockResolvedValue([
      {
        voiceURI: 'kokoro:af_heart',
        name: 'Kokoro Heart',
        lang: 'en-US',
        default: true,
        localService: true,
      },
    ]);
    mount(BreathingPractice);
    await flushPromises();
    expect(tts.setVoiceByUri).toHaveBeenLastCalledWith('saved-device');
  });

  it('restores the last preset when its metadata dates have been serialized', async () => {
    localStorage.setItem(
      'herb_breathing_last_config',
      JSON.stringify({
        name: 'Restored preset',
        inhaleTime: 7,
        createdAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-10-02T10:00:00.000Z',
      })
    );
    const wrapper = mountPanel();
    const vm = wrapper.vm as unknown as {
      config: { name: string; inhaleTime: number; createdAt: Date; updatedAt: Date };
    };
    expect(vm.config.name).toBe('Restored preset');
    expect(vm.config.inhaleTime).toBe(7);
    expect(vm.config.createdAt).toEqual(new Date('2026-10-01T10:00:00.000Z'));
    expect(vm.config.updatedAt).toEqual(new Date('2026-10-02T10:00:00.000Z'));
  });

  it('mounts with defaults when persisted practice settings cannot be read', () => {
    const read = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    try {
      const wrapper = mountPanel();
      expect(wrapper.get('[data-testid="practice-panel"]').text()).toContain('Quick Practice');
      expect(read).toHaveBeenCalledWith('herb_breathing_last_config');
    } finally {
      read.mockRestore();
    }
  });

  it('flushes valid settings when leaving before the debounce fires', async () => {
    const wrapper = mountPanel();
    const vm = wrapper.vm as unknown as { config: { inhaleTime: number } };
    vm.config.inhaleTime = 9;
    await nextTick();
    wrapper.unmount();
    expect(JSON.parse(localStorage.getItem('herb_breathing_last_config') ?? 'null')).toMatchObject({
      inhaleTime: 9,
    });
  });

  it('retains the last valid settings while a number field is invalid', async () => {
    vi.useFakeTimers();
    localStorage.setItem(
      'herb_breathing_last_config',
      JSON.stringify({ name: 'Saved', inhaleTime: 7 })
    );
    const wrapper = mountPanel();
    try {
      const vm = wrapper.vm as unknown as { config: { inhaleTime: number } };
      vm.config.inhaleTime = 0;
      await nextTick();
      vi.advanceTimersByTime(300);
      expect(JSON.parse(localStorage.getItem('herb_breathing_last_config')!)).toMatchObject({
        name: 'Saved',
        inhaleTime: 7,
      });
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('keeps settings open when an immediate save fails', async () => {
    mount(BreathingPractice, { props: { openSettings: true } });
    await flushPromises();
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('Storage full');
    });
    try {
      await buttonWithText(page.get(settingsSelector), 'Use these settings').trigger('click');
      expect(page.get('[data-testid="config-save-error"]').text()).toContain('could not be saved');
    } finally {
      write.mockRestore();
    }
    await buttonWithText(page.get(settingsSelector), 'Use these settings').trigger('click');
    expect(page.find(settingsSelector).exists()).toBe(false);
  });

  it('restores the check-in checkbox after a rejected preference and allows retry', async () => {
    const wrapper = mount(BreathingPractice);
    await buttonWithText(wrapper, 'Start practice').trigger('click');
    const box = page.get<HTMLInputElement>('[data-testid="checkin-skip-always"]');
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new Error('Storage full');
    });
    try {
      await box.setValue(true);
      await nextTick();
      expect(box.element.checked).toBe(false);
      expect(page.get('[role="alert"]').text()).toContain('could not be saved');
      await box.setValue(true);
      expect(localStorage.getItem(SKIP_CHECK_INS_STORAGE_KEY)).toBe('true');
    } finally {
      write.mockRestore();
    }
  });

  it('releases audio and wake requests while a manual set break is backgrounded', async () => {
    const stop = vi.fn();
    const start = vi
      .spyOn(soundService, 'startAmbience')
      .mockReturnValue({ stop, setVolume: vi.fn() });
    onTestFinished(() => {
      start.mockRestore();
    });
    const wrapper = mount(BreathingPractice);
    const vm = wrapper.vm as unknown as { ambience: string };
    vm.ambience = 'rain';
    isRunning.value = true;
    timerPhase.value = 'SET_COMPLETE';
    await flushPromises();
    allowSleepMock.mockClear();
    changeAppState({ isActive: false });
    await flushPromises();
    expect(stop).toHaveBeenCalledOnce();
    expect(allowSleepMock).toHaveBeenCalledOnce();
    expect(pauseMock).not.toHaveBeenCalled();
    changeAppState({ isActive: true });
    await flushPromises();
    expect(start).toHaveBeenCalledTimes(2);
    expect(keepAwakeMock).toHaveBeenCalledTimes(2);
  });

  it('reports a settings write failure and lets the user retry', async () => {
    vi.useFakeTimers();
    const wrapper = mount(BreathingPractice, {
      props: { openSettings: true },
      global: { stubs: { BreathingVisualizer: true, teleport: true } },
    });
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('Storage full');
    });
    try {
      const vm = wrapper.vm as unknown as { config: { inhaleTime: number } };
      vm.config.inhaleTime = 9;
      await nextTick();
      vi.advanceTimersByTime(300);
      await nextTick();
      expect(wrapper.get('[data-testid="config-save-error"]').text()).toContain(
        'could not be saved'
      );
      write.mockRestore();
      await wrapper.get('[data-testid="retry-config-save"]').trigger('click');
      expect(wrapper.find('[data-testid="config-save-error"]').exists()).toBe(false);
      expect(JSON.parse(localStorage.getItem('herb_breathing_last_config')!)).toMatchObject({
        inhaleTime: 9,
      });
    } finally {
      write.mockRestore();
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('does not set a voice after leaving Practice during discovery', async () => {
    localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify({ ttsEnabled: true }));
    let resolve!: (voices: unknown[]) => void;
    tts.loadVoices.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    );
    const wrapper = mountPanel();
    wrapper.unmount();
    tts.setVoiceByUri.mockClear();
    resolve([{ voiceURI: 'kokoro:af_bella', lang: 'en' }]);
    await flushPromises();
    expect(tts.setVoiceByUri).not.toHaveBeenCalled();
  });

  it('lists Kokoro first even when another English default voice sorts earlier', async () => {
    tts.loadVoices.mockResolvedValue([
      {
        voiceURI: 'kokoro:af_heart',
        name: 'Kokoro Heart',
        lang: 'en-US',
        default: true,
        localService: true,
      },
      {
        voiceURI: 'kokoro:af_bella',
        name: 'Kokoro Bella',
        lang: 'en-US',
        default: false,
        localService: true,
      },
      {
        voiceURI: 'kokoro:am_michael',
        name: 'Kokoro Michael',
        lang: 'en-US',
        default: false,
        localService: true,
      },
      {
        voiceURI: 'kokoro:bf_emma',
        name: 'Kokoro Emma',
        lang: 'en-GB',
        default: false,
        localService: true,
      },
      { voiceURI: 'device:alex', name: 'Alex', lang: 'en-US', default: true, localService: true },
    ]);
    localStorage.setItem('herb_breathing_last_config', JSON.stringify({ ttsEnabled: true }));
    const wrapper = mount(BreathingPractice, { attachTo: document.body });
    await flushPromises();
    await wrapper.get('[data-testid="open-practice-settings"]').trigger('click');
    await nextTick();
    const voiceOptions = Array.from(document.body.querySelectorAll('option')).filter(
      (option) => option.value.startsWith('kokoro:') || option.value.startsWith('device:')
    );
    expect(voiceOptions.map((option) => option.value)).toEqual([
      'kokoro:af_heart',
      'kokoro:af_bella',
      'kokoro:am_michael',
      'kokoro:bf_emma',
      'device:alex',
    ]);
    const picker = document.body.querySelector<HTMLSelectElement>('#guidance-voice')!;
    expect(picker).not.toBeNull();
    picker.value = 'kokoro:af_bella';
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    await page.get('button[aria-label="Test voice"]').trigger('click');
    expect(tts.setVoiceByUri).toHaveBeenLastCalledWith('kokoro:af_bella');
    expect(tts.speak).toHaveBeenLastCalledWith('Full Breath In');
  });

  it('calls start when Start button clicked', async () => {
    isRunning.value = false;
    createSessionMock.mockReturnValue({ id: 'sess-start', sets: [] });
    const wrapper = mountPanel({ selected: true });
    await buttonWithText(wrapper, 'Start practice').trigger('click');
    await page.get('[data-testid="checkin-skip"]').trigger('click');
    expect(startMock).toHaveBeenCalled();
  });

  it('turns each setting on and off with a named switch', async () => {
    mount(BreathingPractice, { props: { openSettings: true }, attachTo: document.body });
    await flushPromises();

    const settings = [
      ['Hold after each set', false],
      ['Then a second hold', false],
      ['Beat', true],
      ['Voice guidance', false],
      ['Hide countdown', false],
      ['Start with a 3-second countdown', false],
      ['Check-ins', true],
    ] as const;
    for (const [name, initial] of settings) {
      const setting = settingSwitch(name);
      expect(setting.attributes('aria-checked')).toBe(String(initial));
      await setting.trigger('click');
      expect(setting.attributes('aria-checked')).toBe(String(!initial));
    }
    for (const [name, initial] of [...settings].reverse()) {
      await settingSwitch(name).trigger('click');
      expect(settingSwitch(name).attributes('aria-checked')).toBe(String(initial));
    }
  });

  it('calls pause when Pause button clicked', async () => {
    isRunning.value = true;
    mountPanel({ attach: true, selected: true });
    await nextTick();

    tts.stop.mockClear();
    await buttonWithText(page.get('[data-testid="session-dialog"]'), 'Pause').trigger('click');
    expect(pauseMock).toHaveBeenCalledOnce();
    expect(tts.stop).toHaveBeenCalledOnce();
  });

  it('pauses an active practice on backgrounding and preserves it for explicit resume', async () => {
    const setSoundEnabled = vi.spyOn(soundService, 'setEnabled');
    const activeSession = { id: 'session-mobile', sets: [] };
    createSessionMock.mockReturnValueOnce(activeSession);
    const wrapper = mountPanel({ attach: true });

    await buttonWithText(wrapper, 'Start practice').trigger('click');
    await page.get('[data-testid="checkin-skip"]').trigger('click');
    isRunning.value = true;
    await nextTick();

    expect(addAppListener).toHaveBeenCalledExactlyOnceWith('appStateChange', expect.any(Function));
    tts.stop.mockClear();
    changeAppState({ isActive: false });
    await nextTick();

    expect(pauseMock).toHaveBeenCalledOnce();
    expect(tts.stop).toHaveBeenCalled();
    expect(setSoundEnabled).toHaveBeenLastCalledWith(false);
    setSoundEnabled.mockRestore();
    expect(timerIsPaused.value).toBe(true);
    expect((wrapper.vm as unknown as { currentSession: unknown }).currentSession).toEqual(
      activeSession
    );
    expect(cancelSessionMock).not.toHaveBeenCalled();
    expect(completeSessionMock).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Resume');

    changeAppState({ isActive: true });
    changeAppState({ isActive: false });
    expect(pauseMock).toHaveBeenCalledOnce();
    expect(resumeMock).not.toHaveBeenCalled();

    isRunning.value = false;
    wrapper.unmount();
    await flushPromises();
    expect(removeAppListener).toHaveBeenCalledOnce();
  });

  it('does not bind native app state events or pause on browser visibility changes', async () => {
    isNativePlatform.mockReturnValue(false);
    mountPanel();
    isRunning.value = true;
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      await nextTick();
      expect(addAppListener).not.toHaveBeenCalled();
      expect(pauseMock).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
      isRunning.value = false;
    }
  });

  it('keeps the screen on during a session in a browser and lets it sleep while paused', async () => {
    isNativePlatform.mockReturnValue(false);
    const release = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn().mockResolvedValue({ released: false, release });
    const original = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    onTestFinished(() => {
      if (original) Object.defineProperty(navigator, 'wakeLock', original);
      else Reflect.deleteProperty(navigator, 'wakeLock');
    });
    mountPanel();
    isRunning.value = true;
    await flushPromises();
    expect(request).toHaveBeenCalledExactlyOnceWith('screen');
    expect(keepAwakeMock).not.toHaveBeenCalled();

    timerIsPaused.value = true;
    await flushPromises();
    expect(release).toHaveBeenCalledOnce();

    // A browser may refuse, for example while saving battery. The session goes on.
    request.mockRejectedValueOnce(new Error('Screen Wake Lock refused'));
    timerIsPaused.value = false;
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(2);
    expect(pauseMock).not.toHaveBeenCalled();
    isRunning.value = false;
  });

  it('reconciles to asleep when backgrounding occurs while keep-awake is still pending', async () => {
    let resolveKeepAwake!: () => void;
    keepAwakeMock.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveKeepAwake = resolve;
      })
    );
    mountPanel();

    isRunning.value = true;
    await nextTick();
    expect(keepAwakeMock).toHaveBeenCalledOnce();

    changeAppState({ isActive: false });
    await nextTick();
    expect(timerIsPaused.value).toBe(true);
    expect(allowSleepMock).not.toHaveBeenCalled();

    resolveKeepAwake();
    await flushPromises();

    expect(allowSleepMock).toHaveBeenCalledOnce();
  });

  it('presents a focused modal session and hides background controls while running', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Start trigger';
    document.body.appendChild(trigger);
    trigger.focus();

    isRunning.value = false;
    const wrapper = mountPanel({ attach: true, selected: true });

    isRunning.value = true;
    await nextTick();
    await nextTick();

    const sessionDialog = document.activeElement as HTMLElement;
    expect(sessionDialog).toBeTruthy();
    expect(sessionDialog.dataset.testid).toBe('session-dialog');
    expect(sessionDialog.getAttribute('role')).toBe('dialog');
    expect(sessionDialog.getAttribute('aria-modal')).toBe('true');
    expect(wrapper.element.closest('[inert][aria-hidden="true"]')).not.toBeNull();
    // Controls outside the practice view, such as the navigation, are isolated too.
    expect(trigger.closest('[inert][aria-hidden="true"]')).not.toBeNull();
    expect(sessionDialog.closest('[inert]')).toBeNull();
    expect(document.body.style.overflow).toBe('hidden');

    isRunning.value = false;
    await nextTick();
    await nextTick();

    expect(wrapper.element.closest('[inert], [aria-hidden]')).toBeNull();
    expect(trigger.closest('[inert], [aria-hidden]')).toBeNull();
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(trigger);

    wrapper.unmount();
    trigger.remove();
  });

  it('reports the brightness of the session scene behind the status bar', async () => {
    const surface = () => document.documentElement.dataset.surface;
    mount(BreathingPractice, { attachTo: document.body });
    await flushPromises();
    expect(surface()).toBe('light');

    isRunning.value = true;
    timerPhase.value = 'INHALE';
    await nextTick();
    expect(surface()).toBe('dark');

    await page.get('[aria-label="Horizon view"]').trigger('click');
    expect(surface()).toBe('light');

    timerPhase.value = 'SET_COMPLETE';
    await nextTick();
    expect(surface()).toBe('dark');

    isRunning.value = false;
    timerPhase.value = 'IDLE';
    await nextTick();
    expect(surface()).toBe('light');
  });

  it('labels the stop confirmation as an alert dialog and focuses the safe action', async () => {
    isRunning.value = true;
    mountPanel({ attach: true, selected: true });
    await nextTick();

    const stop = page.get('[data-testid="session-header-exit"]');
    expect(stop.text()).toBe('Stop');
    await stop.trigger('click');
    await nextTick();
    const cancel = document.activeElement as HTMLButtonElement;
    const confirmation = cancel.closest('[data-testid="stop-confirmation"]') as HTMLElement;
    expect(cancel.dataset.testid).toBe('cancel-stop');
    expect(confirmation.getAttribute('role')).toBe('alertdialog');
    expect(confirmation.getAttribute('aria-modal')).toBe('true');
    expect(confirmation.getAttribute('aria-labelledby')).toBe('stop-session-title');
  });

  it('keeps the completion view visible after the timer stops running', async () => {
    isRunning.value = false;
    timerPhase.value = 'SESSION_COMPLETE';
    mountPanel({ attach: true, selected: true });
    await nextTick();

    const sessionDialog = document.body.querySelector('[data-testid="session-dialog"]');
    expect(sessionDialog).toBeTruthy();
    expect(sessionDialog?.textContent).toContain('Practice complete');
  });

  it.each(['Escape', 'Back'])(
    'routes %s through the topmost dialog during a session',
    async (action) => {
      isRunning.value = true;
      mount(BreathingPractice, { attachTo: document.body });
      await flushPromises();

      async function dismiss() {
        if (action === 'Escape')
          await new DOMWrapper(document.activeElement!).trigger('keydown', { key: 'Escape' });
        else expect(goBackInModal()).toBe(true);
        await flushPromises();
      }
      await dismiss();
      expect(page.get('[data-testid="cancel-stop"]').element).toBe(document.activeElement);
      await dismiss();
      expect(page.find('[data-testid="stop-confirmation"]').exists()).toBe(false);
      expect(page.get('[data-testid="session-dialog"]').element).toBe(document.activeElement);
    }
  );

  it('applies safe-area padding to the full-screen practice dialog', async () => {
    isRunning.value = true;
    mountPanel({ attach: true });
    await nextTick();

    const dialog = document.body.querySelector('[data-testid="session-dialog"]');
    expect(dialog?.classList.contains('safe-area-top')).toBe(true);
    expect(dialog?.classList.contains('safe-area-bottom')).toBe(true);
    expect(dialog?.classList.contains('safe-area-x')).toBe(true);
  });

  it('resets session notes when starting a new session', async () => {
    isRunning.value = false;
    createSessionMock.mockReturnValue({ id: 'sess-notes', sets: [] });

    const wrapper = mountPanel({ selected: true });

    const vm = wrapper.vm as unknown as { sessionNotes: string };
    vm.sessionNotes = 'Old notes';
    await buttonWithText(wrapper, 'Start practice').trigger('click');
    await page.get('[data-testid="checkin-skip"]').trigger('click');
    expect(vm.sessionNotes).toBe('');
  });

  it('blocks session creation when the current breathing settings are invalid', async () => {
    const wrapper = mountPanel();
    const vm = wrapper.vm as unknown as {
      config: { inhaleTime: number };
      configValidationError: string;
      startExercise: () => void;
    };
    vm.config.inhaleTime = 0;
    await nextTick();

    vm.startExercise();

    expect(vm.configValidationError).toContain('Inhale:');
    expect(createSessionMock).not.toHaveBeenCalled();
    expect(startMock).not.toHaveBeenCalled();
  });

  it('records repetitions, timed holds, completed sets, and session completion', async () => {
    const session = { id: 'session-recording', sets: [] };
    createSessionMock.mockReturnValue(session);
    const wrapper = mountPanel();
    const vm = wrapper.vm as unknown as {
      config: { extendedHoldMode: string; extendedHoldDuration: number };
      currentSetData: {
        completedRepetitions: number;
        extendedHolds: Array<Record<string, unknown>>;
      };
      startExercise: () => void;
      continueSessionStart: () => void;
    };
    vm.config.extendedHoldMode = 'TIMED';
    vm.config.extendedHoldDuration = 25;
    vm.startExercise();
    vm.continueSessionStart();

    const onRepetitionComplete = lastTimerOptions?.onRepetitionComplete as (rep: number) => void;
    const onExtendedHoldEnd = lastTimerOptions?.onExtendedHoldEnd as (
      duration: number,
      type: string
    ) => void;
    const onSetComplete = lastTimerOptions?.onSetComplete as () => void;
    const onSessionComplete = lastTimerOptions?.onSessionComplete as () => void;
    onRepetitionComplete(4);
    onExtendedHoldEnd(24.6, 'EXHALE');
    onSetComplete();
    timerPhase.value = 'SESSION_COMPLETE';
    onSessionComplete();
    const completedSet = vm.currentSetData;

    expect(completedSet.completedRepetitions).toBe(4);
    expect(completedSet.extendedHolds[0]).toMatchObject({
      type: 'EXHALE',
      mode: 'TIMED',
      targetDuration: 25,
      actualDuration: 24.6,
    });
    expect(addSetMock).toHaveBeenCalledWith(
      'session-recording',
      expect.objectContaining({ completedRepetitions: 4 })
    );
    expect(completeSessionMock).toHaveBeenCalledOnce();
    expect(completeSessionMock).toHaveBeenCalledWith('session-recording');
  });

  it('persists a partial set before marking an interrupted session cancelled', () => {
    createSessionMock.mockReturnValue({ id: 'session-partial', sets: [] });
    getSessionMock.mockReturnValue({ id: 'session-partial', sets: [] });
    const wrapper = mountPanel();
    const vm = wrapper.vm as unknown as {
      currentSetData: { completedRepetitions: number };
      startExercise: () => void;
      continueSessionStart: () => void;
      saveIncompleteSession: () => void;
    };
    vm.startExercise();
    vm.continueSessionStart();
    vm.currentSetData.completedRepetitions = 2;

    vm.saveIncompleteSession();

    expect(addSetMock).toHaveBeenCalledWith(
      'session-partial',
      expect.objectContaining({ setNumber: 1, completedRepetitions: 2 })
    );
    expect(cancelSessionMock).toHaveBeenCalledWith('session-partial');
    expect(addSetMock).toHaveBeenCalledBefore(cancelSessionMock);
    expect(stopMock).toHaveBeenCalled();
  });

  it('discards the session record when the user exits without saving', () => {
    createSessionMock.mockReturnValue({ id: 'session-discarded', sets: [] });
    const wrapper = mountPanel();
    const vm = wrapper.vm as unknown as {
      startExercise: () => void;
      continueSessionStart: () => void;
      exitWithoutSavingSession: () => void;
    };
    vm.startExercise();
    vm.continueSessionStart();

    vm.exitWithoutSavingSession();

    expect(deleteSessionMock).toHaveBeenCalledWith('session-discarded');
    expect(cancelSessionMock).not.toHaveBeenCalled();
    expect(stopMock).toHaveBeenCalled();
  });

  it('requires confirmation before replacing a preset with the same name', async () => {
    getAllConfigsMock.mockReturnValue([{ id: 'preset-old', name: 'Evening Reset' }]);
    const wrapper = mountPanel();
    const vm = wrapper.vm as unknown as {
      config: { id?: string; createdAt?: Date; updatedAt?: Date };
      configName: string;
      showOverwriteConfirmation: boolean;
      saveConfig: () => void;
      confirmOverwrite: () => void;
    };
    vm.config.id = '11111111-1111-4111-8111-111111111111';
    vm.config.createdAt = new Date('2026-07-19T08:00:00.000Z');
    vm.config.updatedAt = new Date('2026-07-20T08:00:00.000Z');
    vm.configName = ' evening reset ';

    vm.saveConfig();
    expect(vm.showOverwriteConfirmation).toBe(true);
    expect(createConfigMock).not.toHaveBeenCalled();

    vm.confirmOverwrite();
    expect(updateConfigMock).toHaveBeenCalledWith(
      'preset-old',
      expect.objectContaining({ name: 'evening reset' }),
      expect.objectContaining({ id: 'preset-old', name: 'Evening Reset' })
    );
    expect(deleteConfigMock).not.toHaveBeenCalled();
    expect(createConfigMock).not.toHaveBeenCalled();
    const updatePayload = updateConfigMock.mock.calls[0]?.[1];
    expect(updatePayload).not.toHaveProperty('id');
    expect(updatePayload).not.toHaveProperty('createdAt');
    expect(updatePayload).not.toHaveProperty('updatedAt');
  });

  it('keeps practice active when the stop confirmation is cancelled', async () => {
    isRunning.value = true;
    timerPhase.value = 'INHALE';
    mountPanel({ attach: true });
    await nextTick();

    const session = page.get('[data-testid="session-dialog"]');
    await session.get('[data-testid="session-header-exit"]').trigger('click');
    await page.get('[data-testid="cancel-stop"]').trigger('click');

    expect(page.find('[data-testid="stop-confirmation"]').exists()).toBe(false);
    expect(page.find('[data-testid="session-dialog"]').exists()).toBe(true);
    expect(stopMock).not.toHaveBeenCalled();
    expect(cancelSessionMock).not.toHaveBeenCalled();
    expect(deleteSessionMock).not.toHaveBeenCalled();
  });

  it('starts the next set by hand between sets', async () => {
    const wrapper = mountPanel();
    timerPhase.value = 'SET_COMPLETE';
    isRunning.value = true;
    await nextTick();
    await buttonWithText(page.get('[data-testid="session-dialog"]'), 'Start set 2').trigger(
      'click'
    );
    expect(nextSetMock).toHaveBeenCalledOnce();
    expect(
      (wrapper.vm as unknown as { currentSetData: { setNumber: number } }).currentSetData
    ).toMatchObject({ setNumber: 2, completedRepetitions: 0, extendedHolds: [] });
  });

  it('counts down the rest once and lets the next set start early', async () => {
    mount(BreathingPractice, { attachTo: document.body });
    timerPhase.value = 'SET_REST';
    timerCurrentTime.value = 42;
    timerTotalPhaseTime.value = 60;
    isRunning.value = true;

    await nextTick();

    const session = page.get('[data-testid="session-dialog"]');
    expect(session.get('.phase-pill').text()).toBe('Rest');
    expect(session.text().match(/42/g)).toHaveLength(1);
    expect(session.text()).toContain('Set 2 starts by itself.');
    await buttonWithText(session, 'Start set 2').trigger('click');
    expect(nextSetMock).toHaveBeenCalledOnce();
    isRunning.value = false;
  });

  it('exposes a bounded rest-between-sets configuration field', async () => {
    const wrapper = mount(BreathingPractice, { attachTo: document.body });
    const vm = wrapper.vm as unknown as { showConfigModal: boolean };
    vm.showConfigModal = true;
    await nextTick();

    const input = page.get('#rest-between-sets');
    expect(input.attributes()).toMatchObject({ min: '0', max: '600' });
    expect(page.get(`#${input.attributes('aria-describedby')}`).text()).toBe(
      '0 waits for you to start the next set.'
    );
  });

  it('warns accessibly when the preset name is empty', async () => {
    mount(BreathingPractice, { props: { openSettings: true }, attachTo: document.body });
    await flushPromises();

    await buttonWithText(page.get(settingsSelector), 'Save routine').trigger('click');

    const alert = page.get('[role="alert"]');
    expect(alert.text()).toContain('Give your routine a name first.');
    expect(alert.get('svg').classes()).toContain('text-clay');
    expect(createConfigMock).not.toHaveBeenCalled();
    await buttonWithText(alert, 'OK').trigger('click');
    await page.get('#routine-name').setValue('Morning');
    await buttonWithText(page.get(settingsSelector), 'Save routine').trigger('click');
    expect(createConfigMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'Morning' })
    );
  });

  it.each(['create', 'overwrite'])(
    'reports a %s failure with error tone and keeps settings open for retry',
    async (operation) => {
      const save = operation === 'create' ? createConfigMock : updateConfigMock;
      save.mockImplementationOnce(() => {
        throw new Error('Storage full');
      });
      if (operation === 'overwrite')
        getAllConfigsMock.mockReturnValue([{ id: 'existing', name: 'Evening Reset' }]);
      mount(BreathingPractice, { props: { openSettings: true }, attachTo: document.body });
      await flushPromises();

      const settings = page.get(settingsSelector);
      await settings.get('#routine-name').setValue('Evening Reset');
      await buttonWithText(settings, 'Save routine').trigger('click');
      if (operation === 'overwrite') {
        await buttonWithText(
          page.get('[aria-labelledby="overwrite-preset-title"]'),
          'Replace'
        ).trigger('click');
      }

      expect(save).toHaveBeenCalledOnce();
      const alert = page.get('[role="alert"]');
      expect(alert.text()).toContain('Your routine could not be saved.');
      expect(alert.get('svg').classes()).toContain('text-danger');
      expect(settings.get('[role="status"]').text()).toBe('');

      await buttonWithText(alert, 'OK').trigger('click');
      await nextTick();
      expect(page.get(settingsSelector).get('#routine-name').element).toHaveProperty(
        'value',
        'Evening Reset'
      );
    }
  );

  it('bounds keyboard edits of fractional rhythms and keeps both holds and total time intact', async () => {
    const wrapper = mount(BreathingPractice, { attachTo: document.body });
    await wrapper.get('[data-testid="open-practice-settings"]').trigger('click');
    const settings = page.get(settingsSelector);
    const inhale = settings.get<HTMLInputElement>('#practice-inhale');
    const exhale = settings.get<HTMLInputElement>('#practice-exhale');
    await inhale.setValue('59.5');
    await exhale.setValue('6');
    await settings.get('#practice-inhale-hold').setValue('2');
    await settings.get('#practice-exhale-hold').setValue('3');
    const peak = settings.get('[role="slider"]');
    await peak.trigger('keydown', { key: 'End' });
    expect([inhale.element.value, exhale.element.value]).toEqual(['60', '5.5']);
    await peak.trigger('keydown', { key: 'Home' });
    expect([inhale.element.value, exhale.element.value]).toEqual(['5.5', '60']);
    await peak.trigger('keydown', { key: 'ArrowRight' });
    expect([inhale.element.value, exhale.element.value]).toEqual(['6', '59.5']);
    await peak.trigger('keydown', { key: 'ArrowLeft' });
    expect(peak.attributes('aria-valuenow')).toBe('5.5');
    expect(settings.text()).toContain('70.5s per breath');
    await inhale.setValue('');
    expect(settings.find('[role="slider"]').exists()).toBe(false);
    expect(settings.get('.preview-button').attributes('disabled')).toBeDefined();
    await settings.get('[aria-label="Increase Inhale (sec)"]').trigger('click');
    expect(inhale.element.value).toBe('1');
  });

  it('begins a timed hold at 15 seconds and steps it in fives within its limits', async () => {
    mount(BreathingPractice, { props: { openSettings: true }, attachTo: document.body });
    await flushPromises();
    const settings = page.get(settingsSelector);
    await settingSwitch('Hold after each set').trigger('click');
    await settings.get('#extended-hold-mode').setValue('TIMED');
    const hold = settings.get<HTMLInputElement>('#extended-hold-duration');
    expect(hold.element.value).toBe('15');
    expect(settings.find('[data-testid="config-validation-error"]').exists()).toBe(false);

    const less = settings.get('[aria-label="Decrease Hold time (sec)"]');
    const more = settings.get('[aria-label="Increase Hold time (sec)"]');
    await hold.setValue('7');
    await less.trigger('click');
    expect(hold.element.value).toBe('5');
    await less.trigger('click');
    expect(hold.element.value).toBe('1');
    expect(less.attributes('disabled')).toBeDefined();
    await more.trigger('click');
    expect(hold.element.value).toBe('5');
    await hold.setValue('298');
    await more.trigger('click');
    expect(hold.element.value).toBe('300');
    expect(more.attributes('disabled')).toBeDefined();
  });

  it('asks for a new routine’s name and forgets one that was never saved', async () => {
    const wrapper = mount(BreathingPractice, {
      props: { openSettings: true },
      attachTo: document.body,
    });
    await flushPromises();
    const name = () => page.get<HTMLInputElement>('#routine-name');
    expect(name().element.value).toBe('');

    await name().setValue('Never saved');
    await page.get('[data-testid="close-practice-settings"]').trigger('click');
    await wrapper.get('[data-testid="open-practice-settings"]').trigger('click');
    expect(name().element.value).toBe('Quick Practice');
    expect(createConfigMock).not.toHaveBeenCalled();
  });

  it.each(['0', '', '301'])(
    'ignores a hidden second hold of "%s" and gives it a usable value when shown again',
    async (value) => {
      mount(BreathingPractice, { props: { openSettings: true }, attachTo: document.body });
      await flushPromises();
      const settings = page.get(settingsSelector);
      await settingSwitch('Hold after each set').trigger('click');
      await settingSwitch('Then a second hold').trigger('click');
      await settings.get('#second-hold-duration').setValue(value);
      expect(settings.find('[data-testid="config-validation-error"]').exists()).toBe(true);
      await settingSwitch('Hold after each set').trigger('click');
      expect(settings.find('[data-testid="config-validation-error"]').exists()).toBe(false);
      await settingSwitch('Hold after each set').trigger('click');
      expect(settings.get<HTMLInputElement>('#second-hold-duration').element.value).toBe('15');
    }
  );

  it('names every practice setting and explains invalid values in plain words', async () => {
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({
        extendedHoldEnabled: true,
        extendedHoldMode: 'TIMED',
        extendedHoldDuration: 10,
      })
    );
    mount(BreathingPractice, { props: { openSettings: true }, attachTo: document.body });
    await flushPromises();
    const settings = page.get(settingsSelector);
    for (const field of settings.findAll('input, select')) {
      const named =
        field.attributes('aria-label') ||
        field.element.closest('label') ||
        settings.find(`label[for="${field.element.id}"]`).exists();
      expect(named, field.html()).toBeTruthy();
    }

    const error = () => settings.get('[data-testid="config-validation-error"]').text();
    await settings.get('#practice-inhale').setValue('');
    expect(error()).toBe('Inhale: Enter a number');
    await settings.get('#practice-inhale').setValue('61');
    expect(error()).toBe('Inhale: Use 60 or less');
    await settings.get('#practice-inhale').setValue('0');
    expect(error()).toBe('Inhale: Use at least 1');
    await settings.get('#practice-inhale').setValue('4');
    await settings.get('#practice-repetitions').setValue('2.5');
    expect(error()).toBe('Breaths per set: Enter a whole number');
    await settings.get('#practice-repetitions').setValue('4');
    await settings.get('#extended-hold-duration').setValue('0');
    expect(error()).toBe('Hold time: Enter a hold time greater than zero');
  });

  it.each([
    ['TOLERANCE', true],
    ['TIMED', false],
  ])('offers the keyboard release only when it works, during a %s hold', async (mode, offered) => {
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({
        extendedHoldEnabled: true,
        extendedHoldMode: mode,
        extendedHoldDuration: 10,
      })
    );
    isRunning.value = true;
    timerPhase.value = 'EXTENDED_INHALE_HOLD';
    mount(BreathingPractice, { attachTo: document.body });
    await flushPromises();

    const release = buttonWithText(page, 'Release hold');
    expect(release.attributes('aria-keyshortcuts')).toBe(offered ? 'Space Enter' : undefined);
    expect(page.find('.key-hint').exists()).toBe(offered);
    await page.get('[data-testid="session-dialog"]').trigger('keydown', { key: ' ' });
    expect(endExtendedHoldMock).toHaveBeenCalledTimes(offered ? 1 : 0);
  });

  it('limits preset names and session notes to the length that can be stored', async () => {
    timerPhase.value = 'SESSION_COMPLETE';
    createSessionMock.mockReturnValue({ id: 'notes', sets: [] });
    const wrapper = mount(BreathingPractice, { attachTo: document.body });
    const vm = wrapper.vm as unknown as { currentSession: unknown; showConfigModal: boolean };
    vm.currentSession = { id: 'notes', sets: [] };
    vm.showConfigModal = true;
    await nextTick();

    expect(page.get('#session-notes').attributes('maxlength')).toBe(
      String(MAX_SESSION_NOTES_LENGTH)
    );
    expect(page.get('#routine-name').attributes('maxlength')).toBe(String(MAX_PRESET_NAME_LENGTH));
  });

  it('traps focus in the top confirmation and restores it when Escape closes each layer', async () => {
    getAllConfigsMock.mockReturnValue([{ id: 'existing', name: 'Evening Reset' }]);
    const wrapper = mount(BreathingPractice, { attachTo: document.body });
    const trigger = wrapper.get<HTMLButtonElement>('[data-testid="open-practice-settings"]');
    trigger.element.focus();
    await trigger.trigger('click');
    await nextTick();
    const settings = page.get(settingsSelector);
    expect(document.activeElement).toBe(
      settings.get('[data-testid="close-practice-settings"]').element
    );
    expect(trigger.element.closest('[inert]')).not.toBeNull();

    await settings.get('#routine-name').setValue('Evening Reset');
    const save = buttonWithText(settings, 'Save routine');
    save.element.focus();
    await save.trigger('click');
    await nextTick();

    const confirmation = page.get('[aria-labelledby="overwrite-preset-title"]');
    const cancel = buttonWithText(confirmation, 'Cancel');
    const overwrite = buttonWithText(confirmation, 'Replace');
    expect(document.activeElement).toBe(cancel.element);
    expect(settings.attributes('inert')).toBeDefined();
    await cancel.trigger('keydown', { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(overwrite.element);
    await overwrite.trigger('keydown', { key: 'Escape' });
    expect(page.find('[aria-labelledby="overwrite-preset-title"]').exists()).toBe(false);
    expect(document.activeElement).toBe(save.element);

    await save.trigger('keydown', { key: 'Escape' });
    expect(page.find(settingsSelector).exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
    expect(trigger.element.closest('[inert]')).toBeNull();
    expect(updateConfigMock).not.toHaveBeenCalled();
  });

  it.each([
    [' ', 'EXTENDED_EXHALE_HOLD'],
    ['Enter', 'EXTENDED_INHALE_HOLD'],
  ])('releases a tolerance hold with %j when the session dialog has focus', async (key, phase) => {
    isRunning.value = true;
    timerPhase.value = phase;
    const wrapper = mount(BreathingPractice, { attachTo: document.body });
    await flushPromises();
    const dialog = page.get('[data-testid="session-dialog"]');
    expect(document.activeElement).toBe(dialog.element);
    expect(buttonWithText(dialog, 'Release hold').attributes('aria-keyshortcuts')).toBe(
      'Space Enter'
    );

    const keyboard = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    dialog.element.dispatchEvent(keyboard);
    expect(keyboard.defaultPrevented).toBe(true);
    expect(endExtendedHoldMock).toHaveBeenCalledOnce();

    const removeListener = vi.spyOn(window, 'removeEventListener');
    wrapper.unmount();
    expect(removeListener).toHaveBeenCalledWith('keydown', expect.any(Function));
    removeListener.mockRestore();
  });

  it('keeps the release controls in place while a hold is paused, and resumes it with Space', async () => {
    isRunning.value = true;
    timerPhase.value = 'EXTENDED_EXHALE_HOLD';
    mount(BreathingPractice, { attachTo: document.body });
    await flushPromises();
    const dialog = page.get('[data-testid="session-dialog"]');
    expect(dialog.get('.release-controls').classes()).not.toContain('invisible');

    timerPausedPhase.value = 'EXTENDED_EXHALE_HOLD';
    timerPhase.value = 'PAUSED';
    timerIsPaused.value = true;
    await nextTick();
    expect(dialog.get('.release-controls').classes()).toContain('invisible');

    await dialog.trigger('keydown', { key: ' ' });
    expect(resumeMock).toHaveBeenCalledOnce();
    expect(endExtendedHoldMock).not.toHaveBeenCalled();
  });

  it('leaves keys alone on interactive controls, while paused, or with a stop confirmation open', async () => {
    isRunning.value = true;
    timerPhase.value = 'EXTENDED_EXHALE_HOLD';
    mount(BreathingPractice, { attachTo: document.body });
    await flushPromises();
    const dialog = page.get('[data-testid="session-dialog"]');
    const release = buttonWithText(dialog, 'Release hold');
    const exit = dialog.get('[data-testid="session-header-exit"]');

    await release.trigger('keydown', { key: 'Enter' });
    await exit.trigger('keydown', { key: ' ' });
    timerIsPaused.value = true;
    timerPhase.value = 'PAUSED';
    await dialog.trigger('keydown', { key: 'Enter' });
    timerPhase.value = 'EXTENDED_EXHALE_HOLD';
    timerIsPaused.value = false;
    await nextTick();

    await exit.trigger('click');
    await nextTick();
    const stop = page.get('[data-testid="stop-confirmation"]');
    expect(dialog.attributes('inert')).toBeDefined();
    await stop.trigger('keydown', { key: 'Enter' });
    expect(endExtendedHoldMock).not.toHaveBeenCalled();
    await stop.get('[data-testid="cancel-stop"]').trigger('keydown', { key: 'Escape' });
    expect(page.find('[data-testid="stop-confirmation"]').exists()).toBe(false);
    expect(dialog.attributes('inert')).toBeUndefined();
    await buttonWithText(dialog, 'Release hold').trigger('click');
    expect(endExtendedHoldMock).toHaveBeenCalledOnce();
  });

  it('reports a discard failure and lets the active session be discarded on retry', async () => {
    localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, 'true');
    createSessionMock.mockReturnValue({ id: 'active', sets: [] });
    deleteSessionMock.mockImplementationOnce(() => {
      throw new Error('Storage full');
    });
    const wrapper = mount(BreathingPractice, { attachTo: document.body });
    await buttonWithText(wrapper.get('[data-testid="practice-panel"]'), 'Start practice').trigger(
      'click'
    );
    isRunning.value = true;
    timerPhase.value = 'INHALE';
    await nextTick();
    const dialog = page.get('[data-testid="session-dialog"]');

    await dialog.get('[data-testid="session-header-exit"]').trigger('click');
    await buttonWithText(page.get('[data-testid="stop-confirmation"]'), 'Discard practice').trigger(
      'click'
    );
    const alert = page.get('[role="alert"]');
    expect(alert.text()).toContain('This session could not be deleted.');
    expect(stopMock).not.toHaveBeenCalled();
    await buttonWithText(alert, 'OK').trigger('click');
    await dialog.get('[data-testid="session-header-exit"]').trigger('click');
    await buttonWithText(page.get('[data-testid="stop-confirmation"]'), 'Discard practice').trigger(
      'click'
    );
    expect(deleteSessionMock.mock.calls).toEqual([['active'], ['active']]);
    expect(stopMock).toHaveBeenCalledOnce();
  });

  describe('BreathingPractice TIMED extended hold and stopExercise', () => {
    it('records both timed hold targets and actual durations in the saved set', async () => {
      createSessionMock.mockReturnValue({ id: 'sess-100', sets: [] });
      const wrapper = mountPanel();
      const vm = wrapper.vm as unknown as {
        config: {
          extendedHoldEnabled: boolean;
          extendedHoldMode: string;
          extendedHoldDuration: number;
          secondExtendedHoldEnabled: boolean;
          secondExtendedHoldMode: string;
          secondExtendedHoldDuration: number;
        };
        timer: { isFirstExtendedHold: { value: boolean } };
        startExercise: () => void;
        continueSessionStart: () => void;
      };
      Object.assign(vm.config, {
        extendedHoldEnabled: true,
        extendedHoldMode: 'TIMED',
        extendedHoldDuration: 20,
        secondExtendedHoldEnabled: true,
        secondExtendedHoldMode: 'TIMED',
        secondExtendedHoldDuration: 7,
      });
      vm.startExercise();
      vm.continueSessionStart();
      const onHoldEnd = lastTimerOptions!.onExtendedHoldEnd as (
        duration: number,
        type: string
      ) => void;
      onHoldEnd(12.5, 'EXHALE');
      vm.timer.isFirstExtendedHold.value = false;
      onHoldEnd(7, 'INHALE');
      (lastTimerOptions!.onSetComplete as () => void)();
      expect(addSetMock).toHaveBeenCalledWith(
        'sess-100',
        expect.objectContaining({
          extendedHolds: [
            expect.objectContaining({
              mode: 'TIMED',
              type: 'EXHALE',
              targetDuration: 20,
              actualDuration: 12.5,
            }),
            expect.objectContaining({
              mode: 'TIMED',
              type: 'INHALE',
              targetDuration: 7,
              actualDuration: 7,
            }),
          ],
        })
      );
    });

    it('stopExercise stops the timer and clears active session data', async () => {
      createSessionMock.mockReturnValue({ id: 'sess-101', sets: [] });
      const wrapper = mountPanel();
      const vm = wrapper.vm as unknown as {
        startExercise: () => void;
        continueSessionStart: () => void;
        stopExercise: () => void;
        currentSession: { id: string } | null;
        currentSetData: unknown;
        sessionNotes: string;
      };
      vm.startExercise();
      vm.continueSessionStart();
      expect(vm.currentSession?.id).toBe('sess-101');
      vm.sessionNotes = 'Partial practice';
      vm.stopExercise();
      expect(stopMock).toHaveBeenCalledOnce();
      expect(vm.currentSession).toBeNull();
      expect(vm.currentSetData).toBeNull();
      expect(vm.sessionNotes).toBe('');
    });

    it('applies selectedConfig from provide and calls clearSelectedConfig', async () => {
      localStorage.setItem(
        'herb_breathing_last_config',
        JSON.stringify({ name: 'Previous routine', inhaleTime: 9, ttsVoice: 'kokoro:bf_emma' })
      );
      const preset = { name: 'Preset A', inhaleTime: 3 };
      const clearMock = vi.fn();
      const wrapper = mount(BreathingPractice, {
        global: {
          provide: { selectedConfig: ref(preset), clearSelectedConfig: clearMock },
          stubs: ['BreathingVisualizer'],
        },
      });

      await flushPromises();
      const panel = wrapper.get('[data-testid="practice-panel"]');
      expect(panel.get('h2').text()).toBe('Preset A');
      expect(panel.findAll('dl > div')[0].text()).toBe('Inhale3s');
      expect(tts.setVoiceByUri).toHaveBeenLastCalledWith('kokoro:bf_emma');
      expect(clearMock).toHaveBeenCalled();
    });

    it('configures the second hold mode and saves a timed duration', async () => {
      mount(BreathingPractice, { props: { openSettings: true }, attachTo: document.body });
      await flushPromises();
      const settings = page.get(settingsSelector);
      expect(settings.find('#second-hold-mode').exists()).toBe(false);

      await settingSwitch('Hold after each set').trigger('click');
      await settingSwitch('Then a second hold').trigger('click');
      const mode = settings.get('#second-hold-mode');
      expect(settings.get('label[for="second-hold-mode"]').text()).toBe('Second hold length');
      await mode.setValue('TOLERANCE');
      expect(settings.find('#second-hold-duration').exists()).toBe(false);
      await mode.setValue('TIMED');
      const duration = settings.get('#second-hold-duration');
      expect(settings.get('label[for="second-hold-duration"]').text()).toBe(
        'Second hold time (sec)'
      );
      expect(duration.attributes()).toMatchObject({ type: 'number', min: '1', max: '300' });
      await duration.setValue('37');
      await settings.get('#routine-name').setValue('Two holds');
      await buttonWithText(settings, 'Save routine').trigger('click');

      expect(createConfigMock).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          name: 'Two holds',
          secondExtendedHoldEnabled: true,
          secondExtendedHoldMode: 'TIMED',
          secondExtendedHoldDuration: 37,
        })
      );
    });

    it('saves a trimmed custom preset name and the selected theme in both saved configurations', async () => {
      // Hold the settings debounce, so leaving is what saves them with the final theme.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const setTheme = vi.spyOn(soundService, 'setTheme');
      const preset = { ...DEFAULT_BREATHING_CONFIG, name: 'Preset A', soundTheme: 'wind' as const };
      const wrapper = mount(BreathingPractice, {
        props: { openSettings: true },
        global: { provide: { selectedConfig: ref(preset) } },
        attachTo: document.body,
      });
      await flushPromises();
      const settings = page.get(settingsSelector);
      const theme = settings.get('#sound-theme');
      expect(setSoundThemeMock).toHaveBeenCalledWith('wind');
      expect(setTheme).toHaveBeenCalledWith('wind');
      expect(theme.element).toHaveProperty('value', 'wind');

      await theme.setValue('water');
      await settings.get('#routine-name').setValue('  Evening Reset  ');
      await buttonWithText(settings, 'Save routine').trigger('click');

      expect(createConfigMock).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          name: 'Evening Reset',
          soundTheme: 'water',
        })
      );
      // The confirmation stays inside the open dialog, where a screen reader can reach it.
      expect(settings.get('[role="status"]').text()).toBe('Saved to Routines');
      expect(page.find('.toast').exists()).toBe(false);

      wrapper.unmount();
      expect(JSON.parse(localStorage.getItem(LAST_CONFIG_STORAGE_KEY)!)).toMatchObject({
        soundTheme: 'water',
      });
      setTheme.mockRestore();
    });

    it('saves notes by itself after typing, and shows a failed write beside them', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, 'true');
      createSessionMock.mockReturnValue({ id: 'with-notes', sets: [] });
      updateSessionMock.mockImplementationOnce(() => {
        throw new Error('Storage full');
      });
      const wrapper = mount(BreathingPractice, { attachTo: document.body });
      await buttonWithText(wrapper.get('[data-testid="practice-panel"]'), 'Start practice').trigger(
        'click'
      );
      timerPhase.value = 'SESSION_COMPLETE';
      await nextTick();

      const dialog = page.get('[data-testid="session-dialog"]');
      const notes = dialog.get('#session-notes');
      await notes.setValue('The second set');
      expect(updateSessionMock).not.toHaveBeenCalled();
      vi.advanceTimersByTime(600);
      await nextTick();
      expect(dialog.get('[role="alert"]').text()).toContain('Your notes could not be saved.');
      expect(notes.attributes('aria-describedby')).toBe('session-notes-error');

      await notes.setValue('The second set felt more comfortable.');
      vi.advanceTimersByTime(600);
      await nextTick();
      expect(dialog.find('[role="alert"]').exists()).toBe(false);
      expect(updateSessionMock.mock.calls).toEqual([
        ['with-notes', { notes: 'The second set' }, ''],
        ['with-notes', { notes: 'The second set felt more comfortable.' }, ''],
      ]);
    });

    it('announces phases when TTS enabled', async () => {
      isRunning.value = false;
      const wrapper = mountPanel();

      const vm = wrapper.vm as unknown as Record<string, unknown>;
      (vm as { config: { ttsEnabled: boolean } }).config.ttsEnabled = true;
      await nextTick();

      const onPhaseChange = lastTimerOptions?.onPhaseChange as
        ((phase: string, state: unknown) => void) | undefined;
      expect(onPhaseChange).toBeDefined();
      onPhaseChange?.('INHALE', { currentTime: 2, totalPhaseTime: 4 });
      expect(tts.speak).toHaveBeenCalledWith('Full Breath In', { targetDurationSeconds: 2 });
    });
  });

  it('shows Lab CTA when no HRV data exists', async () => {
    hasAnyMeasurementsMock.mockResolvedValue(false);

    const wrapper = mountPanel();

    await flushPromises();
    expect(wrapper.text()).toContain('Explore Pulse Variability');
  });

  it('persists Lab CTA dismissal so it stays out of the training flow', async () => {
    hasAnyMeasurementsMock.mockResolvedValue(false);
    const wrapper = mountPanel();
    await flushPromises();
    const vm = wrapper.vm as unknown as { dismissLabCta: () => void; showLabCta: boolean };
    expect(vm.showLabCta).toBe(true);

    vm.dismissLabCta();

    expect(vm.showLabCta).toBe(false);
    expect(localStorage.getItem('lab-cta-dismissed')).toBe('true');
  });
});
