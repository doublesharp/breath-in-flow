import { beforeEach, describe, expect, it, vi } from 'vitest';

const capacitorState = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  getPlatform: vi.fn(() => 'web'),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: capacitorState.isNativePlatform,
    getPlatform: capacitorState.getPlatform,
  },
}));

import {
  getPermissionDeniedMessage,
  requestSensorPermissions,
} from '../../src/services/permissionService';

function mockMediaDevices(getUserMedia: () => Promise<MediaStream>): void {
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia },
    configurable: true,
  });
}

function mockCameraPermissionState(state: PermissionState): void {
  Object.defineProperty(navigator, 'permissions', {
    value: {
      query: vi.fn().mockResolvedValue({ state }),
    },
    configurable: true,
  });
}

describe('permissionService', () => {
  beforeEach(() => {
    capacitorState.isNativePlatform.mockReturnValue(false);
    vi.restoreAllMocks();
    mockCameraPermissionState('prompt');
  });

  it('requests camera permission immediately and releases the preflight stream', async () => {
    const stop = vi.fn();
    let resolveStream!: (stream: MediaStream) => void;
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveStream = resolve;
        })
    );
    mockMediaDevices(getUserMedia);

    const resultPromise = requestSensorPermissions('camera');

    expect(getUserMedia).toHaveBeenCalledWith({ video: true, audio: false });
    resolveStream({ getTracks: () => [{ stop }] } as unknown as MediaStream);

    await expect(resultPromise).resolves.toEqual({ camera: 'granted', motion: 'unknown' });
    expect(stop).toHaveBeenCalledOnce();
  });

  it('releases every track acquired during camera preflight', async () => {
    mockCameraPermissionState('granted');
    const stopVideo = vi.fn();
    const stopAudio = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: stopVideo }, { stop: stopAudio }],
    } as unknown as MediaStream);
    mockMediaDevices(getUserMedia);

    const result = await requestSensorPermissions('camera');

    expect(result).toEqual({ camera: 'granted', motion: 'unknown' });
    expect(stopVideo).toHaveBeenCalledOnce();
    expect(stopAudio).toHaveBeenCalledOnce();
  });

  it('marks camera permission denied when acquisition is rejected by the user', async () => {
    mockCameraPermissionState('denied');
    const error = Object.assign(new Error('camera permission denied'), { name: 'NotAllowedError' });
    const getUserMedia = vi.fn().mockRejectedValue(error);
    mockMediaDevices(getUserMedia);

    const result = await requestSensorPermissions('camera');

    expect(result).toEqual({ camera: 'denied', motion: 'unknown' });
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it('keeps non-permission camera startup errors distinct from denial', async () => {
    const error = Object.assign(new Error('camera busy'), { name: 'NotReadableError' });
    const getUserMedia = vi.fn(() => Promise.reject(error));
    mockMediaDevices(getUserMedia);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await requestSensorPermissions('camera');

    expect(result).toEqual({ camera: 'unknown', motion: 'unknown' });
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
  });

  it('reports camera permission unknown when media capture is unavailable', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: undefined,
      configurable: true,
    });

    await expect(requestSensorPermissions('camera')).resolves.toEqual({
      camera: 'unknown',
      motion: 'unknown',
    });
  });

  it('still grants camera permission when acquired-track teardown throws', async () => {
    const stop = vi.fn(() => {
      throw new Error('track already ended');
    });
    mockMediaDevices(
      vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] } as unknown as MediaStream)
    );

    await expect(requestSensorPermissions('camera')).resolves.toEqual({
      camera: 'granted',
      motion: 'unknown',
    });
    expect(stop).toHaveBeenCalledOnce();
  });

  it('keeps a non-Error camera rejection distinct from denial', async () => {
    mockMediaDevices(vi.fn().mockRejectedValue('camera unavailable'));

    await expect(requestSensorPermissions('camera')).resolves.toEqual({
      camera: 'unknown',
      motion: 'unknown',
    });
  });

  it('grants motion permission on native Capacitor platforms', async () => {
    capacitorState.isNativePlatform.mockReturnValue(true);

    const result = await requestSensorPermissions('accelerometer');

    expect(result).toEqual({ camera: 'unknown', motion: 'granted' });
  });

  it('uses browser DeviceMotion permission requests when available', async () => {
    const originalDeviceMotionEvent = globalThis.DeviceMotionEvent;
    const requestPermission = vi.fn().mockResolvedValue('denied');
    Object.defineProperty(globalThis, 'DeviceMotionEvent', {
      value: { requestPermission },
      configurable: true,
    });

    const result = await requestSensorPermissions('accelerometer');

    expect(result).toEqual({ camera: 'unknown', motion: 'denied' });
    expect(requestPermission).toHaveBeenCalledOnce();

    Object.defineProperty(globalThis, 'DeviceMotionEvent', {
      value: originalDeviceMotionEvent,
      configurable: true,
    });
  });

  it('marks a rejected browser motion permission request denied', async () => {
    const originalDeviceMotionEvent = globalThis.DeviceMotionEvent;
    Object.defineProperty(globalThis, 'DeviceMotionEvent', {
      value: { requestPermission: vi.fn().mockRejectedValue(new Error('request failed')) },
      configurable: true,
    });

    await expect(requestSensorPermissions('accelerometer')).resolves.toEqual({
      camera: 'unknown',
      motion: 'denied',
    });

    Object.defineProperty(globalThis, 'DeviceMotionEvent', {
      value: originalDeviceMotionEvent,
      configurable: true,
    });
  });

  it('uses browser motion events that do not require an explicit request', async () => {
    const originalDeviceMotionEvent = globalThis.DeviceMotionEvent;
    Object.defineProperty(globalThis, 'DeviceMotionEvent', {
      value: class DeviceMotionEvent {},
      configurable: true,
    });

    await expect(requestSensorPermissions('accelerometer')).resolves.toEqual({
      camera: 'unknown',
      motion: 'granted',
    });

    Object.defineProperty(globalThis, 'DeviceMotionEvent', {
      value: originalDeviceMotionEvent,
      configurable: true,
    });
  });

  it('requests dual-mode motion permission before the first await can lose user activation', async () => {
    const originalDeviceMotionEvent = globalThis.DeviceMotionEvent;
    const requestPermission = vi.fn().mockResolvedValue('granted');
    Object.defineProperty(globalThis, 'DeviceMotionEvent', {
      value: { requestPermission },
      configurable: true,
    });
    const stop = vi.fn();
    let resolveCameraStream!: (stream: MediaStream) => void;
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveCameraStream = resolve;
        })
    );
    mockMediaDevices(getUserMedia);

    const resultPromise = requestSensorPermissions('dual');

    expect(requestPermission).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledOnce();
    resolveCameraStream({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await expect(resultPromise).resolves.toEqual({ camera: 'granted', motion: 'granted' });
    expect(stop).toHaveBeenCalledOnce();

    Object.defineProperty(globalThis, 'DeviceMotionEvent', {
      value: originalDeviceMotionEvent,
      configurable: true,
    });
  });

  it('returns no denied message when all requested permissions are available', () => {
    expect(getPermissionDeniedMessage({ camera: 'granted', motion: 'granted' })).toBeNull();
  });

  it.each([
    [
      'the iPhone camera switch',
      'ios',
      { camera: 'denied', motion: 'granted' },
      'Camera access is off. In the Settings app, find Breath in Flow and turn on Camera.',
    ],
    [
      'the iPhone motion prompt, which has no switch in Settings',
      'ios',
      { camera: 'granted', motion: 'denied' },
      'Motion access is off. Close and reopen the app, then allow motion when asked.',
    ],
    [
      'the Android app permissions',
      'android',
      { camera: 'denied', motion: 'unknown' },
      'Camera access is off. In the Settings app, open Apps, Breath in Flow, then Permissions.',
    ],
    [
      'the browser prompt',
      'web',
      { camera: 'denied', motion: 'denied' },
      'Camera and motion access are off. Reload the page and allow access when asked, or check the permissions for this site in your browser.',
    ],
  ] as const)('points to %s', (_name, platform, permissions, message) => {
    capacitorState.getPlatform.mockReturnValue(platform);
    expect(getPermissionDeniedMessage(permissions)).toBe(message);
  });

  it('points desktop app users to the privacy settings of their computer', () => {
    capacitorState.getPlatform.mockReturnValue('web');
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/144.0 Electron/45.2.1' });
    expect(getPermissionDeniedMessage({ camera: 'denied', motion: 'unknown' })).toBe(
      "Camera access is off. Allow it for Breath in Flow in your computer's privacy settings, then try again."
    );
    vi.unstubAllGlobals();
  });
});
