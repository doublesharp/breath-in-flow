import {
  evaluateMeasurementEligibility,
  MAX_PLAUSIBLE_IBI_MS,
  measurementWindow,
  type FinalizedMeasurement,
  type HeartRateEstimate,
  type IBISample,
  type MeasurementEligibility,
  type MeasurementProtocol,
  type SensorSource,
} from '@breath-in-flow/shared';
import { sensorStartFailure, type SensorStartResult } from './sensorTypes';

export type MeasurementState =
  | 'idle'
  | 'starting'
  | 'acquiring'
  | 'measuring'
  | 'no-data'
  | 'failed'
  | 'interrupted'
  | 'complete';

type MeasurementSensorSource = Exclude<SensorSource, 'fused'>;

export interface MeasurementSensorAdapter {
  start: () => Promise<SensorStartResult>;
  stop: () => void;
}

export interface MeasurementSessionResult {
  state: MeasurementState;
  samples: IBISample[];
  estimates: HeartRateEstimate[];
  activeSources: MeasurementSensorSource[];
  eligibility?: MeasurementEligibility;
  /** What failed. Left out when the sensor worked but no beats arrived. */
  errorMessage?: string;
}

export interface MeasurementStartOutcome {
  ok: boolean;
  degradedSources?: MeasurementSensorSource[];
  message?: string;
}

/** Extra time before the first beat, while the sensor is positioned and its filters settle. */
const FIRST_BEAT_SETTLING_MS = 5_000;
const NO_DATA_TIMEOUT_MS = 5_000;
export const CAPTURE_TRIM = { settlingSeconds: 5, endingSeconds: 3 } as const;
export const CAPTURE_PADDING_SECONDS = CAPTURE_TRIM.settlingSeconds + CAPTURE_TRIM.endingSeconds;

// Three boundaries can fall between beats: start of usable data, end of the
// requested span and the final beat needed to trim the end of the capture.
function recordingLimitSeconds(targetSeconds: number) {
  return targetSeconds + CAPTURE_PADDING_SECONDS + (3 * MAX_PLAUSIBLE_IBI_MS) / 1_000;
}

export function maximumTrialSeconds(targetSeconds: number) {
  return (
    recordingLimitSeconds(targetSeconds) + (FIRST_BEAT_SETTLING_MS + NO_DATA_TIMEOUT_MS) / 1_000
  );
}

interface MeasurementSessionOptions {
  protocol: MeasurementProtocol;
  onStateChange?: (state: MeasurementState) => void;
  onElapsed?: (elapsedSeconds: number) => void;
}

export class MeasurementSession {
  private readonly protocol: MeasurementProtocol;
  private readonly onStateChange?: (state: MeasurementState) => void;
  private readonly onElapsed?: (elapsedSeconds: number) => void;

  private state: MeasurementState = 'idle';
  private samples: IBISample[] = [];
  private estimates: HeartRateEstimate[] = [];
  private activeSensors = new Map<MeasurementSensorSource, MeasurementSensorAdapter>();
  private pendingSensors = new Map<MeasurementSensorSource, MeasurementSensorAdapter>();
  private startupErrors = new Map<MeasurementSensorSource | 'single', string>();
  private contributingSources = new Set<MeasurementSensorSource>();
  private acquisitionSources: MeasurementSensorSource[] = [];
  private eligibility?: MeasurementEligibility;
  private errorMessage?: string;
  private startedAtMs = 0;
  private firstBeatAtMs: number | null = null;
  private noDataTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private elapsedIntervalId: ReturnType<typeof setInterval> | null = null;

  constructor(options: MeasurementSessionOptions) {
    this.protocol = options.protocol;
    this.onStateChange = options.onStateChange;
    this.onElapsed = options.onElapsed;
  }

  async start(
    sensors: Partial<Record<MeasurementSensorSource, MeasurementSensorAdapter>>
  ): Promise<MeasurementStartOutcome> {
    if (this.state !== 'idle') {
      return { ok: false, message: 'Measurement session has already started.' };
    }

    this.setState('starting');
    const entries = Object.entries(sensors) as Array<
      [MeasurementSensorSource, MeasurementSensorAdapter]
    >;
    const outcomes = await Promise.all(
      entries.map(async ([source, adapter]) => {
        this.pendingSensors.set(source, adapter);
        let result: SensorStartResult;
        try {
          result = await adapter.start();
        } catch (error) {
          adapter.stop();
          result = sensorStartFailure(
            'start-failed',
            error instanceof Error ? error.message : String(error)
          );
        } finally {
          this.pendingSensors.delete(source);
        }
        if (result.ok) {
          if (!this.isStarting()) {
            adapter.stop();
          } else {
            this.activeSensors.set(source, adapter);
          }
        }
        return { source, result };
      })
    );

    if (!this.isStarting()) {
      return {
        ok: false,
        message: this.errorMessage ?? 'Measurement ended during sensor startup.',
      };
    }

    const failedSources: MeasurementSensorSource[] = [];
    const failureMessages: string[] = [];
    for (const { source, result } of outcomes) {
      // A live sensor can fail while its peer is still requesting access.
      const failure = result.ok
        ? (this.startupErrors.get(source) ?? this.startupErrors.get('single'))
        : result.message;
      if (failure === undefined) continue;
      failedSources.push(source);
      failureMessages.push(failure);
      this.activeSensors.get(source)?.stop();
      this.activeSensors.delete(source);
    }

    if (this.activeSensors.size === 0) {
      this.errorMessage = failureMessages.join(' ') || 'No sensor could be started.';
      this.setState('failed');
      return { ok: false, message: this.errorMessage };
    }

    this.startedAtMs = performance.now();
    this.setState('acquiring');
    this.refreshNoDataTimeout();
    this.elapsedIntervalId = setInterval(() => {
      this.onElapsed?.(Math.max(0, Math.floor((performance.now() - this.startedAtMs) / 1_000)));
    }, 1_000);

    return failedSources.length > 0 ? { ok: true, degradedSources: failedSources } : { ok: true };
  }

  addDetectedSample(sample: IBISample): void {
    if (this.state !== 'acquiring' && this.state !== 'measuring') return;
    if (sample.provenance?.method !== 'peak-detected') return;
    if (
      !Number.isFinite(sample.timestamp) ||
      !Number.isFinite(sample.interval) ||
      !Number.isFinite(sample.quality)
    ) {
      return;
    }

    this.samples.push(sample);
    if (sample.provenance.source === 'fused') {
      for (const source of this.activeSensors.keys()) this.contributingSources.add(source);
    } else {
      this.contributingSources.add(sample.provenance.source);
    }
    if (this.state === 'acquiring') {
      this.firstBeatAtMs = performance.now();
      this.setState('measuring');
    }
    this.refreshNoDataTimeout();
  }

  /** Progress follows retained beats. Only the timeout uses the wall clock since acquisition. */
  captureProgress(targetSeconds: number) {
    const { analyzedDurationSeconds } = measurementWindow(this.samples, CAPTURE_TRIM);
    const acquiring = this.firstBeatAtMs === null;
    const timedOut =
      this.firstBeatAtMs !== null &&
      performance.now() - this.firstBeatAtMs >= recordingLimitSeconds(targetSeconds) * 1_000;
    return {
      acquiring,
      analyzedSeconds: analyzedDurationSeconds,
      done: analyzedDurationSeconds >= targetSeconds || timedOut,
    };
  }

  addHeartRateEstimate(estimate: HeartRateEstimate): void {
    if (this.state !== 'acquiring' && this.state !== 'measuring') return;
    this.estimates.push(estimate);
  }

  /** A reading can't be used once a sensor fails partway, so it ends here instead of running on. */
  reportSensorError(error: Error, source: 'camera' | 'motion' | 'single' = 'single'): void {
    const message = error.message || 'The sensor stopped working. Please try again.';
    if (this.isStarting()) {
      this.startupErrors.set(
        source === 'camera' ? 'ppg' : source === 'motion' ? 'scg' : 'single',
        message
      );
      return;
    }
    this.endWithoutResult(message);
  }

  stop(finalized?: IBISample[] | FinalizedMeasurement): MeasurementSessionResult {
    if (this.hasEnded()) return this.getResult();

    const precomputedEligibility =
      finalized && !Array.isArray(finalized) ? finalized.eligibility : undefined;
    if (finalized) {
      this.samples = Array.isArray(finalized) ? [...finalized] : [...finalized.samples];
    }
    this.endCapture();

    if (precomputedEligibility) {
      this.eligibility = precomputedEligibility;
    } else {
      const sampleSpanSeconds =
        this.samples.length > 1
          ? Math.max(0, (this.samples.at(-1)!.timestamp - this.samples[0].timestamp) / 1_000)
          : 0;
      this.eligibility = evaluateMeasurementEligibility(
        this.samples,
        this.protocol,
        sampleSpanSeconds
      );
    }
    this.setState('complete');
    return this.getResult();
  }

  interrupt(reason: string): MeasurementSessionResult {
    if (this.hasEnded()) return this.getResult();
    this.endCapture();
    this.errorMessage = reason;
    this.setState('interrupted');
    return this.getResult();
  }

  getResult(): MeasurementSessionResult {
    return {
      state: this.state,
      samples: [...this.samples],
      estimates: [...this.estimates],
      activeSources:
        this.acquisitionSources.length > 0
          ? [...this.acquisitionSources]
          : [...this.activeSensors.keys()],
      eligibility: this.eligibility,
      errorMessage: this.errorMessage,
    };
  }

  private endWithoutResult(message?: string): void {
    if (this.state !== 'acquiring' && this.state !== 'measuring') return;
    this.endCapture();
    this.errorMessage = message;
    this.setState('no-data');
  }

  private hasEnded() {
    return (
      this.state === 'complete' ||
      this.state === 'failed' ||
      this.state === 'no-data' ||
      this.state === 'interrupted'
    );
  }

  private endCapture(): void {
    this.clearTimers();
    this.snapshotActiveSources();
    for (const sensor of this.pendingSensors.values()) {
      sensor.stop();
    }
    this.pendingSensors.clear();
    for (const sensor of this.activeSensors.values()) {
      sensor.stop();
    }
    this.activeSensors.clear();
  }

  private snapshotActiveSources(): void {
    const retainedSources = new Set<MeasurementSensorSource>();
    for (const sample of this.samples) {
      const source = sample.provenance?.source;
      if (source === 'ppg' || source === 'scg') {
        retainedSources.add(source);
      } else if (source === 'fused') {
        for (const activeSource of this.activeSensors.keys()) retainedSources.add(activeSource);
      }
    }
    const sources = retainedSources.size ? retainedSources : this.contributingSources;
    this.acquisitionSources = sources.size ? [...sources] : [...this.activeSensors.keys()];
  }

  private refreshNoDataTimeout(): void {
    this.clearNoDataTimeout();
    const settlingMs = this.state === 'acquiring' ? FIRST_BEAT_SETTLING_MS : 0;
    this.noDataTimeoutId = setTimeout(
      () => this.endWithoutResult(),
      settlingMs + NO_DATA_TIMEOUT_MS
    );
  }

  private clearNoDataTimeout(): void {
    if (this.noDataTimeoutId !== null) {
      clearTimeout(this.noDataTimeoutId);
      this.noDataTimeoutId = null;
    }
  }

  private clearTimers(): void {
    this.clearNoDataTimeout();
    if (this.elapsedIntervalId !== null) {
      clearInterval(this.elapsedIntervalId);
      this.elapsedIntervalId = null;
    }
  }

  private setState(state: MeasurementState): void {
    this.state = state;
    this.onStateChange?.(state);
  }

  private isStarting(): boolean {
    return this.state === 'starting';
  }
}
