import { Capacitor } from '@capacitor/core';
import { KeepAwake } from '@capacitor-community/keep-awake';

let wanted = false;
let nativeHeld = false;
let browserLock: WakeLockSentinel | null = null;
let pending = Promise.resolve();

async function applyNative() {
  const target = wanted;
  if (nativeHeld === target) return;
  try {
    await (target ? KeepAwake.keepAwake() : KeepAwake.allowSleep());
    nativeHeld = target;
  } catch (error) {
    console.warn('Could not change the screen sleep setting', error);
  }
}

async function applyBrowser() {
  try {
    if (browserLock?.released) browserLock = null;
    if (wanted && document.visibilityState === 'visible') {
      if (!browserLock && navigator.wakeLock) {
        browserLock = await navigator.wakeLock.request('screen');
      }
    } else if (browserLock) {
      await browserLock.release();
      browserLock = null;
    }
  } catch {
    // A browser can refuse a lock in power-saving mode. Retry on the next change.
  }
}

function refreshBrowserLock() {
  pending = pending.then(applyBrowser);
}

/** Serialize visibility recovery with stop so even a late lock gets released. */
export function setScreenAwake(awake: boolean): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    if (wanted === awake && nativeHeld === awake) return pending;
    wanted = awake;
    pending = pending.then(applyNative);
  } else {
    wanted = awake;
    // The plugin's web implementation reacquires on visibility outside this queue.
    for (const event of ['visibilitychange', 'fullscreenchange']) {
      if (awake) document.addEventListener(event, refreshBrowserLock);
      else document.removeEventListener(event, refreshBrowserLock);
    }
    refreshBrowserLock();
  }
  return pending;
}
