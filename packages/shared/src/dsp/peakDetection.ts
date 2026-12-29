import { median } from './statistics.js';

export interface PeakDetectionOptions {
  minPeakDistance: number; // Minimum samples between peaks (refractory period)
  thresholdFactor?: number; // Standard deviations above the mean (default 0.5)
  adaptiveWindow?: number; // Positive integer count of samples for adaptive threshold (default 10)
  minProminence?: number; // Fraction of batch range or streaming adaptive-window range (default 0)
  adaptiveRefractory?: boolean; // Streaming only, adapt to recent IBIs (default false)
}

export interface DetectedPeak {
  index: number;
  amplitude: number;
  timestamp?: number;
}

function windowSize(adaptiveWindow = 10): number {
  if (!Number.isSafeInteger(adaptiveWindow) || adaptiveWindow < 1) {
    throw new RangeError('Adaptive window must be a positive integer');
  }
  return adaptiveWindow;
}

// Both modes use the samples up to and including the candidate. In a ring
// buffer, logical indices are relative to the oldest sample.
function windowThreshold(
  signal: ArrayLike<number>,
  start: number,
  endInclusive: number,
  thresholdFactor: number,
  head = 0
): number {
  const count = endInclusive - start + 1;
  let sum = 0;
  for (let i = start; i <= endInclusive; i++) {
    const slot = head + i;
    sum += signal[slot >= signal.length ? slot - signal.length : slot];
  }
  const avg = sum / count;

  let sqDiffSum = 0;
  for (let i = start; i <= endInclusive; i++) {
    const slot = head + i;
    const diff = signal[slot >= signal.length ? slot - signal.length : slot] - avg;
    sqDiffSum += diff * diff;
  }
  return avg + thresholdFactor * Math.sqrt(sqDiffSum / count);
}

function signalRange(signal: number[]): number {
  let min = signal[0];
  let max = signal[0];
  for (let i = 1; i < signal.length; i++) {
    if (signal[i] < min) min = signal[i];
    if (signal[i] > max) max = signal[i];
  }
  return max - min;
}

/**
 * Find each sample's minimum up to the nearest strictly higher sample (or edge).
 * Scan left-to-right for left minima, and right-to-left for right minima.
 */
function prominenceMinima(signal: number[], direction: 1 | -1): number[] {
  const minima = new Array<number>(signal.length);
  const stack: number[] = [];
  const start = direction === 1 ? 0 : signal.length - 1;

  for (let i = start; i >= 0 && i < signal.length; i += direction) {
    let minimum = signal[i];
    // Stack heights decrease strictly. Each removed sample carries the minimum
    // back to its higher neighbor, so smaller shoulders and equal peaks cannot
    // truncate a valley. Each index is pushed and popped at most once: O(N).
    while (stack.length > 0 && signal[stack[stack.length - 1]] <= signal[i]) {
      minimum = Math.min(minimum, minima[stack.pop()!]);
    }
    minima[i] = minimum;
    stack.push(i);
  }

  return minima;
}

/**
 * Detect peaks in a signal array (batch mode).
 * A peak is a local maximum above the adaptive threshold, with minimum distance enforced.
 * Optional prominence filter rejects small bumps relative to the signal range.
 */
export function detectPeaks(signal: number[], options: PeakDetectionOptions): DetectedPeak[] {
  const { minPeakDistance } = options;
  const thresholdFactor = options.thresholdFactor ?? 0.5;
  const adaptiveWindow = windowSize(options.adaptiveWindow);
  const minProminenceFraction = options.minProminence ?? 0;

  if (signal.length < 3 || Number.isNaN(minProminenceFraction)) return [];

  const candidatePeaks: DetectedPeak[] = [];

  for (let i = 1; i < signal.length - 1; i++) {
    const val = signal[i];
    if (val > signal[i - 1] && val > signal[i + 1]) {
      const windowStart = Math.max(0, i - adaptiveWindow + 1);
      if (val > windowThreshold(signal, windowStart, i, thresholdFactor)) {
        candidatePeaks.push({ index: i, amplitude: val });
      }
    }
  }

  if (candidatePeaks.length === 0) return [];

  const range = minProminenceFraction > 0 ? signalRange(signal) : 0;
  const minProminenceAbs = minProminenceFraction * range;
  const leftMinima = minProminenceFraction > 0 ? prominenceMinima(signal, 1) : [];
  const rightMinima = minProminenceFraction > 0 ? prominenceMinima(signal, -1) : [];

  const peaks: DetectedPeak[] = [];
  let lastPeakIndex = -minPeakDistance;
  for (const peak of candidatePeaks) {
    const peakIdx = peak.index;
    if (peakIdx - lastPeakIndex < minPeakDistance) continue;
    if (minProminenceFraction > 0) {
      const referenceValley = Math.max(leftMinima[peakIdx], rightMinima[peakIdx]);
      if (!(peak.amplitude - referenceValley >= minProminenceAbs)) continue;
    }
    // Only accepted peaks start the refractory period.
    peaks.push(peak);
    lastPeakIndex = peakIdx;
  }

  return peaks;
}

/**
 * Time of the crest around a local maximum: the top of the parabola through the sample and
 * its two neighbors. Samples from a 30 fps camera are 33 ms apart, and rounding each beat to
 * one of them adds about 24 ms of false variation to RMSSD.
 */
function crestTime(
  prevValue: number,
  sampleValue: number,
  nextValue: number,
  before: number | undefined,
  sample: number | undefined,
  after: number | undefined
): number | undefined {
  if (before === undefined || sample === undefined || after === undefined) return sample;
  if (!(before < sample && sample < after)) return sample;

  // The slope is `rise` halfway before the sample and `-fall` halfway after it.
  const rise = (sampleValue - prevValue) / (sample - before);
  const fall = (sampleValue - nextValue) / (after - sample);
  if (!(rise > 0 && fall > 0 && Number.isFinite(rise + fall))) return sample;
  return (before + sample) / 2 + ((after - before) / 2) * (rise / (rise + fall));
}

/**
 * Streaming peak detector for real-time sample-by-sample processing.
 * Uses a lookback window to determine if the previous sample was a local maximum.
 */
export class StreamingPeakDetector {
  private options: Required<PeakDetectionOptions>;
  private readonly capacity: number;
  private buffer: Float64Array;
  private timestamps: (number | undefined)[];
  private head = 0;
  private count = 0;
  private lastPeakIndex = -Infinity;
  private sampleIndex = 0;

  private recentIntervals: number[] = [];
  private currentRefractoryPeriod: number;

  constructor(options: PeakDetectionOptions) {
    this.options = {
      minPeakDistance: options.minPeakDistance,
      thresholdFactor: options.thresholdFactor ?? 0.5,
      adaptiveWindow: windowSize(options.adaptiveWindow),
      minProminence: options.minProminence ?? 0,
      adaptiveRefractory: options.adaptiveRefractory ?? false,
    };
    this.capacity = Math.max(3, this.options.adaptiveWindow + 1);
    this.buffer = new Float64Array(this.capacity);
    this.timestamps = new Array<number | undefined>(this.capacity);
    this.currentRefractoryPeriod = options.minPeakDistance;
  }

  private valueAt(logicalIndex: number): number {
    const slot = this.head + logicalIndex;
    return this.buffer[slot >= this.capacity ? slot - this.capacity : slot];
  }

  private timeAt(logicalIndex: number): number | undefined {
    const slot = this.head + logicalIndex;
    return this.timestamps[slot >= this.capacity ? slot - this.capacity : slot];
  }

  /**
   * Add a new sample. Returns a DetectedPeak if the previous sample is identified as a peak.
   */
  addSample(value: number, timestamp?: number): DetectedPeak | null {
    const currentIndex = this.sampleIndex++;
    if (!Number.isFinite(value) || (timestamp !== undefined && !Number.isFinite(timestamp))) {
      // A missing sample breaks the signal, but still occupies its global index.
      this.clearWindow();
      return null;
    }
    // Keep the candidate's adaptive window and its confirming next sample.
    // Overwrite oldest slot in-place so flat/noisy streams stay O(1) and bounded.
    if (this.count < this.capacity) {
      this.buffer[this.count] = value;
      this.timestamps[this.count] = timestamp;
      this.count++;
    } else {
      this.buffer[this.head] = value;
      this.timestamps[this.head] = timestamp;
      this.head++;
      if (this.head === this.capacity) this.head = 0;
    }
    if (this.count < 3) return null;

    const candidateBufferIdx = this.count - 2;
    const candidateValue = this.valueAt(candidateBufferIdx);
    const prevValue = this.valueAt(candidateBufferIdx - 1);
    const nextValue = value;

    if (candidateValue <= prevValue || candidateValue <= nextValue) {
      return null;
    }

    const candidateGlobalIndex = currentIndex - 1;

    if (candidateGlobalIndex - this.lastPeakIndex < this.currentRefractoryPeriod) return null;

    // The confirming sample must not contribute to the candidate's threshold.
    const windowStart = Math.max(0, candidateBufferIdx - this.options.adaptiveWindow + 1);
    const threshold = windowThreshold(
      this.buffer,
      windowStart,
      candidateBufferIdx,
      this.options.thresholdFactor,
      this.head
    );

    if (!(candidateValue > threshold)) return null;

    if (this.options.minProminence > 0) {
      // Old amplitude excursions must age out of the prominence reference.
      let minVal = this.valueAt(0);
      let maxVal = minVal;
      for (let i = 1; i < this.count; i++) {
        const v = this.valueAt(i);
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
      const minProminenceAbs = this.options.minProminence * (maxVal - minVal);

      const bufferStartIndex = currentIndex - this.count + 1;
      const valleyStart = Math.max(0, this.lastPeakIndex - bufferStartIndex + 1);
      let nearestValley = this.valueAt(valleyStart);
      for (let i = valleyStart + 1; i < this.count; i++) {
        const v = this.valueAt(i);
        if (v < nearestValley) nearestValley = v;
      }
      const prominence = candidateValue - nearestValley;

      if (prominence < minProminenceAbs) {
        return null;
      }
    }

    if (this.options.adaptiveRefractory && this.lastPeakIndex !== -Infinity) {
      const interval = candidateGlobalIndex - this.lastPeakIndex;
      this.recentIntervals.push(interval);
      if (this.recentIntervals.length > 5) {
        this.recentIntervals.shift();
      }
      if (this.recentIntervals.length >= 2) {
        const medianInterval = median(this.recentIntervals);
        // Set refractory to 40% of median interval, but not less than configured minimum
        this.currentRefractoryPeriod = Math.max(
          this.options.minPeakDistance,
          Math.round(medianInterval * 0.4)
        );
      }
    }

    this.lastPeakIndex = candidateGlobalIndex;

    return {
      index: candidateGlobalIndex,
      amplitude: candidateValue,
      timestamp: crestTime(
        prevValue,
        candidateValue,
        nextValue,
        this.timeAt(candidateBufferIdx - 1),
        this.timeAt(candidateBufferIdx),
        this.timeAt(candidateBufferIdx + 1)
      ),
    };
  }

  reset(): void {
    this.sampleIndex = 0;
    this.clearWindow();
  }

  private clearWindow(): void {
    this.head = 0;
    this.count = 0;
    this.lastPeakIndex = -Infinity;
    this.recentIntervals.length = 0;
    this.currentRefractoryPeriod = this.options.minPeakDistance;
  }
}
