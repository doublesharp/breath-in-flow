/**
 * Chest motion sensing uses the gravity-aligned axis, 2–25 Hz filtering,
 * a smoothed Hilbert envelope and waveform matching.
 *
 * Event timestamps track elapsed time. The nominal interval sets the filter
 * sample rate, but it cannot account for events missed by the WebView.
 */

import {
  createHighpassFilter,
  createLowpassFilter,
  StreamingPeakDetector,
  assessIBIQuality,
  median,
  standardDeviation,
  type HeartRateEstimate,
  type IBISample,
  type SOSFilter,
} from '@breath-in-flow/shared';
import { Capacitor } from '@capacitor/core';
import { Motion } from '@capacitor/motion';
import { AdaptiveMotionGate } from './adaptiveMotionGate';
import { getIosMotionPermissionRequester, getPermissionDeniedMessage } from './permissionService';
import {
  estimateHeartRateByAutocorrelation,
  sensorStartFailure,
  type SensorCallbacks,
  type SensorStartResult,
  type SensorStatus,
} from './sensorTypes';

export type SCGStatus = SensorStatus;

type MotionSample = Pick<
  DeviceMotionEvent,
  'acceleration' | 'accelerationIncludingGravity' | 'interval'
> & {
  timeStamp?: number;
};

export type SCGCallbacks = SensorCallbacks;

/** Assumed sample rate used until the real rate is measured. */
const DEFAULT_SAMPLE_RATE_HZ = 100;

/** Number of initial events used to estimate the device sample rate. */
const RATE_ESTIMATION_EVENTS = 10;

/**
 * High-pass cutoff: removes baseline drift and gravity.
 * Lowered from 5 Hz to 2 Hz because the Capacitor Motion plugin quantizes
 * acceleration to 0.1 m/s² resolution — we need to preserve more of the
 * cardiac signal (fundamental at ~1-2 Hz) to detect peaks from the quantized data.
 * Breathing (~0.2-0.4 Hz) is still removed.
 */
const HP_CUTOFF_HZ = 2;

/** Low-pass cutoff: removes high-frequency electronic noise. */
const LP_CUTOFF_HZ = 25;

/** Hilbert FIR half-length N (total taps = 2N+1 = 17). */
const HILBERT_N = 8;
const HILBERT_TAPS = 2 * HILBERT_N + 1;

/**
 * Precomputed 17-tap discrete Hilbert FIR coefficients with Hanning window:
 * h[n] = 2/(π*(n-N)) for odd (n-N), 0 for even (n-N).
 */
const HILBERT_COEFFS = Float64Array.from({ length: HILBERT_TAPS }, (_, n) => {
  const k = n - HILBERT_N;
  if (k === 0 || k % 2 === 0) return 0;
  const hanning = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (2 * HILBERT_N)));
  return (2 / (Math.PI * k)) * hanning;
});

/**
 * A short moving average merges the ringing from one sharp transient
 * into a single candidate peak.
 */
const ENVELOPE_SMOOTH_SECONDS = 0.15;

/** Maximum plausible heart rate (limits minimum peak distance in samples). */
const MAX_HEART_RATE_BPM = 200;

/** Time without a detected peak before quality is zeroed (ms). */
const NO_PEAK_TIMEOUT_MS = 3000;

/** Minimum number of recent IBI samples before running quality assessment. */
const MIN_IBI_FOR_QUALITY = 3;

/** Number of recent IBI intervals kept for quality assessment. */
const MAX_RECENT_IBIS = 20;

/** Warn if the detected sample rate is below this value. */
const MIN_RECOMMENDED_SAMPLE_RATE_HZ = 50;

const SCG_DEBUG = import.meta.env.DEV && import.meta.env.VITE_SCG_DEBUG === 'true';

const MOTION_READY_TIMEOUT_MS = 2000;
const AXIS_WINDOW = 30;

class SCGService {
  private status: SCGStatus = 'idle';
  private callbacks: SCGCallbacks = {};

  private hpFilter: SOSFilter | null = null;
  private lpFilter: SOSFilter | null = null;
  private peakDetector: StreamingPeakDetector | null = null;

  private sampleRateHz: number = DEFAULT_SAMPLE_RATE_HZ;
  private rateEstimationTimestamps: number[] = [];
  private rateEstimated = false;

  // Elapsed time relative to performance.now() at capture start.
  private elapsedMs: number = 0;
  private measurementStartMonotonicMs: number = 0;
  private lastSignal: { value: number; time: number } | null = null;

  // Circular buffer for Hilbert FIR delay line
  private readonly hilbertBuffer = new Float64Array(HILBERT_TAPS);
  private hilbertHead = 0;
  private hilbertCount = 0;

  // Envelope smoothing (O(1) ring buffer + running sum post-Hilbert)
  private envelopeSmoothSamples: number = Math.round(
    DEFAULT_SAMPLE_RATE_HZ * ENVELOPE_SMOOTH_SECONDS
  );
  private envelopeBuffer = new Float64Array(
    Math.round(DEFAULT_SAMPLE_RATE_HZ * ENVELOPE_SMOOTH_SECONDS)
  );
  private envelopeHead = 0;
  private envelopeCount = 0;
  private envelopeSum = 0;

  private lastPeakElapsedMs: number | null = null;
  private lastPeakDetectionElapsedMs: number | null = null;
  private lastAutocorrElapsedMs: number | null = null;
  private recentIBIs: number[] = [];
  private sampleCount: number = 0;

  private template: number[] | null = null;
  private readonly TEMPLATE_UPDATE_INTERVAL = 20;
  private readonly TEMPLATE_NCC_THRESHOLD = 0.5;
  private TEMPLATE_WINDOW_SAMPLES: number = Math.round(DEFAULT_SAMPLE_RATE_HZ * 0.1); // ±100ms

  private filteredHistory: number[] = [];
  // Must be large enough for autocorrelation (5+ seconds of data)
  private filteredHistoryMaxLen: number = Math.round(DEFAULT_SAMPLE_RATE_HZ * 6);

  private detectedPeakSampleIndices: number[] = [];
  private peakCount = 0;
  private sampleIndex: number = 0;
  private peakDetectorStartSampleIndex = 0;
  private pendingPeaks: Array<{ index: number; timestamp: number }> = [];

  private currentQuality = 0;
  private motionGate = new AdaptiveMotionGate();

  private boundHandleMotion: ((event: DeviceMotionEvent) => void) | null = null;
  private capacitorListenerId: { remove: () => Promise<void> } | null = null;
  private startGeneration = 0;
  private pendingStartPromise: Promise<SensorStartResult> | null = null;
  private cancelStart: (() => void) | null = null;

  public setCallbacks(callbacks: SCGCallbacks): void {
    this.callbacks = callbacks;
  }

  public getStatus(): SCGStatus {
    return this.status;
  }

  public getQuality(): number {
    return this.currentQuality;
  }

  public start(): Promise<SensorStartResult> {
    if (this.pendingStartPromise) return this.pendingStartPromise;
    if (this.status === 'capturing') return Promise.resolve({ ok: true });

    const generation = ++this.startGeneration;
    this.setStatus('initializing');
    this.resetInternals();
    const cancelled = new Promise<SensorStartResult>((resolve) => {
      this.cancelStart = () =>
        resolve(sensorStartFailure('start-failed', 'Motion startup was cancelled.'));
    });
    const pending = Promise.race([this.startCapture(generation), cancelled]).finally(() => {
      if (this.pendingStartPromise === pending) {
        this.pendingStartPromise = null;
        this.cancelStart = null;
      }
    });
    this.pendingStartPromise = pending;
    return pending;
  }

  private async startCapture(generation: number): Promise<SensorStartResult> {
    const cancelled = () => sensorStartFailure('start-failed', 'Motion startup was cancelled.');
    if (generation !== this.startGeneration) return cancelled();

    // Capacitor Motion also depends on WebView events. Registering a listener
    // alone can succeed on devices with no usable motion stream.
    if (typeof DeviceMotionEvent === 'undefined') {
      const message = 'Motion sensor not available. This device may not have an accelerometer.';
      this.emitError(new Error(message));
      return sensorStartFailure('unavailable', message);
    }

    let confirm!: (available: boolean) => void;
    const firstSample = new Promise<boolean>((resolve) => (confirm = resolve));
    const onMotion = (event: MotionSample) => {
      if (generation !== this.startGeneration) return;
      if (this.status === 'capturing') {
        this.handleMotion(event);
      } else if (this.status === 'initializing') {
        const acc = event.accelerationIncludingGravity ?? event.acceleration;
        if (acc && [acc.x, acc.y, acc.z].some(Number.isFinite)) confirm(true);
      }
    };

    if (Capacitor.isNativePlatform()) {
      try {
        const listener = await Motion.addListener('accel', onMotion);
        if (generation !== this.startGeneration) {
          await listener.remove();
          return cancelled();
        }
        this.capacitorListenerId = listener;
      } catch (err) {
        if (generation !== this.startGeneration) return cancelled();
        console.warn('SCG: Capacitor Motion failed, falling back to web API:', err);
      }
    }

    if (!this.capacitorListenerId) {
      // iOS 13+ requires explicit permission
      const requestIosPermission = getIosMotionPermissionRequester();
      if (requestIosPermission) {
        try {
          const permission = await requestIosPermission();
          if (generation !== this.startGeneration) return cancelled();
          if (permission !== 'granted') {
            const message = getPermissionDeniedMessage({ camera: 'unknown', motion: 'denied' })!;
            this.emitError(new Error(message));
            return sensorStartFailure('permission-denied', message);
          }
        } catch (err) {
          if (generation !== this.startGeneration) return cancelled();
          const message = `Failed to request motion permission: ${
            err instanceof Error ? err.message : String(err)
          }`;
          this.emitError(new Error(message));
          return sensorStartFailure('start-failed', message);
        }
      }

      try {
        window.addEventListener('devicemotion', onMotion);
        this.boundHandleMotion = onMotion;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.emitError(new Error(message));
        return sensorStartFailure('start-failed', message);
      }
    }

    const timeout = setTimeout(() => confirm(false), MOTION_READY_TIMEOUT_MS);
    this.cancelStart = () => confirm(false);
    const available = await firstSample;
    clearTimeout(timeout);
    if (generation !== this.startGeneration) return cancelled();
    if (!available) {
      this.removeListeners();
      const message = 'No motion samples received. Check sensor access or try the camera.';
      this.emitError(new Error(message));
      return sensorStartFailure('unavailable', message);
    }
    this.setStatus('capturing');
    return { ok: true };
  }

  public stop(): void {
    this.startGeneration++;
    this.cancelStart?.();
    this.cancelStart = null;
    this.pendingStartPromise = null;
    this.removeListeners();
    this.resetInternals();
    this.setStatus('idle');
  }

  private removeListeners(): void {
    if (this.capacitorListenerId) {
      void this.capacitorListenerId
        .remove()
        .catch((err) => console.warn('Motion listener cleanup failed', err));
      this.capacitorListenerId = null;
    }
    if (typeof window !== 'undefined' && this.boundHandleMotion) {
      window.removeEventListener('devicemotion', this.boundHandleMotion);
      this.boundHandleMotion = null;
    }
  }

  /** Called for every DeviceMotionEvent from the accelerometer. */
  private handleMotion(event: MotionSample): void {
    if (this.sampleCount < 3) {
      const acc = event.accelerationIncludingGravity || event.acceleration;
      const mag = acc ? Math.sqrt((acc.x ?? 0) ** 2 + (acc.y ?? 0) ** 2 + (acc.z ?? 0) ** 2) : 0;
      this.debug(
        `SCG event #${this.sampleCount}: x=${acc?.x?.toFixed(3)} y=${acc?.y?.toFixed(3)} z=${acc?.z?.toFixed(3)} mag=${mag.toFixed(3)} interval=${event.interval}`
      );
    }

    // A plugin may omit the browser timestamp or use the Unix epoch.
    const arrivalMs = performance.now();
    const timestamp = event.timeStamp && event.timeStamp <= arrivalMs ? event.timeStamp : arrivalMs;
    const elapsed = timestamp - this.measurementStartMonotonicMs;
    const delta = elapsed - this.elapsedMs;
    if (elapsed < 0 || (this.sampleCount > 0 && delta <= 0)) return;
    this.elapsedMs = elapsed;
    this.sampleCount++;

    const magnitude = this.getAccelerationMagnitude(event);
    if (magnitude === null) return;
    const motionDecision = this.motionGate.addSample(magnitude, this.elapsedMs);
    if (!motionDecision.accepted) {
      this.updateQuality(0);
      return;
    }

    const z = this.extractSignal(event);
    if (z === null) return;

    if (!this.rateEstimated) {
      this.rateEstimationTimestamps.push(timestamp);
      if (this.rateEstimationTimestamps.length > RATE_ESTIMATION_EVENTS) {
        this.rateEstimationTimestamps.shift();
      }

      const rateFromInterval = 1000 / event.interval;
      if (rateFromInterval >= 10 && rateFromInterval <= 1000) {
        this.applySampleRate(rateFromInterval, z);
      } else if (this.rateEstimationTimestamps.length >= RATE_ESTIMATION_EVENTS) {
        this.estimateSampleRateFromWallClock(z);
      }
    }

    this.callbacks.onRawSignal?.(z, timestamp);

    // Ensure filters exist (lazy init in case rate wasn't known at start)
    if (!this.hpFilter || !this.lpFilter || !this.peakDetector) {
      this.rebuildFiltersAndDetector();
      this.hpFilter!.settleAt(z);
    }

    // Hold the previous value across one missing sample to keep the filter delay
    // stable. Interpolating toward a sharp impulse shifts its onset earlier.
    // A longer interruption breaks continuity and cannot form a beat interval.
    const period = 1000 / this.sampleRateHz;
    const gap = this.rateEstimated && this.lastSignal ? elapsed - this.lastSignal.time : 0;
    if (gap > 2.5 * period) {
      this.sampleCount = 1;
      this.resetSignalPipeline(z);
      this.updateQuality(0);
    } else if (this.lastSignal && gap >= 1.5 * period) {
      this.processSignal(this.lastSignal.value, elapsed - gap / 2);
    }
    this.lastSignal = { value: z, time: elapsed };
    this.processSignal(z, elapsed);
  }

  private processSignal(z: number, sampleTime: number): void {
    const afterHP = this.hpFilter!.filter(z);
    const filtered = this.lpFilter!.filter(afterHP);

    this.filteredHistory.push(filtered);
    if (this.filteredHistory.length > this.filteredHistoryMaxLen) {
      this.filteredHistory.shift();
    }
    this.sampleIndex++;

    const instantEnvelope = this.hilbertEnvelope(filtered);

    if (this.envelopeCount < this.envelopeSmoothSamples) {
      const slot = (this.envelopeHead + this.envelopeCount) % this.envelopeSmoothSamples;
      this.envelopeBuffer[slot] = instantEnvelope;
      this.envelopeSum += instantEnvelope;
      this.envelopeCount++;
    } else {
      this.envelopeSum += instantEnvelope - this.envelopeBuffer[this.envelopeHead];
      this.envelopeBuffer[this.envelopeHead] = instantEnvelope;
      this.envelopeHead++;
      if (this.envelopeHead === this.envelopeSmoothSamples) this.envelopeHead = 0;
    }
    const envelope = Math.max(0, this.envelopeSum) / this.envelopeCount;

    const peak = this.peakDetector!.addSample(envelope, sampleTime);

    if (peak) {
      this.pendingPeaks.push({
        index: this.peakDetectorStartSampleIndex + peak.index,
        timestamp: peak.timestamp ?? sampleTime,
      });
    }

    // A streaming candidate refers to the previous sample. Wait until its
    // trailing template window has arrived before accepting or rejecting it.
    const envelopeDelay = this.getEnvelopeDelaySamples();
    while (
      this.pendingPeaks.length > 0 &&
      this.pendingPeaks[0].index - envelopeDelay + this.TEMPLATE_WINDOW_SAMPLES < this.sampleIndex
    ) {
      const { index: peakSampleIndex, timestamp: peakElapsedMs } = this.pendingPeaks.shift()!;

      const accepted = this.validatePeakWithTemplate(peakSampleIndex);

      if (accepted) {
        if (this.lastPeakElapsedMs !== null && peakElapsedMs - this.lastPeakElapsedMs < 400)
          continue;
        this.lastPeakDetectionElapsedMs = peakElapsedMs;
        this.detectedPeakSampleIndices.push(peakSampleIndex);
        if (this.detectedPeakSampleIndices.length > 5) this.detectedPeakSampleIndices.shift();
        this.peakCount++;

        if (this.lastPeakElapsedMs !== null) {
          const ibi = peakElapsedMs - this.lastPeakElapsedMs;

          if (ibi <= 1500) {
            this.recentIBIs.push(ibi);
            if (this.recentIBIs.length > MAX_RECENT_IBIS) {
              this.recentIBIs.shift();
            }

            const quality = this.computeQuality();
            this.updateQuality(quality);

            const sample: IBISample = {
              timestamp: this.toMonotonicTimestamp(peakElapsedMs),
              interval: ibi,
              quality,
              provenance: { source: 'scg', method: 'peak-detected' },
            };
            this.callbacks.onIBI?.(sample);
          }
        }

        this.lastPeakElapsedMs = peakElapsedMs;

        if (this.peakCount === 5 || this.peakCount % this.TEMPLATE_UPDATE_INTERVAL === 0) {
          this.rebuildTemplate();
        }
      }
    }

    // The periodic checks below run once per received event.
    if (sampleTime !== this.elapsedMs) return;

    // The quantized 0.1 m/s² accelerometer data may not produce detectable peaks
    // but still contains periodic heartbeat information in the timing of the 0.1 jumps.
    const autocorrInterval = Math.max(1, Math.round(this.sampleRateHz * 3)); // Every 3 seconds
    const peakDetectionStale =
      this.lastPeakDetectionElapsedMs === null ||
      this.elapsedMs - this.lastPeakDetectionElapsedMs > NO_PEAK_TIMEOUT_MS;
    if (this.sampleCount > 0 && this.sampleCount % autocorrInterval === 0 && peakDetectionStale) {
      this.estimateHRFromAutocorrelation();
    }

    const lastCardiacActivityMs = Math.max(
      this.lastPeakDetectionElapsedMs ?? -Infinity,
      this.lastAutocorrElapsedMs ?? -Infinity
    );
    if (
      Number.isFinite(lastCardiacActivityMs) &&
      this.elapsedMs - lastCardiacActivityMs > NO_PEAK_TIMEOUT_MS
    ) {
      this.updateQuality(0);
    }

    if (SCG_DEBUG && this.sampleCount % Math.round(this.sampleRateHz * 2) < 1) {
      const recentFiltered = this.filteredHistory.slice(-Math.round(this.sampleRateHz * 0.5));
      const filteredVariance =
        recentFiltered.length > 1 ? standardDeviation(recentFiltered) ** 2 : 0;
      this.debug(
        `SCG: fltVar=${filteredVariance.toFixed(4)} flt=${filtered.toFixed(4)} env=${instantEnvelope.toFixed(4)} z=${z.toFixed(1)} peaks=${this.recentIBIs.length} q=${this.currentQuality.toFixed(2)} n=${this.sampleCount}`
      );
    }

    // Set quality to moderate while acquiring before any heartbeat has been detected.
    if (
      this.sampleCount > 20 &&
      this.currentQuality === 0 &&
      this.lastPeakDetectionElapsedMs === null &&
      this.lastAutocorrElapsedMs === null
    ) {
      this.updateQuality(0.3);
    }
  }

  /**
   * Computes the Hilbert-transform envelope of the incoming sample stream.
   *
   * Uses a causal 17-tap FIR discrete Hilbert transformer (N=8) windowed with
   * a Hanning window.  The envelope at each sample is:
   *   envelope[n] = sqrt(x[n-N]² + xHilbert[n]²)
   *
   * @param sample - latest filtered sample
   * @returns instantaneous envelope amplitude
   */
  private hilbertEnvelope(sample: number): number {
    if (this.hilbertCount < HILBERT_TAPS) {
      const slot = (this.hilbertHead + this.hilbertCount) % HILBERT_TAPS;
      this.hilbertBuffer[slot] = sample;
      this.hilbertCount++;
      if (this.hilbertCount < HILBERT_TAPS) {
        return Math.abs(sample);
      }
    } else {
      this.hilbertBuffer[this.hilbertHead] = sample;
      this.hilbertHead++;
      if (this.hilbertHead === HILBERT_TAPS) this.hilbertHead = 0;
    }

    // Apply only non-zero odd taps of the Hilbert FIR for the quadrature component.
    let quadrature = 0;
    for (let k = 1; k < HILBERT_TAPS; k += 2) {
      const slot = this.hilbertHead + k;
      const sampleAtK = this.hilbertBuffer[slot >= HILBERT_TAPS ? slot - HILBERT_TAPS : slot];
      quadrature += HILBERT_COEFFS[k] * sampleAtK;
    }

    // The in-phase component is delayed by N samples to match Hilbert latency
    const midSlot = this.hilbertHead + HILBERT_N;
    const inPhase = this.hilbertBuffer[midSlot >= HILBERT_TAPS ? midSlot - HILBERT_TAPS : midSlot];

    return Math.sqrt(inPhase * inPhase + quadrature * quadrature);
  }

  /**
   * Compute the normalised cross-correlation between two equal-length vectors.
   * Returns a value in [-1, 1]; negative means anti-correlated.
   */
  private normalizedCrossCorrelation(a: number[], b: number[]): number {
    if (a.length !== b.length || a.length === 0) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA * normB);
    return denom > 1e-12 ? dot / denom : 0;
  }

  private rebuildTemplate(): void {
    const W = this.TEMPLATE_WINDOW_SAMPLES;
    const segments: number[][] = [];

    for (const peakIdx of this.detectedPeakSampleIndices) {
      const segment = this.extractSegmentAroundSample(peakIdx, W);
      if (segment === null) continue;
      const norm = Math.sqrt(segment.reduce((sum, value) => sum + value * value, 0));
      if (norm > 1e-12) segments.push(segment.map((value) => value / norm));
    }

    if (segments.length === 0) return;

    const len = segments[0].length;
    const avg = new Array(len).fill(0);
    // NCC compares shape independently of amplitude. Give each beat equal
    // weight so a large startup transient cannot dominate the learned shape.
    for (const seg of segments) {
      for (let i = 0; i < len; i++) {
        avg[i] += seg[i] / segments.length;
      }
    }
    this.template = avg;
  }

  /**
   * Combined group delay (in samples) introduced between `filteredHistory` and
   * the smoothed Hilbert envelope peak used by the peak detector.
   */
  private getEnvelopeDelaySamples(): number {
    const hilbertDelay = this.hilbertCount >= HILBERT_TAPS ? HILBERT_N : 0;
    return hilbertDelay + Math.floor((this.envelopeSmoothSamples - 1) / 2);
  }

  /**
   * Extract a ±W sample window from filteredHistory centred on the cardiac complex
   * corresponding to `peakSampleIdx` (compensating for Hilbert + envelope lag).
   * Returns null if insufficient history is available.
   */
  private extractSegmentAroundSample(peakSampleIdx: number, W: number): number[] | null {
    // filteredHistory holds the last filteredHistoryMaxLen samples.
    // The most recent sample is at sampleIndex - 1.
    const centerIdx = peakSampleIdx - this.getEnvelopeDelaySamples();
    const oldestAvailable = this.sampleIndex - this.filteredHistory.length;
    const startIdx = centerIdx - W;
    const endIdx = centerIdx + W;

    if (startIdx < oldestAvailable || endIdx >= this.sampleIndex) return null;

    const result: number[] = [];
    for (let idx = startIdx; idx <= endIdx; idx++) {
      const histPos = idx - oldestAvailable;
      result.push(this.filteredHistory[histPos]);
    }
    return result;
  }

  /**
   * Validate a candidate peak against the current template.
   * Returns true if the peak should be accepted (no template yet → always accept).
   */
  private validatePeakWithTemplate(peakSampleIdx: number): boolean {
    if (this.template === null) return true;

    const W = this.TEMPLATE_WINDOW_SAMPLES;
    const segment = this.extractSegmentAroundSample(peakSampleIdx, W);
    if (segment === null) return false;

    const ncc = this.normalizedCrossCorrelation(this.template, segment);
    return ncc >= this.TEMPLATE_NCC_THRESHOLD;
  }

  private axisCalibrated = false;
  private bestAxis: 'x' | 'y' | 'z' = 'z';
  private calibrationSamples: { x: number; y: number; z: number }[] = [];

  private extractSignal(event: MotionSample): number | null {
    const acc = event.accelerationIncludingGravity ?? event.acceleration;
    if (!acc) return null;

    // People often start the reading before positioning the phone. Recheck
    // gravity in blocks and require a clear lead before switching axes.
    const sample = { x: acc.x ?? 0, y: acc.y ?? 0, z: acc.z ?? 0 };
    this.calibrationSamples.push(sample);
    if (this.calibrationSamples.length === AXIS_WINDOW) {
      const totals = { x: 0, y: 0, z: 0 };
      for (const value of this.calibrationSamples) {
        totals.x += Math.abs(value.x);
        totals.y += Math.abs(value.y);
        totals.z += Math.abs(value.z);
      }
      this.calibrationSamples = [];
      const axis =
        totals.x >= totals.y && totals.x >= totals.z ? 'x' : totals.y >= totals.z ? 'y' : 'z';
      if (
        axis !== this.bestAxis &&
        (!this.axisCalibrated || totals[axis] > totals[this.bestAxis] * 1.25)
      ) {
        this.bestAxis = axis;
        if (this.hpFilter) {
          this.sampleCount = 1;
          this.resetSignalPipeline(sample[axis]);
          this.updateQuality(0);
        }
      }
      this.axisCalibrated = true;
    }
    return sample[this.bestAxis];
  }

  private getAccelerationMagnitude(event: MotionSample): number | null {
    const acceleration = event.accelerationIncludingGravity ?? event.acceleration;
    if (!acceleration) return null;

    const x = acceleration.x ?? 0;
    const y = acceleration.y ?? 0;
    const z = acceleration.z ?? 0;
    const magnitude = Math.sqrt(x * x + y * y + z * z);
    if (!Number.isFinite(magnitude)) return Number.NaN;

    return magnitude;
  }

  private estimateSampleRateFromWallClock(initialValue?: number): void {
    const timestamps = this.rateEstimationTimestamps;
    if (timestamps.length < 2) return;

    const intervals: number[] = [];
    for (let i = 1; i < timestamps.length; i++) {
      const dt = timestamps[i] - timestamps[i - 1];
      if (dt > 0) intervals.push(dt);
    }
    if (intervals.length === 0) return;

    const medianIntervalMs = median(intervals);
    if (medianIntervalMs > 0) {
      const estimated = 1000 / medianIntervalMs;
      if (estimated >= 10 && estimated <= 1000) {
        this.applySampleRate(estimated, initialValue);
      }
    }
  }

  private applySampleRate(hz: number, initialValue?: number): void {
    if (this.rateEstimated) return;
    this.sampleRateHz = hz;
    this.rateEstimated = true;
    this.rebuildFiltersAndDetector();
    if (initialValue !== undefined) this.hpFilter?.settleAt(initialValue);
    if (hz < MIN_RECOMMENDED_SAMPLE_RATE_HZ) {
      console.warn(`SCG: low sample rate detected (${hz.toFixed(1)} Hz). Accuracy may be reduced.`);
    }
  }

  /** Clears continuous filter/beat history after a signal gap or gravity-axis switch. */
  private resetSignalPipeline(initialValue: number): void {
    this.rebuildFiltersAndDetector();
    this.hpFilter?.settleAt(initialValue);
    this.filteredHistory = [];
    this.detectedPeakSampleIndices = [];
    this.peakCount = 0;
    this.lastPeakElapsedMs = null;
    this.lastPeakDetectionElapsedMs = null;
    this.lastAutocorrElapsedMs = null;
    this.template = null;
    this.recentIBIs = [];
    this.calibrationSamples = [];
    this.lastSignal = null;
  }

  private rebuildFiltersAndDetector(): void {
    const fs = this.sampleRateHz;
    const lowpassCutoffHz = Math.min(LP_CUTOFF_HZ, fs * 0.45);
    const highpassCutoffHz = Math.min(HP_CUTOFF_HZ, lowpassCutoffHz * 0.5);
    this.hpFilter = createHighpassFilter(highpassCutoffHz, fs);
    this.lpFilter = createLowpassFilter(lowpassCutoffHz, fs);

    this.TEMPLATE_WINDOW_SAMPLES = Math.round(fs * 0.1); // ±100 ms
    this.filteredHistoryMaxLen = Math.max(
      2 * this.TEMPLATE_WINDOW_SAMPLES + 1,
      Math.round(fs * 6) // 6 seconds for autocorrelation
    );

    this.hilbertHead = 0;
    this.hilbertCount = 0;

    this.envelopeSmoothSamples = Math.max(1, Math.round(fs * ENVELOPE_SMOOTH_SECONDS));
    this.envelopeBuffer = new Float64Array(this.envelopeSmoothSamples);
    this.envelopeHead = 0;
    this.envelopeCount = 0;
    this.envelopeSum = 0;

    const minPeakDistance = Math.max(1, Math.floor(fs * (60 / MAX_HEART_RATE_BPM)));
    this.peakDetectorStartSampleIndex = this.sampleIndex;
    this.pendingPeaks = [];
    this.peakDetector = new StreamingPeakDetector({
      minPeakDistance,
      thresholdFactor: 0.3, // Lower for quantized accelerometer data (0.1 m/s² resolution)
      adaptiveWindow: Math.max(10, Math.round(fs * 0.5)),
      minProminence: 0.1, // Lower — cardiac peaks are small with quantized data
    });
  }

  /**
   * Autocorrelation-based HR estimation for quantized accelerometer data.
   * When the accelerometer resolution is too low for peak detection (0.1 m/s²),
   * the timing of the quantization steps still carries cardiac periodicity.
   */
  private estimateHRFromAutocorrelation(): HeartRateEstimate | null {
    const data = this.filteredHistory;
    if (data.length < Math.round(this.sampleRateHz * 3)) return null; // need 3+ seconds

    const N = Math.min(data.length, Math.round(this.sampleRateHz * 5));
    const result = estimateHeartRateByAutocorrelation(data.slice(-N), {
      sampleRateHz: this.sampleRateHz,
      minBpm: 40,
      maxBpm: 150,
      minCorrelation: 0.15,
    });

    if (!result) return null;

    this.debug(
      `SCG autocorr: corr=${result.correlation.toFixed(3)} lag=${result.lag} HR=${result.bpm.toFixed(1)} BPM interval=${result.intervalMs.toFixed(0)}ms`
    );

    const estimate: HeartRateEstimate = {
      timestamp: this.toMonotonicTimestamp(this.elapsedMs),
      bpm: result.bpm,
      quality: Math.min(1, result.correlation),
      source: 'scg',
      method: 'autocorrelation-estimate',
    };
    this.lastAutocorrElapsedMs = this.elapsedMs;
    this.callbacks.onHeartRateEstimate?.(estimate);
    this.updateQuality(Math.min(1, result.correlation * 1.5));
    return estimate;
  }

  private computeQuality(): number {
    // Motion gating using filtered signal (gravity removed)
    if (this.filteredHistory.length >= 20) {
      const recentFiltered = this.filteredHistory.slice(-Math.round(this.sampleRateHz * 0.5));
      const filteredVar = recentFiltered.length > 1 ? standardDeviation(recentFiltered) ** 2 : 0;
      if (filteredVar > 10.0) {
        return 0;
      }
    }

    // No-peak timeout: phone may not be on chest
    if (
      this.lastPeakDetectionElapsedMs !== null &&
      this.elapsedMs - this.lastPeakDetectionElapsedMs > NO_PEAK_TIMEOUT_MS
    ) {
      return 0;
    }

    if (this.recentIBIs.length >= MIN_IBI_FOR_QUALITY) {
      return assessIBIQuality(this.recentIBIs);
    }

    // Not enough data yet — return a moderate quality value
    return 0.5;
  }

  private updateQuality(quality: number): void {
    if (quality !== this.currentQuality) {
      this.currentQuality = quality;
      this.callbacks.onQualityChange?.(quality);
    }
  }

  private setStatus(status: SCGStatus): void {
    if (status !== this.status) {
      this.status = status;
      this.callbacks.onStatusChange?.(status);
    }
  }

  private emitError(error: Error): void {
    this.setStatus('error');
    this.callbacks.onError?.(error);
  }

  private toMonotonicTimestamp(elapsedTimestampMs: number): number {
    return this.measurementStartMonotonicMs + elapsedTimestampMs;
  }

  private resetInternals(): void {
    this.hpFilter = null;
    this.lpFilter = null;
    this.peakDetector = null;
    this.hilbertHead = 0;
    this.hilbertCount = 0;
    this.envelopeSmoothSamples = Math.round(DEFAULT_SAMPLE_RATE_HZ * ENVELOPE_SMOOTH_SECONDS);
    this.envelopeBuffer = new Float64Array(this.envelopeSmoothSamples);
    this.envelopeHead = 0;
    this.envelopeCount = 0;
    this.envelopeSum = 0;
    this.rateEstimationTimestamps = [];
    this.rateEstimated = false;
    this.sampleRateHz = DEFAULT_SAMPLE_RATE_HZ;
    this.elapsedMs = 0;
    this.measurementStartMonotonicMs = performance.now();
    this.lastSignal = null;
    this.lastPeakElapsedMs = null;
    this.lastPeakDetectionElapsedMs = null;
    this.lastAutocorrElapsedMs = null;
    this.recentIBIs = [];
    this.sampleCount = 0;
    this.currentQuality = 0;
    this.motionGate = new AdaptiveMotionGate();
    this.template = null;
    this.filteredHistory = [];
    this.axisCalibrated = false;
    this.bestAxis = 'z';
    this.calibrationSamples = [];
    this.filteredHistoryMaxLen = Math.round(DEFAULT_SAMPLE_RATE_HZ * 6);
    this.detectedPeakSampleIndices = [];
    this.peakCount = 0;
    this.sampleIndex = 0;
    this.peakDetectorStartSampleIndex = 0;
    this.pendingPeaks = [];
    this.TEMPLATE_WINDOW_SAMPLES = Math.round(DEFAULT_SAMPLE_RATE_HZ * 0.1);
  }

  private debug(message: string): void {
    if (SCG_DEBUG) {
      console.log(message);
    }
  }
}

export const scgService = new SCGService();
