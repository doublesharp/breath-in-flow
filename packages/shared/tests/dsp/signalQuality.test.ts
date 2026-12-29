import { describe, it, expect } from 'vitest';
import { assessSignalQuality, assessIBIQuality } from '../../src/dsp/signalQuality.js';
import type { DetectedPeak } from '../../src/dsp/peakDetection.js';
import { signedNoise } from '../random.js';
import { generateSine } from './signals.js';

function createRegularPeaks(count: number, spacing: number, amplitude = 1): DetectedPeak[] {
  return Array.from({ length: count }, (_, i) => ({
    index: (i + 0.25) * spacing,
    amplitude,
  }));
}

describe('assessSignalQuality', () => {
  it('keeps a negative-baseline signal quality within the documented range', () => {
    const quality = assessSignalQuality(
      [-5, -4, -5, -4, -5],
      [
        { index: 1, amplitude: -4 },
        { index: 3, amplitude: -4 },
      ]
    );
    expect(quality).toBeGreaterThanOrEqual(0);
    expect(quality).toBeLessThanOrEqual(1);
  });

  it('returns high quality for perfect sine wave with regular peaks', () => {
    const signal = generateSine(1, 100, 600, 1);
    const peaks = createRegularPeaks(5, 100, 1.0);
    const quality = assessSignalQuality(signal, peaks);
    expect(quality).toBeGreaterThan(0.6);
  });

  it('returns low quality for random noise with irregular peak positions', () => {
    const signal = Array.from({ length: 500 }, signedNoise(123));
    const peaks: DetectedPeak[] = [
      { index: 10, amplitude: 0.5 },
      { index: 25, amplitude: 0.9 },
      { index: 100, amplitude: 0.3 },
      { index: 150, amplitude: 0.8 },
      { index: 160, amplitude: 0.4 },
    ];
    const quality = assessSignalQuality(signal, peaks);
    expect(quality).toBeLessThan(0.7);
  });

  it('returns 0 for fewer than 2 peaks', () => {
    const signal = generateSine(1, 100, 200, 1);
    expect(assessSignalQuality(signal, [])).toBe(0);
    expect(assessSignalQuality(signal, [{ index: 25, amplitude: 1 }])).toBe(0);
  });

  it('consistent amplitudes improve quality score', () => {
    const signal = generateSine(1, 100, 600, 1);

    const consistentPeaks = createRegularPeaks(5, 100);
    const amplitudes = [0.25, 1.75, 0.5, 1.5, 1]; // Same mean and SNR as the reference.
    const inconsistentPeaks = consistentPeaks.map((peak, i) => ({
      ...peak,
      amplitude: amplitudes[i],
    }));

    const qualityConsistent = assessSignalQuality(signal, consistentPeaks);
    const qualityInconsistent = assessSignalQuality(signal, inconsistentPeaks);

    expect(qualityConsistent).toBeGreaterThan(qualityInconsistent);
  });
});

describe('assessIBIQuality', () => {
  it('returns high quality for physiologically valid IBIs', () => {
    // Normal resting HR ~60-70 bpm = 857-1000 ms intervals
    const intervals = [900, 920, 910, 890, 930, 905, 915];
    const quality = assessIBIQuality(intervals);
    expect(quality).toBeGreaterThan(0.8);
  });

  it('returns low quality for intervals outside physiological range', () => {
    const intervals = [100, 150, 2500, 3000, 50, 200];
    const quality = assessIBIQuality(intervals);
    expect(quality).toBeLessThan(0.5);
  });

  it('returns 0 for empty array', () => {
    expect(assessIBIQuality([])).toBe(0);
  });

  it('returns 1 for single physiological interval', () => {
    expect(assessIBIQuality([800])).toBe(1);
  });

  it('returns 0 for single non-physiological interval', () => {
    expect(assessIBIQuality([50])).toBe(0);
  });

  it('penalizes sudden large jumps in interval series', () => {
    const stableIntervals = [900, 910, 890, 905, 895, 900, 910];
    const artifactIntervals = [900, 910, 500, 905, 895, 900, 910]; // 500ms is a big jump

    const stableQuality = assessIBIQuality(stableIntervals);
    const artifactQuality = assessIBIQuality(artifactIntervals);

    expect(stableQuality).toBeGreaterThan(artifactQuality);
  });

  it.each([300, 2000])('includes the %i ms boundary', (interval) => {
    expect(assessIBIQuality([interval, interval])).toBe(1);
  });
});
