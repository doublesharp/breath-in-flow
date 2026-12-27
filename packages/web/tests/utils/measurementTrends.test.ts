import { describe, expect, it } from 'vitest';
import type { HrvMeasurement } from '../../src/composables/useHrvStorage';
import {
  buildWithinPersonInsights,
  getComparableMeasurements,
  getLatestComparableMeasurements,
  hasDifferentAlgorithmVersionMeasurements,
} from '../../src/utils/measurementTrends';

function makeMeasurement(
  id: string,
  completedAt: string,
  overrides: Partial<HrvMeasurement> = {}
): HrvMeasurement {
  const date = new Date(completedAt);
  return {
    id,
    type: 'quick-check',
    startedAt: new Date(date.getTime() - 120_000),
    completedAt: date,
    durationSeconds: 120,
    sensorMode: 'camera',
    breathingRateBPM: 5.5,
    analysis: {
      timeDomain: {
        meanRR: 900,
        sdnn: 35,
        rmssd: 30,
        pnn50: 10,
        meanHR: 67,
        minHR: 60,
        maxHR: 75,
        hrRange: 15,
      },
      frequencyDomain: { available: false, reason: 'protocol-not-supported' },
      poincare: { available: false, reason: 'protocol-not-supported' },
      resonance: { available: false, reason: 'protocol-not-supported' },
      quality: {
        totalSamples: 120,
        artifactsDetected: 1,
        artifactPercentage: 1,
        meanSignalQuality: 0.9,
      },
      raw: { rrIntervals: [], timestamps: [], instantaneousHR: [] },
    },
    eligibility: {
      eligible: true,
      reasons: [],
      warnings: [],
      availableMetrics: ['average-pulse', 'rmssd', 'pnn50', 'sdnn-short-recording'],
      artifactPercentage: 1,
      meanQuality: 0.9,
      detectedBeatCount: 120,
      observedDurationSeconds: 120,
      coveragePercentage: 99,
      maximumGapSeconds: 1,
    },
    ...overrides,
  };
}

describe('measurement trends', () => {
  it('separates corrected pulse timing from prior versions even when the anchor is older', () => {
    const series = [1, 2, 3, 4, 4].map((algorithmVersion, index) =>
      makeMeasurement(String(index), '2026-07-0' + (index + 1) + 'T08:00:00Z', { algorithmVersion })
    );
    expect(getComparableMeasurements(series, series[2], 'average-pulse')).toEqual(
      series.slice(0, 3)
    );
    expect(getLatestComparableMeasurements(series, 'average-pulse')).toEqual(series.slice(3));
    expect(hasDifferentAlgorithmVersionMeasurements(series, 'average-pulse')).toBe(true);
  });

  it('returns all eligible comparable records in chronological order', () => {
    const anchor = makeMeasurement('anchor', '2026-07-08T08:00:00Z', {
      analysis: {
        ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis,
        timeDomain: {
          ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis.timeDomain,
          rmssd: 45,
        },
      },
    });
    const measurements = [
      anchor,
      makeMeasurement('comparable-6', '2026-07-07T08:00:00Z'),
      makeMeasurement('other-protocol', '2026-07-06T08:00:00Z', { type: 'full-analysis' }),
      makeMeasurement('ineligible', '2026-07-05T08:00:00Z', {
        eligibility: {
          ...makeMeasurement('base', '2026-07-01T08:00:00Z').eligibility!,
          eligible: false,
          reasons: ['low-signal-quality'],
          availableMetrics: [],
        },
      }),
      makeMeasurement('missing-rmssd', '2026-07-04T08:00:00Z', {
        eligibility: {
          ...makeMeasurement('base', '2026-07-01T08:00:00Z').eligibility!,
          availableMetrics: ['average-pulse'],
        },
      }),
      makeMeasurement('different-sensor', '2026-07-03T18:00:00Z', { sensorMode: 'accelerometer' }),
      makeMeasurement('different-duration', '2026-07-03T16:00:00Z', { durationSeconds: 180 }),
      makeMeasurement('different-context', '2026-07-03T12:00:00Z', { breathingRateBPM: 6 }),
      makeMeasurement('comparable-3', '2026-07-03T08:00:00Z'),
      makeMeasurement('comparable-2', '2026-07-02T08:00:00Z'),
      makeMeasurement('comparable-1', '2026-07-01T08:00:00Z'),
    ];

    expect(
      getComparableMeasurements(measurements, anchor).map((measurement) => measurement.id)
    ).toEqual(['comparable-1', 'comparable-2', 'comparable-3', 'comparable-6', 'anchor']);
  });

  it('requires three comparable measurements before producing a directional insight', () => {
    const twoComparable = [
      makeMeasurement('older', '2026-07-01T08:00:00Z'),
      makeMeasurement('latest', '2026-07-02T08:00:00Z', {
        analysis: {
          ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis,
          timeDomain: {
            ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis.timeDomain,
            rmssd: 60,
          },
        },
      }),
      makeMeasurement('other-type', '2026-07-03T08:00:00Z', { type: 'full-analysis' }),
    ];

    expect(buildWithinPersonInsights(twoComparable)).toEqual([]);

    expect(
      buildWithinPersonInsights([
        ...twoComparable,
        makeMeasurement('middle', '2026-07-01T12:00:00Z'),
      ])
    ).toEqual([]);

    const insights = buildWithinPersonInsights([
      ...twoComparable.filter((measurement) => measurement.type === 'quick-check'),
      makeMeasurement('middle', '2026-07-01T12:00:00Z'),
    ]);
    expect(insights).toHaveLength(1);
    expect(insights[0]).toMatchObject({ id: 'rmssd-comparison', direction: 'higher' });
    expect(insights[0].message).toBe(
      'Your latest RMSSD was higher than your recent comparable readings.'
    );
  });

  it('anchors the latest insight to the newest eligible protocol, never an older cohort', () => {
    const measurements = [
      makeMeasurement('quick-1', '2026-07-01T08:00:00Z'),
      makeMeasurement('quick-2', '2026-07-02T08:00:00Z'),
      makeMeasurement('quick-3', '2026-07-03T08:00:00Z'),
      makeMeasurement('full-latest', '2026-07-04T08:00:00Z', {
        type: 'full-analysis',
        durationSeconds: 300,
      }),
    ];
    expect(buildWithinPersonInsights(measurements)).toEqual([]);
    const fullOlder = makeMeasurement('full-1', '2026-06-29T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
    });
    const fullMiddle = makeMeasurement('full-2', '2026-06-30T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
    });
    fullOlder.analysis.timeDomain.rmssd = 60;
    fullMiddle.analysis.timeDomain.rmssd = 60;
    expect(buildWithinPersonInsights([...measurements, fullOlder, fullMiddle])[0]).toMatchObject({
      direction: 'lower',
    });
  });

  it('excludes records without explicit eligibility from directional comparisons', () => {
    const measurements = [
      makeMeasurement('older', '2026-07-01T08:00:00Z'),
      makeMeasurement('unknown-eligibility', '2026-07-02T08:00:00Z', {
        eligibility: undefined,
      }),
      makeMeasurement('latest', '2026-07-03T08:00:00Z', {
        analysis: {
          ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis,
          timeDomain: {
            ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis.timeDomain,
            rmssd: 60,
          },
        },
      }),
    ];

    expect(getComparableMeasurements(measurements, measurements[2]).map(({ id }) => id)).toEqual([
      'older',
      'latest',
    ]);
    expect(buildWithinPersonInsights(measurements)).toEqual([]);
  });

  it('excludes elevated-artifact results from directional comparisons', () => {
    const elevated = makeMeasurement('elevated', '2026-07-02T08:00:00Z', {
      eligibility: {
        ...makeMeasurement('base', '2026-07-01T08:00:00Z').eligibility!,
        warnings: ['elevated-artifacts'],
        artifactPercentage: 6,
      },
    });
    const anchor = makeMeasurement('anchor', '2026-07-03T08:00:00Z');

    expect(getComparableMeasurements([elevated, anchor], anchor).map(({ id }) => id)).toEqual([
      'anchor',
    ]);
  });

  it('compares the actual acquisition signature instead of the selected dual mode', () => {
    const genuineDual = makeMeasurement('genuine-dual', '2026-07-03T08:00:00Z', {
      sensorMode: 'dual',
      acquisitionSources: ['ppg', 'scg'],
    });
    const degradedDual = makeMeasurement('degraded-dual', '2026-07-02T08:00:00Z', {
      sensorMode: 'dual',
      acquisitionSources: ['ppg'],
    });
    const secondGenuineDual = makeMeasurement('second-genuine-dual', '2026-07-01T08:00:00Z', {
      sensorMode: 'dual',
      acquisitionSources: ['scg', 'ppg'],
    });
    const legacyDual = makeMeasurement('legacy-dual', '2026-06-30T08:00:00Z', {
      sensorMode: 'dual',
      acquisitionSources: undefined,
    });

    expect(
      getComparableMeasurements(
        [genuineDual, degradedDual, secondGenuineDual, legacyDual],
        genuineDual
      ).map(({ id }) => id)
    ).toEqual(['second-genuine-dual', 'genuine-dual']);
  });

  it('excludes non-finite RMSSD values even when eligibility lists the metric', () => {
    const invalid = makeMeasurement('invalid', '2026-07-02T08:00:00Z', {
      analysis: {
        ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis,
        timeDomain: {
          ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis.timeDomain,
          rmssd: Number.NaN,
        },
      },
    });
    const anchor = makeMeasurement('anchor', '2026-07-03T08:00:00Z');

    expect(getComparableMeasurements([invalid, anchor], anchor)).toEqual([anchor]);
    expect(buildWithinPersonInsights([invalid, anchor])).toEqual([]);
  });

  it.each([
    [0, 'similar'],
    [50, 'higher'],
  ] as const)('compares RMSSD %s accurately against a zero baseline', (latestRmssd, direction) => {
    const zeroAnalysis = {
      ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis,
      timeDomain: {
        ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis.timeDomain,
        rmssd: 0,
      },
    };
    const measurements = [
      makeMeasurement('older', '2026-07-01T08:00:00Z', { analysis: zeroAnalysis }),
      makeMeasurement('middle', '2026-07-02T08:00:00Z', { analysis: zeroAnalysis }),
      makeMeasurement('latest', '2026-07-03T08:00:00Z', {
        analysis: {
          ...zeroAnalysis,
          timeDomain: { ...zeroAnalysis.timeDomain, rmssd: latestRmssd },
        },
      }),
    ];

    expect(buildWithinPersonInsights(measurements)[0]).toMatchObject({ direction });
  });
  it('does not use later readings as an older reading’s baseline', () => {
    const measurements = [
      makeMeasurement('oldest', '2026-07-01T08:00:00Z', { durationSeconds: 148 }),
      makeMeasurement('middle', '2026-07-02T08:00:00Z', { durationSeconds: 135 }),
      makeMeasurement('latest', '2026-07-03T08:00:00Z', { durationSeconds: 120 }),
    ];
    // Only the middle reading matches both others. Neither earlier reading
    // has two prior matches, so there is no valid comparison yet.
    expect(buildWithinPersonInsights(measurements)).toEqual([]);
  });

  it('isolates RMSSD and frequency-domain comparisons by algorithmVersion while keeping average pulse continuous', () => {
    const frequencyAnalysis = {
      ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis,
      frequencyDomain: {
        available: true as const,
        value: {
          lfPowerNorm: 58,
          hfPowerNorm: 42,
          lfHfRatio: 1.38,
          lfPeak: 0.1,
          hfPeak: 0.25,
          spectrum: [],
        },
      },
    };
    const frequencyEligibility = {
      ...makeMeasurement('base', '2026-07-01T08:00:00Z').eligibility!,
      availableMetrics: [
        'average-pulse',
        'rmssd',
        'pnn50',
        'sdnn',
        'frequency-domain',
      ] as NonNullable<HrvMeasurement['eligibility']>['availableMetrics'],
    };

    const legacyUndefined = makeMeasurement('legacy-undef', '2026-07-01T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
      breathingRateBPM: undefined,
      algorithmVersion: undefined,
      analysis: frequencyAnalysis,
      eligibility: frequencyEligibility,
    });
    const explicitV1 = makeMeasurement('v1-explicit', '2026-07-02T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
      breathingRateBPM: undefined,
      algorithmVersion: 1,
      analysis: frequencyAnalysis,
      eligibility: frequencyEligibility,
    });
    const v2 = makeMeasurement('v2-reading', '2026-07-03T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
      breathingRateBPM: undefined,
      algorithmVersion: 2,
      analysis: frequencyAnalysis,
      eligibility: frequencyEligibility,
    });
    const v3Older = makeMeasurement('v3-older', '2026-07-04T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
      breathingRateBPM: undefined,
      algorithmVersion: 3,
      analysis: frequencyAnalysis,
      eligibility: frequencyEligibility,
    });
    const v3Latest = makeMeasurement('v3-latest', '2026-07-05T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
      breathingRateBPM: undefined,
      algorithmVersion: 3,
      analysis: frequencyAnalysis,
      eligibility: frequencyEligibility,
    });
    const all = [v3Latest, v2, legacyUndefined, v3Older, explicitV1];

    // Missing algorithmVersion is treated as version 1.
    expect(getComparableMeasurements(all, explicitV1, 'rmssd').map(({ id }) => id)).toEqual([
      'legacy-undef',
      'v1-explicit',
    ]);
    expect(
      getComparableMeasurements(all, legacyUndefined, 'frequency-domain').map(({ id }) => id)
    ).toEqual(['legacy-undef', 'v1-explicit']);

    // v3 anchor isolates RMSSD and frequency-domain from v1 and v2.
    expect(getComparableMeasurements(all, v3Latest, 'rmssd').map(({ id }) => id)).toEqual([
      'v3-older',
      'v3-latest',
    ]);
    expect(
      getComparableMeasurements(all, v3Latest, 'frequency-domain').map(({ id }) => id)
    ).toEqual(['v3-older', 'v3-latest']);

    // Average pulse rate stays continuous across algorithm versions.
    expect(getComparableMeasurements(all, v3Latest, 'average-pulse').map(({ id }) => id)).toEqual([
      'legacy-undef',
      'v1-explicit',
      'v2-reading',
      'v3-older',
      'v3-latest',
    ]);

    expect(getLatestComparableMeasurements(all, 'rmssd').map(({ id }) => id)).toEqual([
      'v3-older',
      'v3-latest',
    ]);
    expect(getLatestComparableMeasurements(all, 'frequency-domain').map(({ id }) => id)).toEqual([
      'v3-older',
      'v3-latest',
    ]);
    expect(getLatestComparableMeasurements(all, 'average-pulse').map(({ id }) => id)).toEqual([
      'legacy-undef',
      'v1-explicit',
      'v2-reading',
      'v3-older',
      'v3-latest',
    ]);
    expect(getLatestComparableMeasurements([], 'rmssd')).toEqual([]);
    expect(getLatestComparableMeasurements(all, 'rmssd', 'morning-readiness')).toEqual([]);
  });

  it('requires matching algorithmVersion in within-person RMSSD insights', () => {
    const withRmssd = (id: string, completedAt: string, rmssd: number, algorithmVersion?: number) =>
      makeMeasurement(id, completedAt, {
        algorithmVersion,
        analysis: {
          ...makeMeasurement('base', completedAt).analysis,
          timeDomain: {
            ...makeMeasurement('base', completedAt).analysis.timeDomain,
            rmssd,
          },
        },
      });

    // Two older v2 readings + one newer v3 reading must not produce a false drop.
    expect(buildWithinPersonInsights([])).toEqual([]);
    const mixed = [
      withRmssd('v2-1', '2026-07-01T08:00:00Z', 65, 2),
      withRmssd('v2-2', '2026-07-02T08:00:00Z', 65, 2),
      withRmssd('v3-1', '2026-07-03T08:00:00Z', 30, 3),
    ];
    expect(buildWithinPersonInsights(mixed)).toEqual([]);

    // Missing algorithmVersion matches explicit version 1.
    const legacyV1 = [
      withRmssd('legacy-1', '2026-07-01T08:00:00Z', 30, undefined),
      withRmssd('legacy-2', '2026-07-02T08:00:00Z', 30, undefined),
      withRmssd('v1-3', '2026-07-03T08:00:00Z', 50, 1),
    ];
    expect(buildWithinPersonInsights(legacyV1)[0]).toMatchObject({ direction: 'higher' });

    // Once three v3 readings exist, older high-RMSSD v2 readings must not skew the comparison.
    const withThreeV3 = [
      ...mixed,
      withRmssd('v3-2', '2026-07-04T08:00:00Z', 31, 3),
      withRmssd('v3-3', '2026-07-05T08:00:00Z', 30, 3),
    ];
    expect(buildWithinPersonInsights(withThreeV3)[0]).toMatchObject({ direction: 'similar' });
  });

  it('detects when eligible comparable readings were excluded solely due to algorithmVersion', () => {
    const frequencyAnalysis = {
      ...makeMeasurement('base', '2026-07-01T08:00:00Z').analysis,
      frequencyDomain: {
        available: true as const,
        value: {
          lfPowerNorm: 55,
          hfPowerNorm: 45,
          lfHfRatio: 1.22,
          lfPeak: 0.1,
          hfPeak: 0.25,
          spectrum: [],
        },
      },
    };
    const frequencyEligibility = {
      ...makeMeasurement('base', '2026-07-01T08:00:00Z').eligibility!,
      availableMetrics: [
        'average-pulse',
        'rmssd',
        'pnn50',
        'sdnn',
        'frequency-domain',
      ] as NonNullable<HrvMeasurement['eligibility']>['availableMetrics'],
    };

    // Empty / no eligible anchor.
    expect(hasDifferentAlgorithmVersionMeasurements([], 'rmssd')).toBe(false);

    const v2Quick = makeMeasurement('v2-quick', '2026-07-01T08:00:00Z', { algorithmVersion: 2 });
    const v3Quick = makeMeasurement('v3-quick', '2026-07-02T08:00:00Z', { algorithmVersion: 3 });

    // Excluded solely due to algorithmVersion for RMSSD.
    expect(hasDifferentAlgorithmVersionMeasurements([v2Quick, v3Quick], 'rmssd')).toBe(true);
    // Average pulse never excludes readings by algorithmVersion.
    expect(hasDifferentAlgorithmVersionMeasurements([v2Quick, v3Quick], 'average-pulse')).toBe(
      false
    );

    // Same version (including undefined === 1) returns false.
    const undefQuick = makeMeasurement('undef-quick', '2026-07-01T08:00:00Z', {
      algorithmVersion: undefined,
    });
    const v1Quick = makeMeasurement('v1-quick', '2026-07-02T08:00:00Z', { algorithmVersion: 1 });
    expect(hasDifferentAlgorithmVersionMeasurements([undefQuick, v1Quick], 'rmssd')).toBe(false);

    // Different version that ALSO differs by protocol, duration, context, or eligibility returns false.
    const differentProtocol = makeMeasurement('diff-proto', '2026-07-01T08:00:00Z', {
      type: 'full-analysis',
      algorithmVersion: 2,
    });
    const differentDuration = makeMeasurement('diff-dur', '2026-07-01T09:00:00Z', {
      durationSeconds: 300,
      algorithmVersion: 2,
    });
    const differentContext = makeMeasurement('diff-ctx', '2026-07-01T10:00:00Z', {
      sensorMode: 'accelerometer',
      algorithmVersion: 2,
    });
    const limitedCoverage = makeMeasurement('limited-cov', '2026-07-01T11:00:00Z', {
      algorithmVersion: 2,
      eligibility: {
        ...v2Quick.eligibility!,
        warnings: ['limited-coverage'],
      },
    });
    expect(
      hasDifferentAlgorithmVersionMeasurements(
        [differentProtocol, differentDuration, differentContext, limitedCoverage, v3Quick],
        'rmssd'
      )
    ).toBe(false);

    // Respects optional type filter and frequency-domain metric.
    const v2Morning = makeMeasurement('v2-morning', '2026-07-01T08:00:00Z', {
      type: 'morning-readiness',
      algorithmVersion: 2,
    });
    const v3Morning = makeMeasurement('v3-morning', '2026-07-02T08:00:00Z', {
      type: 'morning-readiness',
      algorithmVersion: 3,
    });
    const newerV3Quick = makeMeasurement('newer-v3-quick', '2026-07-03T08:00:00Z', {
      algorithmVersion: 3,
    });
    const v2Full = makeMeasurement('v2-full', '2026-07-01T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
      algorithmVersion: 2,
      analysis: frequencyAnalysis,
      eligibility: frequencyEligibility,
    });
    const v3Full = makeMeasurement('v3-full', '2026-07-02T08:00:00Z', {
      type: 'full-analysis',
      durationSeconds: 300,
      algorithmVersion: 3,
      analysis: frequencyAnalysis,
      eligibility: frequencyEligibility,
    });

    expect(
      hasDifferentAlgorithmVersionMeasurements(
        [v2Morning, v3Morning, newerV3Quick],
        'rmssd',
        'morning-readiness'
      )
    ).toBe(true);
    expect(
      hasDifferentAlgorithmVersionMeasurements([v2Morning, v3Morning, newerV3Quick], 'rmssd')
    ).toBe(false);
    expect(
      hasDifferentAlgorithmVersionMeasurements([v2Full, v3Full, newerV3Quick], 'frequency-domain')
    ).toBe(true);
  });
});
