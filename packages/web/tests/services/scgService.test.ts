import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { scgService } from '@/services/scgService';
import { MeasurementSession } from '@/services/measurementSession';
import { startPulseSensorCapture } from '@/services/pulseSensorCapture';
import { estimateHeartRateByAutocorrelation } from '@/services/sensorTypes';
import type { SCGStatus } from '@/services/scgService';
import type { HeartRateEstimate, IBISample } from '@breath-in-flow/shared';
import { analyzeHRV, finalizeMeasurement } from '@breath-in-flow/shared';

// Synchronous dispatches in the test runner need the clock of the simulated sensor.
let sensorTime = 10_000;

/**
 * Build and dispatch a synthetic DeviceMotionEvent.
 *
 * @param acceleration  x/y/z values in m/s²
 * @param interval      event.interval in ms (e.g. 10 ms = 100 Hz)
 */
function dispatchMotionEvent(
  acceleration: { x: number; y: number; z: number },
  interval: number = 10
): void {
  window.dispatchEvent(makeMotionEvent(acceleration, interval));
}

function makeMotionEvent(
  acceleration: { x: number; y: number; z: number },
  interval: number = 10,
  timestamp = sensorTime + (Number.isFinite(interval) && interval > 0 ? interval : 0)
): DeviceMotionEvent {
  sensorTime = timestamp;
  const event = new Event('devicemotion') as DeviceMotionEvent;
  Object.defineProperty(event, 'timeStamp', { value: timestamp });
  Object.defineProperty(event, 'accelerationIncludingGravity', { value: acceleration });
  Object.defineProperty(event, 'acceleration', { value: acceleration });
  Object.defineProperty(event, 'interval', { value: interval });
  return event;
}

async function startWithMotion() {
  const pending = scgService.start();
  await Promise.resolve();
  window.dispatchEvent(makeMotionEvent({ x: 0, y: 0, z: 9.81 }, 10, sensorTime));
  return pending;
}

type TestSCGService = {
  axisCalibrated: boolean;
  bestAxis: 'x' | 'y' | 'z';
  calibrationSamples: { x: number; y: number; z: number }[];
  computeQuality: () => number;
  detectedPeakSampleIndices: number[];
  elapsedMs: number;
  estimateHRFromAutocorrelation: () => HeartRateEstimate | null;
  estimateSampleRateFromWallClock: () => void;
  extractSignal: (event: DeviceMotionEvent) => number | null;
  filteredHistory: number[];
  getAccelerationMagnitude: (event: DeviceMotionEvent) => number | null;
  handleMotion: (event: DeviceMotionEvent) => void;
  hpFilter: { filter: (value: number) => number } | null;
  measurementStartMonotonicMs: number;
  normalizedCrossCorrelation: (a: number[], b: number[]) => number;
  lpFilter: { filter: (value: number) => number } | null;
  peakDetector: {
    addSample: (
      value: number,
      timestamp?: number
    ) => { index: number; amplitude: number; timestamp?: number } | null;
  } | null;
  rateEstimated: boolean;
  rateEstimationTimestamps: number[];
  recentIBIs: number[];
  sampleRateHz: number;
  sampleIndex: number;
  template: number[] | null;
  envelopeSmoothSamples: number;
  hilbertEnvelope: (sample: number) => number;
  rebuildFiltersAndDetector: () => void;
  lastPeakDetectionElapsedMs: number | null;
  motionGate: { addSample: (magnitude: number, timestamp: number) => { accepted: boolean } };
};

function generateSineWave(
  sampleRateHz: number,
  durationSeconds: number,
  frequencyHz: number
): number[] {
  const totalSamples = Math.round(sampleRateHz * durationSeconds);
  return Array.from({ length: totalSamples }, (_, i) =>
    Math.sin((2 * Math.PI * frequencyHz * i) / sampleRateHz)
  );
}

// A sharp periodic spike and seeded background noise.
function generateSCGSequence(
  heartRateBPM: number,
  durationSeconds: number,
  sampleRateHz: number,
  noiseSeed = 1
): {
  samples: { x: number; y: number; z: number }[];
} {
  const totalSamples = Math.round(durationSeconds * sampleRateHz);
  const samplesPerBeat = Math.round((60 / heartRateBPM) * sampleRateHz);
  const samples: { x: number; y: number; z: number }[] = [];
  let noiseState = noiseSeed;

  for (let i = 0; i < totalSamples; i++) {
    noiseState = (Math.imul(1664525, noiseState) + 1013904223) >>> 0;
    const noise = (noiseState / 2 ** 32 - 0.5) * 0.02;
    const isBeat = i % samplesPerBeat === 0;
    const z = isBeat ? 1.5 + noise : noise;
    samples.push({ x: 0, y: 0, z });
  }

  return { samples };
}

function bypassMotionGateForSignalProcessingTests(): void {
  (scgService as unknown as TestSCGService).motionGate = {
    addSample: () => ({ accepted: true }),
  };
}

describe('scgService', () => {
  const statusChanges: SCGStatus[] = [];
  const ibiSamples: IBISample[] = [];
  const heartRateEstimates: HeartRateEstimate[] = [];
  const qualityChanges: number[] = [];
  const errors: Error[] = [];

  beforeEach(() => {
    sensorTime = 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => sensorTime);
    scgService.stop();

    statusChanges.length = 0;
    ibiSamples.length = 0;
    heartRateEstimates.length = 0;
    qualityChanges.length = 0;
    errors.length = 0;

    scgService.setCallbacks({
      onStatusChange: (s) => statusChanges.push(s),
      onIBI: (sample) => ibiSamples.push(sample),
      onHeartRateEstimate: (estimate) => heartRateEstimates.push(estimate),
      onQualityChange: (q) => qualityChanges.push(q),
      onError: (e) => errors.push(e),
    });
  });

  afterEach(() => {
    scgService.stop();
    vi.restoreAllMocks();
    delete (DeviceMotionEvent as unknown as Record<string, unknown>)['requestPermission'];
  });

  describe('status transitions', () => {
    it('starts in idle state', () => {
      expect(scgService.getStatus()).toBe('idle');
    });

    it('transitions idle → initializing → capturing on start()', async () => {
      const result = await startWithMotion();
      expect(statusChanges).toEqual(['initializing', 'capturing']);
      expect(scgService.getStatus()).toBe('capturing');
      expect(result).toEqual({ ok: true });
    });

    it('transitions capturing → idle on stop()', async () => {
      await startWithMotion();
      scgService.stop();
      expect(scgService.getStatus()).toBe('idle');
      expect(statusChanges).toEqual(['initializing', 'capturing', 'idle']);
    });

    it('cancels while waiting for the first event without borrowing a later capture’s signal', async () => {
      const pending = scgService.start();
      scgService.stop();
      const replacement = startWithMotion();
      await expect(pending).resolves.toMatchObject({ ok: false, reason: 'start-failed' });
      await expect(replacement).resolves.toEqual({ ok: true });
      expect(statusChanges).toEqual(['initializing', 'idle', 'initializing', 'capturing']);
      expect(errors).toHaveLength(0);
    });

    it('keeps a replacement capture running when an interrupted session finishes starting', async () => {
      const session = new MeasurementSession({ protocol: 'quick-check' });
      const pending = startPulseSensorCapture(session, 'accelerometer', {
        onBeat: vi.fn(),
        onHeartRateEstimate: vi.fn(),
        onQualityChange: vi.fn(),
        onError: vi.fn(),
      });
      dispatchMotionEvent({ x: 0, y: 0, z: 9.81 });
      await Promise.resolve();
      expect(scgService.getStatus()).toBe('capturing');
      session.interrupt('Backgrounded before the startup promise settled');
      const replacement = startWithMotion();
      await expect(pending).resolves.toMatchObject({ ok: false });
      await expect(replacement).resolves.toEqual({ ok: true });
      expect(scgService.getStatus()).toBe('capturing');
    });

    it('does not emit a status change when already capturing and start() is called again', async () => {
      await startWithMotion();
      statusChanges.length = 0;
      await scgService.start(); // no-op
      expect(statusChanges).toHaveLength(0);
    });
  });

  describe('iOS permission handling', () => {
    it.each(['granted', 'denied', 'rejected'])(
      'ignores a %s permission request after capture was stopped',
      async (outcome) => {
        let resolvePermission!: (value: string) => void;
        let rejectPermission!: (error: Error) => void;
        const requestPermission = vi.fn(
          () =>
            new Promise<string>((resolve, reject) => {
              resolvePermission = resolve;
              rejectPermission = reject;
            })
        );
        (DeviceMotionEvent as unknown as Record<string, unknown>).requestPermission =
          requestPermission;
        const pending = scgService.start();
        scgService.stop();
        if (outcome === 'rejected') rejectPermission(new Error('Request cancelled'));
        else resolvePermission(outcome);

        await expect(pending).resolves.toMatchObject({ ok: false, reason: 'start-failed' });
        expect(scgService.getStatus()).toBe('idle');
        expect(errors).toHaveLength(0);
        expect(statusChanges).not.toContain('capturing');
      }
    );

    it('calls requestPermission when the method is present and proceeds on grant', async () => {
      const requestPermission = vi.fn().mockResolvedValue('granted');
      (DeviceMotionEvent as unknown as Record<string, unknown>)['requestPermission'] =
        requestPermission;

      await startWithMotion();

      expect(requestPermission).toHaveBeenCalledOnce();
      expect(scgService.getStatus()).toBe('capturing');
      expect(errors).toHaveLength(0);
    });

    it('emits error and sets error status when permission is denied', async () => {
      const requestPermission = vi.fn().mockResolvedValue('denied');
      (DeviceMotionEvent as unknown as Record<string, unknown>)['requestPermission'] =
        requestPermission;

      const result = await scgService.start();

      expect(scgService.getStatus()).toBe('error');
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toMatch(/motion access is off/i);
      expect(result).toMatchObject({ ok: false, reason: 'permission-denied' });
    });

    it('emits error when requestPermission rejects', async () => {
      const requestPermission = vi.fn().mockRejectedValue(new Error('Not allowed'));
      (DeviceMotionEvent as unknown as Record<string, unknown>)['requestPermission'] =
        requestPermission;

      await scgService.start();

      expect(scgService.getStatus()).toBe('error');
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toMatch(/permission/i);
    });
  });

  describe('DeviceMotionEvent unavailable', () => {
    it('releases a listener that never supplies usable motion', async () => {
      vi.useFakeTimers();
      try {
        const remove = vi.spyOn(window, 'removeEventListener');
        const pending = scgService.start();
        window.dispatchEvent(new Event('devicemotion'));
        expect(scgService.getStatus()).toBe('initializing');
        await vi.advanceTimersByTimeAsync(2000);
        await expect(pending).resolves.toMatchObject({ ok: false, reason: 'unavailable' });
        expect(remove).toHaveBeenCalledWith('devicemotion', expect.any(Function));
        expect(errors).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('returns a startup failure when event registration throws', async () => {
      vi.spyOn(window, 'addEventListener').mockImplementationOnce(() => {
        throw new Error('motion registration failed');
      });
      await expect(scgService.start()).resolves.toMatchObject({
        ok: false,
        reason: 'start-failed',
        message: 'motion registration failed',
      });
      expect(errors).toHaveLength(1);
      expect(scgService.getStatus()).toBe('error');
    });

    it('emits error when DeviceMotionEvent is missing', async () => {
      const original = (window as unknown as Record<string, unknown>)['DeviceMotionEvent'];
      delete (window as unknown as Record<string, unknown>)['DeviceMotionEvent'];

      await scgService.start();

      expect(scgService.getStatus()).toBe('error');
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toMatch(/not available/i);

      (window as unknown as Record<string, unknown>)['DeviceMotionEvent'] = original;
    });
  });

  describe('signal processing', () => {
    it('fills a single rejected event from the last accepted sample', async () => {
      await startWithMotion();
      const internal = scgService as unknown as TestSCGService;
      const acceleration = { x: 0, y: 0, z: 9.81 };
      dispatchMotionEvent(acceleration);
      const first = internal.sampleIndex;
      const gate = vi.spyOn(internal.motionGate, 'addSample');
      gate.mockReturnValueOnce({ accepted: false }).mockReturnValueOnce({ accepted: true });
      dispatchMotionEvent(acceleration);
      dispatchMotionEvent(acceleration);
      expect(internal.sampleIndex - first).toBe(2);
    });

    it('does not reset the filters while learning a slower motion clock', async () => {
      await startWithMotion();
      const internal = scgService as unknown as TestSCGService;
      const rebuild = vi.spyOn(internal, 'rebuildFiltersAndDetector');
      for (let i = 0; i < 15; i++) {
        window.dispatchEvent(makeMotionEvent({ x: 0, y: 0, z: 9.81 }, 0, sensorTime + 33));
      }
      expect(internal.sampleRateHz).toBeCloseTo(1000 / 33);
      expect(rebuild.mock.calls.length).toBeLessThanOrEqual(2);
    });

    it('uses the sample time during delivery delays and never bridges a motion outage', async () => {
      const rawTimes: number[] = [];
      scgService.setCallbacks({
        onRawSignal: (_, time) => rawTimes.push(time),
        onIBI: (sample) => ibiSamples.push(sample),
      });
      await startWithMotion();
      const started = performance.now();
      for (let i = 0; i < 1_500; i++) {
        if (i >= 790 && i < 810) continue;
        const time = started + i * 10;
        const event = makeMotionEvent({ x: 0, y: 0, z: 9.81 + (i % 100 ? 0 : 0.05) }, 10, time);
        sensorTime += 5;
        window.dispatchEvent(event);
        if (i === 500) window.dispatchEvent(event);
      }
      expect(rawTimes).toHaveLength(1_480);
      expect(rawTimes[500]).toBe(started + 5_000);
      const endOfGap = started + 8100;
      expect(ibiSamples.some((beat) => beat.timestamp < endOfGap)).toBe(true);
      const after = ibiSamples.filter((beat) => beat.timestamp >= endOfGap);
      expect(after.length).toBeGreaterThan(3);
      expect(after.every((beat) => beat.timestamp - beat.interval >= endOfGap)).toBe(true);
    });

    it.each([
      [100, 10],
      [60, 120],
    ])('preserves 60 BPM at %i Hz when every %ith event is lost', async (hz, skip) => {
      await startWithMotion();
      const start = performance.now();
      for (let index = 0; index < hz * 132; index++) {
        if (index % skip === skip - 1) continue;
        const time = start + ((index + 1) * 1000) / hz;
        const z = 9.81 + (index % hz === 0 ? 0.05 : 0);
        window.dispatchEvent(makeMotionEvent({ x: 0, y: 0, z }, 1000 / hz, time));
      }
      const result = finalizeMeasurement(ibiSamples, 'quick-check', {
        settlingSeconds: 5,
        endingSeconds: 3,
      });
      expect(result.eligibility.eligible).toBe(true);
      const metrics = analyzeHRV(result).timeDomain;
      expect(metrics.meanHR).toBeCloseTo(60, 1);
      expect(metrics.rmssd).toBeLessThan(1);
    });

    it('recalibrates after positioning the phone without bridging the axis switch', async () => {
      await startWithMotion();
      for (let i = 0; i < 30; i++) dispatchMotionEvent({ x: 9.81, y: 0, z: 0 });
      expect(scgService['bestAxis']).toBe('x');
      for (let i = 0; i < 600; i++) {
        dispatchMotionEvent({ x: 9.81 + (i % 100 ? 0 : 0.05), y: 0, z: 0 });
      }
      expect(scgService.getQuality()).toBeGreaterThan(0);
      const repositionedAt = sensorTime;
      for (let i = 0; i < 30; i++) dispatchMotionEvent({ x: 0, y: 0, z: 9.81 });
      expect(scgService['bestAxis']).toBe('z');
      expect(scgService.getQuality()).toBe(0);
      expect(scgService['recentIBIs']).toEqual([]);
      ibiSamples.length = 0;
      for (let i = 0; i < 1000; i++) {
        dispatchMotionEvent({ x: 0, y: 0, z: 9.81 + (i % 100 ? 0 : 0.05) });
      }
      expect(ibiSamples.length).toBeGreaterThanOrEqual(8);
      expect(ibiSamples.every((s) => s.timestamp - s.interval > repositionedAt)).toBe(true);
      expect(ibiSamples.at(-1)?.interval).toBeCloseTo(1000);
      expect(scgService['detectedPeakSampleIndices']).toHaveLength(5);
    });

    it('detects heartbeat peaks and emits IBI samples for synthetic 60 BPM signal', async () => {
      await startWithMotion();
      bypassMotionGateForSignalProcessingTests();

      const SAMPLE_RATE = 100; // Hz
      const INTERVAL_MS = 1000 / SAMPLE_RATE; // 10 ms
      const HEART_RATE = 60; // BPM  → 1 beat per second → IBI ≈ 1000 ms
      const DURATION = 10; // seconds

      const { samples } = generateSCGSequence(HEART_RATE, DURATION, SAMPLE_RATE);

      for (const s of samples) {
        dispatchMotionEvent(s, INTERVAL_MS);
      }

      // After 10 seconds at 60 BPM we expect roughly 9 inter-beat intervals.
      // Allow some tolerance for filter start-up latency.
      expect(ibiSamples.length).toBeGreaterThanOrEqual(5);

      // Allow ±30% tolerance for filter start-up latency and peak detection jitter.
      for (const sample of ibiSamples) {
        expect(sample.interval).toBeGreaterThanOrEqual(700);
        expect(sample.interval).toBeLessThanOrEqual(1300);
      }
    });

    it('detects heartbeats at 80 BPM (IBI ≈ 750 ms)', async () => {
      await startWithMotion();
      bypassMotionGateForSignalProcessingTests();

      const SAMPLE_RATE = 100;
      const INTERVAL_MS = 1000 / SAMPLE_RATE;
      const HEART_RATE = 80;
      const DURATION = 10;

      const { samples } = generateSCGSequence(HEART_RATE, DURATION, SAMPLE_RATE);

      for (const s of samples) {
        dispatchMotionEvent(s, INTERVAL_MS);
      }

      expect(ibiSamples.length).toBeGreaterThanOrEqual(4);
      for (const sample of ibiSamples) {
        expect(sample.interval).toBeGreaterThanOrEqual(600);
        expect(sample.interval).toBeLessThanOrEqual(950);
      }
    });

    it('emits raw signal values for every motion event', async () => {
      const rawValues: number[] = [];
      scgService.setCallbacks({
        ...scgService['callbacks'],
        onRawSignal: (v) => rawValues.push(v),
      });

      await startWithMotion();

      const EVENT_COUNT = 50;
      for (let i = 0; i < EVENT_COUNT; i++) {
        dispatchMotionEvent({ x: 0, y: 0, z: 0.1 }, 10);
      }

      expect(rawValues).toEqual(Array(EVENT_COUNT).fill(0.1));
    });

    it('each IBI sample carries a quality value between 0 and 1', async () => {
      await startWithMotion();

      const SAMPLE_RATE = 100;
      const { samples } = generateSCGSequence(60, 10, SAMPLE_RATE);

      for (const s of samples) {
        dispatchMotionEvent(s, 1000 / SAMPLE_RATE);
      }

      expect(ibiSamples.length).toBeGreaterThan(0);
      for (const sample of ibiSamples) {
        expect(sample.quality).toBeGreaterThanOrEqual(0);
        expect(sample.quality).toBeLessThanOrEqual(1);
      }
    });

    it('uses the peak detector candidate time and index for emitted IBIs', () => {
      const service = scgService as unknown as TestSCGService;
      const identityFilter = { filter: (value: number) => value };
      let index = 0;
      const peakDetector = {
        addSample: vi.fn(() => {
          const current = index++;
          if (current === 11) return { index: 10, amplitude: 1, timestamp: 1000 };
          if (current === 91) return { index: 90, amplitude: 1, timestamp: 1800 };
          return null;
        }),
      };

      service.axisCalibrated = true;
      service.rateEstimated = true;
      service.sampleRateHz = 100;
      service.measurementStartMonotonicMs = 10_000;
      service.hpFilter = identityFilter;
      service.lpFilter = identityFilter;
      service.peakDetector = peakDetector;

      for (let sample = 0; sample <= 100; sample++) {
        service.handleMotion(makeMotionEvent({ x: 0, y: 0, z: 1 }, 10));
      }

      expect(ibiSamples).toHaveLength(1);
      expect(ibiSamples[0]).toMatchObject({
        timestamp: 11_800,
        interval: 800,
        provenance: { source: 'scg', method: 'peak-detected' },
      });
      expect(service.detectedPeakSampleIndices).toEqual([10, 90]);
    });

    it('does not send a rejected motion transient to the peak detector', () => {
      const service = scgService as unknown as TestSCGService;
      const identityFilter = { filter: (value: number) => value };
      const peakDetector = {
        addSample: vi.fn().mockReturnValue(null),
      };

      service.axisCalibrated = true;
      service.rateEstimated = true;
      service.sampleRateHz = 100;
      service.hpFilter = identityFilter;
      service.lpFilter = identityFilter;
      service.peakDetector = peakDetector;
      service.motionGate = {
        addSample: vi
          .fn()
          .mockReturnValueOnce({ accepted: true })
          .mockReturnValueOnce({ accepted: false })
          .mockReturnValueOnce({ accepted: true }),
      };

      service.handleMotion(makeMotionEvent({ x: 0, y: 0, z: 1 }, 10));
      service.handleMotion(makeMotionEvent({ x: 0, y: 0, z: 30 }, 10));
      service.handleMotion(makeMotionEvent({ x: 0, y: 0, z: 1 }, 10));

      // Keep the detector on its sampling grid without ever feeding it the transient.
      expect(service.filteredHistory).toEqual([1, 1, 1]);
      expect(peakDetector.addSample).toHaveBeenCalledTimes(3);
    });

    it('rejects sub-2g movement after learning a 1g resting baseline', () => {
      const service = scgService as unknown as TestSCGService;
      const identityFilter = { filter: (value: number) => value };
      const peakDetector = { addSample: vi.fn().mockReturnValue(null) };

      service.axisCalibrated = true;
      service.rateEstimated = true;
      service.sampleRateHz = 100;
      service.hpFilter = identityFilter;
      service.lpFilter = identityFilter;
      service.peakDetector = peakDetector;

      for (let index = 0; index < 12; index++) {
        service.handleMotion(makeMotionEvent({ x: 0, y: 0, z: 1 }, 10));
      }
      peakDetector.addSample.mockClear();

      service.handleMotion(makeMotionEvent({ x: 0, y: 0, z: 1.5 }, 10));
      service.handleMotion(makeMotionEvent({ x: 0, y: 0, z: 1.005 }, 10));

      expect(service.filteredHistory.slice(-2)).toEqual([1, 1.005]);
      expect(peakDetector.addSample).toHaveBeenCalledTimes(2);
    });

    it('selects a valid nearby lag when the strongest rounded lag is shorter than 400 ms', () => {
      const result = estimateHeartRateByAutocorrelation(generateSineWave(52.6, 5, 2.5), {
        sampleRateHz: 52.6,
        minBpm: 40,
        maxBpm: 150,
        minCorrelation: 0.15,
      });
      expect(result?.lag).toBe(22);
      expect(result?.intervalMs).toBeGreaterThanOrEqual(400);
    });

    it('reports autocorrelation as a heart-rate estimate without fabricating IBIs', () => {
      const service = scgService as unknown as TestSCGService;

      service.sampleRateHz = 100;
      service.elapsedMs = 3000;
      service.measurementStartMonotonicMs = 10_000;
      service.filteredHistory = generateSineWave(100, 3, 1);
      const result = service.estimateHRFromAutocorrelation();

      expect(result).toMatchObject({
        timestamp: 13_000,
        bpm: 60,
        source: 'scg',
        method: 'autocorrelation-estimate',
      });
      expect(heartRateEstimates).toEqual([result]);
      expect(ibiSamples).toHaveLength(0);
    });

    it('uses the high-pass cutoff so low-frequency drift does not prevent IBI detection', async () => {
      await startWithMotion();
      bypassMotionGateForSignalProcessingTests();

      const SAMPLE_RATE = 100;
      const INTERVAL_MS = 1000 / SAMPLE_RATE;
      const HEART_RATE = 60;
      const DURATION = 10;
      const { samples } = generateSCGSequence(HEART_RATE, DURATION, SAMPLE_RATE);
      for (const [i, sample] of samples.entries()) {
        const drift = 0.3 * Math.sin((2 * Math.PI * 0.3 * i) / SAMPLE_RATE);
        dispatchMotionEvent({ ...sample, z: sample.z + drift }, INTERVAL_MS);
      }

      expect(ibiSamples.length).toBeGreaterThanOrEqual(5);
      expect(ibiSamples.at(-1)!.interval).toBeCloseTo(1000, -2);
    });
  });

  describe('template matching', () => {
    it.each([0, 50])(
      'waits for a complete template window and rejects inverted beats after %s earlier samples',
      (offset) => {
        const service = scgService as unknown as TestSCGService;
        service.rateEstimated = true;
        service.axisCalibrated = true;
        service.measurementStartMonotonicMs = 10_000;
        service.sampleIndex = offset;
        service.filteredHistory = Array(offset).fill(0);
        service.rebuildFiltersAndDetector();
        service.hpFilter = service.lpFilter = { filter: (value) => value };
        service.envelopeSmoothSamples = 1;
        const envelope = vi.spyOn(service, 'hilbertEnvelope').mockImplementation(Math.abs);
        bypassMotionGateForSignalProcessingTests();
        const pulse = (distance: number) => Math.max(0, 1 - Math.abs(distance) / 3);
        service.template = Array.from({ length: 21 }, (_, index) => pulse(index - 10));
        try {
          for (let index = 0; index <= 170; index++) {
            const value = pulse(index - 40) - pulse(index - 100) + pulse(index - 160);
            service.handleMotion(makeMotionEvent({ x: 0, y: 0, z: value }, 10));
            if (index === 41) expect(service.detectedPeakSampleIndices).toEqual([]);
            if (index === 50 || index === 110) {
              expect(service.detectedPeakSampleIndices).toEqual([offset + 40]);
              expect(ibiSamples).toHaveLength(0);
            }
          }

          expect(service.detectedPeakSampleIndices).toEqual([offset + 40, offset + 160]);
          expect(ibiSamples).toEqual([
            expect.objectContaining({ timestamp: 11_610, interval: 1_200 }),
          ]);
        } finally {
          envelope.mockRestore();
        }
      }
    );

    it.each(Array.from({ length: 16 }, (_, index) => index + 1))(
      'does not discard legitimate peaks after template is built, seed %s',
      async (noiseSeed) => {
        await startWithMotion();
        bypassMotionGateForSignalProcessingTests();

        const SAMPLE_RATE = 100;
        const INTERVAL_MS = 1000 / SAMPLE_RATE;
        const HEART_RATE = 60;

        // Phase 1: 8 seconds — builds initial template (≥5 peaks)
        const { samples: phase1 } = generateSCGSequence(HEART_RATE, 8, SAMPLE_RATE, noiseSeed);
        for (const s of phase1) {
          dispatchMotionEvent(s, INTERVAL_MS);
        }
        const countAfterPhase1 = ibiSamples.length;
        expect(countAfterPhase1).toBeGreaterThanOrEqual(4);

        // Phase 2: 6 more seconds — template should accept matching peaks
        const { samples: phase2 } = generateSCGSequence(
          HEART_RATE,
          6,
          SAMPLE_RATE,
          noiseSeed + 100
        );
        for (const s of phase2) {
          dispatchMotionEvent(s, INTERVAL_MS);
        }

        expect(scgService['template']).not.toBeNull();
        expect(ibiSamples.length - countAfterPhase1).toBeGreaterThanOrEqual(4);
      }
    );

    it('IBI detection remains accurate after template construction', async () => {
      await startWithMotion();
      bypassMotionGateForSignalProcessingTests();

      const SAMPLE_RATE = 100;
      const INTERVAL_MS = 1000 / SAMPLE_RATE;
      const HEART_RATE = 60;
      const DURATION = 20; // long enough to build + use template

      const { samples } = generateSCGSequence(HEART_RATE, DURATION, SAMPLE_RATE);
      for (const s of samples) {
        dispatchMotionEvent(s, INTERVAL_MS);
      }

      expect(ibiSamples.length).toBeGreaterThanOrEqual(5);
      for (const sample of ibiSamples) {
        expect(sample.interval).toBeGreaterThanOrEqual(700);
        expect(sample.interval).toBeLessThanOrEqual(1300);
      }
    });
  });

  describe('signal guard branches', () => {
    it('handles invalid and zero-energy template correlation inputs', () => {
      const service = scgService as unknown as TestSCGService;

      expect(service.normalizedCrossCorrelation([1], [1, 2])).toBe(0);
      expect(service.normalizedCrossCorrelation([], [])).toBe(0);
      expect(service.normalizedCrossCorrelation([0, 0], [0, 0])).toBe(0);
      expect(service.normalizedCrossCorrelation([1, -1], [1, -1])).toBeCloseTo(1);
    });

    it('extracts each calibrated axis and rejects an event without acceleration', () => {
      const service = scgService as unknown as TestSCGService;
      const noAcceleration = {
        accelerationIncludingGravity: null,
        acceleration: null,
      } as DeviceMotionEvent;
      expect(service.extractSignal(noAcceleration)).toBeNull();
      expect(service.getAccelerationMagnitude(noAcceleration)).toBeNull();

      const event = {
        accelerationIncludingGravity: { x: 3, y: 4, z: 12 },
        acceleration: null,
      } as DeviceMotionEvent;
      service.axisCalibrated = true;
      service.bestAxis = 'x';
      expect(service.extractSignal(event)).toBe(3);
      service.bestAxis = 'y';
      expect(service.extractSignal(event)).toBe(4);
      service.bestAxis = 'z';
      expect(service.extractSignal(event)).toBe(12);
      expect(service.getAccelerationMagnitude(event)).toBe(13);
    });

    it('calibrates to the dominant X and Y axes', () => {
      const service = scgService as unknown as TestSCGService;
      const calibrate = (sample: { x: number; y: number; z: number }) => {
        service.axisCalibrated = false;
        service.calibrationSamples = Array.from({ length: 29 }, () => sample);
        service.extractSignal(makeMotionEvent(sample));
        return service.bestAxis;
      };

      expect(calibrate({ x: 9, y: 2, z: 1 })).toBe('x');
      expect(calibrate({ x: 1, y: 9, z: 2 })).toBe('y');
    });

    it('uses wall-clock sample-rate fallback only for a valid estimate', () => {
      const service = scgService as unknown as TestSCGService;

      service.rateEstimationTimestamps = [];
      service.estimateSampleRateFromWallClock();
      expect(service.rateEstimated).toBe(false);

      service.rateEstimationTimestamps = [10, 10];
      service.estimateSampleRateFromWallClock();
      expect(service.rateEstimated).toBe(false);

      service.rateEstimationTimestamps = [0, 0.5];
      service.estimateSampleRateFromWallClock();
      expect(service.rateEstimated).toBe(false);

      service.rateEstimationTimestamps = [0, 10, 20];
      service.estimateSampleRateFromWallClock();
      expect(service.rateEstimated).toBe(true);
      expect(service.sampleRateHz).toBe(100);
    });

    it('reports zero quality for excessive variance and a stale last peak', () => {
      const service = scgService as unknown as TestSCGService;
      service.sampleRateHz = 100;
      service.filteredHistory = Array.from({ length: 50 }, (_, index) =>
        index % 2 === 0 ? -10 : 10
      );
      expect(service.computeQuality()).toBe(0);

      service.filteredHistory = [];
      service.lastPeakDetectionElapsedMs = 100;
      service.elapsedMs = 10_000;
      expect(service.computeQuality()).toBe(0);

      service.lastPeakDetectionElapsedMs = null;
      service.recentIBIs = [];
      expect(service.computeQuality()).toBe(0.5);
    });
  });

  describe('motion detection', () => {
    it('drops quality to 0 when a stable resting signal is interrupted by motion', async () => {
      await startWithMotion();

      // The adaptive gate needs 12 samples to learn a baseline. After 20
      // accepted samples the service reports a moderate acquisition quality.
      for (let index = 0; index < 21; index++) {
        dispatchMotionEvent({ x: 0, y: 0, z: 9.8 });
      }
      expect(scgService.getQuality()).toBe(0.3);
      qualityChanges.length = 0;

      dispatchMotionEvent({ x: 0, y: 0, z: 20 });

      expect(qualityChanges).toEqual([0]);
      expect(scgService.getQuality()).toBe(0);
    });
  });

  describe('stop()', () => {
    it('removes the devicemotion event listener so no further IBI events fire', async () => {
      const add = vi.spyOn(window, 'addEventListener');
      const remove = vi.spyOn(window, 'removeEventListener');
      await startWithMotion();
      const callback = add.mock.calls.find(([type]) => type === 'devicemotion')![1];
      const SAMPLE_RATE = 100;
      const { samples: preSamples } = generateSCGSequence(60, 4, SAMPLE_RATE);
      for (const s of preSamples) {
        dispatchMotionEvent(s, 1000 / SAMPLE_RATE);
      }

      const countBeforeStop = ibiSamples.length;

      expect(scgService.getQuality()).toBeGreaterThan(0);
      scgService.stop();
      expect(remove).toHaveBeenCalledWith('devicemotion', callback);
      expect(scgService.getQuality()).toBe(0);

      const { samples: postSamples } = generateSCGSequence(60, 4, SAMPLE_RATE);
      for (const s of postSamples) {
        dispatchMotionEvent(s, 1000 / SAMPLE_RATE);
      }

      expect(ibiSamples.length).toBe(countBeforeStop);
    });
  });

  describe('sample rate detection', () => {
    it.each([0, Number.NaN, -1, Number.POSITIVE_INFINITY])(
      'derives a missing or invalid interval %s from 20 ms event arrivals',
      async (interval) => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
        try {
          const timestamps: number[] = [];
          scgService.setCallbacks({
            onRawSignal: (_value, timestamp) => timestamps.push(timestamp),
          });
          await startWithMotion();
          for (let index = 1; index <= 20; index++) {
            now.mockReturnValue(1_000 + index * 20);
            dispatchMotionEvent({ x: 0, y: 0, z: 9.81 }, interval);
          }

          const internal = scgService as unknown as TestSCGService;
          expect(internal.sampleRateHz).toBeCloseTo(50);
          expect(timestamps[1] - timestamps[0]).toBe(20);
          expect(timestamps).toHaveLength(20);
          expect(timestamps[0]).toBe(1_020);
          expect(timestamps.at(-1)).toBe(1_400);
        } finally {
          now.mockRestore();
        }
      }
    );

    it('uses the event.interval field to detect sample rate', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await startWithMotion();

      for (let i = 0; i < 15; i++) {
        dispatchMotionEvent({ x: 0, y: 0, z: 0 }, 5);
      }

      expect(scgService['sampleRateHz']).toBe(200);
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('warns when sample rate is below 50 Hz', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await startWithMotion();

      // 40 Hz → interval = 25 ms
      for (let i = 0; i < 15; i++) {
        dispatchMotionEvent({ x: 0, y: 0, z: 0 }, 25);
      }

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('low sample rate'));
      warnSpy.mockRestore();
    });

    it('learns 50 Hz accurately from wall-clock median despite a startup stall and stays bounded below 10 Hz', async () => {
      await startWithMotion();
      const internal = scgService as unknown as TestSCGService;
      // 1-second stall between first two samples, then steady 20 ms (50 Hz)
      const times = [
        10_000, 11_000, 11_020, 11_040, 11_060, 11_080, 11_100, 11_120, 11_140, 11_160,
      ];
      for (const t of times) {
        window.dispatchEvent(makeMotionEvent({ x: 0, y: 0, z: 9.81 }, 0, t));
      }
      expect(internal.rateEstimated).toBe(true);
      expect(internal.sampleRateHz).toBeCloseTo(50, 1);

      scgService.stop();
      await startWithMotion();
      // Sub-10 Hz stream must keep rateEstimationTimestamps bounded
      for (let i = 1; i <= 40; i++) {
        window.dispatchEvent(makeMotionEvent({ x: 0, y: 0, z: 9.81 }, 0, 20_000 + i * 250));
      }
      expect(internal.rateEstimated).toBe(false);
      expect(internal.rateEstimationTimestamps.length).toBeLessThanOrEqual(10);
    });

    it('drops quality to zero after NO_PEAK_TIMEOUT_MS without peaks and keeps it at zero', async () => {
      await startWithMotion();
      bypassMotionGateForSignalProcessingTests();
      const { samples } = generateSCGSequence(60, 6, 100);
      for (const s of samples) dispatchMotionEvent(s, 10);
      expect(scgService.getQuality()).toBeGreaterThan(0);

      // Phone placed still on a surface for 4 seconds: no peaks, quality drops and stays 0.
      for (let i = 0; i < 400; i++) {
        dispatchMotionEvent({ x: 0, y: 0, z: 9.81 }, 10);
      }
      expect(scgService.getQuality()).toBe(0);
    });

    it('aligns template extraction with the Hilbert + envelope group delay and settles gravity on startup', async () => {
      await startWithMotion();
      const internal = scgService as unknown as TestSCGService;
      // Starting at 9.81 m/s² gravity should settle immediately with no huge transient.
      dispatchMotionEvent({ x: 0, y: 0, z: 9.81 }, 10);
      expect(Math.abs(internal.filteredHistory[0])).toBeLessThan(0.1);

      // Run 8 seconds of 60 BPM beats on top of 9.81 m/s² gravity so template is built.
      for (let i = 1; i < 800; i++) {
        const z = 9.81 + (i % 100 === 0 ? 0.08 : 0);
        dispatchMotionEvent({ x: 0, y: 0, z }, 10);
      }
      expect(internal.template).not.toBeNull();
      // The learned template should capture the peak energy near its center (AO complex),
      // not flat noise far after the beat.
      const template = internal.template!;
      const peakEnergy = Math.max(...template.map(Math.abs));
      const peakPos = template.findIndex((v) => Math.abs(v) === peakEnergy);
      expect(Math.abs(peakPos - Math.floor(template.length / 2))).toBeLessThanOrEqual(6);
    });
  });
});
