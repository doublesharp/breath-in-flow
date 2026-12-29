import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { waitForUpdate } from '../timing';
import {
  clearUpdateSettings,
  downloadsUrl,
  useReleaseUpdates,
} from '../../src/composables/useReleaseUpdates';
import { UPDATE_CACHE_KEY, UPDATE_SETTINGS_KEY } from '../../src/constants/storageKeys';

const getRelease = vi.fn();
const updates = useReleaseUpdates();
function release(tag_name: string) {
  return { ok: true, json: async () => ({ tag_name, html_url: 'https://example.org' }) };
}
beforeEach(() => {
  clearUpdateSettings();
  vi.stubGlobal('fetch', getRelease.mockReset());
});
afterEach(() => {
  clearUpdateSettings();
  vi.unstubAllGlobals();
});

describe('GitHub updates', () => {
  it('makes no automatic requests by default and allows a one-time check without enrolling', async () => {
    await updates.check(true);
    expect(getRelease).not.toHaveBeenCalled();
    getRelease.mockResolvedValue(release('v0.10.0'));
    await updates.check();
    expect(getRelease).toHaveBeenCalledWith(
      'https://api.github.com/repos/doublesharp/breath-in-flow/releases/latest',
      expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' })
    );
    expect(updates.available.value).toBe(true);
    expect(updates.showNotice.value).toBe(false);
    expect(downloadsUrl).toBe('https://github.com/doublesharp/breath-in-flow/releases/latest');
    expect(localStorage.getItem(UPDATE_SETTINGS_KEY)).toBeNull();
  });
  it('throttles automatic checks, remembers a dismissal and announces a different update', async () => {
    getRelease.mockResolvedValue(release('v1.1.0'));
    updates.setEnabled(true);
    await waitForUpdate(() => expect(updates.showNotice.value).toBe(true));
    updates.dismiss();
    await updates.check(true);
    expect(getRelease).toHaveBeenCalledTimes(1);
    await updates.check();
    expect(updates.showNotice.value).toBe(false);
    getRelease.mockResolvedValue(release('v1.1.1'));
    await updates.check();
    expect(updates.showNotice.value).toBe(true);
    updates.setEnabled(false);
    expect(localStorage.getItem(UPDATE_SETTINGS_KEY)).toBeNull();
  });
  it('rejects malformed releases, reports offline failures and avoids downgrades', async () => {
    getRelease
      .mockResolvedValueOnce(release('v1.0.0-beta'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(release('v0.1.0'));
    await updates.check();
    expect(updates.error.value).toBeTruthy();
    await updates.check();
    expect(updates.error.value).toBeTruthy();
    await updates.check();
    expect(updates.error.value).toBe('');
    expect(updates.available.value).toBe(false);
  });
  it('cannot repopulate local data when a response arrives after erasure', async () => {
    let respond!: (data: ReturnType<typeof release>) => void;
    getRelease.mockReturnValue(
      new Promise((resolve) => {
        respond = resolve;
      })
    );
    updates.setEnabled(true);
    clearUpdateSettings();
    respond(release('v9.0.0'));
    await flushPromises();
    expect(updates.showNotice.value).toBe(false);
    expect(updates.latest.value).toBe('');
    expect(localStorage.getItem(UPDATE_CACHE_KEY)).toBeNull();
    expect(localStorage.getItem(UPDATE_SETTINGS_KEY)).toBeNull();
  });

  it('never restores revoked consent on a late response or another automatic check', async () => {
    let respond!: (data: ReturnType<typeof release>) => void;
    getRelease.mockReturnValue(
      new Promise((resolve) => {
        respond = resolve;
      })
    );
    updates.setEnabled(true);
    localStorage.removeItem(UPDATE_SETTINGS_KEY);
    respond(release('v1.1.0'));
    await waitForUpdate(() => expect(updates.checking.value).toBe(false));
    expect(localStorage.getItem(UPDATE_SETTINGS_KEY)).toBeNull();
    expect(localStorage.getItem(UPDATE_CACHE_KEY)).toBeNull();
    await updates.check(true);
    expect(updates.enabled.value).toBe(false);
    expect(getRelease).toHaveBeenCalledTimes(1);
  });

  it('ignores a late response when another window disables checks', async () => {
    let respond!: (data: ReturnType<typeof release>) => void;
    getRelease.mockReturnValue(
      new Promise((resolve) => {
        respond = resolve;
      })
    );
    updates.setEnabled(true);
    localStorage.removeItem(UPDATE_SETTINGS_KEY);
    window.dispatchEvent(new StorageEvent('storage', { key: UPDATE_SETTINGS_KEY }));
    expect(getRelease.mock.calls[0][1].signal.aborted).toBe(true);
    respond(release('v9.0.0'));
    await flushPromises();
    expect(updates.enabled.value).toBe(false);
    expect(updates.latest.value).toBe('');
    expect(localStorage.getItem(UPDATE_SETTINGS_KEY)).toBeNull();
    expect(localStorage.getItem(UPDATE_CACHE_KEY)).toBeNull();
  });

  it('keeps a fresh opt-in and replaces a corrupt cache after a successful check', async () => {
    localStorage.setItem(UPDATE_CACHE_KEY, '{');
    getRelease.mockResolvedValueOnce(release('v1.1.0'));
    expect(updates.setEnabled(true)).toBe(true);
    await flushPromises();
    expect(updates.enabled.value).toBe(true);
    expect(updates.showNotice.value).toBe(true);
    expect(JSON.parse(localStorage.getItem(UPDATE_CACHE_KEY)!)).toMatchObject({ latest: '1.1.0' });
  });

  it('falls back to the inline cache only with readable opt-in', async () => {
    localStorage.setItem(
      UPDATE_SETTINGS_KEY,
      JSON.stringify({ enabled: true, latest: '1.1.0', checked: Date.now() })
    );
    localStorage.setItem(UPDATE_CACHE_KEY, '{');
    await updates.check(true);
    expect(updates.enabled.value).toBe(true);
    expect(updates.latest.value).toBe('1.1.0');
    localStorage.setItem(UPDATE_SETTINGS_KEY, '{');
    localStorage.setItem(UPDATE_CACHE_KEY, JSON.stringify({ enabled: true, latest: '1.2.0' }));
    await updates.check(true);
    expect(updates.enabled.value).toBe(false);
    expect(updates.latest.value).toBe('');
    expect(getRelease).not.toHaveBeenCalled();
  });

  it('skips a rejected automatic reservation and allows a manual check', async () => {
    const request = vi.fn().mockRejectedValue(new Error('lock unavailable'));
    vi.stubGlobal('navigator', { locks: { request }, onLine: true });
    localStorage.setItem(UPDATE_SETTINGS_KEY, JSON.stringify({ enabled: true }));
    window.dispatchEvent(new StorageEvent('storage', { key: UPDATE_SETTINGS_KEY }));
    await expect(updates.check(true)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledExactlyOnceWith(UPDATE_CACHE_KEY, expect.any(Function));
    expect(getRelease).not.toHaveBeenCalled();
    expect(localStorage.getItem(UPDATE_CACHE_KEY)).toBeNull();
    getRelease.mockResolvedValueOnce(release('v1.2.0'));
    await updates.check();
    expect(updates.latest.value).toBe('1.2.0');
    expect(request).toHaveBeenCalledOnce();
  });

  it('limits automatic attempts after an HTTP failure but allows a manual retry', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-01T12:00:00.000Z') });
    try {
      getRelease.mockResolvedValueOnce(release('v0.1.0'));
      expect(updates.setEnabled(true)).toBe(true);
      await waitForUpdate(() => expect(updates.checking.value).toBe(false));
      expect(getRelease).toHaveBeenCalledTimes(1);

      await updates.check(true);
      expect(getRelease).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + 86_400_001);
      getRelease.mockRejectedValueOnce(new Error('offline'));
      await updates.check(true);
      expect(getRelease).toHaveBeenCalledTimes(2);
      expect(updates.error.value).toBe('');

      getRelease.mockResolvedValueOnce(release('v1.2.0'));
      await updates.check(true);
      expect(getRelease).toHaveBeenCalledTimes(2);
      await updates.check();
      expect(getRelease).toHaveBeenCalledTimes(3);
      expect(updates.latest.value).toBe('1.2.0');
      expect(updates.showNotice.value).toBe(true);
      expect(updates.error.value).toBe('');

      await updates.check(true);
      expect(getRelease).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips automatic fetches while navigator is offline without blocking manual errors or online retry', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-01T12:00:00.000Z') });
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    try {
      getRelease.mockResolvedValueOnce(release('v0.1.0'));
      updates.setEnabled(true);
      await waitForUpdate(() => expect(updates.checking.value).toBe(false));
      expect(getRelease).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + 86_400_001);
      online.mockReturnValue(false);
      await updates.check(true);
      expect(getRelease).toHaveBeenCalledTimes(1);
      expect(updates.error.value).toBe('');

      getRelease.mockRejectedValueOnce(new Error('offline'));
      await updates.check();
      expect(getRelease).toHaveBeenCalledTimes(2);
      expect(updates.error.value).toBeTruthy();

      online.mockReturnValue(true);
      getRelease.mockResolvedValueOnce(release('v1.3.0'));
      await updates.check(true);
      expect(getRelease).toHaveBeenCalledTimes(3);
      expect(updates.latest.value).toBe('1.3.0');
      expect(updates.error.value).toBe('');
    } finally {
      online.mockRestore();
      vi.useRealTimers();
    }
  });

  it('returns false and restores enabled state when persisting update preference fails', async () => {
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('Storage full');
    });
    try {
      expect(updates.setEnabled(true)).toBe(false);
      expect(updates.enabled.value).toBe(false);
      expect(updates.error.value).toContain('Could not save');
      expect(getRelease).not.toHaveBeenCalled();
    } finally {
      write.mockRestore();
    }

    getRelease.mockResolvedValueOnce(release('v0.1.0'));
    expect(updates.setEnabled(true)).toBe(true);
    await waitForUpdate(() => expect(updates.checking.value).toBe(false));
    expect(updates.enabled.value).toBe(true);

    const remove = vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('Storage locked');
    });
    try {
      expect(updates.setEnabled(false)).toBe(false);
      expect(updates.enabled.value).toBe(true);
      expect(updates.error.value).toContain('Could not save');
    } finally {
      remove.mockRestore();
    }
  });
});

describe('copies installed from an app store', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock('@capacitor/core');
    vi.resetModules();
  });

  it.each(['a store build', 'any iOS build'])('never contacts GitHub in %s', async (copy) => {
    localStorage.setItem(UPDATE_SETTINGS_KEY, JSON.stringify({ enabled: true, latest: '9.0.0' }));
    vi.resetModules();
    if (copy === 'a store build') vi.stubEnv('VITE_DISTRIBUTION', 'store');
    else vi.doMock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'ios' } }));
    const installed = await import('../../src/composables/useReleaseUpdates');
    const store = installed.useReleaseUpdates();

    await store.check(true);
    await store.check();
    expect(installed.selfDistributed).toBe(false);
    expect(store.showNotice.value).toBe(false);
    expect(getRelease).not.toHaveBeenCalled();
  });
});
