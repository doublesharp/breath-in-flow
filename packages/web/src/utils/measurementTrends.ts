import type { HrvMeasurement } from '../composables/useHrvStorage';

export interface WellnessInsight {
  id: 'rmssd-comparison';
  title: string;
  message: string;
  direction: 'higher' | 'lower' | 'similar';
}

export type ComparableMetric = 'rmssd' | 'average-pulse' | 'frequency-domain';

export const measurementTypeNames: Record<HrvMeasurement['type'], string> = {
  'quick-check': 'Quick Check',
  'full-analysis': 'Full Analysis',
  'morning-readiness': 'Morning Readiness',
  freeform: 'Freeform',
  'assessment-trial': 'Assessment Trial',
};

function getAlgorithmVersion(measurement: HrvMeasurement): number {
  return measurement.algorithmVersion ?? 1;
}

function hasAvailableMetric(measurement: HrvMeasurement, metric: ComparableMetric): boolean {
  const eligibility = measurement.eligibility;
  if (!eligibility?.eligible || !eligibility.availableMetrics.includes(metric)) return false;
  if (
    eligibility.warnings.includes('elevated-artifacts') ||
    eligibility.warnings.includes('limited-coverage')
  ) {
    return false;
  }

  if (metric === 'rmssd') return Number.isFinite(measurement.analysis.timeDomain.rmssd);
  if (metric === 'average-pulse') return Number.isFinite(measurement.analysis.timeDomain.meanHR);
  return (
    measurement.analysis.frequencyDomain.available &&
    Number.isFinite(measurement.analysis.frequencyDomain.value.lfPowerNorm)
  );
}

function hasComparableDuration(measurement: HrvMeasurement, anchor: HrvMeasurement): boolean {
  const toleranceSeconds = Math.max(15, anchor.durationSeconds * 0.1);
  return Math.abs(measurement.durationSeconds - anchor.durationSeconds) <= toleranceSeconds;
}

function hasComparableContext(measurement: HrvMeasurement, anchor: HrvMeasurement): boolean {
  if (measurement.acquisitionSources || anchor.acquisitionSources) {
    if (!measurement.acquisitionSources || !anchor.acquisitionSources) return false;
    const measurementSignature = [...measurement.acquisitionSources].sort().join('+');
    const anchorSignature = [...anchor.acquisitionSources].sort().join('+');
    if (measurementSignature !== anchorSignature) return false;
  } else if (measurement.sensorMode !== anchor.sensorMode) {
    // Legacy records predate acquisition signatures, so selected mode is the
    // best conservative comparison available only when both records are legacy.
    return false;
  }
  return measurement.breathingRateBPM === anchor.breathingRateBPM;
}

function hasComparableAlgorithmVersion(
  measurement: HrvMeasurement,
  anchor: HrvMeasurement,
  metric: ComparableMetric
): boolean {
  const version = getAlgorithmVersion(measurement);
  const anchorVersion = getAlgorithmVersion(anchor);
  // Version 4 changed sensor timing and fusion, affecting pulse as well as variability.
  return (
    version === anchorVersion || (metric === 'average-pulse' && version < 4 && anchorVersion < 4)
  );
}

function matchesAnchorCohort(
  measurement: HrvMeasurement,
  anchor: HrvMeasurement,
  metric: ComparableMetric
): boolean {
  return (
    measurement.type === anchor.type &&
    hasComparableDuration(measurement, anchor) &&
    hasComparableContext(measurement, anchor) &&
    hasAvailableMetric(measurement, metric)
  );
}

function getLatestEligibleAnchor(
  measurements: HrvMeasurement[],
  metric: ComparableMetric,
  type?: HrvMeasurement['type']
): HrvMeasurement | undefined {
  return measurements.reduce<HrvMeasurement | undefined>((latest, reading) => {
    if ((type && reading.type !== type) || !hasAvailableMetric(reading, metric)) return latest;
    return !latest || reading.completedAt > latest.completedAt ? reading : latest;
  }, undefined);
}

export function getComparableMeasurements(
  measurements: HrvMeasurement[],
  anchor: HrvMeasurement,
  metric: ComparableMetric = 'rmssd'
): HrvMeasurement[] {
  return measurements
    .filter(
      (measurement) =>
        matchesAnchorCohort(measurement, anchor, metric) &&
        hasComparableAlgorithmVersion(measurement, anchor, metric)
    )
    .sort((left, right) => left.completedAt.getTime() - right.completedAt.getTime());
}

export function getLatestComparableMeasurements(
  measurements: HrvMeasurement[],
  metric: ComparableMetric,
  type?: HrvMeasurement['type']
): HrvMeasurement[] {
  const anchor = getLatestEligibleAnchor(measurements, metric, type);
  return anchor ? getComparableMeasurements(measurements, anchor, metric) : [];
}

export function hasDifferentAlgorithmVersionMeasurements(
  measurements: HrvMeasurement[],
  metric: ComparableMetric,
  type?: HrvMeasurement['type']
): boolean {
  const anchor = getLatestEligibleAnchor(measurements, metric, type);
  if (!anchor) return false;
  return measurements.some(
    (measurement) =>
      matchesAnchorCohort(measurement, anchor, metric) &&
      !hasComparableAlgorithmVersion(measurement, anchor, metric)
  );
}

export function buildWithinPersonInsights(measurements: HrvMeasurement[]): WellnessInsight[] {
  const anchor = getLatestEligibleAnchor(measurements, 'rmssd');
  if (!anchor) return [];
  // The message describes the latest eligible reading. An older protocol
  // cohort cannot substitute for a missing baseline for that reading.
  const prior = getComparableMeasurements(measurements, anchor, 'rmssd').filter(
    (measurement) =>
      measurement.id !== anchor.id &&
      measurement.completedAt.getTime() < anchor.completedAt.getTime()
  );
  if (prior.length < 2) return [];
  const priorAverage =
    prior.reduce((sum, measurement) => sum + measurement.analysis.timeDomain.rmssd, 0) /
    prior.length;
  const latestRmssd = anchor.analysis.timeDomain.rmssd;
  const direction: WellnessInsight['direction'] =
    latestRmssd > priorAverage * 1.1
      ? 'higher'
      : latestRmssd < priorAverage * 0.9
        ? 'lower'
        : 'similar';
  const comparison = direction === 'similar' ? 'close to' : `${direction} than`;

  return [
    {
      id: 'rmssd-comparison',
      title: 'RMSSD comparison',
      direction,
      message: `Your latest eligible ${measurementTypeNames[anchor.type]} measured ${latestRmssd.toFixed(1)} ms, ${comparison} the average of your ${prior.length} earlier comparable readings.`,
    },
  ];
}
