import { median, PEAK_TIMING_TOLERANCE_MS, type IBISample } from '@breath-in-flow/shared';

export interface FusedIBISample extends IBISample {
  source: 'ppg' | 'scg' | 'fused';
  ppgInterval?: number;
  scgInterval?: number;
  confidence: number;
}

interface SensorFusionCallbacks {
  onFusedIBI?: (sample: FusedIBISample) => void;
  onQualityChange?: (quality: number) => void;
}

type Source = 'ppg' | 'scg';

interface PendingSample {
  sample: IBISample;
  receivedAt: number;
}

const MATCH_WINDOW_MS = 100;
const OFFSET_DISCOVERY_WINDOW_MS = 160;
const OFFSET_CANDIDATE_LIMIT = 9;
const MIN_OFFSET_CANDIDATES = 3;

function hasDirectPeakProvenance(sample: IBISample, source: Source): boolean {
  return sample.provenance?.source === source && sample.provenance.method === 'peak-detected';
}

export class SensorFusionService {
  private callbacks: SensorFusionCallbacks = {};
  private pendingPPG: PendingSample[] = [];
  private pendingSCG: PendingSample[] = [];
  private offsetCandidates: number[] = [];
  private matchTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private lastEmitted: FusedIBISample | null = null;
  private consecutiveMatches = 0;
  private sourceQuality: Record<Source, number> = { ppg: 0, scg: 0 };
  private quality = 0;

  setCallbacks(callbacks: SensorFusionCallbacks): void {
    this.callbacks = callbacks;
  }

  addPPGSample(sample: IBISample): void {
    this.enqueue(sample, 'ppg', this.pendingPPG);
  }

  addSCGSample(sample: IBISample): void {
    this.enqueue(sample, 'scg', this.pendingSCG);
  }

  private enqueue(sample: IBISample, source: Source, queue: PendingSample[]): void {
    if (!hasDirectPeakProvenance(sample, source)) return;
    queue.push({ sample: { ...sample }, receivedAt: performance.now() });
    this.tryMatch();
    this.scheduleFlush();
  }

  getEstimatedOffset(): number | null {
    return this.offsetCandidates.length >= MIN_OFFSET_CANDIDATES
      ? median(this.offsetCandidates)
      : null;
  }

  /** Either sensor can carry a measurement alone, so the better one sets the quality. */
  setSourceQuality(source: Source, quality: number): void {
    this.sourceQuality[source] = quality;
    const best = Math.max(this.sourceQuality.ppg, this.sourceQuality.scg);
    if (best === this.quality) return;
    this.quality = best;
    this.callbacks.onQualityChange?.(best);
  }

  getQuality(): number {
    return this.quality;
  }

  reset(): void {
    this.pendingPPG = [];
    this.pendingSCG = [];
    this.offsetCandidates = [];
    this.lastEmitted = null;
    this.consecutiveMatches = 0;
    this.sourceQuality = { ppg: 0, scg: 0 };
    this.quality = 0;
    this.clearMatchTimeout();
  }

  private tryMatch(): void {
    while (true) {
      const match = this.findBestMatch();
      if (!match) return;

      // Remove both inputs together before emitting, so neither can later flush as a fallback.
      const [ppg] = this.pendingPPG.splice(match.ppgIndex, 1);
      const [scg] = this.pendingSCG.splice(match.scgIndex, 1);
      this.recordOffset(ppg.sample.timestamp - scg.sample.timestamp);
      this.emitMatch(ppg.sample, scg.sample);
    }
  }

  private findBestMatch(): { ppgIndex: number; scgIndex: number } | null {
    const estimatedOffset = this.getEstimatedOffset();
    const pairingWindow = estimatedOffset === null ? OFFSET_DISCOVERY_WINDOW_MS : MATCH_WINDOW_MS;
    let best: { ppgIndex: number; scgIndex: number; residual: number } | null = null;

    for (let ppgIndex = 0; ppgIndex < this.pendingPPG.length; ppgIndex++) {
      for (let scgIndex = 0; scgIndex < this.pendingSCG.length; scgIndex++) {
        const signedOffset =
          this.pendingPPG[ppgIndex].sample.timestamp - this.pendingSCG[scgIndex].sample.timestamp;
        const residual = Math.abs(signedOffset - (estimatedOffset ?? 0));
        if (residual <= pairingWindow && (best === null || residual < best.residual)) {
          best = { ppgIndex, scgIndex, residual };
        }
      }
    }

    return best;
  }

  private recordOffset(offset: number): void {
    this.offsetCandidates.push(offset);
    if (this.offsetCandidates.length > OFFSET_CANDIDATE_LIMIT) this.offsetCandidates.shift();
  }

  private emitMatch(ppgSample: IBISample, scgSample: IBISample): void {
    const fusedTimestamp = (ppgSample.timestamp + scgSample.timestamp) / 2;
    const intervalDiff = Math.abs(ppgSample.interval - scgSample.interval);
    let interval: number;
    let confidence: number;

    if (intervalDiff <= 30) {
      const totalQuality = ppgSample.quality + scgSample.quality;
      interval =
        totalQuality > 0
          ? (ppgSample.interval * ppgSample.quality + scgSample.interval * scgSample.quality) /
            totalQuality
          : (ppgSample.interval + scgSample.interval) / 2;
      this.consecutiveMatches++;
      confidence = Math.min(
        1,
        ((ppgSample.quality + scgSample.quality) / 2) * (this.consecutiveMatches >= 5 ? 1.2 : 1)
      );
    } else {
      // After a single-sensor fallback beat, one sensor's interval may span the missed
      // beat and overlap `lastEmitted`. Prefer the candidate consistent with the timeline.
      const previous = this.lastEmitted;
      let winner: IBISample | null = null;
      if (previous && previous.source !== 'fused') {
        const minPreviousBeat = previous.timestamp - PEAK_TIMING_TOLERANCE_MS;
        const ppgConsistent = fusedTimestamp - ppgSample.interval >= minPreviousBeat;
        const scgConsistent = fusedTimestamp - scgSample.interval >= minPreviousBeat;
        if (ppgConsistent !== scgConsistent) {
          winner = ppgConsistent ? ppgSample : scgSample;
        }
      }
      if (winner) {
        interval = winner.interval;
        confidence = winner.quality * 0.7;
      } else {
        interval = ppgSample.quality >= scgSample.quality ? ppgSample.interval : scgSample.interval;
        confidence = Math.max(ppgSample.quality, scgSample.quality) * 0.7;
      }
      this.consecutiveMatches = 0;
    }

    this.emit({
      timestamp: fusedTimestamp,
      interval,
      quality: confidence,
      provenance: { source: 'fused', method: 'peak-detected' },
      source: 'fused',
      ppgInterval: ppgSample.interval,
      scgInterval: scgSample.interval,
      confidence,
    });
  }

  private scheduleFlush(): void {
    this.clearMatchTimeout();
    const oldestArrival = Math.min(
      this.pendingPPG[0]?.receivedAt ?? Infinity,
      this.pendingSCG[0]?.receivedAt ?? Infinity
    );
    if (!Number.isFinite(oldestArrival)) return;

    const delay = Math.max(0, this.getPairingHorizonMs() - (performance.now() - oldestArrival));
    this.matchTimeoutId = setTimeout(() => this.flushExpired(), delay);
  }

  private flushExpired(): void {
    this.matchTimeoutId = null;
    const expiry = performance.now() - this.getPairingHorizonMs();
    const expired: Array<{ sample: IBISample; source: Source }> = [];

    const drain = (queue: PendingSample[], source: Source) => {
      while (queue.length && queue[0].receivedAt <= expiry) {
        expired.push({ sample: queue.shift()!.sample, source });
      }
    };
    drain(this.pendingPPG, 'ppg');
    drain(this.pendingSCG, 'scg');

    for (const { sample, source } of expired.sort(
      (left, right) => left.sample.timestamp - right.sample.timestamp
    )) {
      this.emitFallback(sample, source);
    }
    if (expired.length > 0) this.consecutiveMatches = 0;
    this.scheduleFlush();
  }

  private getPairingHorizonMs(): number {
    const estimatedOffset = this.getEstimatedOffset();
    if (estimatedOffset === null) return OFFSET_DISCOVERY_WINDOW_MS;
    return Math.min(Math.abs(estimatedOffset), OFFSET_DISCOVERY_WINDOW_MS) + MATCH_WINDOW_MS;
  }

  private emitFallback(sample: IBISample, source: Source): void {
    this.emit({
      ...sample,
      source,
      ...(source === 'ppg' ? { ppgInterval: sample.interval } : { scgInterval: sample.interval }),
      confidence: sample.quality * 0.8,
    });
  }

  private emit(sample: FusedIBISample): void {
    // A late second sensor can miss the match timeout yet describe the same beat.
    // Switch timelines only if the new interval starts near or after our last beat.
    const previous = this.lastEmitted;
    if (previous) {
      if (sample.timestamp <= previous.timestamp) return;
      if (
        sample.source !== previous.source &&
        sample.timestamp - sample.interval < previous.timestamp - PEAK_TIMING_TOLERANCE_MS
      )
        return;
    }
    this.lastEmitted = sample;
    this.callbacks.onFusedIBI?.(sample);
  }

  private clearMatchTimeout(): void {
    if (this.matchTimeoutId !== null) {
      clearTimeout(this.matchTimeoutId);
      this.matchTimeoutId = null;
    }
  }
}

export function createSensorFusionService(): SensorFusionService {
  return new SensorFusionService();
}

export const sensorFusionService = createSensorFusionService();
