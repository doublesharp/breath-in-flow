export interface MotionDecision {
  /** Whether this sample is consistent with the recent resting-motion distribution. */
  accepted: boolean;
  /** Bounded artifact intensity: 0 is resting and 1 is at or beyond rejection. */
  score: number;
  baseline: number;
  threshold: number;
}

const HISTORY_LIMIT = 60;
const WARM_UP_SAMPLES = 12;
const MAD_MULTIPLIER = 6;
const RELATIVE_NOISE_FLOOR = 0.015;
const ABSOLUTE_NOISE_FLOOR = 0.001;

function medianInPlace(values: Float64Array): number {
  values.sort();
  const middle = values.length >> 1;
  return values.length % 2 === 0 ? (values[middle - 1] + values[middle]) / 2 : values[middle];
}

/**
 * Rejects movement transients using a bounded rolling median and median
 * absolute deviation. Values are deliberately scale-relative so the same
 * physical movement is handled consistently across accelerometer units.
 */
export class AdaptiveMotionGate {
  private readonly history = new Float64Array(HISTORY_LIMIT);
  private readonly scratch = new Float64Array(HISTORY_LIMIT);
  private historyCount = 0;
  private historyWrite = 0;
  private reacquisitionValues: number[] = [];

  addSample(magnitude: number, timestamp: number): MotionDecision {
    if (!Number.isFinite(magnitude) || !Number.isFinite(timestamp)) {
      this.reacquisitionValues = [];
      return { accepted: false, score: 1, baseline: 0, threshold: ABSOLUTE_NOISE_FLOOR };
    }

    if (this.historyCount < WARM_UP_SAMPLES) {
      this.addAcceptedSample(magnitude);
      return { accepted: true, score: 0, baseline: this.historyMedian(), threshold: 0 };
    }

    const baseline = this.historyMedian();
    const count = this.historyCount;
    for (let i = 0; i < count; i++) {
      this.scratch[i] = Math.abs(this.history[i] - baseline);
    }
    const mad = medianInPlace(this.scratch.subarray(0, count));
    const threshold = Math.max(
      MAD_MULTIPLIER * mad,
      Math.abs(baseline) * RELATIVE_NOISE_FLOOR,
      ABSOLUTE_NOISE_FLOOR
    );
    const score = Math.min(1, Math.abs(magnitude - baseline) / threshold);
    const accepted = score < 1;

    if (accepted) {
      this.reacquisitionValues = [];
      this.addAcceptedSample(magnitude);
      return { accepted, score, baseline, threshold };
    }

    // Reacquire a shifted resting gravity magnitude (for example, after lowering
    // the phone from hand to chest) once a full warm-up run is steady again.
    const spreadTolerance = Math.max(
      Math.abs(magnitude) * RELATIVE_NOISE_FLOOR,
      ABSOLUTE_NOISE_FLOOR
    );
    let minVal = magnitude;
    let maxVal = magnitude;
    for (let i = 0; i < this.reacquisitionValues.length; i++) {
      const value = this.reacquisitionValues[i];
      if (value < minVal) minVal = value;
      if (value > maxVal) maxVal = value;
    }
    if (maxVal - minVal <= spreadTolerance) {
      this.reacquisitionValues.push(magnitude);
      if (this.reacquisitionValues.length >= WARM_UP_SAMPLES) {
        this.historyCount = 0;
        this.historyWrite = 0;
        for (const value of this.reacquisitionValues) {
          this.addAcceptedSample(value);
        }
        this.reacquisitionValues = [];
        return {
          accepted: true,
          score: 0,
          baseline: this.historyMedian(),
          threshold: spreadTolerance,
        };
      }
    } else {
      this.reacquisitionValues = [magnitude];
    }

    return { accepted, score, baseline, threshold };
  }

  reset(): void {
    this.historyCount = 0;
    this.historyWrite = 0;
    this.reacquisitionValues = [];
  }

  getHistoryLength(): number {
    return this.historyCount;
  }

  private historyMedian(): number {
    const count = this.historyCount;
    for (let i = 0; i < count; i++) {
      this.scratch[i] = this.history[i];
    }
    return medianInPlace(this.scratch.subarray(0, count));
  }

  private addAcceptedSample(magnitude: number): void {
    this.history[this.historyWrite] = magnitude;
    this.historyWrite = (this.historyWrite + 1) % HISTORY_LIMIT;
    if (this.historyCount < HISTORY_LIMIT) this.historyCount++;
  }
}
