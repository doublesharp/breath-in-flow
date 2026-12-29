import { mean, standardDeviation } from '../dsp/statistics.js';
import type { TimeDomainMetrics } from './types.js';

/**
 * Computes time-domain HRV metrics from a series of RR intervals (ms).
 */
export function computeTimeDomainMetrics(
  rrIntervals: number[],
  segmentStarts?: ReadonlySet<number>
): TimeDomainMetrics {
  if (rrIntervals.length === 0) {
    return {
      meanRR: 0,
      sdnn: 0,
      rmssd: 0,
      pnn50: 0,
      meanHR: 0,
      minHR: 0,
      maxHR: 0,
      hrRange: 0,
    };
  }

  const meanRR = mean(rrIntervals);
  const sdnn = standardDeviation(rrIntervals);
  let minRR = rrIntervals[0];
  let maxRR = rrIntervals[0];
  let pairs = 0;
  let sumSquares = 0;
  let count50 = 0;
  for (let i = 1; i < rrIntervals.length; i++) {
    const interval = rrIntervals[i];
    minRR = Math.min(minRR, interval);
    maxRR = Math.max(maxRR, interval);
    if (segmentStarts?.has(i)) continue;
    const diff = interval - rrIntervals[i - 1];
    pairs++;
    sumSquares += diff * diff;
    if (Math.abs(diff) > 50) count50++;
  }

  const rmssd = pairs ? Math.sqrt(sumSquares / pairs) : 0;
  const pnn50 = pairs ? (count50 / pairs) * 100 : 0;
  const meanHR = 60000 / meanRR;
  const minHR = 60000 / maxRR;
  const maxHR = 60000 / minRR;
  const hrRange = maxHR - minHR;

  return {
    meanRR,
    sdnn,
    rmssd,
    pnn50,
    meanHR,
    minHR,
    maxHR,
    hrRange,
  };
}
