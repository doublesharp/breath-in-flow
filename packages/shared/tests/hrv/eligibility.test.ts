import { describe, expect, it } from 'vitest';
import {
  analyzeHRV,
  analyzeRawHRV,
  finalizeMeasurement,
  evaluateMeasurementEligibility,
  type DetectionMethod,
  type IBISample,
  type MeasurementProtocol,
} from '../../src/hrv/index.js';

function samplesFor(
  durationSeconds: number,
  options: {
    quality?: number;
    method?: DetectionMethod;
    intervalAt?: { index: number; value: number };
  } = {}
): IBISample[] {
  const count = Math.ceil(durationSeconds / 0.8);
  let timestamp = 10_000;

  return Array.from({ length: count }, (_, index) => {
    const interval = options.intervalAt?.index === index ? options.intervalAt.value : 800;
    timestamp += 800;
    return {
      timestamp,
      interval,
      quality: options.quality ?? 0.8,
      provenance: {
        source: 'ppg',
        method: options.method ?? 'peak-detected',
      },
    };
  });
}

function evaluate(
  durationSeconds: number,
  protocol: MeasurementProtocol,
  samples = samplesFor(durationSeconds)
) {
  return evaluateMeasurementEligibility(samples, protocol, durationSeconds);
}

describe('evaluateMeasurementEligibility', () => {
  it('requires a consecutive pair even when isolated peaks clear the coverage threshold', () => {
    const samples = Array.from({ length: 53 }, (_, index) => ({
      timestamp: index * 1280,
      interval: index % 2 ? 1118 : 1062,
      quality: 0.9,
      provenance: { source: index % 2 ? 'ppg' : 'scg', method: 'peak-detected' },
    })) satisfies IBISample[];
    const { eligibility } = finalizeMeasurement(samples, 'quick-check');
    expect(eligibility.coveragePercentage).toBeCloseTo(85.15625, 5);
    expect(eligibility.reasons).toEqual(['insufficient-beats']);
    expect(eligibility.eligible).toBe(false);
    expect(eligibility.availableMetrics).toEqual([]);
    expect(eligibility.warnings).not.toContain('short-recording-sdnn');

    samples[1].interval = 1180; // Exactly 100 ms timing tolerance.
    const retained = finalizeMeasurement(samples, 'quick-check');
    expect(retained.eligibility.eligible).toBe(true);
    expect(analyzeHRV(retained).timeDomain.rmssd).toBe(118);
  });

  it('analyzes a large freeform capture without passing its intervals as function arguments', () => {
    const samples = Array.from({ length: 140_004 }, (_, i) => ({
      timestamp: i * 400,
      interval: 400,
      quality: 1,
      provenance: { source: 'fused', method: 'peak-detected' },
    })) satisfies IBISample[];
    const measurement = finalizeMeasurement(samples, 'freeform');
    expect(measurement.eligibility.eligible).toBe(true);
    const analysis = analyzeHRV(measurement);
    expect(analysis.timeDomain).toMatchObject({ minHR: 150, maxHR: 150, meanHR: 150 });
    expect(analysis.poincare.available && analysis.poincare.value.points.length).toBe(140_003);
  });

  it.each([
    { source: 'ppg', method: 'estimated' },
    { source: 'unknown', method: 'peak-detected' },
  ])('rejects unknown live provenance %j during eligibility and normalization', (provenance) => {
    const samples = samplesFor(60);
    samples[10].provenance = provenance as IBISample['provenance'];
    expect(evaluate(60, 'quick-check', samples).reasons).toEqual(['unknown-provenance']);
    const analysis = analyzeRawHRV(samples);
    expect(analysis.raw.timestamps).not.toContain(samples[10].timestamp);
    expect(analysis.quality.artifactsDetected).toBe(1);
  });

  it('ignores a breathing rate outside a resonance trial', () => {
    const samples = samplesFor(301).map((sample, index) => ({
      ...sample,
      interval: index % 2 ? 810 : 790,
    }));
    const measurement = finalizeMeasurement(samples, 'full-analysis');
    const analysis = analyzeHRV(measurement, 6);
    expect(analysis.frequencyDomain.available).toBe(true);
    expect(analysis.poincare.available).toBe(true);
    expect(analysis.resonance.available).toBe(false);
    expect(analysis.timeDomainAvailable).toBe(true);
    expect(analysis.timeDomain.rmssd).toBe(20);
  });

  it('rejects overlapping beats even when the streams together provide full coverage', () => {
    const samples = samplesFor(130).flatMap((sample) => [
      sample,
      { ...sample, timestamp: sample.timestamp + 250 },
    ]);
    expect(evaluate(130, 'morning-readiness', samples).reasons).toContain('invalid-sample');
  });

  it('keeps two uninterrupted runs separate in successive differences and Poincaré points', () => {
    const samples = samplesFor(361)
      .slice(0, 361)
      .map((sample, i) =>
        i <= 160
          ? { ...sample, timestamp: i * 1000, interval: 1000 }
          : { ...sample, timestamp: 164000 + (i - 161) * 800 }
      );
    const eligibility = evaluate(323.2, 'full-analysis', samples);
    expect(eligibility.eligible).toBe(true);
    const analysis = analyzeHRV({ samples, eligibility, analyzedDurationSeconds: 323.2 });
    expect(analysis.timeDomain.rmssd).toBe(0);
    expect(analysis.timeDomain.pnn50).toBe(0);
    expect(analysis.poincare.available && analysis.poincare.value.points.length).toBe(359);
  });

  it('allows a quality morning recording and exposes only short-recording metrics', () => {
    const result = evaluate(130, 'morning-readiness');

    expect(result.eligible).toBe(true);
    expect(result.reasons).toEqual([]);
    expect(result.availableMetrics).toEqual([
      'average-pulse',
      'rmssd',
      'pnn50',
      'sdnn-short-recording',
    ]);
    expect(result.coveragePercentage).toBeGreaterThanOrEqual(99);
    expect(result.maximumGapSeconds).toBeCloseTo(0.8, 5);
  });

  it('rejects poor temporal coverage and long sampling gaps', () => {
    const lowCoverage = samplesFor(130).filter((_sample, index) => index % 4 !== 0);
    const longGap = samplesFor(130);
    longGap.splice(50, 8);

    const lowCoverageResult = evaluateMeasurementEligibility(lowCoverage, 'morning-readiness', 130);
    const longGapResult = evaluateMeasurementEligibility(longGap, 'morning-readiness', 130);

    expect(lowCoverageResult.coveragePercentage).toBeLessThan(85);
    expect(lowCoverageResult.reasons).toContain('insufficient-coverage');
    expect(longGapResult.maximumGapSeconds).toBeGreaterThan(5);
    expect(longGapResult.reasons).toContain('sample-gap-too-long');
  });

  it('warns on limited but usable temporal coverage', () => {
    const limitedCoverage = samplesFor(130).filter((_sample, index) => index % 10 !== 0);
    const result = evaluateMeasurementEligibility(limitedCoverage, 'morning-readiness', 130);

    expect(result.eligible).toBe(true);
    expect(result.coveragePercentage).toBeGreaterThanOrEqual(85);
    expect(result.coveragePercentage).toBeLessThan(95);
    expect(result.warnings).toContain('limited-coverage');
    expect(result.reasons).not.toContain('sample-gap-too-long');
  });

  it('rejects autocorrelation estimates even when duration and quality pass', () => {
    const result = evaluate(
      130,
      'morning-readiness',
      samplesFor(130, { method: 'autocorrelation-estimate' })
    );

    expect(result.eligible).toBe(false);
    expect(result.reasons).toContain('estimated-samples');
  });

  it('rejects samples without provenance for new measurement analysis', () => {
    const samples = samplesFor(130).map(({ provenance: _provenance, ...sample }) => sample);
    const result = evaluate(130, 'morning-readiness', samples);

    expect(result.eligible).toBe(false);
    expect(result.reasons).toContain('unknown-provenance');
  });

  it('enforces protocol-specific minimum durations', () => {
    expect(evaluate(59, 'quick-check').reasons).toContain('duration-too-short');
    expect(evaluate(119, 'morning-readiness').reasons).toContain('duration-too-short');
    expect(evaluate(299, 'full-analysis').reasons).toContain('duration-too-short');
    expect(evaluate(119, 'resonance-trial').reasons).toContain('duration-too-short');
  });

  it('rejects low-quality and sparse recordings', () => {
    const lowQuality = evaluate(130, 'morning-readiness', samplesFor(130, { quality: 0.49 }));
    const sparse = evaluate(130, 'morning-readiness', samplesFor(40));

    expect(lowQuality.reasons).toContain('low-signal-quality');
    expect(sparse.reasons).toContain('insufficient-beats');
  });

  it('rejects unordered timestamps and physiologically implausible intervals', () => {
    const unordered = samplesFor(130);
    unordered[20] = { ...unordered[20], timestamp: unordered[19].timestamp };
    const implausible = samplesFor(130, { intervalAt: { index: 20, value: 250 } });

    expect(evaluateMeasurementEligibility(unordered, 'morning-readiness', 130).reasons).toContain(
      'non-monotonic-timestamps'
    );
    expect(evaluateMeasurementEligibility(implausible, 'morning-readiness', 130).reasons).toContain(
      'implausible-interval'
    );
  });

  it.each([4, 5, 10, 11])('applies the artifact thresholds at %i percent', (count) => {
    const samples = samplesFor(80);
    for (let i = 0; i < count; i++) samples[4 + i * 8].interval = 1200;
    const result = evaluate(80, 'quick-check', samples);
    expect(result.artifactPercentage).toBe(count);
    expect(result.eligible).toBe(count <= 10);
    expect(result.warnings.includes('elevated-artifacts')).toBe(count >= 5 && count <= 10);
    expect(result.reasons.includes('too-many-artifacts')).toBe(count > 10);
  });

  it('unlocks complete analysis and resonance groups only for their protocols', () => {
    expect(evaluate(300, 'full-analysis').availableMetrics).toContain('frequency-domain');
    expect(evaluate(300, 'full-analysis').availableMetrics).toContain('poincare');
    const resonanceTrial = evaluate(120, 'resonance-trial');
    expect(resonanceTrial.availableMetrics).toEqual([
      'average-pulse',
      'rmssd',
      'pnn50',
      'sdnn-short-recording',
      'resonance-training',
    ]);
    expect(resonanceTrial.warnings).toContain('short-recording-sdnn');
  });

  it('switches freeform metric groups at five eligible minutes', () => {
    const shortRecording = evaluate(60, 'freeform');
    const fullRecording = evaluate(300, 'freeform');

    expect(shortRecording.availableMetrics).toContain('sdnn-short-recording');
    expect(shortRecording.availableMetrics).not.toContain('frequency-domain');
    expect(shortRecording.warnings).toContain('short-recording-sdnn');
    expect(fullRecording.availableMetrics).toContain('sdnn');
    expect(fullRecording.availableMetrics).toContain('frequency-domain');
    expect(fullRecording.warnings).not.toContain('short-recording-sdnn');
  });

  it('reports bounded reasons for an empty recording with invalid duration', () => {
    const result = evaluateMeasurementEligibility([], 'quick-check', Number.NaN);

    expect(result.eligible).toBe(false);
    expect(result.reasons).toEqual(['duration-too-short', 'low-signal-quality']);
    expect(result.artifactPercentage).toBe(0);
    expect(result.meanQuality).toBe(0);
    expect(result.coveragePercentage).toBe(0);
    expect(result.maximumGapSeconds).toBe(0);
  });

  it('does not preprocess non-finite sample quality as an artifact series', () => {
    const samples = samplesFor(60);
    samples[10].interval = 1200;
    expect(evaluate(60, 'quick-check', samples).artifactPercentage).toBeGreaterThan(0);
    samples[0].quality = Number.NaN;

    const result = evaluateMeasurementEligibility(samples, 'quick-check', 60);

    expect(result.reasons).toContain('invalid-sample');
    expect(result.artifactPercentage).toBe(0);
  });

  it('rejects a recording with an unresolved sensor error', () => {
    const result = evaluateMeasurementEligibility(samplesFor(130), 'morning-readiness', 130, {
      hasUnresolvedSensorError: true,
    });

    expect(result.reasons).toContain('sensor-error');
  });

  it.each([
    ['low signal quality', () => samplesFor(301, { quality: 0.49 }), 'low-signal-quality' as const],
    [
      'excess artifacts',
      () => {
        const samples = samplesFor(301);
        for (let index = 5; index < samples.length; index += 7) samples[index].interval = 1_200;
        return samples;
      },
      'too-many-artifacts' as const,
    ],
    [
      'estimated provenance',
      () => samplesFor(301, { method: 'autocorrelation-estimate' }),
      'estimated-samples' as const,
    ],
  ])(
    'retains diagnostics and withholds metrics for 300-second %s data',
    (_label, makeSamples, expectedReason) => {
      const samples = makeSamples();
      const eligibility = evaluateMeasurementEligibility(samples, 'full-analysis', 300);
      expect(eligibility.reasons).toContain(expectedReason);

      const analysis = analyzeHRV({
        samples,
        analyzedDurationSeconds: 300,
        eligibility,
      });

      expect(analysis.timeDomainAvailable).toBe(false);
      expect(analysis.timeDomain.meanHR).toBe(0);
      expect(analysis.timeDomain.rmssd).toBe(0);
      expect(analysis.quality.totalSamples).toBe(samples.length);
      expect(analysis.frequencyDomain).toEqual({ available: false, reason: expectedReason });
      expect(analysis.poincare).toEqual({ available: false, reason: expectedReason });
      expect(analysis.resonance).toEqual({ available: false, reason: expectedReason });
    }
  );
});
