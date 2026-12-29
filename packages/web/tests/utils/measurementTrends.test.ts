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

function withRmssd(id: string, completedAt: string, rmssd: number, algorithmVersion?: number) {
  const measurement = makeMeasurement(id, completedAt, { algorithmVersion });
  measurement.analysis.timeDomain.rmssd = rmssd;
  return measurement;
}

function fullAnalysis(
  id: string,
  completedAt: string,
  algorithmVersion?: number,
  breathingRateBPM?: number
) {
  const measurement = makeMeasurement(id, completedAt, {
    type: 'full-analysis',
    durationSeconds: 300,
    algorithmVersion,
    breathingRateBPM,
  });
  measurement.analysis.frequencyDomain = {
    available: true,
    value: {
      lfPowerNorm: 58,
      hfPowerNorm: 42,
      lfHfRatio: 1.38,
      lfPeak: 0.1,
      hfPeak: 0.25,
      spectrum: [],
    },
  };
  measurement.eligibility!.availableMetrics = [
    'average-pulse',
    'rmssd',
    'pnn50',
    'sdnn',
    'frequency-domain',
  ];
  return measurement;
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
    const anchor = withRmssd('anchor', '2026-07-08T08:00:00Z', 45);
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
      withRmssd('latest', '2026-07-02T08:00:00Z', 60),
    ];
    expect(buildWithinPersonInsights(twoComparable)).toEqual([]);
    const insights = buildWithinPersonInsights([
      ...twoComparable,
      makeMeasurement('middle', '2026-07-01T12:00:00Z'),
    ]);
    expect(insights).toHaveLength(1);
    expect(insights[0]).toMatchObject({ id: 'rmssd-comparison', direction: 'higher' });
    expect(insights[0].message).toBe(
      'Your latest eligible Quick Check measured 60.0 ms, higher than the average of your 2 earlier comparable readings.'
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
      withRmssd('latest', '2026-07-03T08:00:00Z', 60),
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
    const older = makeMeasurement('older', '2026-07-01T08:00:00Z');
    const invalid = withRmssd('invalid', '2026-07-02T08:00:00Z', Number.NaN);
    const anchor = makeMeasurement('anchor', '2026-07-03T08:00:00Z');

    expect(getComparableMeasurements([invalid, anchor], anchor)).toEqual([anchor]);
    expect(buildWithinPersonInsights([older, invalid, anchor])).toEqual([]);
  });

  it.each([
    [0, 'similar'],
    [50, 'higher'],
  ] as const)('compares RMSSD %s accurately against a zero baseline', (latestRmssd, direction) => {
    const measurements = [
      withRmssd('older', '2026-07-01T08:00:00Z', 0),
      withRmssd('middle', '2026-07-02T08:00:00Z', 0),
      withRmssd('latest', '2026-07-03T08:00:00Z', latestRmssd),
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

  it('keeps the first eligible anchor on ties and omits simultaneous readings from its baseline', () => {
    const anchor = makeMeasurement('latest', '2026-07-03T08:00:00Z');
    const tied = makeMeasurement('peer', '2026-07-03T08:00:00Z');
    const earlier = makeMeasurement('earlier', '2026-07-02T08:00:00Z');
    expect(buildWithinPersonInsights([anchor, tied, earlier])).toEqual([]);
    const other = fullAnalysis('other', '2026-07-03T08:00:00Z');
    expect(getLatestComparableMeasurements([anchor, earlier, other], 'rmssd')).toEqual([
      earlier,
      anchor,
    ]);
  });

  it('isolates RMSSD and frequency-domain comparisons by algorithmVersion while keeping average pulse continuous', () => {
    const legacyUndefined = fullAnalysis('legacy-undef', '2026-07-01T08:00:00Z');
    const explicitV1 = fullAnalysis('v1-explicit', '2026-07-02T08:00:00Z', 1);
    const v2 = fullAnalysis('v2-reading', '2026-07-03T08:00:00Z', 2);
    const v3Older = fullAnalysis('v3-older', '2026-07-04T08:00:00Z', 3);
    const v3Latest = fullAnalysis('v3-latest', '2026-07-05T08:00:00Z', 3);
    const all = [v3Latest, v2, legacyUndefined, v3Older, explicitV1];

    // Missing algorithmVersion is treated as version 1.
    expect(getComparableMeasurements(all, explicitV1, 'rmssd').map(({ id }) => id)).toEqual([
      'legacy-undef',
      'v1-explicit',
    ]);
    expect(
      getComparableMeasurements(all, legacyUndefined, 'frequency-domain').map(({ id }) => id)
    ).toEqual(['legacy-undef', 'v1-explicit']);

    expect(getComparableMeasurements(all, v3Latest, 'rmssd').map(({ id }) => id)).toEqual([
      'v3-older',
      'v3-latest',
    ]);
    expect(
      getComparableMeasurements(all, v3Latest, 'frequency-domain').map(({ id }) => id)
    ).toEqual(['v3-older', 'v3-latest']);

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
    expect(buildWithinPersonInsights([])).toEqual([]);
    const mixed = [
      withRmssd('v2-1', '2026-07-01T08:00:00Z', 65, 2),
      withRmssd('v2-2', '2026-07-02T08:00:00Z', 65, 2),
      withRmssd('v3-1', '2026-07-03T08:00:00Z', 30, 3),
    ];
    expect(buildWithinPersonInsights(mixed)).toEqual([]);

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
    expect(hasDifferentAlgorithmVersionMeasurements([], 'rmssd')).toBe(false);

    const v2Quick = makeMeasurement('v2-quick', '2026-07-01T08:00:00Z', { algorithmVersion: 2 });
    const v3Quick = makeMeasurement('v3-quick', '2026-07-02T08:00:00Z', { algorithmVersion: 3 });

    expect(hasDifferentAlgorithmVersionMeasurements([v2Quick, v3Quick], 'rmssd')).toBe(true);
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
    const v2Full = fullAnalysis('v2-full', '2026-07-01T08:00:00Z', 2, 5.5);
    const v3Full = fullAnalysis('v3-full', '2026-07-02T08:00:00Z', 3, 5.5);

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
