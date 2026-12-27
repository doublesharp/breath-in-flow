import { flushPromises } from '@vue/test-utils';
import { vi } from 'vitest';

// These updates come from local promises or fake IndexedDB. Keep Vitest's timeout,
// but check again promptly instead of waiting 50 ms for every small update.
export function waitForUpdate(assertion: () => void) {
  return vi.waitFor(assertion, { interval: 5 });
}

// Run every 100 ms timer tick, but let Vue render once per simulated second.
// Flush between steps so asynchronous sensor startup can finish at trial boundaries.
export async function advanceGuide(ms: number) {
  for (let remaining = ms; remaining > 0; remaining -= 1_000) {
    vi.advanceTimersByTime(Math.min(remaining, 1_000));
    await flushPromises();
  }
}
