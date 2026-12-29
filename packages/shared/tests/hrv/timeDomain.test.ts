import { describe, it, expect } from 'vitest';
import { computeTimeDomainMetrics } from '../../src/hrv/timeDomain.js';

describe('computeTimeDomainMetrics', () => {
  it('computes population statistics and successive differences on known intervals', () => {
    const result = computeTimeDomainMetrics([800, 810, 790, 800, 820]);
    expect(result.meanRR).toBe(804);
    expect(result.meanHR).toBeCloseTo(60000 / 804, 10);
    expect(result.sdnn).toBeCloseTo(Math.sqrt(104), 10);
    expect(result.rmssd).toBeCloseTo(Math.sqrt(250), 10);
    expect(result.pnn50).toBe(0);
    expect(result.minHR).toBeCloseTo(60000 / 820, 10);
    expect(result.maxHR).toBeCloseTo(60000 / 790, 10);
    expect(result.hrRange).toBeCloseTo(60000 / 790 - 60000 / 820, 10);
  });

  it('excludes both signs of an exact 50 ms difference from pNN50', () => {
    expect(computeTimeDomainMetrics([800, 850, 800, 851, 800]).pnn50).toBe(50);
  });

  it('computes pnn50 with differences > 50ms', () => {
    // successive diffs: 100, -100, 100 → all > 50ms
    const rr = [800, 900, 800, 900];
    const result = computeTimeDomainMetrics(rr);
    expect(result.pnn50).toBe(100);
  });

  it('computes pnn50 with mixed differences', () => {
    // diffs: 60, -10 → 1 out of 2 > 50ms → 50%
    const rr = [800, 860, 850];
    const result = computeTimeDomainMetrics(rr);
    expect(result.pnn50).toBe(50);
  });

  it('handles single interval (edge case)', () => {
    const rr = [1000];
    const result = computeTimeDomainMetrics(rr);
    expect(result.meanRR).toBe(1000);
    expect(result.sdnn).toBe(0);
    expect(result.rmssd).toBe(0);
    expect(result.pnn50).toBe(0);
    expect(result.meanHR).toBe(60);
    expect(result.minHR).toBe(60);
    expect(result.maxHR).toBe(60);
    expect(result.hrRange).toBe(0);
  });

  it('handles empty array', () => {
    expect(computeTimeDomainMetrics([])).toEqual({
      meanRR: 0,
      sdnn: 0,
      rmssd: 0,
      pnn50: 0,
      meanHR: 0,
      minHR: 0,
      maxHR: 0,
      hrRange: 0,
    });
  });

  it('computes correct metrics for uniform intervals', () => {
    const rr = [1000, 1000, 1000, 1000, 1000];
    const result = computeTimeDomainMetrics(rr);
    expect(result.meanRR).toBe(1000);
    expect(result.sdnn).toBe(0);
    expect(result.rmssd).toBe(0);
    expect(result.pnn50).toBe(0);
    expect(result.meanHR).toBe(60);
    expect(result.hrRange).toBe(0);
  });
});
