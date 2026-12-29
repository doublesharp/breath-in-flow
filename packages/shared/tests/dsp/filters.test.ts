import { createRng, randomInt } from '../random.js';
import { describe, it, expect } from 'vitest';
import {
  BiquadFilter,
  createLowpassFilter,
  createHighpassFilter,
  createBandpassFilter,
} from '../../src/dsp/filters.js';
import { rms } from '../../src/dsp/statistics.js';

/**
 * Generate a composite sinusoidal signal.
 * Returns N samples at the given sample rate combining multiple frequency components.
 */
function generateSineSignal(
  frequencies: number[],
  amplitudes: number[],
  sampleRateHz: number,
  numSamples: number
): number[] {
  const signal: number[] = [];
  for (let n = 0; n < numSamples; n++) {
    let sample = 0;
    for (let f = 0; f < frequencies.length; f++) {
      sample += amplitudes[f] * Math.sin((2 * Math.PI * frequencies[f] * n) / sampleRateHz);
    }
    signal.push(sample);
  }
  return signal;
}

// Project one whole second of steady-state samples onto both quadratures
// to isolate each injected tone despite filter phase delay.
function toneAmplitude(output: number[], frequency: number, sampleRate: number): number {
  const samples = output.slice(-sampleRate);
  expect(samples).toHaveLength(sampleRate);
  let cos = 0;
  let sin = 0;
  for (const [index, value] of samples.entries()) {
    const phase = (2 * Math.PI * frequency * index) / sampleRate;
    cos += value * Math.cos(phase);
    sin += value * Math.sin(phase);
  }
  return (2 * Math.hypot(cos, sin)) / sampleRate;
}

describe('BiquadFilter', () => {
  it('produces output for each sample', () => {
    const filter = new BiquadFilter([1, 0, 0], [1, 0, 0]);
    expect(filter.filter(1)).toBe(1);
    expect(filter.filter(2)).toBe(2);
  });

  it('reset clears internal state', () => {
    const filter = new BiquadFilter([0.5, 0.5, 0], [1, 0, 0]);
    const impulse = () => [1, 0, 0, 0].map((value) => filter.filter(value));
    expect(impulse()).toEqual([0.5, 0.5, 0, 0]);
    filter.filter(1);
    filter.reset();
    expect(impulse()).toEqual([0.5, 0.5, 0, 0]);
  });
});

describe('SOSFilter', () => {
  it('filterBatch matches sequential filter() calls', () => {
    const fs = 1000;
    const filter1 = createLowpassFilter(100, fs);
    const filter2 = createLowpassFilter(100, fs);
    const signal = [1, -1, 0.5, -0.5, 0.25, -0.25, 0, 0.1, -0.1, 0];

    const batchResult = filter1.filterBatch(signal);
    const sequentialResult = signal.map((s) => filter2.filter(s));

    expect(batchResult).toEqual(sequentialResult);
  });

  it('reset clears state so repeated filterBatch gives same result', () => {
    const filter = createLowpassFilter(100, 1000);
    const signal = [1, 2, 3, 4, 5, 4, 3, 2, 1];

    const result1 = filter.filterBatch(signal);
    filter.reset();
    const result2 = filter.filterBatch(signal);

    expect(result1).toHaveLength(signal.length);
    expect(result2).toEqual(result1);
  });
});

describe.each([
  { kind: 'lowpass', create: createLowpassFilter },
  { kind: 'highpass', create: createHighpassFilter },
])('$kind filter', ({ kind, create }) => {
  it.each([1, 2, 3, 4, 5, 6])('has the Butterworth magnitude response for order %i', (order) => {
    for (const frequency of [5, 10, 20]) {
      const signal = generateSineSignal([frequency], [1], 100, 2000);
      const output = create(10, 100, order).filterBatch(signal);
      const ratio = Math.tan((Math.PI * frequency) / 100) / Math.tan((Math.PI * 10) / 100);
      const warpedRatio = kind === 'lowpass' ? ratio : 1 / ratio;
      const expectedGain = 1 / Math.sqrt(1 + warpedRatio ** (2 * order));
      expect(rms(output.slice(1000)) / rms(signal.slice(1000))).toBeCloseTo(expectedGain, 8);
    }
  });
});

describe('createLowpassFilter', () => {
  it('attenuates 50 Hz and passes 1 Hz in the same signal', () => {
    const signal = generateSineSignal([1, 50], [1, 1], 1000, 2000);
    const output = createLowpassFilter(10, 1000).filterBatch(signal);
    expect(toneAmplitude(output, 1, 1000)).toBeGreaterThan(0.99);
    expect(toneAmplitude(output, 50, 1000)).toBeLessThan(0.05);
  });

  it('passes DC component largely unchanged', () => {
    const fs = 1000;
    const filter = createLowpassFilter(50, fs);
    const dcSignal = new Array(1000).fill(1);
    const filtered = filter.filterBatch(dcSignal);
    const steadyState = filtered.slice(500);
    const avg = steadyState.reduce((a, b) => a + b, 0) / steadyState.length;
    expect(avg).toBeCloseTo(1, 1);
  });
});

describe('createHighpassFilter', () => {
  it('attenuates 1 Hz and passes 100 Hz in the same signal', () => {
    const signal = generateSineSignal([1, 100], [1, 1], 1000, 2000);
    const output = createHighpassFilter(10, 1000).filterBatch(signal);
    expect(toneAmplitude(output, 1, 1000)).toBeLessThan(0.02);
    expect(toneAmplitude(output, 100, 1000)).toBeGreaterThan(0.99);
  });

  it('blocks DC component', () => {
    const fs = 1000;
    const filter = createHighpassFilter(5, fs);
    const dcSignal = new Array(1000).fill(1);
    const filtered = filter.filterBatch(dcSignal);
    const steadyState = filtered.slice(500);
    const avg = Math.abs(steadyState.reduce((a, b) => a + b, 0) / steadyState.length);
    expect(avg).toBeLessThan(0.1);
  });
});

describe('createBandpassFilter', () => {
  it.each([1, 3, 4])('uses order %i for each cascaded bandpass leg', (order) => {
    const signal = generateSineSignal([10], [1], 100, 2000);
    const output = createBandpassFilter(5, 20, 100, order).filterBatch(signal);
    const lowRatio = Math.tan((Math.PI * 5) / 100) / Math.tan((Math.PI * 10) / 100);
    const highRatio = Math.tan((Math.PI * 10) / 100) / Math.tan((Math.PI * 20) / 100);
    const expectedGain =
      1 / Math.sqrt((1 + lowRatio ** (2 * order)) * (1 + highRatio ** (2 * order)));
    expect(rms(output.slice(1000)) / rms(signal.slice(1000))).toBeCloseTo(expectedGain, 8);
  });

  it.each([0, -1, 2.5, NaN])('rejects invalid filter order %s', (order) => {
    expect(() => createLowpassFilter(10, 100, order)).toThrow(RangeError);
    expect(() => createHighpassFilter(10, 100, order)).toThrow(RangeError);
    expect(() => createBandpassFilter(5, 20, 100, order)).toThrow(RangeError);
  });

  it('passes only the target frequency band', () => {
    const signal = generateSineSignal([1, 20, 100], [1, 1, 1], 1000, 3000);
    const output = createBandpassFilter(10, 40, 1000).filterBatch(signal);
    expect(toneAmplitude(output, 1, 1000)).toBeLessThan(0.02);
    expect(toneAmplitude(output, 20, 1000)).toBeGreaterThan(0.9);
    expect(toneAmplitude(output, 100, 1000)).toBeLessThan(0.16);
  });
});

describe('SOSFilter.settleAt', () => {
  it('starts at a constant level without a start-up swing', () => {
    const level = Array.from({ length: 60 }, () => 190);
    const band = createBandpassFilter(0.7, 3.5, 30, 4);
    const low = createLowpassFilter(3.5, 30, 4);
    band.settleAt(190);
    low.settleAt(190);

    expect(band.filterBatch(level)).toEqual(level.map(() => expect.closeTo(0, 6)));
    expect(low.filterBatch(level)).toEqual(level.map(() => expect.closeTo(190, 6)));
    // From zero, the same filter swings by far more than a 3-unit pulse.
    const swing = createBandpassFilter(0.7, 3.5, 30, 4).filterBatch(level);
    expect(Math.max(...swing.map(Math.abs))).toBeGreaterThan(50);
  });

  it('matches a filter that has already seen that level for a long time', () => {
    const signal = generateSineSignal([1.2], [3], 30, 90).map((value) => value + 190);
    const settled = createBandpassFilter(0.7, 3.5, 30, 4);
    settled.settleAt(190);
    const warm = createBandpassFilter(0.7, 3.5, 30, 4);
    warm.filterBatch(Array.from({ length: 3000 }, () => 190));

    const expected = warm.filterBatch(signal);
    expect(expected).toHaveLength(signal.length);
    expect(settled.filterBatch(signal)).toEqual(expected.map((value) => expect.closeTo(value, 6)));
  });

  it('guards against zero or near-zero DC denominator in BiquadFilter.settleAt', () => {
    const integrator = new BiquadFilter([1, 0, 0], [1, -1, 0]);
    expect(integrator.settleAt(190)).toBe(0);
    expect(Number.isFinite(integrator.filter(190))).toBe(true);

    const nearPole = new BiquadFilter([1, 0, 0], [1, -1 + 1e-14, 0]);
    expect(nearPole.settleAt(190)).toBe(0);
  });
});

describe('filter fuzz invariants', () => {
  it('keeps randomized valid filter outputs finite and repeatable after reset', () => {
    const rng = createRng(0xf1172026);

    for (let trial = 0; trial < 50; trial++) {
      const sampleRateHz = randomInt(rng, 120, 1_200);
      const lowHz = randomInt(rng, 1, Math.floor(sampleRateHz / 10));
      const highHz = randomInt(rng, lowHz + 1, Math.floor(sampleRateHz / 3));
      const order = [2, 4, 6][randomInt(rng, 0, 2)];
      const signal = Array.from({ length: randomInt(rng, 64, 240) }, () => rng() * 4 - 2);
      const filters = [
        createLowpassFilter(highHz, sampleRateHz, order),
        createHighpassFilter(lowHz, sampleRateHz, order),
        createBandpassFilter(lowHz, highHz, sampleRateHz, order),
      ];

      for (const filter of filters) {
        const firstPass = filter.filterBatch(signal);
        filter.reset();
        const secondPass = filter.filterBatch(signal);

        expect(firstPass).toHaveLength(signal.length);
        expect(secondPass).toHaveLength(signal.length);

        firstPass.forEach((value, index) => {
          expect(Number.isFinite(value)).toBe(true);
          expect(Math.abs(value)).toBeLessThan(1_000_000);
          expect(value).toBeCloseTo(secondPass[index], 10);
        });
      }
    }
  });
});
