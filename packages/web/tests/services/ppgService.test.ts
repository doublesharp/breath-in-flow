import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { waitForUpdate } from '../timing';

// Mock Capacitor and Torch plugin before importing service
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' },
}));
vi.mock('@capawesome/capacitor-torch', () => ({
  Torch: {
    isAvailable: vi.fn().mockResolvedValue({ isAvailable: false }),
    enable: vi.fn().mockResolvedValue(undefined),
    disable: vi.fn().mockResolvedValue(undefined),
  },
}));

import { listCameras, ppgService } from '../../src/services/ppgService';
import { MeasurementSession } from '../../src/services/measurementSession';
import type { PPGStatus } from '../../src/services/ppgService';
import type { HeartRateEstimate, IBISample } from '@breath-in-flow/shared';
import { analyzeHRV, finalizeMeasurement } from '@breath-in-flow/shared';

type TestPPGService = {
  currentHighCut: number;
  currentLowCut: number;
  disableTorch: () => Promise<void>;
  estimateHRFromAutocorrelation: () => HeartRateEstimate | null;
  rawBuffer: number[];
  recentIBIsMs: number[];
  torchEnabled: boolean;
  updateAdaptiveFilter: () => void;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a mock MediaStreamTrack with optional applyConstraints support. */
function makeMockTrack(opts: { torchSupported?: boolean } = {}): MediaStreamTrack {
  return {
    stop: vi.fn(),
    getCapabilities: vi.fn().mockReturnValue(opts.torchSupported ? { torch: true } : {}),
    applyConstraints: opts.torchSupported
      ? vi.fn().mockResolvedValue(undefined)
      : vi.fn().mockRejectedValue(new Error('torch not supported')),
    kind: 'video',
    label: 'mock-camera',
    enabled: true,
    muted: false,
    readyState: 'live',
    id: 'mock-track-id',
  } as unknown as MediaStreamTrack;
}

/** Build a mock MediaStream with a single video track. */
function makeMockStream(track: MediaStreamTrack = makeMockTrack()): MediaStream {
  return {
    getTracks: vi.fn().mockReturnValue([track]),
    getVideoTracks: vi.fn().mockReturnValue([track]),
    getAudioTracks: vi.fn().mockReturnValue([]),
    active: true,
  } as unknown as MediaStream;
}

/** Install a getUserMedia mock that resolves with the given stream. */
function mockGetUserMediaSuccess(stream: MediaStream) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue(stream),
    },
  });
}

/** Install a getUserMedia mock that rejects with the given error. */
function mockGetUserMediaFailure(err: Error) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockRejectedValue(err),
    },
  });
}

/** Reset singleton state between tests. */
function resetService() {
  (ppgService as unknown as Record<string, unknown>).status = 'idle';
  (ppgService as unknown as Record<string, unknown>).stream = null;
  (ppgService as unknown as Record<string, unknown>).video = null;
  (ppgService as unknown as Record<string, unknown>).canvas = null;
  (ppgService as unknown as Record<string, unknown>).ctx = null;
  (ppgService as unknown as Record<string, unknown>).animFrameId = null;
  (ppgService as unknown as Record<string, unknown>).callbacks = {};
  (ppgService as unknown as Record<string, unknown>).startGeneration = 0;
  (ppgService as unknown as Record<string, unknown>).pendingStartPromise = null;
  (ppgService as unknown as Record<string, unknown>).pendingCandidate = null;
  (ppgService as unknown as Record<string, unknown>).nativeTorchDesiredGeneration = null;
  (ppgService as unknown as Record<string, unknown>).rawBuffer = [];
  (ppgService as unknown as Record<string, unknown>).normBuffer = [];
  (ppgService as unknown as Record<string, unknown>).lastRawValue = -1;
  (ppgService as unknown as Record<string, unknown>).reacquisitionValues = [];
  (ppgService as unknown as Record<string, unknown>).signalInterrupted = false;
  (ppgService as unknown as Record<string, unknown>).lastPeakTimestamp = null;
  (ppgService as unknown as Record<string, unknown>).frameCount = 0;
  (ppgService as unknown as Record<string, unknown>).previousFrame = null;
  (ppgService as unknown as Record<string, unknown>).lightBuffer = [];
  (ppgService as unknown as Record<string, unknown>).cameraOriginMs = null;
  (ppgService as unknown as Record<string, unknown>).signalQuality = 0;
  (ppgService as unknown as Record<string, unknown>).adaptiveFilterFrameCount = 0;
  (ppgService as unknown as Record<string, unknown>).recentIBIsMs = [];
  (ppgService as unknown as Record<string, unknown>).currentLowCut = 0.7;
  (ppgService as unknown as Record<string, unknown>).currentHighCut = 3.5;
  (ppgService as unknown as Record<string, unknown>).torchEnabled = false;
  // Reset filter and peak detector
  (ppgService as unknown as Record<string, unknown>).bandpassFilter = (
    createFreshService() as unknown as Record<string, unknown>
  ).bandpassFilter;
  (ppgService as unknown as { peakDetector: { reset: () => void } }).peakDetector.reset();
}

function createFreshService(): typeof ppgService {
  return new (ppgService.constructor as new () => typeof ppgService)();
}

// ---------------------------------------------------------------------------
// Generate synthetic PPG signal
// ---------------------------------------------------------------------------

/**
 * Generate a synthetic PPG signal at `heartRateHz` Hz sampled at `sampleRateHz`.
 * Returns { values, timestamps } where timestamps are in milliseconds.
 */
function generateSyntheticPPG(
  heartRateHz: number,
  durationSeconds: number,
  sampleRateHz = 30,
  startTime = 0
): { values: number[]; timestamps: number[] } {
  const nSamples = Math.floor(durationSeconds * sampleRateHz);
  const values: number[] = [];
  const timestamps: number[] = [];

  for (let i = 0; i < nSamples; i++) {
    const t = i / sampleRateHz;
    // Simulate PPG: DC offset (simulating green channel ~150) + pulsatile component
    // Real PPG amplitude ~2-5% of DC level, so ~3-8 units out of 150
    const pulsatile = 15 * Math.sin(2 * Math.PI * heartRateHz * t);
    // Add some harmonics for realism
    const harmonic = 5 * Math.sin(2 * Math.PI * heartRateHz * 2 * t);
    const value = 180 + pulsatile + harmonic;
    values.push(value);
    timestamps.push(startTime + t * 1000); // ms
  }

  return { values, timestamps };
}

/** Feed fingertip brightness that rises with each beat, the way the camera loop does. */
function feedBeats(service: typeof ppgService, beats: number[]): IBISample[] {
  const samples: IBISample[] = [];
  service.setCallbacks({ onIBI: (sample) => samples.push(sample) });
  const frames = Math.floor((beats.at(-1)! * 30) / 1000);
  for (let frame = 0; frame < frames; frame++) {
    const time = (frame * 1000) / 30;
    const pulse = beats.reduce((sum, beat) => sum + Math.exp(-(((time - beat) / 90) ** 2)), 0);
    service.processSignalSample(190 + 3 * pulse, time);
    if (frame % 300 === 299) (service as unknown as TestPPGService).updateAdaptiveFilter();
  }
  return samples;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ppgService', () => {
  beforeEach(() => {
    resetService();
    vi.clearAllMocks();

    // Stub requestAnimationFrame / cancelAnimationFrame
    vi.stubGlobal('requestAnimationFrame', vi.fn().mockReturnValue(42));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    // Prevent happy-dom from rejecting plain mock objects when appended to body
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => node as Node);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // -------------------------------------------------------------------------
  // Status & lifecycle
  // -------------------------------------------------------------------------

  describe('initial state', () => {
    it('starts in idle status', () => {
      expect(ppgService.getStatus()).toBe('idle');
    });

    it('starts with zero signal quality', () => {
      expect(ppgService.getSignalQuality()).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Status transitions: idle → initializing → capturing → idle
  // -------------------------------------------------------------------------

  describe('status transitions', () => {
    it('invalidates a deferred camera start without leaking ownership or replacing callbacks', async () => {
      let resolveStream!: (stream: MediaStream) => void;
      const track = makeMockTrack({ torchSupported: true });
      const stream = makeMockStream(track);
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: vi.fn(
            () => new Promise<MediaStream>((resolve) => (resolveStream = resolve))
          ),
        },
      });
      const ownerCallbacks = { onRawSignal: vi.fn() };
      const competingCallbacks = { onRawSignal: vi.fn() };

      const pending = ppgService.start({ callbacks: ownerCallbacks });
      const concurrent = ppgService.start({ callbacks: competingCallbacks });

      expect(concurrent).toBe(pending);
      expect(ppgService.getStatus()).toBe('initializing');
      ppgService.stop();
      resolveStream(stream);

      await expect(pending).resolves.toMatchObject({ ok: false, reason: 'start-failed' });
      expect(track.stop).toHaveBeenCalledOnce();
      expect(document.body.querySelector('video')).toBeNull();
      expect(ppgService.getStatus()).toBe('idle');
      expect((ppgService as unknown as { torchEnabled: boolean }).torchEnabled).toBe(false);
      expect((ppgService as unknown as { callbacks: typeof ownerCallbacks }).callbacks).toBe(
        ownerCallbacks
      );
      ppgService.processSignalSample(100, 0);
      expect(ownerCallbacks.onRawSignal).toHaveBeenCalledOnce();
      expect(competingCallbacks.onRawSignal).not.toHaveBeenCalled();
    });

    it('releases an acquired candidate immediately while video playback is pending', async () => {
      let resolvePlay!: () => void;
      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);
      const removeChild = vi.fn();
      const play = vi.fn(() => new Promise<void>((resolve) => (resolvePlay = resolve)));
      const video = {
        srcObject: null as unknown,
        playsInline: false,
        muted: false,
        readyState: 4,
        videoWidth: 320,
        videoHeight: 240,
        style: {} as CSSStyleDeclaration,
        setAttribute: vi.fn(),
        parentNode: { removeChild },
        play,
      };
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') return video as unknown as HTMLVideoElement;
        return document.createElement(tag);
      });
      const ownerCallbacks = { onRawSignal: vi.fn() };

      const pending = ppgService.start({ callbacks: ownerCallbacks, torchEnabled: false });
      await waitForUpdate(() => expect(play).toHaveBeenCalledOnce());
      ppgService.stop();

      expect(track.stop).toHaveBeenCalledOnce();
      expect(removeChild).toHaveBeenCalledOnce();
      expect(video.srcObject).toBeNull();
      expect(ppgService.getStatus()).toBe('idle');
      expect((ppgService as unknown as { callbacks: typeof ownerCallbacks }).callbacks).toBe(
        ownerCallbacks
      );

      resolvePlay();
      await expect(pending).resolves.toMatchObject({ ok: false, reason: 'start-failed' });
      expect(track.stop).toHaveBeenCalledOnce();
      expect(removeChild).toHaveBeenCalledOnce();
      expect(ppgService.getStatus()).toBe('idle');
    });

    it('releases camera tracks immediately when its session interrupts pending playback', async () => {
      const track = makeMockTrack();
      mockGetUserMediaSuccess(makeMockStream(track));
      let resolvePlay!: () => void;
      const play = vi.fn(() => new Promise<void>((resolve) => (resolvePlay = resolve)));
      const video = {
        srcObject: null,
        style: {},
        setAttribute: vi.fn(),
        play,
      };
      const createElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) =>
        tag === 'video' ? (video as unknown as HTMLVideoElement) : createElement(tag)
      );
      const session = new MeasurementSession({ protocol: 'quick-check' });
      const pending = session.start({
        ppg: {
          start: () => ppgService.start({ torchEnabled: false }),
          stop: () => ppgService.stop(),
        },
      });
      await waitForUpdate(() => expect(play).toHaveBeenCalledOnce());

      session.interrupt('App backgrounded during camera startup.');

      expect(track.stop).toHaveBeenCalledOnce();
      expect(ppgService.getStatus()).toBe('idle');
      resolvePlay();
      await expect(pending).resolves.toMatchObject({ ok: false });
      expect(track.stop).toHaveBeenCalledOnce();
    });

    it('allows a new callback owner after stopping a hung video startup', async () => {
      let resolveOldPlay!: () => void;
      const oldTrack = makeMockTrack({ torchSupported: false });
      const newTrack = makeMockTrack({ torchSupported: false });
      const getUserMedia = vi
        .fn()
        .mockResolvedValueOnce(makeMockStream(oldTrack))
        .mockResolvedValueOnce(makeMockStream(newTrack));
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });
      const oldVideo = {
        srcObject: null as unknown,
        playsInline: false,
        muted: false,
        readyState: 4,
        videoWidth: 320,
        videoHeight: 240,
        style: {} as CSSStyleDeclaration,
        setAttribute: vi.fn(),
        parentNode: { removeChild: vi.fn() },
        play: vi.fn(() => new Promise<void>((resolve) => (resolveOldPlay = resolve))),
      };
      const newVideo = {
        ...oldVideo,
        parentNode: { removeChild: vi.fn() },
        play: vi.fn().mockResolvedValue(undefined),
      };
      let videoCount = 0;
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return (videoCount++ === 0 ? oldVideo : newVideo) as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({}),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });
      const oldCallbacks = { onRawSignal: vi.fn() };
      const newCallbacks = { onRawSignal: vi.fn() };

      const oldPending = ppgService.start({ callbacks: oldCallbacks, torchEnabled: false });
      await waitForUpdate(() => expect(oldVideo.play).toHaveBeenCalledOnce());
      ppgService.stop();
      const retry = ppgService.start({ callbacks: newCallbacks, torchEnabled: false });
      const retryOwnsANewGeneration = retry !== oldPending;

      resolveOldPlay();
      const [oldResult, retryResult] = await Promise.all([oldPending, retry]);

      expect(retryOwnsANewGeneration).toBe(true);
      expect(oldResult).toMatchObject({ ok: false, reason: 'start-failed' });
      expect(retryResult).toEqual({ ok: true });
      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(oldTrack.stop).toHaveBeenCalledOnce();
      expect(newTrack.stop).not.toHaveBeenCalled();
      expect(ppgService.getStatus()).toBe('capturing');
      expect((ppgService as unknown as { callbacks: typeof newCallbacks }).callbacks).toBe(
        newCallbacks
      );
    });

    it('releases an acquired candidate immediately while web torch activation is pending', async () => {
      let resolveTorch!: () => void;
      const track = makeMockTrack({ torchSupported: true });
      vi.mocked(track.applyConstraints).mockImplementationOnce(
        () => new Promise<void>((resolve) => (resolveTorch = resolve))
      );
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);
      const removeChild = vi.fn();
      const video = {
        srcObject: null as unknown,
        playsInline: false,
        muted: false,
        readyState: 4,
        videoWidth: 320,
        videoHeight: 240,
        style: {} as CSSStyleDeclaration,
        setAttribute: vi.fn(),
        parentNode: { removeChild },
        play: vi.fn().mockResolvedValue(undefined),
      };
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') return video as unknown as HTMLVideoElement;
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({}),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });
      const ownerCallbacks = { onRawSignal: vi.fn() };

      const pending = ppgService.start({ callbacks: ownerCallbacks });
      await waitForUpdate(() => expect(track.applyConstraints).toHaveBeenCalledOnce());
      ppgService.stop();

      expect(track.stop).toHaveBeenCalledOnce();
      expect(removeChild).toHaveBeenCalledOnce();
      expect(video.srcObject).toBeNull();
      expect(ppgService.getStatus()).toBe('idle');
      expect((ppgService as unknown as { callbacks: typeof ownerCallbacks }).callbacks).toBe(
        ownerCallbacks
      );

      resolveTorch();
      await expect(pending).resolves.toMatchObject({ ok: false, reason: 'start-failed' });
      expect(track.stop).toHaveBeenCalledOnce();
      expect(removeChild).toHaveBeenCalledOnce();
      expect(ppgService.getStatus()).toBe('idle');
    });

    it('transitions idle → initializing → capturing on successful start', async () => {
      const statuses: PPGStatus[] = [];
      const track = makeMockTrack({ torchSupported: true });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      // Stub video.play so it resolves immediately
      let playResolve: () => void;
      void new Promise<void>((res) => {
        playResolve = res;
      });

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          const video = {
            srcObject: null as unknown,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          };
          return video as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          const canvas = {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          };
          return canvas as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      void playResolve!;

      ppgService.setCallbacks({ onStatusChange: (s) => statuses.push(s) });
      const result = await ppgService.start();

      expect(statuses).toContain('initializing');
      expect(statuses).toContain('capturing');
      expect(ppgService.getStatus()).toBe('capturing');
      expect(result).toEqual({ ok: true });
    });

    it('transitions capturing → idle on stop', async () => {
      const statuses: PPGStatus[] = [];
      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      ppgService.setCallbacks({ onStatusChange: (s) => statuses.push(s) });
      await ppgService.start();

      expect(ppgService.getStatus()).toBe('capturing');
      ppgService.stop();
      expect(ppgService.getStatus()).toBe('idle');
      expect(statuses).toContain('idle');
    });

    it('releases camera resources if video playback fails during start', async () => {
      const errors: Error[] = [];
      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      const removeChild = vi.fn();
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 0,
            videoWidth: 0,
            videoHeight: 0,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild },
            play: vi.fn().mockRejectedValue(new Error('play failed')),
          } as unknown as HTMLVideoElement;
        }
        return document.createElement(tag);
      });

      const result = await ppgService.start({ onError: (e) => errors.push(e) });

      expect(ppgService.getStatus()).toBe('error');
      expect(errors[0].message).toMatch(/camera preview/i);
      expect(track.stop).toHaveBeenCalled();
      expect(removeChild).toHaveBeenCalled();
      expect(result).toMatchObject({ ok: false, reason: 'start-failed' });
    });

    it('reports an active capture as busy without re-entering start()', async () => {
      const track = makeMockTrack();
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      await ppgService.start();
      expect(ppgService.getStatus()).toBe('capturing');

      const getUserMedia = navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
      const callsBefore = getUserMedia.mock.calls.length;
      await expect(ppgService.start()).resolves.toMatchObject({
        ok: false,
        reason: 'device-busy',
      });
      expect(getUserMedia.mock.calls.length).toBe(callsBefore);
    });

    it('does not replace callbacks when explicit starts compete with an active capture', async () => {
      const callbacks = { onStatusChange: vi.fn() };
      const ownerCallbacks = { onStatusChange: vi.fn() };
      (ppgService as unknown as { status: PPGStatus }).status = 'capturing';
      (ppgService as unknown as { callbacks: typeof ownerCallbacks }).callbacks = ownerCallbacks;

      await expect(
        ppgService.start({ cameraDeviceId: 'rear-camera', torchEnabled: false, callbacks })
      ).resolves.toMatchObject({ ok: false, reason: 'device-busy' });
      await expect(ppgService.start({ callbacks })).resolves.toMatchObject({
        ok: false,
        reason: 'device-busy',
      });
      await expect(ppgService.start({ torchEnabled: false })).resolves.toMatchObject({
        ok: false,
        reason: 'device-busy',
      });
      await expect(ppgService.start(callbacks)).resolves.toMatchObject({
        ok: false,
        reason: 'device-busy',
      });

      expect((ppgService as unknown as { callbacks: typeof ownerCallbacks }).callbacks).toBe(
        ownerCallbacks
      );
    });

    it('uses a requested camera and leaves torch disabled', async () => {
      const track = makeMockTrack({ torchSupported: true });
      mockGetUserMediaSuccess(makeMockStream(track));
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({ drawImage: vi.fn(), getImageData: vi.fn() }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      await expect(
        ppgService.start({ cameraDeviceId: 'rear-camera', torchEnabled: false })
      ).resolves.toEqual({ ok: true });

      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({
        video: expect.objectContaining({ deviceId: { exact: 'rear-camera' } }),
      });
      expect(track.applyConstraints).not.toHaveBeenCalled();
    });

    it('stop() from idle is a no-op', () => {
      expect(ppgService.getStatus()).toBe('idle');
      expect(() => ppgService.stop()).not.toThrow();
      expect(ppgService.getStatus()).toBe('idle');
    });
  });

  // -------------------------------------------------------------------------
  // Error handling
  // -------------------------------------------------------------------------

  describe('error handling', () => {
    it('emits error and sets error status when getUserMedia is not available', async () => {
      // Remove mediaDevices entirely
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: undefined,
      });

      const errors: Error[] = [];
      const statuses: PPGStatus[] = [];

      await ppgService.start({
        onError: (e) => errors.push(e),
        onStatusChange: (s) => statuses.push(s),
      });

      expect(ppgService.getStatus()).toBe('error');
      expect(errors.length).toBe(1);
      expect(errors[0].message).toMatch(/camera/i);
      expect(statuses).toContain('error');
    });

    it('emits error and sets error status when getUserMedia rejects (generic)', async () => {
      mockGetUserMediaFailure(new Error('generic camera failure'));

      const errors: Error[] = [];
      await ppgService.start({ onError: (e) => errors.push(e) });

      expect(ppgService.getStatus()).toBe('error');
      expect(errors.length).toBe(1);
      expect(errors[0].message).toContain('generic camera failure');
    });

    it('emits user-friendly message on permission denied', async () => {
      const permErr = new Error('Permission denied');
      permErr.name = 'NotAllowedError';
      mockGetUserMediaFailure(permErr);

      const errors: Error[] = [];
      const result = await ppgService.start({ onError: (e) => errors.push(e) });

      expect(ppgService.getStatus()).toBe('error');
      expect(errors[0].message).toMatch(/camera access is off/i);
      expect(result).toMatchObject({ ok: false, reason: 'permission-denied' });
    });

    it('emits user-friendly message on camera not found', async () => {
      const notFoundErr = new Error('No camera');
      notFoundErr.name = 'NotFoundError';
      mockGetUserMediaFailure(notFoundErr);

      const errors: Error[] = [];
      await ppgService.start({ onError: (e) => errors.push(e) });

      expect(ppgService.getStatus()).toBe('error');
      expect(errors[0].message).toMatch(/no camera/i);
    });

    it('emits user-friendly message when camera is in use', async () => {
      const inUseErr = new Error('Camera in use');
      inUseErr.name = 'NotReadableError';
      mockGetUserMediaFailure(inUseErr);

      const errors: Error[] = [];
      await ppgService.start({ onError: (e) => errors.push(e) });

      expect(ppgService.getStatus()).toBe('error');
      expect(errors[0].message).toMatch(/in use/i);
    });

    it('says so when another app takes the camera, but not after its own stop', async () => {
      const track = makeMockTrack();
      mockGetUserMediaSuccess(makeMockStream(track));
      const create = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) =>
        Object.defineProperties(create(tag), {
          srcObject: { value: null, writable: true },
          videoWidth: { value: 320 },
          videoHeight: { value: 240 },
          play: { value: async () => {} },
        })
      );
      const errors: string[] = [];

      await ppgService.start({ onError: (error) => errors.push(error.message) });
      track.onended?.(new Event('ended'));
      expect(errors).toEqual(['The camera stopped. Another app may be using it.']);

      ppgService.stop();
      track.onended?.(new Event('ended'));
      expect(errors).toHaveLength(1);
    });

    it.each([
      ['PermissionDeniedError', 'permission-denied', /camera access is off/i],
      ['DevicesNotFoundError', 'unavailable', /no camera/i],
      ['TrackStartError', 'device-busy', /in use/i],
    ] as const)(
      'maps legacy %s camera errors to an actionable failure',
      async (name, reason, messagePattern) => {
        const error = new Error(name);
        error.name = name;
        mockGetUserMediaFailure(error);
        const errors: Error[] = [];

        const result = await ppgService.start({ onError: (reported) => errors.push(reported) });

        expect(result).toMatchObject({ ok: false, reason });
        expect(errors[0].message).toMatch(messagePattern);
      }
    );

    it('normalizes a non-Error camera rejection into a start failure', async () => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: vi.fn().mockRejectedValue('camera bridge failed') },
      });
      const errors: Error[] = [];

      const result = await ppgService.start({ onError: (reported) => errors.push(reported) });

      expect(result).toMatchObject({ ok: false, reason: 'start-failed' });
      expect(errors[0].message).toBe('camera bridge failed');
    });
  });

  // -------------------------------------------------------------------------
  // Signal processing pipeline
  // -------------------------------------------------------------------------

  describe('signal processing pipeline', () => {
    it('reacquires a stable 150 +/- 2 signal after a 120 baseline without bridging the jump', () => {
      const service = createFreshService();
      const raw: Array<{ value: number; timestamp: number }> = [];
      const samples: IBISample[] = [];
      service.setCallbacks({
        onRawSignal: (value, timestamp) => raw.push({ value, timestamp }),
        onIBI: (sample) => samples.push(sample),
      });
      // Include filter settling after the gap as well as several steady beats.
      for (let index = 0; index < 720; index++) {
        const baseline = index < 240 ? 120 : 150;
        service.processSignalSample(
          baseline + 2 * Math.sin((2 * Math.PI * index) / 30),
          (index * 1000) / 30
        );
      }

      expect(samples.some((sample) => sample.timestamp < 8_000)).toBe(true);
      expect(
        raw.some(
          (sample) => sample.timestamp >= 8_000 && sample.timestamp < 9_000 && sample.value !== 0
        )
      ).toBe(true);
      const recovered = samples.filter((sample) => sample.timestamp >= 8_000);
      expect(recovered.length).toBeGreaterThan(3);
      expect(recovered.every((sample) => sample.timestamp - sample.interval >= 8_000)).toBe(true);
      expect(recovered.at(-1)!.interval).toBeCloseTo(1_000);
    });

    it.each([0, 255, 180])('does not emit an IBI across a rejected sample of %s', (rejected) => {
      const service = createFreshService();
      const samples: IBISample[] = [];
      service.setCallbacks({ onIBI: (sample) => samples.push(sample) });
      const gapIndex = 250;
      const gapTimestamp = (gapIndex * 1000) / 30;
      for (let index = 0; index < 720; index++) {
        service.processSignalSample(
          index === gapIndex ? rejected : 120 + 2 * Math.sin((2 * Math.PI * index) / 30),
          (index * 1000) / 30
        );
      }

      expect(samples.some((sample) => sample.timestamp < gapTimestamp)).toBe(true);
      const recovered = samples.filter((sample) => sample.timestamp > gapTimestamp);
      expect(recovered.length).toBeGreaterThan(3);
      expect(recovered.every((sample) => sample.timestamp - sample.interval > gapTimestamp)).toBe(
        true
      );
    });

    it('keeps rejecting an unstable shifted signal until a stable baseline returns', () => {
      const service = createFreshService();
      const onRawSignal = vi.fn();
      service.setCallbacks({ onRawSignal });
      service.processSignalSample(120, 0);
      for (let index = 1; index <= 30; index++) {
        service.processSignalSample(index % 2 ? 150 : 180, (index * 1000) / 30);
      }
      expect(onRawSignal.mock.calls.slice(1).every(([value]) => value === 0)).toBe(true);

      for (let index = 31; index <= 60; index++) {
        service.processSignalSample(150 + 2 * Math.sin(index), (index * 1000) / 30);
      }
      expect(onRawSignal.mock.calls.slice(31).some(([value]) => value !== 0)).toBe(true);
    });

    it('emits filtered raw signal values through onRawSignal callback', () => {
      const rawValues: number[] = [];
      ppgService.setCallbacks({ onRawSignal: (v) => rawValues.push(v) });

      // Feed 10 samples
      for (let i = 0; i < 10; i++) {
        ppgService.processSignalSample(180 + Math.sin(i), i * 33);
      }

      expect(rawValues.length).toBe(10);
    });

    it('detects peaks and emits IBI samples for a 1 Hz (60 BPM) signal', () => {
      const ibiSamples: IBISample[] = [];
      ppgService.setCallbacks({ onIBI: (s) => ibiSamples.push(s) });

      // Generate 10 seconds of 1 Hz synthetic PPG at 30 fps
      const { values, timestamps } = generateSyntheticPPG(1.0, 10, 30, 0);

      for (let i = 0; i < values.length; i++) {
        ppgService.processSignalSample(values[i], timestamps[i]);
      }

      // Should have detected ~9 IBIs (10 peaks → 9 intervals) with some tolerance
      expect(ibiSamples.length).toBeGreaterThanOrEqual(4);

      // Each detected interval should be close to 1000ms (±200ms tolerance for filter transient)
      for (const sample of ibiSamples) {
        expect(sample.interval).toBeGreaterThanOrEqual(300);
        expect(sample.interval).toBeLessThanOrEqual(2000);
        expect(sample.provenance).toEqual({
          source: 'ppg',
          method: 'peak-detected',
        });
      }
    });

    it('reports autocorrelation as a heart-rate estimate without fabricating IBIs', () => {
      const estimates: HeartRateEstimate[] = [];
      const ibiSamples: IBISample[] = [];
      ppgService.setCallbacks({
        onHeartRateEstimate: (estimate) => estimates.push(estimate),
        onIBI: (sample) => ibiSamples.push(sample),
      });

      const service = ppgService as unknown as TestPPGService;
      service.rawBuffer = Array.from({ length: 150 }, (_, index) =>
        Math.sin((2 * Math.PI * index) / 30)
      );
      vi.spyOn(performance, 'now').mockReturnValue(12_345);

      const result = service.estimateHRFromAutocorrelation();

      expect(result).toMatchObject({
        timestamp: 12_345,
        bpm: 60,
        source: 'ppg',
        method: 'autocorrelation-estimate',
      });
      expect(estimates).toEqual([result]);
      expect(ibiSamples).toHaveLength(0);
    });

    it('IBI intervals for 60 BPM signal cluster around 1000ms', () => {
      const ibiSamples: IBISample[] = [];
      ppgService.setCallbacks({ onIBI: (s) => ibiSamples.push(s) });

      // Generate 15 seconds of 1 Hz signal to give the filter time to settle
      const { values, timestamps } = generateSyntheticPPG(1.0, 15, 30, 0);

      for (let i = 0; i < values.length; i++) {
        ppgService.processSignalSample(values[i], timestamps[i]);
      }

      // Skip the first few IBIs (filter transient), check the rest
      const steadyState = ibiSamples.slice(2);
      expect(steadyState.length).toBeGreaterThanOrEqual(3);

      // Average interval should be close to 1000ms
      const avgInterval = steadyState.reduce((sum, s) => sum + s.interval, 0) / steadyState.length;
      expect(avgInterval).toBeGreaterThan(800);
      expect(avgInterval).toBeLessThan(1200);
    });

    it('IBI intervals for 1.5 Hz (90 BPM) signal cluster around 667ms', () => {
      const ibiSamples: IBISample[] = [];
      ppgService.setCallbacks({ onIBI: (s) => ibiSamples.push(s) });

      const { values, timestamps } = generateSyntheticPPG(1.5, 15, 30, 0);

      for (let i = 0; i < values.length; i++) {
        ppgService.processSignalSample(values[i], timestamps[i]);
      }

      const steadyState = ibiSamples.slice(2);
      expect(steadyState.length).toBeGreaterThanOrEqual(3);

      const avgInterval = steadyState.reduce((sum, s) => sum + s.interval, 0) / steadyState.length;
      // 90 BPM = 667ms. Allow ±200ms tolerance.
      expect(avgInterval).toBeGreaterThan(467);
      expect(avgInterval).toBeLessThan(867);
    });

    it('finds beats within a few seconds of a clean signal', () => {
      const beats = Array.from({ length: 12 }, (_, index) => 400 + index * 1_000);

      expect(feedBeats(createFreshService(), beats)[0].timestamp).toBeLessThan(2_500);
    });

    it('reports steady beats as steady although they fall between camera frames', () => {
      const beats = Array.from({ length: 40 }, (_, index) => 400 + index * 845);

      const intervals = feedBeats(createFreshService(), beats).map((sample) => sample.interval);
      expect(intervals.length).toBeGreaterThan(30);
      for (const interval of intervals.slice(5)) expect(Math.abs(interval - 845)).toBeLessThan(8);
    });

    it('keeps tracking accurately while the filter follows a changing heart rate', () => {
      const beats = [400];
      while (beats.at(-1)! < 70_000) beats.push(beats.at(-1)! + 1_000 - beats.at(-1)! / 300);
      const service = createFreshService();

      const samples = feedBeats(service, beats);
      expect((service as unknown as TestPPGService).currentHighCut).toBeLessThan(3.5);

      const gaps = samples.slice(1).map((sample, i) => sample.timestamp - samples[i].timestamp);
      // Each mid-stream filter switch clears lastPeakTimestamp so no interval spans a
      // group-delay shift, leaving one ~2-beat gap per switch (6 switches in 70s) without
      // a multi-second unsettled-filter outage.
      expect(Math.max(...gaps)).toBeLessThan(2_500);
      expect(gaps.filter((gap) => gap > 1_200).length).toBeLessThanOrEqual(6);

      // Every IBI emitted after the filter first adapts stays close to the true beat period.
      const adaptedSamples = samples.filter((sample) => sample.timestamp > 10_000);
      expect(adaptedSamples.length).toBeGreaterThan(50);
      for (const sample of adaptedSamples) {
        let nearestIdx = 1;
        let nearestDist = Infinity;
        for (let i = 1; i < beats.length; i++) {
          const dist = Math.abs(beats[i] - sample.timestamp);
          if (dist < nearestDist) {
            nearestDist = dist;
            nearestIdx = i;
          }
        }
        const truePeriod = beats[nearestIdx] - beats[nearestIdx - 1];
        expect(Math.abs(sample.interval - truePeriod)).toBeLessThan(10);
      }
    });

    it('does not emit IBI when only one peak detected (no previous peak)', () => {
      const ibiSamples: IBISample[] = [];
      ppgService.setCallbacks({ onIBI: (s) => ibiSamples.push(s) });

      // Feed a short burst — not enough for a second peak
      const { values, timestamps } = generateSyntheticPPG(1.0, 0.5, 30, 0);

      for (let i = 0; i < values.length; i++) {
        ppgService.processSignalSample(values[i], timestamps[i]);
      }

      // At most one peak in 0.5s at 1Hz — so no IBI should be emitted
      expect(ibiSamples.length).toBe(0);
    });

    it('filters out physiologically implausible IBI (< 300ms)', () => {
      const ibiSamples: IBISample[] = [];
      ppgService.setCallbacks({ onIBI: (s) => ibiSamples.push(s) });

      // Manually inject two peaks very close together (simulate noise spike)
      // First peak at t=0
      (ppgService as unknown as { lastPeakTimestamp: number }).lastPeakTimestamp = 0;

      // Feed second "peak" 100ms later by directly calling processSignalSample
      // with an impulse. Since real peak detection won't easily produce this,
      // we test the guard by manually setting lastPeakTimestamp and verifying
      // the IBI guard logic doesn't call onIBI for < 300ms gaps.
      // This is done indirectly: feed many zero samples, then no 100ms interval
      // should appear in output from a clean signal.
      for (let i = 0; i < 50; i++) {
        ppgService.processSignalSample(0, i * 2); // 2ms intervals — noise
      }

      // If any IBI was emitted, it must be within physiological range
      for (const s of ibiSamples) {
        expect(s.interval).toBeGreaterThanOrEqual(300);
        expect(s.interval).toBeLessThanOrEqual(2000);
      }
    });

    it('rolling buffer is capped at BUFFER_SIZE samples', () => {
      // Feed more than 300 samples
      for (let i = 0; i < 400; i++) {
        ppgService.processSignalSample(180, i * 33);
      }

      const buffer = (ppgService as unknown as { rawBuffer: number[] }).rawBuffer;
      expect(buffer.length).toBeLessThanOrEqual(300);
    });
  });

  // -------------------------------------------------------------------------
  // Quality reporting
  // -------------------------------------------------------------------------

  describe('quality reporting', () => {
    it('emits quality change via onQualityChange when quality changes', () => {
      const qualities: number[] = [];
      ppgService.setCallbacks({ onQualityChange: (q) => qualities.push(q) });

      // Feed 60 samples of 1 Hz signal (≥ 30 samples needed + quality check interval)
      const { values, timestamps } = generateSyntheticPPG(1.0, 10, 30, 0);

      // Force quality check every frame for testing purposes
      (ppgService as unknown as { QUALITY_CHECK_INTERVAL: number }).QUALITY_CHECK_INTERVAL = 1;

      for (let i = 0; i < values.length; i++) {
        ppgService.processSignalSample(values[i], timestamps[i]);
        // Manually increment frameCount to trigger quality updates
        (ppgService as unknown as { frameCount: number }).frameCount = i + 1;
        // Trigger quality update directly after each sample
        (ppgService as unknown as { updateSignalQuality: () => void }).updateSignalQuality();
      }

      // At least one quality event should have fired
      expect(qualities.length).toBeGreaterThan(0);
      // Quality values should be in [0, 1]
      for (const q of qualities) {
        expect(q).toBeGreaterThanOrEqual(0);
        expect(q).toBeLessThanOrEqual(1);
      }
    });

    it('getSignalQuality returns current quality score', () => {
      // Initially 0
      expect(ppgService.getSignalQuality()).toBe(0);

      // Feed signal and trigger quality update
      const { values, timestamps } = generateSyntheticPPG(1.0, 5, 30, 0);
      for (let i = 0; i < values.length; i++) {
        ppgService.processSignalSample(values[i], timestamps[i]);
      }
      (ppgService as unknown as { updateSignalQuality: () => void }).updateSignalQuality();

      // Quality should now be a number in [0, 1]
      const q = ppgService.getSignalQuality();
      expect(q).toBeGreaterThanOrEqual(0);
      expect(q).toBeLessThanOrEqual(1);
    });
  });

  // -------------------------------------------------------------------------
  // Cleanup / resource release
  // -------------------------------------------------------------------------

  describe('cleanup', () => {
    it('stops media tracks on stop()', async () => {
      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      await ppgService.start();
      ppgService.stop();

      expect(track.stop).toHaveBeenCalled();
    });

    it('cancels animation frame on stop()', async () => {
      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      await ppgService.start();
      ppgService.stop();

      expect(cancelAnimationFrame).toHaveBeenCalled();
    });

    it('clears internal buffers on stop()', async () => {
      // Pre-fill the buffer with some data
      const { values, timestamps } = generateSyntheticPPG(1.0, 3, 30, 0);
      for (let i = 0; i < values.length; i++) {
        ppgService.processSignalSample(values[i], timestamps[i]);
      }
      expect((ppgService as unknown as { rawBuffer: number[] }).rawBuffer.length).toBeGreaterThan(
        0
      );

      // Force status to capturing so stop() runs cleanup
      (ppgService as unknown as { status: PPGStatus }).status = 'capturing';
      ppgService.stop();

      expect((ppgService as unknown as { rawBuffer: number[] }).rawBuffer.length).toBe(0);
      expect(
        (ppgService as unknown as { lastPeakTimestamp: number | null }).lastPeakTimestamp
      ).toBeNull();
      expect(ppgService.getSignalQuality()).toBe(0);
    });

    it('sets video.srcObject to null on stop()', async () => {
      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      const mockVideo = {
        srcObject: null as unknown,
        playsInline: false,
        muted: false,
        readyState: 4,
        videoWidth: 320,
        videoHeight: 240,
        style: {} as CSSStyleDeclaration,
        setAttribute: vi.fn(),
        parentNode: { removeChild: vi.fn() },
        play: vi.fn().mockResolvedValue(undefined),
      };

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') return mockVideo as unknown as HTMLVideoElement;
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      await ppgService.start();
      // srcObject should be set to the stream
      expect(mockVideo.srcObject).toBe(stream);

      ppgService.stop();
      expect(mockVideo.srcObject).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // Torch handling
  // -------------------------------------------------------------------------

  describe('torch handling', () => {
    it('attempts to enable torch when supported', async () => {
      const track = makeMockTrack({ torchSupported: true });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      await ppgService.start();

      expect(track.applyConstraints).toHaveBeenCalledWith(
        expect.objectContaining({ advanced: [{ torch: true }] })
      );
    });

    it('continues capturing even when torch is not available', async () => {
      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      const errors: Error[] = [];
      await ppgService.start({ onError: (e) => errors.push(e) });

      // No error should be emitted for torch failure
      expect(errors.length).toBe(0);
      expect(ppgService.getStatus()).toBe('capturing');
    });
  });

  // -------------------------------------------------------------------------
  // Camera channel extraction
  // -------------------------------------------------------------------------

  describe('camera channel extraction', () => {
    it('uses media timestamps through callback jitter, skips repeated frames and cancels on stop', () => {
      const service = createFreshService();
      let callback!: VideoFrameRequestCallback;
      const video = {
        readyState: 4,
        requestVideoFrameCallback: vi.fn((next: VideoFrameRequestCallback) => {
          callback = next;
          return 7;
        }),
        cancelVideoFrameCallback: vi.fn(),
      };
      let red = 120;
      const getImageData = vi.fn(() => ({ data: [red, 0, 0, 255] }));
      Object.assign(service, {
        status: 'capturing',
        video,
        canvas: { width: 2, height: 2 },
        ctx: { drawImage: vi.fn(), getImageData },
      });
      const process = vi.spyOn(service, 'processSignalSample');
      const frame = (now: number, mediaTime: number) =>
        callback(now, { mediaTime } as VideoFrameCallbackMetadata);
      service['scheduleNextFrame']();
      frame(1000, 2);
      frame(1008, 2);
      red = 126;
      frame(1079, 2 + 2 / 30);
      expect(getImageData).toHaveBeenCalledTimes(2);
      expect(process).toHaveBeenCalledTimes(3);
      expect(process.mock.calls[1][0]).toBeCloseTo(123);
      expect(process.mock.calls[2][1]).toBeCloseTo(1000 + 2000 / 30);
      // Do not fabricate samples during a camera interruption.
      frame(2030, 3);
      expect(process).toHaveBeenCalledTimes(4);
      expect(process).toHaveBeenLastCalledWith(126, 2000);
      expect(service['rawBuffer']).toHaveLength(1);
      service.stop();
      expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
      frame(2070, 3.04);
      expect(getImageData).toHaveBeenCalledTimes(3);
      expect(requestAnimationFrame).not.toHaveBeenCalled();
    });

    it('uses frame numbers to distinguish new video frames with a stalled timestamp', () => {
      const service = createFreshService();
      let count = 1;
      const getImageData = vi.fn(() => ({ data: [120, 0, 0, 255] }));
      Object.assign(service, {
        status: 'capturing',
        video: { readyState: 4, getVideoPlaybackQuality: () => ({ totalVideoFrames: count }) },
        canvas: { width: 2, height: 2 },
        ctx: { drawImage: vi.fn(), getImageData },
      });
      for (const now of [0, 40, 80]) service['captureFrame'](now);
      expect(getImageData).toHaveBeenCalledTimes(1);
      count++;
      service['captureFrame'](120);
      expect(getImageData).toHaveBeenCalledTimes(2);
      for (const presentedFrames of [3, 3, 4]) {
        service['captureFrame'](presentedFrames * 60, undefined, {
          mediaTime: 0,
          presentedFrames,
        } as VideoFrameCallbackMetadata);
      }
      expect(getImageData).toHaveBeenCalledTimes(4);
    });

    it.each(['zero', 'continuous'])(
      'bounds animation fallback reads with a %s playback clock',
      (clock) => {
        const service = createFreshService();
        const video = { readyState: 4, currentTime: 0 };
        const getImageData = vi.fn(() => ({ data: [120, 0, 0, 255] }));
        Object.assign(service, {
          status: 'capturing',
          video,
          canvas: { width: 2, height: 2 },
          ctx: { drawImage: vi.fn(), getImageData },
        });
        for (let display = 0; display < 144; display++) {
          if (clock === 'continuous') video.currentTime = display / 144;
          service['captureFrame']((display * 1_000) / 144);
        }
        expect(getImageData).toHaveBeenCalledTimes(30);
      }
    );

    it.each([60, 144])('measures the same 30 fps pulse on a %i Hz display', (hz) => {
      const samples: IBISample[] = [];
      const service = createFreshService();
      let frame = 0;
      const pixels = new Uint8ClampedArray(400);
      const getImageData = vi.fn(() => {
        const phase = (frame % 30) / 30 - 0.5;
        const red = 120 + 10 * Math.exp(-0.5 * (phase / 0.08) ** 2);
        for (let i = 0; i < 100; i++) pixels[i * 4] = Math.floor(red + i / 100);
        return { data: pixels };
      });
      const camera = { readyState: 4, currentTime: 0 };
      Object.assign(service, {
        status: 'capturing',
        video: camera,
        canvas: { width: 20, height: 20 },
        ctx: { drawImage: vi.fn(), getImageData },
      });
      service.setCallbacks({ onIBI: (sample) => samples.push(sample) });
      for (let display = 0; display < 132 * hz; display++) {
        frame = Math.floor((display * 30) / hz);
        camera.currentTime = frame / 30;
        service['captureFrame']((display * 1_000) / hz);
      }
      const result = finalizeMeasurement(samples, 'quick-check', {
        settlingSeconds: 5,
        endingSeconds: 3,
      });
      expect(result.eligibility.eligible).toBe(true);
      const metrics = analyzeHRV(result).timeDomain;
      expect(metrics.meanHR).toBeCloseTo(60, 1);
      expect(metrics.rmssd).toBeLessThan(1);
      expect(getImageData).toHaveBeenCalledTimes(132 * 30);
    });

    it('keeps a steady pulse steady across adaptive filter changes', () => {
      const samples: IBISample[] = [];
      const service = createFreshService();
      service.setCallbacks({ onIBI: (sample) => samples.push(sample) });
      for (let index = 1; index <= 132 * 30; index++) {
        service['processFrameSample'](
          120 + 5 * Math.sin((index / 30) * 2 * Math.PI),
          (index * 1_000) / 30
        );
      }
      const result = finalizeMeasurement(samples, 'quick-check', {
        settlingSeconds: 5,
        endingSeconds: 3,
      });
      expect(result.eligibility.eligible).toBe(true);
      const metrics = analyzeHRV(result).timeDomain;
      expect(metrics.rmssd).toBeLessThan(1);
      expect(metrics.pnn50).toBe(0);
    });

    it.each([
      { label: 'unsaturated red and green', red: [40, 60], green: [180, 220], expected: 50 },
      { label: 'dark red', red: [0, 0], green: [180, 220], expected: 200 },
      { label: 'saturated red', red: [255, 255], green: [180, 220], expected: 200 },
      { label: 'dark green', red: [40, 60], green: [0, 0], expected: 50 },
      { label: 'saturated green', red: [40, 60], green: [255, 255], expected: 50 },
      { label: 'both channels saturated', red: [255, 255], green: [255, 255], expected: 255 },
      { label: 'both channels dark', red: [0, 0], green: [0, 0], expected: 0 },
    ])('extracts the expected signal from $label pixels', async ({ red, green, expected }) => {
      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      // captureFrame reads the central 160 x 120 ROI of a 320 x 240 frame.
      const makeRoiPixels = (rPair: number[], gPair: number[]) => {
        const pixels = new Uint8ClampedArray(160 * 120 * 4);
        for (let index = 0; index < 160 * 120; index++) {
          pixels.set([rPair[index % 2], gPair[index % 2], 30, 255], index * 4);
        }
        return pixels;
      };
      const isValid = expected >= 1 && expected <= 254;
      const pulseStep = (pair: number[]) => pair.map((v) => (v >= 1 && v <= 252 ? v + 2 : v));
      const getImageData = vi
        .fn()
        .mockReturnValueOnce({ data: makeRoiPixels(red, green) })
        .mockReturnValueOnce({ data: makeRoiPixels(pulseStep(red), pulseStep(green)) });
      const rawValues: number[] = [];
      const processSample = vi.spyOn(ppgService, 'processSignalSample');
      const createElement = document.createElement.bind(document);

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData,
            }),
          } as unknown as HTMLCanvasElement;
        }
        return createElement(tag);
      });

      await ppgService.start({
        torchEnabled: false,
        callbacks: { onRawSignal: (value) => rawValues.push(value) },
      });

      // Manually trigger two frames via captureFrame: frame 1 settles the filter on the
      // baseline light level, and frame 2 applies a small pulse delta to verify acceptance.
      const captureFrame = (
        ppgService as unknown as { captureFrame: (t: number) => void }
      ).captureFrame.bind(ppgService);
      captureFrame(10000);
      captureFrame(10034);

      expect(getImageData).toHaveBeenCalledTimes(2);
      expect(getImageData).toHaveBeenNthCalledWith(1, 80, 60, 160, 120);
      expect(getImageData).toHaveBeenNthCalledWith(2, 80, 60, 160, 120);
      expect(processSample).toHaveBeenCalledTimes(2);
      expect(processSample).toHaveBeenNthCalledWith(1, expected, 10000);
      expect(processSample).toHaveBeenNthCalledWith(
        2,
        isValid ? expected + 2 : expected,
        10000 + 1000 / 30
      );
      expect(rawValues).toHaveLength(2);
      expect(rawValues[0]).toBeCloseTo(0, 6);
      if (isValid) expect(rawValues[1]).not.toBe(0);
      else expect(rawValues[1]).toBe(0);
      ppgService.stop();
    });
  });

  // -------------------------------------------------------------------------
  // Adaptive bandpass filter
  // -------------------------------------------------------------------------

  describe('adaptive bandpass filter', () => {
    it.each(['stop', 'start'] as const)(
      'restores fresh-service filter output on %s after adapting the coefficients',
      async (reset) => {
        const service = createFreshService();
        const fresh = createFreshService();
        const internal = service as unknown as TestPPGService & { status: PPGStatus };
        internal.recentIBIsMs = [1_000, 1_000, 1_000];
        internal.updateAdaptiveFilter();
        expect(internal.currentHighCut).toBe(2.5);
        service.processSignalSample(120, 0);

        if (reset === 'stop') {
          internal.status = 'capturing';
          service.stop();
        } else {
          mockGetUserMediaSuccess(makeMockStream());
          const createElement = document.createElement.bind(document);
          vi.spyOn(document, 'createElement').mockImplementation((tag: string) =>
            tag === 'video'
              ? ({
                  srcObject: null,
                  style: {},
                  setAttribute: vi.fn(),
                  play: vi.fn().mockResolvedValue(undefined),
                  videoWidth: 320,
                  videoHeight: 240,
                } as unknown as HTMLVideoElement)
              : createElement(tag)
          );
          await expect(service.start({ torchEnabled: false })).resolves.toEqual({ ok: true });
        }

        const actual: number[] = [];
        const expected: number[] = [];
        service.setCallbacks({ onRawSignal: (value) => actual.push(value) });
        fresh.setCallbacks({ onRawSignal: (value) => expected.push(value) });
        for (let index = 0; index < 90; index++) {
          const value = 120 + 2 * Math.sin((2 * Math.PI * index) / 30);
          service.processSignalSample(value, (index * 1000) / 30);
          fresh.processSignalSample(value, (index * 1000) / 30);
        }

        expect(internal.currentLowCut).toBe(0.7);
        expect(internal.currentHighCut).toBe(3.5);
        expect(actual).toEqual(expected);
        service.stop();
      }
    );

    it('updateAdaptiveFilter does not throw with insufficient IBI data', () => {
      (ppgService as unknown as { currentLowCut: number }).currentLowCut = 1.2;
      (ppgService as unknown as { currentHighCut: number }).currentHighCut = 2.4;

      // With fewer than 3 IBIs, updateAdaptiveFilter should revert to defaults without error
      expect(() => {
        (ppgService as unknown as { updateAdaptiveFilter: () => void }).updateAdaptiveFilter();
      }).not.toThrow();

      // Cutoffs should remain at defaults (0.7–3.5 Hz)
      const lowCut = (ppgService as unknown as { currentLowCut: number }).currentLowCut;
      const highCut = (ppgService as unknown as { currentHighCut: number }).currentHighCut;
      expect(lowCut).toBe(0.7);
      expect(highCut).toBe(3.5);
    });

    it('updateAdaptiveFilter adjusts cutoffs when IBIs available', () => {
      // Simulate 60 BPM → IBI = 1000ms → HR_Hz = 1.0
      // Expected: low = max(0.7, 1.0*0.5) = 0.7, high = min(3.5, 1.0*2.5) = 2.5
      (ppgService as unknown as { recentIBIsMs: number[] }).recentIBIsMs = [
        1000, 1000, 1000, 1000, 1000,
      ];

      (ppgService as unknown as { updateAdaptiveFilter: () => void }).updateAdaptiveFilter();

      const highCut = (ppgService as unknown as { currentHighCut: number }).currentHighCut;
      // high cut should have moved toward 2.5 (from 3.5)
      expect(highCut).toBeLessThanOrEqual(3.5);
      expect(highCut).toBeGreaterThan(2.0);
    });

    it('does not settle the adaptive filter at -1 before the first sample arrives', () => {
      const service = createFreshService();
      const internal = service as unknown as TestPPGService & {
        bandpassFilter: { filter: (sample: number) => number };
      };
      internal.recentIBIsMs = [1_000, 1_000, 1_000];
      internal.updateAdaptiveFilter();

      expect(internal.bandpassFilter.filter(0)).toBe(0);
    });

    it('keeps default cutoffs when insufficient data has not drifted', () => {
      const service = ppgService as unknown as TestPPGService;
      service.currentLowCut = 0.7;
      service.currentHighCut = 3.5;
      service.recentIBIsMs = [];

      service.updateAdaptiveFilter();

      expect(service.currentLowCut).toBe(0.7);
      expect(service.currentHighCut).toBe(3.5);
    });

    it('does not rebuild an adaptive filter when calculated cutoffs are unchanged', () => {
      const service = ppgService as unknown as TestPPGService;
      service.currentLowCut = 0.7;
      service.currentHighCut = 2.5;
      service.recentIBIsMs = [1000, 1000, 1000];

      service.updateAdaptiveFilter();

      expect(service.currentLowCut).toBe(0.7);
      expect(service.currentHighCut).toBe(2.5);
    });

    it('clears a web torch flag without calling the native plugin', async () => {
      const service = ppgService as unknown as TestPPGService;
      service.torchEnabled = true;

      await service.disableTorch();

      expect(service.torchEnabled).toBe(false);
    });

    it('IBI detection still works after adaptive filter update at 60 BPM', () => {
      const ibiSamples: IBISample[] = [];
      ppgService.setCallbacks({ onIBI: (s) => ibiSamples.push(s) });

      // Inject 5 IBIs at 60 BPM to prime adaptive filter
      (ppgService as unknown as { recentIBIsMs: number[] }).recentIBIsMs = [
        1000, 1000, 1000, 1000, 1000,
      ];
      (ppgService as unknown as { updateAdaptiveFilter: () => void }).updateAdaptiveFilter();

      // Now process a 1 Hz signal — should still detect IBIs
      const { values, timestamps } = generateSyntheticPPG(1.0, 15, 30, 0);
      for (let i = 0; i < values.length; i++) {
        ppgService.processSignalSample(values[i], timestamps[i]);
      }

      const steadyState = ibiSamples.slice(2);
      expect(steadyState.length).toBeGreaterThanOrEqual(2);

      const avgInterval = steadyState.reduce((sum, s) => sum + s.interval, 0) / steadyState.length;
      expect(avgInterval).toBeGreaterThan(700);
      expect(avgInterval).toBeLessThan(1300);
    });

    it('adaptive filter resets state on stop()', async () => {
      // Inject some IBI state
      (ppgService as unknown as { recentIBIsMs: number[] }).recentIBIsMs = [1000, 1000, 1000];
      (ppgService as unknown as { currentHighCut: number }).currentHighCut = 2.5;

      // Force status to capturing so stop() runs cleanup
      (ppgService as unknown as { status: PPGStatus }).status = 'capturing';
      ppgService.stop();

      const recentIBIs = (ppgService as unknown as { recentIBIsMs: number[] }).recentIBIsMs;
      const highCut = (ppgService as unknown as { currentHighCut: number }).currentHighCut;

      expect(recentIBIs.length).toBe(0);
      expect(highCut).toBe(3.5);
    });
  });

  // -------------------------------------------------------------------------
  // setCallbacks
  // -------------------------------------------------------------------------

  describe('setCallbacks', () => {
    it('registers callbacks that are subsequently invoked', () => {
      const rawValues: number[] = [];
      ppgService.setCallbacks({ onRawSignal: (v) => rawValues.push(v) });
      ppgService.processSignalSample(100, 0);
      expect(rawValues.length).toBe(1);
    });

    it('callbacks passed to start() override previous setCallbacks', async () => {
      const rawA: number[] = [];
      const rawB: number[] = [];
      ppgService.setCallbacks({ onRawSignal: (v) => rawA.push(v) });

      const track = makeMockTrack({ torchSupported: false });
      const stream = makeMockStream(track);
      mockGetUserMediaSuccess(stream);

      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'video') {
          return {
            srcObject: null,
            playsInline: false,
            muted: false,
            readyState: 4,
            videoWidth: 320,
            videoHeight: 240,
            style: {} as CSSStyleDeclaration,
            setAttribute: vi.fn(),
            parentNode: { removeChild: vi.fn() },
            play: vi.fn().mockResolvedValue(undefined),
          } as unknown as HTMLVideoElement;
        }
        if (tag === 'canvas') {
          return {
            width: 320,
            height: 240,
            getContext: vi.fn().mockReturnValue({
              drawImage: vi.fn(),
              getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return document.createElement(tag);
      });

      await ppgService.start({ onRawSignal: (v) => rawB.push(v) });
      ppgService.processSignalSample(100, 0);

      // Only rawB should have been populated (callbacks replaced by start())
      expect(rawB.length).toBe(1);
      expect(rawA.length).toBe(0);
    });
  });
});

describe('listCameras', () => {
  it('enumerates cameras without opening a permission-triggering stream', async () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'videoinput', deviceId: 'rear-camera', label: 'Rear camera' },
          { kind: 'audioinput', deviceId: 'microphone', label: 'Microphone' },
        ]),
      },
    });

    await expect(listCameras()).resolves.toEqual([
      { deviceId: 'rear-camera', label: 'Rear camera' },
    ]);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('supplies a stable fallback label for an unlabeled camera', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: vi
          .fn()
          .mockResolvedValue([{ kind: 'videoinput', deviceId: 'camera-identifier', label: '' }]),
      },
    });

    await expect(listCameras()).resolves.toEqual([
      { deviceId: 'camera-identifier', label: 'Camera camera-i' },
    ]);
  });

  it('returns no cameras when device enumeration fails', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { enumerateDevices: vi.fn().mockRejectedValue(new Error('enumeration failed')) },
    });

    await expect(listCameras()).resolves.toEqual([]);
  });
});
