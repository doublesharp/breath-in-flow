export * from './types.js';
export * from './preprocessing.js';
export * from './timeDomain.js';
export * from './frequencyDomain.js';
export * from './resonanceMetrics.js';
export * from './resultsFusion.js';
export * from './eligibility.js';
export * from './finalizeMeasurement.js';

import { mean } from '../dsp/statistics.js';
import type {
  IBISample,
  HRVAnalysis,
  MetricAvailability,
  PoincareMetrics,
  PoincareUnavailableReason,
  ResonanceMetrics,
  ResonanceUnavailableReason,
} from './types.js';
import { preprocessIBI } from './preprocessing.js';
import { computeTimeDomainMetrics } from './timeDomain.js';
import { computeFrequencyDomainMetrics } from './frequencyDomain.js';
import { computeResonanceMetrics } from './resonanceMetrics.js';
import type { FinalizedMeasurement } from './finalizeMeasurement.js';

function availableMetric<T, Reason extends string>(value: T): MetricAvailability<T, Reason> {
  return { available: true, value };
}

function poincareMetrics(
  intervals: number[],
  segmentStarts: ReadonlySet<number>,
  unavailableForProtocol: boolean
): MetricAvailability<PoincareMetrics, PoincareUnavailableReason> {
  if (unavailableForProtocol) {
    return { available: false, reason: 'protocol-not-supported' };
  }
  if (intervals.length < 3 || segmentStarts.size === intervals.length - 1) {
    return { available: false, reason: 'insufficient-data' };
  }

  return availableMetric({
    points: intervals.slice(0, -1).flatMap((previousInterval, index) =>
      segmentStarts.has(index + 1)
        ? []
        : [
            {
              previousInterval,
              nextInterval: intervals[index + 1],
            },
          ]
    ),
  });
}

function normalizeIBISamples(samples: IBISample[]): {
  samples: IBISample[];
  discardedCount: number;
} {
  const finiteSamples = samples
    .filter(
      (sample) =>
        sample.provenance?.method === 'peak-detected' &&
        Number.isFinite(sample.timestamp) &&
        Number.isFinite(sample.interval) &&
        sample.interval > 0
    )
    .map((sample) => ({
      ...sample,
      quality: Number.isFinite(sample.quality) ? Math.min(1, Math.max(0, sample.quality)) : 0,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);

  const normalizedSamples: IBISample[] = [];
  let duplicateOrUnorderedCount = 0;

  for (const sample of finiteSamples) {
    const previous = normalizedSamples[normalizedSamples.length - 1];
    if (previous && sample.timestamp <= previous.timestamp) {
      duplicateOrUnorderedCount++;
      continue;
    }
    normalizedSamples.push(sample);
  }

  return {
    samples: normalizedSamples,
    discardedCount: samples.length - finiteSamples.length + duplicateOrUnorderedCount,
  };
}

/**
 * Lower-level mathematical pulse variability analysis.
 *
 * @param samples           - raw IBI samples
 * @param breathingRateBPM  - optional breathing rate for resonance metrics
 */
export function analyzeRawHRV(samples: IBISample[], breathingRateBPM?: number): HRVAnalysis {
  return analyzeSamples(samples, breathingRateBPM, true, true);
}

function analyzeSamples(
  samples: IBISample[],
  breathingRateBPM: number | undefined,
  allowFrequencyDomain: boolean,
  allowResonance: boolean
): HRVAnalysis {
  const normalized = normalizeIBISamples(samples);
  const usableSamples = normalized.samples;

  // 1. Extract intervals and timestamps
  const rawIntervals = usableSamples.map((s) => s.interval);
  const rawTimestamps = usableSamples.map((s) => s.timestamp);
  const signalQualities = usableSamples.map((s) => s.quality);

  // 2. Preprocessing
  const preprocessed = preprocessIBI(rawIntervals, rawTimestamps);
  const { cleanedIntervals, cleanedTimestamps, artifactIndices } = preprocessed;

  // 3. Time-domain metrics
  const timeDomain = computeTimeDomainMetrics(cleanedIntervals, preprocessed.segmentStarts);

  // 4. Frequency-domain metrics
  const hasBreathingContext =
    breathingRateBPM != null && Number.isFinite(breathingRateBPM) && breathingRateBPM > 0;
  const analysisDurationSeconds =
    cleanedTimestamps.length > 1 ? (cleanedTimestamps.at(-1)! - cleanedTimestamps[0]) / 1_000 : 0;
  // Short recordings without breathing context and ineligible protocols
  // cannot use the spectrum. Eligible resonance trials still need it.
  const needsSpectrum = hasBreathingContext
    ? allowResonance
    : allowFrequencyDomain && analysisDurationSeconds >= 300;
  const computedFrequencyDomain = needsSpectrum
    ? computeFrequencyDomainMetrics(cleanedIntervals, cleanedTimestamps)
    : ({ available: false, reason: 'protocol-not-supported' } as const);
  const frequencyDomain = hasBreathingContext
    ? ({ available: false, reason: 'protocol-not-supported' } as const)
    : analysisDurationSeconds < 300
      ? ({ available: false, reason: 'duration-too-short' } as const)
      : computedFrequencyDomain;

  const poincare = poincareMetrics(
    cleanedIntervals,
    preprocessed.segmentStarts,
    hasBreathingContext
  );

  // 5. Resonance metrics
  let resonance: MetricAvailability<ResonanceMetrics, ResonanceUnavailableReason>;
  if (hasBreathingContext && cleanedIntervals.length < 2) {
    resonance = { available: false, reason: 'insufficient-data' };
  } else if (hasBreathingContext && !computedFrequencyDomain.available) {
    resonance = { available: false, reason: computedFrequencyDomain.reason };
  } else if (hasBreathingContext && computedFrequencyDomain.available) {
    resonance = availableMetric(
      computeResonanceMetrics(
        cleanedIntervals,
        cleanedTimestamps,
        breathingRateBPM,
        computedFrequencyDomain.value.spectrum
      )
    );
  } else {
    resonance = { available: false, reason: 'missing-breathing-rate' };
  }

  // 6. Quality metrics
  const artifactsDetected = artifactIndices.length + normalized.discardedCount;
  const quality = {
    totalSamples: samples.length,
    artifactsDetected,
    artifactPercentage: samples.length > 0 ? (artifactsDetected / samples.length) * 100 : 0,
    meanSignalQuality: signalQualities.length > 0 ? mean(signalQualities) : 0,
  };

  // 7. Raw output
  const instantaneousHR = cleanedIntervals.map((rr) => 60000 / rr);

  return {
    timeDomain,
    frequencyDomain,
    poincare,
    resonance,
    quality,
    raw: {
      rrIntervals: cleanedIntervals,
      timestamps: cleanedTimestamps,
      instantaneousHR,
    },
  };
}

/**
 * Production analysis boundary. Metric availability is inherited from the
 * finalized measurement contract so mathematically computable values cannot
 * bypass protocol, quality, artifact, or provenance eligibility.
 */
export function analyzeHRV(
  measurement: FinalizedMeasurement,
  breathingRateBPM?: number
): HRVAnalysis {
  const { eligibility } = measurement;
  const analysis = analyzeSamples(
    measurement.samples,
    breathingRateBPM,
    eligibility.availableMetrics.includes('frequency-domain'),
    eligibility.availableMetrics.includes('resonance-training')
  );
  const unavailableReason =
    eligibility.reasons[0] ??
    (eligibility.eligible ? 'protocol-not-supported' : 'insufficient-data');

  return {
    ...analysis,
    frequencyDomain: eligibility.availableMetrics.includes('frequency-domain')
      ? analysis.frequencyDomain
      : { available: false, reason: unavailableReason },
    poincare: eligibility.availableMetrics.includes('poincare')
      ? analysis.poincare
      : { available: false, reason: unavailableReason },
    resonance: eligibility.availableMetrics.includes('resonance-training')
      ? analysis.resonance
      : { available: false, reason: unavailableReason },
  };
}
