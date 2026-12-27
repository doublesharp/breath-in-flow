import { evaluateMeasurementEligibility } from './eligibility.js';
import type { IBISample, MeasurementEligibility, MeasurementProtocol } from './types.js';

export interface FinalizeMeasurementOptions {
  settlingSeconds?: number;
  endingSeconds?: number;
}

export interface FinalizedMeasurement {
  samples: IBISample[];
  analyzedDurationSeconds: number;
  eligibility: MeasurementEligibility;
}

function nonNegativeSeconds(value: number | undefined): number {
  return Number.isFinite(value) && value! > 0 ? value! : 0;
}

/** Find the retained range of an ordered capture without copying or analyzing the entire history on every tick. */
export function measurementWindow(
  samples: readonly IBISample[],
  options: FinalizeMeasurementOptions
) {
  let start = 0;
  let end = samples.length;
  if (!end) return { start, end, analyzedDurationSeconds: 0 };
  const from = samples[0].timestamp + nonNegativeSeconds(options.settlingSeconds) * 1_000;
  const through = samples[end - 1].timestamp - nonNegativeSeconds(options.endingSeconds) * 1_000;
  while (start < end && samples[start].timestamp < from) start++;
  while (end > start && samples[end - 1].timestamp > through) end--;
  const analyzedDurationSeconds =
    end - start > 1
      ? Math.max(0, (samples[end - 1].timestamp - samples[start].timestamp) / 1_000)
      : 0;
  return { start, end, analyzedDurationSeconds };
}

export function finalizeMeasurement(
  samples: IBISample[],
  protocol: MeasurementProtocol,
  options: FinalizeMeasurementOptions = {}
): FinalizedMeasurement {
  // Trimming assumes an ordered capture. Reject malformed timing before a
  // timestamp outside the retained interval can silently disappear.
  if (
    samples.some(
      (sample, index) =>
        !Number.isFinite(sample.timestamp) ||
        (index > 0 && sample.timestamp <= samples[index - 1].timestamp)
    )
  ) {
    return {
      samples: samples.slice(),
      analyzedDurationSeconds: 0,
      eligibility: evaluateMeasurementEligibility(samples, protocol, 0),
    };
  }
  const { start, end, analyzedDurationSeconds } = measurementWindow(samples, options);
  const retainedSamples = samples.slice(start, end);

  return {
    samples: retainedSamples,
    analyzedDurationSeconds,
    eligibility: evaluateMeasurementEligibility(retainedSamples, protocol, analyzedDurationSeconds),
  };
}
