import { v4 as uuid } from 'uuid';
import { RESTART_SIGNAL_KEY as key } from '@/constants/storageKeys';

const busy = 'Data is being restored or erased. Please try again when it finishes.';
const pending = 'pending:';
const lease = 5 * 60_000;

// The token changes on every restore or erase. Check it even before the other
// window's storage event arrives, since a late practice save can recreate a session.
let generation: string | null = null;
function publish(token: string) {
  localStorage.setItem(key, token);
  generation = token;
}

try {
  generation = localStorage.getItem(key);
  if (generation?.startsWith(pending) && navigator.locks) {
    // A crash releases the Web Lock but can leave the marker in storage.
    void navigator.locks
      .request(key, { ifAvailable: true }, (lock) => {
        if (lock && localStorage.getItem(key) === generation) publish(uuid());
      })
      .catch((error) => console.warn('Could not recover interrupted data replacement:', error));
  }
} catch {
  // Storage may be disabled. Startup is read-only until a write succeeds.
}

export function needsReload(value: string | null): boolean {
  return value !== generation && !value?.startsWith(pending);
}

export function assertDataWritable() {
  const current = localStorage.getItem(key);
  if (current?.startsWith(pending)) {
    if (navigator.locks || Number(current.split(':')[1]) > Date.now()) throw new Error(busy);
    // WebViews without Web Locks rely on a renewable lease to recover from a crash.
    if (current === generation) return publish(uuid());
  }
  if (current && current !== generation)
    throw new Error('Data changed in another window. Reload to continue.');
}

async function withLock<T>(mode: LockMode, work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return work();
  return navigator.locks.request(key, { mode, ifAvailable: true }, (lock) => {
    if (!lock) throw new Error(busy);
    return work();
  });
}

export function withBackupRead<T>(read: () => Promise<T>): Promise<T> {
  return withLock('shared', async () => {
    assertDataWritable();
    const before = generation;
    const result = await read();
    assertDataWritable();
    if (generation !== before) throw new Error(busy);
    return result;
  });
}

export function withDataReplacement<T>(
  replace: () => Promise<T>,
  freeSpaceForErase?: () => void
): Promise<T> {
  return withLock('exclusive', async () => {
    assertDataWritable();
    const previous = localStorage.getItem(key);
    const next = uuid();
    // Publishing the shorter final token in the same slot needs no extra quota.
    const mark = () => localStorage.setItem(key, pending + (Date.now() + lease) + ':' + next);
    try {
      mark();
    } catch (error) {
      if (
        !freeSpaceForErase ||
        !(error instanceof DOMException && error.name === 'QuotaExceededError')
      )
        throw error;
      freeSpaceForErase();
      mark();
    }
    const ownsMarker = () => localStorage.getItem(key)?.endsWith(':' + next);
    const timer = navigator.locks
      ? undefined
      : setInterval(() => {
          if (ownsMarker()) mark();
        }, lease / 2);
    try {
      const result = await replace();
      if (!ownsMarker()) throw new Error(busy);
      publish(next);
      return result;
    } catch (error) {
      if (!ownsMarker()) throw error;
      if (previous) localStorage.setItem(key, previous);
      else localStorage.removeItem(key);
      throw error;
    } finally {
      clearInterval(timer);
    }
  });
}
