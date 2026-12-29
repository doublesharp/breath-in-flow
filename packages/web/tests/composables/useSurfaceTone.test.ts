/* eslint-disable vue/one-component-per-file */
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref, type Ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  platform: 'web',
  setStyle: vi.fn(),
  getInfo: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => native.platform,
    isNativePlatform: () => native.platform !== 'web',
  },
  SystemBars: { setStyle: native.setStyle },
  SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT' },
}));
vi.mock('@capacitor/device', () => ({ Device: { getInfo: native.getInfo } }));

import type { SurfaceTone as Tone } from '@/composables/useSurfaceTone';

enableAutoUnmount(afterEach);

describe('useSurfaceTone', () => {
  let themeColor: HTMLMetaElement;

  beforeEach(() => {
    vi.resetModules();
    native.platform = 'web';
    native.setStyle.mockReset().mockResolvedValue(undefined);
    native.getInfo.mockReset();
    themeColor = document.createElement('meta');
    themeColor.name = 'theme-color';
    document.head.append(themeColor);
  });

  afterEach(() => {
    themeColor.remove();
    delete document.documentElement.dataset.surface;
  });

  async function mountSurface(tone: Ref<Tone | undefined>) {
    const { useSurfaceTone } = await import('@/composables/useSurfaceTone');
    const wrapper = mount(
      defineComponent({ setup: () => useSurfaceTone(tone), template: '<div />' })
    );
    await flushPromises();
    return wrapper;
  }

  it('follows the topmost surface and returns to the page beneath it', async () => {
    const page = ref<Tone>('light');
    const session = ref<Tone>();
    await mountSurface(page);
    const overlay = await mountSurface(session);
    const surface = () => document.documentElement.dataset.surface;
    expect(surface()).toBe('light');
    expect(themeColor.content).toBe('#faf7ee');

    session.value = 'light';
    await nextTick();
    page.value = 'dark';
    await nextTick();
    expect(surface()).toBe('light');

    session.value = 'dark';
    await nextTick();
    expect(surface()).toBe('dark');
    expect(themeColor.content).toBe('#0d2424');

    session.value = 'light';
    await nextTick();
    expect(surface()).toBe('light');

    overlay.unmount();
    expect(surface()).toBe('dark');
    expect(native.setStyle).not.toHaveBeenCalled();
  });

  it.each([
    ['iOS', 'ios', {}],
    ['Android 15 and later', 'android', { androidSDKVersion: 35, webViewVersion: '140.0.7559.1' }],
  ])('matches the bar icons to the surface on %s', async (_name, platform, info) => {
    native.platform = platform;
    native.getInfo.mockResolvedValue(info);
    const tone = ref<Tone>('light');
    await mountSurface(tone);
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'LIGHT' });

    tone.value = 'dark';
    await flushPromises();
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });
    expect(native.setStyle).toHaveBeenCalledTimes(2);
  });

  it('gives the bars light icons while a dialog dims a light page', async () => {
    native.platform = 'ios';
    await mountSurface(ref<Tone>('light'));
    const { useModalIsolation } = await import('@/composables/useModalIsolation');
    const open = ref(true);
    const overlay = ref('flow-overlay');
    const dialog = mount(
      defineComponent({
        setup() {
          const card = ref<HTMLElement | null>(null);
          useModalIsolation(card, open);
          return { card, open, overlay };
        },
        template: '<div v-if="open" :class="overlay"><div ref="card" role="dialog" /></div>',
      })
    );
    await flushPromises();
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });
    expect(document.documentElement.dataset.surface).toBe('light');

    open.value = false;
    await flushPromises();
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'LIGHT' });

    // A dialog that fills the screen has a surface of its own to report.
    overlay.value = 'task-dialog';
    open.value = true;
    await flushPromises();
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'LIGHT' });

    open.value = false;
    await nextTick();
    overlay.value = 'flow-overlay';
    open.value = true;
    await flushPromises();
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });
    dialog.unmount();
    await flushPromises();
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'LIGHT' });
  });

  it('restores light system bars explicitly before navigating to a standalone light page', async () => {
    native.platform = 'ios';
    await mountSurface(ref<Tone>('dark'));
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });

    const { restoreLightSystemBars } = await import('@/composables/useSurfaceTone');
    await restoreLightSystemBars();
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'LIGHT' });
  });

  it.each([
    ['Android 14', { androidSDKVersion: 34, webViewVersion: '140.0.7559.1' }],
    ['an outdated WebView', { androidSDKVersion: 36, webViewVersion: '139.0.6943.1' }],
    ['a device that hides its versions', {}],
  ])('keeps light icons on the solid bars of %s', async (_name, info) => {
    native.platform = 'android';
    native.getInfo.mockResolvedValue(info);
    await mountSurface(ref<Tone>('light'));
    expect(document.documentElement.dataset.surface).toBe('light');
    expect(native.setStyle).not.toHaveBeenCalled();
  });

  it('retries a failed Android capability lookup on the next surface', async () => {
    native.platform = 'android';
    native.getInfo
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue({ androidSDKVersion: 35, webViewVersion: '140' });
    const tone = ref<Tone>('dark');
    await mountSurface(tone);
    expect(document.documentElement.dataset.surface).toBe('dark');
    expect(native.setStyle).not.toHaveBeenCalled();
    tone.value = 'light';
    await flushPromises();
    expect(native.getInfo).toHaveBeenCalledTimes(2);
    expect(native.setStyle).toHaveBeenCalledExactlyOnceWith({ style: 'LIGHT' });
    tone.value = 'dark';
    await flushPromises();
    expect(native.getInfo).toHaveBeenCalledTimes(2);
    expect(native.setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });
  });

  it('retries the same tone after a style failure', async () => {
    native.platform = 'ios';
    native.setStyle.mockRejectedValueOnce(new Error('unavailable'));
    await mountSurface(ref<Tone>('light'));
    expect(document.documentElement.dataset.surface).toBe('light');
    await mountSurface(ref<Tone>('light'));
    expect(native.setStyle.mock.calls).toEqual([[{ style: 'LIGHT' }], [{ style: 'LIGHT' }]]);
  });

  it('ignores a late failure after a newer request for the same tone succeeded', async () => {
    native.platform = 'ios';
    let reject!: (error: Error) => void;
    native.setStyle.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      })
    );
    const tone = ref<Tone>('light');
    await mountSurface(tone);
    tone.value = 'dark';
    await flushPromises();
    tone.value = 'light';
    await flushPromises();
    reject(new Error('stale'));
    await flushPromises();
    await mountSurface(ref<Tone>('light'));
    expect(native.setStyle.mock.calls.map(([{ style }]) => style)).toEqual([
      'LIGHT',
      'DARK',
      'LIGHT',
    ]);
  });
});
