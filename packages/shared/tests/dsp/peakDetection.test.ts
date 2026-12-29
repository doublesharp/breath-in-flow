import { describe, it, expect } from 'vitest';
import { detectPeaks, StreamingPeakDetector } from '../../src/dsp/peakDetection.js';
import { createRng, randomInt, signedNoise } from '../random.js';
import { generateSine } from './signals.js';

function addNoise(signal: number[], amplitude: number, seed = 42): number[] {
  const noise = signedNoise(seed);
  return signal.map((val) => val + amplitude * noise());
}

function tallAndShallowPeaks(length: number, bumpIndex: number): number[] {
  const signal = new Array<number>(length).fill(0);
  signal.splice(8, 5, 3, 7, 10, 7, 3);
  signal.splice(bumpIndex - 2, 5, 0.4, 0.8, 1, 0.8, 0.4);
  return signal;
}

function streamPeaks(detector: StreamingPeakDetector, signal: number[], interval = 1) {
  return signal
    .map((value, i) => detector.addSample(value, i * interval))
    .filter((peak) => peak !== null);
}

const sineOptions = { minPeakDistance: 50, thresholdFactor: 0.3, adaptiveWindow: 30 };
const crests = [25, 125, 225, 325, 425];
const nearbyImpulses = [0, 4, 0, 2, 0, 3, 0, 6, 0];
const distanceOptions = { minPeakDistance: 4, thresholdFactor: 0, adaptiveWindow: 2 };

describe('detectPeaks (batch)', () => {
  it('reports each sine crest at its sample index', () => {
    const signal = generateSine(1, 100, 500);
    // For sine starting at 0, every peak is at a quarter-period offset.
    expect(detectPeaks(signal, sineOptions).map((peak) => peak.index)).toEqual(crests);
  });

  it('enforces minimum peak distance including equality at the boundary', () => {
    expect(detectPeaks(nearbyImpulses, distanceOptions).map((peak) => peak.index)).toEqual([1, 5]);
  });

  it('returns no peaks for a flat (constant) signal', () => {
    const signal = new Array(100).fill(5);
    const peaks = detectPeaks(signal, { minPeakDistance: 10, thresholdFactor: 0.5 });
    expect(peaks).toHaveLength(0);
  });

  it('handles noisy sine wave and still detects main peaks', () => {
    const cleanSine = generateSine(1, 100, 400, 1, 0);
    const noisySine = addNoise(cleanSine, 0.2); // 20% noise amplitude

    const peaks = detectPeaks(noisySine, {
      minPeakDistance: 60,
      thresholdFactor: 0.4,
      adaptiveWindow: 40,
      minProminence: 0.15,
    });
    expect(peaks).toEqual(
      [24, 124, 227, 326].map((index) => ({ index, amplitude: noisySine[index] }))
    );
  });

  it('returns empty array for signal with fewer than 3 samples', () => {
    expect(detectPeaks([1, 2], { minPeakDistance: 1 })).toHaveLength(0);
    expect(detectPeaks([], { minPeakDistance: 1 })).toHaveLength(0);
  });
});

describe('detectPeaks (batch) — prominence filter', () => {
  it.each([
    {
      name: 'a smaller right shoulder inside the refractory period',
      signal: [0, 0, 10, 9, 9.5, 0, 0, 0, 0, 0],
      minPeakDistance: 4,
      indices: [2],
    },
    {
      name: 'a smaller rejected left shoulder before the dominant peak',
      signal: [0, 0, 9.5, 9, 10, 0, 0, 0, 0, 0],
      minPeakDistance: 4,
      indices: [4],
    },
    {
      name: 'smaller shoulders on both sides of the dominant peak',
      signal: [0, 0, 9.5, 9, 10, 9, 9.5, 0, 0, 0],
      minPeakDistance: 4,
      indices: [4],
    },
    {
      name: 'multiple smaller shoulders extending past the refractory period',
      signal: [0, 0, 10, 9, 9.5, 8, 9, 7, 8.5, 0, 0],
      minPeakDistance: 4,
      indices: [2],
    },
    {
      name: 'equal-height peaks separated by a shallow valley',
      signal: [0, 0, 10, 9, 10, 0, 0, 0],
      minPeakDistance: 1,
      indices: [2, 4],
    },
  ])('finds the full prominence despite $name', ({ signal, minPeakDistance, indices }) => {
    const peaks = detectPeaks(signal, {
      minPeakDistance,
      adaptiveWindow: 10,
      thresholdFactor: 0,
      minProminence: 0.2,
    });

    expect(peaks).toEqual(indices.map((index) => ({ index, amplitude: signal[index] })));
  });

  it('stops prominence at higher samples even when they are not peak candidates', () => {
    // The taller plateau is not a strict local maximum, but it bounds both small peaks.
    expect(
      detectPeaks([0, 2, 1, 10, 10, 1, 2, 0], {
        minPeakDistance: 1,
        adaptiveWindow: 2,
        thresholdFactor: 0,
        minProminence: 0.15,
      })
    ).toEqual([]);
  });

  it('does not let a rejected bump consume the refractory period', () => {
    expect(
      detectPeaks([0, 0.2, 0, 1, 0, 0, 0], {
        minPeakDistance: 4,
        adaptiveWindow: 10,
        thresholdFactor: 0.1,
        minProminence: 0.5,
      })
    ).toEqual([{ index: 3, amplitude: 1 }]);
  });

  it('rejects low-prominence peaks when minProminence is set', () => {
    const signal = tallAndShallowPeaks(50, 30);
    const options = { minPeakDistance: 5, thresholdFactor: 0.1, adaptiveWindow: 5 };
    const peaksWithProminence = detectPeaks(signal, { ...options, minProminence: 0.3 });
    const peaksWithoutProminence = detectPeaks(signal, options);

    expect(peaksWithoutProminence.map((peak) => peak.index)).toEqual([10, 30]);
    expect(peaksWithProminence).toEqual([{ index: 10, amplitude: 10 }]);
  });

  it('accepts all peaks when minProminence is 0 (disabled)', () => {
    const signal = generateSine(1, 100, 500);
    expect(detectPeaks(signal, { ...sineOptions, minProminence: 0 })).toEqual(
      detectPeaks(signal, sineOptions)
    );
  });
});

describe('StreamingPeakDetector', () => {
  it.each([NaN, Infinity, -Infinity])(
    'breaks continuity at %s without renumbering samples',
    (invalid) => {
      const detector = new StreamingPeakDetector({ minPeakDistance: 10 });
      const peaks = [0, 1, 0, 2, invalid, 0, 3, 0]
        .map((v, i) => detector.addSample(v, i))
        .filter(Boolean);
      expect(peaks).toEqual([
        { index: 1, amplitude: 1, timestamp: 1 },
        { index: 6, amplitude: 3, timestamp: 6 },
      ]);
      detector.reset();
      expect([0, 1, invalid, 0].map((v) => detector.addSample(v)).filter(Boolean)).toEqual([]);
      detector.reset();
      expect([0, invalid, 0].map((v) => detector.addSample(v)).filter(Boolean)).toEqual([]);
    }
  );

  it.each([2.5, NaN, 0, -1, Infinity])(
    'rejects unsupported adaptive window %s in both modes',
    (adaptiveWindow) => {
      const options = { minPeakDistance: 1, adaptiveWindow };
      expect(() => new StreamingPeakDetector(options)).toThrow(RangeError);
      expect(() => detectPeaks([0, 1, 0], options)).toThrow(RangeError);
    }
  );

  it('drops invalid timestamps and retains the global index after a gap', () => {
    const detector = new StreamingPeakDetector({ minPeakDistance: 1 });
    expect(
      [0, 1, 0, 1, 0].map((v, i) => detector.addSample(v, i === 1 ? NaN : i)).filter(Boolean)
    ).toEqual([{ index: 3, amplitude: 1, timestamp: 3 }]);
  });

  it('recovers after an old amplitude spike leaves the adaptive window', () => {
    const detector = new StreamingPeakDetector({
      minPeakDistance: 20,
      adaptiveWindow: 30,
      thresholdFactor: 0.1,
      minProminence: 0.5,
    });
    const signal = Array.from({ length: 1000 }, (_, i) =>
      i === 10 ? 100 : i >= 60 && i % 50 === 10 ? 1 : 0
    );
    const peaks = streamPeaks(detector, signal, 10);
    expect(peaks).toEqual([
      { index: 10, amplitude: 100, timestamp: 100 },
      ...Array.from({ length: 19 }, (_, i) => ({
        index: 60 + i * 50,
        amplitude: 1,
        timestamp: (60 + i * 50) * 10,
      })),
    ]);
  });

  it('bounds retained samples and timestamps even when no peaks are found', () => {
    const detector = new StreamingPeakDetector({ minPeakDistance: 20, adaptiveWindow: 30 });
    for (let i = 0; i < 10_000; i++) detector.addSample(0, i);
    // Inspect only retained storage: output assertions alone cannot detect a memory leak.
    const retained = detector as unknown as { buffer: number[]; timestamps: number[] };
    expect(retained.buffer.length).toBeLessThanOrEqual(32);
    expect(retained.timestamps.length).toBe(retained.buffer.length);
  });

  it('reports the exact crest indices after waiting for the confirming sample', () => {
    const signal = generateSine(1, 100, 500);
    const peaks = streamPeaks(new StreamingPeakDetector(sineOptions), signal);
    expect(peaks.map((peak) => peak.index)).toEqual(crests);
  });

  it('enforces minimum peak distance in streaming mode', () => {
    const peaks = streamPeaks(new StreamingPeakDetector(distanceOptions), nearbyImpulses);
    expect(peaks.map((peak) => peak.index)).toEqual([1, 5]);
  });

  it('returns no peaks for a flat signal', () => {
    expect(
      streamPeaks(new StreamingPeakDetector({ minPeakDistance: 10 }), new Array(100).fill(5))
    ).toEqual([]);
  });

  it('preserves ordered timestamps and fully resets indices and amplitudes', () => {
    const signal = generateSine(1, 100, 300);
    const detector = new StreamingPeakDetector(sineOptions);
    const first = streamPeaks(detector, signal, 10);
    expect(first.map((peak) => peak.index)).toEqual([25, 125, 225]);
    expect(first.map((peak) => peak.timestamp)).toEqual(
      [250, 1250, 2250].map((t) => expect.closeTo(t, 8))
    );
    detector.reset();
    expect(streamPeaks(detector, signal, 10)).toEqual(first);
  });

  it.each([
    ['on the sample grid', 25, 0],
    ['a quarter sample away', 16, 0],
    ['half a sample away', 8, 0],
    ['between unevenly spaced samples', 8, 6],
  ])('times a crest %s', (_name, offset, unevenness) => {
    const detector = new StreamingPeakDetector({
      minPeakDistance: 15,
      thresholdFactor: 0.3,
      adaptiveWindow: 30,
    });
    const crests: number[] = [];
    for (let n = 0; n < 150; n++) {
      const time = offset + (n * 1000) / 30 + unevenness * Math.sin(n * 2.1);
      const peak = detector.addSample(Math.sin((2 * Math.PI * time) / 900), time);
      if (peak) crests.push(peak.timestamp!);
    }

    expect(crests).toHaveLength(6);
    crests.forEach((crest, i) => expect(Math.abs(crest - (225 + 900 * i))).toBeLessThan(1));
  });

  it('keeps the sample time when timestamps do not advance', () => {
    const detector = new StreamingPeakDetector({ minPeakDistance: 1, adaptiveWindow: 3 });
    const peaks = [0, 1, 0].map((value) => detector.addSample(value, 500)).filter(Boolean);

    expect(peaks).toEqual([{ index: 1, amplitude: 1, timestamp: 500 }]);
  });

  it.each([
    ['underflowed rise slope', [0, 1e-300, 0], [0, 1e200, 2e200], 1e200],
    ['underflowed fall slope', [0, 1e-300, 0], [0, 1e-300, 1e200], 1e-300],
    ['overflowing peak slopes', [0, 1, 0], [0, 1e-310, 2e-310], 1e-310],
    ['missing neighbor timestamp', [0, 1, 0], [undefined, 500, 1000], 500],
  ])('falls back to sample timestamp on %s', (_label, values, times, expectedTimestamp) => {
    const detector = new StreamingPeakDetector({ minPeakDistance: 1, adaptiveWindow: 3 });
    const peaks = values
      .map((value, index) => detector.addSample(value, times[index]))
      .filter(Boolean);

    expect(peaks).toEqual([{ index: 1, amplitude: values[1], timestamp: expectedTimestamp }]);
  });

  it('matches batch indices and amplitudes when the threshold window wraps', () => {
    const signal = generateSine(1, 100, 500);
    const options = { ...sineOptions, minPeakDistance: 60 };
    const peaks = streamPeaks(new StreamingPeakDetector(options), signal);
    expect(peaks.map(({ index, amplitude }) => ({ index, amplitude }))).toEqual(
      detectPeaks(signal, options)
    );
  });

  it('rejects only the shallow bump with streaming prominence enabled', () => {
    // The tall peak must still be in the adaptive window when the bump arrives.
    const signal = tallAndShallowPeaks(80, 50);
    const options = { minPeakDistance: 5, thresholdFactor: 0.1, adaptiveWindow: 60 };
    const indices = (minProminence: number) =>
      streamPeaks(new StreamingPeakDetector({ ...options, minProminence }), signal).map(
        (p) => p.index
      );
    expect(indices(0)).toEqual([10, 50]);
    expect(indices(0.3)).toEqual([10]);
  });

  it('learns a longer refractory period after two intervals and forgets it on reset', () => {
    const indices = [10, 110, 210, 240, 310];
    const signal = Array.from({ length: 320 }, (_, i) => (indices.includes(i) ? 1 : 0));
    const options = { minPeakDistance: 20, adaptiveWindow: 30 };
    const fixed = new StreamingPeakDetector(options);
    const adaptive = new StreamingPeakDetector({ ...options, adaptiveRefractory: true });
    expect(streamPeaks(fixed, signal).map((p) => p.index)).toEqual(indices);
    expect(streamPeaks(adaptive, signal).map((p) => p.index)).toEqual([10, 110, 210, 310]);
    adaptive.reset();
    expect(streamPeaks(adaptive, signal.slice(200)).map((p) => p.index)).toEqual([10, 40, 110]);
  });
});

describe('peak detection fuzz invariants', () => {
  it('matches direct prominence searches on randomized signals with ties and shoulders', () => {
    const rng = createRng(0x9eae2027);

    for (let trial = 0; trial < 100; trial++) {
      const signal = Array.from({ length: randomInt(rng, 3, 80) }, () => randomInt(rng, -5, 10));
      const minPeakDistance = randomInt(rng, 1, 8);
      const minProminence = randomInt(rng, 1, 10) / 10;
      const requiredProminence = minProminence * (Math.max(...signal) - Math.min(...signal));
      const expected: { index: number; amplitude: number }[] = [];

      for (let i = 1; i < signal.length - 1; i++) {
        const amplitude = signal[i];
        if (amplitude <= signal[i - 1] || amplitude <= signal[i + 1]) continue;

        let leftMin = amplitude;
        for (let j = i - 1; j >= 0 && signal[j] <= amplitude; j--) {
          leftMin = Math.min(leftMin, signal[j]);
        }
        let rightMin = amplitude;
        for (let j = i + 1; j < signal.length && signal[j] <= amplitude; j++) {
          rightMin = Math.min(rightMin, signal[j]);
        }

        if (amplitude - Math.max(leftMin, rightMin) < requiredProminence) continue;
        if (expected.length > 0 && i - expected[expected.length - 1].index < minPeakDistance) {
          continue;
        }
        expected.push({ index: i, amplitude });
      }

      // With a two-sample window and factor 0, every strict local maximum clears threshold.
      expect(
        detectPeaks(signal, {
          minPeakDistance,
          minProminence,
          adaptiveWindow: 2,
          thresholdFactor: 0,
        })
      ).toEqual(expected);
    }
  });

  it('detects randomized impulse trains without violating refractory distance', () => {
    const rng = createRng(0x9eae2026);

    for (let trial = 0; trial < 40; trial++) {
      const length = randomInt(rng, 180, 520);
      const minPeakDistance = randomInt(rng, 10, 36);
      const signal = Array.from({ length }, () => rng() * 0.1 - 0.05);
      const clean = new Array<number>(length).fill(0);
      const injected: number[] = [];

      for (
        let index = randomInt(rng, 5, minPeakDistance);
        index < length - 5;
        index += minPeakDistance + randomInt(rng, 4, minPeakDistance)
      ) {
        injected.push(index);
        clean[index] = 1;
        signal[index - 1] += 0.75 + rng() * 0.4;
        signal[index] += 2 + rng() * 2;
        signal[index + 1] += 0.75 + rng() * 0.4;
      }

      const opts = {
        minPeakDistance,
        thresholdFactor: 0,
        adaptiveWindow: Math.max(8, minPeakDistance),
        minProminence: 0,
      };
      expect(detectPeaks(signal, { ...opts, minProminence: 0.2 }).map((p) => p.index)).toEqual(
        injected
      );
      expect(streamPeaks(new StreamingPeakDetector(opts), clean).map((p) => p.index)).toEqual(
        injected
      );
      const peaks = detectPeaks(signal, opts);

      expect(peaks.length).toBeGreaterThan(0);
      for (let i = 0; i < peaks.length; i++) {
        expect(Number.isInteger(peaks[i].index)).toBe(true);
        expect(peaks[i].index).toBeGreaterThanOrEqual(0);
        expect(peaks[i].index).toBeLessThan(signal.length);
        expect(Number.isFinite(peaks[i].amplitude)).toBe(true);
        if (i > 0) {
          expect(peaks[i].index - peaks[i - 1].index).toBeGreaterThanOrEqual(minPeakDistance);
        }
      }

      const detector = new StreamingPeakDetector(opts);
      const streamingPeaks = streamPeaks(detector, signal);

      expect(streamingPeaks.length).toBeGreaterThan(0);
      for (let i = 1; i < streamingPeaks.length; i++) {
        expect(streamingPeaks[i].index - streamingPeaks[i - 1].index).toBeGreaterThanOrEqual(
          minPeakDistance
        );
      }
    }
  });
});
