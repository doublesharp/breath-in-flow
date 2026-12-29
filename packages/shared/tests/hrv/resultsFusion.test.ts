import { describe, it, expect } from 'vitest';
import { fuseTrialResults, fuseAssessmentRuns } from '../../src/hrv/resultsFusion.js';
import type { HRVAnalysis } from '../../src/hrv/types.js';

/** Build a minimal HRVAnalysis for testing. */
function makeAnalysis(overrides: {
  lfPowerNorm?: number;
  amplitude?: number;
  smoothness?: number;
  synchrony?: number;
  signalQuality?: number;
  frequencyAvailable?: boolean;
  resonanceAvailable?: boolean;
}): HRVAnalysis {
  const {
    lfPowerNorm = 60,
    amplitude = 10,
    smoothness = 0.5,
    synchrony = 0.6,
    signalQuality = 0.8,
    frequencyAvailable = true,
    resonanceAvailable = true,
  } = overrides;

  return {
    timeDomain: {
      meanRR: 800,
      sdnn: 50,
      rmssd: 40,
      pnn50: 20,
      meanHR: 75,
      minHR: 65,
      maxHR: 85,
      hrRange: 20,
    },
    frequencyDomain: frequencyAvailable
      ? {
          available: true,
          value: {
            lfPowerNorm,
            hfPowerNorm: 100 - lfPowerNorm,
            lfHfRatio: lfPowerNorm / (100 - lfPowerNorm),
            lfPeak: 0.1,
            hfPeak: 0.25,
            spectrum: [],
          },
        }
      : { available: false, reason: 'no-variability' },
    poincare: { available: true, value: { points: [] } },
    resonance: resonanceAvailable
      ? {
          available: true,
          value: {
            peakToTroughAmplitude: amplitude,
            waveformSmoothness: smoothness,
            phaseSynchrony: synchrony,
            lfPeakCount: 1,
            lfPeakAmplitude: lfPowerNorm * 0.8,
          },
        }
      : { available: false, reason: 'missing-breathing-rate' },
    quality: {
      totalSamples: 100,
      artifactsDetected: 5,
      artifactPercentage: 5,
      meanSignalQuality: signalQuality,
    },
    raw: {
      rrIntervals: [],
      timestamps: [],
      instantaneousHR: [],
    },
  };
}

describe('fuseTrialResults', () => {
  it('passes through PPG-only results with PPG confidence', () => {
    const ppg = makeAnalysis({
      lfPowerNorm: 65,
      amplitude: 12,
      smoothness: 0.7,
      synchrony: 0.8,
      signalQuality: 0.85,
    });
    const result = fuseTrialResults(ppg, undefined, 5.5);

    expect(result.source).toBe('ppg');
    expect(result.ppgAnalysis).toBe(ppg);
    expect(result.scgAnalysis).toBeUndefined();
    expect(result.fusedMetrics.lfPowerNorm).toBe(65);
    expect(result.fusedMetrics.peakToTroughAmplitude).toBe(12);
    expect(result.fusedMetrics.waveformSmoothness).toBe(0.7);
    expect(result.fusedMetrics.phaseSynchrony).toBe(0.8);
    expect(result.fusedMetrics.confidence).toBe(0.85);
    expect(result.rate).toBe(5.5);
  });

  it('passes through SCG-only results with SCG confidence', () => {
    const scg = makeAnalysis({ lfPowerNorm: 55, signalQuality: 0.7 });
    const result = fuseTrialResults(undefined, scg, 6.0);

    expect(result.source).toBe('scg');
    expect(result.scgAnalysis).toBe(scg);
    expect(result.ppgAnalysis).toBeUndefined();
    expect(result.fusedMetrics.lfPowerNorm).toBe(55);
    expect(result.fusedMetrics.confidence).toBe(0.7);
    expect(result.rate).toBe(6.0);
  });

  it.each([
    [0.8, 0.8, 60, 15, 0.6, 0.5],
    [0.9, 0.1, 44, 11, 0.44, 0.74],
  ])(
    'weights all four metrics with qualities %s and %s',
    (a, b, lf, swing, smoothness, synchrony) => {
      const ppg = makeAnalysis({
        lfPowerNorm: 40,
        amplitude: 10,
        smoothness: 0.4,
        synchrony: 0.8,
        signalQuality: a,
      });
      const scg = makeAnalysis({
        lfPowerNorm: 80,
        amplitude: 20,
        smoothness: 0.8,
        synchrony: 0.2,
        signalQuality: b,
      });
      const result = fuseTrialResults(ppg, scg, 5.5);
      expect(result.source).toBe('fused');
      expect(result.fusedMetrics.lfPowerNorm).toBeCloseTo(lf, 10);
      expect(result.fusedMetrics.peakToTroughAmplitude).toBeCloseTo(swing, 10);
      expect(result.fusedMetrics.waveformSmoothness).toBeCloseTo(smoothness, 10);
      expect(result.fusedMetrics.phaseSynchrony).toBeCloseTo(synchrony, 10);
    }
  );

  it.each(['lfPowerNorm', 'amplitude', 'smoothness', 'synchrony'])(
    'boosts confidence at 25% disagreement in %s and penalizes larger differences',
    (key) => {
      const ppg = makeAnalysis({ [key]: 1 });
      const atLimit = makeAnalysis({ [key]: 0.75 });
      const outside = makeAnalysis({ [key]: 0.74, signalQuality: 0.7 });
      expect(fuseTrialResults(ppg, atLimit, 5.5).fusedMetrics.confidence).toBeCloseTo(0.96);
      expect(fuseTrialResults(ppg, outside, 5.5).fusedMetrics.confidence).toBeCloseTo(0.56);
    }
  );

  it('keeps complementary metrics without treating missing pairs as agreement', () => {
    const ppg = makeAnalysis({ resonanceAvailable: false, lfPowerNorm: 55 });
    const scg = makeAnalysis({ frequencyAvailable: false, amplitude: 14 });
    expect(fuseTrialResults(ppg, scg, 6).fusedMetrics).toEqual({
      lfPowerNorm: 55,
      peakToTroughAmplitude: 14,
      waveformSmoothness: 0.5,
      phaseSynchrony: 0.6,
      confidence: expect.closeTo(0.56),
    });
  });

  it('caps confidence at 1.0 even with high quality agreeing metrics', () => {
    const ppg = makeAnalysis({ signalQuality: 0.95 });
    const scg = makeAnalysis({ signalQuality: 0.95 });
    const result = fuseTrialResults(ppg, scg, 5.5);

    // avg(0.95, 0.95) * 1.2 = 1.14 -> capped to 1.0
    expect(result.fusedMetrics.confidence).toBe(1);
  });

  it.each([true, false])(
    'withholds metrics at zero combined quality even when available is %s',
    (available) => {
      const options = {
        signalQuality: 0,
        frequencyAvailable: available,
        resonanceAvailable: available,
      };
      const ppg = makeAnalysis(options);
      const scg = makeAnalysis(options);
      const result = fuseTrialResults(ppg, scg, 5.5);

      expect(result.source).toBe('fused');
      expect(result.fusedMetrics).toEqual({
        lfPowerNorm: null,
        peakToTroughAmplitude: null,
        waveformSmoothness: null,
        phaseSynchrony: null,
        confidence: 0,
      });
    }
  );

  it('keeps a metric that is available from only one fused source', () => {
    const ppg = makeAnalysis({ frequencyAvailable: false, resonanceAvailable: false });
    const scg = makeAnalysis({ lfPowerNorm: 57, amplitude: 13 });

    const result = fuseTrialResults(ppg, scg, 5.5);

    expect(result.fusedMetrics.lfPowerNorm).toBe(57);
    expect(result.fusedMetrics.peakToTroughAmplitude).toBe(13);
  });

  it('rejects a trial with neither source instead of assigning it to PPG', () => {
    expect(() => fuseTrialResults(undefined, undefined, 5.5)).toThrow(RangeError);
  });

  it('preserves available resonance values when frequency metrics are unavailable', () => {
    const result = fuseTrialResults(
      makeAnalysis({ frequencyAvailable: false, amplitude: 14 }),
      undefined,
      5.5
    );

    expect(result.fusedMetrics.lfPowerNorm).toBeNull();
    expect(result.fusedMetrics.peakToTroughAmplitude).toBe(14);
  });

  it('preserves available frequency values when resonance metrics are unavailable', () => {
    const result = fuseTrialResults(
      makeAnalysis({ resonanceAvailable: false, lfPowerNorm: 64 }),
      undefined,
      5.5
    );

    expect(result.fusedMetrics.lfPowerNorm).toBe(64);
    expect(result.fusedMetrics.peakToTroughAmplitude).toBeNull();
    expect(result.fusedMetrics.waveformSmoothness).toBeNull();
    expect(result.fusedMetrics.phaseSynchrony).toBeNull();
  });
});

describe('fuseAssessmentRuns', () => {
  it('matches trials by rate and returns fused results', () => {
    const ppgTrials = [
      { rate: 6.5, analysis: makeAnalysis({ lfPowerNorm: 55 }) },
      { rate: 5.5, analysis: makeAnalysis({ lfPowerNorm: 65 }) },
    ];
    const scgTrials = [
      { rate: 6.5, analysis: makeAnalysis({ lfPowerNorm: 58 }) },
      { rate: 5.0, analysis: makeAnalysis({ lfPowerNorm: 70 }) },
    ];

    const results = fuseAssessmentRuns(ppgTrials, scgTrials);

    expect(results[0].ppgAnalysis).toBe(ppgTrials[0].analysis);
    expect(results[0].scgAnalysis).toBe(scgTrials[0].analysis);
    expect(results[1].ppgAnalysis).toBe(ppgTrials[1].analysis);
    expect(results[2].scgAnalysis).toBe(scgTrials[1].analysis);
    expect(results).toHaveLength(3);
    expect(results[0].rate).toBe(6.5);
    expect(results[0].source).toBe('fused'); // both have 6.5
    expect(results[1].rate).toBe(5.5);
    expect(results[1].source).toBe('ppg'); // only PPG has 5.5
    expect(results[2].rate).toBe(5.0);
    expect(results[2].source).toBe('scg'); // only SCG has 5.0
  });

  it('returns empty array when both runs are empty', () => {
    expect(fuseAssessmentRuns([], [])).toEqual([]);
  });
});
