import { Capacitor } from '@capacitor/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { waitForSafeAreas } from '@/utils/safeAreas';

const root = document.documentElement;
const isHidden = () => document.body.style.opacity === '0' && root.style.background === '#103d35';
const isShown = () => !document.body.style.opacity && !root.style.background;

let padding: string;
beforeEach(() => {
  padding = '0px';
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'performance'] });
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    () => ({ padding }) as CSSStyleDeclaration
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('shows the app on an iPhone once the page knows its safe areas', () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
  const children = root.childElementCount;
  waitForSafeAreas();
  vi.advanceTimersByTime(100);
  expect(isHidden()).toBe(true);
  padding = '62px 0px 0px';
  vi.advanceTimersByTime(20);
  expect(isShown()).toBe(true);
  expect(root.childElementCount).toBe(children);
});

it('shows the app soon after launch on a screen without safe areas', () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
  waitForSafeAreas();
  vi.advanceTimersByTime(280);
  expect(isHidden()).toBe(true);
  vi.advanceTimersByTime(40);
  expect(isShown()).toBe(true);
});

it.each(['web', 'android'])('shows the app at once on %s', (platform) => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform);
  waitForSafeAreas();
  expect(isShown()).toBe(true);
});
