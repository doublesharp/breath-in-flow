/// <reference types="node" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { waitForUpdate } from '../timing';
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, inject, nextTick, type Ref } from 'vue';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import App from '../../src/App.vue';
import { AppConfig, DEFAULT_BREATHING_CONFIG, type BreathingConfig } from '@breath-in-flow/shared';
import { usePreferences } from '../../src/composables';
import { reloadPreferencesForTesting } from '../../src/composables/usePreferences';
import { resetStorageForTesting, useStorage } from '@/composables/useStorage';
import * as permissionService from '../../src/services/permissionService';
import { ttsService } from '@/services/ttsService';
import { LAST_CONFIG_STORAGE_KEY } from '@/constants/storageKeys';

const nativeAppMocks = vi.hoisted(() => ({
  addListener: vi.fn(),
  getLaunchUrl: vi.fn().mockResolvedValue(undefined),
  exitApp: vi.fn(),
  remove: vi.fn(),
  backHandler: undefined as undefined | (() => void),
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: nativeAppMocks.addListener,
    getLaunchUrl: nativeAppMocks.getLaunchUrl,
    exitApp: nativeAppMocks.exitApp,
  },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
}));

const childStubs = {
  BreathingPractice: true,
  SessionHistory: true,
  PracticePresets: true,
  AnalyticsDashboard: true,
  LabTab: true,
  HelpSystem: true,
  AppSettings: true,
};

/** A tab button, found by the name people see. */
function tab(wrapper: VueWrapper, name: string, layout = 'mobile') {
  return wrapper
    .get(`[data-testid="${layout}-navigation"]`)
    .findAll('button')
    .find((button) => button.text() === name)!;
}

describe('App.vue', () => {
  // Vue can still be resolving a lazy tab after its wrapper has been unmounted.
  afterEach(() => vi.dynamicImportSettled());

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    reloadPreferencesForTesting();
    vi.clearAllMocks();
    nativeAppMocks.backHandler = undefined;
    nativeAppMocks.addListener.mockImplementation(async (event: string, handler: () => void) => {
      if (event === 'backButton') nativeAppMocks.backHandler = handler;
      return { remove: nativeAppMocks.remove };
    });
  });

  it('routes Android Back to Practice before exiting and removes its listener', async () => {
    usePreferences().setGoal('RELAX');
    const wrapper = mount(App, { global: { stubs: childStubs } });
    await nextTick();

    expect(nativeAppMocks.addListener).toHaveBeenCalledWith('backButton', expect.any(Function));

    (wrapper.vm as unknown as { activeTab: string }).activeTab = 'history';
    await nextTick();
    nativeAppMocks.backHandler?.();
    await nextTick();

    expect((wrapper.vm as unknown as { activeTab: string }).activeTab).toBe('practice');
    expect(nativeAppMocks.exitApp).not.toHaveBeenCalled();

    nativeAppMocks.backHandler?.();
    await nextTick();
    expect(nativeAppMocks.exitApp).toHaveBeenCalledOnce();

    wrapper.unmount();
    await nextTick();
    expect(nativeAppMocks.remove).toHaveBeenCalledTimes(2);
  });

  it('accepts a cold shortcut and leaves the same paused session open on a warm shortcut', async () => {
    usePreferences().setGoal('RELAX');
    usePreferences().updatePractice({ pinnedRoutineIds: ['box-breathing'] });
    nativeAppMocks.getLaunchUrl.mockResolvedValueOnce({ url: 'breathinflow://practice/three' });
    const loadVoices = vi.spyOn(ttsService, 'loadVoices').mockResolvedValue([]);
    const wrapper = mount(App, {
      attachTo: document.body,
      global: { stubs: { ...childStubs, BreathingPractice: false, BreathingVisualizer: true } },
    });
    try {
      const body = new DOMWrapper(document.body);
      await flushPromises();
      await body.get('[data-testid="checkin-skip"]').trigger('click');
      const current = useStorage().getAllSessions()[0];
      expect(current.configSnapshot.repetitions).toBe(18);
      const listener = (name: string) =>
        nativeAppMocks.addListener.mock.calls.find(([event]) => event === name)![1];
      listener('appStateChange')({ isActive: false });
      await nextTick();
      listener('appUrlOpen')({ url: 'breathinflow://practice/favorite' });
      listener('appStateChange')({ isActive: true });
      await flushPromises();

      expect(body.get('[data-testid="session-dialog"]').text()).toContain('Resume');
      expect(body.find('[data-testid="checkin-skip"]').exists()).toBe(false);
      expect(useStorage().getAllSessions()).toEqual([
        expect.objectContaining({ id: current.id, status: 'IN_PROGRESS' }),
      ]);
    } finally {
      wrapper.unmount();
      loadVoices.mockRestore();
      localStorage.clear();
      resetStorageForTesting();
    }
  });

  it('consumes a native shortcut once across a same-WebView privacy round trip', async () => {
    usePreferences().setGoal('RELAX');
    nativeAppMocks.getLaunchUrl.mockResolvedValue({ url: 'breathinflow://practice/three' });
    try {
      for (const expected of ['three', undefined]) {
        const wrapper = mount(App, { global: { stubs: childStubs } });
        await flushPromises();
        const action = wrapper.findComponent({ name: 'BreathingPractice' }).props('shortcut');
        wrapper.unmount();
        expect(action).toBe(expected);
      }
    } finally {
      nativeAppMocks.getLaunchUrl.mockResolvedValue(undefined);
    }
  });

  it('ignores the previous launch URL after a reload but still accepts new shortcuts', async () => {
    usePreferences().setGoal('RELAX');
    const navigation = vi
      .spyOn(performance, 'getEntriesByType')
      .mockReturnValue([{ type: 'reload' } as PerformanceNavigationTiming]);
    const wrapper = mount(App, { global: { stubs: childStubs } });
    try {
      await flushPromises();
      expect(nativeAppMocks.getLaunchUrl).not.toHaveBeenCalled();
      const open = nativeAppMocks.addListener.mock.calls.find(([event]) => event === 'appUrlOpen');
      open![1]({ url: 'breathinflow://practice/favorite' });
      await nextTick();
      const practice = wrapper.getComponent({ name: 'BreathingPractice' });
      expect(practice.props('shortcut')).toBe('favorite');
    } finally {
      wrapper.unmount();
      navigation.mockRestore();
    }
  });

  it('opens Settings from its own button and closes it on Android Back before navigating', async () => {
    usePreferences().setGoal('RELAX');
    const wrapper = mount(App, { attachTo: document.body, global: { stubs: childStubs } });
    await flushPromises();
    const vm = wrapper.vm as unknown as { activeTab: string };
    vm.activeTab = 'history';
    await wrapper.get('[aria-label="Open settings"]').trigger('click');
    await flushPromises();
    const dialog = () => document.body.querySelector('[role="dialog"]');
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Settings');

    nativeAppMocks.backHandler?.();
    await flushPromises();
    expect(dialog()).toBeNull();
    expect(vm.activeTab).toBe('history');
    expect(nativeAppMocks.exitApp).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('opens Settings when Practice asks for a backup', async () => {
    usePreferences().setGoal('RELAX');
    const wrapper = mount(App, { attachTo: document.body, global: { stubs: childStubs } });
    await flushPromises();
    wrapper.getComponent({ name: 'BreathingPractice' }).vm.$emit('open-backup');
    await flushPromises();
    expect(document.body.querySelector('[data-testid="settings-dialog"]')).not.toBeNull();
    wrapper.unmount();
  });

  it('lets Android Back leave the app from first-run onboarding', async () => {
    const wrapper = mount(App, { attachTo: document.body, global: { stubs: childStubs } });
    await flushPromises();
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

    nativeAppMocks.backHandler?.();
    expect(nativeAppMocks.exitApp).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('keeps the page behind first-run onboarding out of reach until a goal is saved', async () => {
    const wrapper = mount(App, { attachTo: document.body, global: { stubs: childStubs } });
    await flushPromises();
    const page = ['header', 'main', '[data-testid="mobile-navigation"]'].map((selector) =>
      wrapper.get(selector)
    );
    expect(page.every((element) => element.attributes('inert') !== undefined)).toBe(true);

    await wrapper.get('[data-testid="goal-relax"]').setValue();
    await wrapper.get('[data-testid="save-goal"]').trigger('click');
    await flushPromises();
    expect(page.every((element) => element.attributes('inert') === undefined)).toBe(true);
    wrapper.unmount();
  });

  it('starts each tab at the top of the page, with its header', async () => {
    usePreferences().setGoal('RELAX');
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const wrapper = mount(App, {
      attachTo: document.body,
      global: { stubs: { ...childStubs, transition: false } },
    });
    await flushPromises();
    Object.defineProperty(window, 'scrollY', { value: 300, configurable: true });
    window.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(wrapper.get('header').classes()).toContain('-translate-y-full');
    // Editing a routine opens a dialog along with the tab, so the header can't follow the scrolling.
    document.documentElement.toggleAttribute('data-held', true);
    scrollTo.mockClear();
    await tab(wrapper, 'Journal').trigger('click');
    await waitForUpdate(() => expect(wrapper.find('session-history-stub').exists()).toBe(true));
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    expect(wrapper.get('header').classes()).toContain('translate-y-0');
    document.documentElement.toggleAttribute('data-held', false);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    scrollTo.mockRestore();
    wrapper.unmount();
  });

  it('gives the daylight tabs a light surface and the measurement tab a dark one', async () => {
    usePreferences().setGoal('RELAX');
    const wrapper = mount(App, { global: { stubs: childStubs } });
    await flushPromises();
    const page = () => ({
      paper: wrapper.classes('flow-paper'),
      surface: document.documentElement.dataset.surface,
    });
    expect(page()).toEqual({ paper: true, surface: 'light' });
    await tab(wrapper, 'Pulse Variability').trigger('click');
    expect(page()).toEqual({ paper: false, surface: 'dark' });
    await tab(wrapper, 'Journal').trigger('click');
    expect(page()).toEqual({ paper: true, surface: 'light' });
    wrapper.unmount();
  });

  it('explains a tab that cannot be loaded and offers a reload', async () => {
    vi.resetModules();
    vi.doMock('../../src/components/AnalyticsDashboard.vue', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { default: FreshApp } = await import('../../src/App.vue');
    const { usePreferences: freshPreferences } = await import('../../src/composables');
    freshPreferences().setGoal('RELAX');
    const { AnalyticsDashboard: _unstubbed, ...stubs } = childStubs;
    const wrapper = mount(FreshApp, { global: { stubs } });
    try {
      await tab(wrapper, 'Journal').trigger('click');
      await waitForUpdate(() => expect(wrapper.find('session-history-stub').exists()).toBe(true));
      wrapper.getComponent({ name: 'SessionHistory' }).vm.$emit('analytics');
      await waitForUpdate(() =>
        expect(wrapper.get('main [role="alert"]').text()).toContain('could not be loaded')
      );
      expect(wrapper.get('main [role="alert"] button').text()).toBe('Reload');
    } finally {
      wrapper.unmount();
      consoleError.mockRestore();
      vi.doUnmock('../../src/components/AnalyticsDashboard.vue');
      vi.resetModules();
    }
  });

  it('shows first-run goal onboarding without touching camera, motion, or permission services', () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });
    const permissionSpy = vi.spyOn(permissionService, 'requestSensorPermissions');

    const wrapper = mount(App, { global: { stubs: childStubs } });

    expect(wrapper.get('[role="dialog"]').attributes('aria-labelledby')).toBe(
      'goal-onboarding-title'
    );
    expect(wrapper.findAll('input[name="wellness-goal"]')).toHaveLength(4);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(permissionSpy).not.toHaveBeenCalled();
  });

  it('persists the chosen goal and keeps onboarding closed after a remount', async () => {
    const wrapper = mount(App, { global: { stubs: childStubs } });

    await wrapper.get('[data-testid="goal-relax"]').setValue();
    await wrapper.get('[data-testid="save-goal"]').trigger('click');
    expect(usePreferences().selectedGoal.value).toBe('RELAX');
    wrapper.unmount();

    const remounted = mount(App, { global: { stubs: childStubs } });
    expect(remounted.find('[role="dialog"]').exists()).toBe(false);
  });

  it('shows a save error during first-run onboarding and lets the selected goal be retried', async () => {
    const wrapper = mount(App, { global: { stubs: childStubs } });
    await wrapper.get('[data-testid="goal-relax"]').setValue();
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    });
    try {
      await wrapper.get('[data-testid="save-goal"]').trigger('click');
      expect(wrapper.get('[role="dialog"]').text()).toMatch(/try again/i);
      expect(wrapper.get('[role="alert"]').text()).toMatch(/storage|space/i);
      expect(usePreferences().selectedGoal.value).toBeNull();
      expect(wrapper.get('[data-testid="save-goal"]').attributes('disabled')).toBeUndefined();

      setItem.mockRestore();
      await wrapper.get('[data-testid="save-goal"]').trigger('click');
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(usePreferences().selectedGoal.value).toBe('RELAX');
    } finally {
      setItem.mockRestore();
      wrapper.unmount();
    }
  });

  it('renders header and navigation buttons', () => {
    const wrapper = mount(App, {
      global: {
        stubs: {
          BreathingPractice: true,
          SessionHistory: true,
          PracticePresets: true,
          AnalyticsDashboard: true,
          LabTab: true,
          HelpSystem: true,
        },
      },
    });

    expect(wrapper.text()).toContain(AppConfig.appName);

    // Desktop nav buttons (rendered in header)
    expect(wrapper.findAll('button').some((b) => b.text().includes('Practice'))).toBeTruthy();
    expect(
      wrapper.findAll('button').some((b) => b.text().includes('Pulse Variability'))
    ).toBeTruthy();
    expect(wrapper.findAll('button').some((b) => b.text().includes('Journal'))).toBeTruthy();
    expect(wrapper.findAll('button').some((b) => b.text().includes('Routines'))).toBeTruthy();
    expect(wrapper.get('[data-testid="mobile-navigation"]').findAll('button')).toHaveLength(4);
  });

  it('uses the approved responsive header spacing', () => {
    usePreferences().setGoal('RELAX');
    const wrapper = mount(App, { global: { stubs: childStubs } });

    expect(wrapper.get('[data-testid="app-header-content"]').classes()).toEqual(
      expect.arrayContaining(['max-w-7xl', 'py-[10px]', 'sm:py-[12px]', 'flex-wrap'])
    );
    expect(wrapper.get('[data-testid="desktop-navigation"]').classes()).toEqual(
      expect.arrayContaining(['hidden', 'lg:flex', 'gap-[4px]', 'p-[4px]'])
    );
    expect(wrapper.get('[data-testid="mobile-navigation"]').classes()).toEqual(
      expect.arrayContaining(['lg:hidden'])
    );
    expect(wrapper.get('header h1').classes()).toEqual(expect.arrayContaining(['min-w-0']));
    // Landscape phones need the header, page, and tab bar clear of the camera housing.
    for (const part of ['header > div', 'main', '[data-testid="mobile-navigation"] > div'])
      expect(wrapper.get(part).classes()).toContain('safe-area-x');
  });

  it('names the tabs by their visible text, with a shorter pulse tab on narrow phones', () => {
    const wrapper = mount(App, { global: { stubs: childStubs } });

    for (const layout of ['desktop', 'mobile']) {
      const tabs = wrapper.get(`[data-testid="${layout}-navigation"]`).findAll('button');
      expect(tabs.map((button) => button.text())).toEqual([
        'Practice',
        'Routines',
        'Journal',
        'Pulse Variability',
      ]);
      // A separate label would hide the visible name from voice control.
      expect(tabs.every((button) => button.attributes('aria-label') === undefined)).toBe(true);
    }
    const suffix = tab(wrapper, 'Pulse Variability').get('.sm\\:inline');
    expect(suffix.text()).toBe('Variability');
    expect(suffix.classes()).toContain('hidden');
  });

  it('uses offline fonts and defines a reduced-motion presentation', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/style.css'), 'utf8');

    expect(css).not.toMatch(/@import\s+url\(/i);
    expect(css).not.toContain('fonts.googleapis.com');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toMatch(/\.animated-bg::before[\s\S]*animation:\s*none/);
    expect(css).toMatch(/\.animate-scale-in[\s\S]*animation:\s*none/);
  });

  it('hides the header while scrolling down and restores it while scrolling up', async () => {
    const removeListener = vi.spyOn(window, 'removeEventListener');
    const wrapper = mount(App, {
      global: {
        stubs: {
          BreathingPractice: true,
          SessionHistory: true,
          PracticePresets: true,
          AnalyticsDashboard: true,
          LabTab: true,
          HelpSystem: true,
        },
      },
    });
    const setScrollY = (value: number) => {
      Object.defineProperty(window, 'scrollY', { value, configurable: true });
      window.dispatchEvent(new Event('scroll'));
    };

    setScrollY(100);
    await nextTick();
    expect(wrapper.find('header').classes()).toContain('-translate-y-full');

    setScrollY(70);
    await nextTick();
    expect(wrapper.find('header').classes()).toContain('translate-y-0');

    setScrollY(30);
    await nextTick();
    expect(wrapper.find('header').classes()).toContain('translate-y-0');

    // Keyboard focus must not land on a control that is off screen.
    setScrollY(100);
    await nextTick();
    expect(wrapper.find('header').classes()).toContain('-translate-y-full');
    await wrapper.get('header button').trigger('focusin');
    expect(wrapper.find('header').classes()).toContain('translate-y-0');

    wrapper.unmount();
    expect(removeListener).toHaveBeenCalledWith('scroll', expect.any(Function));
    removeListener.mockRestore();
  });

  it('uses the restored scroll position so the first upward gesture keeps navigation visible', async () => {
    Object.defineProperty(window, 'scrollY', { value: 500, configurable: true });
    const wrapper = mount(App, {
      global: {
        stubs: {
          BreathingPractice: true,
          SessionHistory: true,
          PracticePresets: true,
          AnalyticsDashboard: true,
          LabTab: true,
          HelpSystem: true,
        },
      },
    });

    Object.defineProperty(window, 'scrollY', { value: 470, configurable: true });
    window.dispatchEvent(new Event('scroll'));
    await nextTick();

    expect(wrapper.find('header').classes()).toContain('translate-y-0');
    wrapper.unmount();
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  it.each(['desktop', 'mobile'])(
    'switches between all tabs from the %s navigation',
    async (layout) => {
      usePreferences().setGoal('RELAX');
      const tabViews = [
        ['Pulse Variability', 'Lab view'],
        ['Journal', 'History view'],
        ['Routines', 'Presets view'],
        ['Practice', 'Practice view'],
      ];
      const wrapper = mount(App, {
        global: {
          stubs: {
            BreathingPractice: { template: '<div>Practice view</div>' },
            LabTab: { template: '<div>Lab view</div>' },
            SessionHistory: {
              template:
                '<button data-testid="analytics" @click="$emit(\'analytics\')">History view</button>',
            },
            PracticePresets: { template: '<div>Presets view</div>' },
            AnalyticsDashboard: { template: '<div>Analytics view</div>' },
            HelpSystem: true,
          },
        },
      });

      for (const [name, view] of tabViews) {
        const button = tab(wrapper, name, layout);
        await button.trigger('click');
        expect(button.attributes('aria-current')).toBe('page');
        expect(wrapper.get('main').text()).toBe(view);
        if (view === 'History view') {
          await wrapper.get('[data-testid="analytics"]').trigger('click');
          expect(wrapper.get('main').text()).toContain('Analytics view');
          expect(button.attributes('aria-current')).toBe('page');
        }
      }
    }
  );

  it('provides selectedConfig and clearSelectedConfig to children', async () => {
    usePreferences().setGoal('RELAX');
    const practice = defineComponent({
      setup() {
        return {
          selectedConfig: inject<Ref<BreathingConfig | null>>('selectedConfig'),
          clearSelectedConfig: inject<() => void>('clearSelectedConfig'),
        };
      },
      template: `<div>
        <p data-testid="selection">{{ selectedConfig?.name ?? 'No preset selected' }}</p>
        <button @click="clearSelectedConfig()">Clear selection</button>
      </div>`,
    });
    const preset = { ...DEFAULT_BREATHING_CONFIG, name: 'Evening Reset' };
    const wrapper = mount(App, {
      global: {
        stubs: {
          ...childStubs,
          BreathingPractice: practice,
          PracticePresets: {
            emits: ['loadConfig'],
            setup: () => ({ preset }),
            template: `<button data-testid="load-test-preset" @click="$emit('loadConfig', preset)">Load preset</button>`,
          },
        },
      },
    });

    expect(wrapper.get('[data-testid="selection"]').text()).toBe('No preset selected');
    await tab(wrapper, 'Routines', 'desktop').trigger('click');
    await wrapper.get('[data-testid="load-test-preset"]').trigger('click');
    expect(wrapper.get('[data-testid="selection"]').text()).toBe('Evening Reset');
    await wrapper.get('main button').trigger('click');
    expect(wrapper.get('[data-testid="selection"]').text()).toBe('No preset selected');
  });

  it('opens Practice settings with the selected preset and saves changes under its original id', async () => {
    usePreferences().setGoal('RELAX');
    const storage = useStorage();
    const preset = storage.createConfig({
      ...DEFAULT_BREATHING_CONFIG,
      name: 'Evening Reset',
      inhaleTime: 7,
    });
    const loadVoices = vi.spyOn(ttsService, 'loadVoices').mockResolvedValue([]);
    const wrapper = mount(App, {
      attachTo: document.body,
      global: {
        stubs: {
          ...childStubs,
          BreathingPractice: false,
          PracticePresets: {
            emits: ['edit-config'],
            setup: () => ({ preset }),
            template:
              '<button data-testid="edit-test-preset" @click="$emit(\'edit-config\', preset)">Edit preset</button>',
          },
          BreathingVisualizer: true,
          transition: true,
        },
      },
    });

    try {
      await tab(wrapper, 'Routines', 'desktop').trigger('click');
      await wrapper.get('[data-testid="edit-test-preset"]').trigger('click');
      await flushPromises();

      const dialog = document.body.querySelector('[aria-labelledby="configure-practice-title"]');
      expect(dialog).not.toBeNull();
      const settings = new DOMWrapper(dialog!);
      const name = settings.get('#routine-name');
      const inhale = settings.get('#practice-inhale');
      expect(name.element).toHaveProperty('value', 'Evening Reset');
      expect(inhale.element).toHaveProperty('value', '7');
      await name.setValue('Night Reset');
      await inhale.setValue('8');
      await settings
        .findAll('button')
        .find((button) => button.text() === 'Save routine')!
        .trigger('click');
      expect(storage.getAllConfigs()).toEqual([
        expect.objectContaining({ id: preset.id, name: 'Night Reset', inhaleTime: 8 }),
      ]);
    } finally {
      wrapper.unmount();
      loadVoices.mockRestore();
      localStorage.clear();
      resetStorageForTesting();
    }
  });

  it('clears the mounted Practice settings without writing back a pending edit', async () => {
    usePreferences().setGoal('RELAX');
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({ name: 'Custom practice', inhaleTime: 7 })
    );
    const loadVoices = vi.spyOn(ttsService, 'loadVoices').mockResolvedValue([]);
    const wrapper = mount(App, {
      attachTo: document.body,
      global: {
        stubs: { ...childStubs, BreathingPractice: false, BreathingVisualizer: true },
      },
    });

    try {
      expect(wrapper.get('#practice-title').text()).toBe('Custom practice');
      await wrapper.get('[data-testid="open-practice-settings"]').trigger('click');
      await new DOMWrapper(document.body).get('#practice-inhale').setValue('8');

      useStorage().clearPracticeData();
      await flushPromises();

      expect(wrapper.get('#practice-title').text()).toBe('Stress Relief (Quick)');
      expect(
        document.body.querySelector('[aria-labelledby="configure-practice-title"]')
      ).toBeNull();
      expect(localStorage.getItem(LAST_CONFIG_STORAGE_KEY)).toBeNull();
    } finally {
      wrapper.unmount();
      loadVoices.mockRestore();
    }
  });

  it('should call loadConfig to load a configuration and switch to practice tab', async () => {
    const wrapper = mount(App, {
      global: {
        stubs: {
          BreathingPractice: true,
          LabTab: true,
          SessionHistory: true,
          PracticePresets: true,
          AnalyticsDashboard: true,
          HelpSystem: true,
        },
      },
    });

    const mockConfig: BreathingConfig = {
      id: '1',
      name: 'Test Config',
      inhaleTime: 4,
      inhaleHoldTime: 0,
      exhaleTime: 6,
      exhaleHoldTime: 0,
      repetitions: 5,
      extendedHoldEnabled: false,
      extendedHoldType: 'EXHALE',
      extendedHoldMode: 'TOLERANCE',
      extendedHoldDuration: 10,
      secondExtendedHoldEnabled: false,
      secondExtendedHoldType: 'INHALE',
      secondExtendedHoldMode: 'TIMED',
      secondExtendedHoldDuration: 15,
      targetSets: 0,
      restBetweenSetsSeconds: 0,
      soundEnabled: true,
      ttsEnabled: false,
      soundTheme: 'wood',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // Access the component instance to call loadConfig
    const vm = wrapper.vm as unknown as Record<string, unknown>;
    (vm.loadConfig as (config: BreathingConfig) => void)(mockConfig);

    await nextTick();

    // Should switch to practice tab
    expect(vm.activeTab).toBe('practice');
    expect(vm.selectedConfig).toEqual(mockConfig);
  });

  it('should call clearSelectedConfig to clear the selected config', async () => {
    const wrapper = mount(App, {
      global: {
        stubs: {
          BreathingPractice: true,
          LabTab: true,
          SessionHistory: true,
          PracticePresets: true,
          AnalyticsDashboard: true,
          HelpSystem: true,
        },
      },
    });

    const mockConfig: BreathingConfig = {
      id: '1',
      name: 'Test Config',
      inhaleTime: 4,
      inhaleHoldTime: 0,
      exhaleTime: 6,
      exhaleHoldTime: 0,
      repetitions: 5,
      extendedHoldEnabled: false,
      extendedHoldType: 'EXHALE',
      extendedHoldMode: 'TOLERANCE',
      extendedHoldDuration: 10,
      secondExtendedHoldEnabled: false,
      secondExtendedHoldType: 'INHALE',
      secondExtendedHoldMode: 'TIMED',
      secondExtendedHoldDuration: 15,
      targetSets: 0,
      restBetweenSetsSeconds: 0,
      soundEnabled: false,
      ttsEnabled: false,
      soundTheme: 'wood',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const vm = wrapper.vm as unknown as Record<string, unknown>;
    vm.selectedConfig = mockConfig;

    await nextTick();

    // Now clear the config
    (vm.clearSelectedConfig as () => void)();
    await nextTick();

    // Should clear the selected config
    expect(vm.selectedConfig).toBeNull();
  });
});
