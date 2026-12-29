import {
  createBandpassFilter,
  StreamingPeakDetector,
  assessSignalQuality,
  detectPeaks,
  type HeartRateEstimate,
  type IBISample,
} from '@breath-in-flow/shared';
import type { SOSFilter } from '@breath-in-flow/shared';
import { Capacitor } from '@capacitor/core';
import { Torch } from '@capawesome/capacitor-torch';
import { getPermissionDeniedMessage } from './permissionService';
import {
  estimateHeartRateByAutocorrelation,
  sensorStartFailure,
  type SensorCallbacks,
  type SensorStartFailureReason,
  type SensorStartResult,
  type SensorStatus,
} from './sensorTypes';

const PPG_DEBUG = import.meta.env.DEV && import.meta.env.VITE_PPG_DEBUG === 'true';
const DEFAULT_LOW_CUT_HZ = 0.7;
const DEFAULT_HIGH_CUT_HZ = 3.5;
const DEFAULT_FILTER_ORDER = 4;
const ADAPTIVE_FILTER_ORDER = 2;
const ADAPTIVE_CUTOFF_HYSTERESIS_HZ = 0.35;
const REACQUISITION_SAMPLES = 10;
const REACQUISITION_MAX_STEP = 5;
const MAX_BRIGHTNESS_STEP = 15;
const MIN_BEAT_FRAMES = 12; // 400 ms at 30 Hz
const MAX_BEAT_FRAMES = 45; // 1500 ms at 30 Hz

function invalidBrightness(value: number): boolean {
  return !Number.isFinite(value) || value < 1 || value > 254;
}

function debugLog(message: string, ...args: unknown[]): void {
  if (PPG_DEBUG) {
    console.log(message, ...args);
  }
}

function debugWarn(message: string, ...args: unknown[]): void {
  if (PPG_DEBUG) {
    console.warn(message, ...args);
  }
}

export type PPGStatus = SensorStatus;
export type PPGCallbacks = SensorCallbacks;

export interface PPGStartOptions {
  callbacks?: PPGCallbacks;
  /** Use a specific camera by deviceId. If not set, uses the default rear camera. */
  cameraDeviceId?: string;
  /** Try to enable the torch unless explicitly disabled. */
  torchEnabled?: boolean;
}

interface CandidateCaptureResources {
  generation: number;
  stream: MediaStream | null;
  video: HTMLVideoElement | null;
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  torchEnabled: boolean;
  nativeTorchRequested: boolean;
  nativeTorchDisableRequested: boolean;
}

/**
 * List available video input devices (cameras).
 * Useful for letting the user pick the camera closest to the flash.
 */
export async function listCameras(): Promise<{ deviceId: string; label: string }[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'videoinput')
      .map((d) => ({ deviceId: d.deviceId, label: d.label || `Camera ${d.deviceId.slice(0, 8)}` }));
  } catch {
    return [];
  }
}

class PPGService {
  private status: PPGStatus = 'idle';
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private animFrameId: number | null = null;
  private videoFrameId: number | null = null;
  private callbacks: PPGCallbacks = {};
  private startGeneration = 0;
  private pendingStartPromise: Promise<SensorStartResult> | null = null;
  private cancelStart: ((message: string) => void) | null = null;
  private pendingCandidate: CandidateCaptureResources | null = null;
  private nativeTorchDesiredGeneration: number | null = null;

  private bandpassFilter: SOSFilter;
  private peakDetector: StreamingPeakDetector;
  private lightBuffer: number[] = [];
  private rawBuffer: number[] = [];
  private lastPeakTimestamp: number | null = null;
  private signalQuality: number = 0;

  private normBuffer: number[] = [];
  private readonly NORM_WINDOW = 90; // 3 seconds at 30fps

  // Align camera time to the same monotonic clock as the motion sensor.
  private cameraOriginMs: number | null = null;
  private lastFrameNumber = 0;
  private previousFrame: { time: number; value: number } | null = null;
  private nextSampleTime = 0;
  private frameCount: number = 0;
  private torchEnabled: boolean = false;

  private adaptiveFilterFrameCount: number = 0;
  private recentIBIsMs: number[] = []; // Recent IBI values for adaptive filter
  private currentLowCut: number = DEFAULT_LOW_CUT_HZ;
  private currentHighCut: number = DEFAULT_HIGH_CUT_HZ;

  private readonly SAMPLE_RATE = 30; // fps
  private readonly BUFFER_SIZE = 300; // 10 seconds at 30fps
  private readonly MIN_PEAK_DISTANCE_SAMPLES = 9; // 300ms at 30fps ≈ 200 BPM max
  private readonly FRAME_INTERVAL_MS = 1000 / 30; // ~33ms between frames
  private readonly QUALITY_CHECK_INTERVAL = 30; // frames between quality checks
  private readonly ADAPTIVE_FILTER_INTERVAL = 300; // frames between adaptive filter updates (~10s)

  constructor() {
    this.bandpassFilter = this.createDefaultBandpassFilter();
    this.peakDetector = new StreamingPeakDetector({
      minPeakDistance: this.MIN_PEAK_DISTANCE_SAMPLES,
      thresholdFactor: 0.3,
      adaptiveWindow: 30,
      adaptiveRefractory: true,
      minProminence: 0.05,
    });
  }

  private createDefaultBandpassFilter(): SOSFilter {
    return createBandpassFilter(
      DEFAULT_LOW_CUT_HZ,
      DEFAULT_HIGH_CUT_HZ,
      this.SAMPLE_RATE,
      DEFAULT_FILTER_ORDER
    );
  }

  public setCallbacks(callbacks: PPGCallbacks): void {
    this.callbacks = callbacks;
  }

  public getStatus(): PPGStatus {
    return this.status;
  }

  public getSignalQuality(): number {
    return this.signalQuality;
  }

  private setStatus(status: PPGStatus): void {
    this.status = status;
    this.callbacks.onStatusChange?.(status);
  }

  /**
   * Enable torch using native Capacitor plugin (Android/iOS) or WebView fallback (desktop).
   */
  private async enableTorchFor(
    stream: MediaStream | null,
    generation?: number,
    candidate?: CandidateCaptureResources
  ): Promise<boolean> {
    const canContinue = () =>
      generation === undefined ||
      (candidate ? this.ownsCandidate(candidate) : this.ownsStart(generation));
    if (Capacitor.isNativePlatform()) {
      try {
        const { available } = await Torch.isAvailable();
        if (!canContinue()) return false;
        if (available) {
          if (candidate) {
            candidate.nativeTorchRequested = true;
            this.nativeTorchDesiredGeneration = candidate.generation;
          }
          await Torch.enable();
          if (!canContinue()) {
            if (candidate && this.nativeTorchDesiredGeneration === candidate.generation) {
              this.nativeTorchDesiredGeneration = null;
            }
            if (!candidate || !this.hasNewerNativeTorchOwner(candidate.generation)) {
              await this.disableNativeTorchForGeneration(generation ?? this.startGeneration);
            }
            return false;
          }
          debugLog('PPG: Torch enabled via native Capacitor plugin');
          return true;
        }
      } catch (e) {
        if (candidate && this.nativeTorchDesiredGeneration === candidate.generation) {
          this.nativeTorchDesiredGeneration = null;
        }
        debugWarn('PPG: Native torch plugin failed:', e);
      }
    }
    if (!canContinue()) return false;

    if (stream) {
      const tracks = stream.getVideoTracks();
      if (tracks.length > 0) {
        const track = tracks[0];
        try {
          const capabilities = track.getCapabilities?.() as Record<string, unknown> | undefined;
          if (capabilities?.torch) {
            await track.applyConstraints({
              advanced: [{ torch: true } as MediaTrackConstraintSet],
            });
            if (!canContinue()) return false;
            debugLog('PPG: Torch enabled via MediaStream constraint');
            return true;
          }
        } catch {
          // Fall through
        }
        if (!canContinue()) return false;

        // Blind attempt — some devices support it without reporting in capabilities
        try {
          await track.applyConstraints({
            advanced: [{ torch: true } as MediaTrackConstraintSet],
          });
          if (!canContinue()) return false;
          debugLog('PPG: Torch enabled via blind constraint attempt');
          return true;
        } catch {
          // Truly not available
        }
      }
    }

    debugWarn('PPG: Torch/flashlight not available on this device');
    return false;
  }

  public async enableTorch(): Promise<void> {
    this.torchEnabled = await this.enableTorchFor(this.stream);
  }

  /**
   * Disable torch on stop.
   */
  private async disableTorch(): Promise<void> {
    if (!this.torchEnabled) return;
    const cleanupGeneration = this.startGeneration;

    if (Capacitor.isNativePlatform()) {
      const generation = this.nativeTorchDesiredGeneration;
      this.nativeTorchDesiredGeneration = null;
      if (generation === null) {
        try {
          await Torch.disable();
        } catch {
          // Ignore — stream stopping will also release the torch
        }
      } else {
        await this.disableNativeTorchForGeneration(generation);
      }
    }
    if (this.startGeneration === cleanupGeneration) {
      this.torchEnabled = false;
    }
  }

  public start(callbacksOrOptions?: PPGCallbacks | PPGStartOptions): Promise<SensorStartResult> {
    let options: PPGStartOptions = {};
    let requestedCallbacks = this.callbacks;
    if (callbacksOrOptions) {
      if (
        'callbacks' in callbacksOrOptions ||
        'cameraDeviceId' in callbacksOrOptions ||
        'torchEnabled' in callbacksOrOptions
      ) {
        options = callbacksOrOptions as PPGStartOptions;
        if (options.callbacks) requestedCallbacks = options.callbacks;
      } else {
        requestedCallbacks = callbacksOrOptions as PPGCallbacks;
      }
    }

    if (this.pendingStartPromise) return this.pendingStartPromise;
    if (this.status === 'capturing') {
      return Promise.resolve(
        sensorStartFailure('device-busy', 'Camera capture is already active.')
      );
    }

    const generation = ++this.startGeneration;
    this.callbacks = requestedCallbacks;
    this.setStatus('initializing');
    // getUserMedia, playback and torch prompts may never settle. Stop releases
    // the caller immediately. Generation checks dispose of any late resources.
    const cancelled = new Promise<SensorStartResult>((resolve) => {
      this.cancelStart = (message) => resolve(sensorStartFailure('start-failed', message));
    });
    const pending = Promise.race([this.startCapture(generation, options), cancelled]).finally(
      () => {
        if (this.pendingStartPromise === pending) {
          this.pendingStartPromise = null;
          this.cancelStart = null;
        }
      }
    );
    this.pendingStartPromise = pending;
    return pending;
  }

  private async startCapture(
    generation: number,
    options: PPGStartOptions
  ): Promise<SensorStartResult> {
    const candidate: CandidateCaptureResources = {
      generation,
      stream: null,
      video: null,
      canvas: null,
      ctx: null,
      torchEnabled: false,
      nativeTorchRequested: false,
      nativeTorchDisableRequested: false,
    };
    const useTorch = options.torchEnabled !== false;

    try {
      const mediaDevices = navigator.mediaDevices;
      if (!mediaDevices || !mediaDevices.getUserMedia) {
        throw new Error('Camera not available on this device. Please use a device with a camera.');
      }

      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: 320 },
        height: { ideal: 240 },
        frameRate: { ideal: 30 },
      };
      if (options.cameraDeviceId) {
        videoConstraints.deviceId = { exact: options.cameraDeviceId };
      } else {
        videoConstraints.facingMode = 'environment';
      }

      candidate.stream = await mediaDevices.getUserMedia({ video: videoConstraints });
      if (!this.ownsStart(generation)) return this.cancelCandidate(candidate);
      this.pendingCandidate = candidate;
      const tracks = candidate.stream.getVideoTracks();
      if (!tracks.length || tracks.some((track) => track.readyState === 'ended')) {
        throw new Error('No live camera track was received.');
      }
      for (const track of tracks) {
        track.onended = () => {
          if (generation !== this.startGeneration) return;
          this.finishCapture(new Error('The camera stopped. Another app may be using it.'));
        };
      }

      candidate.video = document.createElement('video');
      candidate.video.srcObject = candidate.stream;
      candidate.video.playsInline = true;
      candidate.video.muted = true;
      candidate.video.setAttribute('autoplay', '');
      candidate.video.setAttribute('playsinline', '');
      candidate.video.setAttribute('webkit-playsinline', '');
      // Hide but keep in DOM — some Android WebViews require this for frame capture
      candidate.video.style.position = 'fixed';
      candidate.video.style.top = '-9999px';
      candidate.video.style.left = '-9999px';
      candidate.video.style.width = '1px';
      candidate.video.style.height = '1px';
      candidate.video.style.opacity = '0.01';
      document.body.appendChild(candidate.video);

      this.resetSignal();

      // Start video playback — must happen before torch and canvas setup
      await candidate.video.play();
      if (!this.ownsCandidate(candidate)) return this.cancelCandidate(candidate);
      debugLog('PPG: Video playing, readyState:', candidate.video.readyState);

      await new Promise<void>((resolve, reject) => {
        let attempts = 0;
        const checkReady = () => {
          attempts++;
          if (!this.ownsCandidate(candidate)) {
            resolve();
          } else if (candidate.video!.videoWidth > 0 && candidate.video!.videoHeight > 0) {
            debugLog(
              `PPG: Video ready — ${candidate.video!.videoWidth}x${candidate.video!.videoHeight}`
            );
            resolve();
          } else if (attempts > 150) {
            reject(new Error('The camera did not deliver a frame.'));
          } else {
            requestAnimationFrame(checkReady);
          }
        };
        checkReady();
      });
      if (!this.ownsCandidate(candidate)) return this.cancelCandidate(candidate);

      const vw = candidate.video.videoWidth;
      const vh = candidate.video.videoHeight;
      if (!(vw >= 2 && vh >= 2)) throw new Error('Camera frame is too small to sample.');
      debugLog(`PPG: Canvas size ${vw}x${vh}`);
      candidate.canvas = document.createElement('canvas');
      candidate.canvas.width = vw;
      candidate.canvas.height = vh;
      candidate.ctx = candidate.canvas.getContext('2d', { willReadFrequently: true });
      if (!candidate.ctx) throw new Error('Camera frame processing is unavailable.');

      if (useTorch) {
        candidate.torchEnabled = await this.enableTorchFor(candidate.stream, generation, candidate);
        if (!this.ownsCandidate(candidate)) return this.cancelCandidate(candidate);
      } else {
        debugLog('PPG: Torch disabled by user');
      }

      if (!this.ownsCandidate(candidate)) return this.cancelCandidate(candidate);
      if (tracks.some((track) => track.readyState === 'ended')) {
        throw new Error('The camera stopped during startup.');
      }
      this.pendingCandidate = null;
      this.stream = candidate.stream;
      this.video = candidate.video;
      this.canvas = candidate.canvas;
      this.ctx = candidate.ctx;
      this.torchEnabled = candidate.torchEnabled;
      this.setStatus('capturing');
      this.scheduleNextFrame();
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const hadCandidateStream = candidate.stream !== null;
      this.disposeCandidate(candidate);
      if (!this.ownsStart(generation)) {
        return sensorStartFailure('start-failed', 'Camera startup was cancelled.');
      }

      let message = error.message;
      let reason: SensorStartFailureReason = 'start-failed';
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        message = getPermissionDeniedMessage({ camera: 'denied', motion: 'unknown' })!;
        reason = 'permission-denied';
      } else if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
        message =
          'No camera was found on this device. Connect one, or take the reading on your phone.';
        reason = 'unavailable';
      } else if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
        message =
          'Camera is in use by another application. Please close other apps using the camera.';
        reason = 'device-busy';
      }
      this.setStatus('error');
      const reportedMessage =
        reason === 'start-failed' && hadCandidateStream
          ? `Unable to start camera preview. ${message}`
          : message;
      this.callbacks.onError?.(new Error(reportedMessage));
      return sensorStartFailure(reason, reportedMessage);
    }
  }

  private ownsStart(generation: number): boolean {
    return generation === this.startGeneration && this.status === 'initializing';
  }

  private ownsCandidate(candidate: CandidateCaptureResources): boolean {
    return this.pendingCandidate === candidate && this.ownsStart(candidate.generation);
  }

  private hasNewerNativeTorchOwner(generation: number): boolean {
    return (
      this.nativeTorchDesiredGeneration !== null && this.nativeTorchDesiredGeneration > generation
    );
  }

  private async disableNativeTorchForGeneration(generation: number): Promise<void> {
    try {
      await Torch.disable();
    } catch {
      return;
    }

    const desiredGeneration = this.nativeTorchDesiredGeneration;
    if (desiredGeneration === null || desiredGeneration <= generation) return;

    try {
      await Torch.enable();
    } catch {
      if (this.nativeTorchDesiredGeneration === desiredGeneration) {
        this.nativeTorchDesiredGeneration = null;
        this.torchEnabled = false;
        this.callbacks.onError?.(
          new Error(
            'Camera torch could not be restored after an interrupted camera operation. Restart the measurement.'
          )
        );
      }
      return;
    }

    if (this.nativeTorchDesiredGeneration !== desiredGeneration) {
      await this.disableNativeTorchForGeneration(desiredGeneration);
    }
  }

  private cancelCandidate(candidate: CandidateCaptureResources): SensorStartResult {
    this.disposeCandidate(candidate);
    return sensorStartFailure('start-failed', 'Camera startup was cancelled.');
  }

  private releaseStream(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
  }

  private disposeCandidate(candidate: CandidateCaptureResources): void {
    if (this.pendingCandidate === candidate) this.pendingCandidate = null;

    const stream = candidate.stream;
    candidate.stream = null;
    if (stream) this.releaseStream(stream);

    const video = candidate.video;
    candidate.video = null;
    if (video) {
      video.srcObject = null;
      video.parentNode?.removeChild(video);
    }

    candidate.canvas = null;
    candidate.ctx = null;

    if (
      candidate.nativeTorchRequested &&
      !candidate.nativeTorchDisableRequested &&
      Capacitor.isNativePlatform()
    ) {
      candidate.nativeTorchDisableRequested = true;
      if (this.nativeTorchDesiredGeneration === candidate.generation) {
        this.nativeTorchDesiredGeneration = null;
      }
      void this.disableNativeTorchForGeneration(candidate.generation);
    }
  }

  private scheduleNextFrame(generation = this.startGeneration): void {
    if (generation !== this.startGeneration || this.status !== 'capturing') return;
    if (this.video?.requestVideoFrameCallback) {
      this.videoFrameId = this.video.requestVideoFrameCallback((timestamp, metadata) => {
        this.captureFrame(timestamp, generation, metadata);
      });
      return;
    }
    this.animFrameId = requestAnimationFrame((timestamp) => {
      this.captureFrame(timestamp, generation);
    });
  }

  private lastRawValue: number = -1;
  private reacquiring: { previous: number; count: number } | null = null;
  private unchangedFrames = 0;
  private signalInterrupted = false;

  // Exposed for testing purposes
  public processSignalSample(value: number, timestamp: number): IBISample | null {
    if (invalidBrightness(value)) {
      this.reacquiring = null;
      return this.rejectSignalSample(timestamp);
    }

    // A new light level can still contain a pulse. Bound the change between
    // consecutive frames instead of requiring the whole waveform to fit a narrow band.
    if (this.lastRawValue > 0 && Math.abs(value - this.lastRawValue) > MAX_BRIGHTNESS_STEP) {
      const prior = this.reacquiring;
      const count =
        prior && Math.abs(value - prior.previous) <= REACQUISITION_MAX_STEP ? prior.count + 1 : 1;
      this.reacquiring = { previous: value, count };
      if (count < REACQUISITION_SAMPLES) return this.rejectSignalSample(timestamp);
    }
    this.reacquiring = null;

    // A step rings through the bandpass filter after the camera signal is flat.
    // Keep quantized troughs between real pulses but reject peaks on a plateau.
    this.unchangedFrames = value === this.lastRawValue ? this.unchangedFrames + 1 : 0;
    if (this.unchangedFrames >= MAX_BEAT_FRAMES) return this.rejectSignalSample(timestamp);

    // Start a fresh filter at the current light level. From zero, it would see a step far
    // larger than the pulse and miss the next few seconds of beats.
    if (this.signalInterrupted || this.lastRawValue < 0) this.bandpassFilter.settleAt(value);
    this.signalInterrupted = false;
    this.lastRawValue = value;

    const filtered = this.bandpassFilter.filter(value);

    // Keep the input as well, so a new filter can warm up on the same samples.
    this.lightBuffer.push(value);
    this.rawBuffer.push(filtered);
    if (this.rawBuffer.length > this.BUFFER_SIZE) {
      this.lightBuffer.shift();
      this.rawBuffer.shift();
    }

    this.callbacks.onRawSignal?.(filtered, timestamp);

    // Normalize the filtered signal to zero-mean, unit-variance over a rolling window.
    // This makes the peak detector work regardless of absolute signal amplitude.
    this.normBuffer.push(filtered);
    if (this.normBuffer.length > this.NORM_WINDOW) {
      this.normBuffer.shift();
    }

    let normalized = 0;
    const normLen = this.normBuffer.length;
    if (normLen >= 10) {
      let sum = 0;
      for (let i = 0; i < normLen; i++) {
        sum += this.normBuffer[i];
      }
      const mean = sum / normLen;
      let sqDiffSum = 0;
      for (let i = 0; i < normLen; i++) {
        const diff = this.normBuffer[i] - mean;
        sqDiffSum += diff * diff;
      }
      const std = Math.sqrt(sqDiffSum / normLen);
      normalized = std > 1e-8 ? (filtered - mean) / std : 0;
    }

    if (this.frameCount % 60 === 0 && this.frameCount > 0) {
      debugLog(
        `PPG signal: raw=${value.toFixed(1)} filtered=${filtered.toFixed(4)} normalized=${normalized.toFixed(3)} bufLen=${this.rawBuffer.length}`
      );
    }

    const peak = this.peakDetector.addSample(normalized, timestamp);

    let ibiSample: IBISample | null = null;

    if (peak !== null && this.unchangedFrames < MIN_BEAT_FRAMES) {
      const peakTimestamp = peak.timestamp ?? timestamp;

      if (this.lastPeakTimestamp !== null) {
        const interval = peakTimestamp - this.lastPeakTimestamp;

        // Ignore a secondary crest within the 400 ms refractory period. Moving
        // the origin to it would shorten every subsequent interval.
        if (interval < 400) return null;
        if (interval <= 1500) {
          if (this.signalQuality === 0 && this.rawBuffer.length >= this.QUALITY_CHECK_INTERVAL) {
            this.updateSignalQuality();
          }
          ibiSample = {
            timestamp: peakTimestamp,
            interval,
            quality: this.signalQuality,
            provenance: { source: 'ppg', method: 'peak-detected' },
          };
          this.callbacks.onIBI?.(ibiSample);

          this.recentIBIsMs.push(interval);
          if (this.recentIBIsMs.length > 10) {
            this.recentIBIsMs.shift();
          }
        }
      }

      this.lastPeakTimestamp = peakTimestamp;
    }

    return ibiSample;
  }

  private rejectSignalSample(timestamp: number): null {
    this.interruptSignal();
    this.callbacks.onRawSignal?.(0, timestamp);
    return null;
  }

  private interruptSignal(): void {
    if (!this.signalInterrupted) {
      this.signalInterrupted = true;
      this.lastPeakTimestamp = null;
      this.peakDetector.reset();
      this.bandpassFilter.reset();
      this.lightBuffer = [];
      this.rawBuffer = [];
      this.normBuffer = [];
      this.recentIBIsMs = [];
      if (this.signalQuality !== 0) {
        this.signalQuality = 0;
        this.callbacks.onQualityChange?.(0);
      }
    }
  }

  /**
   * Autocorrelation-based heart rate estimation.
   * Finds the dominant periodicity in the filtered signal without needing
   * explicit peak detection. Works even with weak, noisy PPG signals.
   *
   * Called every 5 seconds as a fallback when peak detection hasn't found enough beats.
   */
  private estimateHRFromAutocorrelation(): HeartRateEstimate | null {
    // Need at least 5 seconds of data (150 samples at 30fps)
    if (this.rawBuffer.length < 150) return null;

    const result = estimateHeartRateByAutocorrelation(this.rawBuffer.slice(-150), {
      sampleRateHz: this.SAMPLE_RATE,
      minBpm: 40,
      maxBpm: 180,
      minCorrelation: 0.3,
    });

    if (!result) {
      if (this.frameCount % 150 === 0) {
        debugLog('PPG autocorr: correlation too weak');
      }
      return null;
    }

    debugLog(
      `PPG autocorr: HR=${result.bpm.toFixed(1)} BPM (lag=${result.lag}, corr=${result.correlation.toFixed(3)}, interval=${result.intervalMs.toFixed(0)}ms)`
    );

    const estimate: HeartRateEstimate = {
      timestamp: performance.now(),
      bpm: result.bpm,
      quality: Math.min(1, result.correlation), // correlation strength as quality
      source: 'ppg',
      method: 'autocorrelation-estimate',
    };
    this.callbacks.onHeartRateEstimate?.(estimate);

    return estimate;
  }

  /**
   * Update the adaptive bandpass filter based on estimated heart rate.
   * Called every ADAPTIVE_FILTER_INTERVAL frames (~10 seconds at 30fps).
   *
   * Aboy++-inspired: narrows the passband around the actual heart rate
   * to reject more motion and ambient noise.
   */
  private updateAdaptiveFilter(): void {
    if (this.recentIBIsMs.length < 3) {
      // Not enough data — revert to defaults if we drifted
      if (
        this.currentLowCut !== DEFAULT_LOW_CUT_HZ ||
        this.currentHighCut !== DEFAULT_HIGH_CUT_HZ
      ) {
        this.replaceFilter(DEFAULT_LOW_CUT_HZ, DEFAULT_HIGH_CUT_HZ, DEFAULT_FILTER_ORDER);
      }
      return;
    }

    const meanIBI = this.recentIBIsMs.reduce((sum, v) => sum + v, 0) / this.recentIBIsMs.length;
    const hrHz = 1000 / meanIBI; // convert ms to Hz

    const newLowCut = Math.max(DEFAULT_LOW_CUT_HZ, hrHz * 0.5);
    const newHighCut = Math.min(DEFAULT_HIGH_CUT_HZ, hrHz * 2.5);

    // Only rebuild on a sustained heart-rate shift; normal RSA and mild drift must
    // not repeatedly reset the peak timeline and drop coverage below trend thresholds.
    if (
      Math.abs(newLowCut - this.currentLowCut) > ADAPTIVE_CUTOFF_HYSTERESIS_HZ ||
      Math.abs(newHighCut - this.currentHighCut) > ADAPTIVE_CUTOFF_HYSTERESIS_HZ
    ) {
      this.replaceFilter(newLowCut, newHighCut, ADAPTIVE_FILTER_ORDER);
    }
  }

  /**
   * Refilter the bounded light history without emitting any samples. The previous
   * peak candidate and its timing belong to the old filter's group delay.
   */
  private replaceFilter(lowCut: number, highCut: number, order: number): void {
    this.currentLowCut = lowCut;
    this.currentHighCut = highCut;
    this.bandpassFilter = createBandpassFilter(lowCut, highCut, this.SAMPLE_RATE, order);
    if (this.lightBuffer.length) {
      this.bandpassFilter.settleAt(this.lightBuffer[0]);
      this.rawBuffer = this.lightBuffer.map((value) => this.bandpassFilter.filter(value));
      this.normBuffer = this.rawBuffer.slice(-this.NORM_WINDOW);
    }
    this.peakDetector.reset();
    this.lastPeakTimestamp = null;
  }

  private captureFrame(
    timestamp: number,
    generation = this.startGeneration,
    metadata?: VideoFrameCallbackMetadata
  ): void {
    if (this.status !== 'capturing' || generation !== this.startGeneration) return;

    if (!this.video || !this.canvas || !this.ctx || this.video.readyState < 2) {
      this.scheduleNextFrame(generation);
      return;
    }

    // A live stream's currentTime can advance between frames or stay at zero.
    // Without video callbacks, read at most once per absolute 30 Hz slot and
    // skip already-read frames when the browser supplies a decoded frame count.
    const frameNumber =
      metadata?.presentedFrames ?? this.video.getVideoPlaybackQuality?.().totalVideoFrames;
    let time: number;
    if (metadata && Number.isFinite(metadata.mediaTime)) {
      const mediaMs = metadata.mediaTime * 1000;
      if (mediaMs > 0) {
        this.cameraOriginMs ??= timestamp - mediaMs;
        time = this.cameraOriginMs + mediaMs;
      } else {
        time = timestamp;
      }
    } else {
      time = Math.floor(timestamp / this.FRAME_INTERVAL_MS + 1e-6) * this.FRAME_INTERVAL_MS;
    }
    if (
      (frameNumber && frameNumber === this.lastFrameNumber) ||
      (this.previousFrame && time <= this.previousFrame.time)
    ) {
      this.scheduleNextFrame(generation);
      return;
    }
    this.lastFrameNumber = frameNumber;

    const roiX = Math.floor(this.canvas.width * 0.25);
    const roiY = Math.floor(this.canvas.height * 0.25);
    const roiW = Math.floor(this.canvas.width * 0.5);
    const roiH = Math.floor(this.canvas.height * 0.5);
    let pixels: Uint8ClampedArray;
    try {
      this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
      pixels = this.ctx.getImageData(roiX, roiY, roiW, roiH).data;
    } catch {
      this.finishCapture(new Error('Cannot read the camera image. Please restart the reading.'));
      return;
    }

    let redSum = 0;
    let greenSum = 0;
    const pixelCount = roiW * roiH;
    for (let i = 0; i < pixels.length; i += 4) {
      redSum += pixels[i]; // red channel
      greenSum += pixels[i + 1]; // green channel
    }
    const redAvg = redSum / pixelCount;
    const greenAvg = greenSum / pixelCount;

    if (this.frameCount > 0 && this.frameCount % 60 === 0) {
      debugLog(
        `PPG frame ${this.frameCount}: R=${redAvg.toFixed(1)} G=${greenAvg.toFixed(1)} readyState=${this.video.readyState} torch=${this.torchEnabled}`
      );
    }

    // Prefer red. With a flash over the finger, green can fall to zero.
    const primarySignal =
      invalidBrightness(redAvg) && !invalidBrightness(greenAvg) ? greenAvg : redAvg;
    this.resampleFrame(primarySignal, time);
    this.scheduleNextFrame(generation);
  }

  /** The filters, peak distances, and quality windows all operate at 30 Hz. */
  private resampleFrame(value: number, time: number): void {
    const previous = this.previousFrame;
    // Even a frame between 30 Hz slots can break continuity. Never interpolate
    // across saturation, a displaced finger or an interruption.
    if (invalidBrightness(value)) {
      this.previousFrame = null;
      this.processFrameSample(value, time);
      return;
    }
    this.previousFrame = { time, value };
    if (
      !previous ||
      time - previous.time > 3 * this.FRAME_INTERVAL_MS ||
      Math.abs(value - previous.value) > MAX_BRIGHTNESS_STEP
    ) {
      if (previous) {
        this.reacquiring = null;
        this.interruptSignal();
      }
      this.nextSampleTime = time;
    }

    while (this.nextSampleTime <= time + 1e-6) {
      const at = this.nextSampleTime;
      this.nextSampleTime += this.FRAME_INTERVAL_MS;
      const sample =
        previous && at < time - 1e-6
          ? previous.value +
            ((value - previous.value) * (at - previous.time)) / (time - previous.time)
          : value;
      this.processFrameSample(sample, at);
    }
  }

  private processFrameSample(value: number, timestamp: number): void {
    this.processSignalSample(value, timestamp);

    this.frameCount++;
    this.adaptiveFilterFrameCount++;

    if (this.adaptiveFilterFrameCount >= this.ADAPTIVE_FILTER_INTERVAL) {
      this.updateAdaptiveFilter();
      this.adaptiveFilterFrameCount = 0;
    }

    if (this.frameCount % this.QUALITY_CHECK_INTERVAL === 0 && this.rawBuffer.length >= 30) {
      this.updateSignalQuality();
    }

    // Autocorrelation fallback: every 5 seconds, if peak detection hasn't found
    // enough beats, use autocorrelation to estimate HR from the filtered signal.
    // This works even with very weak PPG signals where peaks are too small to detect.
    if (this.frameCount > 0 && this.frameCount % 150 === 0 && this.recentIBIsMs.length < 3) {
      this.estimateHRFromAutocorrelation();
    }
  }

  private updateSignalQuality(): void {
    if (this.rawBuffer.length < 2) return;

    const peaks = detectPeaks(this.rawBuffer, {
      minPeakDistance: this.MIN_PEAK_DISTANCE_SAMPLES,
      thresholdFactor: 0.3,
      adaptiveWindow: 30,
    });

    const quality = assessSignalQuality(this.rawBuffer, peaks);

    if (quality !== this.signalQuality) {
      this.signalQuality = quality;
      this.callbacks.onQualityChange?.(quality);
    }
  }

  public stop(): void {
    this.finishCapture();
  }

  private finishCapture(error?: Error): void {
    if (
      this.status === 'idle' &&
      this.pendingStartPromise === null &&
      this.pendingCandidate === null
    ) {
      return;
    }
    this.startGeneration += 1;
    this.cancelStart?.(error?.message ?? 'Camera startup was cancelled.');
    this.cancelStart = null;
    this.pendingStartPromise = null;

    if (this.pendingCandidate) {
      this.disposeCandidate(this.pendingCandidate);
    }

    if (this.videoFrameId !== null) {
      this.video?.cancelVideoFrameCallback(this.videoFrameId);
      this.videoFrameId = null;
    }
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }

    void this.disableTorch();

    if (this.stream) {
      this.releaseStream(this.stream);
      this.stream = null;
    }

    if (this.video) {
      this.video.srcObject = null;
      if (this.video.parentNode) {
        this.video.parentNode.removeChild(this.video);
      }
      this.video = null;
    }
    this.canvas = null;
    this.ctx = null;

    this.resetSignal();
    this.setStatus(error ? 'error' : 'idle');
    if (error) this.callbacks.onError?.(error);
  }

  private resetSignal(): void {
    this.lightBuffer = [];
    this.rawBuffer = [];
    this.normBuffer = [];
    this.lastRawValue = -1;
    this.reacquiring = null;
    this.unchangedFrames = 0;
    this.signalInterrupted = false;
    this.lastPeakTimestamp = null;
    this.frameCount = 0;
    this.cameraOriginMs = null;
    this.lastFrameNumber = 0;
    this.previousFrame = null;
    this.adaptiveFilterFrameCount = 0;
    this.recentIBIsMs = [];
    this.currentLowCut = DEFAULT_LOW_CUT_HZ;
    this.currentHighCut = DEFAULT_HIGH_CUT_HZ;
    this.signalQuality = 0;
    this.torchEnabled = false;
    this.bandpassFilter = this.createDefaultBandpassFilter();
    this.peakDetector.reset();
  }
}

export const ppgService = new PPGService();
