import { Capacitor } from '@capacitor/core';
import { KeepAwake } from '@capacitor-community/keep-awake';

let wanted = false;
let held = false;
let applying = false;

/**
 * Keep the screen on, or let it sleep again. Phones use the native plugin; browsers
 * and the desktop app use the Screen Wake Lock API, which may be missing or refused.
 *
 * Requests run one at a time and end on the latest one, so stopping while a start is
 * still in flight cannot leave the screen on.
 */
export async function setScreenAwake(awake: boolean): Promise<void> {
  wanted = awake;
  if (applying) return;
  applying = true;
  try {
    while (held !== wanted) {
      const target = wanted;
      try {
        await (target ? KeepAwake.keepAwake() : KeepAwake.allowSleep());
        held = target;
      } catch (error) {
        if (Capacitor.isNativePlatform())
          console.warn('Could not change the screen sleep setting', error);
        if (wanted === target) return;
      }
    }
  } finally {
    applying = false;
  }
}
