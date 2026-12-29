import type { HeartRateEstimate, IBISample } from '@breath-in-flow/shared';

export type SensorStartFailureReason =
  'permission-denied' | 'unavailable' | 'device-busy' | 'start-failed';

export type SensorStartResult =
  | { ok: true }
  | {
      ok: false;
      reason: SensorStartFailureReason;
      message: string;
    };

export type SensorStatus = 'idle' | 'initializing' | 'capturing' | 'error';

export interface SensorCallbacks {
  onIBI?: (sample: IBISample) => void;
  onHeartRateEstimate?: (estimate: HeartRateEstimate) => void;
  onRawSignal?: (value: number, timestamp: number) => void;
  onQualityChange?: (quality: number) => void;
  onError?: (error: Error) => void;
  onStatusChange?: (status: SensorStatus) => void;
}

export interface AutocorrelationOptions {
  sampleRateHz: number;
  minBpm: number;
  maxBpm: number;
  minCorrelation: number;
}

export interface AutocorrelationResult {
  lag: number;
  correlation: number;
  intervalMs: number;
  bpm: number;
}

export function sensorStartFailure(
  reason: SensorStartFailureReason,
  message: string
): SensorStartResult {
  return { ok: false, reason, message };
}

/**
 * Normalized autocorrelation HR estimator shared by PPG and SCG fallbacks.
 * Uses prefix sums of squared centered samples so lag energy normalization is O(1).
 */
export function estimateHeartRateByAutocorrelation(
  samples: readonly number[],
  options: AutocorrelationOptions
): AutocorrelationResult | null {
  const N = samples.length;
  if (N < 2 || options.sampleRateHz <= 0) return null;

  let sum = 0;
  for (let i = 0; i < N; i++) sum += samples[i];
  const avg = sum / N;

  const centered = new Float64Array(N);
  const prefixSq = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    const v = samples[i] - avg;
    centered[i] = v;
    prefixSq[i + 1] = prefixSq[i] + v * v;
  }
  const totalSq = prefixSq[N];

  const minLag = Math.max(1, Math.ceil((options.sampleRateHz * 60) / options.maxBpm));
  const maxLag = Math.floor((options.sampleRateHz * 60) / options.minBpm);

  const correlations: Array<{ lag: number; ncc: number }> = [];
  let bestLag = 0;
  let bestCorr = -Infinity;

  for (let lag = minLag; lag <= maxLag && lag < N; lag++) {
    const len = N - lag;
    let corr = 0;
    for (let i = 0; i < len; i++) {
      corr += centered[i] * centered[i + lag];
    }
    const norm1 = prefixSq[len];
    const norm2 = Math.max(0, totalSq - prefixSq[lag]);
    const denom = Math.sqrt(norm1 * norm2);
    const ncc = denom > 0 ? corr / denom : 0;

    correlations.push({ lag, ncc });
    if (ncc > bestCorr) {
      bestCorr = ncc;
      bestLag = lag;
    }
  }

  // A second or third period can align better on the discrete sampling grid.
  // Prefer the first comparable peak, without admitting out-of-range lags.
  if (bestCorr >= options.minCorrelation) {
    const localPeak = correlations.find((point, index) => {
      const previous = correlations[index - 1]?.ncc ?? -Infinity;
      const next = correlations[index + 1]?.ncc ?? -Infinity;
      return (
        point.ncc >= Math.max(options.minCorrelation, bestCorr * 0.8) &&
        point.ncc >= previous &&
        point.ncc >= next
      );
    });
    if (localPeak) {
      bestLag = localPeak.lag;
      bestCorr = localPeak.ncc;
    }
  }

  if (bestCorr < options.minCorrelation || bestLag === 0) return null;

  const intervalMs = (bestLag / options.sampleRateHz) * 1000;
  return {
    lag: bestLag,
    correlation: bestCorr,
    intervalMs,
    bpm: 60000 / intervalMs,
  };
}
