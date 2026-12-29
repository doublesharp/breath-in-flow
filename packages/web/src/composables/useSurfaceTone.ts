import { onScopeDispose, toValue, watchEffect, type MaybeRefOrGetter } from 'vue';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { Device } from '@capacitor/device';

export type SurfaceTone = 'light' | 'dark';

const THEME_COLORS: Record<SurfaceTone, string> = { light: '#faf7ee', dark: '#0d2424' };

// Full-screen surfaces stack over the page, so the newest one is behind the status bar.
const surfaces = new Map<symbol, SurfaceTone>();
// Open dialogs that dim the page behind them, the status bar included.
const dimming = new Set<symbol>();
let applied: SurfaceTone | undefined;
let barRequest: { tone: SurfaceTone } | undefined;
let drawsBehindBars: Promise<boolean> | undefined;

// The page reaches behind the system bars on iOS, and on Android 15 or later with
// WebView 140 or later. Elsewhere the app theme paints solid bars that need light icons.
async function pageIsBehindBars(): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android') return Capacitor.isNativePlatform();
  const { androidSDKVersion = 0, webViewVersion = '' } = await Device.getInfo();
  return androidSDKVersion >= 35 && Number.parseInt(webViewVersion, 10) >= 140;
}

async function styleSystemBars(tone: SurfaceTone) {
  if (tone === barRequest?.tone) return;
  const request = { tone };
  barRequest = request;
  try {
    drawsBehindBars ??= pageIsBehindBars().catch((error) => {
      drawsBehindBars = undefined;
      throw error;
    });
    if (!(await drawsBehindBars) || request !== barRequest) return;
    await SystemBars.setStyle({
      style: tone === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    });
  } catch {
    if (barRequest === request) barRequest = undefined;
  }
}

function applyTopSurface() {
  const tone = [...surfaces.values()].at(-1) ?? 'light';
  void styleSystemBars(dimming.size ? 'dark' : tone);
  if (tone === applied) return;
  applied = tone;
  document.documentElement.dataset.surface = tone;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[tone]);
}

/** Reports the brightness of a full-screen surface while it is shown. */
export function useSurfaceTone(tone: MaybeRefOrGetter<SurfaceTone | undefined>) {
  const id = Symbol('surface');
  watchEffect(() => {
    const value = toValue(tone);
    if (value) surfaces.set(id, value);
    else surfaces.delete(id);
    applyTopSurface();
  });
  onScopeDispose(() => {
    surfaces.delete(id);
    applyTopSurface();
  });
}

/** Restores dark system-bar icons before navigating to a light standalone page (e.g. privacy.html). */
export async function restoreLightSystemBars(): Promise<void> {
  await styleSystemBars('light');
}

/** Gives the status bar light icons while a dialog dims the page. */
export function useDimmedPage(dimmed: MaybeRefOrGetter<boolean>) {
  const id = Symbol('dialog');
  watchEffect(() => {
    if (toValue(dimmed)) dimming.add(id);
    else dimming.delete(id);
    applyTopSurface();
  });
  onScopeDispose(() => {
    dimming.delete(id);
    applyTopSurface();
  });
}
