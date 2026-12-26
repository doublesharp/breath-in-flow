import { Capacitor } from '@capacitor/core';

// As in capacitor.config.ts and the launch screen.
const LAUNCH_COLOR = '#103d35';
const LONGEST_WAIT_MS = 300;

/**
 * An iPhone or iPad tells the page how much its status bar and rounded corners cover only after the
 * first frame. Showing the launch color until then keeps the app from appearing under the clock and
 * jumping down.
 */
export function waitForSafeAreas(): void {
  if (Capacitor.getPlatform() !== 'ios') return;
  const { documentElement: root, body } = document;
  const probe = root.appendChild(document.createElement('div'));
  probe.style.cssText =
    'position: absolute; padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left)';
  // WebKit paints the page's own background even while the whole page is transparent.
  root.style.background = LAUNCH_COLOR;
  body.style.opacity = '0';
  const started = performance.now();
  const look = () => {
    // An iPhone SE held sideways has no such areas, so this never waits for long.
    const unknown = getComputedStyle(probe).padding === '0px';
    if (unknown && performance.now() - started < LONGEST_WAIT_MS) {
      requestAnimationFrame(look);
      return;
    }
    probe.remove();
    root.style.removeProperty('background');
    body.style.removeProperty('opacity');
  };
  look();
}
