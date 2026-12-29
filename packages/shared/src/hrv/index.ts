export * from './types.js';
export * from './preprocessing.js';
export * from './timeDomain.js';
export * from './frequencyDomain.js';
export * from './resonanceMetrics.js';
export * from './resultsFusion.js';
export * from './eligibility.js';
export * from './finalizeMeasurement.js';

import { hasDetectedProvenance } from './provenance.js';
import { mean } from '../dsp/statistics.js';
import type {
  IBISample,
  HRVAnalysis,
  MetricAvailability,
  MeasurementEligibility,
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
  segmentStarts: ReadonlySet<number>
): MetricAvailability<PoincareMetrics, PoincareUnavailableReason> {
  if (intervals.length < 3 || segmentStarts.size === intervals.length - 1) {
    return { available: false, reason: 'insufficient-data' };
  }

  const points: PoincareMetrics['points'] = [];
  for (let i = 1; i < intervals.length; i++) {
    if (!segmentStarts.has(i)) {
      points.push({ previousInterval: intervals[i - 1], nextInterval: intervals[i] });
    }
  }
  return availableMetric({ points });
}

function normalizeIBISamples(samples: IBISample[]): {
  samples: IBISample[];
  discardedCount: number;
} {
  const finiteSamples = samples
    .filter(
      (sample) =>
        hasDetectedProvenance(sample.provenance) &&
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

  for (const sample of finiteSamples) {
    const previous = normalizedSamples[normalizedSamples.length - 1];
    if (previous && sample.timestamp <= previous.timestamp) {
      continue;
    }
    normalizedSamples.push(sample);
  }

  return {
    samples: normalizedSamples,
    discardedCount: samples.length - normalizedSamples.length,
  };
}

/**
 * Lower-level mathematical pulse variability analysis.
 *
 * @param samples           - raw IBI samples
 * @param breathingRateBPM  - optional breathing rate for resonance metrics
 */
export function analyzeRawHRV(samples: IBISample[], breathingRateBPM?: number): HRVAnalysis {
  return analyzeSamples(samples, breathingRateBPM);
}

function analyzeSamples(
  samples: IBISample[],
  breathingRateBPM: number | undefined,
  eligibility?: MeasurementEligibility
): HRVAnalysis {
  const groups = eligibility?.eligible ? eligibility.availableMetrics : [];
  const allowFrequency = !eligibility || groups.includes('frequency-domain');
  const allowPoincare = !eligibility || groups.includes('poincare');
  const allowResonance = !eligibility || groups.includes('resonance-training');
  const unavailable = {
    available: false,
    reason:
      eligibility?.reasons[0] ??
      (eligibility && !eligibility.eligible ? 'insufficient-data' : 'protocol-not-supported'),
  } as const;

  const normalized = normalizeIBISamples(samples);
  const usableSamples = normalized.samples;

  const rawIntervals = usableSamples.map((s) => s.interval);
  const rawTimestamps = usableSamples.map((s) => s.timestamp);
  const signalQualities = usableSamples.map((s) => s.quality);

  const preprocessed = preprocessIBI(rawIntervals, rawTimestamps);
  const { cleanedIntervals, cleanedTimestamps, artifactIndices } = preprocessed;

  const timeDomain = computeTimeDomainMetrics(
    eligibility && !eligibility.eligible ? [] : cleanedIntervals,
    preprocessed.segmentStarts
  );

  const hasBreathingContext =
    allowResonance &&
    breathingRateBPM != null &&
    Number.isFinite(breathingRateBPM) &&
    breathingRateBPM > 0;
  const analysisDurationSeconds =
    cleanedTimestamps.length > 1 ? (cleanedTimestamps.at(-1)! - cleanedTimestamps[0]) / 1_000 : 0;
  // Short recordings without breathing context and ineligible protocols
  // cannot use the spectrum. Eligible resonance trials still need it.
  const needsSpectrum = hasBreathingContext || (allowFrequency && analysisDurationSeconds >= 300);
  const computedFrequencyDomain = needsSpectrum
    ? computeFrequencyDomainMetrics(cleanedIntervals, cleanedTimestamps)
    : unavailable;
  const frequencyDomain =
    !allowFrequency || hasBreathingContext
      ? unavailable
      : analysisDurationSeconds < 300
        ? ({ available: false, reason: 'duration-too-short' } as const)
        : computedFrequencyDomain;

  const poincare =
    allowPoincare && !hasBreathingContext
      ? poincareMetrics(cleanedIntervals, preprocessed.segmentStarts)
      : unavailable;

  let resonance: MetricAvailability<ResonanceMetrics, ResonanceUnavailableReason>;
  if (!allowResonance) {
    resonance = unavailable;
  } else if (!hasBreathingContext) {
    resonance = { available: false, reason: 'missing-breathing-rate' };
  } else if (!computedFrequencyDomain.available) {
    resonance = computedFrequencyDomain;
  } else {
    resonance = availableMetric(
      computeResonanceMetrics(
        cleanedIntervals,
        cleanedTimestamps,
        breathingRateBPM,
        computedFrequencyDomain.value.spectrum
      )
    );
  }

  const artifactsDetected = artifactIndices.length + normalized.discardedCount;
  const quality = {
    totalSamples: samples.length,
    artifactsDetected,
    artifactPercentage: samples.length > 0 ? (artifactsDetected / samples.length) * 100 : 0,
    meanSignalQuality: mean(signalQualities),
  };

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
 * Rejected measurements retain diagnostics and the empty-series numeric shape
 * for compatibility. Only use timeDomain when timeDomainAvailable is true.
 */
export function analyzeHRV(
  measurement: FinalizedMeasurement,
  breathingRateBPM?: number
): HRVAnalysis & { timeDomainAvailable: boolean } {
  const { samples, eligibility } = measurement;
  return {
    ...analyzeSamples(samples, breathingRateBPM, eligibility),
    timeDomainAvailable: eligibility.eligible,
  };
}
