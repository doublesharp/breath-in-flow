/**
 * Basic statistical functions for DSP operations.
 */

export function mean(data: readonly number[]): number {
  if (data.length === 0) return 0;
  return data.reduce((sum, val) => sum + val, 0) / data.length;
}

export function standardDeviation(data: readonly number[]): number {
  if (data.length < 2) return 0;
  const avg = mean(data);
  let sumSqDiff = 0;
  for (let i = 0; i < data.length; i++) {
    const diff = data[i] - avg;
    sumSqDiff += diff * diff;
  }
  return Math.sqrt(sumSqDiff / data.length);
}

export function median(data: readonly number[]): number {
  if (data.length === 0) return 0;
  const sorted = [...data].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function rms(data: number[]): number {
  if (data.length === 0) return 0;
  const sumOfSquares = data.reduce((sum, val) => sum + val * val, 0);
  return Math.sqrt(sumOfSquares / data.length);
}

function movingStatistic(
  data: number[],
  windowSize: number,
  statistic: (window: number[]) => number
): number[] {
  if (windowSize <= 0) return [];
  const halfWindow = Math.floor(windowSize / 2);
  return data.map((_, i) => {
    const start = Math.max(0, i - halfWindow);
    return statistic(data.slice(start, start + windowSize));
  });
}

export function movingAverage(data: number[], windowSize: number): number[] {
  return movingStatistic(data, windowSize, mean);
}

export function movingStandardDeviation(data: number[], windowSize: number): number[] {
  return movingStatistic(data, windowSize, standardDeviation);
}
