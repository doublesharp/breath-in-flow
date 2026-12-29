import { describe, expect, it } from 'vitest';
import type {
  EligibilityReason,
  FrequencyDomainUnavailableReason,
  PoincareUnavailableReason,
  ResonanceUnavailableReason,
} from '@breath-in-flow/shared';
import { isHrvAnalysis, normalizeLegacyHrvAnalysis } from '../../src/utils/hrvAnalysisValidation';

function validCurrentAnalysis() {
  return {
    timeDomain: {
      meanRR: 800,
      sdnn: 40,
      rmssd: 35,
      pnn50: 20,
      meanHR: 75,
      minHR: 65,
      maxHR: 85,
      hrRange: 20,
    },
    frequencyDomain: {
      available: true,
      value: {
        lfPowerNorm: 55,
        hfPowerNorm: 45,
        lfHfRatio: 1.2,
        lfPeak: 0.1,
        hfPeak: 0.25,
        spectrum: [{ frequency: 0.1, power: 100 }],
      },
    },
    poincare: {
      available: true,
      value: { points: [{ previousInterval: 800, nextInterval: 810 }] },
    },
    resonance: {
      available: true,
      value: {
        peakToTroughAmplitude: 10,
        waveformSmoothness: 0.7,
        phaseSynchrony: 0.8,
        lfPeakCount: 1,
        lfPeakAmplitude: 60,
      },
    },
    quality: {
      totalSamples: 100,
      artifactsDetected: 0,
      artifactPercentage: 0,
      meanSignalQuality: 0.9,
    },
    raw: {
      rrIntervals: [800, 810],
      timestamps: [0, 800],
      instantaneousHR: [75, 74],
    },
  };
}

function legacyAnalysis(spectrum: Array<{ frequency: number; power: number }>) {
  const { timeDomain, frequencyDomain, resonance, quality, raw } = validCurrentAnalysis();
  return {
    timeDomain,
    frequencyDomain: { ...frequencyDomain.value, available: true, spectrum },
    resonance: resonance.value,
    quality,
    raw,
  };
}

describe('HRV analysis record validation', () => {
  const eligibilityReasons = {
    'duration-too-short': true,
    'insufficient-beats': true,
    'invalid-sample': true,
    'non-monotonic-timestamps': true,
    'implausible-interval': true,
    'unknown-provenance': true,
    'estimated-samples': true,
    'low-signal-quality': true,
    'too-many-artifacts': true,
    'insufficient-coverage': true,
    'sample-gap-too-long': true,
    'sensor-error': true,
  } satisfies Record<EligibilityReason, true>;
  const frequencyReasons = {
    ...eligibilityReasons,
    'insufficient-data': true,
    'invalid-series': true,
    'no-variability': true,
    'protocol-not-supported': true,
  } satisfies Record<FrequencyDomainUnavailableReason, true>;
  const poincareReasons = {
    ...eligibilityReasons,
    'insufficient-data': true,
    'protocol-not-supported': true,
  } satisfies Record<PoincareUnavailableReason, true>;
  const resonanceReasons = {
    ...frequencyReasons,
    'missing-breathing-rate': true,
  } satisfies Record<ResonanceUnavailableReason, true>;

  it.each([
    ['frequencyDomain', frequencyReasons],
    ['poincare', poincareReasons],
    ['resonance', resonanceReasons],
  ] as const)('accepts every supported unavailable reason for %s', (group, reasons) => {
    for (const reason of Object.keys(reasons)) {
      expect(
        isHrvAnalysis({
          ...validCurrentAnalysis(),
          [group]: { available: false, reason },
        }),
        `${group}: ${reason}`
      ).toBe(true);
    }
    expect(
      isHrvAnalysis({
        ...validCurrentAnalysis(),
        [group]: { available: false, reason: 'unrecognized-reason' },
      })
    ).toBe(false);
  });

  it.each([
    ['frequencyDomain', 'missing-breathing-rate'],
    ['poincare', 'no-variability'],
  ])('rejects a reason from another metric group for %s', (group, reason) => {
    expect(
      isHrvAnalysis({ ...validCurrentAnalysis(), [group]: { available: false, reason } })
    ).toBe(false);
  });

  it('rejects an available frequency group without a spectrum array', () => {
    const analysis = validCurrentAnalysis();
    analysis.frequencyDomain.value.spectrum = null as never;

    expect(isHrvAnalysis(analysis)).toBe(false);
  });

  it('marks a legacy negative-power spectrum unavailable instead of retaining it', () => {
    const legacy = legacyAnalysis([
      { frequency: 0.1, power: -1 },
      { frequency: 0.2, power: 3 },
    ]);
    expect(normalizeLegacyHrvAnalysis(legacy, { breathingRateBPM: 6 })).toMatchObject({
      frequencyDomain: { available: false, reason: 'no-variability' },
      resonance: { available: false, reason: 'insufficient-data' },
    });
  });

  it('preserves a stored frequency reason and distinguishes a missing breathing rate', () => {
    const legacy = legacyAnalysis([]);
    expect(
      normalizeLegacyHrvAnalysis({
        ...legacy,
        frequencyDomain: { available: false, unavailableReason: 'invalid-series' },
        raw: { rrIntervals: [800] },
      })
    ).toMatchObject({
      frequencyDomain: { available: false, reason: 'invalid-series' },
      poincare: { available: false, reason: 'insufficient-data' },
      resonance: { available: false, reason: 'missing-breathing-rate' },
    });
  });

  it('finds the relative LF maximum even in a large legacy spectrum', () => {
    const size = 600_000;
    const spectrum = Array(size).fill({ frequency: 0.1, power: 1 });
    spectrum.push({ frequency: 0.15, power: 2 }, { frequency: 0.2, power: 3 });
    const normalized = normalizeLegacyHrvAnalysis(legacyAnalysis(spectrum), {
      breathingRateBPM: 6,
    });

    expect(normalized).toMatchObject({
      resonance: { available: true, value: { lfPeakAmplitude: (2 / (size + 5)) * 100 } },
    });
  });
});
