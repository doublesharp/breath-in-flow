import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setScreenAwake } from '@/services/screenWake';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

function lock() {
  return { released: false, release: vi.fn().mockResolvedValue(undefined) };
}

describe('browser screen wake lock', () => {
  const request = vi.fn();
  let visibility: DocumentVisibilityState;

  function changeVisibility(state: DocumentVisibilityState) {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  }

  beforeEach(() => {
    request.mockReset();
    vi.stubGlobal('navigator', { wakeLock: { request } });
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  });

  afterEach(async () => {
    await setScreenAwake(false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('releases a late visibility reacquisition after a stop and ignores later visibility events', async () => {
    const first = lock();
    const late = lock();
    let resolveRequest!: (value: ReturnType<typeof lock>) => void;
    request.mockResolvedValueOnce(first).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRequest = resolve;
      })
    );
    await setScreenAwake(true);
    expect(request).toHaveBeenCalledExactlyOnceWith('screen');
    first.released = true;
    changeVisibility('hidden');
    await flushPromises();
    changeVisibility('visible');
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(2);

    document.dispatchEvent(new Event('fullscreenchange'));
    const stopping = setScreenAwake(false);
    const stoppedAgain = setScreenAwake(false);
    resolveRequest(late);
    await Promise.all([stopping, stoppedAgain]);
    expect(late.release).toHaveBeenCalledOnce();
    changeVisibility('visible');
    document.dispatchEvent(new Event('fullscreenchange'));
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('waits for release before restarting, with at most one lock during repeated notifications', async () => {
    const first = lock();
    const next = lock();
    let release!: () => void;
    first.release.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    request.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    await setScreenAwake(true);
    changeVisibility('hidden');
    await flushPromises();
    expect(first.release).toHaveBeenCalledOnce();
    changeVisibility('visible');
    document.dispatchEvent(new Event('fullscreenchange'));
    await flushPromises();
    expect(request).toHaveBeenCalledOnce();
    release();
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(2);
    expect(next.release).not.toHaveBeenCalled();
    await setScreenAwake(false);
    expect(next.release).toHaveBeenCalledOnce();
  });

  it('starts hidden, tolerates a refusal, and retries when the document returns', async () => {
    const active = lock();
    request.mockRejectedValueOnce(new Error('Power saving')).mockResolvedValueOnce(active);
    changeVisibility('hidden');
    await setScreenAwake(true);
    expect(request).not.toHaveBeenCalled();
    changeVisibility('visible');
    await flushPromises();
    expect(request).toHaveBeenCalledOnce();
    changeVisibility('hidden');
    changeVisibility('visible');
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(2);
    await setScreenAwake(false);
    expect(active.release).toHaveBeenCalledOnce();
  });
});
