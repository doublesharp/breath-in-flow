import type { StressDataPoint } from './types';

// A fixed example, independent of the dates and length of any saved practice.
export function createDemoSession() {
  const sample = (minutes: number, values: number[]): StressDataPoint[] =>
    values.map((value, i) => ({
      timestamp: new Date(2025, 0, 15, 10, minutes + 5 * i),
      value,
      source: 'demo',
    }));
  return {
    preData: sample(-10, [47, 51]),
    duringData: sample(0, [49, 42, 39, 36]),
    postData: sample(20, [34, 38]),
  };
}
